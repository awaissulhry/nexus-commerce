/**
 * Drafts: changes a person keeps for later. They stand in this browser, at the place and in the shape the old Allocation Map
 * wrote them, so every old one opens. A draft may hold more than budgets (bids, places, goals, very low bids, on and off). Pure.
 */
import type { CampDraft, Camp } from './camps'
import { partsOfKey } from './camps'
import { euro, many } from '../../_parts/money/format'

/** One change of one campaign, ad group or keyword, as it was always stored. */
export interface StagedChange {
  entityType?: 'campaign' | 'adgroup' | 'target'; budgetCents?: number; minCents?: number | null; maxCents?: number | null; suppress?: boolean
  biddingStrategy?: string; targetAcos?: number | null; placements?: { tos?: number; pdp?: number; ros?: number }; bidCents?: number; status?: string
  /** What it is called, for the list of the draft. Old drafts do not have it. */
  name?: string
  /** Its money, and what it was when it was kept (in words, by the name of the field): only to show. Old drafts do not have them. */
  currency?: string; was?: Readonly<Record<string, string>>
}
export interface Draft { id: string; name: string; changes: Record<string, StagedChange>; createdAt: number }
export const DRAFTS_KEY = 'cp.scenarios.v1'

export function readDrafts(text: string | null): Draft[] {
  try {
    const v = JSON.parse(text ?? '[]') as unknown
    return Array.isArray(v) ? v.filter((d): d is Draft => !!d && typeof (d as Draft).id === 'string' && typeof (d as Draft).name === 'string' && !!(d as Draft).changes && typeof (d as Draft).changes === 'object').sort((a, b) => (b.createdAt ?? 0) - (a.createdAt ?? 0)) : []
  } catch { return [] }
}
/** What the boxes of the list hold now, as a draft. The start value and "Nexus may" are settings, not money: they stay out. */
export function changesOf(d: CampDraft, camps: readonly Camp[]): { changes: Record<string, StagedChange>; left: number } {
  const changes: Record<string, StagedChange> = {}, left = new Set<string>()
  for (const [key, v] of Object.entries(d)) {
    const [id, f] = partsOfKey(key), c = camps.find((x) => x.id === id)
    if (!c) continue
    if (f === 'start' || f === 'may' || typeof v === 'boolean') { left.add(key); continue }
    changes[c.line.id] = { ...changes[c.line.id], entityType: 'campaign', ...(f === 'budget' ? { budgetCents: v! } : f === 'low' ? { minCents: v } : { maxCents: v }) }
  }
  return { changes, left: left.size }
}

const LANES = [['tos', 'PLACEMENT_TOP', 'top of search'], ['pdp', 'PLACEMENT_PRODUCT_PAGE', 'product pages'], ['ros', 'PLACEMENT_REST_OF_SEARCH', 'rest of search']] as const
const TYPES: Readonly<Record<string, string>> = { LEGACY_FOR_SALES: 'down only', AUTO_FOR_SALES: 'up and down', MANUAL: 'fixed' }
/** "Budget €12, top of search 60%": what one line of a draft changes. */
export function changeWords(s: StagedChange, currency: string | null): string {
  const m = (c: number | null | undefined) => (c == null ? 'none' : euro(c, currency))
  return [
    s.budgetCents != null && `budget ${m(s.budgetCents)}`, s.minCents !== undefined && `lowest ${m(s.minCents)}`, s.maxCents !== undefined && `highest ${m(s.maxCents)}`, s.suppress === true && 'very low bids', s.suppress === false && 'bids back',
    s.targetAcos != null && `goal ACoS ${Math.round(s.targetAcos * 1000) / 10}%`, s.biddingStrategy && `bidding ${TYPES[s.biddingStrategy] ?? s.biddingStrategy}`, ...LANES.map(([k, , w]) => s.placements?.[k] != null && `${w} ${s.placements[k]}%`), s.bidCents != null && `bid ${m(s.bidCents)}`, s.status && `status ${s.status.toLowerCase()}`,
  ].filter(Boolean).join(', ').replace(/^./, (c) => c.toUpperCase())
}
/**
 * The changes as `POST /budget-manager/scenario/commit` takes them. "Up and down" and "fixed" stay out: the bidding type is down
 * only. A side that is not in the draft is left out: `null` would clear it.
 */
