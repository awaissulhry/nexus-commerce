import { describe, expect, it } from 'vitest'
import { chosen, chunks, countsOf, goWords, groupsOf, isTicked, merge, nextSteps, NO_TICKS, numberWords, overWords, placeId, sentCounts, sentShown, sentWords, shown, sumWords, turn, type ManyFamily, type ManyPlace, type ManySend, type SentPlace } from './model'

const place = (over: Partial<ManyPlace> = {}): ManyPlace => ({ key: 'k1', group: 'EBAY|IT|a1', channel: 'EBAY', name: 'eBay · IT', account: 'Shop one', mark: null, now: { photos: 8, first: null }, after: { photos: 9, first: null }, changed: 3, readAt: null, reading: false, seen: 'token', state: 'GO', why: null, ask: null, note: null, ...over })
const family = (id: string, places: ManyPlace[], why: string | null = null): ManyFamily => ({ id, sku: id.toUpperCase(), name: id, photo: null, places, why })

describe('the plan', () => {
  it('ticks what can go; what asks first starts without its tick, and a person can turn both round', () => {
    const go = place(), ask = place({ key: 'k2', ask: 'Buyers see 8 photos now and would see 2 photos.' }), f = family('f1', [go, ask])
    expect([isTicked(f, go, NO_TICKS), isTicked(f, ask, NO_TICKS)]).toEqual([true, false])
    const turned = { off: new Set<string>(), turned: turn(turn(new Set(), placeId('f1', 'k1')), placeId('f1', 'k2')) }
    expect([isTicked(f, go, turned), isTicked(f, ask, turned)]).toEqual([false, true])
  })
  it('never sends a place that cannot go, that waits for a look, or that nobody looked at, also when it was turned', () => {
    const places = [place({ key: 'no', state: 'NO', seen: null }), place({ key: 'look', state: 'LOOK', seen: null }), place({ key: 'same', state: 'SAME', seen: null }), place({ key: 'blind', seen: null })]
    expect(chosen([family('f1', places)], { off: new Set(), turned: new Set(places.map((p) => placeId('f1', p.key))) })).toEqual({ families: [], places: 0, photos: 0 })
    expect(chosen([family('f1', places)], NO_TICKS).places).toBe(0)
  })
  it('a box on top leaves its places out for every product', () => {
    const list = [family('f1', [place(), place({ key: 'a', group: 'AMAZON|GLOBAL|z', channel: 'AMAZON', changed: 1 })]), family('f2', [place()])]
    expect(chosen(list, NO_TICKS)).toMatchObject({ places: 3, photos: 7 })
    const off = { off: new Set(['EBAY|IT|a1']), turned: new Set<string>() }, rest = chosen(list, off)
    expect(rest).toEqual({ families: [{ id: 'f1', places: [{ key: 'a', seen: 'token' }] }], places: 1, photos: 1 })
    expect([goWords(rest), sumWords(rest)]).toEqual(['Yes, send to 1 place', '1 photo of 1 product goes to 1 place.'])
    expect(shown(list, 'ALL', off.off).map((f) => f.id)).toEqual(['f1'])
    expect(countsOf(list, off.off)).toEqual({ ALL: 1, GO: 1, LOOK: 0, NO: 0, SAME: 0 })
  })
  it('names the account only where two boxes would read the same', () => {
    const list = [family('f1', [place(), place({ key: 'b', group: 'EBAY|IT|a2', account: 'Shop two' }), place({ key: 'c', group: 'SHOPIFY|GLOBAL|s', channel: 'SHOPIFY', state: 'LOOK' })])]
    expect(groupsOf(list).map((g) => [g.name, g.go, g.look])).toEqual([['eBay · IT · Shop one', 1, 0], ['eBay · IT · Shop two', 1, 0], ['Shopify', 0, 1]])
  })
  it('a product that cannot go at all stands in "All" and "Cannot go"', () => {
    const list = [family('f1', [], 'This product is in no shop yet.'), family('f2', [place()])]
    expect([shown(list, 'ALL', new Set()).length, shown(list, 'NO', new Set()).length, shown(list, 'GO', new Set()).length]).toEqual([2, 1, 1])
    expect(countsOf(list, new Set())).toMatchObject({ ALL: 2, NO: 1 })
  })
  it('guesses no number before a look, and says nothing-ticked in words', () => {
    expect([numberWords(place()), numberWords(place({ now: null, after: { photos: 1, first: null } }))]).toEqual(['8 → 9 photos', '? → 1 photo'])
    expect(sumWords(chosen([], NO_TICKS))).toBe('Nothing is ticked. Buyers see what they see now.')
  })
  it('asks in parts, and a new answer stands where the old one stood', () => {
    expect(chunks(Array.from({ length: 45 }, (_, i) => i)).map((c) => c.length)).toEqual([20, 20, 5])
    expect(merge([family('a', []), family('b', [])], [family('b', [place()]), family('c', [])]).map((f) => [f.id, f.places.length])).toEqual([['a', 0], ['b', 1], ['c', 0]])
  })
})

