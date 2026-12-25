import { afterEach, describe, expect, it, vi } from 'vitest'
import { backToMode, decideAsks, withdrawApproval } from './ruleApi'
import { queueOfYes } from './waitingModel'

const urls: string[] = []
afterEach(() => { urls.length = 0; vi.unstubAllGlobals() })
const stub = (...answers: Array<[number, unknown]>) => vi.stubGlobal('fetch', vi.fn(async (url: string) => { urls.push(String(url).replace(/^.*\/api\//, '')); const [status, body] = answers[Math.min(urls.length - 1, answers.length - 1)]!; return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } }) }))

describe('a yes to many: what became of each', () => {
  it('one of them refused: the others still count as sent, and the refused one says why', async () => {
    stub([200, { ok: false, okCount: 1, failCount: 1, results: [{ id: 'a', kind: 'apply', ok: true }, { id: 'b', kind: 'apply', ok: false, error: 'The rule was edited after it asked' }] }])
    const out = await decideAsks([{ id: 'a', kind: 'apply' }, { id: 'b', kind: 'apply' }])
    expect(out).toMatchObject({ ok: true, results: [{ id: 'a', ok: true }, { id: 'b', ok: false, error: 'The rule was edited after it asked' }] })
  })
  it('a yes asks for the seconds to stop it, a no does not; what it put in the queue can be stopped', async () => {
    const bodies: unknown[] = []
    vi.stubGlobal('fetch', vi.fn(async (_u: string, i?: RequestInit) => { bodies.push(JSON.parse(String(i?.body))); return new Response(JSON.stringify({ ok: true, results: [] }), { status: 200 }) }))
    await decideAsks([{ id: 'a', kind: 'apply' }]); await decideAsks([{ id: 'a', kind: 'dismiss' }])
    expect(bodies).toEqual([{ ops: [{ id: 'a', kind: 'apply' }], stopWindow: 'person' }, { ops: [{ id: 'a', kind: 'dismiss' }] }])
    const now = Date.parse('2026-05-10T12:00:00Z'), until = '2026-05-10T12:00:20Z'
    expect(queueOfYes({ id: 'a', kind: 'apply', ok: true, queued: [{ outboundQueueId: 'q1', stopUntil: until }, { outboundQueueId: 'q2', stopUntil: null }] }, now)).toEqual([{ queueId: 'q1', stopAt: now + 20_000 }])
    // A server that does not know it yet names nothing: "Take back" works, "Stop" is not offered.
    expect(queueOfYes({ id: 'a', kind: 'apply', ok: true }, now)).toEqual([])
  })
  it('a refusal of the whole request keeps its own words', async () => {
    stub([403, { error: 'Not for you' }])
    expect(await decideAsks([{ id: 'a', kind: 'apply' }])).toEqual({ ok: false, words: expect.stringContaining('Not for you') })
  })
})

describe('taking back what the Brain was told, before it runs', () => {
  it('stops the approved request and leaves nothing waiting', async () => {
    stub([200, { ok: true }], [200, { ok: true }])
    expect(await withdrawApproval('x1')).toBe(true)
    expect(urls).toEqual(['agent/fleet/approvals/x1/undo', 'advertising/automation/brain/requests/x1/decide'])
  })
  it('it ran already: says so, and rejects nothing', async () => {
    stub([409, { ok: false, error: 'It already ran' }])
    expect(await withdrawApproval('x1')).toBe(false)
    expect(urls).toHaveLength(1)
  })
})

describe('back to Auto from Off', () => {
  const rule = [200, { rule: { id: 'r', actions: [] } }] as [number, unknown], yes = [200, { ok: true }] as [number, unknown]
  it('goes over Ask me, because Auto opens only to a rule that runs', async () => {
    stub(rule, yes, rule, yes)
    expect((await backToMode('r', 'AUTO', 'OFF')).ok).toBe(true)
    expect(urls.filter((u) => u.includes('autonomy'))).toHaveLength(2)
  })
  it('Auto stays closed: the rule asks now, and the answer says so', async () => {
    stub(rule, yes, rule, [409, { error: 'The account asks first' }])
    expect(await backToMode('r', 'AUTO', 'OFF')).toEqual({ ok: false, words: expect.stringContaining('It is on Ask me now, not on Auto: The account asks first') })
  })
  it('every other way back is one step', async () => {
    stub(rule, yes)
    expect((await backToMode('r', 'WATCH', 'ASK')).ok).toBe(true)
    expect(urls.filter((u) => u.includes('autonomy'))).toHaveLength(1)
  })
})
