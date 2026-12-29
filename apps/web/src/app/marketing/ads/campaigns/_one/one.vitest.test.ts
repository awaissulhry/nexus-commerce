/** The pages of one campaign, one ad group and one portfolio: the rules that need no screen. */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import type { AdsManagerAdLine, AdsManagerCampaignLine, AdsManagerGroupLine } from '@nexus/shared/ads-manager'
import { ADS_ONE_KINDS, type AdsOneBlocked, type AdsOneChange } from '@nexus/shared/ads-one'
import type { AdsPlacesSummary } from '@nexus/shared/ads-places'
import type { Suggestion } from '../../suggestions/_shared/types'
import { backFor, fits, fromTo, whatWords, whoWords } from './history'
import { listingOf } from './listings'
import { agoWords, oneTiles } from './numbers'
import { bestWords, blocksOf, canGuard, guardWords, nextStep, type Contest, type Term } from './pageone'
import { blockPlan, campaignNamePlan, lastDayPlan, lockPlan, posturePlan, rateLimitsPlan, rateWayPlan, resendStep } from './plans'
import { groupSteps, stepsOf, wrongIn } from './settings'
import { LEVEL_OF, PORTFOLIO_TABS, campaignTabs, fromOld, groupTabs, isId, tabOf } from './tabs'
import { readWords } from './unread'
import { driftWords, ebayAsk, ruleAsk } from './waiting'
import { ebayRequest, kindsOf, matchesOf, plus, requestOf, saidWords, searchIdeas, wordsIn, wrong, type Into } from './windows/words'

const YES = { mayWrite: 'yes' as const, why: null }, READ = { mayWrite: 'read' as const, why: 'Writing is off for this market.' }
const camp = (over: Partial<AdsManagerCampaignLine> = {}): AdsManagerCampaignLine => ({
  level: 'campaigns', key: 'amazon:c1', id: 'c1', channel: 'AMAZON', market: 'IT', place: 'amazon-IT', currency: 'EUR', name: 'Boots | IT | Exact', status: 'on', kind: 'sp_manual', access: YES, setBy: null, low: null, shopId: '900', portfolio: null, products: { count: 1, first: [] }, notRead: null,
  numbers: { spendCents: 12196, salesCents: 50850, acos: 24, roas: 4.2, orders: 3, clicks: 280, views: 23524, cpcCents: 44, ctr: 1.19, cvr: 1.07, cpaCents: 4065, aovCents: 16950 },
  settings: { budgetCents: 700, ratePct: null, rateBy: null, minBidCents: 5, maxBidCents: 120, minBudgetCents: 300, maxBudgetCents: 4000, targetAcosPct: 20, places: { top: 100, rest: 0, page: 30 }, biddingType: 'down_only', bidGoal: null, bidsByItself: null, starts: '2026-06-09', ends: null, products: 8 },
  auto: { rules: [], locks: [], budgetSetBy: { kind: 'person', name: null, id: null, also: [] }, ebay: null }, ...over,
})
const general = (over: Partial<AdsManagerCampaignLine> = {}) => camp({ key: 'ebay:e1', id: 'e1', channel: 'EBAY', market: 'DE', kind: 'ebay_general', settings: { ...camp().settings!, budgetCents: null, ratePct: 9, rateBy: 'fixed', places: null, biddingType: 'rate' }, ...over })
const step = (p: ReturnType<typeof campaignNamePlan>) => { if (p.state !== 'change') throw new Error(p.state); return p.step }

