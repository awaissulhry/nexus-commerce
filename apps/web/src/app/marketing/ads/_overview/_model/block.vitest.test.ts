/** What "Block" sends: a search is blocked where it was bought, words never as a product, a keyword of your own is paused. */
import { describe, expect, it } from 'vitest'
import { blockOf } from '../Waste'
import type { WasteRow } from '../../rules-automation/negative-targeting/waste/wasteTypes'

const row = (id: string, kind: 'TERM' | 'KEYWORD', text: string, match: string, verb: Record<string, unknown> = {}) => ({ id, kind, text, match, market: 'IT', verb: { action: 'NEGATE_EXACT', where: 'adGroup', held: null, ...verb }, campaign: { id: 'c', name: 'Lamps', href: '' }, adGroup: { id: 'g', name: 'All', href: '' }, clash: null, waiting: null, state: 'RUNNING', d: null }) as unknown as WasteRow

describe('block', () => {
  it('a search as words, a product as a product', () => {
    const p = blockOf([row('term:IT|1|free lamp', 'TERM', 'free lamp', 'ASIN'), row('term:IT|1|b0testtest', 'TERM', 'b0testtest', 'ASIN'), row('term:IT|1|lamp repair', 'TERM', 'lamp repair', 'BROAD')])
    expect(p.items.map((i) => [i.rowId.split('|')[2], i.action])).toEqual([['free lamp', 'NEGATE_EXACT'], ['b0testtest', 'NEGATE_ASIN'], ['lamp repair', 'NEGATE_EXACT']])
  })
  it('a keyword of your own is paused; one that Nexus may not touch is left out with its reason', () => {
    const p = blockOf([row('kw:1', 'KEYWORD', 'lamp', 'EXACT', { action: 'PAUSE' }), row('term:IT|1|lamp', 'TERM', 'lamp', 'BROAD', { held: { label: 'Held', reason: 'Protected word' } })])
    expect(p.items).toEqual([{ rowId: 'kw:1', action: 'PAUSE' }]); expect(p.left.map((l) => l.why)).toEqual(['Protected word'])
  })
})
