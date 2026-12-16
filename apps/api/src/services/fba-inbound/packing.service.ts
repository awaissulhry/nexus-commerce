/**
 * FBA v3 FB-15 — the packing station (boards design/fba-v3/F52 Pack & weigh, F52 phone, F53 Placement, F57 Receiving).
 * Spec: docs/fulfillment-redesign/fba-v3/plan-notes/P1-backend.md FB-15. The rules and words are the pure
 * @nexus/shared/fba-packing; this file reads and writes the real boxes (`FbaPackedBox`, migration 20261214m) and sends
 * them to Amazon.
 *
 *   list     a plan's boxes with their plan template, the differences from the plan (F52), the must-fix list that blocks
 *            Send, and the exceptions the send would raise (MANUAL_BOX_COUNT, WEIGHT_UNVERIFIED — FB-13's words). The
 *            plan's boxes nobody opened yet come apart (`unopenedBoxes`): they are no rows and have no id or version.
 *   open     a box (the next number, or the one named): its size from the plan's box of that number when there is one.
 *            The box is locked to the person who opened it while it is open (F52 phone: "each box locks to one person").
 *   change   one PATCH with the version read: scan (a SKU, MSKU, FNSKU or product id; a SKU the plan does not put in this
 *            box is refused — "Not in box 9: GALE-JKT-GRY-M belongs in boxes 1–4"; never more than the plan's units),
 *            contents, size, weight (SCALE → a SCALE_WEIGHT proof via addProof, verified; TYPED / TEMPLATE → not verified
 *            → WEIGHT_UNVERIFIED), a BOX_PHOTO proof, close, reopen. Over 63.5 cm a side or 23 kg is refused with words
 *            (a one-unit box may be bigger); over 15 kg is Heavy. A stale version → 409 with the server's sentence.
 *            Every write of a plan's boxes runs under that plan's row lock, so two packers never pass the plan's units.
 *   accept   one difference of one closed box (FW-30, F52 "State"): the kind, what it said, who and when. It stands until what
 *            Amazon gets of the box changes (size, weight, contents, group, close, reopen) or the plan's numbers do.
 *   send     waits for every difference to be accepted; setPackingInformation with the real boxes through the existing client (amazon-fba-inbound-v2.client.ts →
 *            channel gateway). Box content: the market's mode (FbaMarketSetting.boxContentMode, API default, 2D
 *            fallback); `manual: true` = counted by hand at Amazon → MANUAL_BOX_COUNT, never sent unless a person accepts
 *            it. Amazon writes off (NEXUS_ENABLE_FBA_INBOUND_SEND ≠ 1) → HELD: nothing is sent and nothing changes.
 *   preview  after placement: what a content update would change per box vs the boxes Amazon placed (FBAShipment.boxes),
 *            a read — nothing is sent.
 *
 * Nothing here confirms or books anything, moves stock, or writes an FBA quantity.
 */
import { Prisma } from '@prisma/client'
import { fbaExceptionsFor, type FbaException } from '@nexus/shared/fba-exceptions'
import {
  FBA_PACKED_BOX_STATE_WORDS, FBA_PACKING_CONTENT_WORDS, acceptFor, boxLimitProblems, buildPackingPayload, contentUpdatePreview, differenceAcceptsOf,
  isFbaWeightSource, isHeavyBox, planDifferences, plannedBoxesOf, unitsIn, unopenedPlanBoxes, wrongScanWords,
  type FbaContentUpdatePreview, type FbaPackedBoxFacts, type FbaPackedBoxItem, type FbaPackedBoxState, type FbaPackingContentMode,
  type FbaPackingLine, type FbaPackingPayload, type FbaPackingProblem, type FbaPlanDifference, type FbaPlannedBox, type FbaWeightSource,
} from '@nexus/shared/fba-packing'
import type { FbaPackingSnapshot, FbaPlanBoxRow, FbaPlanStatus, FbaPlanStepEntry, FbaShipmentBox } from '@nexus/shared/fba-send'
import prisma from '../../db.js'
import * as amazon from '../../clients/amazon-fba-inbound-v2.client.js'
import { MARKETPLACE_ID_TO_CODE } from '../../utils/marketplace-code.js'
import { auditLogService } from '../audit-log.service.js'
import { addProof, type ProofStorage } from '../fba-automation/proof-files.service.js'
import type { FbaAutoActor } from '../fba-automation/common.js'
import { amazonHasBoxes, boxesFingerprint, boxesStanding, FBA_BOXES_UNCLEAR_WORDS, notTaken, type BoxesStanding } from './boxes-once.js'
import { FBA_LEASE_MS, FBA_WRITES_ENV } from './contract.js'
import { personNames } from './person-names.js'

/* ── errors ───────────────────────────────────────────────────────────────────────────────────── */

export type FbaPackingErrorCode =
  | 'NOT_FOUND' | 'REFUSED' | 'WRONG_BOX' | 'CONFLICT' | 'LOCKED' | 'WRONG_STATE' | 'NOT_READY' | 'NOT_ACCEPTED' | 'EXCEPTION' | 'FORBIDDEN' | 'AMAZON_REFUSED'
const HTTP: Record<FbaPackingErrorCode, number> = {
  NOT_FOUND: 404, REFUSED: 400, WRONG_BOX: 400, CONFLICT: 409, LOCKED: 409, WRONG_STATE: 409, NOT_READY: 409, NOT_ACCEPTED: 409, EXCEPTION: 409,
  FORBIDDEN: 403, AMAZON_REFUSED: 502,
}
export class FbaPackingError extends Error {
  constructor(readonly code: FbaPackingErrorCode, message: string, readonly details: Record<string, unknown> = {}) {
    super(message)
    this.name = 'FbaPackingError'
  }
  get httpStatus(): number { return HTTP[this.code] }
}
const refused = (message: string) => new FbaPackingError('REFUSED', message)

/* ── views ────────────────────────────────────────────────────────────────────────────────────── */

export interface FbaPackedBoxView {
  id: string
  planId: string
  boxNumber: number
  packingGroupId: string | null
  contents: FbaPackedBoxItem[]
  units: number
  lengthCm: number | null
  widthCm: number | null
  heightCm: number | null
  weightKg: number | null
  weightSource: FbaWeightSource | null
  weightVerified: boolean
  heavy: boolean
  photoProofId: string | null
  scaleProofId: string | null
  /** BOX_PHOTO proofs kept for this box (F52: 3 a box — open, closed, label on). */
  photos: number
  state: FbaPackedBoxState
  stateWords: string
  packedBy: string
  /** FB-21 — the packer's display name; null = no name in Nexus (never an e-mail or a login). */
  packedByName: string | null
  packedAt: string | null
  /** Send it back as `version` on PATCH. */
  version: number
  /** The plan's box of the same number (the template), when the plan has one. */
  planned: FbaPlannedBox | null
  createdAt: string
  updatedAt: string
}

/** A difference from the plan and whether a person accepted it (F52 "State"). */
export interface FbaPackingDifference extends FbaPlanDifference {
  boxId: string
  /** null = nobody accepted it. `byName` null = no name in Nexus (never an e-mail or a login). */
  accepted: { at: string; byName: string | null } | null
  /** Send waits for a person: the box is closed, not accepted, and Amazon does not have it as it is. */
  open: boolean
}

