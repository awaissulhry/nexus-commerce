/** A press of a money page: what each line of its answer needs, and the way back of what a person just sent. */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { WAIT_SECONDS } from '../stopTime'
import { linesIn, queued, sendLines, WAITS_SHORT, wayBack, waysOf, wentWords } from './back'
import type { Line } from './parts'

vi.mock('../../rules-automation/_shared/adsBus', () => ({ emitAdsChange: vi.fn() }))
const NOW = Date.parse('2026-05-10T12:00:00Z'), UNTIL = '2026-05-10T12:00:18Z', stopAt = NOW + 18_000
/** The writes are caught here: nothing leaves the test. */
const asked: Array<{ path: string; body: Record<string, unknown> | null }> = []
const server = (answer: (path: string, method: string, body: Record<string, unknown> | null) => [number, unknown]) => vi.stubGlobal('fetch', vi.fn(async (u: string, init?: RequestInit) => {
  const path = String(u).replace(/^.*\/api\/advertising\//, ''), body = init?.body ? JSON.parse(String(init.body)) as Record<string, unknown> : null, [status, back] = answer(path, init?.method ?? 'GET', body)
  asked.push({ path, body }); return new Response(JSON.stringify(back), { status })
}))
afterEach(() => { asked.length = 0; vi.unstubAllGlobals() })

describe('the answer of a press', () => {
  it('gives its one time to every line that went, also to a write without a place of its own in the queue', () => {
    const lines: Line[] = [{ id: 'a', ok: true, queueId: 'q1' }, { id: 'b', ok: true }, { id: 'c', ok: false, error: 'no' }, { id: 'd', ok: true, same: true }]
    expect(linesIn({ lines, pressId: 'p1', stopUntil: UNTIL }, NOW)).toEqual([{ ...lines[0], queue: { queueId: 'q1', pressId: 'p1', stopAt } }, { ...lines[1], queue: { queueId: 'press:p1', pressId: 'p1', stopAt } }, lines[2], lines[3]])
    expect([linesIn({ lines }, NOW), linesIn(null), linesIn({ error: 'refused' })]).toEqual([lines, null, null])
  })
  it('that was stopped while it was being sent sent nothing, and says who stopped it', () => {
    const lines: Line[] = [{ id: 'a', ok: true, queueId: 'q1' }]
    expect(linesIn({ lines, pressId: 'p1', stopped: true, stoppedBy: 'person', stopUntil: null }, NOW)![0]).toMatchObject({ ok: false, error: 'Stopped. Nothing was sent' })
    expect(linesIn({ lines, pressId: 'p1', stopped: true, stoppedBy: 'nexus', stopUntil: null }, NOW)![0]!.error).toBe('Nexus stopped it. Nothing was sent')
  })
  it('money that moved already keeps the words of the server, and has no “Stop”', () => {
    const [l] = linesIn({ lines: [{ id: 'a', ok: true, queueId: 'q1', actionLogId: 'l1' }], pressId: 'p1', stopped: false, stopUntil: null, note: 'It is sent. Look at both budgets.' }, NOW)!
    expect([wentWords(l!, 'Sent to Amazon', NOW), l!.queue]).toEqual(['It is sent. Look at both budgets.', undefined])
  })
  it('says how long it waits, from the clock of the server', () => {
    expect([WAITS_SHORT, wentWords({ queue: { queueId: 'q', stopAt } }, 'Sent', NOW), wentWords({}, 'Sent', NOW)]).toEqual([`It waits ${WAIT_SECONDS} seconds before it goes to Amazon`, 'Goes in 18 seconds', 'Sent'])
  })
  it('that the server knows already is never sent a second time', async () => {
    server(() => [409, { error: 'press_id_used', press: { pressId: 'p1', open: false, stopped: false, lines: 3, stopUntil: null } }])
    expect(await sendLines('money-pages/set-budgets', { changes: [] })).toMatchObject({ lines: null, all: { ok: true, words: 'Nexus got it the first time. Nothing was sent twice' } })
    expect([asked.length, asked[0]!.body]).toEqual([1, expect.objectContaining({ stopWindow: 'person', pressId: expect.any(String) })])
  })
  it('whose “Stop” was there first says so; one that was refused as a whole says why', async () => {
    server(() => [409, { error: 'press_stopped', message: 'You stopped this before it was sent, so nothing was changed.', stopped: true, stoppedBy: 'person' }]); expect((await sendLines('x', {})).all).toMatchObject({ ok: false, words: 'Stopped. Nothing was sent' })
    server(() => [400, { error: 'A budget is at least 1.' }]); expect(await sendLines('x', {})).toEqual({ lines: null, all: { ok: false, words: 'A budget is at least 1.' } })
  })
})
describe('back', () => {
  const q = (queueId: string, pressId?: string) => ({ queueId, stopAt, ...(pressId ? { pressId } : {}) })
  it('stops what waits; what has gone is sent back; what cannot go back says why', async () => {
    server((p, m) => (m === 'DELETE' ? (p === 'mutations/q1' ? [200, { ok: true }] : [409, { error: 'grace_expired', reason: 'Too late' }]) : p === 'changes/l2/undo' ? [200, { reversed: 1 }] : [409, { error: 'Changed since: now €9.00' }]))
    expect(await wayBack({ a: { queue: q('q1'), actionLogId: 'l1' }, b: { queue: q('q2'), actionLogId: 'l2' }, c: { queue: q('q3'), actionLogId: 'l3' }, d: { queue: q('q4') } }, 'ads.schedule.changed', false)).toEqual({
      a: { ok: true, words: 'Stopped: nothing changed', verb: 'stopped' }, b: { ok: true, words: 'Taken back, on its way', verb: 'taken back' }, c: { ok: false, words: 'Changed since: now €9.00' }, d: { ok: false, words: 'It has gone already. Take it back in the change log' },
    })
  })
  it('three places of one campaign are one write: it goes back once', async () => {
    server(() => [200, { reversed: 1 }])
    const l = { actionLogId: 'l1' }, r = await wayBack({ 'c:top': l, 'c:rest': l }, 'ads.placement.changed', false)
    expect([Object.values(r).map((x) => x.ok), asked.length]).toEqual([[true, true], 1])
  })
  it('a press is stopped as a whole, with one question', async () => {
    server((p) => (p === 'mutations/stop' ? [200, { ok: true }] : [500, {}]))
    const r = await wayBack({ a: { queue: q('q1', 'p1') }, b: { queue: q('q2', 'p1') } }, 'ads.schedule.changed', true)
    expect([Object.values(r).every((x) => x.ok), asked]).toEqual([true, [{ path: 'mutations/stop', body: { pressId: 'p1' } }]])
  })
  it('a press that has gone says why, line by line; pressed once more, the old values are sent', async () => {
    server((p) => (p === 'mutations/stop' ? [409, { error: 'one_has_left', message: 'One has gone already.', tooLate: [{ outboundQueueId: 'q1', reason: 'Amazon has it', alreadySent: true }] }] : [200, { reversed: 1 }]))
    const w = { a: { queue: q('q1', 'p2'), actionLogId: 'l1' }, b: { queue: q('q2', 'p2'), actionLogId: 'l2' } }
    expect(await wayBack(w, 'ads.schedule.changed', true)).toEqual({ a: { ok: false, words: 'Amazon has it' }, b: { ok: false, words: 'Not stopped: another one left first' } }); expect(asked).toHaveLength(1)
    expect(Object.values(await wayBack(w, 'ads.schedule.changed', false)).map((x) => x.verb)).toEqual(['taken back', 'taken back'])
  })
  it('a stop that was not saved decides nothing: it can be pressed again, and nothing is sent back', async () => {
    server((p) => (p === 'mutations/stop' ? [503, { error: 'not_saved', message: 'Not saved. Press Stop again.' }] : [200, { reversed: 1 }]))
    expect(await wayBack({ a: { queue: q('q1', 'p3'), actionLogId: 'l1' } }, 'ads.schedule.changed', false)).toEqual({ a: { ok: false, words: 'Not saved. Press Stop again.', verb: 'again' } }); expect(asked).toHaveLength(1)
  })
  it('a part that stays where it is, is never called taken back', async () => {
    server(() => [200, { reversed: 4, skipped: 1 }])
    expect((await wayBack({ a: { actionLogId: 'l1' } }, 'ads.placement.changed', false)).a).toEqual({ ok: false, words: 'Only a part went back' })
  })
  it('only what went has a way back', () => {
    const w = waysOf([{ id: 'a', ok: true, actionLogId: 'l1' }, { id: 'b', ok: true, same: true, actionLogId: 'l2' }, { id: 'c', ok: false, actionLogId: 'l3' }, { id: 'd', ok: true, queue: q('q1') }])
    expect([Object.keys(w), queued(w)]).toEqual([['a', 'd'], [q('q1')]])
  })
})
