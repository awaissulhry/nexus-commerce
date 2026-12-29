import { describe, expect, it } from 'vitest'
import { gridRowOf, type BidGridRow, type BidRow } from './bidsModel'
import { brainSaid, changePlan, goesSaid, nextHow, nowOf, sentLine, sentSaid, startDraft } from './changeModel'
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
  it('🔴 a link brings the bid with it: it stands in the box, and nothing is sent by that', () => {
    const rows = [row('a')], d = startDraft(rows, undefined, 142); expect(d).toEqual({ how: 'set', amount: '1.42', limit: '' }); expect(changePlan(rows, d, idea(null)).send.map((l) => l.next)).toEqual([142])
  })
  it('🔴 "Now" is the bid that is in force where the old one did not come back: "€0.35, new €0.35" would say that nothing changes', () => {
    const low = (lowWhy: 'left' | 'brain') => changePlan([row('a', { bidNow: 2, bidNormal: 35, heldLow: true, lowWhy })], { how: 'set', amount: '0.35', limit: '' }, idea(null)).lines[0]!
    expect([nowOf(low('left')), low('left').next, nowOf(low('brain'))]).toEqual([2, 35, 35])
  })
  it('a bid held low counts from the normal bid, and the window says that yours waits', () => {
    const low = row('low', { bidNow: 2, bidNormal: 40, heldLow: true }), p = changePlan([row('a'), low], { how: 'raisePct', amount: '20', limit: '' }, idea(null))
    expect(p.send.map((l) => l.next)).toEqual([48, 48])
    expect(goesSaid(p.send)).toBe('1 bid to Amazon. 1 bid is held low: yours waits and goes when that ends. After Send you can stop them for 20 seconds, and take them back for 24 hours.')
    expect(changePlan([low], { how: 'idea', amount: '', limit: '' }, idea(55)).send[0]?.note).toContain('sent when the bids come back')
    // An hour that has it higher is no stop: the change goes now, from the normal bid.
    const hour = changePlan([row('h', { bidNow: 60, bidNormal: 40 })], { how: 'raisePct', amount: '10', limit: '' }, idea(null))
    expect([hour.send[0]?.now, hour.send[0]?.next, goesSaid(hour.send).startsWith('1 bid to Amazon. After Send you can stop it for 20 seconds')]).toEqual([40, 44, true])
  })
  it('🔴 a stop is on, and the own bid is as low as the stop\'s: yours waits too; a lower one for a bid that the stop could not get down goes now', () => {
    const own = row('own', { bidNow: 2, bidWaits: true }), high = row('high', { bidWaits: true }), at = (r: BidGridRow, amount: string) => changePlan([r], { how: 'set', amount, limit: '' }, idea(null)).send
    expect(goesSaid(at(own, '0.45'))).toBe('1 bid is held low: yours waits and goes when that ends. You can take it back for 24 hours.'); expect(at(own, '0.45')[0]?.note).toContain('sent when the bids come back')
    expect(goesSaid(at(high, '0.45'))).toMatch(/^1 bid is held low/); expect(goesSaid(at(high, '0.30'))).toMatch(/^1 bid to Amazon/); expect(at(high, '0.30')[0]?.note).toBeNull()
  })
  it('names who may change it again after you', () => {
    const by = (kind: 'RULE' | 'ENGINE', name: string, amount = '10') => changePlan([row('x', { owner: { kind, name, id: 'i' } })], { how: 'lowerPct', amount, limit: '' }, idea(null)).lines[0]?.note
    expect([by('RULE', 'Cut losers'), by('RULE', 'Cut losers', '95'), by('ENGINE', 'Auto-bid')]).toEqual(['“Cut losers” may change it again', 'Stops at the €0.05 floor. “Cut losers” may change it again', 'The goal keeper may change it again'])
  })
  it('a bid that this hour has in force already: nothing is sent for it, so it is not promised', () => {
    const hour = row('a', { bidNow: 60, bidNormal: 50 }), one = changePlan([hour], { how: 'set', amount: '0.60', limit: '' }, idea(null)), two = changePlan([hour, row('b')], { how: 'set', amount: '0.60', limit: '' }, idea(null))
    expect(goesSaid(one.send)).toBe('1 bid is in force already: it becomes your normal bid, and nothing is sent. You can take it back for 24 hours.')
    expect(goesSaid(two.send)).toBe('1 bid to Amazon. 1 bid is in force already: it becomes your normal bid, and nothing is sent. After Send you can stop them for 20 seconds, and take them back for 24 hours.')
  })
  it('says when the Brain stops, and names both shops', () => {
    const p = changePlan([row('a', { owner: { kind: 'BRAIN', name: 'Brain', id: 'brain' }, auto: 'AUTO' }), { ...row('e'), targetId: 'ebay:e' }], { how: 'set', amount: '0.50', limit: '' }, idea(null))
    expect(brainSaid(p.send)).toBe('One of them is set by the Brain: it stops there until you let it in again.')
    expect(goesSaid(p.send)).toBe('1 bid to Amazon; 1 bid to eBay, at once. After Send you can stop the one for Amazon for 20 seconds, and take them back for 24 hours.')
  })
})

