import { describe, expect, it } from 'vitest'
import { gridRowOf, type BidGridRow, type BidRow } from './bidsModel'
import { brainSaid, changePlan, goesSaid, nextHow, sentSaid, startDraft } from './changeModel'
import { wayBackSaid } from './stopTime'
import type { SuggestedCell } from './suggestedModel'

const row = (id: string, over: Partial<BidRow> = {}): BidGridRow => gridRowOf({
  targetId: id, text: id, match: 'EXACT', portfolio: null, campaign: { id: 'c', name: 'C' }, adGroup: { id: 'g', name: 'G' }, owner: { kind: 'NONE', name: '', id: null }, market: 'IT', currency: 'EUR',
  bidNow: 40, bidNormal: null, heldLow: false, nightFloor: false, heldBy: null, lastChange: null, changes7d: 0, d7: { clicks: 0, orders: 0 }, auto: 'NONE', delivery: null, ...over,
}, 'IT')
const idea = (mid: number | null): ((r: BidGridRow) => SuggestedCell) => () => (mid == null ? { kind: 'none', reason: 'Amazon has no idea for it' } : { kind: 'bid', bid: { targetId: 'x', low: 30, mid, high: 60 }, at: null })

describe('change many bids in one window', () => {
  it('five ways, a stop, and the idea of Amazon as the sixth', () => {
    const rows = [row('a'), row('b', { bidNow: 70 })]
    expect(changePlan(rows, { how: 'lowerPct', amount: '10', limit: '0.38' }, idea(null)).lines.map((l) => l.next)).toEqual([38, 63])
    expect(changePlan(rows, { how: 'idea', amount: '', limit: '' }, idea(55)).send.map((l) => [l.now, l.next])).toEqual([[40, 55], [70, 55]])
    expect(changePlan(rows, { how: 'idea', amount: '', limit: '' }, idea(null))).toMatchObject({ send: [], nothing: 'Nothing to send: Amazon has no idea for it' })
    expect(changePlan(rows, startDraft(rows), idea(null)).held).toBe('Type a bid')
    expect(nextHow({ how: 'idea', amount: '', limit: '' }, 'raisePct')).toEqual({ how: 'raisePct', amount: '', limit: '' })
  })
  it('a bid held low counts from the normal bid, and the window says that yours waits', () => {
    const low = row('low', { bidNow: 2, bidNormal: 40, heldLow: true }), p = changePlan([row('a'), low], { how: 'raisePct', amount: '20', limit: '' }, idea(null))
    expect(p.send.map((l) => l.next)).toEqual([48, 48])
    expect(goesSaid(p.send)).toBe('1 bid to Amazon now. 1 bid is held low: yours waits and goes when that ends. You can take them back for 24 hours.')
    expect(changePlan([low], { how: 'idea', amount: '', limit: '' }, idea(55)).send[0]?.note).toContain('sent when the bids come back')
    // An hour that has it higher is no stop: the change goes now, from the normal bid.
    const hour = changePlan([row('h', { bidNow: 60, bidNormal: 40 })], { how: 'raisePct', amount: '10', limit: '' }, idea(null))
    expect([hour.send[0]?.now, hour.send[0]?.next, goesSaid(hour.send).startsWith('1 bid to Amazon now.')]).toEqual([40, 44, true])
  })
  it('names who may change it again after you', () => {
    const by = (kind: 'RULE' | 'ENGINE', name: string, amount = '10') => changePlan([row('x', { owner: { kind, name, id: 'i' } })], { how: 'lowerPct', amount, limit: '' }, idea(null)).lines[0]?.note
    expect([by('RULE', 'Cut losers'), by('RULE', 'Cut losers', '95'), by('ENGINE', 'Auto-bid')]).toEqual(['“Cut losers” may change it again', 'Stops at the €0.05 floor. “Cut losers” may change it again', 'The goal keeper may change it again'])
  })
  it('says when the Brain stops, and names both shops', () => {
    const p = changePlan([row('a', { owner: { kind: 'BRAIN', name: 'Brain', id: 'brain' }, auto: 'AUTO' }), { ...row('e'), targetId: 'ebay:e' }], { how: 'set', amount: '0.50', limit: '' }, idea(null))
    expect(brainSaid(p.send)).toBe('One of them is set by the Brain: it stops there until you let it in again.')
    expect(goesSaid(p.send)).toBe('1 bid to Amazon now, 1 bid to eBay now. You can take them back for 24 hours.')
  })
})

describe('what became of a bid', () => {
  const said = (s: Partial<Parameters<typeof sentSaid>[0]>) => sentSaid({ ok: true, words: '', queued: true, ...s }, 'EUR')
  it('it goes, it waits for the end of a stop, it went smaller', () => {
    expect([said({}), said({ kept: true, queued: false }), said({ queued: false })]).toEqual(['On its way', 'It waits, and comes when the stop ends', 'Saved in Nexus, nothing to send'])
    expect(said({ stepped: { wantedCents: 80, bidCents: 55 } })).toBe('On its way. €0.55, not €0.80: the largest change of one step')
  })
  it('it did not go: nothing was saved, a limit of your own, or a refusal with its reason', () => {
    expect(said({ ok: false, words: 'not sent: Nexus could not save the change, and nothing was changed (timeout)' })).toBe('Not sent: Nexus could not save the change, and nothing was changed. Try again')
    expect(said({ ok: false, words: 'Not sent — it goes past your own limits: bid 900¢ exceeds the 180¢ ceiling (Campaign.maxBidCents on c). Choose "Send anyway" to send it.' })).toBe('Not sent. A bid of 9.00 is over the highest bid you set for its campaign, 1.80')
    expect(said({ ok: false, words: 'Writes are off' })).toBe('Refused: Writes are off')
  })
  it('the time to stop it comes from the answer of the server, when it gives one', () => {
    const now = Date.parse('2026-05-10T12:00:00Z')
    expect([wayBackSaid({ many: true, now }), wayBackSaid({ many: false, until: '2026-05-10T12:00:20Z', now }), wayBackSaid({ many: true, until: '2026-05-10T11:59:00Z', now })]).toEqual(['You can take them back for 24 hours.', 'You can stop it for 20 seconds, and take it back for 24 hours.', 'You can take them back for 24 hours.'])
  })
})