describe('tabs and old addresses', () => {
  it('a kind of campaign has only the tabs it can have', () => {
    expect(campaignTabs('sp_auto')).toEqual(['keywords', 'searches', 'blocked', 'products', 'groups', 'automation', 'settings', 'audience', 'history'])
    expect(campaignTabs('ebay_general')).toEqual(['products', 'automation', 'settings', 'history'])
    expect(campaignTabs('ebay_smart')).not.toContain('keywords')
    expect(campaignTabs('ebay_offsite')[0]).toBe('settings')
    expect(groupTabs('EBAY')).toContain('blocked')
  })
  it('the words of the old pages lead to the right tab', () => {
    const amazon = campaignTabs('sp_manual')
    expect(['details', 'ad-groups', 'search-terms', 'negative-targets', 'ads', 'audience', 'history'].map((t) => tabOf(t, amazon))).toEqual(['settings', 'groups', 'searches', 'blocked', 'products', 'audience', 'history'])
    expect(['targets', 'ad-group-negative-keywords', 'ad-group-negative-targets', 'ads'].map((t) => tabOf(t, groupTabs('AMAZON')))).toEqual(['keywords', 'blocked', 'blocked', 'products'])
    expect(['activity', 'negatives', 'automation'].map((t) => tabOf(t, campaignTabs('ebay_priority')))).toEqual(['history', 'blocked', 'automation'])
    // On a portfolio "keywords" were the words its campaigns share; a tab a campaign has not is its first one.
    expect(tabOf('keywords', PORTFOLIO_TABS)).toBe('words')
    expect(tabOf('coverage', PORTFOLIO_TABS)).toBe('pageone')
    expect(tabOf('keywords', campaignTabs('ebay_general'))).toBe('products')
    expect(tabOf(null, amazon)).toBe('keywords')
    expect(LEVEL_OF.products).toBe('ads')
  })
  it('old days and an old "focus" become the days and the words of today', () => {
    expect(fromOld(new URLSearchParams('startDate=2026-12-01&endDate=2026-12-20&tab=ads')).toString()).toBe('tab=ads&from=2026-12-01&to=2026-12-20')
    expect(fromOld(new URLSearchParams('startDate=2026-12-21&endDate=2026-12-20')).toString()).toBe('')
    expect(fromOld(new URLSearchParams('focus=rain+jacket+men')).get('q')).toBe('rain jacket men')
    expect(fromOld(new URLSearchParams('focus=cmabcd1234efgh5678ijkl')).get('q')).toBeNull()
    expect([isId('cmabcd1234efgh5678ijkl'), isId('b0fxttgvux'), isId('jacket')]).toEqual([true, false, false])
  })
})

describe('the six numbers', () => {
  const summary = (days: number, of = 30) => ({ days: [], window: { from: '', to: '', days: of }, comparison: null, channels: [], total: { read: { days, of }, numbers: { cost: [] }, compare: null } }) as unknown as AdsPlacesSummary
  const about = { product: { id: 'p', name: 'Trail Boot, black' }, campaigns: [], sharePct: 6.2, losesOver: { min: 38, max: 38 } }
  it('say the part of the product, the goal, and what a click costs', () => {
    const t = oneTiles({ n: camp().numbers, currency: 'EUR', summary: summary(30), ebay: false, about, goal: 20 })
    expect(t.map((x) => x.value)).toEqual(['€121.96', '€508.50', '24%', '3', '€0.44', '23,524'])
    expect(t[0]!.hint).toBe('6% of Trail on Amazon')
    expect(t[2]!.hint).toBe('goal: 20%')
  })
  it('without a goal they say where it loses money; when no day was read there is no 0', () => {
    expect(oneTiles({ n: camp().numbers, currency: 'EUR', summary: summary(30), ebay: false, about })[2]!.hint).toBe('loses money over 38%')
    expect(oneTiles({ n: { ...camp().numbers, spendCents: 0 }, currency: 'EUR', summary: summary(0), ebay: false, about }).every((t) => t.value === '–' && t.hint === 'not read yet')).toBe(true)
    expect([readWords(summary(30)), readWords(summary(29)), readWords(summary(0))]).toEqual(['', ' · 29 of 30 days read', ' · no day read yet'])
  })
  it('"12 min ago"', () => {
    const now = Date.parse('2026-12-24T12:00:00Z')
    expect([agoWords('2026-12-24T11:48:00Z', now), agoWords('2026-12-24T02:00:00Z', now), agoWords('2026-12-20T12:00:00Z', now), agoWords(null)]).toEqual(['12 min ago', '10 h ago', '4 days ago', null])
  })
})

