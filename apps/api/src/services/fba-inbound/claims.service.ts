/**
 * FBA v3 FB-19 — receiving reconcile + the claim draft (`FbaInboundClaim`, migration 20261214o). Spec:
 * docs/fulfillment-redesign/fba-v3/plan-notes/P1-backend.md FB-19; boards design/fba-v3/F57FbaSendReceiving ("Received vs
 * sent", "Claim draft · 4 units · value €287.60", "Kept proof", "Text for Amazon", "No gap"), F59FbaSendStates (409
 * words), Inbound I20.
 *
 * Amazon has no claim API (F57 design note): Nexus drafts the claim and a person files it in Seller Central, then types the
 * case id back. Nothing here calls Amazon, and no FBA quantity is ever written ("Amazon's count is the truth until a
 * claim says otherwise"). The received numbers are the ones the 15-minute status poll already keeps
 * (jobs/fba-receiving-sync.ts: v0 getShipmentItems → FBAShipmentItem.quantityReceived); the per-SKU maths is the shared
 * one (@nexus/shared/fba-receiving `fbaPlanReceiving`), the boxes are the packing station's (FbaPackedBox, FB-15) and the
 * proof is the proof store's (FbaProofFile, FB-14).
 *
 *   reconcile  one shipment: sent vs received vs difference per SKU, the boxes that held a short SKU, whether Amazon
 *              closed receiving, and the claim if there is one. Reads only.
 *   draft      one claim per shipment (POST again = refresh while DRAFT / READY): the short SKUs with their boxes and
 *              value (cost × missing), the proof it needs held (FbaProofFile.heldBy = 'claim:<id>', so neither a person
 *              nor the retention cron deletes it), READY when Amazon closed receiving and the proof is complete.
 *   change     reason, note, the text for Amazon, the expected amount, the deadline a person read in Seller Central.
 *   file       a signed-in person typed the Seller Central case id → FILED (also from DRAFT: the warnings are kept in
 *              the audit row; also again after REJECTED).
 *   resolve    a signed-in person: RESOLVED (Amazon paid or found the units; the proof is let go and ages as usual) or
 *              REJECTED (from FILED; the proof stays held, it may be filed again).
 * Every change names the version it read (409 "Changed by someone else" otherwise) and writes one audit row.
 */
import type { Prisma } from '@prisma/client'
import { fbaPlanReceiving, type FbaReceivingShipmentInput } from '@nexus/shared/fba-receiving'
import prisma from '../../db.js'
import { auditLogService } from '../audit-log.service.js'
import type { FbaAutoActor } from '../fba-automation/common.js'

export const FBA_CLAIM_STATUSES = ['DRAFT', 'READY', 'FILED', 'RESOLVED', 'REJECTED'] as const
export type FbaClaimStatus = (typeof FBA_CLAIM_STATUSES)[number]
export const FBA_CLAIM_REASONS = ['MISSING_UNITS', 'DAMAGED', 'WRONG_ITEM', 'OTHER'] as const
export type FbaClaimReason = (typeof FBA_CLAIM_REASONS)[number]
export const FBA_CLAIM_STATUS_WORDS: Record<FbaClaimStatus, string> = {
  DRAFT: 'Draft', READY: 'Ready to file', FILED: 'Filed in Seller Central', RESOLVED: 'Resolved', REJECTED: 'Rejected by Amazon',
}
/** F57: "Amazon may still find them (up to 25 days after check-in)". Words only: Nexus waits for Amazon's CLOSED. */
export const FBA_RECEIVING_OPEN_WORDS = 'not yet · Amazon may still find them (up to 25 days after check-in)'
/** Amazon's claim window is not read from Amazon: a person types it from Seller Central, else these words. */
export const FBA_CLAIM_DEADLINE_UNKNOWN = 'Amazon\'s claim window is not known to Nexus: check it in Seller Central and type it here'
/** The heldBy value a claim writes on the proof it needs. */
export const claimHoldTag = (claimId: string): string => `claim:${claimId}`

export type FbaClaimErrorCode = 'NOT_FOUND' | 'REFUSED' | 'FORBIDDEN' | 'WRONG_STATE' | 'CONFLICT' | 'NO_GAP' | 'NOT_SHIPPED'
const HTTP: Record<FbaClaimErrorCode, number> = { NOT_FOUND: 404, REFUSED: 400, FORBIDDEN: 403, WRONG_STATE: 409, CONFLICT: 409, NO_GAP: 409, NOT_SHIPPED: 409 }
export class FbaClaimError extends Error {
  constructor(readonly code: FbaClaimErrorCode, message: string) {
    super(message)
    this.name = 'FbaClaimError'
  }
  get httpStatus(): number { return HTTP[this.code] }
}
const refused = (message: string) => new FbaClaimError('REFUSED', message)

/* ── shapes ───────────────────────────────────────────────────────────────────────────────────── */