describe('what became of a bid', () => {
  const said = (s: Partial<Parameters<typeof sentSaid>[0]>) => sentSaid({ ok: true, words: '', queued: true, ...s }, 'EUR')
  it('it goes, it waits for the end of a stop, it went smaller', () => {
    expect(said({ already: { bidCents: 60, by: 'Lee' }, queued: false })).toBe('It is €0.60 already, set by Lee')
    expect([said({ normal: { bidCents: 60 }, queued: false }), said({ normal: {}, queued: false })]).toEqual(['Your normal bid is €0.60 now', 'It is your normal bid now'])
    expect([said({}), said({ kept: true, queued: false }), said({ queued: false })]).toEqual(['On its way', 'It waits, and comes when the stop ends', 'Saved in Nexus, nothing to send'])
    expect(said({ stepped: { wantedCents: 80, bidCents: 55 } })).toBe('On its way. €0.55, not €0.80: the largest change of one step')
  })
  it('it did not go: nothing was saved, a limit of your own, or a refusal with its reason', () => {
    expect(said({ ok: false, words: 'not sent: Nexus could not save the change, and nothing was changed (timeout)' })).toBe('Not sent: Nexus could not save the change, and nothing was changed. Try again')
    expect(said({ ok: false, words: 'Not sent — it goes past your own limits: bid 900¢ exceeds the 180¢ ceiling (Campaign.maxBidCents on c). Choose "Send anyway" to send it.' })).toBe('Not sent. A bid of 9.00 is over the highest bid you set for its campaign, 1.80')
    expect(said({ ok: false, words: 'Writes are off' })).toBe('Refused: Writes are off')
  })
  it('over the lines: what goes, what waits, what can still be stopped, and what became of a stop', () => {
    const now = Date.parse('2026-05-10T12:00:00Z'), q = (sec: number) => ({ queueId: 'q', stopAt: now + sec * 1000 }), sent = { ok: true, verb: 'sent' }, no = { ok: false, verb: 'sent' }
    const line = (r: Array<{ ok: boolean; verb: string }>, over: Partial<Parameters<typeof sentLine>[1]> = {}) => sentLine(r, { kept: 0, undone: null, left: r.filter((x) => x.ok).length, queued: [], now, ...over })
    expect(line([sent, sent], { queued: [q(14), q(14)] })).toEqual({ tone: 'success', line: '2 on their way. You can stop them for 14 seconds.' })
    expect(line([sent, sent, no], { kept: 1, queued: [q(14)] })).toEqual({ tone: 'warning', line: '1 on its way, 1 waits for the end of the stop, 1 not sent. You can stop them for 14 seconds.' })
    // One was in force already, by an hour: it is the normal bid now, and nothing of it is on its way.
    expect(line([sent], { normal: 1 }).line).toBe('1 saved as your normal bid. You can take it back for 24 hours.')
    expect(line([sent, sent, sent, sent], { normal: 2, kept: 1, queued: [q(14)] }).line).toBe('1 on its way, 1 waits for the end of the stop, 2 saved as your normal bids. You can stop them for 14 seconds.')
    // eBay has its bid at once: "Stop" takes back the rest of the press, also what Nexus only saved.
    expect(line([sent, sent, sent], { normal: 1, queued: [q(14)] }).line).toBe('2 on their way, 1 saved as your normal bid. You can stop 2 of them for 14 seconds.')
    expect(line([sent], { already: 1, left: 0 }).line).toBe('1 was like this already.')
    expect(line([sent], { queued: [q(-1)] }).line).toBe('1 on its way. The time to stop it is over. You can take it back for 24 hours.')
    expect(line([{ ok: true, verb: 'stopped' }], { undone: 'stopped', left: 0 }).line).toBe('1 stopped: nothing was sent.')
    expect(line([{ ok: true, verb: 'stopped' }, sent], { undone: 'stopped', left: 1 }).line).toBe('1 stopped: nothing was sent, 1 too late to stop. You can take it back for 24 hours.')
    // What was like this already was never sent, so it is not "too late" for it.
    expect(line([{ ok: true, verb: 'stopped' }, sent, sent], { undone: 'stopped', already: 2, left: 0 }).line).toBe('1 stopped: nothing was sent, 2 were like this already.')
    expect(line([{ ok: true, verb: 'stopped' }, sent, sent], { undone: 'stopped', already: 1, left: 1 }).line).toBe('1 stopped: nothing was sent, 1 too late to stop, 1 was like this already. You can take it back for 24 hours.')
    expect(line([{ ok: true, verb: 'taken back' }], { undone: 'back', left: 0 }).line).toBe('Taken back. The old bid is on its way, or comes back when the stop ends.')
    // Only the normal bid went back: the line of each says what comes when, so the line over them does not say "on its way".
    const back = { ok: true, verb: 'taken back' }, notBack = { ok: false, verb: 'taken back' }, over = { undone: 'back' as const, left: 0 }
    expect(line([back], { ...over, noted: 1 }).line).toBe('Taken back. The line says when the bid changes.')
    expect(line([back, back], { ...over, noted: 1 }).line).toBe('Taken back. The lines say when the bids change.')
    expect(line([notBack], over)).toEqual({ tone: 'warning', line: 'Not taken back: the line says why.' })
    expect(line([back, notBack], over).line).toBe('Not all of them are taken back: the lines say why.')
  })
})
