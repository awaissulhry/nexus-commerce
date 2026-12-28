/**
 * Outbound B1 — pick batches (waves): the words, the limits and the pure rules the API and (later) the web share.
 * Plan: docs/fulfillment-redesign/outbound/notes/P4-removals-batches-plan.md §B.
 *
 * A batch holds up to PICK_BATCH_MAX shipments of ONE warehouse. It is picked as one pile per SKU (PILE) or shipment by
 * shipment (ORDER). Marking it picked moves its DRAFT / READY_TO_PICK shipments to PICKED; stock never moves here (it
 * leaves at Mark shipped). Nothing in this file touches a database.
 */

export const PICK_BATCH_MAX = 500

export const PICK_BATCH_STATUSES = ['OPEN', 'PICKING', 'PICKED', 'CANCELLED'] as const
export type PickBatchStatus = (typeof PICK_BATCH_STATUSES)[number]

/** A batch in one of these still holds its shipments: no other batch may take them. */
export const OPEN_PICK_BATCH_STATUSES = ['OPEN', 'PICKING'] as const satisfies readonly PickBatchStatus[]

export const PICK_BATCH_MODES = ['PILE', 'ORDER'] as const
export type PickBatchMode = (typeof PICK_BATCH_MODES)[number]

/** The shipment states a batch may take, and that Mark picked moves to PICKED. */
export const PICKABLE_SHIPMENT_STATUSES = ['DRAFT', 'READY_TO_PICK'] as const

export const PICK_BATCH_STATUS_WORDS: Readonly<Record<PickBatchStatus, string>> = {
  OPEN: 'Open',
  PICKING: 'Picking',
  PICKED: 'Picked',
  CANCELLED: 'Cancelled',
}

export const PICK_BATCH_MODE_WORDS: Readonly<Record<PickBatchMode, string>> = {
  PILE: 'Pick to pile',
  ORDER: 'Pick by order',
}

export function isPickBatchStatus(value: unknown): value is PickBatchStatus {
  return typeof value === 'string' && (PICK_BATCH_STATUSES as readonly string[]).includes(value)
}

export function isPickBatchMode(value: unknown): value is PickBatchMode {
  return typeof value === 'string' && (PICK_BATCH_MODES as readonly string[]).includes(value)
}

export function isOpenPickBatch(status: string | null | undefined): boolean {
  return !!status && (OPEN_PICK_BATCH_STATUSES as readonly string[]).includes(status)
}

// ── which shipment a batch may take ─────────────────────────────────────────────────────────────────────────────────

export type PickBatchRefusalReason = 'NOT_FOUND' | 'OTHER_WAREHOUSE' | 'BINNED' | 'HELD' | 'WAITS' | 'LABELLED' | 'STATUS' | 'IN_OPEN_BATCH'

export const PICK_BATCH_REFUSAL_WORDS: Readonly<Record<PickBatchRefusalReason, string>> = {
  NOT_FOUND: 'This shipment does not exist.',
  OTHER_WAREHOUSE: 'This shipment ships from another warehouse: a batch picks in one warehouse.',
  BINNED: 'This shipment is in Trash.',
  HELD: 'This shipment is on hold: release it first.',
  WAITS: 'The parcel of this order waits: release it first, or let the wait end by itself.',
  LABELLED: 'This shipment already has a label or a label purchase in progress.',
  STATUS: 'Only a shipment that is not picked yet (Draft or Ready to pick) can go in a batch.',
  IN_OPEN_BATCH: 'This shipment is already in another open batch.',
}

export interface PickBatchCandidate {
  status: string
  warehouseId: string | null
  heldAt?: Date | string | null
  /** The order's parcel waits now (the buyer was asked, or somebody holds it). */
  waits?: boolean
  deletedAt?: Date | string | null
  labelUrl?: string | null
  sendcloudParcelId?: string | null
  carrierShipmentId?: string | null
  labelAttemptId?: string | null
  /** The status of the batch the shipment is in now, if any. */
  pickBatchStatus?: string | null
}

/**
 * Why a batch for `warehouseId` may NOT take this shipment, or null when it may: it must exist, ship from that warehouse,
 * be out of Trash, not held, not waiting, without a label, DRAFT or READY_TO_PICK, and in no open batch (a picked or cancelled
 * batch does not hold it). The first reason in that order wins.
 */
export function pickBatchRefusal(shipment: PickBatchCandidate | null | undefined, warehouseId: string): PickBatchRefusalReason | null {
  if (!shipment) return 'NOT_FOUND'
  if (shipment.warehouseId !== warehouseId) return 'OTHER_WAREHOUSE'
  if (shipment.deletedAt) return 'BINNED'
  if (shipment.heldAt || shipment.status === 'ON_HOLD') return 'HELD'
  if (shipment.waits) return 'WAITS'
  if (shipment.labelUrl || shipment.sendcloudParcelId || shipment.carrierShipmentId || shipment.labelAttemptId) return 'LABELLED'
  if (!(PICKABLE_SHIPMENT_STATUSES as readonly string[]).includes(shipment.status)) return 'STATUS'
  if (isOpenPickBatch(shipment.pickBatchStatus)) return 'IN_OPEN_BATCH'
  return null
}

