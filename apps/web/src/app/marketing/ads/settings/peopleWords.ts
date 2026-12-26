/** Ads settings › Who may do what: the changes of settings in one list, the newest first. Pure (`peopleWords.vitest.test.ts`). */
import type { AdsLimitRow } from '@nexus/shared/ads-settings'
import { adsMarketName } from '@nexus/shared/ads-places'
import type { HistoryVersion } from '../rules-automation/control-room/strategy/strategyApi'
import { historyLine } from '../rules-automation/control-room/strategy/strategyWords'

export interface Control { id: string; at: string; by: string; kind: string; what: string; from: string | null; to: string | null }
export interface LogLine { id: string; at: string; by: string; where: string; what: string; href: string; /** A change of limits: it can go back as long as its line is there. */ limit: { version: HistoryVersion; row: AdsLimitRow } | null }
const ROOM = '/marketing/ads/rules-automation/control-room'
const WHERE: Readonly<Record<string, [string, string]>> = { 'account-level': ['Control room', ROOM], stop: ['Stop all', ROOM], start: ['Stop all', ROOM], brakes: ['Emergency brakes', '/marketing/ads/settings?tab=limits'], 'tax-out': ['Automation', '/marketing/ads/settings?tab=automation'], 'rule-level': ['A rule', '/marketing/ads/rules-automation/automations'], 'automation-level': ['Control room', ROOM], 'engine-level': ['Control room', ROOM], 'campaign-allowed': ['Let in a campaign', '/marketing/ads/settings?tab=connections'] }

/** The two values of one recorded change of limits. */
const sides = (c: HistoryVersion['changes'][number]): { from: unknown } | null => { const v = (c.field ? c[c.field] : null) ?? c.value; return v && typeof v === 'object' && !Array.isArray(v) && 'from' in v ? (v as { from: unknown }) : null }
/** What a save must hold to put the numbers of before back. The stage of a product is never set here, and hidden money cannot go back. */
export function backValues(v: HistoryVersion): Record<string, unknown> {
  if (v.op === 'remove') return {}
  return Object.fromEntries(v.changes.flatMap((c) => { const s = c.campaignId || c.term || !c.field || c.field === 'goal' ? null : sides(c); return s ? [[c.field!, s.from ?? null]] : [] }))
}
export function settingsLog(versions: Readonly<Record<string, readonly HistoryVersion[]>>, rows: readonly AdsLimitRow[], controls: readonly Control[], days = 30, now = Date.now()): LogLine[] {
  const limits = Object.entries(versions).flatMap(([market, list]) => list.flatMap((v): LogLine[] => {
    if (!v.at || now - Date.parse(v.at) > days * 86_400_000) return []
    const row = rows.find((r) => r.market === market && r.level === v.level && (v.level === 'MARKET' || r.scopeId === v.scopeId)) ?? null, name = !row || row.level === 'MARKET' ? adsMarketName(market) : row.name, said = historyLine(v, row?.currency ?? null)
    return [{ id: `l:${v.strategyId}:${v.version}`, at: v.at, by: v.actor, where: `Limits, ${name}`, what: said.changes.map((c) => c.replace(/ \((raise|lower)\)$/, '')).join('. ') || (v.op === 'remove' ? 'Own limits removed' : 'Saved'), href: `/marketing/ads/settings?tab=limits${row ? `&open=${encodeURIComponent(row.id)}` : ''}`, limit: row && row.version > 0 ? { version: v, row } : null }]
  }))
  const other = controls.map((c): LogLine => { const [where, href] = WHERE[c.kind] ?? ['Control room', ROOM]; return { id: c.id, at: c.at, by: c.by, where, what: `${c.what}${c.to ? `: ${c.from ? `${c.from} → ` : ''}${c.to}` : ''}`, href, limit: null } })
  return [...limits, ...other].sort((a, b) => b.at.localeCompare(a.at))
}
