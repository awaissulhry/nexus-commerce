/** A saved view of Reporting is everything a person sees: its address, and what the part keeps in the browser. Made-up names. */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { WHERE_START, whereFromAddress } from '../_where/whereModel'
import { applyKeys, isOldView, keysDiffer, storedKeys, TAB_PREFIX, viewAddress, viewNow } from './views'

class Store { m = new Map<string, string>(); get length() { return this.m.size } key(i: number) { return [...this.m.keys()][i] ?? null } getItem(k: string) { return this.m.get(k) ?? null } setItem(k: string, v: string) { this.m.set(k, v) } removeItem(k: string) { this.m.delete(k) } }
beforeEach(() => { vi.stubGlobal('localStorage', new Store()) })

describe('a saved view', () => {
  it('no part may keep what belongs to another', () => { const all = Object.values(TAB_PREFIX); for (const a of all) expect(all.filter((b) => b.startsWith(a))).toEqual([a]) })
  it('keeps the days and places in the address; the part, the view and an open window are not a change', () => {
    localStorage.setItem('rpx-business-blocks', '{"order":["stats"]}'); localStorage.setItem('rpx-brand-blocks', 'x')
    const saved = viewNow('business', new URLSearchParams('mks=IT&cmp=year&view=v1'))
    expect(saved).toEqual({ 'rpx-business-blocks': '{"order":["stats"]}', 'rpx-business-address': 'cmp=year&mks=IT' })
    expect([keysDiffer(saved, viewNow('business', new URLSearchParams('cmp=year&mks=IT&open=x'))), keysDiffer(saved, viewNow('business', new URLSearchParams('mks=DE&cmp=year')))]).toEqual([false, true])
  })
  it('opens where it was saved, and puts back what it kept: a block hidden after it is there again', () => {
    localStorage.setItem('rpx-explorer-blocks', 'later'); localStorage.setItem('rpx-explorer-more', 'later'); localStorage.setItem('other', '1')
    const v = { id: 'v2', payload: { tab: 'explorer', market: 'all', keys: { 'rpx-explorer-blocks': 'then', 'rpx-explorer-address': 'by=market&mks=DE' } } }
    applyKeys('explorer', storedKeys(v.payload.keys))
    expect([localStorage.getItem('rpx-explorer-blocks'), localStorage.getItem('rpx-explorer-more'), localStorage.getItem('rpx-explorer-address'), localStorage.getItem('other')]).toEqual(['then', null, null, '1'])
    expect(viewAddress(v, 'explorer')).toBe('by=market&mks=DE&tab=explorer&view=v2')
  })
  it('a view of the places the page starts with says them: the places of now do not stay, and nothing is said to be changed', () => {
    const v = { id: 'v4', payload: { tab: 'business', market: 'all', keys: viewNow('business', new URLSearchParams('cmp=none')) } }, at = new URLSearchParams(viewAddress(v, 'business'))
    expect([whereFromAddress(at), keysDiffer(v.payload.keys, viewNow('business', at))]).toEqual([WHERE_START, false])
  })
  it('one of the page before opens in its market, and is not said to be changed', () => {
    const v = { id: 'v3', payload: { tab: 'hourly', market: 'IT', keys: { 'rpx-hourly-sections': '{}' } } }
    expect([isOldView(v), viewAddress(v, 'hours')]).toEqual([true, 'chs=amazon&mks=IT&tab=hours&view=v3'])
  })
})
