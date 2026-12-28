/**
 * Every kind of change that the code can write into the ads log has a plain kind in the history: a new action that nobody
 * named would show as "Another setting". The list is read from the code itself, not from the data of a demo.
 */
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { controlSaid } from './controls.js'
import { EBAY_WHAT, FIELD, PROPOSAL_WHAT, changeWithoutMoney, fromSnapshots, itemsOf } from './history.js'

const src = join(__dirname, '../../..')
const files = (dir: string): string[] => readdirSync(dir).flatMap((f) => { const p = join(dir, f); return statSync(p).isDirectory() ? files(p) : /\.ts$/.test(f) && !/vitest|\.test\./.test(f) ? [p] : [] })
const all = [...files(join(src, 'services')), ...files(join(src, 'routes')), ...files(join(src, 'jobs'))].map((p) => ({ p, text: readFileSync(p, 'utf8') }))
const literals = (text: string, block: RegExp, key: RegExp) => [...text.matchAll(block)].flatMap((b) => [...b[0].matchAll(key)].flatMap((m) => [...m[1]!.matchAll(/'([A-Za-z_]+)'/g)].map((x) => x[1]!)))

/** Lines that stand on no campaign (a rule, a switch of the account, a schedule, a limit) are said by `controls.ts`. */
const said = (a: string, shop: 'Amazon' | 'eBay' = 'Amazon') => controlSaid({ actionType: a, entityType: null, entityId: null, payloadBefore: {}, payloadAfter: {} }, () => null, false, shop)
/** No actions: a direction and a source that stand in the same lines of the code. */
const NOT_ACTIONS = new Set(['asc', 'stop', 'RECONCILE'])
/** The writers whose own `audit(…)` puts the action into the log. */
const AUDITS = ['ads-guardrail.service.ts', 'ads-rule-crud.service.ts', 'ads-automation-state.service.ts', 'harvest/sources.ts']

