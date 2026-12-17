import type { OrderLife } from '@nexus/factory-domain/sales/order-life'
import { STEP_SET_MANY_MAX, type HandStep, type StepOrder } from '../../step/model'
import type { SheetRowRead } from './api'
import { customerNameOf } from '../../../../../lib/order-cells/customer-name'
import { orderKeyOf, stepRowOpen } from './map'

/**
 * N16 (owner round 2026-12-17, Session 3): the Sales › Orders sheet's rows as the step window reads them. The facts are the order's REAL
 * status as the row sends it (`factStatus`), never a guess from its life: Closed, Waiting for a yes and Partly shipped share their life
 * with other statuses. Only the hand step itself is read from the life shown (a hand step has a life of its own). Pure.
 */
const HAND_STEP_OF: Readonly<Partial<Record<OrderLife, HandStep>>> = Object.freeze({
  CONFIRMED: 'CONFIRMED',
  IN_PRODUCTION: 'IN_PRODUCTION',
  READY_TO_SHIP: 'READY',
  SHIPPED: 'SHIPPED',
  DELIVERED: 'DELIVERED',
})

/** The hand step standing on an ORDER row (its shown life said as a step), else null. */
export const handOfRow = (row: Pick<SheetRowRead, 'life' | 'byHand'>): StepOrder['hand'] => (row.byHand ? (HAND_STEP_OF[row.life] ?? null) : null)

/** The row as the window reads it; null: it cannot move (no order, or a status that stays). */
export function stepOrderOfRow(row: SheetRowRead): StepOrder | null {
  if (!stepRowOpen(row) || row.factStatus === null) return null
  return { id: row.id, number: row.number ?? '', status: row.factStatus, version: row.version, hand: handOfRow(row), subject: row.subject }
}

/**
 * The rows Move N to a step… takes: the orders that may move, at most 50. `other`: ticked rows that cannot move (a Draft or Sent order, a
 * closed, cancelled or waiting one); `later`: orders that may move but are over the 50 — the window says how many of each stay.
 */
export function stepRowsPlanOf(rows: readonly SheetRowRead[], keys: readonly string[]): { readonly go: SheetRowRead[]; readonly other: number; readonly later: number } {
  const picked = rows.filter((row) => keys.includes(orderKeyOf(row)))
  const open = picked.filter(stepRowOpen)
  return { go: open.slice(0, STEP_SET_MANY_MAX), other: picked.length - open.length, later: Math.max(0, open.length - STEP_SET_MANY_MAX) }
}

/** The customers of the rows, each once, in the rows' order (the tick names them). */
export function customersOf(rows: readonly SheetRowRead[]): string[] {
  return [...new Map(rows.map((row) => [row.party.id, customerNameOf(row.party)])).values()]
}
