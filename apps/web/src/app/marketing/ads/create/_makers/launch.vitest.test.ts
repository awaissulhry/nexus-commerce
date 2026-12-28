/** One press, one start: what is asked again, what is said, and what is never called right without having been read. */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { CommandKey, REUSED_ERROR, RUNNING_ERROR_PREFIX } from '@/lib/command-key'
import { allRight, dayFor, differences, lookedAgain, madeOf, outcomeOf, readChecks, sendLaunch, startNumber, type LaunchAnswer, type ReadBack } from './launch'

const about = { name: 'Alfa', startAt: 'low' as const, dayCents: 500, currency: 'EUR' }
const seen = (more: Partial<ReadBack> = {}): ReadBack => ({ ok: true, entities: [{ entityType: 'CAMPAIGN', localId: 'c1', label: 'Alfa', verdict: 'VERIFIED', deltas: [] }], errors: [], ...more })
const camp = (o: object = {}) => ({ name: 'Alfa', campaignId: 'c1', externalCampaignId: 'A1', status: 'live' as const, reason: null, failed: [], ...o })

describe('the press', () => {
  afterEach(() => vi.unstubAllGlobals())
  const answers = (...list: Array<[number, unknown] | Error>) => { const keys: string[] = [], bodies: string[] = []; vi.stubGlobal('fetch', vi.fn(async (_u: string, i: RequestInit) => { keys.push(new Headers(i.headers).get('idempotency-key')!); bodies.push(String(i.body)); const a = list.shift()!; if (a instanceof Error) throw a; return { ok: a[0] < 300, status: a[0], json: async () => { if (a[1] === undefined) throw new Error('no body'); return a[1] } } })); return { keys, bodies } }

  it('a lost answer is asked again with the same key; after the answer the next press is a new one', async () => {
    const key = new CommandKey(), was = answers(new Error('gone'), [504, undefined], [409, { error: `${RUNNING_ERROR_PREFIX} Wait` }], [200, { ok: true }], [200, { ok: true }])
    for (const state of ['lost', 'lost', 'lost', 'done', 'done']) expect((await sendLaunch(key, 'x', { a: 1 })).state).toBe(state)
    expect(new Set(was.keys.slice(0, 4)).size).toBe(1); expect(was.keys[4]).not.toBe(was.keys[0])
  })
  it('a refusal says why and lets the key go', async () => {
    const key = new CommandKey(); answers([400, { ok: false, error: 'No products' }])
    expect(await sendLaunch(key, 'x', {})).toEqual({ state: 'refused', words: 'No products' }); expect(key.pending).toBeNull()
  })
  it('a launch that ran is a result, also when it is not ok; a server error without words is not', () => {
    expect(outcomeOf(200, { ok: false, launch: { ok: false, campaigns: [] } }, null).state).toBe('done')
    expect(outcomeOf(500, { ok: false, error: 'broke', launch: { ok: false, campaigns: [] } }, null).state).toBe('done')
    expect(outcomeOf(500, { error: 'broke' }, null)).toEqual({ state: 'refused', words: 'broke' })
    expect(outcomeOf(422, { error: REUSED_ERROR }, 'reused').state).toBe('refused')
    expect(outcomeOf(500, null, null).state).toBe('lost')
  })
  it('a start that broke off is never "nothing was built": the server says that it is not sure', () => {
    for (const status of [400, 409, 502]) expect(outcomeOf(status, { ok: false, sure: false, startId: 's1', error: 'Amazon cannot be read now' }, null)).toEqual({ state: 'refused', words: 'Amazon cannot be read now', sure: false })
    expect(outcomeOf(502, { sure: true, error: 'eBay cannot be read, so nothing was sent' }, null)).toEqual({ state: 'refused', words: 'eBay cannot be read, so nothing was sent' })
  })
})

