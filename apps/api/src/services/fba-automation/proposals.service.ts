/**
 * FBA automation (visual pass B5c) — the proposal inbox: read, Edit quantities (with a reason), Skip (with a reason, the
 * card or some lines), Approve → a DRAFT, Undo. Spec: visual/notes/P3-backend.md PR5c, P2-fba-spec.md §B2.
 *
 * Approve, in ONE transaction: lock the card (PENDING, else 409; APPROVED answers its draft again), refuse alone each SKU
 * already in the open draft for that From → To (ALREADY_IN_DRAFT), put the rest in through `addToDraftIn` (the same
 * lock, checks and event as the Matrix's "Add to draft": made when none, source 'automation'), then APPROVED + planId and
 * `fba.proposal_changed`. It never sends to Amazon and holds no stock; "Send to Amazon" stays a person's click.
 * Undo (until the draft is sent): the lines Approve added come out of the draft (a line a person changed since stays),
 * an automation draft left empty is deleted, and the card is open again.
 */
import { Prisma, type FbaAutomationProposal } from '@prisma/client'
import { workspaceKey } from '@nexus/database/workspace-context'
import { FBA_SEND_MAX_UNITS_PER_SKU } from '@nexus/shared/fba-send'
import { buildCartons, cartonSummary, type CartonPlan, type CartonSummary } from '@nexus/shared/fba-cartons'
import { fbaExceptionsOf, type FbaException, type FbaExceptionCode } from '@nexus/shared/fba-exceptions'
import prisma from '../../db.js'
import { addToDraftIn, lockDraftKey, prepareAdd } from '../fba-inbound/draft.service.js'
import { openDraftOf } from '../fba-inbound/read.service.js'
import { cartonInputsFor } from '../fba-inbound/case-packs.service.js'
import { lockPlan, publishPlanChanged } from '../fba-inbound/send.service.js'
import { FbaSendError } from '../fba-inbound/contract.js'
import { lineProducts, productOf } from '../supply/inbound-line-product.js'
import {
  FBA_PROPOSAL_STATUSES, FbaAutoError, linesOf, lockProposalKey, publishProposalChanged, totalsOf,
  type FbaAutoActor, type FbaProposalLine, type FbaProposalStatus, type Tx,
} from './common.js'

/** Cases as a comparable key (JSONB keeps its own key order, so never compare stringified objects). */
const packKey = (cases: ReadonlyArray<{ unitsPerCase: number; cases: number }>) =>
  cases.filter((c) => c.cases > 0).map((c) => `${c.unitsPerCase}x${c.cases}`).sort().join(',')

const TX_OPTIONS = { isolationLevel: 'ReadCommitted' as const, maxWait: 5_000, timeout: 30_000 }
const REASON_MAX = 300

const reasonOf = (value: unknown, what: string): string => {
  if (typeof value !== 'string' || !value.trim()) throw new FbaAutoError('REFUSED', `Say why (${what}): a short reason`)
  return value.trim().slice(0, REASON_MAX)
}

/* ── read ─────────────────────────────────────────────────────────────────────────────────────── */

export interface ProposalView {
  id: string
  ruleId: string
  ruleName: string | null
  runId: string | null
  market: string
  from: { id: string; code: string | null }
  runDay: string
  status: FbaProposalStatus
  units: number
  skus: number
  worstBand: string | null
  lines: Array<FbaProposalLine & {
    name: string | null
    imageUrl: string | null
    fnsku: string | null
    snapshot: { band: string | null; cover: number | null; need: number; ours: number | null; decision: string; reason: string | null; inputs: unknown; result: unknown; steps: string[] } | null
  }>
  editedBy: string | null
  editedAt: string | null
  planId: string | null
  decidedBy: string | null
  decidedAt: string | null
  skipReason: string | null
  expiresAt: string
  createdAt: string
  /** FB-9: the boxes and kg of the lines that go (not skipped, > 0 units), from the case-pack templates; `plan` (every
   *  box, pallets, problems) on one card's read only. Shown, never used to send: the runner keeps its own box planner. */
  cartons: CartonSummary & { plan: CartonPlan | null }
  /** FB-13: the card's one exception code, every exception as at the run (card order), when, and a person's pick. */
  exceptionCode: FbaExceptionCode | null
  exceptions: FbaException[]
  exceptionAt: string | null
  exceptionDecision: FbaExceptionDecision | null
  /** The version a decide sends back (409 when the card changed meanwhile). */
  updatedAt: string
}