/** One box of the plan that held a SKU (from the packing station). */
export interface FbaClaimBox { boxNumber: number; units: number; weightKg: number | null; weightVerified: boolean; state: string }
/** One SKU of the shipment: sent / received / difference (received − sent). */
export interface FbaReconcileLine {
  productId: string
  sku: string
  msku: string | null
  fnsku: string | null
  sent: number
  received: number
  diff: number
  /** Amazon's QuantityShipped for the line; null until the poll read it. */
  amazonShipped: number | null
  boxes: FbaClaimBox[]
}
/** One short SKU on the claim (FbaInboundClaim.lines). */
export interface FbaClaimLine {
  productId: string
  sku: string
  msku: string | null
  fnsku: string | null
  sent: number
  received: number
  missing: number
  /** The product's cost per unit in cents (weighted average, else cost price); null = none known. */
  unitValueCents: number | null
  boxes: FbaClaimBox[]
}
export type FbaClaimEvidenceKey = 'RECEIVING_CLOSED' | 'CARRIER_PROOF' | 'BOX_CONTENT' | 'BOX_WEIGHT' | 'BOX_PHOTOS'
export interface FbaClaimEvidence {
  key: FbaClaimEvidenceKey
  ok: boolean
  /** READY waits for it (BOX_WEIGHT / BOX_PHOTOS: either one is enough). */
  required: boolean
  words: string
}
export interface FbaClaimSummary { id: string; status: FbaClaimStatus; unitsMissing: number; caseId: string | null; version: number }

export interface FbaShipmentReconcile {
  shipment: {
    id: string
    shipmentConfirmationId: string
    destinationFc: string
    status: string
    amazonStatus: string | null
    planId: string | null
    planName: string | null
    /** The first unit Amazon counted (ISO); null = none yet. */
    checkedInAt: string | null
    receivedSyncedAt: string | null
  }
  /** Nothing left yet (not marked shipped, not seen shipped at Amazon): no numbers. */
  left: boolean
  /** Amazon closed receiving: the numbers are final. */
  receivingClosed: boolean
  receivingWords: string
  sent: number
  received: number
  missing: number
  extra: number
  lines: FbaReconcileLine[]
  /** "Every unit arrived" (F57 No gap) once receiving closed with nothing missing. */
  noGap: boolean
  claim: FbaClaimSummary | null
}

export interface FbaClaimProof {
  id: string
  kind: string
  boxRef: string | null
  productId: string | null
  url: string | null
  filename: string | null
  weightGrams: number | null
  takenAt: string | null
  createdAt: string
  uploadedBy: string
  /** This claim holds it (another claim may have held it first: it is still named and still cannot be deleted). */
  heldHere: boolean
}

export interface FbaClaimView {
  id: string
  planId: string
  shipmentId: string
  shipmentConfirmationId: string
  destinationFc: string | null
  status: FbaClaimStatus
  statusWords: string
  reason: FbaClaimReason
  lines: FbaClaimLine[]
  unitsMissing: number
  expectedCents: number | null
  currency: string
  valueBasis: 'COST' | 'TYPED' | null
  evidence: FbaClaimEvidence[]
  /** Required evidence still missing, in words; empty = READY may be reached. */
  missingEvidence: string[]
  proof: FbaClaimProof[]
  /** The text for Amazon: a person's edit, else Nexus's own. */
  text: string
  textEdited: boolean
  note: string | null
  deadlineAt: string | null
  deadlineWords: string | null
  caseId: string | null
  filedBy: string | null
  filedAt: string | null
  resolvedBy: string | null
  resolvedAt: string | null
  reimbursedCents: number | null
  resolution: string | null
  createdBy: string
  updatedBy: string | null
  version: number
  createdAt: string
  updatedAt: string
  /** What a person may press now. */
  actions: { refresh: boolean; change: boolean; file: boolean; resolve: boolean; reject: boolean }
}

/* ── reading ──────────────────────────────────────────────────────────────────────────────────── */

type Db = Prisma.TransactionClient | typeof prisma
type ClaimRow = Prisma.FbaInboundClaimGetPayload<object>

const SHIPMENT_SELECT = {
  id: true, shipmentId: true, destinationFC: true, status: true, planRowId: true, amazonShipmentId: true,
  amazonStatus: true, shippedAt: true, amazonShippedSeenAt: true, receivedSyncedAt: true,
  items: {
    select: {
      productId: true, msku: true, fnsku: true, quantitySent: true, quantityReceived: true, quantityShippedAmazon: true, receivedAt: true,
      product: { select: { sku: true, weightedAvgCostCents: true, costPrice: true } },
    },
    orderBy: { id: 'asc' as const },
  },
} satisfies Prisma.FBAShipmentSelect
type ShipmentRow = Prisma.FBAShipmentGetPayload<{ select: typeof SHIPMENT_SELECT }>

const iso = (d: Date | null | undefined): string | null => (d ? d.toISOString() : null)
const DAY = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Rome', day: 'numeric', month: 'short' })
const TIME = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Rome', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
/** "18 Dec" in Rome. */
export const romeDay = (at: Date): string => DAY.format(at)

async function loadShipment(db: Db, shipmentId: string): Promise<ShipmentRow> {
  if (typeof shipmentId !== 'string' || !shipmentId.trim()) throw refused('Name the shipment')
  const row = await db.fBAShipment.findFirst({ where: { id: shipmentId }, select: SHIPMENT_SELECT })
  if (!row) throw new FbaClaimError('NOT_FOUND', `No FBA shipment ${shipmentId}`)
  return row
}

/** Amazon closed receiving for the shipment (the poll maps Amazon's CLOSED onto the local status). */
const receivingClosedOf = (s: Pick<ShipmentRow, 'status' | 'amazonStatus'>): boolean =>
  String(s.status) === 'CLOSED' || String(s.amazonStatus ?? '').toUpperCase() === 'CLOSED'

function checkedInAtOf(s: ShipmentRow): Date | null {
  const at = s.items.filter((i) => i.quantityReceived > 0 && i.receivedAt).map((i) => (i.receivedAt as Date).getTime())
  return at.length ? new Date(Math.min(...at)) : null
}

