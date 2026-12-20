import { describe, expect, it } from 'vitest'
import { officeBar, type SheetAddress } from './filter-bar'
import { LATE_ASK, tileTermOf } from './map' // video fix PR-1 (O1)

/** N33 — the filter bar of the orders list and its address: the tab, the one customer and the bar say one thing. */

const P = '0190f0e2-6666-7000-8000-000000000001'
const Q = '0190f0e2-6666-7000-8000-000000000002'
const at = (over: Partial<SheetAddress> = {}): SheetAddress => ({ f: '', life: 'all', party: null, ...over })

describe('N33 — Sales › Orders, the bar and the address', () => {
  it('a tab and a customer from an old link show in the bar', () => {
    expect(officeBar.term(at())).toBe('')
    expect(officeBar.term(at({ life: 'ready', party: P }))).toBe(`customer:${P};status:ready`)
  })

  it('one state is its tab, one customer its own term; several are the bar\'s', () => {
    expect(officeBar.change(at(), `customer:${P};status:ready`)).toEqual({ party: P, life: 'ready', f: '' })
    expect(officeBar.change(at(), `customer:${P},${Q};status:drafts,ready`)).toEqual({ party: null, life: 'all', f: `customer:${P},${Q};status:drafts,ready` })
  })

  it('Clear opens every order again; another field keeps the tab', () => {
    expect(officeBar.change(at({ life: 'ready', party: P, f: 'waits:you' }), '')).toEqual({ party: null, life: 'all', f: '' })
    expect(officeBar.change(at({ life: 'ready' }), 'status:ready;waits:you')).toEqual({ party: null, life: 'ready', f: 'waits:you' })
  })

  // Video fix PR-1 (O1): the "Late" tile = the tab All + the bar's promised:late, as use-office-sheet's onFilter writes it.
  const lateFrom = (address: SheetAddress): SheetAddress => {
    const picked = officeBar.view(address, 'all')
    return { ...address, ...picked, f: tileTermOf(picked.f ?? address.f, LATE_ASK) }
  }
  it('the Late tile opens All with promised:late; the customer and the other fields stay, another promise word goes', () => {
    expect(lateFrom(at({ life: 'production' }))).toEqual({ life: 'all', party: null, f: 'promised:late' })
    expect(lateFrom(at({ life: 'ready', party: P, f: 'waits:you;promised:today' }))).toEqual({ life: 'all', party: P, f: 'waits:you;promised:late' })
    expect(lateFrom(at({ f: `status:drafts,ready;waits:you` }))).toEqual({ life: 'all', party: null, f: 'waits:you;promised:late' })
    // The bar then shows it — and a tab picked next keeps it (the tab narrows the late orders).
    expect(officeBar.term(lateFrom(at({ party: P })))).toBe(`promised:late;customer:${P}`)
    expect(officeBar.view(lateFrom(at()), 'production')).toEqual({ life: 'production', f: 'promised:late' })
    // Clear in the bar opens every order again.
    expect(officeBar.change(lateFrom(at()), '')).toEqual({ party: null, life: 'all', f: '' })
  })
})