/** A person's pick of a fix (FbaAutomationProposal.exceptionDecision). */
export interface FbaExceptionDecision {
  code: string
  fixId: string
  kind: string
  words: string
  by: string
  at: string
  reason: string | null
}

export function exceptionDecisionOf(v: unknown): FbaExceptionDecision | null {
  return v && typeof v === 'object' && !Array.isArray(v) && typeof (v as FbaExceptionDecision).fixId === 'string' ? (v as FbaExceptionDecision) : null
}

const BAND_ORDER = ['CRITICAL', 'HIGH', 'REORDER', 'OK']

export type ProposalRow = FbaAutomationProposal

async function views(rows: ProposalRow[], withDetail: boolean): Promise<ProposalView[]> {
  if (rows.length === 0) return []
  const lines = rows.flatMap((row) => linesOf(row.lines))
  const productIds = [...new Set(lines.map((line) => line.productId))]
  const snapshotIds = lines.map((line) => line.snapshotId).filter((id): id is string => !!id)
  const rules = await prisma.fbaAutomationRule.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.ruleId))] } }, select: { id: true, name: true } })
  const locations = await prisma.stockLocation.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.fromLocationId))] } }, select: { id: true, code: true } })
  const products = await prisma.product.findMany({ where: { id: { in: productIds } }, select: { id: true, fnsku: true } })
  // Name and photo as every supply line shows them: a variant with no photo of its own has its parent's.
  const shown = await lineProducts(productIds)
  const snapshots = await prisma.fbaAutomationSkuSnapshot.findMany({
    where: { id: { in: snapshotIds } },
    select: { id: true, band: true, cover: true, need: true, ours: true, decision: true, reason: true, inputs: true, result: true, steps: true },
  })
  const ruleOf = new Map(rules.map((r) => [r.id, r.name]))
  const codeOf = new Map(locations.map((l) => [l.id, l.code]))
  const fnskuOf = new Map(products.map((p) => [p.id, p.fnsku]))
  const snapOf = new Map(snapshots.map((s) => [s.id, s]))
  const cartonInputOf = new Map((await cartonInputsFor(productIds.map((productId) => ({ productId, units: 0 })))).map((input) => [input.productId, input]))
  return rows.map((row) => {
    const own = linesOf(row.lines).map((line) => {
      const product = productOf(shown, line.productId)
      const snap = line.snapshotId ? snapOf.get(line.snapshotId) : undefined
      return {
        ...line,
        cap: line.cap ?? null,
        name: product.title, imageUrl: product.thumbnailUrl, fnsku: fnskuOf.get(line.productId) ?? null,
        snapshot: snap
          ? { band: snap.band, cover: snap.cover, need: snap.need, ours: snap.ours, decision: snap.decision, reason: snap.reason, inputs: withDetail ? snap.inputs : null, result: withDetail ? snap.result : null, steps: withDetail ? snap.steps : [] }
          : null,
      }
    })
    const bands = own.filter((l) => !l.skipped).map((l) => l.snapshot?.band).filter((b): b is string => !!b)
    const worstBand = BAND_ORDER.find((b) => bands.includes(b)) ?? null
    const cartonPlan = buildCartons(own.filter((l) => !l.skipped && l.units > 0).flatMap((l) => {
      const input = cartonInputOf.get(l.productId)
      return input ? [{ ...input, units: l.units }] : []
    }))
    return {
      id: row.id, ruleId: row.ruleId, ruleName: ruleOf.get(row.ruleId) ?? null, runId: row.runId, market: row.market,
      from: { id: row.fromLocationId, code: codeOf.get(row.fromLocationId) ?? null }, runDay: row.runDay.toISOString().slice(0, 10),
      status: row.status as FbaProposalStatus, units: row.units, skus: row.skus, worstBand, lines: own,
      editedBy: row.editedBy, editedAt: row.editedAt?.toISOString() ?? null, planId: row.planId, decidedBy: row.decidedBy,
      decidedAt: row.decidedAt?.toISOString() ?? null, skipReason: row.skipReason, expiresAt: row.expiresAt.toISOString(),
      createdAt: row.createdAt.toISOString(),
      cartons: { ...cartonSummary(cartonPlan), plan: withDetail ? cartonPlan : null },
      exceptionCode: (row.exceptionCode as FbaExceptionCode | null) ?? null, exceptions: fbaExceptionsOf(row.exceptions),
      exceptionAt: row.exceptionAt?.toISOString() ?? null, exceptionDecision: exceptionDecisionOf(row.exceptionDecision),
      updatedAt: row.updatedAt.toISOString(),
    }
  })
}