function receivingInput(s: ShipmentRow): FbaReceivingShipmentInput {
  return {
    id: s.id, shipmentConfirmationId: s.shipmentId, destinationFc: s.destinationFC, status: String(s.status),
    amazonStatus: s.amazonStatus, shippedAt: s.shippedAt, amazonShippedSeenAt: s.amazonShippedSeenAt, receivedSyncedAt: s.receivedSyncedAt,
    items: s.items.map((i) => ({
      productId: i.productId, sku: i.product.sku, msku: i.msku, fnsku: i.fnsku,
      quantitySent: i.quantitySent, quantityReceived: i.quantityReceived, quantityShippedAmazon: i.quantityShippedAmazon,
    })),
  }
}

/** The plan's packed boxes per product (FB-15): which boxes held which SKU, their weight and whether a scale read it. */
async function boxesByProduct(db: Db, planId: string | null): Promise<Map<string, FbaClaimBox[]>> {
  const out = new Map<string, FbaClaimBox[]>()
  if (!planId) return out
  const boxes = await db.fbaPackedBox.findMany({
    where: { planId }, orderBy: { boxNumber: 'asc' },
    select: { boxNumber: true, contents: true, weightKg: true, weightVerified: true, state: true },
  })
  for (const box of boxes) {
    const contents = Array.isArray(box.contents) ? (box.contents as Array<{ productId?: unknown; units?: unknown }>) : []
    for (const item of contents) {
      if (typeof item?.productId !== 'string' || typeof item.units !== 'number' || item.units <= 0) continue
      const list = out.get(item.productId) ?? []
      list.push({ boxNumber: box.boxNumber, units: item.units, weightKg: box.weightKg === null ? null : Number(box.weightKg), weightVerified: box.weightVerified, state: box.state })
      out.set(item.productId, list)
    }
  }
  return out
}

const unitValueCentsOf = (product: { weightedAvgCostCents: number | null; costPrice: Prisma.Decimal | null }): number | null => {
  if (product.weightedAvgCostCents !== null && product.weightedAvgCostCents >= 0) return product.weightedAvgCostCents
  if (product.costPrice !== null) {
    const cents = Math.round(Number(product.costPrice) * 100)
    return Number.isFinite(cents) && cents >= 0 ? cents : null
  }
  return null
}

const summaryOf = (row: ClaimRow): FbaClaimSummary => ({ id: row.id, status: row.status as FbaClaimStatus, unitsMissing: row.unitsMissing, caseId: row.caseId, version: row.version })

interface Reconciled {
  shipment: ShipmentRow
  view: FbaShipmentReconcile
  /** The short SKUs as claim lines. */
  shortLines: FbaClaimLine[]
}

async function reconcileIn(db: Db, shipmentId: string): Promise<Reconciled> {
  const shipment = await loadShipment(db, shipmentId)
  const [plan, boxes, claim] = await Promise.all([
    shipment.planRowId ? db.fbaInboundPlanV2.findFirst({ where: { id: shipment.planRowId }, select: { id: true, name: true } }) : null,
    boxesByProduct(db, shipment.planRowId),
    db.fbaInboundClaim.findFirst({ where: { shipmentId: shipment.id } }),
  ])
  const receiving = fbaPlanReceiving([receivingInput(shipment)])
  const closed = receivingClosedOf(shipment)
  const checkedInAt = checkedInAtOf(shipment)
  const lines: FbaReconcileLine[] = (receiving?.lines ?? []).map((l) => ({
    productId: l.productId, sku: l.sku, msku: l.msku, fnsku: l.fnsku, sent: l.sent, received: l.received, diff: l.diff,
    amazonShipped: l.amazonShipped, boxes: boxes.get(l.productId) ?? [],
  }))
  const productOf = new Map(shipment.items.map((i) => [i.productId, i.product]))
  const shortLines: FbaClaimLine[] = lines.filter((l) => l.diff < 0).map((l) => ({
    productId: l.productId, sku: l.sku, msku: l.msku, fnsku: l.fnsku, sent: l.sent, received: l.received, missing: -l.diff,
    unitValueCents: productOf.get(l.productId) ? unitValueCentsOf(productOf.get(l.productId)!) : null, boxes: l.boxes,
  }))
  const view: FbaShipmentReconcile = {
    shipment: {
      id: shipment.id, shipmentConfirmationId: shipment.shipmentId, destinationFc: shipment.destinationFC, status: String(shipment.status),
      amazonStatus: shipment.amazonStatus, planId: plan?.id ?? shipment.planRowId ?? null, planName: plan?.name ?? null,
      checkedInAt: iso(checkedInAt), receivedSyncedAt: iso(shipment.receivedSyncedAt),
    },
    left: receiving !== null,
    receivingClosed: closed,
    receivingWords: closed ? 'yes · Amazon closed receiving: the numbers are final' : FBA_RECEIVING_OPEN_WORDS,
    sent: receiving?.sent ?? 0,
    received: receiving?.received ?? 0,
    missing: receiving?.missing ?? 0,
    extra: receiving?.extra ?? 0,
    lines,
    noGap: receiving !== null && closed && (receiving.missing ?? 0) === 0,
    claim: claim ? summaryOf(claim) : null,
  }
  return { shipment, view, shortLines }
}

/** F57 "Received vs sent" for one shipment (FBAShipment.id). Reads only; never calls Amazon. */
export async function reconcileShipment(shipmentId: string): Promise<FbaShipmentReconcile> {
  return (await reconcileIn(prisma, shipmentId)).view
}

/* ── proof + evidence ─────────────────────────────────────────────────────────────────────────── */

