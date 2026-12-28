/**
 * Inbound › Arrivals — one new status for several ticked shipments: Mark arrived (the lorry brought three), Mark in transit, Cancel….
 * Pure: no React, no fetch; the Node tests read it.
 *
 *   moveSplit     which ticked shipments can take the status, and why each other one cannot. The rules of the server
 *                 (inbound.service ALLOWED_MANUAL_TRANSITIONS) and of the shipment's own window: a shipment that received units is
 *                 closed short, never cancelled; an old FBA send or transfer is read only.
 *   moveBody      POST /fulfillment/inbound/:id/transition, one request for each shipment, with the version its row showed: a shipment
 *                 that somebody changed meanwhile is left as it is, and a second press moves nothing twice.
 *   moveAnswer    what is said after it: how many moved, and each one that did not, by name, with the server's own sentence.
 */
import { cancelHeldOf } from '../_window/editModel'
import { shipmentTitle, type ArrivalRow } from './arrivalsModel'

export type BulkMove = 'ARRIVED' | 'IN_TRANSIT' | 'CANCELLED'

const plural = (n: number) => `${n.toLocaleString('en-GB')} ${n === 1 ? 'shipment' : 'shipments'}`

export const MOVE_WORDS: Record<BulkMove, { button: string; title: (n: number) => string; go: (n: number) => string; none: string; done: (n: number) => string; others: (n: number) => string }> = {
  ARRIVED: {
    button: 'Mark arrived', title: (n) => `Mark ${plural(n)} arrived?`, go: (n) => `Mark ${n} arrived`, none: 'None of them can be marked arrived',
    done: (n) => `${plural(n)} marked arrived. Count the units in with Receive.`, others: (n) => `The other ${n} ${n === 1 ? 'is' : 'are'} marked arrived.`,
  },
  IN_TRANSIT: {
    button: 'Mark in transit', title: (n) => `Mark ${plural(n)} in transit?`, go: (n) => `Mark ${n} in transit`, none: 'None of them can be marked in transit',
    done: (n) => `${plural(n)} marked in transit.`, others: (n) => `The other ${n} ${n === 1 ? 'is' : 'are'} marked in transit.`,
  },
  CANCELLED: {
    button: 'Cancel…', title: (n) => `Cancel ${plural(n)}?`, go: (n) => `Cancel ${plural(n)}`, none: 'None of them can be cancelled',
    done: (n) => `${plural(n)} cancelled. The reason is in the history of each.`, others: (n) => `The other ${n} ${n === 1 ? 'is' : 'are'} cancelled.`,
  },
}

const HERE = new Set(['ARRIVED', 'RECEIVING', 'PARTIALLY_RECEIVED'])
const DONE = new Set(['RECEIVED', 'RECONCILED', 'CLOSED'])

/** Why this shipment cannot take the status, as one sentence with its name; null: it can. */
export function moveBlock(row: ArrivalRow, to: BulkMove): string | null {
  const name = shipmentTitle(row)
  if (row.type === 'FBA') return `${name} is an old send to Amazon: read only.`
  if (row.type === 'TRANSFER') return `${name} is an old transfer: read only.`
  if (to === 'CANCELLED') {
    if (row.status === 'CANCELLED') return `${name} is cancelled already.`
    if (row.status === 'CLOSED') return `${name} is closed already.`
    if (DONE.has(row.status)) return `${name} is received in full. Close it instead.`
    return cancelHeldOf({ status: row.status, deletedAt: row.deletedAt ?? null, items: row.items }, name)
  }
  if (row.status === 'CANCELLED') return `${name} is cancelled.`
  if (DONE.has(row.status)) return `${name} is received already.`
  if (HERE.has(row.status)) return `${name} is here already.`
  if (row.status === 'DRAFT') return `${name} is a draft. Open it and mark it expected first.`
  if (row.status === 'IN_TRANSIT' && to === 'IN_TRANSIT') return `${name} is in transit already.`
  return null
}

export interface MoveSplit { go: ArrivalRow[]; stay: Array<{ row: ArrivalRow; why: string }> }

export function moveSplit(rows: readonly ArrivalRow[], to: BulkMove): MoveSplit {
  const go: ArrivalRow[] = []
  const stay: MoveSplit['stay'] = []
  for (const row of rows) {
    const why = moveBlock(row, to)
    if (why === null) go.push(row)
    else stay.push({ row, why })
  }
  return { go, stay }
}

/** Why the button waits: nothing ticked can take the status. One ticked shipment: its own reason. */
export function moveHeld(split: MoveSplit, to: BulkMove): string | null {
  if (split.go.length > 0) return null
  return split.stay.length === 1 ? split.stay[0].why : MOVE_WORDS[to].none
}

/** A question first: always before a cancel (it cannot be undone), else only when some of the ticked ones stay. */
export const moveAsks = (split: MoveSplit, to: BulkMove): boolean => to === 'CANCELLED' || split.stay.length > 0

export function moveBody(row: ArrivalRow, to: BulkMove, reason?: string): { status: BulkMove; expectedVersion?: number; reason?: string } {
  return { status: to, ...(typeof row.version === 'number' ? { expectedVersion: row.version } : {}), ...(to === 'CANCELLED' && reason ? { reason } : {}) }
}

export const NO_ANSWER = 'Nexus did not answer. Look at this shipment before you press again.'
/** One shipment after its request: null = it moved, else the sentence why not. */
export interface MoveOutcome { row: ArrivalRow; refused: string | null }

export function moveAnswer(to: BulkMove, outcomes: readonly MoveOutcome[]): { done: string | null; refused: string | null } {
  const moved = outcomes.filter((o) => o.refused === null).length
  const kept = outcomes.filter((o) => o.refused !== null)
  if (kept.length === 0) return { done: moved > 0 ? MOVE_WORDS[to].done(moved) : null, refused: null }
  const each = kept.map((o) => `${shipmentTitle(o.row)}: ${o.refused}`).join(' ')
  return { done: null, refused: moved > 0 ? `${each} ${MOVE_WORDS[to].others(moved)}` : each }
}