export interface ProposalListQuery { status?: string | null; ruleId?: string | null; cursor?: string | null; limit?: number | null }

/** Cards by status (PENDING when absent), the worst band first, then the most units; `next` = the cursor of the next page. */
export async function listProposals(q: ProposalListQuery): Promise<{ proposals: ProposalView[]; counts: Record<string, number>; next: string | null }> {
  const status = q.status ?? 'PENDING'
  if (!(FBA_PROPOSAL_STATUSES as readonly string[]).includes(status)) throw new FbaAutoError('REFUSED', `status must be one of ${FBA_PROPOSAL_STATUSES.join(', ')}`)
  const limit = Math.min(100, Math.max(1, Number.isInteger(q.limit) ? q.limit! : 50))
  const where: Prisma.FbaAutomationProposalWhereInput = { status, ...(q.ruleId ? { ruleId: q.ruleId } : {}) }
  const [rows, grouped] = await Promise.all([
    prisma.fbaAutomationProposal.findMany({
      where, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: limit + 1,
      ...(q.cursor ? { cursor: { id: q.cursor }, skip: 1 } : {}),
    }),
    prisma.fbaAutomationProposal.groupBy({ by: ['status'], _count: { _all: true } }),
  ])
  const page = rows.slice(0, limit)
  const list = await views(page, false)
  list.sort((a, b) => BAND_ORDER.indexOf(a.worstBand ?? 'OK') - BAND_ORDER.indexOf(b.worstBand ?? 'OK') || b.units - a.units)
  const counts = Object.fromEntries(FBA_PROPOSAL_STATUSES.map((s) => [s, grouped.find((g) => g.status === s)?._count._all ?? 0]))
  return { proposals: list, counts, next: rows.length > limit ? page[page.length - 1].id : null }
}

export async function readProposal(id: string): Promise<ProposalView> {
  const row = await prisma.fbaAutomationProposal.findFirst({ where: { id } })
  if (!row) throw new FbaAutoError('NOT_FOUND', 'Proposal not found')
  return (await views([row], true))[0]
}

/* ── change ───────────────────────────────────────────────────────────────────────────────────── */

/** Lock the card for this transaction, then read it. */
export async function lockCard(tx: Tx, id: string): Promise<ProposalRow> {
  await tx.$queryRaw`SELECT id FROM "FbaAutomationProposal" WHERE id = ${id} FOR UPDATE`
  const row = await tx.fbaAutomationProposal.findFirst({ where: { id } })
  if (!row) throw new FbaAutoError('NOT_FOUND', 'Proposal not found')
  return row
}

const mustBePending = (row: ProposalRow, what: string) => {
  if (row.status !== 'PENDING') throw new FbaAutoError('WRONG_STATE', `The proposal is ${row.status}: only a PENDING one can be ${what}.`)
}

async function killed(): Promise<boolean> {
  return (await prisma.brandSettings.findFirst({ select: { fbaAutoKill: true } }))?.fbaAutoKill === true
}

export interface ProposalEdit { productId: string; units?: number; cases?: Array<{ unitsPerCase: number; cases: number }>; looseUnits?: number; reason?: string }

/**
 * Edit quantities (PENDING only): each line named takes the new number and a reason; the run's number stays as
 * `proposedUnits`. `units` alone keeps the line's case size when it divides evenly, else goes loose.
 */
export async function editProposal(id: string, body: { lines?: unknown }, who: FbaAutoActor): Promise<ProposalView> {
  if (!body || !Array.isArray(body.lines) || body.lines.length === 0) throw new FbaAutoError('REFUSED', 'Send the lines to change: [{ productId, units | cases + looseUnits, reason }]')
  const edits = body.lines as ProposalEdit[]
  await prisma.$transaction(async (tx) => editIn(tx, await lockCard(tx, id), edits, who), TX_OPTIONS)
  return readProposal(id)
}

