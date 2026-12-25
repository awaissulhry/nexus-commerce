/** The way back of a change a person just sent: stopped while it waits, sent back after that, once for each write. */
import { describe, expect, it, vi } from 'vitest'
import { WAIT_MINUTES } from '../../campaigns/_manager/changes'
import { PERSON_SECONDS, waitSaid, WAITS, WAITS_SHORT, wayBack } from './back'

vi.mock('../../rules-automation/_shared/adsBus', () => ({ emitAdsChange: vi.fn() }))
const yes = <T,>(body: T) => ({ ok: true, status: 200, body, error: '' }), no = (error: string) => ({ ok: false, status: 409, body: { error }, error })
const server = (f: (method: string, path: string) => unknown) => vi.fn(async (method: string, path: string) => f(method, path)) as never

describe('how long there is to stop it', () => {
  it('stands in one place, and the answer of the server is believed first', () => {
    expect([waitSaid(), WAITS, WAITS_SHORT]).toEqual([`${WAIT_MINUTES} minutes`, `It waits ${WAIT_MINUTES} minutes before it goes to Amazon`, `It waits ${PERSON_SECONDS} seconds before it goes to Amazon`])
    expect(waitSaid([{}, { stopUntil: '2026-01-01T00:00:20Z' }, { stopUntil: '2026-01-01T00:00:40Z' }], Date.parse('2026-01-01T00:00:00Z'))).toBe('20 seconds')
  })
})
describe('back', () => {
  it('stops what waits; what has gone is sent back; what cannot go back says why', async () => {
    const send = server((m, p) => (m === 'DELETE' ? (p === 'mutations/q1' ? yes({ ok: true }) : no('grace_expired')) : p === 'changes/l2/undo' ? yes({ reversed: 1 }) : no('Changed since: now €9.00')))
    expect(await wayBack({ a: { queueId: 'q1', actionLogId: 'l1' }, b: { queueId: 'q2', actionLogId: 'l2' }, c: { queueId: 'q3', actionLogId: 'l3' }, d: { queueId: 'q4' } }, 'the budget', 'ads.schedule.changed', send)).toEqual({
      a: { ok: true, words: 'Stopped: the budget stays as it was', verb: 'stopped' }, b: { ok: true, words: 'Taken back: the budget of before is on its way', verb: 'taken back' },
      c: { ok: false, words: 'Changed since: now €9.00' }, d: { ok: false, words: 'It has gone already. Take it back in the change log' },
    })
  })
  it('three places of one campaign are one write: it goes back once', async () => {
    const send = server(() => yes({ reversed: 1 })), l = { actionLogId: 'l1' }, r = await wayBack({ 'c:top': l, 'c:rest': l }, 'the %', 'ads.placement.changed', send)
    expect([Object.values(r).map((x) => x.ok), (send as unknown as { mock: { calls: unknown[] } }).mock.calls.length]).toEqual([[true, true], 1])
  })
  it('a press is stopped as a whole, with one question', async () => {
    const send = server((m, p) => (m === 'POST' && p === 'mutations/stop' ? yes({ ok: true }) : no('wrong way'))), r = await wayBack({ a: { pressId: 'p1', queueId: 'q1' }, b: { pressId: 'p1', queueId: 'q2' } }, 'the budget', 'ads.schedule.changed', send)
    expect([Object.values(r).every((x) => x.ok), (send as unknown as { mock: { calls: unknown[][] } }).mock.calls]).toEqual([true, [['POST', 'mutations/stop', { pressId: 'p1' }]]])
  })
  it('a press that has gone says why; pressed once more, the old values are sent', async () => {
    const send = server((_, p) => (p === 'mutations/stop' ? { ok: false, status: 409, body: { error: 'one_has_left', message: 'One has gone already.' }, error: 'One has gone already.' } : yes({ reversed: 1 }))), w = { a: { pressId: 'p2', queueId: 'q1', actionLogId: 'l1' } }
    expect((await wayBack(w, 'the budget', 'ads.schedule.changed', send)).a).toEqual({ ok: false, words: 'One has gone already.' })
    expect((await wayBack(w, 'the budget', 'ads.schedule.changed', send)).a).toMatchObject({ ok: true, verb: 'taken back' })
  })
  it('a part that stays where it is, is never called taken back', async () => {
    expect((await wayBack({ a: { actionLogId: 'l1' } }, 'the bids', 'ads.placement.changed', server(() => yes({ reversed: 4, skipped: 1 })))).a).toEqual({ ok: false, words: 'Only a part went back' })
  })
})
