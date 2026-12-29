/**
 * "What a sale leaves for ads" is said twice now, with and without the sales tax. Whoever may not see margins gets neither, in every
 * answer that carries the pair.
 */
import { FIELDS } from '@nexus/shared/permissions'
import { describe, expect, it, vi } from 'vitest'

vi.mock('../db.js', () => ({ default: {} }))
import { financialPayloadCopy } from '../lib/auth/field-filter.js'
import { MAKERS_MONEY } from '../services/advertising/makers/money.js'
import { GOALS_MONEY } from './advertising-ai.routes.js'
import { ADS_MANAGER_MONEY } from './advertising-manager.routes.js'
import { MONEY_PAGES_MONEY } from './advertising-money-pages.routes.js'
import { TARGET_ACOS_MONEY } from './advertising-intel.routes.js'
import { ADS_ONE_MONEY } from './advertising-one.routes.js'
import { ADS_OVERVIEW_MONEY } from './advertising-overview.routes.js'
import { ADS_PLACES_MONEY } from './advertising-places.routes.js'
import { EBAY_ADS_MONEY } from './ebay-ads.routes.js'

const pair = { withTax: 52.21, withoutTax: 41.7, held: 'off' }
const may = (...permissions: string[]) => ({ isOwner: false, permissions: new Set(permissions) })
const ANSWERS = [
  ['the places', ADS_PLACES_MONEY, { shop: { profit: { sums: [{ currency: 'EUR', profitAfterAdsCents: 1, profitAfterAdsTax: pair, leavesPct: 52.21, leavesTax: pair }] } } }],
  ['the Overview', ADS_OVERVIEW_MONEY, { rates: { worst: { name: 'a', earnsPct: 52.21, earnsTax: pair } }, lines: [{ earnsPct: 52.21, earnsTax: pair }], sums: [{ losesOverPct: 52.21, losesOverTax: pair, profitAfterAdsTax: pair }] }],
  ['the AI goals', GOALS_MONEY, { goals: [{ earns: 0.522, earnsTax: pair }] }],
  ['the makers', MAKERS_MONEY, { items: { a: { earns: 0.522, earnsTax: pair } }, listings: [{ breakEvenTax: pair }] }],
  ['the file of eBay', EBAY_ADS_MONEY, { diff: [{ earnsPctTax: pair }] }],
  ['the lists', ADS_MANAGER_MONEY, { lines: [{ losesOverPct: 52.21, losesOverTax: pair, profit: [{ profitAfterAdsTax: pair, losesOverTax: pair }] }] }],
  ['one campaign', ADS_ONE_MONEY, { losesOver: { min: 52.21, max: 52.21 }, losesOverTax: pair, products: [{ losesOverPct: 52.21, losesOverTax: pair }] }],
  ['eBay', EBAY_ADS_MONEY, { ads: [{ breakEvenAdRatePct: 52.21, breakEvenTax: pair }], listings: [{ breakEvenPct: 52.21, breakEvenTax: pair }] }],
  ['budgets and placements', MONEY_PAGES_MONEY, { campaigns: [{ limitAcosPct: 52.2, limitAcosTax: pair }] }],
] as const

it('🔴 a target that is worked out from the profit is a known part of it: only for who may see margins, and the sales and the ads cost stay', () => {
  const answer = { items: [{ productId: 'a', basis: 'profit-data', breakevenAcos: 0.522, limit: pair, targetAcos: 0.3393, marginPct: 0.2, tacos: 0.1, tacop: 0.5, grossRevenueCents: 100, adSpendCents: 10 }] }, sees = [FIELDS.financialsAdspendView, FIELDS.financialsRevenueView]
  expect(financialPayloadCopy(answer, may(...sees), TARGET_ACOS_MONEY)).toEqual({ items: [{ productId: 'a', basis: 'profit-data', tacos: 0.1, grossRevenueCents: 100, adSpendCents: 10 }] })
  expect(financialPayloadCopy(answer, may(...sees, FIELDS.financialsMarginsView), TARGET_ACOS_MONEY)).toEqual(answer)
})

describe.each(ANSWERS)('%s', (_name, keys, answer) => {
  it('without the right for margins neither number is there, whatever else a person may see', () => {
    for (const who of [may(), may(FIELDS.financialsAdspendView, FIELDS.financialsRevenueView)]) expect(JSON.stringify(financialPayloadCopy(answer, who, keys))).not.toMatch(/withTax|withoutTax|52\.2|41\.7/)
  })
  it('🔴 with margins, without the sales of the shop: not the profit with the tax beside the one without it, for their difference is the tax in the sales', () => {
    expect(JSON.stringify(financialPayloadCopy(answer, may(FIELDS.financialsAdspendView, FIELDS.financialsMarginsView), keys))).not.toContain('profitAfterAdsTax')
  })
  it('🔴 with margins, without the sales of the shop: not "loses money over" either, for the profit and the ads cost stand beside it', () => {
    expect(JSON.stringify(financialPayloadCopy(answer, may(FIELDS.financialsAdspendView, FIELDS.financialsMarginsView), keys))).not.toMatch(/losesOver/)
  })
  it('with both rights both are', () => {
    expect(financialPayloadCopy(answer, may(FIELDS.financialsAdspendView, FIELDS.financialsRevenueView, FIELDS.financialsMarginsView), keys)).toEqual(answer)
  })
})
