/** Rows of requests that belong together, against a small server that keeps the rule: what stands there after a refusal, a lost answer, and the way back. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { restoreMode as backMoney, saveMode as saveMoney } from '../_money/saveMode'
import { saveRule, type Send } from '../_maker/save'
import type { BidRuleRow } from '../bid/rules/bidRulesModel'
import { bidPage } from '../bid/rules/bidPage'
import { harvestPage } from '../keyword-harvest/rules/harvestPage'
import { inOrder, runLines, wayOfScope, type WayLine } from './inOrder'
import { saveModes, wayOfPick, type WhereChange } from './modeRows'
import { saveMode, type ScopeValue } from './ruleApi'
import { afterBack, linesStand, rulesStand } from './stands'

interface Rule { level: string; control: 'manual' | 'automate' | null; market: string | null; text: string }
let rule: Rule, asked: string[] = [], refuse: RegExp | null = null, lose: RegExp | null = null, trace: Rule[] = [], type = 'bid'
/** It changes things by itself: the level says Auto, and the switch inside does not say "ask". */
const alone = (r: Rule) => r.level === 'AUTO' && r.control !== 'manual'
const LEVEL: Record<string, string> = { OFF: 'OFF', WATCH: 'OBSERVE', ASK: 'PROPOSE', AUTO: 'AUTO' }
const answer = (path: string, body: Record<string, any> | null): { status: number; body: unknown } => { // eslint-disable-line @typescript-eslint/no-explicit-any
  if (!body) return { status: 200, body: { rule: { id: 'r', enabled: rule.level !== 'OFF', autonomyLevel: rule.level, actions: [{ type, ...(rule.control ? { control: rule.control } : {}) }] } } }
  const what = path.endsWith('/unarchive') ? 'unarchive' : path.endsWith('/scope') ? 'place' : path.endsWith('/mode') ? `mode ${body.mode}` : body.level ? `level ${body.level}` : body.text ? `text ${body.text}` : `switch ${body.actions?.[0]?.control}`
  asked.push(what); if (refuse?.test(what)) return { status: 409, body: { error: 'Not this one, sorry.' } }
  if (what === 'unarchive') return { status: 200, body: { already: false } }
  if (what === 'place') rule = { ...rule, market: body.scopeMarketplace }; else if (body.mode) rule = { ...rule, level: LEVEL[body.mode]! }; else if (body.level) rule = { ...rule, level: body.level }; else rule = { ...rule, control: body.actions?.[0]?.control ?? rule.control, ...(body.text ? { text: body.text } : {}) }
  trace.push(rule); if (lose?.test(what)) throw new TypeError('network')
  return { status: 200, body: path.endsWith('/mode') ? { results: [{ id: 'r', ok: true, before: { mode: 'ASK', belt: null, marked: false } }] } : { ok: true } }
}
beforeEach(() => { vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => { const a = answer(String(url).replace(/^.*\/api\/advertising\//, ''), init?.body ? JSON.parse(String(init.body)) : null); return new Response(JSON.stringify(a.body), { status: a.status }) }) })
afterEach(() => { asked = []; refuse = null; lose = null; trace = []; type = 'bid' })
const start = (o: Partial<Rule> = {}) => { rule = { level: 'PROPOSE', control: 'manual', market: null, text: 'old', ...o } }

const ALL: ScopeValue = { scopeMarketplace: null, scopePortfolioId: null, scopeCampaignId: null, scopeProductId: null }, ITALY: ScopeValue = { ...ALL, scopeMarketplace: 'IT' }
const row = (set: 'OFF' | 'WATCH' | 'ASK' | 'AUTO', id = 'r') => ({ id, name: `Rule ${id}`, kind: 'builder', mode: { set, acts: set, heldBy: null, also: [] }, market: null }) as unknown as BidRuleRow
const change = (id: string) => ({ id, where: 'Rule', what: 'Mode', now: '', next: '' }), place = (was: ScopeValue, next: ScopeValue): WhereChange => ({ id: 'r', name: 'Rule r', was, next, lines: [{ ...change('r#market'), what: 'Market' }, { ...change('r#camps'), what: 'Campaigns' }] })
const pick = (set: Parameters<typeof row>[0], next: Parameters<typeof row>[0]) => [{ row: row(set), next, change: change('r') }]

describe('a new place and a new mode in one look', () => {
  it('up to Auto: the place first; refused or lost, the rule stays on Ask me', async () => {
    for (const no of [() => { refuse = /place/ }, () => { lose = /place/ }]) { start(); no(); const r = await saveModes(bidPage, pick('ASK', 'AUTO'), place(ALL, ITALY)); expect(rule.level).toBe('PROPOSE'); expect(r.results.r).toEqual({ ok: false, words: 'Not sent: “Its new place” has to be saved first', stands: 'old' }); expect(r.results['r#market']!.ok).toBe(false); expect(r.saved).toEqual([]); refuse = null; lose = null }
  })
  it('the way back from Auto: the mode first; its answer lost, the place stays small, and it can be asked again', async () => {
    start(); const r = await saveModes(bidPage, pick('ASK', 'AUTO'), place(ALL, ITALY)); expect(alone(rule)).toBe(true); expect(rule.market).toBe('IT'); trace = []; lose = /level PROPOSE/
    const back = await r.undo!(); expect(rule.market).toBe('IT'); expect(back['r#market']!.words).toBe('Not put back: “Mode” has to go back first'); expect(back.r!.ok).toBe(false)
    lose = null; const again = await r.undo!(); expect(Object.values(again).every((x) => x.ok)).toBe(true); expect(rule).toMatchObject({ level: 'PROPOSE', control: 'manual', market: null }); expect(trace.every((x) => !alone(x) || x.market === 'IT')).toBe(true)
  })
  it('down from Auto with a wider place: the mode first; refused, the place stays small. The way back ends with Auto', async () => {
    start({ level: 'AUTO', control: 'automate', market: 'IT' }); refuse = /level/; const no = await saveModes(bidPage, pick('AUTO', 'ASK'), place(ITALY, ALL)); expect(rule).toMatchObject({ level: 'AUTO', market: 'IT' }); expect(no.undo).toBeNull(); refuse = null; trace = []
    const r = await saveModes(bidPage, pick('AUTO', 'ASK'), place(ITALY, ALL)); expect(rule).toMatchObject({ level: 'PROPOSE', market: null }); await r.undo!(); expect(rule).toMatchObject({ level: 'AUTO', market: 'IT' }); expect(trace.every((x) => !alone(x) || x.market === 'IT')).toBe(true)
  })
  it('the answer of the step up is lost: it may be on Auto, so the way back is there', async () => {
    start(); lose = /level AUTO/; const r = await saveModes(bidPage, pick('ASK', 'AUTO'), place(ALL, ITALY)); expect(r.results.r!.ok).toBe(false); expect(r.undo).not.toBeNull(); lose = null; await r.undo!(); expect(rule).toMatchObject({ level: 'PROPOSE', market: null })
  })
  it('a harvest rule the same; its exact mode of before is never guessed when it was on Auto', async () => {
    type = 'keyword-harvesting'; start({ control: null }); const r = await saveModes(harvestPage, pick('ASK', 'AUTO'), place(ALL, ITALY)); lose = /mode ASK/; await r.undo!(); expect(rule.market).toBe('IT'); lose = null; await r.undo!(); expect(rule).toMatchObject({ level: 'PROPOSE', market: null })
    start({ level: 'AUTO', control: null }); lose = /mode OFF/; const off = await saveModes(harvestPage, pick('AUTO', 'OFF'), null); expect((await off.undo!()).r!.words).toMatch(/^What it was is not known/); expect(rule.level).toBe('OFF')
  })
  it('modes of different rules never wait for each other', async () => {
    start(); refuse = /level PROPOSE/; const r = await saveModes(bidPage, [{ row: row('AUTO', 'a'), next: 'ASK', change: change('a') }, { row: row('ASK', 'b'), next: 'AUTO', change: change('b') }], null); expect([r.results.a!.ok, r.results.b!.ok, r.saved]).toEqual([false, true, ['b']])
  })
})
it('less or more: a rule on Auto that only asks does less on Watch, and more when Auto is picked again', () => {
  const m = (set: string, acts: string) => ({ set, acts }) as Parameters<typeof wayOfPick>[0]
  expect([wayOfPick(m('AUTO', 'ASK'), 'WATCH'), wayOfPick(m('AUTO', 'ASK'), 'AUTO'), wayOfPick(m('WATCH', 'ASK'), 'WATCH'), wayOfPick(m('ASK', 'ASK'), 'AUTO'), wayOfPick(m('AUTO', 'OFF'), 'ASK')]).toEqual(['less', 'more', 'less', 'more', 'less'])
  expect([wayOfScope(ALL, ITALY), wayOfScope(ITALY, ALL), wayOfScope(ITALY, { ...ALL, scopeMarketplace: 'DE' }), wayOfScope(ITALY, ITALY)]).toEqual(['less', 'more', 'both', 'same'])
})

describe('the switch inside of a rule', () => {
  const ways: Array<[string, () => Promise<{ ok: boolean; words?: string }>]> = [['a bid rule', () => saveMode('r', 'WATCH')], ['a budget or placement rule', () => { type = 'budget'; return saveMoney('r', 'WATCH') }]]
  for (const [name, watch] of ways) it(`${name} on Auto that only asks, picked on Watch: it never works alone, whatever is refused or lost`, async () => {
    for (const no of [() => {}, () => { refuse = /level/ }, () => { lose = /level|switch manual/ }, () => { lose = /switch/ }]) { start({ level: 'AUTO', control: 'manual' }); trace = []; refuse = null; lose = null; no(); await watch(); expect(trace.some(alone)).toBe(false) }
    start({ level: 'AUTO', control: 'manual' }); refuse = null; lose = null; expect((await watch()).ok).toBe(true); expect(rule).toMatchObject({ level: 'OBSERVE', control: 'automate' })
    start({ level: 'AUTO', control: 'manual' }); refuse = /switch/; expect(await watch()).toMatchObject({ ok: false, words: expect.stringContaining('may still ask you') })
  })
  it('a budget rule that went from Auto to Off comes back over Ask me', async () => { type = 'budget'; start({ level: 'AUTO', control: 'automate' }); const m = await saveMoney('r', 'OFF'); asked = []; expect(await backMoney('r', m.before!)).toMatchObject({ ok: true }); expect(asked.filter((x) => x.startsWith('level'))).toEqual(['level PROPOSE', 'level AUTO']); refuse = /level AUTO/; start({ level: 'OFF', control: 'automate' }); expect(await backMoney('r', m.before!)).toMatchObject({ ok: false, words: expect.stringMatching(/^It is on Ask me now, not on Auto/) }) })
  it('up to Auto the switch still goes first, and back when the level is refused', async () => { start(); refuse = /level/; await saveMode('r', 'AUTO'); expect(asked).toEqual(['switch automate', 'level AUTO', 'switch manual']); expect(alone(rule)).toBe(false) })
})

describe('a rule on Auto that only asks: "Take back" puts back exactly that', () => {
  const asks = (set: 'AUTO' | 'WATCH' = 'AUTO') => ({ ...row(set), mode: { set, acts: 'ASK', heldBy: { kind: 'manual', label: 'Rule asks first', reason: '' }, also: [], autoLocked: null } }) as unknown as BidRuleRow
  for (const next of ['ASK', 'WATCH', 'OFF', 'AUTO'] as const) it(`picked on ${next} and taken back, it asks again and never works alone, on a bid page and on a budget page`, async () => {
    start({ level: 'AUTO', control: 'manual' }); const r = await saveModes(bidPage, [{ row: asks(), next, change: change('r') }], null); if (next !== 'AUTO') expect(trace.some(alone)).toBe(false); trace = []
    expect(await r.undo!()).toEqual({ r: { ok: true, words: 'Back on Ask me', verb: 'taken back', stands: 'old' } }); expect(rule).toMatchObject({ level: 'AUTO', control: 'manual' }); expect(trace.some(alone)).toBe(false)
    type = 'budget'; start({ level: 'AUTO', control: 'manual' }); const m = await saveMoney('r', next); trace = []; expect((await backMoney('r', m.before!)).ok).toBe(true); expect(rule).toMatchObject({ level: 'AUTO', control: 'manual' }); expect(trace.some(alone)).toBe(false)
  })
  it('one that was on Auto and works alone does so again; one on Watch that asks comes back as it was', async () => {
    start({ level: 'AUTO', control: 'automate' }); const r = await saveModes(bidPage, pick('AUTO', 'OFF'), null); expect((await r.undo!()).r!.words).toBe('Back on Auto'); expect(alone(rule)).toBe(true)
    start({ level: 'OBSERVE', control: 'manual' }); const w = await saveModes(bidPage, [{ row: asks('WATCH'), next: 'WATCH', change: change('r') }], null); expect(rule).toMatchObject({ level: 'OBSERVE', control: 'automate' }); expect((await w.undo!()).r!.words).toBe('Back on Ask me'); expect(rule).toMatchObject({ level: 'OBSERVE', control: 'manual' })
  })
  it('out of the archive it keeps its switch: it comes back on Ask me', async () => { start({ level: 'OFF', control: 'manual' }); expect((await bidPage.write.restore(asks(), { ok: true, body: null })).ok).toBe(true); expect(rule).toMatchObject({ level: 'AUTO', control: 'manual' }); expect(trace.some(alone)).toBe(false) })
  it('the server may refuse the level Auto again: the rule asks as before, so it is back', async () => {
    for (const next of ['ASK', 'WATCH', 'OFF'] as const) {
      type = 'bid'; refuse = null; start({ level: 'AUTO', control: 'manual' }); const r = await saveModes(bidPage, [{ row: asks(), next, change: change('r') }], null); refuse = /level AUTO/; trace = []
      expect((await r.undo!()).r).toEqual({ ok: true, words: 'Back on Ask me', verb: 'taken back', stands: 'old' }); expect(rule.control).toBe('manual'); expect(rule.level).not.toBe('OFF'); expect(trace.some(alone)).toBe(false)
      type = 'budget'; refuse = null; start({ level: 'AUTO', control: 'manual' }); const m = await saveMoney('r', next); refuse = /level AUTO/; expect((await backMoney('r', m.before!)).ok).toBe(true); expect(rule.control).toBe('manual')
    }
  })
  it('a lost answer on the way down is not "back": the rest waits, and it can be pressed again', async () => {
    start({ level: 'PROPOSE', control: 'manual' }); const r = await saveModes(bidPage, pick('ASK', 'AUTO'), place(ALL, ITALY)); expect(alone(rule)).toBe(true); lose = /level PROPOSE/; trace = []
    const b = await r.undo!(); expect(b.r).toMatchObject({ ok: false, words: expect.stringMatching(/^It is on Ask me, but not all is back: /) }); expect(trace.some((x) => alone(x) && x.market === null)).toBe(false)
    lose = null; expect((await r.undo!()).r).toMatchObject({ ok: true, words: 'Back on Ask me' }); expect(rule).toMatchObject({ level: 'PROPOSE', control: 'manual', market: null })
  })
  it('a part of the way back is refused: it says where it stands', async () => { start({ level: 'AUTO', control: 'automate' }); const r = await saveModes(bidPage, pick('AUTO', 'OFF'), null); refuse = /level AUTO/; expect((await r.undo!()).r!.words).toBe('It is on Ask me now, not on Auto: Not this one, sorry.') })
})

describe('the maker: a rule with new content and another mode', () => {
  const send: Send = async (_method, path, body) => { const a = answer(path, body as Record<string, unknown>); return { ok: a.status < 400, status: a.status, body: a.body } }
  const save = (o: Partial<Parameters<typeof saveRule>[1]>) => saveRule(send, { kind: 'bid', id: 'r', body: { text: 'new' }, mode: 'OFF', was: 'AUTO', ...o })
  it('down: the mode first. Refused or lost, the new content never works alone', async () => {
    for (const no of [() => { refuse = /level/ }, () => { lose = /level/ }]) { start({ level: 'AUTO', control: 'automate' }); refuse = null; lose = null; trace = []; no(); const out = await save({}); expect(trace.some((r) => alone(r) && r.text === 'new')).toBe(false); expect(out).toMatchObject({ saved: false }); expect(asked.at(-1)).toMatch(/^level/) }
    start({ level: 'AUTO', control: 'automate' }); refuse = /level/; lose = null; expect(await save({})).toMatchObject({ mode: 'AUTO', saved: false, notice: { title: 'Nothing is saved: the rule is still on Auto', text: expect.stringContaining('Not this one, sorry.') } })
  })
  it('down, and the content is refused: it says that the mode is saved and the rest not', async () => { start({ level: 'AUTO', control: 'automate' }); refuse = /text/; expect(await save({ mode: 'WATCH' })).toMatchObject({ mode: 'WATCH', saved: false, notice: { kind: 'refused', title: 'The rule is on Watch now, but your other changes were not saved' } }); expect(rule).toMatchObject({ level: 'OBSERVE', text: 'old' }) })
  it('up: the content first, then the mode, as before', async () => { start(); await save({ mode: 'AUTO', was: 'ASK' }); expect(asked).toEqual(['text new', 'level AUTO']) })
})
it('what is smaller goes first, a step up last, and the way back turns it round', async () => {
  const went: string[] = [], line = (id: string, way: WayLine['way'], step?: true): WayLine => ({ way, ...(step ? { step } : {}), change: change(id), save: async () => { went.push(id); return null }, back: async () => { went.push(id); return null } })
  const lines = inOrder([line('up', 'more', true), line('wide', 'more'), line('small', 'less'), line('other', 'both')]); await runLines(lines, 'save'); await runLines(lines, 'back'); expect(went).toEqual(['small', 'other', 'wide', 'up', 'up', 'wide', 'other', 'small'])
})

describe('what the window says at the end is what stands at the server, counted from the answers', () => {
  const says = async (from: Partial<Rule>, p: ReturnType<typeof pick>, w: WhereChange | null, before: () => void, undo?: () => void) => {
    start(from); before(); const r = await saveModes(bidPage, p, w), lines = [...(w?.lines ?? []), ...p.map((x) => x.change)]; let results = r.results
    if (undo) { undo(); results = afterBack(results, await r.undo!()) }
    return rulesStand(lines, results, new Set(w?.lines.map((l) => l.id)))?.line
  }
  const on = (set: Parameters<typeof row>[0], next: Parameters<typeof row>[0]) => pick(set, next).map((x) => ({ ...x, change: { ...x.change, now: WORD[set], next: WORD[next] } }))
  const WORD = { OFF: 'Off', WATCH: 'Watch', ASK: 'Ask me', AUTO: 'Auto' }
  it('Watch is saved, the place is refused, and "Take back" is refused too: the rule is on Watch', async () => {
    expect(await says({}, on('ASK', 'WATCH'), place(ALL, ITALY), () => { refuse = /place/ }, () => { refuse = /.*/ })).toBe('The rule is on Watch now. Its place is as before.'); expect(rule).toMatchObject({ level: 'OBSERVE', market: null })
  })
  it('before "Take back", after a good one, and after a lost one', async () => {
    expect(await says({}, on('ASK', 'WATCH'), place(ALL, ITALY), () => { refuse = /place/ })).toBe('The rule is on Watch now. Its place is as before.')
    refuse = null; expect(await says({}, on('ASK', 'WATCH'), place(ALL, ITALY), () => { refuse = /place/ }, () => { refuse = null })).toBe('The rule is on Ask me, as before. Its place is as before.'); expect(rule).toMatchObject({ level: 'PROPOSE', control: 'manual' })
    expect(await says({}, on('ASK', 'WATCH'), place(ALL, ITALY), () => { refuse = /place/ }, () => { refuse = null; lose = /.*/ })).toMatch(/^No clear answer came, so nobody knows how the rule runs now. Its place is as before.$/)
  })
  it('the way back stops in the middle: the line says the mode in between', async () => { expect(await says({ level: 'AUTO', control: 'automate' }, on('AUTO', 'OFF'), null, () => {}, () => { refuse = /level AUTO/ })).toBe('The rule is on Ask me now.'); expect(rule.level).toBe('PROPOSE') })
  it('its place is wider now and the mode was refused', async () => { expect(await says({}, on('ASK', 'AUTO'), place(ALL, ITALY), () => { refuse = /level/ })).toBe('The rule is on Ask me, as before. It works in its new place now.') })
  it('many rules are counted', () => {
    const c = (id: string) => ({ ...change(id), where: id, now: 'Ask me', next: 'Watch' }), lines = ['a', 'b', 'c', 'd'].map(c)
    expect(rulesStand(lines, { a: { ok: true, words: '', stands: 'new' }, b: { ok: false, words: '', stands: 'old' }, c: { ok: false, words: '', stands: 'new' }, d: { ok: false, words: '', stands: 'unknown' } })?.line).toBe('2 rules have their new mode, 1 is as before, and of 1 nobody knows: no clear answer came.')
    expect(rulesStand(lines, Object.fromEntries(lines.map((l) => [l.id, { ok: true, words: '', stands: 'new' as const }])))).toBeUndefined()
  })
  it('any other look: only when a way back was refused, else counting says it', () => {
    const lines = ['a', 'b'].map(change), ok = { ok: true, words: '' }, no = { ok: false, words: 'No' }
    expect(linesStand(lines, { a: ok, b: no })).toBeUndefined(); expect(linesStand(lines, afterBack({ a: ok, b: no }, { a: { ...ok, verb: 'undone' } }))).toBeUndefined()
    expect(linesStand(lines, afterBack({ a: ok, b: no }, { a: { ...no, verb: 'undone' } }))).toEqual({ line: '1 change stands now, 1 is as before.', tone: 'warning' }); expect(linesStand(lines, afterBack({ a: ok, b: ok }, { a: no, b: { ...no, stands: 'unknown' } }))!.line).toBe('1 change stands now, and of 1 nobody knows: no clear answer came.')
  })
})
