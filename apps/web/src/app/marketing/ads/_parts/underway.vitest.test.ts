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
  it('nothing went: the question is as it was', async () => { server((b) => ({ results: [ops('a').results[0]], ...press(b) })); const seen = person(false); await decideAsks([{ id: 'a', kind: 'apply' }]); expect(seen[0]).not.toHaveProperty('gone') })
  it('a page that sends many at once and asks for some hands over what went', () => {
    const root = fileURLToPath(new URL('..', import.meta.url)), files = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(join(dir, e.name)) : /\.tsx?$/.test(e.name) && !e.name.includes('.test.') ? [join(dir, e.name)] : []))
    const asks = files(root).map((f) => ({ f: relative(root, f), text: readFileSync(f, 'utf8') })).filter(({ f, text }) => f !== '_shared/sendAnyway.ts' && /askSendAnyway\([^\n]*\.length/.test(text))
    expect(asks.map((x) => x.f).sort()).toEqual(['campaigns/_one/Waiting.tsx', 'rules-automation/_rules/ruleApi.ts', 'rules-automation/bid/bids/bidsApi.ts', 'suggestions/send.ts'])
    expect(asks.filter(({ text }) => !/askSendAnyway\([^\n]*stopped/.test(text)).map((x) => x.f)).toEqual([])
  })
})
