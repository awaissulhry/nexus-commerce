/**
 * A stored rule that is opened and saved without a change goes back exactly as the page before this one sent it, and a new
 * rule with the same choices is the same rule. The bodies were caught in a browser from that page (`__fixtures__`).
 */
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { RULE_KINDS } from '@nexus/shared/ads-rule-maker'
import { bodyOf, beltOf, draftOf, newDraft, partsOf, sameDraft, templateOf, withTemplate, withTerms, type DraftGroup, type RuleDraft, type StoredAnswer } from './draft'
import { KINDS, type RuleKind } from './kinds'
import { CHANGE_NEEDS_MONEY } from '../../_shared/whole'
import { modeToSend } from './mode'
import { holdOf, numberProblems, wrongCount } from './problems'

interface Sent { m: string; u: string; body: Record<string, unknown> }
const saved = JSON.parse(readFileSync(new URL('./__fixtures__/rules.json', import.meta.url), 'utf8')) as {
  edit: Array<{ kind: RuleKind; answer: StoredAnswer; held: boolean; sent: Sent[] }>
  create: Array<{ kind: RuleKind; sent: Sent[] }>
}
/** As it travels: a key without a value is not sent. */
const wire = (v: unknown) => JSON.parse(JSON.stringify(v))
const hold = (d: RuleDraft) => holdOf(d, { out: 0, noNumbers: false, noSource: [] })
const stored = (id: string) => saved.edit.find((e) => e.answer.rule.id === id)!

describe('a stored rule, opened and saved without a change', () => {
  for (const e of saved.edit.filter((x) => !x.held)) {
    it(`${e.answer.rule.id}: the same body as before, and no request for a mode`, () => {
      const d = draftOf(e.kind, e.answer)
      expect(e.sent).toHaveLength(1)
      expect(wire(bodyOf(d))).toEqual(e.sent[0].body)
      expect(modeToSend(d.mode, d.was!.mode)).toBeNull()
      expect([hold(d), wrongCount(d)]).toEqual([null, 0])
    })
  }
  it('covers every kind, a rule Nexus made and a rule without a time', () => {
    const here = new Set(saved.edit.map((e) => e.kind))
    expect([...RULE_KINDS].filter((k) => !here.has(k))).toEqual([])
    expect(draftOf('bid', stored('mk-engine').answer).closed?.level).toBe('criteria')
    expect(draftOf('bid', stored('mk-engine-closed').answer).closed?.level).toBe('meta')
    const tick = draftOf('bid', stored('mk-old-tick').answer)
    expect(tick.openedOnTick).toBe(true)
    expect((bodyOf(tick).actions as Array<{ schedule: object }>)[0].schedule).not.toHaveProperty('frequency')
  })
  it('a rule that is kept by a list of campaigns could not be saved before, and cannot now', () => {
    const e = stored('mk-list')
    expect(e.held).toBe(true)
    expect(hold(draftOf(e.kind, e.answer))).toMatch(/list of campaigns/)
  })
  it('an old rule with numbers in place of text opens (the page before this one broke on it)', () => {
    const d = draftOf('bid', { rule: { id: 'x', conditions: [{ conditions: [{ metric: 'ACOS', op: 'gt', value: 40 }], action: { op: 'decPct', value: 15 } }], actions: [{ type: 'bid', campaigns: [{ id: 'c' }] }] } })
    expect(bodyOf(d).conditions).toEqual([expect.objectContaining({ conditions: [{ metric: 'ACOS', op: 'gt', value: '40' }], action: { op: 'decPct', value: '15' } })])
  })
})