export interface FbaPackingView {
  planId: string
  planStatus: string
  /** Amazon's inbound plan id; null = not at Amazon yet (nothing can be sent). */
  amazonPlanId: string | null
  contentMode: FbaPackingContentMode
  contentWords: string
  boxes: FbaPackedBoxView[]
  /** FB-21 — the plan's boxes nobody opened yet: contents and plan kg (`planKg`), by number; `state` null. */
  unopenedBoxes: FbaPlanBoxRow[]
  /** How many boxes the plan has (F52 "Box 9 of 15"). */
  plannedBoxes: number
  totals: { boxes: number; closed: number; units: number; plannedUnits: number; weightKg: number; plannedWeightKg: number }
  differences: FbaPackingDifference[]
  /** Blocks Send while any is left. */
  mustFix: FbaPackingProblem[]
  /** What a send raises (a person accepts each with `accept` on send). */
  exceptions: FbaException[]
  /** Send can run now: no must-fix, every difference accepted, the plan at Amazon and before its placement is confirmed. */
  canSend: boolean
  /** Amazon writes on this server (NEXUS_ENABLE_FBA_INBOUND_SEND=1); off → a send answers HELD. */
  writesOn: boolean
  words: string
}

export interface FbaPackingSendAnswer {
  status: 'SENT' | 'HELD'
  sent: boolean
  operationId: string | null
  /** What went (SENT) or would go (HELD) to setPackingInformation. */
  payload: FbaPackingPayload
  boxes: number
  units: number
  weightKg: number
  contentMode: FbaPackingContentMode
  accepted: string[]
  words: string
}

export interface FbaPackingPreviewAnswer extends FbaContentUpdatePreview {
  planId: string
  /** SHIPMENTS = Amazon's placed boxes (after the placement is confirmed); PACKING = the boxes sent at BOXES; NONE. */
  against: 'SHIPMENTS' | 'PACKING' | 'NONE'
}

/* ── reading ──────────────────────────────────────────────────────────────────────────────────── */

type Db = Prisma.TransactionClient | typeof prisma
type BoxRow = Prisma.FbaPackedBoxGetPayload<object>

/** Statuses a send may run in: the plan is at Amazon and its placement is not confirmed yet. */
export const FBA_PACKING_SENDABLE: readonly FbaPlanStatus[] = ['BOXES', 'PLACING', 'QUOTING', 'WAITING_FOR_CHOICE', 'HELD', 'FAILED']
/** FW-30: Amazon made (or is making) placement options from the boxes it had; new boxes mean new options. */
const RE_PLACE: readonly string[] = ['PLACING', 'QUOTING', 'WAITING_FOR_CHOICE']
const BUSY_WORDS = 'Amazon is working on this plan now: send the weighed boxes when its options are in (a few minutes)'
const NEW_OPTIONS_WORDS = 'Sending the weighed boxes makes Amazon work out new options: the ones you see now are replaced'
/** A run (or another send) holds the plan: an Amazon operation is under way. */
const isBusy = (plan: { status: string; nextCheckAt: Date | null }, now = new Date()) => RE_PLACE.includes(plan.status) && !!plan.nextCheckAt && plan.nextCheckAt.getTime() > now.getTime()
/** Amazon has the plan's placement (final there): its boxes no longer go by setPackingInformation. */
const placementSent = (steps: unknown) => Array.isArray(steps) && (steps as FbaPlanStepEntry[]).some((e) => e.call === 'confirmPlacementOption' && e.result !== 'FAILED')
/** After these the boxes change only by a content update (the preview). */
const PLACED: readonly string[] = ['CONFIRMING', 'LABELS', 'READY_TO_SHIP', 'SHIPPED', 'AT_AMAZON', 'CLOSED']

const num = (v: Prisma.Decimal | null): number | null => (v === null ? null : Number(v))
const iso = (d: Date | null) => (d ? d.toISOString() : null)

function contentsOf(value: unknown): FbaPackedBoxItem[] {
  if (!Array.isArray(value)) return []
  return value.flatMap((v) => {
    const i = v as Partial<FbaPackedBoxItem>
    if (typeof i?.productId !== 'string' || typeof i.units !== 'number' || i.units <= 0) return []
    return [{ productId: i.productId, sku: typeof i.sku === 'string' ? i.sku : i.productId, msku: typeof i.msku === 'string' ? i.msku : null, fnsku: typeof i.fnsku === 'string' ? i.fnsku : null, units: i.units }]
  })
}

function factsOf(row: BoxRow): FbaPackedBoxFacts {
  return {
    boxNumber: row.boxNumber, packingGroupId: row.packingGroupId, contents: contentsOf(row.contents),
    lengthCm: num(row.lengthCm), widthCm: num(row.widthCm), heightCm: num(row.heightCm), weightKg: num(row.weightKg),
    weightSource: isFbaWeightSource(row.weightSource) ? row.weightSource : null, weightVerified: row.weightVerified,
    state: row.state as FbaPackedBoxState, packedAt: iso(row.packedAt),
  }
}

function viewOf(row: BoxRow, planned: readonly FbaPlannedBox[], photos: Map<string, number>, names: ReadonlyMap<string, string>): FbaPackedBoxView {
  const facts = factsOf(row)
  return {
    id: row.id, planId: row.planId, ...facts, units: unitsIn(facts), heavy: isHeavyBox(facts.weightKg),
    photoProofId: row.photoProofId, scaleProofId: row.scaleProofId, photos: photos.get(String(row.boxNumber)) ?? 0,
    stateWords: FBA_PACKED_BOX_STATE_WORDS[facts.state], packedBy: row.packedBy, packedByName: names.get(row.packedBy) ?? null, version: row.version,
    planned: planned.find((p) => p.boxNumber === row.boxNumber) ?? null,
    createdAt: row.createdAt.toISOString(), updatedAt: row.updatedAt.toISOString(),
  }
}

const PLAN_SELECT = {
  id: true, planId: true, status: true, channelConnectionId: true, marketplaceId: true, packing: true, steps: true, nextCheckAt: true,
  lines: { select: { productId: true, msku: true, quantity: true, prepOwner: true, labelOwner: true, product: { select: { sku: true, fnsku: true } } } },
} satisfies Prisma.FbaInboundPlanV2Select
type PlanRow = Prisma.FbaInboundPlanV2GetPayload<{ select: typeof PLAN_SELECT }>

async function planOf(db: Db, planId: unknown): Promise<PlanRow> {
  if (typeof planId !== 'string' || !planId.trim()) throw refused('Name the plan')
  const plan = await db.fbaInboundPlanV2.findFirst({ where: { id: planId }, select: PLAN_SELECT })
  if (!plan) throw new FbaPackingError('NOT_FOUND', `No FBA plan ${planId}`)
  return plan
}

const packingOf = (plan: PlanRow): FbaPackingSnapshot | null => {
  const p = plan.packing as unknown as FbaPackingSnapshot | null
  return p && Array.isArray(p.groups) ? p : null
}
const linesOf = (plan: PlanRow): FbaPackingLine[] =>
  plan.lines.map((l) => ({ productId: l.productId, sku: l.product.sku, msku: l.msku, quantity: l.quantity, prepOwner: l.prepOwner, labelOwner: l.labelOwner }))

/** The plan's market box content mode (FB-10); no row = API. MANUAL is never stored: it is a person's choice on send. */
async function contentModeOf(plan: PlanRow): Promise<FbaPackingContentMode> {
  const code = plan.marketplaceId ? MARKETPLACE_ID_TO_CODE[plan.marketplaceId] : null
  if (!code) return 'API'
  const row = await prisma.fbaMarketSetting.findFirst({ where: { marketplace: code }, select: { boxContentMode: true } })
  return row?.boxContentMode === 'BARCODE_2D' ? 'BARCODE_2D' : 'API'
}

async function photoCounts(planId: string): Promise<Map<string, number>> {
  const rows = await prisma.fbaProofFile.findMany({ where: { planId, kind: 'BOX_PHOTO', deletedAt: null, boxRef: { not: null } }, select: { boxRef: true } })
  const out = new Map<string, number>()
  for (const r of rows) out.set(r.boxRef!, (out.get(r.boxRef!) ?? 0) + 1)
  return out
}

