import { describe, expect, it } from 'vitest'
import type { ReadinessChip, ReadinessDestination } from '@nexus/shared/listing-readiness'
import { marketsRoom, onChannelRoom } from './rowRoom'

const chip = (destinationKey: string, over: Partial<ReadinessChip> = {}): ReadinessChip => ({
  destinationKey, state: 'ready', counts: { blocked: 0, warn: 0, notComputed: 0, absent: 0, ready: 1 }, issueCount: 0, pending: false, computedAt: null, ...over,
})
const place = (key: string, channel: string, marketplace: string, label: string, accountId: string | null = null): ReadinessDestination => ({ key, channel, marketplace, accountId, aliasKey: '', label })
const PLACES = [
  place('s', 'SHARED', '', 'Shared'), place('sh', 'SHOPIFY', 'GLOBAL', 'Shopify'), place('et', 'ETSY', 'GLOBAL', 'Etsy'),
  place('ad', 'AMAZON', 'DE', 'Amazon DE'), place('ae', 'AMAZON', 'ES', 'Amazon ES'), place('af', 'AMAZON', 'FR', 'Amazon FR'), place('ai', 'AMAZON', 'IT', 'Amazon IT'), place('au', 'AMAZON', 'UK', 'Amazon UK'),
  place('ed', 'EBAY', 'DE', 'eBay DE · Rivano Moto', 'one'), place('ei', 'EBAY', 'IT', 'eBay IT · Rivano Moto', 'one'), place('od', 'EBAY', 'DE', 'eBay DE · Rivano Outlet', 'two'), place('oi', 'EBAY', 'IT', 'eBay IT · Rivano Outlet', 'two'),
]
/** About six pixels a letter. */
const o = { destinations: PLACES, destinationOf: (key: string) => PLACES.find((d) => d.key === key)!, compact: false, measure: (text: string) => text.length * 5.9 }
const all = PLACES.map((d) => chip(d.key))

describe('the height of a row, before it is drawn', () => {
  it('🔴 as measured in the browser: five lines in 330 px, two in 879 px, one for one market', () => {
    const problems = all.map((c) => (c.destinationKey === 'ad' ? { ...c, state: 'blocked' as const, issueCount: 7 } : c.destinationKey === 'ai' ? { ...c, state: 'warn' as const, issueCount: 4 } : c))
    expect(marketsRoom(problems, 330, o)).toBe(128)
    expect(marketsRoom(problems, 879, o)).toBe(56)
    expect(marketsRoom([chip('ai', { state: 'blocked', issueCount: 49 })], 330, o)).toBe(32)
  })
  it('a market page: the name of the store on one line, its chip under it', () => {
    expect(marketsRoom([chip('ei'), chip('oi', { state: 'warn', issueCount: 1 })], 150, o)).toBe(92)
  })
  it('compact: the markets where nothing is listed are one chip; a hidden column and a row without markets ask nothing', () => {
    const quiet = all.map((c) => ({ ...c, state: 'absent' as const }))
    expect(marketsRoom(quiet, 330, { ...o, compact: true })).toBe(32)
    expect(marketsRoom(all, 0, o)).toBe(0)
    expect(marketsRoom([], 330, o)).toBe(0)
  })
  it('the words of the channel take their lines; without live data the cell asks nothing', () => {
    expect(onChannelRoom([chip('ad')], 148, o)).toBe(0)
  })
})