describe('changes only this page makes', () => {
  it('a new name and a last day go to the shop, can be stopped and have a way back', () => {
    const n = step(campaignNamePlan(camp(), ' Boots IT '))
    expect(n.req).toMatchObject({ method: 'PATCH', path: '/api/advertising/campaigns/c1', body: { name: 'Boots IT', stopWindow: 'person' } })
    expect(n.back?.body).toMatchObject({ name: 'Boots | IT | Exact' })
    const e = step(lastDayPlan(general(), '2027-01-31'))
    expect(e).toMatchObject({ what: 'Last day', now: 'Never', next: '31 Jan 2027', req: { method: 'PATCH', path: '/api/ebay-ads/campaigns/e1/identification', body: { endDate: '2027-01-31' } } })
    expect(campaignNamePlan(camp(), 'Boots | IT | Exact').state).toBe('same')
    expect(campaignNamePlan(camp({ access: READ }), 'x')).toMatchObject({ state: 'out', why: 'Writing is off for this market.' })
    expect(campaignNamePlan(camp({ kind: 'sb' }), 'x').state).toBe('out')
  })
  it('eBay’s rate up to a limit over what a sale earns is asked first', () => {
    const s = step(rateWayPlan(general(), { by: 'fixed', pct: 9 }, { by: 'shop', cap: 45 }, 38))
    expect(s.req.body).toEqual({ adRateStrategy: 'DYNAMIC', capPct: 45 })
    expect(s.past).toMatch(/45.0% can cost more than a sale earns, 38%/)
    expect(step(rateWayPlan(general(), { by: 'shop', cap: 12 }, { by: 'fixed', pct: 8 }, 38))).toMatchObject({ req: { body: { adRateStrategy: 'FIXED', ratePct: 8 } }, back: { body: { adRateStrategy: 'DYNAMIC', capPct: 12 } } })
  })
  it('limits, the word of a campaign and a lock stay in Nexus', () => {
    expect(step(rateLimitsPlan(general(), { min: 2, max: 12 }, { min: null, max: 10 }))).toMatchObject({ to: 'nexus', next: 'none – 10.0%', req: { method: 'PUT', body: { rateFloorPct: null, rateCapPct: 10 } } })
    expect(step(posturePlan(general(), 'INHERIT', 'OFF'))).toMatchObject({ to: 'nexus', next: 'Off', back: { body: { posture: 'INHERIT' } } })
    expect(step(lockPlan(camp(), 'places', true))).toMatchObject({ to: 'nexus', next: 'Locked, only you', req: { path: '/api/advertising/campaigns/c1/pins', body: { pinPlacement: true } }, back: { body: { pinPlacement: false } } })
    expect(lockPlan(camp(), 'bids', false).state).toBe('same')
  })
  const blocked: AdsOneBlocked = { id: 'n1', channel: 'AMAZON', word: 'kids', match: 'exact', where: { kind: 'campaign', id: 'c1', name: 'x' }, status: 'on', by: 'rule', since: null, shop: 'arrived', why: null, before: null }
  it('a block: let it show again has no way back, a pause has one, and to block again goes at once', () => {
    expect(step(blockPlan(blocked, camp(), 'let'))).toMatchObject({ next: 'Shows again', req: { path: '/api/advertising/ad-targets/n1', body: { status: 'ARCHIVED', applyImmediately: true } } })
    expect(step(blockPlan(blocked, camp(), 'let')).back).toBeUndefined()
    expect(step(blockPlan(blocked, camp(), 'pause')).back?.body).toMatchObject({ status: 'ENABLED' })
    expect(step(blockPlan({ ...blocked, status: 'paused' }, camp(), 'again'))).toMatchObject({ stops: true, req: { body: { status: 'ENABLED', applyImmediately: true } } })
    expect(blockPlan({ ...blocked, channel: 'EBAY' }, general(), 'let')).toMatchObject({ state: 'out', why: expect.stringContaining('Seller Hub') })
  })
})

