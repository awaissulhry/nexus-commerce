import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { LOCALES } from '../../../../lib/i18n/locales'
import { createTranslator, messagesFor } from '../../../../lib/i18n/messages'
import type { CustomerUrgency } from '../../../_shared/customer-urgency/api'
import { urgencyFootOf, urgencyFootTouched } from './urgency-foot' // owr-s2-32 step 4b: workFootOf went with the foot line

/**
 * F-CW-302 (10-design §3.6; lead settle S35) — the Work tab's foot line: the order the rows stand in, in the reader's words, and the
 * customer's urgency state ("3 of at most 3 urgent now" / "Customer urgency is off for Seed Racing · Portal settings ›"). Host-only:
 * the read is made ONLY on the customer's Work tab and ONLY with workorders.view. Made-up customers only.
 */

const use = (used: number, max: number) => ({ used, max, agreed: max, left: Math.max(0, max - used), over: used > max, words: { it: '', en: '' } })
type UrgencyCompany = CustomerUrgency['companies'][number]
const anOrder = (id: string): UrgencyCompany['orders'][number] => ({ id, number: `SEED-SO-${id}`, customerRef: null, status: 'IN_PRODUCTION', orderDate: '2026-11-01', urgency: 'REGULAR', counted: false, urgentRank: null, setBy: null, setAt: null, setByPerson: null, locked: false, lockReason: null, lockedAt: null, lockedBy: null, words: { it: '', en: '' } })
/** One of our companies the customer works with: its own urgent list (`used` of `max`) and how many of the customer's orders it holds. */
const company = (code: string, used: number, max: number, orders = 1): UrgencyCompany => ({ company: { id: code, code, name: `Seed ${code}` }, use: use(used, max), mayOverride: true, orders: Array.from({ length: orders }, (_, index) => anOrder(`${code}${index + 1}`)) })
const read = (on: boolean, companies: CustomerUrgency['companies'], max = 3): Pick<CustomerUrgency, 'urgency' | 'companies'> => ({ urgency: { on, max, dormant: null }, companies })

describe('F-CW-302: the customer\'s urgency for the foot', () => {
  it('"3 of at most 3": the marks that count and the quota of the ONE company the customer has orders at', () => {
    expect(urgencyFootOf(read(true, [company('A', 3, 3)]))).toEqual({ on: true, used: 3, max: 3, companies: [] })
    expect(urgencyFootOf(read(false, [company('A', 0, 3)]))).toEqual({ on: false, used: 0, max: 3, companies: [] })
    // It works with two of our companies but has orders at one only: that company's own numbers, never a sum.
    expect(urgencyFootOf(read(true, [company('A', 2, 3), company('B', 0, 4, 0)]))).toEqual({ on: true, used: 2, max: 3, companies: [] })
    // No order anywhere: nothing is marked; every list's quota. No company in the answer: the customer's own quota.
    expect(urgencyFootOf(read(true, [company('A', 0, 3, 0), company('B', 0, 3, 0)]))).toEqual({ on: true, used: 0, max: 6, companies: [] })
    expect(urgencyFootOf(read(true, [], 5))).toEqual({ on: true, used: 0, max: 5, companies: [] })
  })

  // T.0 (lead, after W3): a sum would say a quota nobody has ("3 of at most 6") — each company is named with its own numbers.
  it('orders at MORE than one company: each company named with its own marks and quota, in the read\'s order', () => {
    const foot = urgencyFootOf(read(true, [company('A', 2, 3), company('B', 1, 3), company('C', 0, 3, 0)]))
    expect(foot.companies).toEqual([{ name: 'Seed A', used: 2, max: 3 }, { name: 'Seed B', used: 1, max: 3 }]) // C holds no order of the customer: not named
    expect([foot.used, foot.max]).toEqual([3, 9])
    // owr-s2-32 step 4b (pins moved): the foot line that named each company went (no place in the design); the read keeps their numbers.
  })

  it('read again when the customer\'s urgency or its portal settings change — on nothing else', () => {
    expect(urgencyFootTouched('brand_production.urgency_changed')).toBe(true)
    expect(urgencyFootTouched('partner_portal.settings_changed')).toBe(true)
    for (const type of ['sales_order.updated', 'brand_production.stage_reached', 'thread.message_posted']) expect(urgencyFootTouched(type), type).toBe(false)
  })
})

// owr-s2-32 step 4b (pins moved; S2's answer, the Owner 11-29: words with no place in the design are left out): the foot LINE went — its
// model (workFootOf), its view (WorkFoot.tsx) and its words (customers.work.foot.*); the read stays for the switch (urgencyOff).
describe('owr-s2-32 step 4b: no foot line under the Work tab\'s sheet', () => {
  it('the line, its view and its words are gone; the sheet\'s own sort words stay (Sort ▾ says them)', () => {
    expect(readFileSync(new URL('./urgency-foot.ts', import.meta.url), 'utf8')).not.toMatch(/workFootOf|WorkFootLine|FootWords/)
    expect(() => readFileSync(new URL('./view/WorkFoot.tsx', import.meta.url), 'utf8')).toThrow()
    for (const locale of LOCALES) {
      const t = createTranslator(locale, messagesFor(locale, ['parties']).parties!)
      for (const key of ['customers.work.foot.after', 'customers.work.foot.sorted', 'customers.work.foot.use', 'customers.work.foot.useEach', 'customers.work.foot.useCompany', 'customers.work.foot.off']) expect(t(key), `${locale} ${key}`).toBe(key)
      const s = createTranslator(locale, messagesFor(locale, ['orders-sheet'])['orders-sheet']!)
      for (const key of ['sort.urgent', 'sort.urgentRule', 'sort.urgentRuleOff']) expect(s(key, { customer: 'Seed Racing' }), `${locale} ${key}`).not.toBe(key)
    }
  })
})

describe('F-CW-302: host-only — the read is the Work tab\'s, with workorders.view (S35; source)', () => {
  const source = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8')

  it('the page reads it only while the Work tab is shown and only with workorders.view; the tab draws NO line (owr-s2-32 step 4b)', () => {
    const page = source('./CustomerRecord.tsx')
    expect(page).toContain("const urgencyFoot = useUrgencyFoot(partyId, tab === 'work' && can.orders && workCan.workorders)")
    expect(page).not.toContain('mayPortal=') // its only use was the line's door
    const tab = source('./view/WorkTab.tsx')
    expect(tab).not.toMatch(/WorkFoot|workFootOf|LIMITS_ANCHOR/)
    expect(tab).toContain('urgencyOff: urgencyFoot !== null && !urgencyFoot.on') // the read still sets the sheet's switch
    // The read is the shared one the work order's Customer card makes — no second route, no rule of our own.
    expect(source('./urgency-foot.ts')).toContain("import { getCustomerUrgency, type CustomerUrgency } from '../../../_shared/customer-urgency/api'")
  })

  it('Sales › Orders and Made to measure draw no foot and make no such read', () => {
    for (const host of ['../../orders/list/OrdersPage.tsx', '../../mtm/MtmPage.tsx', '../../orders/list/use-orders-sheet.ts', '../../orders/list/view/OrdersListView.tsx']) expect(source(host), host).not.toMatch(/WorkFoot|useUrgencyFoot|getCustomerUrgency/)
  })
})