/** The exceptions a send raises, in FB-13's words (fixes included). */
function exceptionsOf(codes: readonly string[], mode: FbaPackingContentMode, unverifiedSkus: string[]): FbaException[] {
  if (!codes.length) return []
  const all = fbaExceptionsFor({
    market: { termsAccepted: true, palletConfirmed: true, boxContentMode: mode, capacity: null },
    weightUnverified: unverifiedSkus,
  })
  return all.filter((e) => codes.includes(e.code))
}

/** The differences from the plan with their accepts. A box Amazon has as it is (SENT) waits for nobody. */
function differencesOf(rows: readonly BoxRow[], planned: readonly FbaPlannedBox[], names: ReadonlyMap<string, string>): FbaPackingDifference[] {
  const byNumber = new Map(rows.map((r) => [r.boxNumber, r]))
  return planDifferences(rows.map(factsOf), planned).map((d) => {
    const row = byNumber.get(d.boxNumber)!
    const accept = acceptFor(differenceAcceptsOf(row.acceptedDifferences), d)
    return {
      ...d, boxId: row.id, accepted: accept ? { at: accept.at, byName: names.get(accept.by) ?? null } : null,
      open: !accept && row.packedAt !== null && row.state !== 'SENT',
    }
  })
}
const differencesWords = (n: number) => `${n} ${n === 1 ? 'difference' : 'differences'} from the plan to accept first`

export const writesOn = (): boolean => amazon.inboundWritesEnabled()

export async function listBoxes(planId: unknown): Promise<FbaPackingView> {
  const plan = await planOf(prisma, planId)
  const rows = await prisma.fbaPackedBox.findMany({ where: { planId: plan.id }, orderBy: { boxNumber: 'asc' } })
  const packing = packingOf(plan)
  const planned = plannedBoxesOf(packing)
  const photos = await photoCounts(plan.id)
  const names = await personNames(prisma, rows.flatMap((r) => [r.packedBy, ...differenceAcceptsOf(r.acceptedDifferences).map((a) => a.by)]))
  const mode = await contentModeOf(plan)
  const facts = rows.map(factsOf)
  const built = buildPackingPayload({ mode, boxes: facts, lines: linesOf(plan), groups: packing?.groups ?? [] })
  const mustFix = [...built.mustFix]
  if (!plan.planId) mustFix.push({ code: 'NO_GROUP', boxNumber: null, words: 'The plan is not at Amazon yet: send it first' })
  const placed = PLACED.includes(plan.status) || placementSent(plan.steps)
  const sendable = !placed && (FBA_PACKING_SENDABLE as readonly string[]).includes(plan.status)
  const busy = isBusy(plan)
  const differences = differencesOf(rows, planned, names)
  const toAccept = differences.filter((d) => d.open).length
  const canSend = !mustFix.length && !toAccept && !!plan.planId && sendable && !busy
  const closed = facts.filter((b) => b.packedAt).length
  const words = placed
    ? 'Placement is confirmed at Amazon: a changed box goes as a content update (see the preview)'
    : rows.length && closed < rows.length
      ? `Nothing goes to Amazon until all ${Math.max(rows.length, planned.length)} are closed`
      : mustFix.length ? `${mustFix.length} to fix before Amazon gets the real boxes`
        : toAccept ? `${differencesWords(toAccept)}, or reopen the box`
        : busy ? BUSY_WORDS
        : RE_PLACE.includes(plan.status) ? NEW_OPTIONS_WORDS
        : 'Send to Amazon sends the weighed boxes (sizes, weights, contents). Changing a box later means asking Amazon for placement again.'
  return {
    planId: plan.id, planStatus: plan.status, amazonPlanId: plan.planId, contentMode: mode, contentWords: FBA_PACKING_CONTENT_WORDS[mode],
    boxes: rows.map((r) => viewOf(r, planned, photos, names)),
    unopenedBoxes: unopenedPlanBoxes(planned, new Set(rows.map((r) => r.boxNumber)), new Map(plan.lines.map((l) => [l.productId, l.product.sku]))),
    plannedBoxes: planned.length,
    totals: {
      boxes: rows.length, closed, units: built.units, plannedUnits: plan.lines.reduce((s, l) => s + l.quantity, 0), weightKg: built.weightKg,
      plannedWeightKg: Math.round(planned.reduce((s, b) => s + b.weightKg, 0) * 100) / 100,
    },
    differences, mustFix, exceptions: exceptionsOf(built.exceptions, mode, built.unverifiedSkus),
    canSend, writesOn: writesOn(), words,
  }
}

/* ── writing ──────────────────────────────────────────────────────────────────────────────────── */

const TX_OPTIONS = { isolationLevel: 'ReadCommitted' as const, maxWait: 5_000, timeout: 30_000 }

/** Every write of a plan's boxes holds the plan's row: two packers never pass the plan's units together. */
async function lockPlan(tx: Prisma.TransactionClient, planId: string): Promise<PlanRow> {
  await tx.$queryRaw`SELECT id FROM "FbaInboundPlanV2" WHERE id = ${planId} FOR UPDATE`
  return planOf(tx, planId)
}

function positive(name: string, value: unknown, max: number): number {
  const n = typeof value === 'string' && value.trim() ? Number(value) : value
  if (typeof n !== 'number' || !Number.isFinite(n) || n <= 0 || n > max) throw refused(`${name} is a number above 0, at most ${max}`)
  return n
}
const cm1 = (v: number) => Math.round(v * 10) / 10
const kg2 = (v: number) => Math.round(v * 100) / 100
const optionalText = (name: string, value: unknown, max: number): string | null => {
  if (value === undefined || value === null || value === '') return null
  if (typeof value !== 'string' || value.length > max) throw refused(`${name} is text of at most ${max} characters`)
  return value.trim() || null
}

function assertBoxLimits(n: number, facts: Pick<FbaPackedBoxFacts, 'lengthCm' | 'widthCm' | 'heightCm' | 'weightKg' | 'contents'>): void {
  const problems = boxLimitProblems({ boxNumber: n, ...facts, units: unitsIn(facts) })
  if (problems.length) throw new FbaPackingError('REFUSED', problems.map((p) => p.words).join('; '), { problems })
}

export interface FbaBoxOpenBody { boxNumber?: unknown; packingGroupId?: unknown; lengthCm?: unknown; widthCm?: unknown; heightCm?: unknown }

