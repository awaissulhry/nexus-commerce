/**
 * What the page "New campaign", its makers and Excel say about money, for a person who may not see it.
 *
 *   keys       MAKERS_MONEY: the money keys of these answers that the shared list (lib/auth/financial-fields.ts) does not name
 *   sentences  a refusal or a warning that quotes an amount or a rate keeps its words, and the amount goes
 *   files      a file of changes is bids and budgets from top to bottom: it is closed (`adMoneyOnly`, lib/auth/sees-money.ts)
 *
 * The same switch as the filter of all answers (field-filter.ts). A draft is a person's own words and goes back to them as it is.
 */
import type { FastifyReply, FastifyRequest } from 'fastify'
import { FIELDS } from '@nexus/shared/permissions'
import { financialPayloadCopy, type MoneyKeys } from '../../../lib/auth/field-filter.js'
import type { ResolvedPermissions } from '../../../lib/auth/rbac.js'
import { answerWithoutLimit, seesLimit } from '../../../lib/auth/limit-words.js'
import { seesMoney } from '../../../lib/auth/sees-money.js'

const keys = (right: string, names: readonly string[]) => Object.fromEntries(names.map((k) => [k, right]))
const both = [FIELDS.financialsMarginsView, FIELDS.financialsRevenueView] as const
export const MAKERS_MONEY: MoneyKeys = {
  // A start: what its campaigns may spend a day, and what they bid.
  ...keys(FIELDS.financialsAdspendView, ['dailyBudgetCents', 'startBidCents', 'fromCents', 'toCents', 'bidNowCents', 'plannedBidCents', 'bidMinCents', 'bidMaxCents', 'targetCpaCents', 'cpcCents', 'baseCents', 'accountMedianCpcCents', 'suggestedCents', 'ebaySuggestedCents', 'bidDeltaEur', 'maxDailySpendCents', 'budgetMaxCents', 'bidEur', 'budgetEur', 'defaultBidEur', 'dailyBudgetEur', 'dailyBudgetTotal']),
  // eBay: the rate of an ad and what a sale carries, as the tool that reads eBay ads for Claude has them.
  ...keys(FIELDS.financialsAdspendView, ['ratePct', 'computedRatePct', 'currentRatePct', 'forecastMonthlyFeeCents', 'trailingSales30dCents', 'formula']),
  // What is left of a sale, and what a product sold: not the money of the ads.
  ...keys(FIELDS.financialsMarginsView, ['earnsPct', 'earnsPctTax', 'breakEvenPct', 'breakEvenAdRatePct', 'breakEvenTax', 'losing']), ...keys(FIELDS.financialsRevenueView, ['soldCents']),
  // What a sale of some products leaves, and the costs and the tax of one that loses money: with them the sales can be counted, so both rights.
  earns: both, earnsTax: both, costsCents: both, taxCents: both,
}
const SAID = new Set(['error', 'message', 'reason', 'why', 'blocked', 'problems', 'warnings', 'refusals', 'blockers', 'errorSummary', 'summary', 'timeline', 'note', 'rateSource'])
const AMOUNT = /(?:[€£$¥]|\b(?:EUR|GBP|USD|SEK|PLN|JPY)\b)\s?[-−]?\d[\d.,]*|\d[\d.,]*\s?(?:[€£$¥%¢]|(?:EUR|GBP|USD|SEK|PLN|JPY|kr|zł)(?![\w]))/g
/** Pure. */
export const withoutAmounts = (words: string): string => words.replace(AMOUNT, '(hidden)')
const plain = (value: unknown, said: boolean): unknown =>
  typeof value === 'string' ? (said ? withoutAmounts(value) : value)
    : Array.isArray(value) ? value.map((x) => plain(x, said))
      : value !== null && typeof value === 'object' && [Object.prototype, null].includes(Object.getPrototypeOf(value) as null) ? Object.fromEntries(Object.entries(value).map(([k, v]) => [k, plain(v, said || SAID.has(k))]))
        : value

const NOBODY: ResolvedPermissions = { isOwner: false, permissions: new Set() }
/** A `preSerialization` for one route. `more`: money keys whose name says nothing, in the answer of that route only. */
export const makersMoney = (more: readonly string[] = []) => {
  const extra = { ...MAKERS_MONEY, ...keys(FIELDS.financialsAdspendView, more) }
  return async (request: FastifyRequest, _reply: FastifyReply, payload: unknown): Promise<unknown> => {
    if (seesMoney(request)) return payload
    const rights = request.__rbacResolved ?? NOBODY, left = financialPayloadCopy(payload, rights, extra), out = seesLimit(rights) ? left : answerWithoutLimit(left)
    return rights.permissions.has(FIELDS.financialsAdspendView) ? out : plain(out, false)
  }
}
