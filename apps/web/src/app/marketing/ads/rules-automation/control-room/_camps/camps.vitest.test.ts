import { describe, expect, it } from 'vitest'
import { ADS_MANAGER_KINDS, ADS_MANAGER_SETTERS, ADS_MANAGER_STATUSES } from '@nexus/shared/ads-manager'
import type { Line } from '../../../campaigns/_manager/changes'
import type { Outcome } from '../../../campaigns/_manager/send'
import { ALONE_ASK, ALONE_LIST } from '../_room/address'
import { acosOf, backCamps, campsOf, edit, editMany, faultOf, faultsIn, groupsOf, hasGap, helpersOf, helpsOf, inGroup, mapOf, movedOf, retidy, sendCamps, stepsOf, sumOf, type Camp, type CampStep, type Edit } from './camps'

const who = (kind: string, name: string | null = null, id: string | null = null) => ({ kind, name, id, also: [] })
const line = (id: string, o: Record<string, unknown> = {}, s: Record<string, unknown> = {}): Line => ({
  key: `amazon|${id}`, id, channel: 'AMAZON', market: 'IT', place: 'amazon-IT', currency: 'EUR', name: `Lamp ${id}`, status: 'on', kind: 'sp_manual', access: { mayWrite: 'yes', why: null }, setBy: who('nobody'), low: null, portfolio: { id: 'p1', name: 'Lamps' }, products: { count: 1, first: [{ id: 'x', name: 'Desk lamp' }] },
  settings: { budgetCents: 1000, minBidCents: 5, maxBidCents: 150, minBudgetCents: null, maxBudgetCents: null, targetAcosPct: 25, ...s }, delivery: { shop: 'shows' }, auto: { rules: [{ id: 'r1', name: 'Rule one' }], locks: [], budgetSetBy: who('nobody'), ebay: null }, ...o,
}) as unknown as Line
const camp = (l: Line, o: Partial<Camp> = {}): Camp => ({ ...campsOf([l], null, () => ['b1'])[0]!, ...o }), rules = new Map([['b1', { name: 'Feed', level: 'PROPOSE' }], ['b2', { name: 'Trim', level: 'AUTO' }]])
const a = camp(line('a')), sent = (c: Camp, e: Parameters<typeof edit>[2]) => stepsOf([c], edit({}, c, e), rules).map((s) => [s.what, s.now, s.next, s.req.path.replace('/api/advertising/', ''), s.req.body, !!s.raise])