/** Mark picked moves this shipment of the batch, or says why it skips it. */
export function pickBatchSkipReason(shipment: { status: string; heldAt?: Date | string | null; deletedAt?: Date | string | null }): 'BINNED' | 'HELD' | 'STATUS' | null {
  if (shipment.deletedAt) return 'BINNED'
  if (shipment.heldAt || shipment.status === 'ON_HOLD') return 'HELD'
  if (!(PICKABLE_SHIPMENT_STATUSES as readonly string[]).includes(shipment.status)) return 'STATUS'
  return null
}

// ── batch moves ─────────────────────────────────────────────────────────────────────────────────────────────────────

const BATCH_MOVES: Readonly<Record<PickBatchStatus, readonly PickBatchStatus[]>> = {
  OPEN: ['PICKING', 'PICKED', 'CANCELLED'],
  PICKING: ['PICKED', 'CANCELLED'],
  PICKED: [],
  CANCELLED: [],
}

export function canMovePickBatch(from: string, to: string): boolean {
  const allowed = BATCH_MOVES[from as PickBatchStatus]
  return !!allowed && allowed.includes(to as PickBatchStatus)
}

// ── mode ────────────────────────────────────────────────────────────────────────────────────────────────────────────

/**
 * The mode a new batch starts in (Veeqo's rule): PILE when MORE than half of its shipments have one line, else ORDER.
 * `lineCounts` = the number of lines of each shipment. The person can switch.
 */
export function defaultPickMode(lineCounts: readonly number[]): PickBatchMode {
  if (lineCounts.length === 0) return 'PILE'
  const single = lineCounts.filter((n) => n === 1).length
  return single * 2 > lineCounts.length ? 'PILE' : 'ORDER'
}

// ── code ────────────────────────────────────────────────────────────────────────────────────────────────────────────

/** `B-YYMMDD-` of the day `at` in `timeZone` (default Europe/Rome, where the warehouse works). */
export function pickBatchCodePrefix(at: Date, timeZone = 'Europe/Rome'): string {
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone, year: '2-digit', month: '2-digit', day: '2-digit' }).formatToParts(at)
  const part = (type: string) => parts.find((p) => p.type === type)?.value ?? '00'
  return `B-${part('year')}${part('month')}${part('day')}-`
}

/** The next code of the day after the codes already used (`B-YYMMDD-NN`, NN from 01; past 99 it simply grows). */
export function nextPickBatchCode(existing: readonly string[], at: Date, timeZone = 'Europe/Rome'): string {
  const prefix = pickBatchCodePrefix(at, timeZone)
  let max = 0
  for (const code of existing) {
    if (!code.startsWith(prefix)) continue
    const n = Number.parseInt(code.slice(prefix.length), 10)
    if (Number.isInteger(n) && n > max) max = n
  }
  return `${prefix}${String(max + 1).padStart(2, '0')}`
}

// ── pile ────────────────────────────────────────────────────────────────────────────────────────────────────────────

/** One line of one shipment, as services/fulfillment/pick-lines.ts builds it. */
export interface PickLine {
  shipmentId: string
  productId: string | null
  sku: string
  productName: string | null
  quantity: number
  location: { locationCode: string; onHand: number; available: number } | null
}

export interface PilePickRow {
  productId: string | null
  sku: string
  productName: string | null
  /** Units to pick, summed over the shipments. */
  quantity: number
  location: { locationCode: string; onHand: number; available: number } | null
  /** The shipments that need it, in the order first seen. */
  shipmentIds: string[]
}

/**
 * Pick to pile: one row per product (per SKU when the line has no product), units summed across the shipments, sorted by
 * location code (the walk), unlocated last, then by SKU.
 */
export function pilePickLines(lines: readonly PickLine[]): PilePickRow[] {
  const rows = new Map<string, PilePickRow>()
  for (const line of lines) {
    const key = line.productId ? `p:${line.productId}` : `s:${line.sku}`
    const row = rows.get(key)
    if (!row) {
      rows.set(key, {
        productId: line.productId,
        sku: line.sku,
        productName: line.productName,
        quantity: line.quantity,
        location: line.location,
        shipmentIds: [line.shipmentId],
      })
      continue
    }
    row.quantity += line.quantity
    if (!row.location && line.location) row.location = line.location
    if (!row.productName && line.productName) row.productName = line.productName
    if (!row.shipmentIds.includes(line.shipmentId)) row.shipmentIds.push(line.shipmentId)
  }
  const last = '￿'
  return [...rows.values()].sort((a, b) => {
    const byLocation = (a.location?.locationCode ?? last).localeCompare(b.location?.locationCode ?? last)
    return byLocation !== 0 ? byLocation : a.sku.localeCompare(b.sku)
  })
}