describe('a new rule', () => {
  for (const { kind, sent } of saved.create) {
    it(`${kind}: the same choices make the same rule`, () => {
      const [post, level] = sent, a = (post.body.actions as Array<Record<string, any>>)[0], c = post.body.conditions as Array<Record<string, any>>
      const d = newDraft(kind)
      d.name = 'Made today'
      // What this page starts with another way is set here to what the page before it had: midnight, and the parts of its first ready rule.
      expect(d.rhythm.time).toBe('06:00')
      d.rhythm.time = '00:00'
      if (kind === 'placement') d.parts[0].checks = d.parts[0].checks.map(({ scope: _place, ...rest }) => rest)
      if (kind === 'keyword-tracker') { expect(d.parts[0].checks[1]).toMatchObject({ metric: 'ACOS' }); d.parts[0].checks = [d.parts[0].checks[0]]; d.parts[0].op = c[0].action.op; d.parts[0].value = c[0].action.value }
      if (a.campaigns) d.campaigns = a.campaigns
      if (KINDS[kind].groups) d.paths[0].groups = a.mappings[0].groups.map((g: DraftGroup) => ({ ...g, paused: false }))
      if (kind === 'bid') { expect(d.numbers.high).toBe(''); d.numbers.high = String(a.bidCeiling) }
      expect(wire(bodyOf(d))).toEqual(post.body)
      // Both start on "Ask me": the same request after the save.
      expect(modeToSend(d.mode, null)).toBe('ASK')
      expect(level.body).toEqual(kind === 'keyword-harvesting' ? { ids: ['new-rule'], mode: 'ASK' } : { level: 'PROPOSE' })
    })
  }
  it('starts with a name to write, places to add, and the first ready rule of its kind', () => {
    for (const kind of RULE_KINDS) {
      const d = newDraft(kind, 'IT')
      expect([d.name, d.market, d.mode, d.campaigns, d.parts[0].checks.map((c) => c.value !== '').includes(false)]).toEqual(['', 'IT', 'ASK', [], false])
      expect(hold(d)).toBe(`Add a name and ${KINDS[kind].groups ? 'an ad group' : 'a campaign'} first`)
      expect(wrongCount(d)).toBe(0)
      expect(bodyOf(d)).toMatchObject({ scopeMarketplace: 'IT', maxDailyAdSpendCentsEur: 10000, maxExecutionsPerDay: 10 })
    }
  })
  it('every ready rule can be saved as it stands', () => {
    for (const kind of RULE_KINDS) for (const s of KINDS[kind].starters) expect([s.name, wrongCount({ ...newDraft(kind), parts: partsOf(s) })]).toEqual([s.name, 0])
  })
})