export function commitOf(changes: Readonly<Record<string, StagedChange>>, marketOf: (id: string) => string | null | undefined): Array<Record<string, unknown>> {
  return Object.entries(changes).flatMap(([id, s]): Array<Record<string, unknown>> => {
    const type = s.entityType ?? 'campaign', one = (kind: string, more: Record<string, unknown> = {}) => ({ entityType: type, entityId: id, ...(type === 'campaign' ? { campaignId: id } : {}), kind, ...more })
    if (type !== 'campaign') return [...(s.bidCents != null ? [one(type === 'adgroup' ? 'adgroupBid' : 'targetBid', { bidCents: s.bidCents })] : []), ...(s.status ? [one(type === 'adgroup' ? 'adgroupStatus' : 'targetStatus', { status: s.status })] : [])]
    return [
      ...(s.minCents !== undefined || s.maxCents !== undefined ? [one('limit', { marketplace: marketOf(id) ?? undefined, ...(s.minCents !== undefined ? { minCents: s.minCents } : {}), ...(s.maxCents !== undefined ? { maxCents: s.maxCents } : {}) })] : []),
      ...(s.budgetCents != null ? [one('budget', { budgetCents: s.budgetCents })] : []),
      ...(s.suppress === true ? [one('suppress')] : s.suppress === false ? [one('restore')] : []), ...(s.biddingStrategy === 'LEGACY_FOR_SALES' ? [one('biddingStrategy', { biddingStrategy: s.biddingStrategy })] : []),
      ...(s.targetAcos != null ? [one('targetAcos', { targetAcos: s.targetAcos })] : []), ...(s.placements ? [one('placement', { placements: s.placements })] : []),
    ]
  })
}
export const leftOutOf = (changes: Readonly<Record<string, StagedChange>>): number => Object.values(changes).filter((s) => s.biddingStrategy && s.biddingStrategy !== 'LEGACY_FOR_SALES').length

/** A standing rule can hold a budget, a goal and places of a campaign; it is made switched off. `out`: what it cannot hold. */
export function ruleOf(changes: Readonly<Record<string, StagedChange>>): { actions: Array<Record<string, unknown>>; out: number } {
  const actions: Array<Record<string, unknown>> = []; let out = 0
  for (const [id, s] of Object.entries(changes)) {
    if ((s.entityType ?? 'campaign') !== 'campaign') { out++; continue }
    if (s.budgetCents != null) actions.push({ type: 'set_daily_budget', budgetEur: s.budgetCents / 100, campaignId: id })
    if (s.targetAcos != null) actions.push({ type: 'set_campaign_target_acos', targetAcos: s.targetAcos, campaignId: id })
    for (const [k, placement] of LANES) if (s.placements?.[k] != null) actions.push({ type: 'set_placement_multiplier', placement, percentage: s.placements[k], campaignId: id })
    if (s.minCents !== undefined || s.maxCents !== undefined || s.suppress !== undefined || s.biddingStrategy) out++
  }
  return { actions, out }
}
/** "4 campaigns", "4 campaigns, 12 ad groups and keywords". */
export function sizeWords(changes: Readonly<Record<string, StagedChange>>): string {
  const all = Object.values(changes), camps = all.filter((s) => (s.entityType ?? 'campaign') === 'campaign').length, below = all.length - camps
  return [camps && many(camps, 'campaign'), below && many(below, 'ad group or keyword', 'ad groups and keywords')].filter(Boolean).join(', ') || 'Nothing'
}