describe('the settings as a form', () => {
  it('only what was touched becomes a change; the bidding type is never one by itself', () => {
    expect(stepsOf(camp(), {}, null, null)).toEqual([])
    const s = stepsOf(camp(), { budget: '8,50', acos: '22', places: { page: 40 } }, null, 38)
    expect(s.map((x) => [x.kind, x.now, x.next])).toEqual([['budget', '€7.00', '€8.50'], ['acos', '20%', '22%'], ['places', '100% · 0% · 30%', '100% · 0% · 40%']])
    expect(s.some((x) => x.kind === 'type')).toBe(false)
    expect(stepsOf(camp(), { type: 'LEGACY_FOR_SALES' }, null, null)).toEqual([])
  })
  it('a budget past a limit of the person is a question, and a field that is wrong sends nothing', () => {
    expect(stepsOf(camp(), { budget: '55' }, null, null)[0]!.past).toMatch(/over your highest budget, €40.00/)
    expect(wrongIn({ budget: '0', bids: ['1.20', '0.05'], ends: '', way: { by: 'shop', pct: '1' } })).toEqual({ budget: 'Type a number over 0', bids: 'The lowest is over the highest', ends: 'Pick the last day', way: 'A rate goes from 2% to 100%' })
    expect(stepsOf(camp(), { budget: 'x', name: 'New' }, null, null).map((x) => x.kind)).toEqual(['name'])
  })
  it('an ad group: its name and its start bid', () => {
    const g = { level: 'groups', key: 'amazon:g1', id: 'g1', channel: 'AMAZON', market: 'IT', currency: 'EUR', name: 'Main', kind: 'sp_manual', status: 'on', access: YES, startBid: { bidCents: 55 }, campaign: { id: 'c1', name: 'x' } } as unknown as AdsManagerGroupLine
    expect(groupSteps(g, { name: 'Main words', start: '0.60' }).map((s) => [s.what, s.now, s.next])).toEqual([['Name', 'Main', 'Main words'], ['Start bid', '€0.55', '€0.60']])
    expect(groupSteps(g, { name: 'Main', start: '0,55' })).toEqual([])
  })
})

