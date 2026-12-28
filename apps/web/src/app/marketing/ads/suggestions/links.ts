/** Where the things behind a question open. */
import type { AdsTodayAsk, AdsTodayKind } from '@nexus/shared/ads-today'

export const ADS = '/marketing/ads'
export const RULES = `${ADS}/rules-automation`
/** The page of the rules of a kind; null: they have none of their own. */
export const KIND_PAGE: Readonly<Partial<Record<AdsTodayKind, { href: string; name: string }>>> = {
  bid: { href: `${RULES}/bid`, name: 'Bids' }, budget: { href: `${RULES}/budget`, name: 'Budgets' }, place: { href: `${RULES}/placement`, name: 'Placements' }, new: { href: `${RULES}/keyword-harvest`, name: 'Keyword harvest' }, block: { href: `${RULES}/negative-targeting`, name: 'Negative targeting' }, ai: { href: `${ADS}/ai-advertising`, name: 'AI Advertising' },
}
export function ruleOf(kind: AdsTodayKind, r: { id: string | null; ebay: boolean; goal?: boolean }): string | null {
  if (r.goal) return `${KIND_PAGE.ai!.href}${r.id ? `?plan=${encodeURIComponent(r.id)}` : ''}`
  if (r.ebay) return `${ADS}/ebay/automation`
  return r.id ? `${KIND_PAGE[kind]?.href ?? `${RULES}/automations`}?rule=${encodeURIComponent(r.id)}` : null
}
export const askerHref = (a: AdsTodayAsk): string | null => (a.by.kind === 'goal' || a.by.kind === 'ebay_rule' || a.by.kind === 'rule' ? ruleOf(a.kind, { id: a.by.id, ebay: a.by.kind === 'ebay_rule', goal: a.by.kind === 'goal' }) : null)
export const placeHref = (a: AdsTodayAsk): string | null => (!a.campaign ? null : a.channel === 'ebay' ? `${ADS}/ebay/campaigns/${encodeURIComponent(a.campaign.id)}` : `${ADS}/campaigns/${encodeURIComponent(a.campaign.id)}`)
/** The ad group of a question, with its keywords; the one it is about is marked there. eBay has no page of an ad group. */
export const groupHref = (a: AdsTodayAsk): string | null => (a.channel === 'ebay' || !a.campaign || !a.group ? null : `${placeHref(a)}/ad-groups/${encodeURIComponent(a.group.id)}?tab=targets${a.target ? `&focus=${encodeURIComponent(a.target)}` : ''}`)
export const APPROVALS = '/fleet/approvals'
