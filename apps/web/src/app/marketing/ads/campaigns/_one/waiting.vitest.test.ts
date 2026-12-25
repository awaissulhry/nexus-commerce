/** A yes to what the rules ask: one press for all of them, and what each question says after it. */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { answer, yesToAll } from './Waiting'
import type { Ask_ } from './waiting'

afterEach(() => { vi.unstubAllGlobals() })
const ask = (id: string, from: Ask_['from'] = 'rule') => ({ id, from, what: id, why: '', now: '', next: '' }) as unknown as Ask_, until = () => new Date(Date.now() + 20_000).toISOString()
const net = (say: (url: string, body: any) => { status?: number; body: unknown }) => {
  const seen: Array<{ url: string; body: any }> = []
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => { const at = new URL(url, 'http://x').pathname.replace('/api/advertising', ''), body = init?.body ? JSON.parse(String(init.body)) : undefined; seen.push({ url: at, body }); const r = say(at, body); return new Response(JSON.stringify(r.body), { status: r.status ?? 200 }) }))
  return seen
}

describe('a yes to a rule', () => {
  it('waits the 20 seconds of a person, as a press that can be stopped', async () => {
    const seen = net((_, b) => ({ body: { ok: true, queued: [{ outboundQueueId: 'q', stopUntil: until() }], pressId: b.pressId, stopUntil: until() } })), a = await answer(ask('s1'), true, false)
    expect(seen[0]).toMatchObject({ url: '/suggestions/s1/apply', body: { stopWindow: 'person' } })
    expect(a).toMatchObject({ said: 'yes', words: 'On its way', queued: { pressId: seen[0]!.body.pressId } })
  })
  it('all of them are one press with one "Stop"; one that was refused says why, one that changed nothing at the shop has no "Stop"', async () => {
    const seen = net((_, b) => ({ body: { ok: false, results: [{ id: 'a', ok: true, queued: [{ outboundQueueId: 'q1' }] }, { id: 'b', ok: false, refused: true, error: 'No adTarget.id in context' }, { id: 'c', ok: true }], pressId: b.pressId, stopUntil: until() } })), got = await yesToAll(['a', 'b', 'c'].map((id) => ask(id)), false)
    expect(seen.map((s) => [s.url, s.body.ids, s.body.kind])).toEqual([['/suggestions/bulk', ['a', 'b', 'c'], 'apply']])
    expect(got.get('a')).toMatchObject({ said: 'yes', queued: { pressId: seen[0]!.body.pressId } })
    expect(got.get('b')).toEqual({ said: 'bad', words: 'What it asks about is not in Nexus any more. Say No, and the rule looks again' })
    expect(got.get('c')).toEqual({ said: 'yes', words: 'On its way' })
  })
  it('stopped by Nexus is no yes, and what the server adds is shown', async () => {
    net((_, b) => ({ body: { ok: true, pressId: b.pressId, stopped: true, stoppedBy: 'nexus', stopUntil: null } })); expect(await answer(ask('s1'), true, false)).toMatchObject({ said: 'bad', words: expect.stringMatching(/^Nexus stopped it/) })
    net((_, b) => ({ body: { ok: true, pressId: b.pressId, stopped: false, stopUntil: null, note: 'It is sent. Look at both budgets.' } })); expect(await answer(ask('s1'), true, false)).toMatchObject({ said: 'yes', note: 'It is sent. Look at both budgets' })
  })
})