const PROOF_SELECT = {
  id: true, kind: true, shipmentId: true, boxRef: true, productId: true, url: true, filename: true, weightGrams: true,
  takenAt: true, createdAt: true, uploadedBy: true, heldBy: true,
} satisfies Prisma.FbaProofFileSelect
type ProofRow = Prisma.FbaProofFileGetPayload<{ select: typeof PROOF_SELECT }>

/**
 * The live proof a claim on these short lines needs: the plan's proof for this shipment (or the whole plan), for the
 * boxes that held a short SKU (every box when the packing station kept no boxes), for the short products (or none).
 */
async function relevantProof(db: Db, shipment: ShipmentRow, lines: FbaClaimLine[]): Promise<ProofRow[]> {
  if (!shipment.planRowId) return []
  const shipmentKeys = [shipment.shipmentId, shipment.amazonShipmentId, shipment.id].filter((v): v is string => !!v)
  const rows = await db.fbaProofFile.findMany({
    where: { planId: shipment.planRowId, deletedAt: null, purgedAt: null },
    select: PROOF_SELECT, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], take: 500,
  })
  const shortBoxes = new Set(lines.flatMap((l) => l.boxes.map((b) => String(b.boxNumber))))
  const anyBoxKnown = lines.some((l) => l.boxes.length > 0)
  const shortProducts = new Set(lines.map((l) => l.productId))
  return rows.filter((r) =>
    (r.shipmentId === null || shipmentKeys.includes(r.shipmentId))
    && (r.boxRef === null || !anyBoxKnown || shortBoxes.has(r.boxRef))
    && (r.productId === null || shortProducts.has(r.productId)))
}

const kg = (grams: number) => `${(grams / 1000).toFixed(1).replace(/\.0$/, '')} kg`

function evidenceOf(closed: boolean, lines: FbaClaimLine[], proof: ProofRow[]): FbaClaimEvidence[] {
  const of = (kind: string) => proof.filter((p) => p.kind === kind)
  const carrier = of('CARRIER_PROOF')
  const content = of('BOX_CONTENT')
  const weights = of('SCALE_WEIGHT')
  const photos = of('BOX_PHOTO')
  const boxes = lines.flatMap((l) => l.boxes)
  const sentByApi = boxes.filter((b) => b.state === 'SENT')
  const verified = boxes.filter((b) => b.weightVerified && b.weightKg !== null)
  const boxNames = [...new Set(boxes.map((b) => b.boxNumber))].sort((a, b) => a - b).map((n) => `box ${n}`).join(', ')
  return [
    {
      key: 'RECEIVING_CLOSED', ok: closed, required: true,
      words: closed ? 'Amazon receiving closed' : `Amazon receiving closed? ${FBA_RECEIVING_OPEN_WORDS}`,
    },
    {
      key: 'CARRIER_PROOF', ok: carrier.length > 0, required: true,
      words: carrier.length ? `Carrier proof of delivery · ${carrier.length} file${carrier.length === 1 ? '' : 's'}` : 'No carrier proof of delivery kept yet: add the carrier\'s POD',
    },
    {
      key: 'BOX_CONTENT', ok: content.length > 0 || sentByApi.length > 0, required: true,
      words: content.length > 0 ? `Box content kept · ${content.length} file${content.length === 1 ? '' : 's'}`
        : sentByApi.length > 0 ? 'Box content sent · by API' : 'No box content kept or sent by API',
    },
    {
      key: 'BOX_WEIGHT', ok: weights.length > 0 || verified.length > 0, required: false,
      words: weights.length > 0
        ? `Weighed at packing · ${weights.map((w) => `${w.boxRef ? `box ${w.boxRef} ` : ''}${w.weightGrams ? kg(w.weightGrams) : ''}`.trim()).join(', ')}`
        : verified.length > 0 ? `Weighed at packing · ${verified.map((b) => `box ${b.boxNumber} ${b.weightKg} kg`).join(', ')}` : `No scale weight kept${boxNames ? ` for ${boxNames}` : ''}`,
    },
    {
      key: 'BOX_PHOTOS', ok: photos.length > 0, required: false,
      words: photos.length ? `${photos.length} photo${photos.length === 1 ? '' : 's'}${boxNames ? ` of ${boxNames}` : ''}` : `No photos kept${boxNames ? ` of ${boxNames}` : ''}`,
    },
  ]
}

/** The required evidence still missing, in words (BOX_WEIGHT or BOX_PHOTOS: either one is enough). */
function missingOf(evidence: FbaClaimEvidence[]): string[] {
  const out = evidence.filter((e) => e.required && !e.ok).map((e) => e.words)
  const weight = evidence.find((e) => e.key === 'BOX_WEIGHT')
  const photos = evidence.find((e) => e.key === 'BOX_PHOTOS')
  if (!weight?.ok && !photos?.ok) out.push('No scale weight or photo of the boxes kept')
  return out
}