const sent = (counts: SentPlace['counts'], over: Partial<SentPlace> = {}): SentPlace => ({ key: 'k', name: 'Amazon · all markets', account: null, channel: 'AMAZON', counts, total: Object.values(counts).reduce((n, x) => n + x!, 0), bad: [], more: 0, ...over })
const line = (look: boolean) => ({ id: 'l', sku: 'S', status: 'FAILED' as const, message: 'x', look })
const send = (places: SentPlace[], over: Partial<ManySend> = {}): ManySend => ({ press: 'p', startedAt: '2026-12-28T10:00:00Z', open: false, stopped: false, counts: {} as never, total: 0, places: { total: places.length, done: places.length }, families: places.map((p, i) => ({ id: `f${i}`, sku: `S${i}`, name: `n${i}`, photo: null, places: [p] })), ...over })

describe('the send', () => {
  it('says "Live" only when Nexus saw it, and names a part as a part', () => {
    expect([{ WAITING: 3 }, { WAITING: 1, SENT: 2 }, { SENT: 1 }, { LIVE: 4 }, { SENT: 2, FAILED: 1 }, { SAME: 2 }, { STOPPED: 1 }].map((c) => sentWords(sent(c)))).toEqual([
      { tone: 'neutral', words: 'Waits' }, { tone: 'info', words: 'Sending 2 of 3' }, { tone: 'info', words: 'Sent, not seen on sale yet' }, { tone: 'success', words: 'Live' },
      { tone: 'danger', words: '1 of 3 not sent, 2 of 3 sent, not seen on sale yet' }, { tone: 'neutral', words: 'Nothing to change (2 SKUs)' }, { tone: 'warning', words: 'Stopped' }])
  })
  it('"Try again" takes what failed; what needs a new look goes back to the plan; what was stopped goes on by itself', () => {
    const s = send([sent({ FAILED: 1 }, { bad: [line(false)] }), sent({ FAILED: 1 }, { bad: [line(true)] }), sent({ STOPPED: 2 }), sent({ LIVE: 1 }), sent({ FAILED: 5 }, { bad: [line(true)], more: 4 })])
    expect(nextSteps(s)).toEqual({ again: ['f0', 'f4'], look: ['f1', 'f4'], stopped: ['f2'] })
    expect(sentCounts(s)).toEqual({ ALL: 5, BAD: 3, WAIT: 1, DONE: 1 }); expect(sentShown(s, 'BAD').map((f) => f.id)).toEqual(['f0', 'f1', 'f4'])
  })
  it('half done is not "done"', () => {
    expect([overWords(send([sent({ LIVE: 1 }), sent({ FAILED: 1 })])).title, overWords(send([sent({ SENT: 1 }), sent({ STOPPED: 1 })], { stopped: true })).title, overWords(send([sent({ SENT: 1 }), sent({ LIVE: 1 })])).title]).toEqual(['1 of 2 places did not go.', 'You stopped the rest.', 'All 2 places are done.'])
  })
})