describe('what was made', () => {
  it('all arrived and read back: right. Arrived but not read: not known, so not right', () => {
    const a: LaunchAnswer = { startId: 's1', launch: { ok: true, campaigns: [camp()] }, verification: seen() }
    expect(madeOf(a, about)).toMatchObject({ startId: 's1', ids: ['c1'], lines: [{ state: 'arrived', says: '' }] }); expect(allRight(madeOf(a, about))).toBe(true)
    for (const verification of [null, undefined, seen({ ok: false, errors: ['busy'] })]) { const m = madeOf({ ...a, verification }, about); expect(m.readBack).toBeNull(); expect(allRight(m)).toBe(false) }
  })
  it('a part that failed and a campaign that was refused say why', () => {
    const m = madeOf({ launch: { ok: false, campaigns: [camp({ status: 'partial', failed: [{ step: 'keyword', item: 'alfa', reason: 'Not allowed' }, { step: 'placement', item: 'top', reason: 'x' }] }), camp({ name: 'Beta', campaignId: 'c2', externalCampaignId: null, status: 'failed', reason: 'Name is used' })] }, verification: seen() }, about)
    expect(m.lines.map((l) => [l.state, l.says])).toEqual([['part', 'Keyword alfa: Not allowed, and 1 more'], ['refused', 'Name is used']]); expect(m.ids).toEqual(['c1']); expect(allRight(m)).toBe(false)
  })
  it('what Amazon has otherwise is said with both values', () => {
    const v = seen({ ok: false, entities: [{ entityType: 'CAMPAIGN', localId: 'c1', label: 'Alfa', verdict: 'MISMATCH', deltas: [{ field: 'budget', intended: '5', observed: '6' }] }, { entityType: 'KEYWORD', localId: 'k', label: 'alfa', verdict: 'MISSING_ON_AMAZON', deltas: [] }] })
    const m = madeOf({ launch: { ok: true, campaigns: [camp()] }, verification: v }, about)
    expect(m.lines[0]).toMatchObject({ state: 'part', says: 'budget: asked 5, Amazon has 6' }); expect(differences(v).map((d) => d.says)).toEqual(['budget: asked 5, Amazon has 6', 'Amazon does not have it'])
  })
  it('a campaign that Amazon took and does not show yet is not called "at Amazon", and not something to add by hand', () => {
    const v = seen({ ok: false, entities: [{ entityType: 'CAMPAIGN', localId: 'c1', label: 'Alfa', verdict: 'MISSING_ON_AMAZON', deltas: [] }] }), m = madeOf({ launch: { ok: true, campaigns: [camp()] }, verification: v }, about)
    expect(m.lines[0]).toMatchObject({ state: 'part', unseen: true }); expect(m.lines[0]!.says).toMatch(/took it.*not show it yet/)
  })
  it('"Check again" that finds everything makes the lines right; what failed at the start stays said', () => {
    const v = seen({ ok: false, entities: [{ entityType: 'CAMPAIGN', localId: 'c1', label: 'Alfa', verdict: 'MISSING_ON_AMAZON', deltas: [] }] })
    const m = madeOf({ launch: { ok: true, campaigns: [camp(), camp({ name: 'Beta', campaignId: 'c2', status: 'partial', failed: [{ step: 'keyword', item: 'beta', reason: 'Not allowed' }] })] }, verification: v }, about), now = lookedAgain(m, seen())
    expect(now.lines.map((l) => [l.state, l.says, !!l.unseen])).toEqual([['arrived', '', false], ['part', 'Keyword beta: Not allowed', false]])
    expect(allRight(lookedAgain(madeOf({ launch: { ok: true, campaigns: [camp()] }, verification: v }, about), seen()))).toBe(true)
    // Nothing could be read: the lines stay as they were.
    expect(lookedAgain(m, null).lines).toEqual(m.lines)
  })
  it('an older answer without `launch` is read by its ids', () => {
    expect(madeOf({ campaignId: 'c9', externalCampaignId: null }, about).lines).toMatchObject([{ name: 'Alfa', state: 'refused' }])
  })
})

describe('checks and start numbers', () => {
  it('no checks in the answer is not "all fine"', () => { expect(readChecks({ ok: true })).toBeNull(); expect(readChecks({ checks: { refusals: ['a', 1, ' '], warnings: null } })).toEqual({ refusals: ['a'], warnings: [] }) })
  it('own clicks, or the plain start', () => {
    expect(startNumber({ baseCents: 44, accountMedianCpcCents: 44 })).toEqual({ bid: '0.44', own: 0.44 })
    // Taken out for who may not see money: the page may not say that there are no clicks.
    expect(startNumber({ ok: true })).toEqual({ bid: '0.75', own: null, hidden: true });
    expect(startNumber({ baseCents: 75, accountMedianCpcCents: null })).toEqual({ bid: '0.75', own: null }); expect(startNumber(null)).toEqual({ bid: '0.75', own: null })
    expect([dayFor(0.4), dayFor(0.01)]).toEqual(['20.00', '1.00'])
  })
})