/** F57 "Text for Amazon": shipment, check-in, each short SKU, the boxes that held them, the carrier's delivery. */
export function claimText(input: {
  shipmentConfirmationId: string; destinationFc: string | null; checkedInAt: Date | null
  lines: FbaClaimLine[]; carrierProofAt: Date | null; hasPhotos: boolean; hasContent: boolean
}): string {
  const out: string[] = []
  out.push(`Shipment ${input.shipmentConfirmationId}${input.destinationFc ? ` (${input.destinationFc})` : ''}${input.checkedInAt ? `, checked in ${romeDay(input.checkedInAt)}` : ''}.`)
  for (const l of input.lines) out.push(`${l.msku ?? l.sku}: sent ${l.sent}, received ${l.received}, missing ${l.missing}.`)
  const seen = new Set<number>()
  for (const l of input.lines) {
    for (const b of l.boxes) {
      if (seen.has(b.boxNumber)) continue
      seen.add(b.boxNumber)
      const held = input.lines.flatMap((x) => x.boxes.filter((y) => y.boxNumber === b.boxNumber)).reduce((s, y) => s + y.units, 0)
      const weighed = b.weightVerified && b.weightKg !== null ? `, weighed ${b.weightKg} kg at packing` : ''
      out.push(`Box ${b.boxNumber} held ${held} unit${held === 1 ? '' : 's'}${weighed}.`)
    }
  }
  const attached = [input.hasPhotos ? 'photos' : null, input.hasContent ? 'the box content' : null].filter(Boolean)
  if (attached.length) out.push(`The ${attached.join(' and ')} are attached.`)
  if (input.carrierProofAt) out.push(`The carrier's proof of delivery is attached (kept ${romeDay(input.carrierProofAt)} ${TIME.format(input.carrierProofAt)}).`)
  const units = input.lines.reduce((s, l) => s + l.missing, 0)
  out.push(`Please investigate and reimburse the ${units} unit${units === 1 ? '' : 's'}.`)
  return out.join('\n')
}

/* ── the claim view ───────────────────────────────────────────────────────────────────────────── */

const linesOfRow = (row: ClaimRow): FbaClaimLine[] => (Array.isArray(row.lines) ? (row.lines as unknown as FbaClaimLine[]) : [])
const isOpen = (s: string) => s === 'DRAFT' || s === 'READY'

async function viewOf(db: Db, row: ClaimRow, shipment?: ShipmentRow): Promise<FbaClaimView> {
  const s = shipment ?? (await loadShipment(db, row.shipmentId))
  const lines = linesOfRow(row)
  const proof = row.proofIds.length
    ? await db.fbaProofFile.findMany({ where: { id: { in: row.proofIds }, deletedAt: null }, select: PROOF_SELECT, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] })
    : []
  const evidence = evidenceOf(receivingClosedOf(s), lines, proof)
  const carrier = proof.filter((p) => p.kind === 'CARRIER_PROOF').at(-1)
  const status = row.status as FbaClaimStatus
  const text = row.amazonText ?? claimText({
    shipmentConfirmationId: row.shipmentConfirmationId, destinationFc: row.destinationFc, checkedInAt: checkedInAtOf(s), lines,
    carrierProofAt: carrier ? carrier.takenAt ?? carrier.createdAt : null,
    hasPhotos: proof.some((p) => p.kind === 'BOX_PHOTO'),
    hasContent: proof.some((p) => p.kind === 'BOX_CONTENT') || lines.some((l) => l.boxes.some((b) => b.state === 'SENT')),
  })
  const tag = claimHoldTag(row.id)
  return {
    id: row.id, planId: row.planId, shipmentId: row.shipmentId, shipmentConfirmationId: row.shipmentConfirmationId, destinationFc: row.destinationFc,
    status, statusWords: FBA_CLAIM_STATUS_WORDS[status], reason: row.reason as FbaClaimReason, lines, unitsMissing: row.unitsMissing,
    expectedCents: row.expectedCents, currency: row.currency, valueBasis: row.valueBasis as FbaClaimView['valueBasis'],
    evidence, missingEvidence: missingOf(evidence),
    proof: proof.map((p) => ({
      id: p.id, kind: p.kind, boxRef: p.boxRef, productId: p.productId, url: p.url, filename: p.filename, weightGrams: p.weightGrams,
      takenAt: iso(p.takenAt), createdAt: p.createdAt.toISOString(), uploadedBy: p.uploadedBy, heldHere: p.heldBy === tag,
    })),
    text, textEdited: row.amazonText !== null, note: row.note,
    deadlineAt: iso(row.deadlineAt), deadlineWords: row.deadlineAt ? null : FBA_CLAIM_DEADLINE_UNKNOWN,
    caseId: row.caseId, filedBy: row.filedBy, filedAt: iso(row.filedAt), resolvedBy: row.resolvedBy, resolvedAt: iso(row.resolvedAt),
    reimbursedCents: row.reimbursedCents, resolution: row.resolution, createdBy: row.createdBy, updatedBy: row.updatedBy,
    version: row.version, createdAt: row.createdAt.toISOString(), updatedAt: row.updatedAt.toISOString(),
    actions: {
      refresh: isOpen(status), change: status !== 'RESOLVED', file: isOpen(status) || status === 'REJECTED',
      resolve: status !== 'RESOLVED' && status !== 'REJECTED', reject: status === 'FILED',
    },
  }
}

/** The claim of one shipment (FBAShipment.id); 404 NOT_FOUND when none was drafted. */
export async function readShipmentClaim(shipmentId: string): Promise<FbaClaimView> {
  const shipment = await loadShipment(prisma, shipmentId)
  const row = await prisma.fbaInboundClaim.findFirst({ where: { shipmentId: shipment.id } })
  if (!row) throw new FbaClaimError('NOT_FOUND', `No claim for shipment ${shipment.shipmentId} yet`)
  return viewOf(prisma, row, shipment)
}

/** One claim by its id. */
export async function readClaim(id: string): Promise<FbaClaimView> {
  const row = await prisma.fbaInboundClaim.findFirst({ where: { id } })
  if (!row) throw new FbaClaimError('NOT_FOUND', `No claim ${id}`)
  return viewOf(prisma, row)
}

/* ── writing ──────────────────────────────────────────────────────────────────────────────────── */

const TX_OPTIONS = { isolationLevel: 'ReadCommitted' as const, maxWait: 5_000, timeout: 30_000 }

