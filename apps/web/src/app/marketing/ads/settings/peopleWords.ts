/** Ads settings › Who may do what: the changes of settings in one list, the newest first. Pure (`peopleWords.vitest.test.ts`). */
import type { AdsLimitRow } from '@nexus/shared/ads-settings'
import { adsMarketName } from '@nexus/shared/ads-places'
import type { HistoryVersion, StrategyValues } from '../rules-automation/control-room/strategy/strategyApi'
import { historyLine } from '../rules-automation/control-room/strategy/strategyWords'

/** A role with the rights it gives, and how many people have it now. */
export interface Role { id: string; name: string; permissions: string[]; isOwner: boolean; memberCount: number }
/** The team of one business (`/workspaces/<id>/members`), or the roles of a Nexus without business profiles (`/team/roles`). */
export type RolesAnswer = { roles: Role[] } | { members: Array<{ status: string; roles: Array<{ role: { id: string } }> }>; roles: Array<{ id: string; key: string; name: string; permissions: string[] }> }
/** With business profiles the old address answers nobody (410): the roles are the ones of this business. */
export const rolesAt = (business: string | null): string => (business ? `/workspaces/${encodeURIComponent(business)}/members` : '/team/roles')
/** The roles that somebody has, and the owner's. A person whose access was taken away does not count. */
export function rolesOf(a: RolesAnswer): Role[] {
  const all = 'members' in a ? a.roles.map((r): Role => ({ id: r.id, name: r.name, permissions: r.permissions, isOwner: r.key === 'OWNER', memberCount: a.members.filter((m) => m.status === 'active' && m.roles.some((x) => x.role.id === r.id)).length })) : a.roles
  return all.filter((r) => r.isOwner || r.memberCount > 0)
}
export interface Control { id: string; at: string; by: string; kind: string; what: string; from: string | null; to: string | null }
export interface LogLine { id: string; at: string; by: string; where: string; what: string; href: string; /** A change of limits: it can go back as long as its line is there. */ limit: { version: HistoryVersion; row: AdsLimitRow } | null }
const ROOM = '/marketing/ads/rules-automation/control-room'
const WHERE: Readonly<Record<string, [string, string]>> = { 'account-level': ['Control room', ROOM], stop: ['Stop all', ROOM], start: ['Stop all', ROOM], brakes: ['Emergency brakes', '/marketing/ads/settings?tab=limits'], 'tax-out': ['Automation', '/marketing/ads/settings?tab=automation'], 'rule-level': ['A rule', '/marketing/ads/rules-automation/automations'], 'automation-level': ['Control room', ROOM], 'engine-level': ['Control room', ROOM], 'campaign-allowed': ['Let in a campaign', '/marketing/ads/settings?tab=connections'] }

/** The two values of one recorded change of limits. */
const sides = (c: HistoryVersion['changes'][number]): { from: unknown } | null => { const v = (c.field ? c[c.field] : null) ?? c.value; return v && typeof v === 'object' && !Array.isArray(v) && 'from' in v ? (v as { from: unknown }) : null }
/** The history names the parts of a group as they are stored; a save takes them by these names. */
const PARTS: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  target: { targetKind: 'kind', targetPct: 'pct', targetLoPct: 'loPct', targetHiPct: 'hiPct' },
  harvest: { harvestMinOrders: 'minOrders', harvestMinClicks: 'minClicks', harvestMaxAcosPct: 'maxAcosPct', harvestWindowDays: 'windowDays' },
  negate: { negateMinClicks: 'minClicks', negateMinSpendCents: 'minSpendCents', negateMaxOrders: 'maxOrders', negateWindowDays: 'windowDays' },
  stop: { stopMethod: 'method', stopBidCents: 'bidCents' },
}
/** The band around a target is younger than the target: an older line of the history has none. */
const BAND = new Set(['targetLoPct', 'targetHiPct'])
/** undefined: a part of the group is not there (hidden from this person), so it cannot go back. */
function asSaved(field: string, was: unknown): unknown {
  const parts = PARTS[field]
  if (!parts || was === null || typeof was !== 'object') return was
  const v = was as Record<string, unknown>
  return Object.keys(parts).every((k) => v[k] !== undefined || BAND.has(k)) ? Object.fromEntries(Object.entries(parts).flatMap(([k, as]) => (v[k] === undefined ? [] : [[as, v[k]]]))) : undefined
}
/** What a save must hold to put the numbers of before back. The stage of a product is never set here, and hidden money cannot go back. */
export function backValues(v: HistoryVersion): StrategyValues {
  if (v.op === 'remove') return {}
  return Object.fromEntries(v.changes.flatMap((c) => { const s = c.campaignId || c.term || !c.field || c.field === 'goal' ? null : sides(c); const was = s ? asSaved(c.field!, s.from ?? null) : undefined; return was === undefined ? [] : [[c.field!, was]] }))
}
export function settingsLog(versions: Readonly<Record<string, readonly HistoryVersion[]>>, rows: readonly AdsLimitRow[], controls: readonly Control[], days = 30, now = Date.now()): LogLine[] {
  const limits = Object.entries(versions).flatMap(([market, list]) => list.flatMap((v): LogLine[] => {
    if (!v.at || now - Date.parse(v.at) > days * 86_400_000) return []
    const row = rows.find((r) => r.market === market && r.level === v.level && (v.level === 'MARKET' || r.scopeId === v.scopeId)) ?? null, name = !row || row.level === 'MARKET' ? adsMarketName(market) : row.name, said = historyLine(v, row?.currency ?? null)
    return [{ id: `l:${v.strategyId}:${v.version}`, at: v.at, by: v.actor, where: `Limits, ${name}`, what: said.changes.map((c) => c.replace(/ \((more|less)\)$/, '')).join('. ') || (v.op === 'remove' ? 'Own limits removed' : 'Saved'), href: `/marketing/ads/settings?tab=limits${row ? `&open=${encodeURIComponent(row.id)}` : ''}`, limit: row && row.version > 0 ? { version: v, row } : null }]
  }))
  const other = controls.map((c): LogLine => { const [where, href] = WHERE[c.kind] ?? ['Control room', ROOM]; return { id: c.id, at: c.at, by: c.by, where, what: `${c.what}${c.to ? `: ${c.from ? `${c.from} → ` : ''}${c.to}` : ''}`, href, limit: null } })
  return [...limits, ...other].sort((a, b) => b.at.localeCompare(a.at))
}