describe('the parts of a save that move', () => {
  const open = (id: string, level: string, belt: string) => { const e = stored(id); return draftOf(e.kind, { rule: { ...e.answer.rule, enabled: level !== 'OFF', autonomyLevel: level, actions: [{ ...(e.answer.rule.actions as object[])[0], control: belt }] } }) }
  it('whose turn it is moves only with the mode', () => {
    const auto = open('mk-bid', 'AUTO', 'automate')
    expect([auto.mode, beltOf(auto)]).toEqual(['AUTO', 'automate'])
    expect(beltOf({ ...auto, mode: 'ASK' })).toBe('manual')
    // A rule on Auto that still asks is "Ask me", and saving it does not take its hand off.
    const asks = open('mk-bid', 'AUTO', 'manual')
    expect([asks.mode, beltOf(asks)]).toEqual(['ASK', 'manual'])
    expect(beltOf(open('mk-bid', 'OFF', 'automate'))).toBe('automate')
    // Watch must watch: 'manual' would ask at any level.
    expect(beltOf({ mode: 'WATCH', was: null })).toBe('automate')
    expect(beltOf({ mode: 'OFF', was: null })).toBe('manual')
  })
  it('a decimal comma is read, and a number that cannot be read holds the save instead of leaving as nothing', () => {
    const d = draftOf('budget', stored('mk-budget').answer)
    d.numbers.spend = '12,50'
    expect(bodyOf(d).maxDailyAdSpendCentsEur).toBe(1250)
    d.numbers.spend = '1o'
    expect([bodyOf(d).maxDailyAdSpendCentsEur, Object.keys(numberProblems(d)), hold(d)]).toEqual([undefined, ['spend'], 'Repair 1 number first'])
  })
  it('a money limit that was taken out holds the save with that reason: the start value of a new rule never stands in for it', () => {
    const { answer } = stored('mk-budget'), free = { out: 0, noNumbers: false, noSource: [] }, { maxDailyAdSpendCentsEur: _taken, ...rule } = { ...answer.rule, maxDailyAdSpendCentsEur: 4_321 }
    const seen = draftOf('budget', { ...answer, rule: { ...rule, maxDailyAdSpendCentsEur: 4_321 } }), blind = draftOf('budget', { ...answer, rule })
    expect([seen.numbers.spend, holdOf(seen, free)]).toEqual(['43.21', null])
    expect([blind.numbers.spend, holdOf(blind, free), 'maxDailyAdSpendCentsEur' in wire(bodyOf(blind))]).toEqual(['', CHANGE_NEEDS_MONEY, false])
    // No limit at all is not the same: the field shows the start value of a new rule, as before.
    expect(draftOf('budget', { ...answer, rule: { ...rule, maxDailyAdSpendCentsEur: null } }).numbers.spend).toBe('100.00')
  })
  it('all markets is sent as nothing chosen, so that a rule can become wider again', () => {
    const d = draftOf('bid', stored('mk-bid').answer)
    expect(bodyOf({ ...d, market: '' }).scopeMarketplace).toBeNull()
    const closed = draftOf('bid', stored('mk-engine').answer)
    expect(bodyOf(closed)).not.toHaveProperty('scopeMarketplace')
    expect(bodyOf({ ...closed, market: '' }).scopeMarketplace).toBeNull()
  })
  it('a rule Nexus made is never sent its action, whatever is on the page', () => {
    const d = draftOf('bid', stored('mk-engine').answer)
    expect(bodyOf({ ...d, campaigns: [{ id: 'c', name: 'c', marketplace: null, adProduct: 'SP', targetingType: 'MANUAL', dailyBudget: 1 }], mode: 'OFF' })).not.toHaveProperty('actions')
    expect(bodyOf(draftOf('bid', stored('mk-engine-closed').answer))).not.toHaveProperty('conditions')
  })
  it('the words of one list never move the words of the other', () => {
    const terms = [{ term: 'jacket', op: 'contains' }, { term: 'kids', op: 'not' }, { term: 'coat', op: 'contains' }]
    expect(withTerms(terms, 'contains', ['coat', 'boot'])).toEqual([{ term: 'kids', op: 'not' }, { term: 'coat', op: 'contains' }, { term: 'boot', op: 'contains' }])
    expect(withTerms(terms, 'not', ['kids'])).toEqual(terms)
  })
  it('the same rule is "not changed", and any change is one', () => {
    const e = stored('mk-harvest'), a = draftOf(e.kind, e.answer), b = draftOf(e.kind, e.answer)
    expect(sameDraft(a, b)).toBe(true)
    for (const c of [{ ...b, mode: 'ASK' as const }, { ...b, name: 'x' }, { ...b, numbers: { ...b.numbers, things: '1o' } }, { ...b, paths: b.paths.slice(1) }]) expect(sameDraft(a, c)).toBe(false)
  })
})

describe('templates', () => {
  it('keep the checks, the place, the days, the limits and the time; the campaigns and the mode stay', () => {
    for (const id of ['mk-bid', 'mk-budget', 'mk-placement', 'mk-harvest', 'mk-negative', 'mk-share', 'mk-search']) {
      const e = stored(id), from = draftOf(e.kind, e.answer)
      const to = withTemplate({ ...newDraft(e.kind, 'IT'), name: 'New' }, wire(templateOf(from)))
      expect([id, bodyOf(to).conditions]).toEqual([id, bodyOf(from).conditions])
      expect([to.days, to.rhythm, to.numbers]).toEqual([from.days, from.rhythm, from.numbers])
      expect([to.name, to.mode, to.campaigns, to.paths[0].groups]).toEqual(['New', 'ASK', [], []])
    }
  })
  it('one of the page before this has no limits in it: then the limits of the rule stay', () => {
    const to = withTemplate(newDraft('placement'), { windowDays: 30, conditions: [{ conditions: [{ metric: 'ACOS', op: 'lte', value: '25' }], action: { op: 'set', value: '25', placeTarget: 'pdp' } }], schedule: { frequency: 'Weekly', time: '14:00', timezone: 'utc' } })
    expect([to.days, to.parts[0].place, to.numbers.high, to.rhythm.frequency, to.rhythm.time]).toEqual(['30', 'pdp', '900', 'Weekly', '14:00'])
  })
})