describe('add keywords, aim at products, block', () => {
  const into: Into = { ebay: false, campaignId: 'c1', shopId: '900', market: 'IT', group: { id: 'g1', shopId: '77' } }
  it('what a shop has: eBay only words, a block never broad', () => {
    expect(kindsOf(true).map(([k]) => k)).toEqual(['keywords', 'block'])
    expect(matchesOf('block')).toEqual(['exact', 'phrase'])
    expect(matchesOf('products')).toEqual(['product'])
  })
  it('reads pasted lines and adds each word once per match', () => {
    expect(wordsIn('Rain  Jacket\nrain jacket\n boots;gloves', 'keywords')).toEqual(['rain jacket', 'boots', 'gloves'])
    expect(wordsIn('b0abcd1234, B0ABCD1234 B0ABCD9999', 'block-products')).toEqual(['B0ABCD1234', 'B0ABCD9999'])
    const p = { word: 'boots', match: 'exact' as const, bid: '0.47' }
    expect(plus([p], [{ ...p }, { ...p, match: 'phrase' }])).toHaveLength(2)
  })
  it('says what is wrong before it is sent', () => {
    expect(wrong({ word: 'boots', match: 'exact', bid: '0,47' }, 'keywords', false, 'EUR')).toBeNull()
    expect(wrong({ word: 'boots', match: 'exact', bid: '0.01' }, 'keywords', false, 'EUR')).toBe('The lowest bid is €0.02')
    expect(wrong({ word: 'boots', match: 'exact', bid: '0.04' }, 'keywords', true, 'EUR')).toBe('The lowest bid is €0.05')
    expect(wrong({ word: 'jacket', match: 'product', bid: '1' }, 'products', false, 'EUR')).toMatch(/no product number/)
    expect(wrong({ word: 'one two three four five', match: 'phrase', bid: '' }, 'block', false, 'EUR')).toBe('A blocked phrase has at most 4 words')
  })
  it('sends each kind to its own route, a block for the campaign or for one ad group', () => {
    expect(requestOf({ word: 'boots', match: 'broad', bid: '0,47' }, 'keywords', into)).toEqual({ add: 'keyword', body: { adGroupId: 'g1', keywordText: 'boots', matchType: 'BROAD', bidEur: 0.47 } })
    expect(requestOf({ word: 'kids', match: 'exact', bid: '' }, 'block', { ...into, group: null }).body).toEqual({ externalCampaignId: '900', keywordText: 'kids', matchType: 'NEGATIVE_EXACT', scope: 'CAMPAIGN', marketplace: 'IT' })
    expect(requestOf({ word: 'kids', match: 'phrase', bid: '' }, 'block', into).body).toMatchObject({ externalAdGroupId: '77', scope: 'AD_GROUP', matchType: 'NEGATIVE_PHRASE' })
    expect(ebayRequest([{ word: 'boots', match: 'exact', bid: '0.30' }], 'keywords', { ...into, ebay: true })).toEqual({ path: '/api/ebay-ads/campaigns/c1/keywords', body: { adGroupId: 'g1', keywords: [{ text: 'boots', matchType: 'EXACT', bidCents: 30 }] } })
  })
  it('"added" is only what the shop holds', () => {
    const p = { word: 'x', match: 'exact' as const, bid: '1' }, r = (added: boolean, savedOnly = false) => ({ p, r: { added, savedOnly, reason: null } })
    expect(saidWords([r(true), r(true), r(false, true), r(false)], 'Amazon', false)).toBe('2 added at Amazon, 1 saved in Nexus only, 1 refused')
  })
  it('a new ad group asks for no targeting: the campaign decides it', () => {
    const src = readFileSync(join(__dirname, 'windows', 'GroupWindow.tsx'), 'utf8')
    expect(src).toMatch(/adsAdd\('\/api\/advertising\/adgroups\/create', \{ campaignId: line\.id, name: name\.trim\(\), defaultBidEur: n! \}\)/)
    expect(src).not.toMatch(/targetingType/)
  })
})

describe('what waits for a yes', () => {
  const s = (over: Partial<Suggestion>): Suggestion => ({ id: 's1', ruleId: 'r', ruleName: 'Feed the winners', trigger: null, marketplace: 'IT', entityType: 'CAMPAIGN', entityId: 'c1', entityName: 'Boots', proposedAction: {}, status: 'pending', createdAt: '', family: 'budget', ...over }) as Suggestion
  it('is said in plain words, with its two numbers', () => {
    expect(ruleAsk(s({ current: { dailyBudgetEur: 7 }, suggested: { budgetEur: 8.4 } }), 'EUR')).toMatchObject({ what: 'Budget a day', now: '€7.00', next: '€8.40', where: 'Boots' })
    expect(ruleAsk(s({ family: 'negatives', entityType: 'SEARCH_TERM', entityId: '900:kids', entityName: null }), 'EUR')).toMatchObject({ what: 'Block “kids”', next: 'Blocked' })
    expect(ruleAsk(s({ family: 'bids', entityType: 'AD_TARGET', entityName: 'rain jacket', current: { bidCents: 60 }, suggested: { bidCents: 51 } }), 'EUR')).toMatchObject({ what: 'Bid of “rain jacket”', now: '€0.60', next: '€0.51' })
  })
  it('numbers that are not the rule’s own say their days', () => {
    const metrics = { windowDays: 30, clicks: 31, orders: 0, spendCents: 1420, salesCents: 0, impressions: 1, acos: null, roas: null, ctr: null, cvr: null, cpcCents: null }
    expect(ruleAsk(s({ metrics, ruleCriteria: 'Clicks ≥ 15 and Orders = 0' }), 'EUR').why).toBe('Clicks ≥ 15 and Orders = 0 · no sale, 31 clicks, €14.20 spent in 30 days')
  })
  it('eBay: the listing by its name, a cut by the limit, and what is not the same there', () => {
    const names = new Map([['25', 'Trail Boot, 43']])
    const p = { id: 'p', kind: 'adjust_ad_rate', entityRef: { listingId: '25' }, proposedAction: { from: '10.5%', to: '12.0%' }, reasoning: { rule: 'Margin', clampNote: 'Cut to 12%' } }
    expect(ebayAsk(p, names)).toEqual({ read: p, id: 'p', from: 'ebay', what: 'Rate of “Trail Boot, 43”', why: 'Margin', now: '10.5%', next: '12.0%', seen: { now: '10.5%', next: '12.0%', stamp: null }, warn: 'Cut to 12%' })
    expect(ebayAsk({ id: 'p', kind: 'pause_ad', entityRef: { listingId: '25' }, proposedAction: { from: 'ACTIVE', to: 'removed from campaign' }, reasoning: null }, names)).toMatchObject({ now: 'Runs', next: 'Out of the ads' })
    expect(driftWords({ campaignId: 'e1', kind: 'ad_rate', listingId: '25', nexusValue: 9, ebayValue: 11 }, names, 'EUR')).toEqual({ what: 'Rate of “Trail Boot, 43”', nexus: '9.0%', ebay: '11.0%' })
    expect(driftWords({ campaignId: 'e1', kind: 'ad_removed', listingId: '25', nexusValue: 9, ebayValue: null }, names, 'EUR').ebay).toBe('Gone from it')
    // Without the right to see money both values are left out: that it differs stays.
    expect(driftWords({ campaignId: 'e1', kind: 'budget', listingId: null }, names, 'EUR')).toEqual({ what: 'Budget a day', nexus: '–', ebay: '–' })
  })
})

