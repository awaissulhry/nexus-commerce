import type { OrderLife } from '@nexus/factory-domain/sales/order-life'
import { departmentToneOf, type DepartmentTone } from '../department/model'

/**
 * owb-fl-lm14 (S5; LF look/S5.md rows 30, 31; P/ui.js lifeTone, P v2.css `.herocard t-<lifeTone>`) — the colour of an order's life
 * as one of the ten group tones (lib/department's tone classes; the solid step: lib/dept-solid), for a head card's top edge and wash.
 * ONE table for both doors: the office's Chains page and the floor's chain. Draft slate, sent blue, confirmed / ready / shipped /
 * delivered emerald, at our warehouse slate, withdrawn red; in production the caller uses the step the order is at, and this
 * table's emerald only when it names none (P lifeTone `w.stage == null`).
 */
export const LIFE_CARD_TONE: Readonly<Record<OrderLife, DepartmentTone>> = Object.freeze({
  DRAFT: 'slate',
  SENT: 'blue',
  CONFIRMED: 'emerald',
  IN_PRODUCTION: 'emerald',
  READY_TO_SHIP: 'emerald',
  SHIPPED: 'emerald',
  AT_OUR_WAREHOUSE: 'slate',
  DELIVERED: 'emerald',
  WITHDRAWN: 'red',
})

/**
 * A head card's colour: an order made on a chain, the step it is at (its department's tone); else the order's life colour; null: the
 * card names no order (it keeps its plain look).
 */
export const cardToneOf = (life: OrderLife | null | undefined, place: { readonly department?: { readonly tone: string } | null } | null): DepartmentTone | null =>
  place ? departmentToneOf(place.department?.tone) : life ? LIFE_CARD_TONE[life] : null
