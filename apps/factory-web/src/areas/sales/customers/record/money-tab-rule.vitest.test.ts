import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { recordTabs, SIDES } from '../../../parties/_shared/model'
import { roleHeld } from './fixtures'
import { termsCan } from './terms/model'

/**
 * owr-s2-10c (look round 2 Batch F, the MONEY TAB check; prototype rec.js custTabsOf `...(seesMoney() ? [['money', 'Money', null]] : [])`,
 * core.js:462 `seesMoney` = the person who sees prices) — the customer's Money tab, and every door to it (the Overview's "Money ›", the
 * deposit date's door, Terms' credit line), for a reader of the price grain only. Found on main: `can.money` was money.price OR
 * receivables.view OR sales.credit.view, so Sales (no grain, but receivables.view + sales.credit.view) and Read-only saw a Money tab of words
 * with no amount (the API drops every price field: no amount reached them). The design gives Sam none. Owner and Finance keep it. Written, not run.
 */

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')

describe('the Money tab: the price grain only (the design’s seesMoney)', () => {
  it('the role templates: Sales holds receivables.view and sales.credit.view but no price grain; Owner and Finance hold it', () => {
    const sales = roleHeld('sales')
    expect(sales.has('money.price')).toBe(false)
    expect(sales.has('receivables.view')).toBe(true)
    expect(sales.has('sales.credit.view')).toBe(true)
    expect(roleHeld('owner').has('money.price')).toBe(true)
    expect(roleHeld('finance').has('money.price')).toBe(true)
    expect(roleHeld('read_only').has('money.price')).toBe(false)
  })

  it('the page’s rights: ONE rule, money.price; the terms’ copy and the gallery’s copy say the same', () => {
    expect(read('../../../parties/_shared/PartyRecord.tsx')).toContain("    money: held.has('money.price'),\n")
    expect(read('../../../parties/_shared/PartyRecord.tsx')).not.toContain("held.has('money.price') || held.has('receivables.view') || held.has('sales.credit.view')")
    expect(read('./terms/model.ts')).toContain("money: held.has('money.price'), // owr-s2-10c")
    expect(read('./fixtures.ts')).toContain("money: held.has('money.price'), // owr-s2-10c")
  })

  it('no Money tab without it: the customer’s tabs leave it out; with it the tab is there, in its place', () => {
    const base = { view: true, manage: false, block: false, vies: false, quotes: true, orders: true, purchaseOrders: false, price: false, cost: false, threads: true, partners: true, projects: true, projectsManage: false, inquiries: true, ordersManage: true, tasks: true, workorders: true }
    expect(recordTabs(SIDES.customers, { ...base, money: false } as never)).not.toContain('money')
    expect(recordTabs(SIDES.customers, { ...base, price: true, money: true } as never)).toEqual(['work', 'quotes', 'overview', 'money', 'people', 'terms', 'portal'])
  })

  it('Terms’ credit line (a quiet door to Money) follows the tab: none for Sales or Read-only, there for a price holder', () => {
    expect(termsCan([...roleHeld('sales')]).money).toBe(false)
    expect(termsCan([...roleHeld('read_only')]).money).toBe(false)
    expect(termsCan([...roleHeld('finance')]).money).toBe(true)
  })

  it('an address that asks Sales for Money shows Work with its one line (Z27), never an empty tab', () => {
    expect(read('./view/CustomerRecordView.tsx')).toContain("{tab === 'work' && moneyTabNote && <MoneyTabNote />}")
  })
})