function changedWords(row: ClaimRow): string {
  return `Changed by someone else: the claim is now at version ${row.version} (${FBA_CLAIM_STATUS_WORDS[row.status as FbaClaimStatus]}, ${row.updatedBy ?? row.createdBy}, ${row.updatedAt.toISOString()}). Read it again.`
}

function versionOf(body: Record<string, unknown>, required: boolean): number | null {
  const v = typeof body.version === 'string' && body.version.trim() ? Number(body.version) : body.version
  if (v === undefined || v === null || v === '') {
    if (required) throw refused('Send the version you read (409 when someone changed it first)')
    return null
  }
  if (typeof v !== 'number' || !Number.isInteger(v) || v < 1) throw refused('version is a whole number from 1')
  return v
}

function optionalText(name: string, value: unknown, max: number): string | null | undefined {
  if (value === undefined) return undefined
  if (value === null || value === '') return null
  if (typeof value !== 'string') throw refused(`${name} is text`)
  const trimmed = value.trim()
  if (!trimmed) return null
  if (trimmed.length > max) throw refused(`${name} is at most ${max} characters`)
  return trimmed
}

function optionalCents(name: string, value: unknown): number | null | undefined {
  if (value === undefined) return undefined
  if (value === null || value === '') return null
  const n = typeof value === 'string' ? Number(value) : value
  if (typeof n !== 'number' || !Number.isInteger(n) || n < 0 || n > 100_000_000) throw refused(`${name} is a whole number of cents, 0 to 100000000`)
  return n
}

/** Re-checks the version under a row lock and answers the current row; 409 when someone changed it first. */
async function lockClaim(tx: Prisma.TransactionClient, id: string, version: number | null): Promise<ClaimRow> {
  await tx.$queryRaw`SELECT id FROM "FbaInboundClaim" WHERE id = ${id} FOR UPDATE`
  const row = await tx.fbaInboundClaim.findFirst({ where: { id } })
  if (!row) throw new FbaClaimError('NOT_FOUND', `No claim ${id}`)
  if (version !== null && row.version !== version) throw new FbaClaimError('CONFLICT', changedWords(row))
  return row
}

/**
 * Holds the proof the claim needs (heldBy null → this claim) and lets go of what it held and no longer needs. A row
 * another claim held first stays theirs (it still cannot be deleted) and is still named here.
 */
async function holdProof(tx: Prisma.TransactionClient, claimId: string, proof: ProofRow[]): Promise<string[]> {
  const tag = claimHoldTag(claimId)
  const ids = proof.map((p) => p.id)
  await tx.fbaProofFile.updateMany({ where: { heldBy: tag, id: { notIn: ids } }, data: { heldBy: null } })
  if (ids.length) await tx.fbaProofFile.updateMany({ where: { id: { in: ids }, heldBy: null, deletedAt: null, purgedAt: null }, data: { heldBy: tag } })
  return ids
}

const valueOf = (lines: FbaClaimLine[]): number | null => {
  if (!lines.length || lines.some((l) => l.unitValueCents === null)) return null
  return lines.reduce((sum, l) => sum + l.missing * (l.unitValueCents ?? 0), 0)
}

export interface FbaClaimAnswer { claim: FbaClaimView; created: boolean }

/**
 * Draft the claim of one shipment, or refresh it while DRAFT / READY: the short SKUs from the received numbers, the value
 * (unless a person typed one), the proof held, READY when Amazon closed receiving and the proof is complete (back to
 * DRAFT when not). 409 NOT_SHIPPED before anything left, 409 NO_GAP when nothing is missing and there is no claim yet,
 * 409 WRONG_STATE once FILED (the lines are frozen). Body { version? } — a refresh that names a version gets 409 when
 * someone changed the claim first.
 */