/** Edit quantities on a card already locked in `tx` (PENDING only). Used by the edit and by an exception's fix (FB-13). */
export async function editIn(tx: Tx, row: ProposalRow, edits: readonly ProposalEdit[], who: FbaAutoActor): Promise<void> {
  const id = row.id
  mustBePending(row, 'edited')
  const lines = linesOf(row.lines).map((line) => ({ ...line }))
  const at = new Date().toISOString()
  for (const edit of edits) {
    if (!edit || typeof edit.productId !== 'string') throw new FbaAutoError('REFUSED', 'Every line names a productId')
    const line = lines.find((l) => l.productId === edit.productId)
    if (!line) throw new FbaAutoError('REFUSED', `${edit.productId} is not on this proposal`)
    let cases = line.cases
    let looseUnits = line.looseUnits
    if (edit.cases !== undefined || edit.looseUnits !== undefined) {
      cases = Array.isArray(edit.cases) ? edit.cases : []
      looseUnits = edit.looseUnits ?? 0
      if (!cases.every((c) => Number.isInteger(c?.unitsPerCase) && c.unitsPerCase > 0 && Number.isInteger(c?.cases) && c.cases >= 0) || !Number.isInteger(looseUnits) || looseUnits < 0) {
        throw new FbaAutoError('REFUSED', `${line.sku}: cases and loose units are whole numbers`)
      }
    } else if (edit.units !== undefined) {
      if (!Number.isInteger(edit.units) || edit.units < 0) throw new FbaAutoError('REFUSED', `${line.sku}: units is a whole number`)
      const sizes = line.cases.filter((c) => c.cases > 0)
      if (sizes.length === 1 && edit.units % sizes[0].unitsPerCase === 0) { cases = [{ unitsPerCase: sizes[0].unitsPerCase, cases: edit.units / sizes[0].unitsPerCase }]; looseUnits = 0 }
      else { cases = []; looseUnits = edit.units }
    } else {
      throw new FbaAutoError('REFUSED', `${line.sku}: send units, or cases and looseUnits`)
    }
    const units = cases.reduce((n, c) => n + c.unitsPerCase * c.cases, 0) + looseUnits
    if (units > FBA_SEND_MAX_UNITS_PER_SKU) throw new FbaAutoError('REFUSED', `${line.sku}: at most ${FBA_SEND_MAX_UNITS_PER_SKU} units`)
    if (units === line.units && packKey(cases) === packKey(line.cases)) continue
    Object.assign(line, {
      cases: cases.filter((c) => c.cases > 0), looseUnits, units,
      editedBy: who.actor, editedAt: at, editReason: reasonOf(edit.reason, `${line.sku}: ${line.proposedUnits} → ${units}`),
    })
  }
  const totals = totalsOf(lines)
  await tx.fbaAutomationProposal.update({
    where: { id }, data: { lines: lines as unknown as Prisma.InputJsonValue, ...totals, editedBy: who.actor, editedAt: new Date(at) },
  })
  await publishProposalChanged(tx, { id, ruleId: row.ruleId, status: 'PENDING', planId: null, lines })
}

/** Skip with a reason: the whole card, or only some lines (all lines skipped = the card). */
export async function skipProposal(id: string, body: { reason?: unknown; productIds?: unknown }, who: FbaAutoActor): Promise<ProposalView> {
  const reason = reasonOf(body?.reason, 'skip')
  const only = Array.isArray(body?.productIds) ? body.productIds.filter((p): p is string => typeof p === 'string' && p.trim() !== '') : null
  await prisma.$transaction(async (tx) => skipIn(tx, await lockCard(tx, id), reason, only, who), TX_OPTIONS)
  return readProposal(id)
}

/**
 * Skip a card already locked in `tx` (PENDING only): the whole card, or only the lines of `only` (all lines skipped =
 * the card). Used by Skip and by an exception's fix (FB-13).
 */
export async function skipIn(tx: Tx, row: ProposalRow, reason: string, only: readonly string[] | null, who: FbaAutoActor): Promise<FbaProposalStatus> {
  const id = row.id
  mustBePending(row, 'skipped')
  const lines = linesOf(row.lines).map((line) => ({ ...line }))
  if (only && only.length) {
    for (const productId of only) {
      const line = lines.find((l) => l.productId === productId)
      if (!line) throw new FbaAutoError('REFUSED', `${productId} is not on this proposal`)
      Object.assign(line, { skipped: true, skipReason: reason, editedBy: who.actor, editedAt: new Date().toISOString() })
    }
  }
  const whole = !only || only.length === 0 || lines.every((l) => l.skipped || l.units === 0)
  const status: FbaProposalStatus = whole ? 'SKIPPED' : 'PENDING'
  await tx.fbaAutomationProposal.update({
    where: { id },
    data: {
      lines: lines as unknown as Prisma.InputJsonValue, ...totalsOf(lines), status,
      ...(whole ? { skipReason: reason, decidedBy: who.actor, decidedAt: new Date() } : { editedBy: who.actor, editedAt: new Date() }),
    },
  })
  await publishProposalChanged(tx, { id, ruleId: row.ruleId, status, planId: null, lines })
  return status
}

