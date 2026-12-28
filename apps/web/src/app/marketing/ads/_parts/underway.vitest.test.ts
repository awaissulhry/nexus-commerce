/**
 * Some changes of a press go, some wait for "Send anyway". The time to stop the first ones runs behind the question, so the question says
 * it and can stop them: held against each page that asks. Made-up names and numbers; every write is caught here.
 */
import { readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { AdsTodayAsk } from '@nexus/shared/ads-today'
import { HELD } from './stopTime'
import { underwaySays } from './Underway'
import { setSendAnywayAsker, type SendAnywayAsk } from '../_shared/sendAnyway'
import { sayYes } from '../suggestions/send'
import { decideAsks } from '../rules-automation/_rules/ruleApi'
import { sendBids } from '../rules-automation/bid/bids/bidsApi'
import { yesToAll } from '../campaigns/_one/Waiting'
import type { Ask_ } from '../campaigns/_one/waiting'

afterEach(() => { setSendAnywayAsker(null); vi.unstubAllGlobals() })
const T = 1_000_000, q = (stopAt: number, n = 1) => Array.from({ length: n }, () => ({ stopAt }))

describe('the line of the question', () => {
  it('says how many went, and counts the seconds down', () => {
    expect(underwaySays(90, q(T + 14_000, 90), T)).toBe('90 other changes are on their way already. You can stop them for 14 seconds.')
    expect(underwaySays(3, q(T + 14_000, 2), T)).toBe('3 other changes are on their way already. You can stop 2 of them for 14 seconds.')
    expect(underwaySays(1, q(T + 14_000), T + 13_500)).toBe('1 other change is on its way already. You can stop it for 1 second.')
  })
  it('the time is over; nothing of it could ever be stopped; it was stopped', () => {
    expect([underwaySays(2, q(T, 2), T), underwaySays(2, [], T), underwaySays(2, q(T + 9, 2), T, true)]).toEqual(['2 other changes are on their way already. The time to stop them is over: take them back after this.', '2 other changes are on their way already.', '2 other changes were stopped. Nothing of them was sent.'])
  })
  it('🔴 a part of them could never be stopped (eBay takes everything at once): after a stop both are said', () => {
    expect([underwaySays(3, q(T + 9, 2), T, true), underwaySays(2, q(T + 9, 1), T, true)]).toEqual(['2 other changes were stopped. Nothing of them was sent. 1 went at once: take it back after this.', '1 other change was stopped. Nothing of it was sent. 1 went at once: take it back after this.'])
  })
})

const until = () => new Date(Date.now() + 15_000).toISOString(), limits = [{ limit: 'bid', reason: 'over your highest bid of 2.00' }]
const server = (body: (sent: any) => unknown) => vi.stubGlobal('fetch', vi.fn(async (_u: string, i?: RequestInit) => new Response(JSON.stringify(body(JSON.parse(String(i?.body ?? '{}')))), { status: 200 })))
/** The person reads the question, and stops what went, or not; then "Do not send". */
const person = (stops: boolean) => { const seen: SendAnywayAsk[] = []; setSendAnywayAsker(async (a) => { seen.push(a); if (stops) for (const g of a.gone ?? []) g.stopped(); return false }); return seen }
const went = (seen: SendAnywayAsk[]) => seen.map((a) => [a.changes, a.gone?.map((g) => [g.n, g.queued.length > 0 && g.queued.every((x) => !!x.pressId && x.stopAt > Date.now())])]), STOPPED = 'Stopped. Nothing was sent'
const ops = (over: string) => ({ results: ['a', 'b', 'c'].map((id) => (id === over ? { id, kind: 'apply', ok: false, error: 'It waits for you', needsConfirmation: { limits } } : { id, kind: 'apply', ok: true, queued: [{ outboundQueueId: `q-${id}` }] })) })
const press = (b: any) => ({ pressId: b.pressId, stopUntil: until() })

describe('🔴 each page that asks says what went already, and a stop there is the end of these lines', () => {
  it('Suggestions', async () => {
    const asks = ['a', 'b', 'c'].map((id) => ({ id: `rule:${id}`, ref: id, from: 'rule', channel: 'amazon', does: 'bid', currency: 'EUR', now: { unit: 'money', v: 50 }, next: { unit: 'money', v: 40 }, stamp: 's', name: id }) as unknown as AdsTodayAsk)
    server((b) => ({ answers: [{ status: 200, body: ops('b') }], ...press(b) }))
    const seen = person(true), said = await sayYes(asks, () => null); expect(went(seen)).toEqual([[1, [[2, true]]]])
    expect(['a', 'c'].map((id) => said.get(`rule:${id}`))).toEqual([{ ok: false, words: STOPPED }, { ok: false, words: STOPPED }]); expect(said.get('rule:b')!.ok).toBe(false)
    person(false); expect((await sayYes(asks, () => null)).get('rule:a')).toMatchObject({ ok: true, queued: { pressId: expect.any(String) } })
  })
  it('the questions of the rules', async () => {
    const all = ['a', 'b', 'c'].map((id) => ({ id, kind: 'apply' as const })); server((b) => ({ ...ops('b'), ...press(b) }))
    const seen = person(true), out = await decideAsks(all); expect(went(seen)).toEqual([[1, [[2, true]]]])
    expect(out).toMatchObject({ ok: true, results: [{ id: 'a', ok: false, error: STOPPED }, { id: 'b', ok: false, error: expect.stringContaining('2.00') }, { id: 'c', ok: false, error: STOPPED }] })
    person(false); expect(await decideAsks(all)).toMatchObject({ results: [{ id: 'a', ok: true }, { id: 'b', ok: false }, { id: 'c', ok: true }] })
  })
  it('Bids', async () => {
    const all = ['a', 'b', 'c'].map((targetId) => ({ targetId, bidCents: 40 })); server((b) => ({ ok: true, outcomes: ['a', 'c'].map((id) => ({ ok: true, actionLogId: `l-${id}`, outboundQueueId: `q-${id}` })), needsConfirmation: [{ adTargetId: 'b', limits }], ...press(b) }))
    const seen = person(true), out = await sendBids(all, 'test', HELD); expect(went(seen)).toEqual([[1, [[2, true]]]])
    expect(out.map((r) => [r.ok, r.words === STOPPED])).toEqual([[false, true], [false, false], [false, true]])
    person(false); expect((await sendBids(all, 'test', HELD)).map((r) => r.ok)).toEqual([true, false, true])
  })
  it('the questions on the page of one campaign', async () => {
    const all = ['a', 'b', 'c'].map((id) => ({ id, from: 'rule', what: id, why: '', now: '', next: '' }) as unknown as Ask_); server((b) => ({ ...ops('b'), ...press(b) }))
    const seen = person(true), out = await yesToAll(all, false); expect(went(seen)).toEqual([[1, [[2, true]]]])
    expect(['a', 'b', 'c'].map((id) => { const x = out.get(id)!; return [x.said, 'words' in x && x.words === STOPPED] })).toEqual([['bad', true], ['bad', false], ['bad', true]])
    person(false); expect((await yesToAll(all, false)).get('a')).toMatchObject({ said: 'yes' })
  })
  it('🔴 one campaign, rules and guards in one yes: one question for both, that names what went of both and stops both', async () => {
    const all = [['r1', 'rule'], ['r2', 'rule'], ['g1', 'guard'], ['g2', 'guard']].map(([id, from]) => ({ id, from, what: id, why: '', now: '', next: '' }) as unknown as Ask_), over = new Set(['r2', 'g2'])
    // The guards answer later than the rules: the question waits for both.
    const late = (u: string) => new Promise((r) => setTimeout(r, u.includes('ai-decisions') ? 120 : 0)), reply = (b: any) => ({ results: b.ops.map((o: { id: string }) => (over.has(o.id) && !b.confirmOwnLimits ? { id: o.id, ok: false, needsConfirmation: { limits } } : { id: o.id, ok: true, queued: [{ outboundQueueId: `q-${o.id}` }] })), ...press(b) })
    vi.stubGlobal('fetch', vi.fn(async (u: string, i?: RequestInit) => { await late(String(u)); return new Response(JSON.stringify(reply(JSON.parse(String(i?.body ?? '{}')))), { status: 200 }) }))
    const seen = person(true), out = await yesToAll(all, false); expect(seen.map((a) => [a.changes, a.gone?.reduce((n, g) => n + g.n, 0), new Set(a.gone?.flatMap((g) => g.queued.map((x) => x.pressId))).size])).toEqual([[2, 2, 2]])
    expect(all.map((a) => { const x = out.get(a.id)!; return 'words' in x && x.words === STOPPED })).toEqual([true, false, true, false])
    setSendAnywayAsker(async () => true); expect([...(await yesToAll(all, false)).values()].map((x) => x.said)).toEqual(['yes', 'yes', 'yes', 'yes'])
  })
  it('🔴 more than one request (over 200 questions): asked once, after all of them went, and the first ones are named too', async () => {
    const all = Array.from({ length: 203 }, (_, i) => ({ id: `s${i}`, kind: 'apply' as const })), asked: number[] = []
    server((b) => { asked.push(b.ops.length); return { results: b.ops.map((o: { id: string }) => (o.id === 's5' || o.id === 's202' ? (b.confirmOwnLimits ? { id: o.id, kind: 'apply', ok: true, queued: [{ outboundQueueId: 'q' }] } : { id: o.id, kind: 'apply', ok: false, needsConfirmation: { limits } }) : { id: o.id, kind: 'apply', ok: true, queued: [{ outboundQueueId: `q-${o.id}` }] })), ...press(b) } })
    const seen = person(false), no = await decideAsks(all); expect(seen.map((a) => [a.changes, a.gone?.reduce((n, g) => n + g.n, 0)])).toEqual([[2, 201]]); expect(asked).toEqual([200, 3]); expect(no.ok && no.results.map((r) => r.id)).toEqual(all.map((a) => a.id))
    asked.length = 0; setSendAnywayAsker(async () => true); const yes = await decideAsks(all); expect(yes.ok && yes.results.every((r) => r.ok)).toBe(true); expect(asked).toEqual([200, 3, 2])
  })
  it('nothing went: the question is as it was', async () => { server((b) => ({ results: [ops('a').results[0]], ...press(b) })); const seen = person(false); await decideAsks([{ id: 'a', kind: 'apply' }]); expect(seen[0]).not.toHaveProperty('gone') })
  it('a page that sends many at once and asks for some hands over what went', () => {
    const root = fileURLToPath(new URL('..', import.meta.url)), files = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(join(dir, e.name)) : /\.tsx?$/.test(e.name) && !e.name.includes('.test.') ? [join(dir, e.name)] : []))
    const asks = files(root).map((f) => ({ f: relative(root, f), text: readFileSync(f, 'utf8') })).filter(({ f, text }) => f !== '_shared/sendAnyway.ts' && /askSendAnyway\([^\n]*\.length/.test(text))
    expect(asks.map((x) => x.f).sort()).toEqual(['campaigns/_one/Waiting.tsx', 'rules-automation/_rules/ruleApi.ts', 'rules-automation/bid/bids/bidsApi.ts', 'suggestions/send.ts'])
    expect(asks.filter(({ text }) => !/askSendAnyway\([^\n]*stopped/.test(text)).map((x) => x.f)).toEqual([])
  })
})