describe('the kinds of a change', () => {
  it('Amazon: every action and every field the code writes has one', () => {
    const actions = new Set(all.flatMap(({ text }) => (/advertisingActionLog/.test(text) ? literals(text, /advertisingActionLog\.create(?:Many)?\([\s\S]{0,1400}?\n\s*\}\)/g, /actionType:\s*([^,\n]+)/g) : [])))
    const writers = all.find((f) => f.p.endsWith('ads-mutation.service.ts'))!.text
    for (const m of writers.matchAll(/(?:syncType|actionType)(?: =|:) '([A-Za-z_]+)'/g)) actions.add(m[1]!)
    const create = all.find((f) => f.p.endsWith('ads-create.service.ts'))!.text
    for (const m of create.matchAll(/actionType: '(create_[a-z_]+|retire_[a-z_]+|update_[a-z_]+)'/g)) actions.add(m[1]!)
    for (const f of all.filter((x) => AUDITS.some((e) => x.p.endsWith(e)))) for (const m of f.text.matchAll(/\baudit(?:Rule|Brake)?\(\w+, '([a-z_]+)'/g)) actions.add(m[1]!)
    const fields = new Set([...writers.matchAll(/\bfield: '([A-Za-z]+)'/g)].map((m) => m[1]!))
    expect(actions.size).toBeGreaterThan(25)
    expect([...actions, ...fields].filter((a) => !NOT_ACTIONS.has(a) && !FIELD[a] && !said(a)).sort()).toEqual([])
  })
  it('eBay: every action of the log and every change of a rule has one', () => {
    const own = all.filter((f) => /ebay-(ads|campaign)/.test(f.p)), actions = new Set(own.flatMap(({ text }) => [...text.matchAll(/actionType: '([a-z_]+)'/g)].map((m) => m[1]!)))
    expect(actions.size).toBeGreaterThan(12)
    for (const m of all.find((f) => f.p.endsWith('ebay-ads-rule-crud.service.ts'))!.text.matchAll(/\baudit\(\w+, '([a-z_]+)'/g)) actions.add(m[1]!)
    expect([...actions, 'halt_automation', 'resume_automation', 'delete_rule'].filter((a) => !EBAY_WHAT[a] && !said(a, 'eBay'))).toEqual([])
    const kinds = [...all.find((f) => f.p.endsWith('ebay-ads-automation.service.ts'))!.text.matchAll(/kind: '([a-z_]+)'/g)].map((m) => m[1]!)
    // An alert changes nothing, and the last three are what a comparison with eBay finds.
    expect(kinds.filter((k) => !PROPOSAL_WHAT[k] && !['alert', 'ad_rate', 'ad_removed', 'budget'].includes(k))).toEqual([])
  })
})

describe('what a line keeps in its snapshots', () => {
  it('locks, limits, target and portfolio say what moved', () => {
    expect(fromSnapshots('set_campaign_authority_pins', { pinBids: false, pinPlacement: true, pinBudget: false }, { pinBids: true, pinPlacement: true, pinBudget: false }, false)).toEqual({ what: 'locks', unit: 'word', before: 'places', after: 'bids,places' })
    expect(fromSnapshots('set_campaign_bid_bounds', { minBidCents: null, maxBidCents: 180 }, { maxBidCents: 190 }, false)).toEqual({ what: 'limits_bid', unit: 'range', before: '|180', after: '|190' })
    expect(fromSnapshots('set_campaign_goal', { targetAcos: 0.3 }, { targetAcos: null }, false)).toEqual({ what: 'target_acos', unit: 'percent', before: '30', after: null })
    expect(fromSnapshots('set_campaign_own_bid_limit', { multiple: null }, { multiple: 2 }, false)).toEqual({ what: 'limit_own', unit: 'word', before: null, after: '2' })
    expect(fromSnapshots('AD_PORTFOLIO_UPDATE', { name: 'A', budgetAmount: 100 }, { name: 'A', budgetAmount: 120.5 }, false)).toEqual({ what: 'cap', unit: 'money', before: '10000', after: '12050' })
    expect(fromSnapshots('AD_PORTFOLIO_UPDATE', { name: 'A' }, { name: 'B' }, false)).toEqual({ what: 'name', unit: 'word', before: 'A', after: 'B' })
  })
  it('without the money rights no money leaves', () => {
    for (const [action, b, a] of [['set_campaign_bid_bounds', { maxBidCents: 180 }, { maxBidCents: 190 }], ['set_campaign_budget_bounds', { maxBudgetCents: 180 }, { maxBudgetCents: 190 }], ['AD_PORTFOLIO_UPDATE', { budgetAmount: 1 }, { budgetAmount: 2 }]] as const) expect(fromSnapshots(action, b, a, true)).toMatchObject({ before: null, after: null })
  })
})

it('🔴 the words of a shop that refused lose every number but a percent and the code of the answer, for who may not see money', () => {
  const line = (lastError: string) => changeWithoutMoney({ field: 'bid', oldValue: '45', newValue: '40', reason: 'It cost 24', delivery: { lastError } }).delivery!.lastError
  expect([line('Bid 0.4703 is above the maximum of 0.3719'), line('HTTP 422: budget 1,250.00 too low, B0TEST1234 is out'), line('no change of 12% allowed')]).toEqual(['Bid … is above the maximum of …', 'HTTP 422: budget … too low, B0TEST1234 is out', 'no change of 12% allowed'])
})

describe('the eBay items a line is about', () => {
  const of = (actionType: string, payloadAfter: unknown, entityType = 'CAMPAIGN', entityId = 'E-1') => itemsOf({ actionType, entityType, entityId, payloadAfter })
  it('rates, listings that came or went, a cost: each says its item numbers; a budget says none', () => {
    expect([of('bulk_update_ad_rates', { rates: { 1001: 5, 1002: 6 } }), of('bulk_create_ads', { results: [{ key: '1003', ok: true }] }), of('set_product_cost', {}, 'LISTING', '1004'), of('set_campaign_budget', { dailyBudget: 9 }), of('bulk_update_keywords', { results: [{ key: 'k1' }] })])
      .toEqual([['1001', '1002'], ['1003'], ['1004'], [], []])
  })
})