/** Open a box: the next number, or the one named; size from the plan's box of that number unless given. */
export async function openBox(planId: unknown, body: FbaBoxOpenBody, who: FbaAutoActor): Promise<FbaPackedBoxView> {
  const row = await prisma.$transaction(async (tx) => {
    const plan = await lockPlan(tx, (await planOf(tx, planId)).id)
    if (PLACED.includes(plan.status) || plan.status === 'CANCELLED' || plan.status === 'CANCELLING') {
      throw new FbaPackingError('WRONG_STATE', `The plan is ${plan.status}: no new box can be opened`)
    }
    const existing = await tx.fbaPackedBox.findMany({ where: { planId: plan.id }, select: { boxNumber: true, packedBy: true, packedAt: true } })
    const n = body.boxNumber === undefined || body.boxNumber === null || body.boxNumber === ''
      ? existing.reduce((m, b) => Math.max(m, b.boxNumber), 0) + 1
      : Number(body.boxNumber)
    if (!Number.isInteger(n) || n < 1 || n > 10_000) throw refused('boxNumber is a whole number from 1 to 10,000')
    const taken = existing.find((b) => b.boxNumber === n)
    if (taken) throw new FbaPackingError('CONFLICT', `Box ${n} is already ${taken.packedAt ? 'packed' : 'open'} (by ${taken.packedBy}): read the boxes again`)
    const planned = plannedBoxesOf(packingOf(plan)).find((b) => b.boxNumber === n) ?? null
    const groups = (packingOf(plan)?.groups ?? []).map((g) => g.packingGroupId)
    const group = optionalText('packingGroupId', body.packingGroupId, 128) ?? planned?.packingGroupId ?? (groups.length === 1 ? groups[0] : null)
    if (group && groups.length && !groups.includes(group)) throw refused(`Amazon's packing groups of this plan are ${groups.join(', ')}`)
    const side = (name: string, value: unknown, fallback: number | undefined) =>
      (value === undefined || value === null || value === '' ? (fallback === undefined ? null : cm1(fallback)) : cm1(positive(name, value, 999)))
    const sizes = {
      lengthCm: side('lengthCm', body.lengthCm, planned?.lengthCm), widthCm: side('widthCm', body.widthCm, planned?.widthCm),
      heightCm: side('heightCm', body.heightCm, planned?.heightCm),
    }
    try {
      return await tx.fbaPackedBox.create({ data: { planId: plan.id, boxNumber: n, packingGroupId: group, ...sizes, packedBy: who.actor } })
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') throw new FbaPackingError('CONFLICT', `Box ${n} was opened by someone else just now: read the boxes again`)
      throw error
    }
  }, TX_OPTIONS)
  const plan = await planOf(prisma, row.planId)
  return viewOf(row, plannedBoxesOf(packingOf(plan)), new Map(), await personNames(prisma, [row.packedBy]))
}

export interface FbaBoxChangeBody {
  version?: unknown
  /** One scan: a SKU, Amazon SKU, FNSKU or product id; units default 1 (negative = take out, "Undo the scan"). */
  scan?: { code?: unknown; units?: unknown } | null
  /** The whole contents at once: [{ productId, units }]. */
  contents?: unknown
  lengthCm?: unknown
  widthCm?: unknown
  heightCm?: unknown
  /** SCALE (a reading, kept as SCALE_WEIGHT proof), TYPED, or TEMPLATE (the plan's box weight). */
  weight?: { kg?: unknown; source?: unknown; takenAt?: unknown } | null
  /** A BOX_PHOTO proof of this plan (POST …/proof with boxRef = the box number). */
  photoProofId?: unknown
  packingGroupId?: unknown
  close?: unknown
  reopen?: unknown
  /** Take over a box someone else is packing. */
  takeOver?: unknown
}

/** Resolve a scanned code against the plan's lines. */
function lineFor(plan: PlanRow, code: string) {
  const c = code.trim().toUpperCase()
  return plan.lines.find((l) => l.productId === code.trim() || l.product.sku.toUpperCase() === c || (l.msku ?? '').toUpperCase() === c || (l.product.fnsku ?? '').toUpperCase() === c) ?? null
}

/**
 * Change a box (PATCH). The version must be the one read; a change by someone else meanwhile → 409 CONFLICT with the
 * server's sentence. A SCALE weight is kept as proof (SCALE_WEIGHT) before the box is written.
 */
