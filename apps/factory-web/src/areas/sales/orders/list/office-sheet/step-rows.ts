import type { SalesOrderStatus } from '@nexus/factory-domain/sales/orders/orders'
import type { OrderLife } from '@nexus/factory-domain/sales/order-life'
import { isHandStep, STEP_SET_MANY_MAX, type StepOrder } from '../../step/model'
import type { SheetRowRead } from './api'
import { customerNameOf } from '../../../../../lib/order-cells/customer-name'
import { orderKeyOf } from './map'

/**
 * N16 (owner round 2026-12-17, Session 3): the Sales › Orders sheet's rows as the step window reads them. The sheet reads lives, not
 * statuses: the facts' life says the order's step closely enough for the window's "facts: …" chips (the server reads each order's real
 * status again and tells every order that stays, with its reason). Pure.
 */
const LIFE_STATUS: Readonly<Partial<Record<OrderLife, SalesOrderStatus>>> = Object.freeze({
  CONFIRMED: 'CONFIRMED',
  IN_PRODUCTION: 'IN_PRODUCTION',
  READY_TO_SHIP: 'READY',
  SHIPPED: 'SHIPPED',
  AT_OUR_WAREHOUSE: 'SHIPPED',
  DELIVERED: 'DELIVERED',
  WITHDRAWN: 'CANCELLED',
})

/** The facts' step of an ORDER row (a hand step standing: the facts' own life). */
export const factsOfRow = (row: Pick<SheetRowRead, 'life' | 'byHand'>): SalesOrderStatus => LIFE_STATUS[row.byHand?.factsLife ?? row.life] ?? 'CONFIRMED'

/** The hand step standing on an ORDER row (its shown life said as a step), else null. */
export function handOfRow(row: Pick<SheetRowRead, 'life' | 'byHand'>): StepOrder['hand'] {
  if (!row.byHand) return null
  const step = LIFE_STATUS[row.life]
  return step && isHandStep(step) ? step : null
}

export const stepOrderOfRow = (row: SheetRowRead): StepOrder => ({ id: row.id, number: row.number ?? '', status: factsOfRow(row), version: row.version, hand: handOfRow(row) })

/** The ORDER rows Move N to a step… takes (never a Draft, a Sent order or a withdrawn one; at most 50: the rest wait). */
export function stepRowsPlanOf(rows: readonly SheetRowRead[], keys: readonly string[]): { readonly go: SheetRowRead[]; readonly other: number } {
  const picked = rows.filter((row) => keys.includes(orderKeyOf(row)))
  const go = picked.filter((row) => row.kind === 'ORDER' && row.life !== 'WITHDRAWN').slice(0, STEP_SET_MANY_MAX)
  return { go, other: picked.length - go.length }
}

/** The customer's name when every row is one customer's (the tick names them), else null. */
export function oneCustomerOf(rows: readonly SheetRowRead[]): string | null {
  const ids = new Set(rows.map((row) => row.party.id))
  return ids.size === 1 && rows[0] ? customerNameOf(rows[0].party) : null
}