describe('the history', () => {
  const c = (over: Partial<AdsOneChange>): AdsOneChange => ({ id: 'h', at: '2026-12-24T09:12:00Z', who: { kind: 'person', name: null }, what: 'budget', about: null, campaign: { id: 'c1', name: 'Boots' }, unit: 'money', before: '600', after: '700', currency: 'EUR', why: null, shop: 'arrived', error: null, back: { can: 'back', id: 'l1', until: '2026-12-31T09:12:00Z' }, count: 1, ...over })
  it('who, what, from what to what', () => {
    expect([whatWords(c({})), fromTo(c({})), whoWords(c({}))]).toEqual(['Budget a day', '€6.00 → €7.00', 'You'])
    expect(whatWords(c({ what: 'bid', count: 31 }))).toBe('31 bids')
    expect(whatWords(c({ what: 'block', about: 'kids' }))).toBe('Blocked “kids”')
    expect(fromTo(c({ what: 'bidding_type', unit: 'word', before: 'MANUAL', after: 'LEGACY_FOR_SALES' }))).toBe('Fixed → Down only')
    // Every kind the server can say has words of a person: no code, no line under.
    for (const what of ADS_ONE_KINDS) for (const about of [null, 'kids']) expect(whatWords(c({ what, about }))).toMatch(/^[A-Z“][^_{}]*$/)
    expect(whatWords(c({ what: 'new_from_the_server' as never }))).toBe('Another setting')
  })
  it('locks, limits and days', () => {
    const of = (what: AdsOneChange['what'], unit: AdsOneChange['unit'], before: string | null, after: string | null) => { const x = c({ what, unit, before, after }); return [whatWords(x), fromTo(x)] }
    expect(of('locks', 'word', null, 'bids')).toEqual(['Locked the bids', '–'])
    expect(of('locks', 'word', 'bids,places', 'budget')).toEqual(['Locked the budget, unlocked the bids and the places', '–'])
    expect(of('limits_bid', 'range', '|180', '12|190')).toEqual(['Your lowest and highest bid', 'up to €1.80 → €0.12 to €1.90'])
    expect(of('last_day', 'word', null, '2027-01-15T00:00:00.000Z')).toEqual(['Last day', '→ 15 Jan 2027'])
  })
  it('the way back ends, a rule of eBay keeps it, and a refusal can be sent again', () => {
    expect(backFor(c({}), Date.parse('2026-12-30T00:00:00Z'))).toBe('back')
    expect(backFor(c({}), Date.parse('2027-01-02T00:00:00Z'))).toBe('late')
    expect(backFor(c({ back: { can: 'rule', id: 'p' } }))).toBe('rule')
    expect(fits(c({ who: { kind: 'engine', name: null } }), 'rule', 'all')).toBe(true)
    expect(fits(c({ what: 'bid' }), 'all', 'no_small')).toBe(false)
    const again = resendStep(c({ what: 'bid', about: 'boots', before: '60', after: '51', shop: 'refused', resend: { way: 'again', id: 't1', value: '51' } }), { channel: 'AMAZON', access: YES })
    expect(again).toMatchObject({ now: '€0.60', next: '€0.51', req: { path: '/api/advertising/ad-targets/bulk-bid', body: { entries: [{ adTargetId: 't1', bidCents: 51 }], stopWindow: 'person' } } })
    const old = resendStep(c({ what: 'rate', unit: 'word', before: '7%', after: '9%', about: 'Trail Boot', resend: { way: 'old', id: '25', value: '7' } }), { channel: 'EBAY', access: YES })
    expect(old).toMatchObject({ now: '9.0%', next: '7.0%', req: { path: '/api/ebay-ads/campaigns/c1/ad-rates', body: { items: [{ listingId: '25', ratePct: 7 }] } } })
    expect(resendStep(c({}), { channel: 'AMAZON', access: YES })).toBeNull()
  })
})

