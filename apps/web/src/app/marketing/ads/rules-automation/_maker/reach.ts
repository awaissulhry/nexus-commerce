/** Places a rule holds but can never change: another market, or a kind of ad that it cannot move. Pure. */
import { MARKET_NAME } from '../../_shell/adsMarkets'
import { allGroups, type RuleDraft } from './draft'
import type { Known } from './groups'
import { KINDS } from './kinds'

export interface Out { id: string; why: string }
const PROGRAM: Record<string, string> = { SP: 'Sponsored Products', SB: 'Sponsored Brands', SD: 'Sponsored Display' }
/** Judged on the campaign as it is now; on what the rule stored when the campaign is not in the list any more. */
export function outside(d: RuleDraft, k: Known): Out[] {
  const why = (market: string | null | undefined, program: string | null | undefined): string | null =>
    (d.market && market !== undefined && market !== d.market ? (market ? `in ${MARKET_NAME[market] ?? market}` : 'without a market') : d.kind === 'placement' && program && program !== 'SP' ? PROGRAM[program] ?? program : null)
  if (KINDS[d.kind].groups) return allGroups(d).flatMap((g) => { const c = k.campaigns.get(g.campaignId), w = c ? why(c.market, c.program) : null; return w ? [{ id: g.id, why: w }] : [] })
  return d.campaigns.flatMap((c) => { const now = k.campaigns.get(c.id), w = now ? why(now.market, now.program) : why(c.marketplace, c.adProduct); return w ? [{ id: c.id, why: w }] : [] })
}
/** "2 are in Germany, 1 is Sponsored Display", the most first. */
export function outsideSaid(out: readonly Out[]): string {
  const n = new Map<string, number>()
  for (const o of out) n.set(o.why, (n.get(o.why) ?? 0) + 1)
  return [...n].sort((a, b) => b[1] - a[1]).map(([w, c]) => `${c} ${c === 1 ? 'is' : 'are'} ${w}`).join(', ')
}
