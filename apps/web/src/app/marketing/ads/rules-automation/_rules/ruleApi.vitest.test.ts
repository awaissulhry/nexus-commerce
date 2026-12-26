import { afterEach, describe, expect, it, vi } from 'vitest'
import { decideAsks, restoreMode, withdrawApproval } from './ruleApi'
import { setSendAnywayAsker } from '../../_shared/sendAnyway'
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
    expect(bodies).toEqual([{ ops: [{ id: 'a', kind: 'apply' }], stopWindow: 'person', pressId: expect.any(String) }, { ops: [{ id: 'a', kind: 'dismiss' }] }])
    const now = Date.parse('2026-05-10T12:00:00Z'), until = '2026-05-10T12:00:20Z'
    expect(queueOfYes({ id: 'a', kind: 'apply', ok: true, queued: [{ outboundQueueId: 'q1', stopUntil: until }, { outboundQueueId: 'q2', stopUntil: null }] }, now)).toEqual([{ queueId: 'q1', stopAt: now + 20_000 }])
    // A server that does not know it yet names nothing: "Take back" works, "Stop" is not offered.
    expect(queueOfYes({ id: 'a', kind: 'apply', ok: true }, now)).toEqual([])
  })
  it('many yeses are one press: every line is stopped by its id; one that was stopped while it was sent did not go', async () => {
    const until = new Date(Date.now() + 15_000).toISOString(), lines = ['a', 'b'].map((id) => ({ id, kind: 'apply', ok: true, queued: [{ outboundQueueId: `q-${id}`, stopUntil: until }], stopUntil: until }))
    stub([200, { ok: true, results: lines, pressId: 'p1', stopUntil: until }])
    const out = await decideAsks([{ id: 'a', kind: 'apply' }, { id: 'b', kind: 'apply' }])
    expect(out.ok && out.results.flatMap((r) => queueOfYes(r))).toMatchObject([{ queueId: 'q-a', pressId: 'p1' }, { queueId: 'q-b', pressId: 'p1' }])
    stub([200, { ok: true, results: lines, pressId: 'p1', stopped: true, stopUntil: null }])
    expect(await decideAsks([{ id: 'a', kind: 'apply' }, { id: 'b', kind: 'apply' }])).toMatchObject({ results: [{ id: 'a', ok: false, error: 'Stopped. Nothing was sent' }, { id: 'b', ok: false }] })
  })
  it('a number of your own past a limit of your own: asks first, then sends only that one again, as a new press', async () => {
    const bodies: Array<{ ops: unknown[]; pressId?: string; confirmOwnLimits?: boolean }> = [], limits = [{ limit: 'bid', reason: 'over your highest bid of 2.00' }]
    const answers = [{ ok: false, results: [{ id: 'a', kind: 'apply', ok: true }, { id: 'b', kind: 'apply', ok: false, error: 'It waits for you', needsConfirmation: { limits } }] }, { ok: true, results: [{ id: 'b', kind: 'apply', ok: true }] }]
    const catchAll = () => { let n = 0; bodies.length = 0; vi.stubGlobal('fetch', vi.fn(async (_u: string, i?: RequestInit) => { bodies.push(JSON.parse(String(i?.body))); return new Response(JSON.stringify(answers[n++]), { status: 200 }) })) }
    const ops = [{ id: 'a', kind: 'apply' as const }, { id: 'b', kind: 'apply' as const, resultBidCents: 250 }], seen: unknown[] = []
    catchAll(); setSendAnywayAsker(async (x) => { seen.push(x); return true })
    expect(await decideAsks(ops)).toMatchObject({ results: [{ id: 'a', ok: true }, { id: 'b', ok: true }] })
    expect(seen).toEqual([{ changes: 1, limits }]); expect(bodies[1]).toMatchObject({ ops: [ops[1]], confirmOwnLimits: true })
    expect(bodies[1]!.pressId).not.toBe(bodies[0]!.pressId)
    catchAll(); setSendAnywayAsker(async () => false)
    expect(await decideAsks(ops)).toMatchObject({ results: [{ id: 'a', ok: true }, { id: 'b', ok: false, error: expect.stringContaining('over your highest bid of 2.00') }] })
    expect(bodies).toHaveLength(1); setSendAnywayAsker(null)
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
  const rule = [200, { rule: { id: 'r', enabled: false, actions: [] } }] as [number, unknown], asks = [200, { rule: { id: 'r', enabled: true, autonomyLevel: 'PROPOSE', actions: [] } }] as [number, unknown], auto = { level: 'AUTO', control: null } as const, yes = [200, { ok: true }] as [number, unknown]
  it('goes over Ask me, because Auto opens only to a rule that runs', async () => {
    stub(rule, yes, yes)
    expect((await restoreMode('r', auto)).ok).toBe(true)
    expect(urls.filter((u) => u.includes('autonomy'))).toHaveLength(2)
  })
  it('Auto stays closed: the rule asks now, and the answer says so', async () => {
    stub(rule, yes, [409, { error: 'The account asks first' }])
    expect(await restoreMode('r', auto)).toEqual({ ok: false, words: expect.stringContaining('It is on Ask me now, not on Auto: The account asks first'), now: 'Ask me', before: { level: 'OFF', control: null } })
  })
  it('every other way back is one step', async () => {
    stub(asks, yes)
    expect((await restoreMode('r', { level: 'OBSERVE', control: null })).ok).toBe(true)
    expect(urls.filter((u) => u.includes('autonomy'))).toHaveLength(1)
  })
})