describe('page one and shared words', () => {
  const t = (over: Partial<Term>): Term => ({ id: 't', term: 'boots', leadAsin: null, status: 'ACTIVE', maxCpcCents: 90, targetSharePct: 40, isControl: false, marketImpressions: 48200, ourImpressions: 16388, share: 0.34, familyKeywords: 4, ...over })
  it('the next step of a search', () => {
    expect([t({}), t({ share: 0.41 }), t({ isControl: true }), t({ status: 'PAUSED' }), t({ targetSharePct: null }), t({ maxCpcCents: null }), t({ share: null }), t({ familyKeywords: 0 })].map((x) => nextStep(x, true).words)).toEqual(['Raise the bid', 'Hold', 'Left alone', 'Off', 'Needs your wish', 'Needs a highest bid', 'Not measured', 'No keyword of ours'])
    expect(nextStep(t({}), false).words).toBe('Guard is off')
  })
  it('only searches with enough views that are not in the list yet can be guarded', () => {
    const w = (term: string, marketImpressions: number) => ({ term, marketImpressions, ourImpressions: 0, share: 0, ourAsins: 0, targets: 0 })
    expect(canGuard([w('Boots', 48200), w('gloves', 9700), w('rare', 1999)], { id: 's', name: '', enabled: true, dailySpendCapCents: null, acosCapPct: null, terms: [t({})] }).map((x) => x.term)).toEqual(['gloves'])
  })
  const who = (campaignId: string) => ({ campaignId, campaignName: campaignId, targets: 1, impressions30d: 1, clicks30d: 1, spend30dCents: 1, sales30dCents: 1 })
  const contest = (term: string, matchType: string, best: string, ...others: string[]): Contest => ({ term, matchType, championCampaignId: best, championReason: 'best ACOS 12%', contenders: [who(best), ...others.map(who)] })
  const known = new Map(['a', 'b', 'c'].map((id) => [id, { shopId: `9${id}`, market: 'IT' }]))
  it('blocks the word, exact, in every place but the best one, once', () => {
    const { blocks, out } = blocksOf([contest('boots', 'EXACT', 'a', 'b', 'x'), contest('boots', 'PHRASE', 'a', 'b')], known)
    expect(blocks.map((b) => b.body)).toEqual([{ externalCampaignId: '9b', keywordText: 'boots', matchType: 'NEGATIVE_EXACT', scope: 'CAMPAIGN', marketplace: 'IT' }])
    expect(out).toEqual([{ name: 'boots, x', why: expect.stringContaining('not known at Amazon') }])
  })
  it('never blocks a word where it is the best one with another match', () => {
    const { blocks, out } = blocksOf([contest('boots', 'EXACT', 'a', 'b'), contest('boots', 'PHRASE', 'b', 'a')], known)
    expect(blocks).toEqual([])
    expect(out).toHaveLength(2)
  })
  it('why a place is the best one', () => {
    expect([bestWords('best ACOS 12%'), bestWords('best ACOS 8% (thin: 3 clicks)'), bestWords('most spend, no sales yet'), bestWords('highest bid, no traffic yet')]).toEqual(['Sells for the least, ACoS 12%', 'Sells for the least, ACoS 8%, but few clicks', 'Spent most, no sale yet', 'Highest bid, nobody saw it yet'])
  })
})

