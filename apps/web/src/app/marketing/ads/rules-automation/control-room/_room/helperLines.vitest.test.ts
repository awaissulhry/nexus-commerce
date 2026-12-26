/** The look of one helper against a small server that keeps the rule: what stands there after a refusal, a lost answer, and the way back. */
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { AdsRoomHelper, AdsRoomStep } from '@nexus/shared/ads-room'
import type { ScopeOptionsAnswer } from '../../_shared/scopeFilter/scopeFilterModel'
import type { WhereDraft } from '../../_rules/where'
import { helperLines, type HelperDraft } from './helperLines'
import { inOrder, runLines, saveAll, wayOfPlace, type WayLine } from './lines'

type Stored = { level: string; auto: boolean; market: string | null; portfolio: string | null; most: number | null }
let rule: Stored, asked: string[] = [], refuse: RegExp | null = null, lose: RegExp | null = null, trace: Stored[] = []
let type = 'adjust_ad_bid'
const actions = () => [{ type, ...(rule.auto ? { control: 'automate' } : { control: 'manual' }) }]
vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
  const path = String(url).replace(/^.*\/api\/advertising\//, ''), body = init?.body ? JSON.parse(String(init.body)) : null, what = body ? (path.endsWith('/scope') ? 'place' : body.level ? `step ${body.level}` : body.actions ? 'belt' : 'limit') : 'read'
  const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status })
  if (!body) return json({ rule: { id: 'r', name: 'Rule', enabled: rule.level !== 'OFF', autonomyLevel: rule.level, actions: actions() } })
  asked.push(what); if (refuse?.test(what)) return json({ error: 'These choices have no campaign in common' }, 409)
  if (what === 'place') rule = { ...rule, market: body.scopeMarketplace, portfolio: body.scopePortfolioId }; else if (body.level) rule = { ...rule, level: body.level }; else if (body.actions) rule = { ...rule, auto: JSON.stringify(body.actions).includes('automate') }; else rule = { ...rule, most: body.maxWritesPerDay }
  trace.push(rule); if (lose?.test(what)) throw new TypeError('network')
  return json({ ok: true })
})
afterEach(() => { asked = []; refuse = null; lose = null; trace = []; type = 'adjust_ad_bid' })

const all: WhereDraft = { market: '', camps: 'all', port: '', camp: '', prod: 'all', line: '', size: '' }, italy: WhereDraft = { ...all, market: 'IT' }, one: WhereDraft = { ...italy, camps: 'port', port: 'P' }, options = { campaigns: [], portfolios: [], productLines: [] } as unknown as ScopeOptionsAnswer
const helper = (step: AdsRoomStep) => ({ id: 'rule:r', job: 'bids', kind: 'rule', channel: 'amazon', name: 'Rule', key: null, step, steps: ['OFF', 'WATCH', 'ASK', 'AUTO'], switchedAt: 'rule', order: 100, reach: null, perDay: null, onlyTells: false }) as unknown as AdsRoomHelper
const look = (from: AdsRoomStep, step: AdsRoomStep, place: [WhereDraft, WhereDraft] | null, most: [number | null, number | null] | null, more: Partial<HelperDraft> = {}) => helperLines({ h: helper(from), name: 'Rule', dial: null, step, order: null, place: place && { was: place[0], next: place[1], options, hit: 3 }, limits: most ? [{ now: { key: 'changes_day', value: most[0], unit: 'count', edit: true } as HelperDraft['limits'][number]['now'], next: most[1] }] : [], ...more })
const start = (o: Partial<Stored> = {}) => { rule = { level: 'PROPOSE', auto: false, market: null, portfolio: null, most: null, ...o } }, alone = (r: Stored) => r.level === 'AUTO' || r.auto