async function marketplaceOf(code: string): Promise<string> {
  const market = await prisma.marketplace.findFirst({ where: { channel: 'AMAZON', isActive: true, code, marketplaceId: { not: null } }, select: { marketplaceId: true } })
  if (!market?.marketplaceId) throw new FbaAutoError('REFUSED', `No Amazon ${code} market for this business`)
  return market.marketplaceId
}

export interface ApproveAnswer { proposal: ProposalView; planId: string; added: string[]; refused: Array<{ productId: string; code: 'ALREADY_IN_DRAFT' }> }

/** Approve → the open DRAFT for this From → To (made when none). Never sends. */
export async function approveProposal(id: string, who: FbaAutoActor): Promise<ApproveAnswer> {
  if (await killed()) throw new FbaAutoError('KILL_SWITCH', 'Approve is held: the FBA automation is stopped by the kill switch')
  const pre = await prisma.fbaAutomationProposal.findFirst({ where: { id }, select: { fromLocationId: true, market: true, status: true, planId: true } })
  if (!pre) throw new FbaAutoError('NOT_FOUND', 'Proposal not found')
  const [location, marketplaceId] = await Promise.all([
    prisma.stockLocation.findFirst({ where: { id: pre.fromLocationId }, select: { code: true } }),
    marketplaceOf(pre.market),
  ])
  if (!location) throw new FbaAutoError('REFUSED', 'The proposal\'s From warehouse is gone')
  // The lines checked for shape before the transaction (the check reads products); the locked card decides which go.
  const asked = linesOf((await prisma.fbaAutomationProposal.findFirst({ where: { id }, select: { lines: true } }))?.lines)
    .filter((line) => !line.skipped && line.units > 0)
  let prepared: Awaited<ReturnType<typeof prepareAdd>>
  try {
    prepared = await prepareAdd({
      from: location.code, market: pre.market,
      lines: asked.map((line) => ({ productId: line.productId, cases: line.cases, looseUnits: line.looseUnits })),
    }, 'automation')
  } catch (error) {
    if (error instanceof FbaSendError) throw new FbaAutoError(error.httpStatus === 404 ? 'NOT_FOUND' : 'REFUSED', error.message)
    throw error
  }

  let outcome: { planId: string; added: string[]; refused: ApproveAnswer['refused'] }
  try {
    outcome = await prisma.$transaction(async (tx) => {
      const row = await lockCard(tx, id)
      if (row.status === 'APPROVED' && row.planId) {
        const lines = linesOf(row.lines)
        return { planId: row.planId, added: lines.filter((l) => l.inDraft).map((l) => l.productId), refused: lines.filter((l) => l.refused).map((l) => ({ productId: l.productId, code: 'ALREADY_IN_DRAFT' as const })) }
      }
      mustBePending(row, 'approved')
      const lines = linesOf(row.lines).map((line) => ({ ...line, inDraft: false, refused: null as string | null }))
      const wanted = lines.filter((line) => !line.skipped && line.units > 0)
      if (wanted.length === 0) throw new FbaAutoError('REFUSED', 'Nothing to approve: every line is skipped or 0 units')
      // The open draft's SKUs, read under the draft's own lock (addToDraftIn takes it again: the same transaction holds it).
      await lockDraftKey(tx, row.fromLocationId, marketplaceId)
      const open = await openDraftOf(tx, row.fromLocationId, marketplaceId)
      const there = new Set(open ? (await tx.fbaInboundPlanLine.findMany({ where: { planRowId: open }, select: { productId: true } })).map((l) => l.productId) : [])
      const refused = wanted.filter((line) => there.has(line.productId))
      const going = wanted.filter((line) => !there.has(line.productId))
      if (going.length === 0) throw new FbaAutoError('ALREADY_IN_DRAFT', 'Every SKU on this proposal is already in the open draft')
      // The card changed between the check and the lock (an edit): read it again.
      const checked = new Map(prepared.lines.map((line) => [line.productId, line]))
      if (going.some((line) => { const c = checked.get(line.productId); return !c || c.looseUnits !== line.looseUnits || packKey(c.cases) !== packKey(line.cases) })) {
        throw new FbaAutoError('CONFLICT', 'The proposal changed meanwhile: read it again.')
      }
      const goingIds = new Set(going.map((line) => line.productId))
      const { planId } = await addToDraftIn(tx, { ...prepared, lines: prepared.lines.filter((line) => goingIds.has(line.productId)) }, { actor: who.actor, userId: who.userId }, 'automation')
      for (const line of lines) {
        if (going.some((g) => g.productId === line.productId)) line.inDraft = true
        if (refused.some((r) => r.productId === line.productId)) line.refused = 'ALREADY_IN_DRAFT'
      }
      await tx.fbaAutomationProposal.update({
        where: { id },
        data: { status: 'APPROVED', planId, decidedBy: who.actor, decidedAt: new Date(), lines: lines as unknown as Prisma.InputJsonValue },
      })
      await publishProposalChanged(tx, { id, ruleId: row.ruleId, status: 'APPROVED', planId, lines })
      return { planId, added: going.map((l) => l.productId), refused: refused.map((l) => ({ productId: l.productId, code: 'ALREADY_IN_DRAFT' as const })) }
    }, TX_OPTIONS)
  } catch (error) {
    if (error instanceof FbaSendError) throw new FbaAutoError(error.httpStatus === 404 ? 'NOT_FOUND' : error.httpStatus === 409 ? 'CONFLICT' : 'REFUSED', error.message)
    throw error
  }
  return { proposal: await readProposal(id), ...outcome }
}