export async function changeBox(
  planId: unknown, boxId: unknown, body: FbaBoxChangeBody, who: FbaAutoActor,
  options: { now?: Date; storage?: ProofStorage } = {},
): Promise<FbaPackedBoxView> {
  const now = options.now ?? new Date()
  if (typeof boxId !== 'string' || !boxId) throw refused('Name the box')
  const version = typeof body.version === 'string' ? Number(body.version) : body.version
  if (typeof version !== 'number' || !Number.isInteger(version) || version < 1) throw refused('Send the version you read (a whole number)')
  const close = body.close === true
  const reopen = body.reopen === true
  if (close && reopen) throw refused('Close or reopen, not both')

  const plan0 = await planOf(prisma, planId)
  const before = await prisma.fbaPackedBox.findFirst({ where: { id: boxId, planId: plan0.id } })
  if (!before) throw new FbaPackingError('NOT_FOUND', `No box ${boxId} in this plan`)
  const conflict = (row: BoxRow) => new FbaPackingError(
    'CONFLICT',
    `Changed by someone else: box ${row.boxNumber} is now at version ${row.version} (${FBA_PACKED_BOX_STATE_WORDS[row.state as FbaPackedBoxState]}, ${row.packedBy}, ${row.updatedAt.toISOString()}). Read it again.`,
    { version: row.version },
  )
  if (before.version !== version) throw conflict(before)

  // The weight first: a scale reading is kept as proof (outside the box's transaction; a reading is a record either way).
  let weight: { kg: number; source: FbaWeightSource; verified: boolean; scaleProofId: string | null } | null = null
  if (body.weight) {
    const source = body.weight.source
    if (!isFbaWeightSource(source)) throw refused('weight.source is SCALE, TYPED or TEMPLATE')
    if (source === 'TEMPLATE') {
      const planned = plannedBoxesOf(packingOf(plan0)).find((b) => b.boxNumber === before.boxNumber)
      if (!planned) throw refused(`Box ${before.boxNumber} has no template weight in the plan: weigh it`)
      weight = { kg: kg2(planned.weightKg), source, verified: false, scaleProofId: null }
    } else {
      const kgValue = kg2(positive('weight.kg', body.weight.kg, 1_500))
      weight = { kg: kgValue, source, verified: false, scaleProofId: null }
    }
    // Refuse an over-limit weight before anything is kept.
    const facts = factsOf(before)
    assertBoxLimits(before.boxNumber, { ...facts, weightKg: weight.kg })
    if (source === 'SCALE') {
      const proof = await addProof(plan0.id, {
        kind: 'SCALE_WEIGHT', boxRef: String(before.boxNumber), weightGrams: Math.round(weight.kg * 1000), takenAt: body.weight.takenAt,
      }, who, { now, storage: options.storage })
      weight = { ...weight, verified: true, scaleProofId: proof.proof.id }
    }
  }

  const row = await prisma.$transaction(async (tx) => {
    const plan = await lockPlan(tx, plan0.id)
    const current = await tx.fbaPackedBox.findFirst({ where: { id: boxId, planId: plan.id } })
    if (!current) throw new FbaPackingError('NOT_FOUND', `No box ${boxId} in this plan`)
    if (current.version !== version) throw conflict(current)
    const n = current.boxNumber
    const isOpen = current.packedAt === null
    if (isOpen && current.packedBy !== who.actor && body.takeOver !== true) {
      throw new FbaPackingError('LOCKED', `Box ${n} is being packed by ${current.packedBy}: take it over to change it`, { packedBy: current.packedBy })
    }
    const facts = factsOf(current)
    let contents = facts.contents
    let changedForAmazon = false
    const data: Prisma.FbaPackedBoxUpdateManyMutationInput = {}

    // Contents: a scan, or the whole list.
    if (body.scan || body.contents !== undefined) {
      if (!isOpen) throw new FbaPackingError('WRONG_STATE', `Box ${n} is closed: reopen it to change what is in it`)
      const planned = plannedBoxesOf(packingOf(plan))
      const others = await tx.fbaPackedBox.findMany({ where: { planId: plan.id, id: { not: current.id } }, select: { boxNumber: true, contents: true } })
      const packedElsewhere = (productId: string) => others.reduce((s, o) => s + contentsOf(o.contents).filter((c) => c.productId === productId).reduce((t, c) => t + c.units, 0), 0)
      const itemOf = (line: PlanRow['lines'][number], units: number): FbaPackedBoxItem => ({ productId: line.productId, sku: line.product.sku, msku: line.msku, fnsku: line.product.fnsku, units })
      const checkPlan = (line: PlanRow['lines'][number], units: number) => {
        const elsewhere = packedElsewhere(line.productId)
        if (units + elsewhere > line.quantity) {
          const where = others.filter((o) => contentsOf(o.contents).some((c) => c.productId === line.productId)).map((o) => o.boxNumber).sort((a, b) => a - b)
          throw refused(`${line.product.sku}: the plan sends ${line.quantity}; ${elsewhere} are already in ${where.length ? `boxes ${where.join(', ')}` : 'other boxes'}, so box ${n} takes at most ${Math.max(0, line.quantity - elsewhere)}`)
        }
      }
      if (body.scan) {
        const code = typeof body.scan.code === 'string' ? body.scan.code : ''
        if (!code.trim()) throw refused('Scan an item, a box label, or type a SKU')
        const units = body.scan.units === undefined || body.scan.units === null ? 1 : Number(body.scan.units)
        if (!Number.isInteger(units) || units === 0 || Math.abs(units) > 10_000) throw refused('scan.units is a whole number, not 0')
        const line = lineFor(plan, code)
        if (!line) throw new FbaPackingError('WRONG_BOX', `Not in this plan: ${code.trim()}`)
        if (units > 0) {
          const wrong = wrongScanWords(n, line.productId, line.product.sku, planned)
          if (wrong) throw new FbaPackingError('WRONG_BOX', wrong, { sku: line.product.sku })
        }
        const had = contents.find((c) => c.productId === line.productId)?.units ?? 0
        const next = had + units
        if (next < 0) throw refused(`Box ${n} holds ${had} of ${line.product.sku}`)
        if (units > 0) checkPlan(line, next)
        contents = [...contents.filter((c) => c.productId !== line.productId), ...(next > 0 ? [itemOf(line, next)] : [])]
      } else {
        if (!Array.isArray(body.contents)) throw refused('contents is a list of { productId, units }')
        const seen = new Set<string>()
        const list: FbaPackedBoxItem[] = []
        for (const entry of body.contents as Array<{ productId?: unknown; units?: unknown }>) {
          const line = typeof entry?.productId === 'string' ? plan.lines.find((l) => l.productId === entry.productId) : null
          if (!line) throw new FbaPackingError('WRONG_BOX', `Not in this plan: ${String(entry?.productId ?? '')}`)
          if (seen.has(line.productId)) throw refused(`${line.product.sku} is listed twice`)
          seen.add(line.productId)
          const units = Number(entry.units)
          if (!Number.isInteger(units) || units < 0) throw refused(`${line.product.sku}: units is a whole number from 0`)
          if (!units) continue
          checkPlan(line, units)
          list.push(itemOf(line, units))
        }
        contents = list
      }
      contents = [...contents].sort((a, b) => a.sku.localeCompare(b.sku))
      data.contents = contents as unknown as Prisma.InputJsonValue
      changedForAmazon = true
    }

    // Size.
    const sizes = { lengthCm: facts.lengthCm, widthCm: facts.widthCm, heightCm: facts.heightCm }
    for (const side of ['lengthCm', 'widthCm', 'heightCm'] as const) {
      if (body[side] === undefined) continue
      sizes[side] = cm1(positive(side, body[side], 999))
      data[side] = sizes[side]
      changedForAmazon = true
    }
    let weightKg = facts.weightKg
    if (weight) {
      weightKg = weight.kg
      Object.assign(data, { weightKg: weight.kg, weightSource: weight.source, weightVerified: weight.verified, scaleProofId: weight.scaleProofId })
      changedForAmazon = true
    }
    assertBoxLimits(n, { ...sizes, weightKg, contents })

    if (body.packingGroupId !== undefined) {
      const groups = (packingOf(plan)?.groups ?? []).map((g) => g.packingGroupId)
      const group = optionalText('packingGroupId', body.packingGroupId, 128)
      if (group && groups.length && !groups.includes(group)) throw refused(`Amazon's packing groups of this plan are ${groups.join(', ')}`)
      data.packingGroupId = group
      changedForAmazon = true
    }

    if (body.photoProofId !== undefined && body.photoProofId !== null) {
      if (typeof body.photoProofId !== 'string') throw refused('photoProofId names a BOX_PHOTO proof')
      const proof = await tx.fbaProofFile.findFirst({ where: { id: body.photoProofId, planId: plan.id, deletedAt: null }, select: { kind: true, boxRef: true } })
      if (!proof || proof.kind !== 'BOX_PHOTO') throw refused('photoProofId names a BOX_PHOTO proof of this plan')
      if (proof.boxRef !== null && proof.boxRef !== String(n)) throw refused(`That photo is of box ${proof.boxRef}`)
      data.photoProofId = body.photoProofId
    }

    let packedAt = current.packedAt
    if (close) {
      if (!contents.reduce((s, c) => s + c.units, 0)) throw refused(`Box ${n} is empty: scan what is in it first`)
      if (packedAt === null) { packedAt = now; changedForAmazon = true }
    }
    if (reopen && packedAt !== null) { packedAt = null; changedForAmazon = true }
    data.packedAt = packedAt
    if (body.takeOver === true && current.packedBy !== who.actor) data.packedBy = who.actor

    const wasSent = current.state === 'SENT' || current.state === 'CHANGED'
    const weighed = [sizes.lengthCm, sizes.widthCm, sizes.heightCm, weightKg].every((v) => typeof v === 'number')
    data.state = wasSent ? (changedForAmazon || current.state === 'CHANGED' ? 'CHANGED' : 'SENT') : packedAt === null ? 'OPEN' : weighed ? 'WEIGHED' : 'PACKED'
    data.version = { increment: 1 }
    // Amazon gets another box than the one a person accepted: the accepts end.
    if (changedForAmazon) data.acceptedDifferences = []

    const done = await tx.fbaPackedBox.updateMany({ where: { id: current.id, version }, data })
    if (done.count === 0) throw conflict((await tx.fbaPackedBox.findFirst({ where: { id: current.id } })) ?? current)
    return tx.fbaPackedBox.findFirstOrThrow({ where: { id: current.id } })
  }, TX_OPTIONS)

  const plan = await planOf(prisma, row.planId)
  return viewOf(row, plannedBoxesOf(packingOf(plan)), await photoCounts(row.planId), await personNames(prisma, [row.packedBy]))
}

/* ── accept one difference (FW-30) ────────────────────────────────────────────────────────────── */

export interface FbaDifferenceAcceptBody {
  version?: unknown
  kind?: unknown
  /** The difference as it was read: an accept is for these numbers only. */
  words?: unknown
}