export async function draftClaim(shipmentId: string, body: Record<string, unknown>, who: FbaAutoActor, now: Date = new Date()): Promise<FbaClaimAnswer> {
  const version = versionOf(body ?? {}, false)
  const result = await prisma.$transaction(async (tx) => {
    const { shipment, view, shortLines } = await reconcileIn(tx, shipmentId)
    if (!view.left) throw new FbaClaimError('NOT_SHIPPED', `Shipment ${shipment.shipmentId} has not left yet: nothing to reconcile`)
    if (!shipment.planRowId) throw refused(`Shipment ${shipment.shipmentId} belongs to no Send to FBA plan: its proof is not kept here`)
    const existing = await tx.fbaInboundClaim.findFirst({ where: { shipmentId: shipment.id } })
    if (!existing && shortLines.length === 0) {
      throw new FbaClaimError('NO_GAP', view.receivingClosed ? 'Every unit arrived: there is nothing to claim' : 'Nothing is missing so far: Amazon is still receiving')
    }
    const proof = await relevantProof(tx, shipment, shortLines)
    const evidence = evidenceOf(view.receivingClosed, shortLines, proof)
    const ready = shortLines.length > 0 && missingOf(evidence).length === 0
    const units = shortLines.reduce((s, l) => s + l.missing, 0)

    if (!existing) {
      // Two first presses at once: the unique (workspaceId, shipmentId) lets one in; the other reads it.
      await tx.$queryRaw`SELECT id FROM "FBAShipment" WHERE id = ${shipment.id} FOR UPDATE`
      const raced = await tx.fbaInboundClaim.findFirst({ where: { shipmentId: shipment.id } })
      if (raced) return { row: raced, created: false, before: null as ClaimRow | null }
      const value = valueOf(shortLines)
      const row = await tx.fbaInboundClaim.create({
        data: {
          planId: shipment.planRowId, shipmentId: shipment.id, shipmentConfirmationId: shipment.shipmentId, destinationFc: shipment.destinationFC,
          status: ready ? 'READY' : 'DRAFT', lines: shortLines as unknown as Prisma.InputJsonValue, unitsMissing: units,
          expectedCents: value, valueBasis: value === null ? null : 'COST', createdBy: who.actor, createdAt: now,
        },
      })
      const proofIds = await holdProof(tx, row.id, proof)
      const held = await tx.fbaInboundClaim.update({ where: { id: row.id }, data: { proofIds } })
      return { row: held, created: true, before: null as ClaimRow | null }
    }

    const row = await lockClaim(tx, existing.id, version)
    if (!isOpen(row.status)) throw new FbaClaimError('WRONG_STATE', `The claim is ${FBA_CLAIM_STATUS_WORDS[row.status as FbaClaimStatus]}: its lines are frozen`)
    const value = valueOf(shortLines)
    const proofIds = await holdProof(tx, row.id, proof)
    const updated = await tx.fbaInboundClaim.update({
      where: { id: row.id },
      data: {
        status: ready ? 'READY' : 'DRAFT', lines: shortLines as unknown as Prisma.InputJsonValue, unitsMissing: units, proofIds,
        ...(row.valueBasis === 'TYPED' ? {} : { expectedCents: value, valueBasis: value === null ? null : 'COST' }),
        updatedBy: who.actor, version: { increment: 1 },
      },
    })
    return { row: updated, created: false, before: row }
  }, TX_OPTIONS)

  if (result.created || result.before) {
    await auditLogService.write({
      userId: who.userId, entityType: 'FbaInboundClaim', entityId: result.row.id, action: result.created ? 'fba_claim_drafted' : 'fba_claim_refreshed',
      before: result.before ? { status: result.before.status, unitsMissing: result.before.unitsMissing, proofIds: result.before.proofIds, version: result.before.version } : undefined,
      after: { status: result.row.status, unitsMissing: result.row.unitsMissing, expectedCents: result.row.expectedCents, proofIds: result.row.proofIds, version: result.row.version },
      metadata: { planId: result.row.planId, shipmentId: result.row.shipmentConfirmationId, by: who.actor },
    })
  }
  return { claim: await viewOf(prisma, result.row), created: result.created }
}

/**
 * A person's change: { version, reason?, note?, amazonText? (null = Nexus's own text again), expectedCents? (null = the
 * cost value again), deadlineAt? (ISO; null = unknown) }. Not on a RESOLVED claim.
 */
export async function changeClaim(id: string, body: Record<string, unknown>, who: FbaAutoActor): Promise<FbaClaimView> {
  const b = body ?? {}
  const version = versionOf(b, true)
  let reason: FbaClaimReason | undefined
  if (b.reason !== undefined) {
    if (typeof b.reason !== 'string' || !(FBA_CLAIM_REASONS as readonly string[]).includes(b.reason)) throw refused(`reason is one of ${FBA_CLAIM_REASONS.join(', ')}`)
    reason = b.reason as FbaClaimReason
  }
  const note = optionalText('note', b.note, 2000)
  const amazonText = optionalText('amazonText', b.amazonText, 8000)
  const expectedCents = optionalCents('expectedCents', b.expectedCents)
  let deadlineAt: Date | null | undefined
  if (b.deadlineAt !== undefined) {
    if (b.deadlineAt === null || b.deadlineAt === '') deadlineAt = null
    else {
      const at = typeof b.deadlineAt === 'string' ? new Date(b.deadlineAt) : null
      if (!at || Number.isNaN(at.getTime())) throw refused('deadlineAt is a date (ISO 8601)')
      deadlineAt = at
    }
  }
  if (reason === undefined && note === undefined && amazonText === undefined && expectedCents === undefined && deadlineAt === undefined) {
    throw refused('Send what changes: reason, note, amazonText, expectedCents or deadlineAt')
  }
  const { before, after } = await prisma.$transaction(async (tx) => {
    const row = await lockClaim(tx, id, version)
    if (row.status === 'RESOLVED') throw new FbaClaimError('WRONG_STATE', 'The claim is resolved: nothing changes any more')
    let value: { expectedCents: number | null; valueBasis: string | null } | Record<string, never> = {}
    if (expectedCents !== undefined) {
      if (expectedCents === null) {
        const cost = valueOf(linesOfRow(row))
        value = { expectedCents: cost, valueBasis: cost === null ? null : 'COST' }
      } else value = { expectedCents, valueBasis: 'TYPED' }
    }
    const updated = await tx.fbaInboundClaim.update({
      where: { id },
      data: {
        ...(reason !== undefined ? { reason } : {}), ...(note !== undefined ? { note } : {}), ...(amazonText !== undefined ? { amazonText } : {}),
        ...(deadlineAt !== undefined ? { deadlineAt } : {}), ...value, updatedBy: who.actor, version: { increment: 1 },
      },
    })
    return { before: row, after: updated }
  }, TX_OPTIONS)
  await auditLogService.write({
    userId: who.userId, entityType: 'FbaInboundClaim', entityId: id, action: 'fba_claim_changed',
    before: { reason: before.reason, note: before.note, amazonText: before.amazonText, expectedCents: before.expectedCents, deadlineAt: iso(before.deadlineAt), version: before.version },
    after: { reason: after.reason, note: after.note, amazonText: after.amazonText, expectedCents: after.expectedCents, valueBasis: after.valueBasis, deadlineAt: iso(after.deadlineAt), version: after.version },
    metadata: { planId: after.planId, shipmentId: after.shipmentConfirmationId, by: who.actor },
  })
  return viewOf(prisma, after)
}

