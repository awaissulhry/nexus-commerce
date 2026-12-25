/** The Super Wizard: the cut, what stays in a line, what is sent. Made-up names. */
import { describe, expect, it } from 'vitest'
import { DEFAULT_CUSTOM_NAME_TOKENS, generateCampaignRows } from '@nexus/shared/ads-sp-wizard'
import { bidBy, brainPlan, brainStops, cuts, newName, partsName, startBrain, withLines, wizardBody, wizardNumbers, wizardPlans, wizardStart, wizardStops, type WizardForm } from './wizard'

const p = { id: 'p', name: 'Alfa', sku: 'A-1', asin: 'B0A', imageUrl: null, parentId: null, stock: 1 }
const form = (o: Partial<WizardForm> = {}): WizardForm => ({ ...wizardStart(), structure: 'standard', market: 'DE', group: 'Alfa', products: [p], bid: '0.40', day: '4', ...o })
describe('how the campaigns are cut', () => {
  it('5, 11, and the person’s own: each kind once, each match of a group once', () => {
    expect(wizardPlans(form())).toHaveLength(5); expect(wizardPlans(form({ structure: 'advanced' }))).toHaveLength(11)
    const own = form({ structure: 'custom', groups: [{ id: 'a', name: 'My brand', matches: ['EXACT'], words: ['alfa'] }, { id: 'b', name: 'Season', matches: ['PHRASE', 'BROAD'], words: [] }, { id: 'c', name: 'Nothing', matches: [], words: ['x'] }] })
    expect(wizardPlans(own).map((x) => x.name)).toEqual(['Alfa-SP-Auto', 'Alfa-SP-Keyword-Exact-My brand', 'Alfa-SP-Keyword-Broad-Season', 'Alfa-SP-Keyword-Phrase-Season', 'Alfa-SP-PAT'])
    expect(wizardPlans({ ...own, kinds: { auto: false, words: true, products: false } })).toHaveLength(3)
  })
  it('makes the names the wizard always made', () => {
    const groups = [{ id: 'a', name: 'Brand', matches: ['BROAD' as const, 'EXACT' as const], words: [] }]
    expect(cuts(form({ structure: 'custom', groups })).map((c) => c.name)).toEqual(generateCampaignRows('Alfa', 'custom', [{ name: 'Brand', matchTypes: ['BROAD', 'EXACT'], keywords: [] }], ['auto', 'keyword', 'product'], [...DEFAULT_CUSTOM_NAME_TOKENS], 'B0A').map((r) => r.name))
    expect(cuts(form({ structure: 'advanced' })).map((c) => c.name)).toEqual(generateCampaignRows('Alfa', 'advanced', [], []).map((r) => r.name))
  })
  it('a text of one’s own is a part of the name; an empty one is not', () => {
    const c = { kind: 'keyword' as const, match: 'Exact', theme: 'Brand' }
    expect(partsName('Alfa', [{ kind: 'text', text: ' Winter ' }, { kind: 'text', text: '' }, { kind: 'asin', text: '' }, { kind: 'matchType', text: '' }], c, 'B0A')).toBe('Alfa-Winter-B0A-Exact')
  })
})
describe('what the person wrote', () => {
  it('stays in its line when the structure changes and comes back, and follows no name after it got its own', () => {
    const f = { ...form(), ...withLines(form(), ['kw-brand-broad-phrase-exact'], () => ({ bid: '0.90', name: 'Mine', ownName: true as const })) }
    expect(wizardPlans(f).find((x) => x.id === 'kw-brand-broad-phrase-exact')).toMatchObject({ bid: '0.90', name: 'Mine' }); expect(wizardPlans({ ...f, structure: 'advanced' })).toHaveLength(11)
    const back = wizardPlans({ ...f, structure: 'standard', group: 'Beta' }); expect(back.map((x) => x.name)).toEqual(['Beta-SP-Auto', 'Mine', 'Beta-SP-Keyword-Competitor', 'Beta-SP-Keyword-Category', 'Beta-SP-PAT'])
  })
  it('one bid for all goes into the written lines too', () => { const f = { ...form(), ...withLines(form(), ['auto'], () => ({ bid: '0.90' })) }; expect(wizardPlans({ ...f, ...wizardNumbers(f, { bid: '0.30' }) }).map((x) => x.bid)).toEqual(Array(5).fill('0.30')) })
  it('"keep them apart" blocks and lets go again; a block by hand stays, and none of the automatic ones is kept in the draft', () => {
    const base = form({ structure: 'advanced' }), f = { ...base, ...withLines(base, ['kw-brand-broad'], () => ({ words: [{ text: 'alfa', match: 'BROAD' as const, bid: '' }], blocks: [{ text: 'kids', match: 'EXACT' as const }] })) }
    expect(wizardPlans(f).find((x) => x.id === 'kw-brand-broad')!.blocks).toHaveLength(3); expect(wizardPlans(f).find((x) => x.id === 'auto')!.blocks).toMatchObject([{ text: 'alfa', auto: true }]); expect(f.lines['kw-brand-broad']!.blocks).toEqual([{ text: 'kids', match: 'EXACT' }])
    expect(wizardPlans({ ...f, apart: false }).find((x) => x.id === 'kw-brand-broad')!.blocks).toHaveLength(1)
  })
})
describe('what is sent', () => {
  it('Standard: each word goes in all three matches, so none is named; Advanced names the one of its campaign', () => {
    const word = (id: string, structure: 'standard' | 'advanced') => { const f = form({ structure }); return wizardBody({ ...f, ...withLines(f, [id], () => ({ words: [{ text: 'alfa', match: 'EXACT' as const, bid: '' }] })) }).campaigns.find((c) => c.id === id)! }
    expect(word('kw-brand-broad-phrase-exact', 'standard')).toMatchObject({ matchType: 'Broad & Phrase & Exact', keywords: [{ text: 'alfa', bidEur: undefined }], theme: 'Brand' }); expect(word('kw-brand-broad-phrase-exact', 'standard').keywords[0]).not.toHaveProperty('matchType')
    expect(word('kw-brand-exact', 'advanced').keywords).toEqual([{ text: 'alfa', matchType: 'EXACT', bidEur: undefined }])
  })
  it('the Brain sends no rules and gets a plan with the campaigns that were made; not with a structure of one’s own', () => {
    expect(wizardBody(form({ who: 'brain' }))).toMatchObject({ automationMode: 'ai', bidConfig: undefined, rules: { harvest: undefined } }); expect(wizardBody(form({ who: 'brain', structure: 'custom' })).automationMode).toBe('rule')
    expect(brainPlan(startBrain(), { group: 'Alfa', market: 'DE', currency: 'EUR', campaignIds: ['c1'] })).toMatchObject({ campaignIds: ['c1'], autonomy: 'SUGGEST', guardrails: { targetAcosPct: 30, bidMinCents: 5, bidMaxCents: 300, budgetMinCents: 100, budgetMaxCents: 50_000, maxDailySpendCents: 0, rampPct: 25, neverPause: true }, modules: { bid: { on: true }, rank: { on: false } } })
  })
  it('limits that are not right stop it: nothing is filled in behind the person’s back', () => {
    expect(brainStops(startBrain(), 'EUR')).toEqual([]); expect(brainStops({ ...startBrain(), acos: '', leastBid: '4', step: '0' }, 'EUR').map((s) => s.id)).toEqual(['brain-acos', 'brain-bids', 'brain-step'])
    // By itself it needs every number that holds it, the sum of a day too; asked first it may go without that one.
    const auto = (o: object) => brainStops({ ...startBrain(), mode: 'AUTO', ...o }, 'EUR')
    expect(auto({})).toEqual([{ id: 'brain-all', step: 'auto', words: 'On Auto, say how much all campaigns together may spend in a day' }]); expect(auto({ allDay: '40' })).toEqual([])
    for (const [o, id] of [[{ acos: '' }, 'brain-acos'], [{ leastBid: '' }, 'brain-bids'], [{ mostBid: '' }, 'brain-bids'], [{ allDay: '0' }, 'brain-all']] as const) expect(auto({ allDay: '40', ...o }).map((s) => s.id)).toEqual([id])
    expect(wizardStops(form(), 'EUR')).toEqual([])
  })
})
it('many lines together', () => {
  expect([bidBy('0.50', 10), bidBy('0.02', -50), bidBy('x', 5)]).toEqual(['0.55', '0.02', 'x']); expect(newName('Alfa-SP-Auto', { front: 'Q1-', behind: '-v2', from: 'SP', to: 'Test' })).toBe('Q1-Alfa-Test-Auto-v2')
})