describe('a row', () => {
  it('hidden is not "none": who may not see money gets no limit told, and no filter that counts one as missing', () => {
    const gone = Object.fromEntries(Object.entries(line('h').settings!).filter(([k]) => !/Cents$|Pct$/.test(k))), h = camp({ ...line('h'), settings: gone } as Line), none = camp(line('n', {}, { minBidCents: null, maxBidCents: null, targetAcosPct: null }))
    expect([h.hidden, none.hidden, a.hidden]).toEqual([true, false, false]); expect([hasGap(h, 'both'), hasGap(none, 'both')]).toEqual([false, true])
  })
  it('counts who works there once, and a person or the shop is no helper', () => { expect(helpersOf(line('a', { setBy: { ...who('plan', 'Office hours', 'g1'), also: [who('rule', 'Rule one', 'r1'), who('person')] } }))).toEqual(['Rule one', 'Office hours']); expect(helpersOf(line('a', { auto: { rules: [], locks: [], budgetSetBy: who('person'), ebay: null } }))).toEqual([]) })
  it('joins the own limit and the lock; what was not read is not "none"', () => { const [c] = campsOf([line('a', { auto: { rules: [], locks: ['budget'], budgetSetBy: who('nobody'), ebay: null } })], { own: { a: 2 }, locks: { a: { by: 'Bea', at: null, note: 'agreed' } } }, null); expect(c).toMatchObject({ own: 2, locks: { bids: false, places: false, budget: true }, lock: { by: 'Bea' }, rules: null }) })
})
describe('the draft', () => {
  it('what is the same as now is no change; one only to read takes none', () => { expect(edit({}, a, { hi: 150, target: 25, locks: { bids: false }, rules: { b1: true } })).toEqual({}); expect(edit({}, a, { hi: 200 })).toEqual({ [a.id]: { hi: 200 } }); expect(edit(edit({}, a, { hi: 200 }), a, { hi: 150 })).toEqual({}); expect(edit({}, { ...a, held: 'only read' }, { hi: 200 })).toEqual({}) })
  it('for many, eBay takes only what it has', () => { const e = camp(line('e', { channel: 'EBAY', key: 'ebay|e', kind: 'ebay_general' })); expect(editMany({}, [a, e], { hi: 200, may: false })).toEqual({ [a.id]: { hi: 200, may: false }, [e.id]: { may: false } }) })
  it('after a new reading the saved part leaves and the refused one stays', () => expect(retidy({ [a.id]: { hi: 200, may: false }, gone: { hi: 1 } }, [{ ...a, hi: 200 }])).toEqual({ [a.id]: { may: false } }))
  it('a wrong number is named, a stored one is not judged', () => { const f = (e: object, k: Parameters<typeof faultOf>[1]) => faultOf(a, k, { [a.id]: e }); expect([f({ lo: 200 }, 'lo'), f({ hi: Number.NaN }, 'hi'), f({ target: 900 }, 'target'), f({ own: 20 }, 'own'), f({ hi: 1 }, 'hi'), f({ hi: null }, 'hi'), f({}, 'lo')]).toEqual(['The lowest is over the highest', 'Type a number', 'From 1% to 300%', 'From 1 to 10 times', 'At least €0.02', null, null]); expect(faultsIn([a], { [a.id]: { lo: 200 } })).toHaveLength(1) })
})
describe('what is sent', () => {
  it('each number to its own setting, only the bound that was changed, and a wider one is "more"', () => {
    expect(sent(a, { hi: 200 })).toEqual([['Highest bid', '€1.50', '€2.00', 'campaigns/a/guardrails', { maxBidCents: 200 }, true]]); expect(sent(a, { hi: 100, lo: 2 }).map((x) => [x[0], x[5]])).toEqual([['Lowest bid', true], ['Highest bid', false]]); expect(sent(a, { hi: null })[0]![5]).toBe(true); expect(sent(a, { bmax: 4000 })[0]).toEqual(['Highest budget', 'None', '€40.00', 'campaigns/a/guardrails', { maxBudgetCents: 4000 }, false])
    expect(sent(a, { own: 2 })).toEqual([['Limit for your own bids', 'Off', '2 ×', 'campaigns/a/cpc-ceiling', { enabled: true, multiple: 2 }, false]]); expect(sent({ ...a, own: 2 }, { own: null })[0]!.slice(1, 5)).toEqual(['2 ×', 'Off', 'campaigns/a/cpc-ceiling', { enabled: false }])
    expect(sent(a, { target: 30 })[0]!.slice(0, 5)).toEqual(['Target ACoS', '25%', '30%', 'campaigns/a/automation', { targetAcos: 0.3 }])
  })
  it('locks: only the parts that moved, with the note; opening one is "more"', () => { expect(sent(a, { locks: { budget: true }, note: 'agreed' })).toEqual([['Locked parts', 'Nothing', 'Budget', 'campaigns/a/pins', { pinBudget: true, pinNote: 'agreed' }, false]]); expect(sent({ ...a, locks: { ...a.locks, bids: true } }, { locks: { bids: false } })[0]).toEqual(['Locked parts', 'Bids', 'Nothing', 'campaigns/a/pins', { pinBids: false }, true]) })
  it('budget rules keep the others, and one on Auto is "more"', () => { const [s] = sent(a, { rules: { b2: true } }); expect(s!.slice(3)).toEqual(['campaign-rule-assignments/bulk', { kind: 'budget', changes: [{ campaignId: 'a', ruleIds: ['b1', 'b2'] }] }, true]) })
  it('closing it for Nexus goes first, opening it goes last', () => { expect(sent(a, { may: false, hi: 200 }).map((x) => x[0])).toEqual(['Nexus may change it', 'Highest bid']); expect(sent({ ...a, may: false, line: line('a', { access: { mayWrite: 'only_you', why: null } }) }, { may: true, hi: 100 }).map((x) => x[0])).toEqual(['Highest bid', 'Nexus may change it']) })
  it('closing one whose bids are held low gives the old bids back first', () => { const c = camp(line('a', { status: 'sleeping', low: { since: '2026-05-01T00:00:00Z', by: { kind: 'plan', name: 'Night' }, floorCents: 2 } })), steps = stepsOf([c], edit({}, c, { may: false }), rules); expect(steps.map((s) => s.what)).toEqual(['Low bids', 'Nexus may change it']); expect(steps[1]!.after).toBe(steps[0]!.id) })
  it('Nexus stays out of a campaign when a limit of it was refused; the other campaigns go on', async () => {
    const step = (camp_: string, id: string, last?: true) => ({ id, camp: camp_, kind: 'limits', line: a.line, now: '', next: '', to: 'nexus', req: { method: 'PATCH', path: '', body: {} }, ...(last ? { last } : {}) }) as CampStep, went: string[] = []
    const out = await sendCamps([step('a', 'a1'), step('a', 'a2', true), step('b', 'b1'), step('b', 'b2', true)], async (s) => s.map((x): Outcome => { went.push(x.id); return { step: x, state: x.id === 'a1' ? 'refused' : 'saved' } }))
    expect(went).toEqual(['a1', 'b1', 'b2']); expect(out.map((o) => [o.step.id, o.state])).toEqual([['a1', 'refused'], ['a2', 'refused'], ['b1', 'saved'], ['b2', 'saved']]); expect(out[1]!.why).toMatch(/^Not sent/)
  })
  it('a rule on Auto and a start wait for the limits of their campaign too; a dearer goal and a wider own limit are "more"', () => {
    const last = (c: Camp, e: Edit) => stepsOf([c], { [c.id]: e }, rules).filter((s) => s.last).map((s) => s.what)
    expect(last(a, { rules: { b2: true }, bmax: 4000 })).toEqual(['Budget rules']); expect(last(camp(line('p', { status: 'paused' })), { status: 'on', hi: 100 })).toEqual(['Status']); expect(last(a, { rules: { b1: false } })).toEqual([])
    const more = (c: Camp, e: Edit) => sent(c, e).map((s) => s[5]); expect([more(a, { target: 30 }), more(a, { target: null }), more(a, { target: 20 }), more({ ...a, own: 2 }, { own: 3 }), more({ ...a, own: 2 }, { own: null }), more({ ...a, own: 2 }, { own: 1 })]).toEqual([[true], [true], [false], [true], [true], [false]])
  })
  it('the way back: Nexus is closed out first, and only then the limits go; closed before, it is let in last', async () => {
    const out = (camp_: string, id: string, o: object = {}) => ({ step: { id, camp: camp_, kind: 'limits', line: a.line, now: '', next: '', to: 'nexus', req: { method: 'PATCH', path: '', body: {} }, ...o }, state: 'saved' }) as Outcome
    const run = async (list: Outcome[], no: string[] = []) => { const asked: string[][] = [], r = await backCamps(list, async (o) => { asked.push(o.map((x) => x.step.id)); return o.map((x) => (no.includes(x.step.id) ? { ...x, why: 'No' } : { ...x, state: 'back' as const })) }); return { asked, states: r.map((x) => `${x.step.id} ${x.state}`) } }
    const opened = [out('a', 'hi'), out('a', 'may', { last: true }), out('b', 'lo')], closed = [out('c', 'may', { shuts: true }), out('c', 'hi')]
    expect(await run(opened)).toEqual({ asked: [['may'], ['hi', 'lo']], states: ['hi back', 'may back', 'lo back'] }); expect(await run(opened, ['may'])).toEqual({ asked: [['may'], ['lo']], states: ['hi refused', 'may refused', 'lo back'] })
    expect(await run(closed)).toEqual({ asked: [['hi'], ['may']], states: ['may back', 'hi back'] }); expect(await run(closed, ['hi'])).toEqual({ asked: [['hi']], states: ['may refused', 'hi refused'] })
    // The answer of the opening was lost: it may stand there, so it is asked to go back before its limits do.
    expect((await run([out('a', 'hi'), { ...out('a', 'may', { last: true }), state: 'failed' }])).asked).toEqual([['may'], ['hi']])
  })
})
it('what somebody else changed since is said, only for what the draft touches', () => { const d = { [a.id]: { hi: 200 } }; expect(movedOf([a], [{ ...a, hi: 140, lo: 9 }], d)).toEqual(['Lamp a, highest bid: it was €1.50, now it is €1.40']); expect(movedOf([a], [a], d)).toEqual([]); expect(movedOf([a], [], d)).toEqual(['Lamp a is not in this list any more']) })
describe('what to look at, and the groups', () => {
  const none = camp(line('n', { auto: { rules: [], locks: [], budgetSetBy: who('nobody'), ebay: null }, portfolio: null }, { minBidCents: null, maxBidCents: null }))
  it('no limit; held low', () => { expect([hasGap(none, 'both'), hasGap(a, 'both'), hasGap(a, 'hi'), hasGap(none, 'low')]).toEqual([true, false, false, false]) })
  it('🔴 nobody sets the bids: the filter keeps the lines that the number on top asks the server for', () => {
    // The question of the number, answered as the server does: each word is a list (its own filter against the real lines: advertising-manager.routes.vitest.test.ts).
    const every = ADS_MANAGER_KINDS.flatMap((kind) => ADS_MANAGER_STATUSES.flatMap((status) => ADS_MANAGER_SETTERS.map((k) => line(`${kind}-${status}-${k}`, { kind, status, setBy: who(k) }))))
    const inAsk = (word: 'status' | 'who' | 'kind', v: string) => ALONE_ASK[word]!.split(',').includes(v), number = every.filter((l) => inAsk('status', l.status) && inAsk('who', l.setBy!.kind) && inAsk('kind', l.kind)).map((l) => l.id)
    expect(number.length).toBeGreaterThan(0); expect(campsOf(every, null, null).filter((c) => hasGap(c, ALONE_LIST.gap)).map((c) => c.line.id)).toEqual(number)
    // A rule that reaches it and only watches sets nothing ("a" has one); a plan for all campaigns does.
    expect([hasGap(a, 'none'), hasGap(camp(line('p', { setBy: who('plan', 'Office', 'g') })), 'none'), hasGap(camp(line('e', { status: 'paused' })), 'none')]).toEqual([true, false, false])
  })
  it('eBay has no portfolios: its campaigns stand together under its name, apart from those of Amazon without one', () => { const e = { ...camp(line('e', { channel: 'EBAY', portfolio: null })), ebay: true }, g = groupsOf([none, e], 'portfolio', (m) => m); expect(g.map((x) => x.name).sort()).toEqual(['No portfolio', 'eBay campaigns']); expect([inGroup(e, 'portfolio', 'ebay'), inGroup(none, 'portfolio', 'ebay')]).toEqual([true, false]) })
  it('by portfolio, product and market, the biggest first', () => { const g = groupsOf([a, camp(line('b')), none], 'portfolio', (m) => m); expect(g.map((x) => [x.name, x.n, x.none, x.limits])).toEqual([['Lamps', 2, 2, 2], ['No portfolio', 1, 1, 0]]); expect(g[0]!.budgets).toEqual([{ currency: 'EUR', cents: 2000 }]); expect(groupsOf([a], 'market', () => 'Italy')[0]!.name).toBe('Amazon Italy'); expect(inGroup(a, 'product', 'x')).toBe(true); expect(inGroup(none, 'portfolio', '-')).toBe(true) })
})
describe('the map', () => {
  const n = (spendCents: number | null, salesCents = 0) => ({ spendCents, salesCents, orders: 1, clicks: 10, views: 100 })
  it('who helps: the highest step that reaches it now; closed for Nexus is nobody', () => { const step = new Map([['rule:r1', 'ASK' as const]]); expect(helpsOf(a, step)).toBe('ASK'); expect(helpsOf(a, new Map())).toBe('OFF'); expect(helpsOf({ ...a, may: false }, step)).toBe('OFF'); expect(helpsOf(camp(line('p', { setBy: who('plan', 'Office', 'g') })), new Map())).toBe('AUTO') })
  it('the markets by money, each with its portfolios; two currencies are never one ACoS', () => {
    const m = mapOf([camp(line('a', { numbers: n(1000, 5000) })), camp(line('b', { numbers: n(500, 0), portfolio: null })), camp(line('c', { market: 'UK', currency: 'GBP', numbers: n(9000, 90000) }))], (x) => x); expect(m.map((x) => [x.name, x.sum.spendCents, x.boxes.map((b) => b.name)])).toEqual([['Amazon UK', 9000, ['Lamps']], ['Amazon IT', 1500, ['Lamps', 'No portfolio']]])
    expect(acosOf(m[1]!.boxes[0]!.sum)).toBe(20); expect(acosOf(sumOf(m.flatMap((x) => x.camps)))).toBeNull(); expect(sumOf([camp(line('z', { numbers: n(null) }))]).unread).toBe(1)
  })
})
