import { describe, expect, it } from 'vitest'
import { channelPlaces, studioPlaceHref } from './channelPlaces'

const live = (over: Record<string, unknown> = {}) => ({ state: 'active', listed: 1, notListed: 0, byState: { active: 1 }, externalId: null, url: null, channelErrorCount: 0, suppressedCount: 0, outOfSyncCount: 0, syncFailedCount: 0, ...over })
const destination = (key: string, channel: string, marketplace: string, over: Record<string, unknown> = {}) => ({ key, channel, marketplace, accountId: 'acc', aliasKey: '', label: `${channel} ${marketplace}`, ...over })
const chip = (destinationKey: string, over: Record<string, unknown> = {}) => ({ destinationKey, state: 'ready', issueCount: 0, counts: { blocked: 0, warn: 0, notComputed: 0, absent: 0, ready: 1 }, pending: false, computedAt: null, live: live(), ...over })
const page = (chips: unknown[], destinations: unknown[]) => ({ rows: [{ id: 'p', chips }], destinations }) as never

describe('where a product sells', () => {
  it('problems first, then live, then the places without a listing; Shared is not a place', () => {
    const places = channelPlaces(page(
      [chip('s', { live: null }), chip('it'), chip('de', { state: 'absent', live: live({ state: 'not_listed', listed: 0, notListed: 1, byState: {} }) }), chip('fr', { live: live({ syncFailedCount: 2 }) })],
      [destination('s', 'SHARED', ''), destination('it', 'AMAZON', 'IT'), destination('de', 'AMAZON', 'DE'), destination('fr', 'AMAZON', 'FR')],
    ), 'p')
    expect(places.map((p) => [p.label, p.tone, p.state, p.why])).toEqual([
      ['AMAZON FR', 'problem', 'Active', '2 Push failed'], ['AMAZON IT', 'live', 'Active', null], ['AMAZON DE', 'none', 'Not listed', null],
    ])
  })
  it('says what stops the next publish, and the place’s own note', () => {
    const places = channelPlaces(page(
      [chip('it', { state: 'blocked', issueCount: 7 }), chip('x', { state: 'absent', live: live({ state: 'not_listed', listed: 0, notListed: 1, byState: {} }) })],
      [destination('it', 'EBAY', 'IT'), destination('x', 'ETSY', 'GLOBAL', { note: 'No account is recorded.' })],
    ), 'p')
    expect(places.map((p) => p.why)).toEqual(['7 things to fix before it can publish', 'No account is recorded.'])
  })
  it('a family counts its variations', () => {
    const [place] = channelPlaces(page([chip('it', { live: live({ state: 'mixed', listed: 18, notListed: 2, byState: { active: 18 } }) })], [destination('it', 'AMAZON', 'IT')]), 'p')
    expect(place.state).toBe('18 Active · 2 Not listed')
  })
  it('a main product: the listings of its variations are added up, place by place', () => {
    const members = { rows: [
      { chips: [chip('it', { live: live({ state: 'not_listed', listed: 0, notListed: 1, byState: {} }) })] },
      { chips: [chip('it', { state: 'blocked', issueCount: 2 })] }, { chips: [chip('it', { state: 'blocked', issueCount: 3, live: live({ syncFailedCount: 1 }) })] },
    ] } as never
    const [place] = channelPlaces(page([chip('it', { live: live({ state: 'not_listed', listed: 0, notListed: 1, byState: {} }) })], [destination('it', 'AMAZON', 'IT', { label: 'Amazon IT · Shop' })]), 'p', members)
    expect(place).toMatchObject({ label: 'Amazon IT · Shop', tone: 'problem', state: '2 Active · 1 Not listed', why: '1 Push failed' })
  })
  it('a family says how many variations have something to fix, not the sum of their faults', () => {
    const blocked = (issueCount: number) => ({ chips: [chip('it', { state: 'blocked', issueCount, counts: { blocked: 1, warn: 0, notComputed: 0, absent: 0, ready: 0 } })] })
    const [place] = channelPlaces(page([chip('it')], [destination('it', 'AMAZON', 'IT')]), 'p', { rows: [blocked(7), blocked(7), { chips: [chip('it')] }] } as never)
    expect(place.why).toBe('2 variations with something to fix')
  })
  it('the link opens that channel, market and account', () => {
    expect(studioPlaceHref('p/1', { channel: 'EBAY', marketplace: 'IT', accountId: 'a', aliasKey: 'x' })).toBe('/products/p%2F1/edit/studio?scope=EBAY&market=IT&account=a&alias=x')
  })
  it('an empty answer is no places', () => { expect(channelPlaces(page([], []), 'p')).toEqual([]); expect(channelPlaces({ rows: [], destinations: [] } as never, 'p')).toEqual([]) })
})
