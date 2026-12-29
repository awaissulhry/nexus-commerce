import { afterEach, describe, expect, it, vi } from 'vitest'
import { applyAsk, readShare, readWeeks, sayNo, setBids, takeBack } from './rankApi'

type Call = { path: string; method: string; body: Record<string, unknown> | null }
const soon = () => new Date(Date.now() + 15_000).toISOString()
/** A server that answers by the end of the path; what was asked is kept. */
function server(answers: Record<string, (body: Record<string, unknown>) => { status?: number; body: unknown }>): Call[] {
  const calls: Call[] = []
  vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit = {}) => {
    const path = String(url).replace(/^https?:\/\/[^/]+/, ''), body = init.body ? JSON.parse(String(init.body)) as Record<string, unknown> : null
    calls.push({ path, method: init.method ?? 'GET', body })
    const key = Object.keys(answers).find((k) => path.split('?')[0]!.endsWith(k)), a = key ? answers[key]!(body ?? {}) : { status: 404, body: { error: 'no such route' } }
    return new Response(JSON.stringify(a.body), { status: a.status ?? 200, headers: { 'content-type': 'application/json' } })
  }))
  return calls
}
afterEach(() => vi.unstubAllGlobals())
const row = (id: string, o: object = {}) => ({ adTargetId: id, campaignName: 'C', fromCents: 40, toCents: 44, outcome: 'APPLIED', outboundQueueId: `q-${id}`, stopUntil: soon(), ...o })

