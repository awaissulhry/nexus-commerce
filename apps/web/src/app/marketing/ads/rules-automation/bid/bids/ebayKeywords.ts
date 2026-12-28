/**
 * The keywords of eBay as rows of the same list: the Ad Manager's own read of the level "keywords" (@nexus/shared/ads-manager)
 * gives them, one request for all. Pure mapping. eBay has no idea of a bid, no Brain and no hold per keyword; what nobody
 * measures there says so and is never 0.
 */
import type { AdsManagerKeywordLine, AdsManagerSetter } from '@nexus/shared/ads-manager'
import { gridRowOf, type BidGridRow, type OwnerKind } from './bidsModel'
import { campaignPage } from '../../../_shared/campaignPage'

export const EBAY_ROW = 'ebay:'
export const isEbayRow = (r: Pick<BidGridRow, 'targetId'>): boolean => r.targetId.startsWith(EBAY_ROW)
export const ebayKeywordId = (r: Pick<BidGridRow, 'targetId'>): string => r.targetId.slice(EBAY_ROW.length)
export const EBAY_NO_HELPER = 'On eBay a rule sets a bid or nobody does: a single keyword cannot be kept from it here'

const KIND: Record<AdsManagerSetter, OwnerKind> = { person: 'PERSON', rule: 'RULE', plan: 'PLAN', brain: 'BRAIN', engine: 'ENGINE', shop: 'ENGINE', nobody: 'NONE' }
const page = (campaign: string) => campaignPage('ebay', campaign)

export function ebayKeywordRow(l: AdsManagerKeywordLine): BidGridRow {
  const by = l.setBy, bid = l.bid?.bidCents
  const row = gridRowOf({
    targetId: `${EBAY_ROW}${l.id}`, text: l.name, match: l.match.toUpperCase(), portfolio: null,
    campaign: { id: l.campaign.id, name: l.campaign.name, href: page(l.campaign.id) }, adGroup: { id: l.group.id, name: l.group.name, href: `${page(l.campaign.id)}/ad-groups/${encodeURIComponent(l.group.id)}` },
    owner: by ? { kind: KIND[by.kind], name: by.name ?? '', id: by.id, contested: by.also.length > 0, alsoWrites: by.also.map((a) => ({ kind: KIND[a.kind], name: a.name ?? '', id: a.id })) } : { kind: 'NONE', name: '', id: null },
    market: l.market, currency: l.currency, ...(typeof bid === 'number' ? { bidNow: bid } : {}), bidNormal: null, heldLow: false, nightFloor: false,
    heldBy: null, lastChange: null, changes7d: 0, d7: { clicks: l.numbers.clicks ?? 0, orders: l.numbers.orders ?? 0, ...(l.numbers.spendCents != null ? { spend: l.numbers.spendCents } : {}), acosPct: l.numbers.acos },
    goal: null, auto: 'NONE', autoWhy: EBAY_NO_HELPER, delivery: null, brainProductId: null,
  }, l.market)
  // An eBay rule has its window under its own id in this list; nothing else of eBay opens here.
  const href = (kind: OwnerKind, id: string | null) => (kind === 'RULE' && id ? `/marketing/ads/rules-automation/bid?rule=${encodeURIComponent(`ebay:${id}`)}&tab=what` : null)
  return { ...row, ownerHref: href(row.owner.kind, row.owner.id), ownerWhy: false, others: row.others.map((o, i) => ({ ...o, href: href(o.kind, by?.also[i]?.id ?? null), why: false })), suggested: { kind: 'none', reason: 'eBay gives no idea here' } }
}
