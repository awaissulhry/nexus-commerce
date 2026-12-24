import { describe, expect, it } from 'vitest'
import { filterValues, modernAddress, planAddress } from './address'

const said = (s: string) => Object.fromEntries(new URLSearchParams(modernAddress(s) ?? '?'))
describe('addresses of the page before', () => {
  it('open the same thing', () => {
    expect(said('?market=IT&campaign=c1')).toEqual({ mks: 'IT', chs: 'amazon', 'f.campaign': 'c1' }) // from the Bids page
    expect(said('?row=g1&drawer=next24')).toEqual({ plan: 'g1', tab: 'next' })
    expect(said('?row=g1&drawer=activity&portfolio=7,8')).toEqual({ plan: 'g1', tab: 'did', 'f.portfolio': '7,8' })
    expect(said('?grain=campaigns&schedule=g1&cstatus=PAUSED')).toEqual({ view: 'campaigns', 'f.plan': 'g1', 'f.status': 'paused' })
    expect(said('?status=active&health=bad,ok&windows=none&mode=holding')).toEqual({ 'f.mode': 'AUTO', 'f.works': 'Refused,Works', bare: '1' })
    expect(said('?ceiling=binding,base-alone&grain=campaigns')).toEqual({ view: 'campaigns', 'f.cap': 'held,over' })
    expect(said('?market=all')).toEqual({})
  })
  it('of the builder lead to the page of the plan', () => {
    const page = '/marketing/ads/rules-automation/dayparting/new'
    expect(planAddress({})).toBe(page)
    expect(planAddress({ groupId: 'g 1' })).toBe(`${page}?plan=g+1`)
    expect(planAddress({ scheduleId: 's1', style: 'classic' })).toBe(`${page}?scheduleId=s1`)
  })
  it('new addresses stay as they are', () => {
    expect(modernAddress('?view=campaigns&plan=g1&tab=did&f.mode=OFF&chs=amazon&mks=DE&from=2026-01-01')).toBeNull()
    expect(modernAddress('')).toBeNull()
    expect(filterValues(new URLSearchParams('f.mode=OFF,AUTO'), 'mode')).toEqual(['OFF', 'AUTO'])
  })
})