describe('one bid for all lines of a search', () => {
  it('is written down and sent as one press with one id; its lines have one stop, and one way back', async () => {
    const calls = server({
      '/keyword-actions/propose': () => ({ status: 201, body: { id: 'k1' } }),
      '/keyword-actions/apply': (b) => ({ body: { ok: true, proposalId: 'k1', applied: 2, refused: 1, skipped: 0, undoHandleActionLogId: 'log1', pressId: b.pressId, stopUntil: soon(), rows: [row('a'), row('b'), row('c', { outcome: 'REFUSED', code: 'campaign_suppressed', reason: 'x', outboundQueueId: undefined })] } }),
    })
    const out = await setBids('IT', 'race jacket', 44, false)
    expect(calls.map((c) => [c.method, c.path])).toEqual([['POST', '/api/advertising/keyword-actions/propose'], ['POST', '/api/advertising/keyword-actions/apply']])
    expect(calls[0]!.body).toEqual({ market: 'IT', term: 'race jacket', bidCents: 44 })
    expect(calls[1]!.body).toMatchObject({ proposalId: 'k1', stopWindow: 'person', pressId: expect.stringMatching(/^[0-9a-f-]{36}$/) })
    expect(out).toMatchObject({ said: { ok: true }, sent: 2, undo: 'log1', proposalId: 'k1', stop: { pressId: calls[1]!.body!.pressId, queueId: `press:${calls[1]!.body!.pressId as string}` } })
    expect(out.lines).toEqual({ a: { ok: true, words: 'On its way' }, b: { ok: true, words: 'On its way' }, c: { ok: false, words: 'This campaign is held low now. When that ends, its old bid comes back, over yours' } })
  })
  it('an hour had this number in force already: it is the normal bid now, and nothing of it is on its way', async () => {
    const normal = row('a', { outboundQueueId: undefined, stopUntil: undefined, becameNormal: true }), answer = (rows: object[]) => () => ({ body: { ok: true, proposalId: 'k1', applied: rows.length, refused: 0, skipped: 0, undoHandleActionLogId: 'log1', rows } })
    server({ '/keyword-actions/apply': answer([normal]) }); expect(await applyAsk('k1')).toMatchObject({ said: { ok: true, words: 'It is your normal bid now' }, normal: ['a'], stop: null, undo: 'log1', lines: { a: { ok: true, words: 'It is your normal bid now' } } })
    server({ '/keyword-actions/apply': answer([normal, row('b')]) }); expect(await applyAsk('k1')).toMatchObject({ said: { words: 'On its way' }, normal: ['a'], lines: { a: { words: 'It is your normal bid now' }, b: { words: 'On its way' } } })
  })
  it('refused: the reason of the server, and nothing is left waiting that nobody asked for', async () => {
    const calls = server({
      '/keyword-actions/propose': () => ({ status: 201, body: { id: 'k1' } }), '/keyword-actions/apply': () => ({ status: 409, body: { error: 'Over the money of today', code: 'ceiling_refused', rows: [] } }), '/keyword-actions/dismiss': () => ({ body: { ok: true } }),
    })
    expect(await setBids('IT', 'race jacket', 44, true)).toMatchObject({ said: { ok: false, words: 'Over the money of today' }, stop: null, sent: 0 })
    expect(calls[0]!.body).toMatchObject({ includeSuppressed: true })
    expect(calls.at(-1)).toMatchObject({ path: '/api/advertising/keyword-actions/dismiss', body: { proposalId: 'k1' } })
  })
  it('a bid that waited stays waiting when its yes is refused', async () => {
    const calls = server({ '/keyword-actions/apply': () => ({ status: 409, body: { error: 'The lines changed since' } }) })
    expect((await applyAsk('k9')).said).toEqual({ ok: false, words: 'The lines changed since' })
    expect(calls).toHaveLength(1)
  })
  it('an answer that was lost: the same press is asked for again, and what the server knows is said', async () => {
    let n = 0
    const calls = server({ '/keyword-actions/apply': (b) => (n++ ? { status: 409, body: { error: 'press_id_used', press: { pressId: b.pressId, lines: 3, stopUntil: soon() } } } : { status: 502, body: null }) })
    const out = await applyAsk('k1')
    expect(calls[0]!.body!.pressId).toBe(calls[1]!.body!.pressId)
    expect(out).toMatchObject({ known: true, sent: 3, said: { ok: true, words: 'Nexus got it the first time. Nothing was sent twice' }, stop: { pressId: calls[0]!.body!.pressId } })
  })
  it('a way back that left one line says why', async () => {
    server({ '/keyword-actions/undo': () => ({ body: { reversed: 2, changedSince: 1, reason: 'Changed since: now €0.60.' } }) })
    expect(await takeBack('log1')).toEqual({ ok: true, words: '2 bids go back now. Changed since: now €0.60.' })
  })
  it('only the normal bid went back: that is said, and not "Taken back" once more below that title', async () => {
    server({ '/keyword-actions/undo': () => ({ body: { reversed: 1, normalBack: { plan: 1, schedule: 0, stop: 0, normalBidCents: 35, currency: 'EUR' } } }) })
    expect(await takeBack('log1')).toEqual({ ok: true, words: 'Your normal bid is €0.35 again. This hour’s own bid stays until the plan looks again, at most 15 minutes.' })
    server({ '/keyword-actions/undo': () => ({ body: { reversed: 2, changedSince: 1, reason: '1 of 3 changes not undone. Changed since: now bid €0.60, set by Lee. Undo would overwrite that newer change, so nothing was put back.' } }) })
    expect(await takeBack('log1')).toEqual({ ok: true, words: '2 bids go back now. Lee changed it meanwhile. The bid is €0.60 now, and that stays.' })
  })
  it('a no that the server refuses is no "ok"', async () => {
    server({ '/keyword-actions/dismiss': () => ({ status: 409, body: { error: 'Only a waiting proposal can be dismissed' } }) })
    expect(await sayNo('k1')).toMatchObject({ ok: false, words: 'Only a waiting proposal can be dismissed' })
  })
})

describe('the two reads of a week', () => {
  it('ask for the same market, week and place, and the whole market with the brand words', async () => {
    const calls = server({ '/share-of-voice-page': () => ({ body: {} }), '/weeks': () => ({ body: {} }) }), asked = { market: 'IT', week: '2026-12-06', campaign: 'c1' }
    await Promise.all([readShare(asked, '30'), readWeeks(asked)])
    expect(calls.map((c) => c.path)).toEqual(['/api/advertising/share-of-voice-page?market=IT&campaign=c1&branded=1&limit=2000&adWindow=30&period=2026-12-06', '/api/advertising/rank-share/weeks?market=IT&week=2026-12-06&campaign=c1'])
  })
})
