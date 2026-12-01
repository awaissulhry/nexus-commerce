import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { CUSTOMER_ORDER_STATUSES } from '@nexus/factory-domain/sales/portal-orders/status'
import type { OrderRecord } from './api'
import { mayAskChangeOf, orderBandOf, type OrderBandFacts } from './band'
import { orderRecord, orderWords, PREFIX } from './design-data'

/**
 * owr-s2-36 — look round 6 fixes, part 1, the portal order page (Bianca). Written, not run (Owner rule: checks at the end).
 */

const src = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')
const FACTS: OrderBandFacts = { ask: { held: null } }
const bandOf = (status: OrderRecord['order']['status'], over: Partial<OrderRecord['order']> = {}) =>
  orderBandOf({ words: orderWords('en'), record: orderRecord({ status, ...over }), prefix: PREFIX, facts: FACTS })

// ---- step 4: C-P3 — a SENT order has no "Ask for a change…" (P/rec.js:79 portal primary; :603 the All changes foot) -------------------
describe('owr-s2-36 step 4 — C-P3: "Ask for a change…" only once the factory confirmed the order', () => {
  it('confirmed, in production, ready (and partly shipped: pieces still at the factory) ask; Sent, shipped, delivered, cancelled do not', () => {
    const asks = CUSTOMER_ORDER_STATUSES.filter((status) => mayAskChangeOf(status))
    expect(asks).toEqual(['CONFIRMED', 'IN_PRODUCTION', 'READY', 'PARTLY_SHIPPED'])
    expect(mayAskChangeOf('REQUESTED')).toBe(false)
  })

  it('Your order 8 (Sent, office-typed): no primary in the band at all — no "Ask for a change…", and no "Take it back" (no take-back exists)', () => {
    const band = bandOf('REQUESTED', { subject: null })
    expect(band.actions).toEqual([])
    expect(band.title).toBe('Your order 11 · New order')
    expect(bandOf('CONFIRMED').actions?.map((action) => action.id)).toEqual(['ask'])
  })

  it('the All changes window\'s "Ask for a change…" foot follows the SAME rule (never on a Sent order)', () => {
    expect(src('./OrderPage.tsx')).toContain('ask: mayAsk && !preview && record !== null && mayAskChangeOf(record.order.status)')
    expect(src('./band.ts')).toContain('const open = mayAskChangeOf(order.status)')
  })
})