it('an ad of eBay as the listing its windows take', () => {
  const a = { key: 'ebay:a', id: 'a', shopItem: '256', market: 'UK', name: 'Boot', currency: 'GBP', priceCents: 9900, stock: 3, losesOverPct: 38, product: null, campaign: { id: 'e1', name: 'G' }, listing: { ratePct: 8, hidden: null, label: 'Main', aliasId: null }, numbers: { ...camp().numbers } } as unknown as AdsManagerAdLine
  expect(listingOf(a)).toMatchObject({ itemId: '256', marketplace: 'EBAY_GB', matched: false, losesOver: 38, runs: [{ id: 'e1', general: true, ratePct: 8 }] })
})

describe('ideas from searches', () => {
  const found = (name: string, clicks: number, orders: number, spendCents: number | null, via = 'broad') => ({ name, currency: 'EUR', via: via as 'broad', numbers: { clicks, orders, spendCents, cpcCents: 10 } })
  it('the same search in two ad groups is one idea, with its numbers together', () => {
    expect(searchIdeas([found('b0aaaaaaaa', 4, 0, 303), found('B0AAAAAAAA', 1, 0, 76), found('red boots', 9, 0, 500)], 'block-products')).toEqual([{ word: 'B0AAAAAAAA', bidCents: 76, why: '5 clicks, no sale, €3.79' }])
    expect(searchIdeas([found('red boots', 1, 0, null), found('b0aaaaaaaa', 4, 0, 303)], 'block')).toEqual([{ word: 'red boots', bidCents: 10, why: '1 click, no sale' }])
  })
  it('a search that sold in one ad group is no idea for a block, and is one for a keyword', () => {
    const lines = [found('red boots', 9, 0, 450), found('red boots', 1, 1, 50)]
    expect(searchIdeas(lines, 'block')).toEqual([])
    expect(searchIdeas(lines, 'keywords')[0]).toMatchObject({ word: 'red boots', bidCents: 50 })
  })
})

describe('what the guard of page one saw', () => {
  const seen = (rest: string) => guardWords(`impression share 21.50% (the set's ASINs, Brand Analytics week of 2026-03-01, computed by Nexus)${rest}`)
  it('says it in plain words', () => {
    expect([seen(' below target 40%'), seen(' below target 40% but the family daily cap is spent'), seen(' below target but at the 90¢ ceiling'), seen(' holds target 20% — decaying to find the floor'), seen(': holding target at the floor bid'), seen(': already stepped on this week; the next share step waits for a newer Brand Analytics week')])
      .toEqual(['Seen 21.5%, you want 40%', 'Seen 21.5%, you want 40%, but the money of the day is used', 'Seen 21.5%, and the highest bid is reached', 'Seen 21.5%: enough. It tries a lower bid', 'Seen 21.5%: enough, at the lowest bid', 'Seen 21.5%. One step a week: it waits for the next report'])
    expect([guardWords('ACOS 88% over the family cap 30% (30 days)'), guardWords('Coverage engine: €64 in 30d with no sales'), guardWords('no target share set for this term'), guardWords('share unmeasured — no row'), guardWords(null), guardWords('something new')])
      .toEqual(['ACoS 88%, over your 30%', '€64 in 30 days and no sale', 'You did not say how much you want', 'Amazon did not measure it this week', '–', 'Something new'])
  })
})