/**
 * Undo: an APPROVED card whose draft is still a DRAFT — its added lines come out (a line changed since stays), an
 * automation draft left empty goes — or a SKIPPED card; either is PENDING again (EXPIRED when a newer card took its
 * place or its day passed).
 */
export async function undoProposal(id: string, who: FbaAutoActor): Promise<ProposalView & { removed: string[]; keptInDraft: string[] }> {
  let removed: string[] = []
  let keptInDraft: string[] = []
  await prisma.$transaction(async (tx) => {
    const pre = await lockCard(tx, id)
    if (pre.status !== 'APPROVED' && pre.status !== 'SKIPPED') throw new FbaAutoError('WRONG_STATE', `The proposal is ${pre.status}: only an approved or skipped one can be undone.`)
    await lockProposalKey(tx, pre.ruleId, pre.fromLocationId, pre.market)
    const lines = linesOf(pre.lines).map((line) => ({ ...line }))
    if (pre.status === 'APPROVED' && pre.planId) {
      const plan = await lockPlan(tx, pre.planId).catch(() => null)
      if (plan) {
        if (plan.status !== 'DRAFT') throw new FbaAutoError('WRONG_STATE', 'The draft was sent to Amazon: cancel the plan instead.')
        for (const line of lines.filter((l) => l.inDraft)) {
          const inPlan = plan.lines.find((l) => l.productId === line.productId)
          if (!inPlan) continue
          if (inPlan.quantity !== line.units) { keptInDraft.push(line.productId); continue }
          await tx.fbaInboundPlanLine.delete({ where: { planRowId_productId: workspaceKey({ planRowId: pre.planId, productId: line.productId }) } })
          removed.push(line.productId)
        }
        const left = await tx.fbaInboundPlanLine.count({ where: { planRowId: pre.planId } })
        if (left === 0 && plan.source === 'automation') {
          await tx.fbaInboundPlanV2.delete({ where: { id: pre.planId } })
          await publishPlanChanged(tx, pre.planId, 'CANCELLED', null, removed)
        } else if (removed.length) {
          await publishPlanChanged(tx, pre.planId, 'DRAFT', null, removed)
        }
      }
      for (const line of lines) { line.inDraft = false; line.refused = null }
    }
    const newer = await tx.fbaAutomationProposal.count({ where: { id: { not: id }, ruleId: pre.ruleId, fromLocationId: pre.fromLocationId, market: pre.market, status: 'PENDING' } })
    const status: FbaProposalStatus = newer > 0 || pre.expiresAt.getTime() < Date.now() ? 'EXPIRED' : 'PENDING'
    await tx.fbaAutomationProposal.update({
      where: { id },
      data: { status, planId: null, decidedBy: null, decidedAt: null, skipReason: null, lines: lines as unknown as Prisma.InputJsonValue, editedBy: who.actor, editedAt: new Date() },
    })
    await publishProposalChanged(tx, { id, ruleId: pre.ruleId, status, planId: null, lines })
  }, TX_OPTIONS)
  return { ...(await readProposal(id)), removed, keptInDraft }
}
