import { afterEach, describe, expect, it, vi } from 'vitest'
import { HELD } from '../../../_parts/stopTime'
import { stopAll } from '../../../_parts/press'
import { sendBids } from './bidsApi'

const asked: Array<[string, Record<string, unknown>]> = []
afterEach(() => { asked.length = 0; vi.unstubAllGlobals() })
/** The writes are caught here. */
const server = (...answers: Array<[number, unknown]>) => { let i = 0; vi.stubGlobal('fetch', vi.fn(async (u: string, init?: RequestInit) => { asked.push([String(u).replace(/^.*\/api\/advertising\//, ''), JSON.parse(String(init?.body ?? '{}'))]); const [s, b] = answers[Math.min(i++, answers.length - 1)]!; return new Response(JSON.stringify(b), { status: s }) })) }
const three = ['a', 'b', 'c'].map((targetId) => ({ targetId, bidCents: 40 })), until = () => new Date(Date.now() + 12_000).toISOString()
const line = (id: string, stopUntil: string | null) => ({ ok: true, actionLogId: `log-${id}`, outboundQueueId: `q-${id}`, stopUntil })

describe('many bids in one press', () => {
  it('one is refused and named, the others wait together, and one Stop takes both back', async () => {
    const t = until()
    server([200, { ok: false, applied: 2, failed: 1, outcomes: [line('a', t), { ok: false, error: 'not sent: the limit of the business is reached', outboundQueueId: null }, line('c', t)], pressId: 'p1', stopUntil: t }], [200, { ok: true, count: 2 }])
    const sent = await sendBids(three, 'test', HELD)
    expect(asked[0]![1]).toMatchObject({ stopWindow: 'person', pressId: expect.any(String) }); expect(asked[0]![1]).not.toHaveProperty('applyImmediately')
    expect(sent.map((s) => [s.targetId, s.ok, s.queue?.pressId])).toEqual([['a', true, 'p1'], ['b', false, undefined], ['c', true, 'p1']])
    expect(sent[1]!.words).toMatch(/limit of the business/)
    const out = await stopAll(sent.flatMap((s) => s.queue ?? []))
    expect(asked.slice(1)).toEqual([['mutations/stop', { pressId: 'p1' }]])
    expect([...out.values()].map((x) => x.ok)).toEqual([true, true])
  })
  it('stopped while it was still being sent: no line says that it went', async () => {
    server([200, { ok: true, outcomes: three.map((x) => line(x.targetId, null)), pressId: 'p1', stopped: true, stopUntil: null }])
    expect((await sendBids(three, 'test', HELD)).map((s) => [s.ok, s.words, s.queue])).toEqual(three.map(() => [false, 'Stopped. Nothing was sent', undefined]))
  })
  it('the server had the press already: shows what became of it and sends nothing again', async () => {
    server([409, { ok: false, error: 'press_id_used', message: 'Already.', press: { pressId: 'p1', open: false, stopped: false, lines: 3, stopUntil: until() } }])
    const sent = await sendBids(three, 'test', HELD)
    expect(asked).toHaveLength(1); expect(sent.every((s) => s.ok && s.queue?.pressId === 'p1')).toBe(true)
  })
  it('at once: no press, as before', async () => {
    server([200, { ok: true, outcomes: three.map((x) => line(x.targetId, null)) }])
    await sendBids(three, 'test')
    expect(asked[0]![1]).toMatchObject({ applyImmediately: true }); expect(asked[0]![1]).not.toHaveProperty('pressId')
  })
})