/** A person accepts one difference of a closed box. Refused when the box or the plan changed since it was read. */
export async function acceptDifference(
  planId: unknown, boxId: unknown, body: FbaDifferenceAcceptBody, who: FbaAutoActor, options: { now?: Date } = {},
): Promise<FbaPackingDifference> {
  if (!who.userId) throw new FbaPackingError('FORBIDDEN', 'A signed-in person accepts a difference')
  if (typeof boxId !== 'string' || !boxId) throw refused('Name the box')
  const { kind, words } = body
  const version = Number(body.version)
  if (body.version === undefined || body.version === null || !Number.isInteger(version) || version < 1) throw refused('Send the version you read (a whole number)')
  if (typeof words !== 'string' || !words.trim()) throw refused('Send the words of the difference you read')
  const at = (options.now ?? new Date()).toISOString()
  const { row, planned, difference } = await prisma.$transaction(async (tx) => {
    const plan = await lockPlan(tx, (await planOf(tx, planId)).id)
    if (PLACED.includes(plan.status) || placementSent(plan.steps) || plan.status === 'CANCELLED' || plan.status === 'CANCELLING') {
      throw new FbaPackingError('WRONG_STATE', 'The boxes of this plan do not go to Amazon any more: there is nothing left to accept')
    }
    const current = await tx.fbaPackedBox.findFirst({ where: { id: boxId, planId: plan.id } })
    if (!current) throw new FbaPackingError('NOT_FOUND', `No box ${boxId} in this plan`)
    const boxes = plannedBoxesOf(packingOf(plan))
    const found = planDifferences([factsOf(current)], boxes).find((d) => d.kind === kind && d.words === words)
    if (current.version !== version || !found) {
      throw new FbaPackingError('CONFLICT', `Box ${current.boxNumber} or the plan changed since you read it. Read it again.`, { version: current.version })
    }
    if (current.packedAt === null) throw new FbaPackingError('WRONG_STATE', `Box ${current.boxNumber} is open: close it first`)
    const accepts = differenceAcceptsOf(current.acceptedDifferences)
    if (acceptFor(accepts, found)) return { row: current, planned: boxes, difference: found }
    const next = [...accepts, { kind: found.kind, words: found.words, by: who.actor, at }]
    return {
      row: await tx.fbaPackedBox.update({ where: { id: current.id }, data: { acceptedDifferences: next as unknown as Prisma.InputJsonValue, version: { increment: 1 } } }),
      planned: boxes, difference: found,
    }
  }, TX_OPTIONS)
  await auditLogService.write({
    userId: who.userId, entityType: 'FbaPackedBox', entityId: row.id, action: 'fba_difference_accepted',
    after: { planId: row.planId, boxNumber: row.boxNumber, kind: difference.kind, words: difference.words }, metadata: { by: who.actor },
  }).catch(() => undefined)
  const names = await personNames(prisma, differenceAcceptsOf(row.acceptedDifferences).map((a) => a.by))
  return differencesOf([row], planned, names).find((d) => d.kind === difference.kind && d.words === difference.words)!
}

/* ── send ─────────────────────────────────────────────────────────────────────────────────────── */

export interface FbaPackingSendBody {
  /** Exception codes a person accepts for this send (MANUAL_BOX_COUNT, WEIGHT_UNVERIFIED). */
  accept?: unknown
  /** Boxes counted by hand at Amazon this time (MANUAL_PROCESS). */
  manual?: unknown
}

/**
 * Send the real boxes to Amazon (setPackingInformation). Refused while a must-fix is left (409 NOT_READY), a difference from
 * the plan is not accepted (409 NOT_ACCEPTED) or an exception
 * is not accepted by a person (409 EXCEPTION). Amazon writes off → HELD: nothing is sent and no box changes.
 */
export async function sendPacking(planId: unknown, body: FbaPackingSendBody, who: FbaAutoActor): Promise<FbaPackingSendAnswer> {
  const { plan, rows, built, payload, mode, accept, exceptions } = await checkedPacking(planId, body)
  if (accept.length && !who.userId) throw new FbaPackingError('FORBIDDEN', 'A signed-in person accepts an exception')
  const accepted = exceptions.map((e) => e.code)
  const answerOf = (status: 'SENT' | 'HELD', operationId: string | null, words: string): FbaPackingSendAnswer => ({
    status, sent: status === 'SENT', operationId, payload, boxes: built.boxes, units: built.units, weightKg: built.weightKg,
    contentMode: mode, accepted, words,
  })
  const heldWords = `Amazon writes are off on this server (${FBA_WRITES_ENV} is not 1): nothing was sent. The ${built.boxes} boxes wait here.`
  if (!amazon.inboundWritesEnabled()) return answerOf('HELD', null, heldWords)

  // FW-30: at PLACING / QUOTING / WAITING_FOR_CHOICE the plan is held while the boxes go, so no run and no pick of the old
  // options passes it; then Amazon is asked for placement again.
  const rePlace = RE_PLACE.includes(plan.status)
  if (rePlace) {
    const now = new Date()
    const held = await prisma.fbaInboundPlanV2.updateMany({
      where: { id: plan.id, status: plan.status, OR: [{ nextCheckAt: null }, { nextCheckAt: { lte: now } }] },
      data: { nextCheckAt: new Date(now.getTime() + FBA_LEASE_MS) },
    })
    if (held.count !== 1) throw new FbaPackingError('WRONG_STATE', `${BUSY_WORDS}. Nothing was sent.`)
  }
  const letGo = async () => {
    if (rePlace) await prisma.fbaInboundPlanV2.updateMany({ where: { id: plan.id, status: plan.status }, data: { nextCheckAt: plan.status === 'WAITING_FOR_CHOICE' ? null : new Date() } })
  }

  // The same boxes never go twice (boxes-once.ts): the intent is in the plan's log before anything leaves.
  const fingerprint = boxesFingerprint(payload)
  const unchanged = rows.every((r) => r.state === 'SENT')
  let claim: BoxesClaim
  try {
    claim = await claimBoxes(plan, payload, fingerprint, built.boxes, unchanged)
  } catch (error) {
    await letGo()
    throw error
  }
  if (claim.same) {
    // Packed exactly as Amazon already has them: nothing goes, Amazon's options stay, the boxes here read as sent.
    const marked = await markRealBoxesSent(plan.id)
    await letGo()
    await auditLogService.write({
      userId: who.userId, entityType: 'FbaInboundPlanV2', entityId: plan.id, action: 'fba_packing_sent',
      after: { operationId: null, boxes: built.boxes, units: built.units, weightKg: built.weightKg, contentMode: mode, accepted },
      metadata: { amazonPlanId: plan.planId, boxesMarkedSent: marked, by: who.actor, sameAsAmazonHas: true },
    }).catch(() => undefined)
    return answerOf('SENT', null, `Amazon already has exactly these ${built.boxes} boxes (${built.units} units, ${built.weightKg} kg), so nothing went again. Its options stay.`)
  }
  let operationId: string | null = null
  if (claim.send) {
    try {
      operationId = (await amazon.setPackingInformation(plan.channelConnectionId, plan.planId, payload)).operationId
    } catch (error) {
      const unclear = !notTaken(error)
      await changeIntent(plan.id, claim.startedAt, (entry) => (unclear ? { ...entry, unclear: true } : null))
      await letGo()
      if (error instanceof amazon.InboundWritesOff) return answerOf('HELD', null, heldWords)
      if (error instanceof amazon.AmazonInboundError || unclear) {
        const words = error instanceof Error ? error.message : String(error)
        throw new FbaPackingError('AMAZON_REFUSED', unclear ? `${words}. ${FBA_BOXES_UNCLEAR_WORDS}` : words, error instanceof amazon.AmazonInboundError ? { status: error.status, errors: error.errors } : {})
      }
      throw error
    }
  }
  const sent = { count: await markRealBoxesSent(plan.id) }
  await logPackingOperation(plan.id, claim.startedAt, operationId, fingerprint, rePlace ? plan.lines.map((l) => l.productId) : null)
  await auditLogService.write({
    userId: who.userId, entityType: 'FbaInboundPlanV2', entityId: plan.id, action: 'fba_packing_sent',
    after: { operationId, boxes: built.boxes, units: built.units, weightKg: built.weightKg, contentMode: mode, accepted },
    metadata: { amazonPlanId: plan.planId, boxesMarkedSent: sent.count, by: who.actor },
  }).catch(() => undefined)
  return answerOf('SENT', operationId, `${claim.send ? '' : 'Amazon already had them from the last send, so nothing went again. '}Amazon has the ${built.boxes} weighed boxes (${built.units} units, ${built.weightKg} kg). ${rePlace ? 'It is working out new options now: pick one when they are in.' : 'Changing a box later means asking Amazon for placement again.'}`)
}
/** Everything a send of the real boxes asks first. Reads only; throws what blocks it. */
async function checkedPacking(planId: unknown, body: FbaPackingSendBody) {
  const plan = await planOf(prisma, planId)
  if (PLACED.includes(plan.status) || placementSent(plan.steps)) {
    throw new FbaPackingError('WRONG_STATE', 'Placement is confirmed at Amazon: the boxes can only change by a content update (see the preview)')
  }
  if (!(FBA_PACKING_SENDABLE as readonly string[]).includes(plan.status)) {
    throw new FbaPackingError('WRONG_STATE', `The plan is ${plan.status}: Amazon takes the boxes once it has made the plan's packing groups`)
  }
  if (!plan.planId || !plan.channelConnectionId) throw new FbaPackingError('WRONG_STATE', 'The plan is not at Amazon yet: send it first')
  const accept = Array.isArray(body.accept) ? body.accept.filter((c): c is string => typeof c === 'string') : []
  if (body.accept !== undefined && !Array.isArray(body.accept)) throw refused('accept is a list of exception codes')
  const mode: FbaPackingContentMode = body.manual === true ? 'MANUAL' : await contentModeOf(plan)

  const rows = await prisma.fbaPackedBox.findMany({ where: { planId: plan.id }, orderBy: { boxNumber: 'asc' } })
  const built = buildPackingPayload({ mode, boxes: rows.map(factsOf), lines: linesOf(plan), groups: packingOf(plan)?.groups ?? [] })
  if (built.mustFix.length || !built.payload) {
    throw new FbaPackingError('NOT_READY', `${built.mustFix.length} to fix before Amazon gets the real boxes: ${built.mustFix[0]?.words ?? 'no box'}`, { mustFix: built.mustFix })
  }
  const toAccept = differencesOf(rows, plannedBoxesOf(packingOf(plan)), new Map()).filter((d) => d.open)
  if (toAccept.length) {
    throw new FbaPackingError('NOT_ACCEPTED', `${differencesWords(toAccept.length)}: ${toAccept[0].words}`, { differences: toAccept })
  }
  const exceptions = exceptionsOf(built.exceptions, mode, built.unverifiedSkus)
  const open = exceptions.filter((e) => !accept.includes(e.code))
  if (open.length) {
    throw new FbaPackingError('EXCEPTION', `${open.map((e) => e.words).join(' ')} A person accepts it for this send, or fixes it first.`, { exceptions: open })
  }
  return { plan, rows, built, payload: built.payload, mode, accept, exceptions }
}