describe('to Auto, with a new place and a new limit', () => {
  it('the place is refused: it stays on Ask me', async () => {
    start(); refuse = /place/; const r = await saveAll(look('ASK', 'AUTO', [all, one], null), 'save')
    expect(r.where!.ok).toBe(false); expect(r.step).toEqual({ ok: false, words: 'Not sent: “Where it may act” has to be saved first', stands: 'old' }); expect(rule).toMatchObject({ level: 'PROPOSE', auto: false }); expect(asked).toEqual(['place'])
  })
  it('the answer of the limit is lost: it stays on Ask me, and "Put back" asks for the limit too', async () => {
    start(); lose = /limit/; const { results, stands } = await runLines(look('ASK', 'AUTO', [all, italy], [null, 5]), 'save')
    expect([results.where!.ok, results.changes_day!.ok, results.step!.ok]).toEqual([true, false, false]); expect(alone(rule)).toBe(false); expect([...stands].sort()).toEqual(['changes_day', 'where'])
  })
  it('all of it works: the step went last', async () => { start(); expect(Object.values(await saveAll(look('ASK', 'AUTO', [all, italy], [null, 5]), 'save')).every((x) => x.ok)).toBe(true); expect(rule).toMatchObject({ level: 'AUTO', market: 'IT', most: 5 }); expect(trace.filter(alone).every((r) => r.market === 'IT' && r.most === 5)).toBe(true) })
})
describe('the way back', () => {
  it('the step goes down first; when its answer is lost, the place and the limit stay, and it can be asked again', async () => {
    start(); const lines = look('ASK', 'AUTO', [all, italy], [null, 5]); await saveAll(lines, 'save'); trace = []; asked = []; lose = /step/
    const { results, stands } = await runLines(lines, 'back'); expect(asked.every((x) => x === 'step PROPOSE' || x === 'belt')).toBe(true); expect(rule).toMatchObject({ market: 'IT', most: 5 }); expect(results.where!.words).toMatch(/^Not put back/); expect([...stands].sort()).toEqual(['changes_day', 'step', 'where'])
    lose = null; const again = await runLines(lines.filter((l) => stands.includes(l.change.id)), 'back'); expect(again.stands).toEqual([]); expect(rule).toEqual({ level: 'PROPOSE', auto: false, market: null, portfolio: null, most: null })
  })
  it('at no moment it is on Auto in more places or without its limit', async () => { start(); const lines = look('ASK', 'AUTO', [all, italy], [null, 5]); await saveAll(lines, 'save'); trace = []; await saveAll(lines, 'back'); expect(trace.filter(alone).every((r) => r.market === 'IT' && r.most === 5)).toBe(true); expect(rule.market).toBeNull() })
})
it('down, with a wider place and a higher limit: the step first; refused, it stays small', async () => {
  start({ level: 'AUTO', auto: true, market: 'IT', most: 5 }); refuse = /step/; const r = await saveAll(look('AUTO', 'ASK', [italy, all], [5, null]), 'save')
  expect(Object.values(r).map((x) => x.ok)).toEqual([false, false, false]); expect(rule).toMatchObject({ market: 'IT', most: 5 }); refuse = null; await saveAll(look('AUTO', 'ASK', [italy, all], [5, null]), 'save'); expect(rule).toMatchObject({ level: 'PROPOSE', market: null, most: null })
})
it('on Auto already: smaller first, wider only after it; what is smaller waits for nobody', async () => {
  start({ level: 'AUTO', auto: true, market: 'IT', most: 9 }); refuse = /limit/; await saveAll(look('AUTO', 'AUTO', [italy, all], [9, 5]), 'save'); expect(rule.market).toBe('IT'); asked = []
  refuse = /limit/; await saveAll(look('AUTO', 'AUTO', [all, italy], [9, 5]), 'save'); expect([...asked].sort()).toEqual(['limit', 'place']); expect(rule.market).toBe('IT')
})
it('a place: smaller, wider, or somewhere else; more than now needs the tick', () => {
  const size = { ...all, prod: 'size' as const, line: 'l', size: 's' }, line = { ...all, prod: 'line' as const, line: 'l' }
  expect([wayOfPlace(all, italy), wayOfPlace(italy, all), wayOfPlace(italy, { ...all, market: 'DE' }), wayOfPlace(line, size), wayOfPlace(size, line), wayOfPlace(one, italy), wayOfPlace(italy, italy)]).toEqual(['less', 'more', 'both', 'less', 'more', 'more', 'same'])
  const raises = (p: [WhereDraft, WhereDraft]) => !!look('AUTO', 'AUTO', p, null)[0]!.change.raise; expect([raises([all, italy]), raises([italy, all]), raises([italy, { ...all, market: 'DE' }])]).toEqual([false, true, true])
})
it('lines of different helpers never wait for each other', async () => {
  const went: string[] = [], l = (id: string, way: WayLine['way'], ok = true): WayLine => ({ way, step: true, change: { id, what: id, now: '', next: '' }, save: async () => { went.push(id); return ok ? null : 'No' }, back: async () => null })
  await saveAll(inOrder([l('a', 'more'), l('b', 'less', false), l('cap', 'less'), l('c', 'more')], (x, y) => x.change.id === 'cap' || y.change.id === 'cap'), 'save'); expect([...went].sort()).toEqual(['a', 'b', 'c', 'cap'])
})
describe('a rule on Auto that asks by its own switch', () => {
  // The Control room shows it on "Ask me": what it does. The level behind it is Auto, and only its switch holds it.
  const works = (r: Stored) => r.level === 'AUTO' && r.auto
  for (const next of ['WATCH', 'OFF', 'AUTO'] as const) it(`from Ask me to ${next} and put back: it asks again, and on the way back it never works alone`, async () => {
    type = 'budget'; start({ level: 'AUTO', auto: false }); const lines = look('ASK', next, null, null); expect((await saveAll(lines, 'save')).step!.ok).toBe(true)
    trace = []; const { results, stands } = await runLines(lines, 'back'); expect([results.step!.ok, stands]).toEqual([true, []]); expect(rule).toMatchObject({ level: 'AUTO', auto: false }); expect(trace.some(works)).toBe(false)
  })
  it('saved once more after a lost answer, "Put back" still knows how it stood at first', async () => {
    type = 'budget'; start({ level: 'PROPOSE', auto: false }); const lines = look('ASK', 'AUTO', null, null); lose = /step AUTO/; expect((await saveAll(lines, 'save')).step!.ok).toBe(false); expect(rule.level).toBe('AUTO')
    lose = null; expect((await saveAll(lines, 'save')).step!.ok).toBe(true); expect((await saveAll(lines, 'back')).step!.ok).toBe(true); expect(rule).toMatchObject({ level: 'PROPOSE', auto: false })
  })
})
