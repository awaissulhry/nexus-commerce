import { describe, expect, it } from 'vitest'
import { officeBar, type SheetAddress } from './filter-bar'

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
})