export interface FbaPackingCheck {
  boxes: number
  units: number
  weightKg: number
  accepted: string[]
  /** What exactly would go (boxes-once.ts). */
  fingerprint: string
  /** The options Amazon gave are replaced by new ones. */
  newOptions: boolean
  /** The last send had no clear answer: Amazon is read before anything goes. */
  readsAmazonFirst: boolean
  /** Amazon has exactly these boxes from the plan: nothing goes, they are only marked as sent here. */
  alreadyThere: boolean
}
/** What `sendPacking` would send now, with the same refusals, the repeat guard too. Reads only; Amazon is not called. */
export async function checkPacking(planId: unknown, body: FbaPackingSendBody): Promise<FbaPackingCheck> {
  const { plan, rows, built, payload, exceptions } = await checkedPacking(planId, body)
  if (isBusy(plan)) throw new FbaPackingError('WRONG_STATE', `${BUSY_WORDS}. Nothing was sent.`)
  const fingerprint = boxesFingerprint(payload)
  const unchanged = rows.every((r) => r.state === 'SENT')
  const alreadyThere = !unchanged && boxesStanding(plan.steps, fingerprint, new Date()).state === 'SENT'
  const standing = alreadyThere ? null : assertNotSent(plan.steps, fingerprint, unchanged, null)
  return {
    boxes: built.boxes, units: built.units, weightKg: built.weightKg, accepted: exceptions.map((e) => e.code), fingerprint,
    newOptions: !alreadyThere && RE_PLACE.includes(plan.status), readsAmazonFirst: standing?.state === 'UNCLEAR', alreadyThere,
  }
}

/**
 * FB-17 — the runner's BOXES step takes the real boxes when they are all closed, nothing is left to fix and no difference or
 * exception waits for a person (else null: the runner sends the planned boxes, and the packing station sends the real
 * ones later with a person's accept). Read only.
 */
export async function readyRealPacking(planRowId: string): Promise<{ payload: FbaPackingPayload; boxes: number; units: number; weightKg: number; contentMode: FbaPackingContentMode } | null> {
  const plan = await planOf(prisma, planRowId)
  const rows = await prisma.fbaPackedBox.findMany({ where: { planId: plan.id }, orderBy: { boxNumber: 'asc' } })
  if (!rows.length) return null
  const mode = await contentModeOf(plan)
  if (mode === 'MANUAL') return null
  const built = buildPackingPayload({ mode, boxes: rows.map(factsOf), lines: linesOf(plan), groups: packingOf(plan)?.groups ?? [] })
  if (built.mustFix.length || !built.payload || built.exceptions.length) return null
  if (differencesOf(rows, plannedBoxesOf(packingOf(plan)), new Map()).some((d) => d.open)) return null
  return { payload: built.payload, boxes: built.boxes, units: built.units, weightKg: built.weightKg, contentMode: mode }
}

/** The packed boxes Amazon now has (after the runner's or the station's send). */
export async function markRealBoxesSent(planRowId: string): Promise<number> {
  const sent = await prisma.fbaPackedBox.updateMany({
    where: { planId: planRowId, packedAt: { not: null }, state: { in: ['PACKED', 'WEIGHED', 'CHANGED', 'SENT'] } },
    data: { state: 'SENT', version: { increment: 1 } },
  })
  return sent.count
}

/** The repeat guard. `absent` = the unclear send Amazon was just read for ('' = none); null = only look. */
function assertNotSent(steps: unknown, fingerprint: string, unchanged: boolean, absent: string | null): BoxesStanding {
  const standing = boxesStanding(steps, fingerprint, new Date())
  const { state, entry } = standing
  // A send from before the hash was kept: the boxes are the same while none changed since.
  const before = state === 'CLEAR' && entry && entry.result !== 'FAILED' && !entry.boxes && (entry.note ?? '').startsWith('real boxes')
  if (state === 'SENT' || (before && unchanged)) throw new FbaPackingError('WRONG_STATE', 'Amazon already has exactly these boxes. Nothing was sent again.')
  if (state === 'GOING' || (state === 'UNCLEAR' && absent !== null && entry!.startedAt !== absent)) {
    throw new FbaPackingError('WRONG_STATE', 'The boxes are going to Amazon now: wait a moment. Nothing was sent again.')
  }
  return standing
}
type BoxesClaim = { send: boolean; startedAt: string; same?: true }
type StepsChange = (steps: FbaPlanStepEntry[], row: { status: string }) => FbaPlanStepEntry[]
/** One write of the step log, only over the row it was read from (the runner writes it too). */
async function writeSteps(planRowId: string, change: StepsChange): Promise<void> {
  for (let attempt = 0; attempt < 8; attempt++) {
    const row = await prisma.fbaInboundPlanV2.findFirst({ where: { id: planRowId }, select: { steps: true, status: true, updatedAt: true } })
    if (!row) throw new FbaPackingError('NOT_FOUND', `No FBA plan ${planRowId}`)
    const steps = change(Array.isArray(row.steps) ? (row.steps as unknown as FbaPlanStepEntry[]) : [], row)
    const moved = await prisma.fbaInboundPlanV2.updateMany({
      where: { id: planRowId, updatedAt: row.updatedAt },
      data: { steps: steps as unknown as Prisma.InputJsonValue, updatedAt: new Date(Math.max(Date.now(), row.updatedAt.getTime() + 1)) },
    })
    if (moved.count === 1) return
  }
  throw new FbaPackingError('CONFLICT', 'The plan keeps changing: read it again')
}
const isIntent = (entry: FbaPlanStepEntry, startedAt: string) => entry.call === 'setPackingInformation' && entry.startedAt === startedAt && !entry.operationId && entry.result === null
/** Change the intent of one send; null takes it away. */
const changeIntent = (planRowId: string, startedAt: string, change: (entry: FbaPlanStepEntry) => FbaPlanStepEntry | null): Promise<void> =>
  writeSteps(planRowId, (steps) => steps.flatMap((entry) => (isIntent(entry, startedAt) ? change(entry) ?? [] : [entry])))

