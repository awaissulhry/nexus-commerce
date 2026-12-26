/** The rules of the business as the Ad Manager needs them: where each one works, its mode, and how its place is changed. */
import { adsMarketName } from '@nexus/shared/ads-places'
import { post } from './send'
import { getJson } from './read'
import { serverWords } from '../../_shared/serverWords'

export interface RuleOnBoard { id: string; name: string; description?: string | null; level: string; ceiling: string; category: string; categoryLabel?: string; scope: { kind: 'account' | 'portfolio' | 'campaign' | 'picked'; id: string | null; name: string | null; product?: { id: string; name: string | null } | null }; /** Only in this market. */ marketplace?: string | null; /** What it does; the first action holds its own switch, "ask" or "do it". */ actions?: unknown; week: { acted: number; proposed: number; failed: number } }
export const readRules = (signal?: AbortSignal): Promise<RuleOnBoard[]> => getJson<{ items: RuleOnBoard[] }>('/advertising/autonomy/rules', signal).then((x) => x.items ?? [])

/** Off · Watch · Ask me · Auto, always in this order. */
export const MODES: ReadonlyArray<readonly [string, string]> = [['OFF', 'Off'], ['OBSERVE', 'Watch'], ['PROPOSE', 'Ask me'], ['AUTO', 'Auto']]
/** Its own switch says "ask": on Auto and on Watch it asks before each change. */
export const asksItself = (r: Pick<RuleOnBoard, 'actions'>): boolean => (Array.isArray(r.actions) ? (r.actions[0] as { control?: unknown } | undefined)?.control : null) === 'manual'
/** The one word for how it runs, the same as in the list of its kind: a rule that asks by its own switch is on "Ask me". */
export const modeOf = (r: Pick<RuleOnBoard, 'level' | 'actions'>): string => (r.level !== 'OFF' && asksItself(r) ? 'PROPOSE' : r.level)
export const ASKS_ITSELF = 'This rule is set to ask first. Open the rule to change that'
/** Why this mode cannot be picked here; null = it can. This panel sets the level only, so it cannot make a rule that asks by its own switch do more. */
export function heldHere(r: Pick<RuleOnBoard, 'level' | 'ceiling' | 'actions'>, mode: string): string | null {
  const at = (level: string) => MODES.findIndex(([v]) => v === level)
  if (at(mode) > at(r.ceiling)) return 'This rule makes or stops things for ever, so you decide each one'
  return asksItself(r) && (mode === 'AUTO' || mode === 'OBSERVE') ? ASKS_ITSELF : null
}
export const modeWords = (level: string): string => MODES.find(([v]) => v === level)?.[1] ?? level
const KIND: Record<string, string> = { bid: 'Bids', budget: 'Budgets', placement: 'Places', harvest: 'Searches', negative: 'Searches' }
export const kindOf = (r: Pick<RuleOnBoard, 'category'>): string => KIND[r.category] ?? 'Other'
const marketOf = (r: Partial<RuleOnBoard>) => r.marketplace ?? null
/** "whole account", "only Boots Italy", "only Trail Boot in Germany": every limit of its place is said. */
export function placeWords(r: Pick<RuleOnBoard, 'scope'> & Partial<RuleOnBoard>): string {
  if (r.scope.kind === 'picked') return 'the campaigns picked in it'
  const only = [r.scope.kind === 'account' ? null : r.scope.name ?? r.scope.id, r.scope.product ? r.scope.product.name ?? 'one product' : null].filter(Boolean).join(', '), market = marketOf(r)
  return only || market ? `only ${[only, market && adsMarketName(market)].filter(Boolean).join(' in ')}` : 'whole account'
}
const TAB: Record<string, string> = { bid: 'bid', budget: 'budget', placement: 'placement', harvest: 'keyword-harvest', negative: 'negative-targeting' }
/** Today's page of the rule's kind; there it is opened and changed. */
export const ruleHref = (r: Pick<RuleOnBoard, 'id' | 'category'>): string => (TAB[r.category] ? `/marketing/ads/rules-automation/${TAB[r.category]}?rule=${encodeURIComponent(r.id)}` : `/marketing/ads/rules-automation/automations?rule=${encodeURIComponent(r.id)}`)

/** Null when it worked, else the reason. */
export async function setMode(id: string, level: string): Promise<string | null> {
  try { const { status, body } = await post({ method: 'PATCH', path: `/api/advertising/autonomy/rules/${encodeURIComponent(id)}`, body: { level } }); return status < 300 && body.ok !== false ? null : serverWords(body.message ?? body.error, { status }) } catch { return 'No answer from Nexus.' }
}
export interface Place { scopeMarketplace: string | null; scopePortfolioId: string | null; scopeCampaignId: string | null; scopeProductId: string | null }
export const EVERYWHERE: Place = { scopeMarketplace: null, scopePortfolioId: null, scopeCampaignId: null, scopeProductId: null }
/** Where it works now, whole, so "Take back" gives all of it back. Null: it names its campaigns itself. */
export const placeOf = (r: RuleOnBoard): Place | null => (r.scope.kind === 'picked' ? null : { scopeMarketplace: marketOf(r), scopePortfolioId: r.scope.kind === 'portfolio' ? r.scope.id : null, scopeCampaignId: r.scope.kind === 'campaign' ? r.scope.id : null, scopeProductId: r.scope.product?.id ?? null })
/** A rule works in one place: the new one replaces the old one. Null when it worked, else the reason. */
export async function setPlace(id: string, place: Place): Promise<string | null> {
  try { const { status, body } = await post({ method: 'PATCH', path: `/api/advertising/autonomy/rules/${encodeURIComponent(id)}/scope`, body: { ...place } }); return status < 300 && body.ok !== false ? null : serverWords(body.message ?? body.error, { status }) } catch { return 'No answer from Nexus.' }
}
