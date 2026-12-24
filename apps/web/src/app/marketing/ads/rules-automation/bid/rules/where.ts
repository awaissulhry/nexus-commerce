/**
 * Where a bid rule may act: a market, then all campaigns, one portfolio or one campaign, then all products, one product or
 * one variation. Pure. It counts with the same lists and the same "all of these at once" as the server, so the number stands
 * while a person picks; the server counts again when it saves and refuses a choice that no campaign fits.
 *
 * Campaigns that were picked one by one in the maker stay with the rule whatever is chosen here: only the maker changes them.
 */
import type { ReviewChange } from '@/design-system/patterns'
import type { ScopeOptionsAnswer } from '../../_shared/scopeFilter/scopeFilterModel'
import type { ScopeValue } from './ruleApi'
import type { StoredRule } from './ruleSettings'

export interface WhereDraft { market: string; camps: 'all' | 'port' | 'camp'; port: string; camp: string; prod: 'all' | 'line' | 'size'; line: string; size: string }

/** The campaigns the maker picked one by one; empty: none, the scope alone decides. */
export function pickedIn(rule: Pick<StoredRule, 'actions'>): string[] {
  const list = (Array.isArray(rule.actions) ? (rule.actions[0] as { campaigns?: unknown } | undefined) : undefined)?.campaigns
  return Array.isArray(list) ? [...new Set(list.map((c) => (typeof c === 'string' ? c : (c as { id?: unknown } | null)?.id)).filter((id): id is string => typeof id === 'string' && !!id))] : []
}

export function whereOf(rule: StoredRule, o: ScopeOptionsAnswer | null): WhereDraft {
  const p = rule.scopeProductId ?? '', line = o?.productLines.find((l) => l.id === p) ?? o?.productLines.find((l) => l.children?.some((c) => c.id === p))
  return {
    market: rule.scopeMarketplace ?? '', camps: rule.scopeCampaignId ? 'camp' : rule.scopePortfolioId ? 'port' : 'all', port: rule.scopePortfolioId ?? '', camp: rule.scopeCampaignId ?? '',
    prod: !p ? 'all' : line && line.id !== p ? 'size' : 'line', line: line?.id ?? p, size: line && line.id !== p ? p : '',
  }
}
/** Something is still to be picked. */
export const whereOpen = (d: WhereDraft): boolean => (d.camps === 'port' && !d.port) || (d.camps === 'camp' && !d.camp) || (d.prod !== 'all' && !d.line) || (d.prod === 'size' && !d.size)

const live = (o: ScopeOptionsAnswer) => o.campaigns.filter((c) => String(c.status ?? '').toUpperCase() !== 'ARCHIVED')
export const campaignsIn = (o: ScopeOptionsAnswer, market: string) => live(o).filter((c) => !market || c.marketplace === market)

export function coverOf(d: WhereDraft, picked: readonly string[], o: ScopeOptionsAnswer): { hit: number; of: number } {
  const all = live(o), only = new Set(picked), line = o.productLines.find((l) => l.id === d.line)
  const product = d.prod === 'all' ? null : new Set(d.prod === 'size' ? line?.children?.find((c) => c.id === d.size)?.campaigns ?? [] : [...(line?.campaigns ?? []), ...(line?.children ?? []).flatMap((c) => c.campaigns)])
  const hit = campaignsIn(o, d.market).filter((c) => (!only.size || only.has(c.id)) && (d.camps === 'all' || (d.camps === 'port' ? c.portfolioId === d.port : c.id === d.camp)) && (!product || product.has(c.id)))
  return { hit: hit.length, of: all.length }
}

export const scopeOf = (d: WhereDraft): ScopeValue => ({
  scopeMarketplace: d.market || null, scopePortfolioId: d.camps === 'port' ? d.port || null : null, scopeCampaignId: d.camps === 'camp' ? d.camp || null : null, scopeProductId: d.prod === 'size' ? d.size || null : d.prod === 'line' ? d.line || null : null,
})
export const sameWhere = (a: WhereDraft, b: WhereDraft): boolean => JSON.stringify(scopeOf(a)) === JSON.stringify(scopeOf(b))

/** What changes, in words, one line for each part. */
export function whereChanges(id: string, name: string, was: WhereDraft, now: WhereDraft, o: ScopeOptionsAnswer, marketName: (code: string) => string): ReviewChange[] {
  const line = (d: WhereDraft) => o.productLines.find((l) => l.id === d.line)
  const parts: Array<[string, string, (d: WhereDraft) => string]> = [
    ['market', 'Market', (d) => (d.market ? marketName(d.market) : 'All markets')],
    ['camps', 'Campaigns', (d) => (d.camps === 'port' ? o.portfolios.find((p) => p.externalPortfolioId === d.port)?.name ?? d.port : d.camps === 'camp' ? o.campaigns.find((c) => c.id === d.camp)?.name ?? d.camp : 'All')],
    ['prod', 'Products', (d) => (d.prod === 'all' ? 'All products' : d.prod === 'size' ? line(d)?.children?.find((c) => c.id === d.size)?.name ?? d.size : line(d)?.name ?? d.line)],
  ]
  return parts.flatMap(([key, what, say]) => (say(was) === say(now) ? [] : [{ id: `${id}#${key}`, where: name, what, now: say(was), next: say(now) }]))
}