/**
 * May these boxes go now? Refused when Amazon has exactly them, or a send is under way. After an unclear send Amazon is read
 * first: it has them → `send: false`. Else the intent is written (over the row it was judged on) and the caller sends.
 */
async function claimBoxes(plan: PlanRow, payload: FbaPackingPayload, fingerprint: string, count: number, unchanged: boolean): Promise<BoxesClaim> {
  const startedAt = new Date().toISOString()
  let absent: string | null = null
  const first = boxesStanding((await planOf(prisma, plan.id)).steps, fingerprint, new Date())
  if (first.state === 'SENT' && !unchanged) return { send: false, startedAt, same: true }
  if (first.state === 'UNCLEAR') {
    let there: boolean
    try {
      there = await amazonHasBoxes(plan.channelConnectionId!, plan.planId!, payload)
    } catch (error) {
      throw new FbaPackingError('WRONG_STATE', `Amazon gave no clear answer to the last send, and it cannot be read now (${error instanceof Error ? error.message : String(error)}). Nothing was sent: try again later.`)
    }
    if (there) return { send: false, startedAt: first.entry!.startedAt }
    if (first.mayBeLate) throw new FbaPackingError('WRONG_STATE', 'Amazon gave no clear answer to the last send and does not show the boxes yet. Nothing was sent: try again in 5 minutes.')
    absent = first.entry!.startedAt
  }
  await writeSteps(plan.id, (steps, row) => {
    if (row.status !== plan.status) throw new FbaPackingError('WRONG_STATE', 'The plan changed meanwhile: read it again. Nothing was sent.')
    assertNotSent(steps, fingerprint, unchanged, absent ?? '')
    const kept = steps.map((e) => (absent && isIntent(e, absent)
      ? { ...e, result: 'FAILED' as const, finishedAt: startedAt, problems: [{ code: 'NOT_AT_AMAZON', message: 'Amazon does not have these boxes: they go again', severity: 'WARNING', details: null }] } : e))
    return [...kept, {
      step: 'BOXES', call: 'setPackingInformation', operationId: null, shipmentId: null, startedAt, finishedAt: null, result: null, problems: [],
      note: `real boxes from the packing station (${count})`, boxes: fingerprint,
    }]
  })
  return { send: true, startedAt }
}

/**
 * FB-17 — the station's send in the plan's step log: the operation id is written on its intent so the runner polls it
 * (getInboundOperationStatus) before Amazon's placement is read or confirmed; never sent again. FW-30: with `rePlace` (the
 * plan's SKUs) the plan goes back to PLACING in the same write, so the old options cannot be picked; the BOXES entry ends
 * the step log's earlier PLACE round, so the runner asks for new ones.
 */
async function logPackingOperation(planRowId: string, startedAt: string, operationId: string | null, boxes: string, rePlace: readonly string[] | null): Promise<void> {
  for (let attempt = 0; attempt < 8; attempt++) {
    const row = await prisma.fbaInboundPlanV2.findFirst({ where: { id: planRowId }, select: { steps: true, status: true, currentStep: true, updatedAt: true } })
    if (!row) return
    const steps = Array.isArray(row.steps) ? (row.steps as unknown as FbaPlanStepEntry[]) : []
    // No operation id = Amazon had them already (the answer of that send was lost).
    const { unclear: _known, ...mine } = steps.find((e) => isIntent(e, startedAt)) ?? { step: 'BOXES' as const, call: 'setPackingInformation' as const, shipmentId: null, startedAt, problems: [], note: 'real boxes from the packing station' }
    const entry = { ...mine, boxes, operationId, finishedAt: operationId ? null : new Date().toISOString(), result: operationId ? 'IN_PROGRESS' : 'SUCCESS' } as FbaPlanStepEntry
    const back = rePlace && RE_PLACE.includes(row.status)
    // Stopped after its options: "Try again" / the resume asks for new ones from the boxes Amazon has now.
    const later = ['HELD', 'FAILED'].includes(row.status) && ['QUOTE', 'CONFIRM'].includes(row.currentStep ?? '')
    const moved = await prisma.fbaInboundPlanV2.updateMany({
      where: { id: planRowId, updatedAt: row.updatedAt },
      data: {
        steps: [...steps.filter((e) => !isIntent(e, startedAt)), entry] as unknown as Prisma.InputJsonValue, updatedAt: new Date(Math.max(Date.now(), row.updatedAt.getTime() + 1)),
        ...(later ? { currentStep: 'PLACE' } : {}),
        ...(back ? { status: 'PLACING', currentStep: 'PLACE', nextCheckAt: null, lastError: null, lastErrorAt: null } : {}),
      },
    })
    if (moved.count !== 1) continue
    if (back) {
      const { dispatchSoon, publishPlanChanged } = await import('./send.service.js')
      await prisma.$transaction((tx) => publishPlanChanged(tx as never, planRowId, 'PLACING', 'PLACE', rePlace))
      await dispatchSoon(planRowId)
    }
    return
  }
}

/* ── preview (after placement) ────────────────────────────────────────────────────────────────── */

/** What a content update would change per box vs the boxes Amazon placed. A read: nothing is sent. */
export async function packingPreview(planId: unknown): Promise<FbaPackingPreviewAnswer> {
  const plan = await planOf(prisma, planId)
  const rows = await prisma.fbaPackedBox.findMany({ where: { planId: plan.id }, orderBy: { boxNumber: 'asc' } })
  const shipments = await prisma.fBAShipment.findMany({ where: { planRowId: plan.id }, select: { amazonShipmentId: true, shipmentId: true, boxes: true }, orderBy: { createdAt: 'asc' } })
  const placed = shipments.flatMap((s) => (Array.isArray(s.boxes) ? (s.boxes as unknown as FbaShipmentBox[]) : []).map((b) => ({
    shipmentId: s.amazonShipmentId ?? s.shipmentId, boxId: b.boxId, lengthCm: b.lengthCm, widthCm: b.widthCm, heightCm: b.heightCm, weightKg: b.weightKg, items: b.items ?? [],
  })))
  if (placed.length) return { planId: plan.id, against: 'SHIPMENTS', ...contentUpdatePreview(rows.map(factsOf), placed) }
  const planned = plannedBoxesOf(packingOf(plan))
  if (planned.length) {
    const asPlaced = planned.map((b) => ({ shipmentId: null, boxId: `plan-${String(b.boxNumber).padStart(4, '0')}`, lengthCm: b.lengthCm, widthCm: b.widthCm, heightCm: b.heightCm, weightKg: b.weightKg, items: b.items.map((i) => ({ msku: i.msku, quantity: i.quantity })) }))
    return { planId: plan.id, against: 'PACKING', ...contentUpdatePreview(rows.map(factsOf), asPlaced) }
  }
  return { planId: plan.id, against: 'NONE', ...contentUpdatePreview(rows.map(factsOf), []) }
}
