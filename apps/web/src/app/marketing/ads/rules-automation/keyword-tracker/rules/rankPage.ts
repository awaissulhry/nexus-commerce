/**
 * What the page Rank & share brings to the shared list of rules and their window. Its rules change bids like the ones of the
 * page Bids, through the same routes, so the modes, the archive and the way back are theirs. What helped is another number: our
 * share of the searches that a rule changed, in the last full week before and in the newest one.
 */
import { plural } from '../../_searches/words'
import type { RulePage } from '../../_rules/page'
import type { BidRuleRow } from '../../bid/rules/bidRulesModel'
import { bidPage } from '../../bid/rules/bidPage'
import type { RulesNumbers } from '../rankTypes'

const ABOUT_SHARE = /\bshare of views\b|part of our views/i, ABOUT_PLACE = /place (in|among)|change of place/i
/** A rule about our share, or about searches: the server's words name what it looks at. */
export const isShareRule = (r: Pick<BidRuleRow, 'sentence'>): boolean => ABOUT_SHARE.test(r.sentence)
/** It looks at places that only a file of the person can bring. */
export const needsPlaces = (r: Pick<BidRuleRow, 'sentence'>): boolean => ABOUT_PLACE.test(r.sentence)
const pt = (v: number) => Math.round(v * 1000) / 10

export function rankPageOf(numbers: RulesNumbers | null): RulePage {
  const effect = (r: BidRuleRow) => numbers?.effects[r.id] ?? null
  return {
    ...bidPage,
    maker: (r) => (isShareRule(r) ? 'sov' : 'keyword-tracker'),
    list: { surface: 'ads-rank-rules', views: 'ads-rank-rules', file: 'rank-rules', before: { hidden: ['nextRun'], all: ['rule', 'mode', 'campaigns', 'last7', 'effect', 'lastRun', 'nextRun', 'market'] }, order: false, last: true, widths: { effect: 214 }, helped: 'Our share before → now' },
    helped: (r) => { const e = effect(r); if (!e) return null; const from = pt(e.from), to = pt(e.to); return { from, to, by: Math.round((to - from) * 10) / 10, good: to === from ? null : to > from, unit: '%' } },
    helpedWhy: (r) => (effect(r) ? `${plural(effect(r)!.searches, 'search', 'searches')} that it changed. The season also moves the share` : !numbers ? 'Not read yet' : r.changed7d.bids || r.last7d.written ? 'It needs a full week of Amazon after the change' : 'It changed no search that Amazon has a share for'),
  }
}