/** A Seller Central case id as a person types it (Amazon's are digits; letters and dashes are kept for other forms). */
const CASE_ID = /^[A-Za-z0-9][A-Za-z0-9-]{3,39}$/

export interface FbaClaimFileAnswer { claim: FbaClaimView; warnings: string[] }

/**
 * A signed-in person filed the claim in Seller Central and typed the case id: { version, caseId }. From DRAFT, READY or
 * REJECTED (filed again). From DRAFT the missing evidence comes back as warnings and is kept in the audit row: the
 * person already filed it, Nexus records the truth.
 */
export async function fileClaim(id: string, body: Record<string, unknown>, who: FbaAutoActor, now: Date = new Date()): Promise<FbaClaimFileAnswer> {
  if (!who.userId) throw new FbaClaimError('FORBIDDEN', 'A signed-in person files a claim')
  const b = body ?? {}
  const version = versionOf(b, true)
  const caseId = typeof b.caseId === 'string' ? b.caseId.trim() : ''
  if (!CASE_ID.test(caseId)) throw refused('Type the Seller Central case id (4 to 40 letters, digits or dashes)')
  const { before, after, warnings } = await prisma.$transaction(async (tx) => {
    const row = await lockClaim(tx, id, version)
    if (!(isOpen(row.status) || row.status === 'REJECTED')) throw new FbaClaimError('WRONG_STATE', `The claim is ${FBA_CLAIM_STATUS_WORDS[row.status as FbaClaimStatus]}: it is not filed again`)
    const warnings = row.status === 'DRAFT' ? (await viewOf(tx, row)).missingEvidence : []
    const updated = await tx.fbaInboundClaim.update({
      where: { id },
      data: {
        status: 'FILED', caseId, filedBy: who.actor, filedAt: now, resolvedAt: null, resolvedBy: null, resolution: null,
        updatedBy: who.actor, version: { increment: 1 },
      },
    })
    return { before: row, after: updated, warnings }
  }, TX_OPTIONS)
  await auditLogService.write({
    userId: who.userId, entityType: 'FbaInboundClaim', entityId: id, action: 'fba_claim_filed',
    before: { status: before.status, caseId: before.caseId, version: before.version },
    after: { status: after.status, caseId: after.caseId, filedAt: iso(after.filedAt), version: after.version },
    metadata: { planId: after.planId, shipmentId: after.shipmentConfirmationId, by: who.actor, warnings },
  })
  return { claim: await viewOf(prisma, after), warnings }
}

/**
 * A signed-in person's outcome: { version, outcome: RESOLVED | REJECTED, reimbursedCents?, resolution? }. RESOLVED from
 * DRAFT, READY or FILED (Amazon paid, or found the units) lets go of the proof (it ages as usual, 18 months from when it
 * was kept); REJECTED only from FILED keeps the proof held (it may be filed again).
 */
export async function resolveClaim(id: string, body: Record<string, unknown>, who: FbaAutoActor, now: Date = new Date()): Promise<FbaClaimView> {
  if (!who.userId) throw new FbaClaimError('FORBIDDEN', 'A signed-in person resolves a claim')
  const b = body ?? {}
  const version = versionOf(b, true)
  const outcome = b.outcome
  if (outcome !== 'RESOLVED' && outcome !== 'REJECTED') throw refused('outcome is RESOLVED or REJECTED')
  const reimbursedCents = optionalCents('reimbursedCents', b.reimbursedCents) ?? null
  const resolution = optionalText('resolution', b.resolution, 2000) ?? null
  if (outcome === 'REJECTED' && reimbursedCents !== null) throw refused('A rejected claim was not paid: leave reimbursedCents out')
  const { before, after, released } = await prisma.$transaction(async (tx) => {
    const row = await lockClaim(tx, id, version)
    if (outcome === 'REJECTED' && row.status !== 'FILED') throw new FbaClaimError('WRONG_STATE', 'Only a filed claim is rejected by Amazon')
    if (outcome === 'RESOLVED' && (row.status === 'RESOLVED' || row.status === 'REJECTED')) {
      throw new FbaClaimError('WRONG_STATE', `The claim is ${FBA_CLAIM_STATUS_WORDS[row.status as FbaClaimStatus]}${row.status === 'REJECTED' ? ': file it again first' : ''}`)
    }
    const updated = await tx.fbaInboundClaim.update({
      where: { id },
      data: { status: outcome, reimbursedCents, resolution, resolvedBy: who.actor, resolvedAt: now, updatedBy: who.actor, version: { increment: 1 } },
    })
    const released = outcome === 'RESOLVED'
      ? (await tx.fbaProofFile.updateMany({ where: { heldBy: claimHoldTag(id) }, data: { heldBy: null } })).count
      : 0
    return { before: row, after: updated, released }
  }, TX_OPTIONS)
  await auditLogService.write({
    userId: who.userId, entityType: 'FbaInboundClaim', entityId: id, action: outcome === 'RESOLVED' ? 'fba_claim_resolved' : 'fba_claim_rejected',
    before: { status: before.status, version: before.version },
    after: { status: after.status, reimbursedCents: after.reimbursedCents, resolution: after.resolution, resolvedAt: iso(after.resolvedAt), version: after.version },
    metadata: { planId: after.planId, shipmentId: after.shipmentConfirmationId, caseId: after.caseId, proofReleased: released, by: who.actor },
  })
  return viewOf(prisma, after)
}
