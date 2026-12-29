/** The changes of the change log as the money pages list them: a line for each budget or %, together with the others of the same check. Pure. */
import { changeStateOf, type ChangeState } from '../../rules-automation/bid/_shared/delivery'
import { euro } from './format'

/** One row of `GET /advertising/changes`, as far as these pages read it. */
export interface ChangeRow {
  id: string; at: string; actor: string | null; origin: { kind: string; id: string | null; name: string }
  entity: { type: string; id: string; name: string | null }; campaign: { id: string; name: string | null } | null
  field: string; oldValue: string | null; newValue: string | null; reason: string | null
  /** The market of its campaign; null or absent when nobody knows it. */
  marketplace?: string | null
  delivery: { state: string; lastError: string | null } | null
  undoActionLogId: string | null; undoBlockedReason?: string
}
export interface MoneyChange {
  id: string; at: string; campaignId: string | null; name: string; market: string | null
  /** "Top of search", or null for a budget. */
  place: string | null
  from: string; to: string; /** The log has no two values, or this person may not see money. */ none?: boolean; why: string; state: ChangeState | null; error: string | null
  /** The handle to take it back; null: `blocked` says why not. */
  back: string | null; blocked: string | null; by: string; /** "Hourly plan", "Rule", "You". */ who: string
}
export const PLACE_NAMES: Record<string, string> = { PLACEMENT_TOP: 'Top of search', PLACEMENT_REST_OF_SEARCH: 'Rest of search', PLACEMENT_PRODUCT_PAGE: 'Product pages' }
export const STATE_SAID: Record<ChangeState, { word: string; tone: 'positive' | 'info' | 'neutral' | 'danger' | 'warning' }> = {
  live: { word: 'Done', tone: 'positive' }, sent: { word: 'On its way', tone: 'info' }, waiting: { word: 'On its way', tone: 'info' }, undone: { word: 'Taken back', tone: 'neutral' },
  failed: { word: 'Refused', tone: 'danger' }, cancelled: { word: 'Stopped', tone: 'neutral' }, replaced: { word: 'A newer one', tone: 'neutral' },
}
const BLOCKED: ReadonlyArray<[RegExp, string]> = [[/already undone/i, 'Taken back'], [/never reached amazon/i, 'Nothing was sent'], [/older than/i, 'Too old to take back'], [/no prior value/i, 'The old value is not known'], [/changed since|no longer stands/i, 'Changed again later'], [/gave back|give.?back/i, 'It gave a budget back']]
const blockedSaid = (why: string | undefined): string => (why ? BLOCKED.find(([r]) => r.test(why))?.[1] ?? 'Cannot be taken back' : 'Cannot be taken back')

const WHO: Record<string, string> = { rule: 'Rule', plan: 'Hourly plan', manual: 'You' }
/** Who a change came from. A rank schedule is an hourly plan for a person, a budget schedule is a schedule. */
export const whoSaid = (o: ChangeRow['origin'], actor: string | null): string => WHO[o.kind] ?? (o.kind === 'schedule' ? (/budget-schedule/.test(actor ?? '') ? 'Schedule' : 'Hourly plan') : /claude|mcp/i.test(actor ?? '') ? 'Claude' : /budget-manager/.test(actor ?? '') ? 'Budget Manager' : 'Nexus')
/** Only budgets and places: a line of anything else (a note of the engine) is not a change of money. */
export function moneyChanges(items: readonly ChangeRow[], currencyOf: (campaignId: string) => string | null | undefined): MoneyChange[] {
  return items.flatMap((r): MoneyChange[] => {
    const place = PLACE_NAMES[r.field] ?? null, id = r.campaign?.id ?? (r.entity.type === 'CAMPAIGN' ? r.entity.id : null)
    if (!place && r.field !== 'dailyBudget') return []
    const none = r.oldValue == null && r.newValue == null, said = (v: string | null) => { const n = v == null ? NaN : Number(v); return place ? `${Number.isFinite(n) ? Math.round(n) : 0}%` : Number.isFinite(n) ? euro(Math.round(n * 100), (id && currencyOf(id)) || 'EUR') : '–' }
    const state = changeStateOf({ delivery: r.delivery?.state, undoBlocked: r.undoBlockedReason, reason: r.reason })
    return [{ id: r.id, at: r.at, campaignId: id, name: r.campaign?.name ?? r.entity.name ?? 'A campaign', market: r.marketplace ?? null, place, from: said(r.oldValue), to: said(r.newValue), ...(none ? { none } : {}), why: r.reason?.trim() === r.origin.name.trim() ? '' : whySaid(r.reason), state, error: r.delivery?.lastError ?? null, back: r.undoActionLogId, blocked: r.undoActionLogId ? null : state === 'undone' ? 'Taken back' : blockedSaid(r.undoBlockedReason), by: r.origin.name, who: whoSaid(r.origin, r.actor) }]
  })
}
/** "€20.00 → €24.00", or only that it changed. */
export const moveSaid = (c: Pick<MoneyChange, 'from' | 'to' | 'none'>): string => (c.none ? 'Changed' : `${c.from} → ${c.to}`)
/** The writer's own note, without its signs and codes. */
export function whySaid(reason: string | null): string {
  if (/^\s*(?:rollback|undo)\b/i.test(reason ?? '')) return 'Taken back by hand'
  const t = (reason ?? '').replace(/^\s*(rule:|schedule:)\s*/i, '').replace(/\s*\((?:suggestion|rule|schedule|run|exec)[^)]*\)/gi, '').replace(/[🔴🟢🟡⚠️✅]/gu, '').trim()
  // The engine's own note is a code and the number of the rule ("set_daily_budget via rule …"): a rule acts only when all its checks are true.
  if (/^[a-z]+(_[a-z]+)*( [\d.]+%)? via rule\b/i.test(t)) return 'All its checks were true'
  return t ? t.charAt(0).toUpperCase() + t.slice(1) : ''
}
export interface Check { id: string; at: string; changes: MoneyChange[] }
const TICK = 15 * 60_000
/** The changes of one check stand together (rules and schedules look every 15 minutes), the newest first. */
export function checksOf(changes: readonly MoneyChange[]): Check[] {
  const out = new Map<string, Check>()
  for (const c of [...changes].sort((a, b) => b.at.localeCompare(a.at))) { const id = `${c.by}:${Math.floor(Date.parse(c.at) / TICK)}`, x = out.get(id) ?? { id, at: c.at, changes: [] }; x.changes.push(c); out.set(id, x) }
  return [...out.values()]
}
