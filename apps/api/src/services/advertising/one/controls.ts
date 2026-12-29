/**
 * The lines of the log that stand on no campaign: a switch, a stop, a rule, a schedule, a limit, a protected word. What it is about, and
 * from what to what, in the words of the pages. "Who switched this on?" is the first question to the log, so none of them may say only
 * that something was set (`history-kinds.vitest.test.ts` reads the actions from the code). Pure (`controls.vitest.test.ts`).
 */
import type { AdsOneChange } from '@nexus/shared/ads-one'
import { adsPlaceName } from '@nexus/shared/ads-places'
import { ebayLimitSaid, levelWord, taxOutWords } from '../ads-control-changes.service.js'

export interface ControlRow { actionType: string; entityType: string | null; entityId: string | null; payloadBefore: unknown; payloadAfter: unknown; evidence?: unknown }
/** `market`: a limit of a market has one, though it stands on no campaign. */
export type Said = Pick<AdsOneChange, 'what' | 'unit' | 'before' | 'after'> & { about: string; market?: string }
type Obj = Record<string, unknown>
const obj = (v: unknown): Obj => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Obj) : {})
const text = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim() : null)
const whole = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? Math.round(v) : null)
/** How far a rule may go, as its own page keeps it. */
const ruleLevel = (o: Obj): string | null => levelWord(o.autonomyLevel ?? o.mode)
const word = (what: AdsOneChange['what'], about: string, before: string | null, after: string | null): Said => ({ what, unit: 'word', about, before, after })

const REGION = new Intl.DisplayNames(['en'], { type: 'region' })
/** "IT" → "Italy". The shop writes the United Kingdom as UK. */
export function countryOf(market: string): string { try { return REGION.of(market === 'UK' ? 'GB' : market) ?? market } catch { return market } }

/** Became of a rule or a schedule, by the action that wrote it. */
const BECAME: Record<string, string> = {
  create_rule: 'New', update_rule: 'Changed', archive_rule: 'Archived', restore_rule: 'Back from the archive', delete_rule: 'Deleted', undo_rule_asks: 'Yes taken back',
  budget_schedule_create: 'New', budget_schedule_update: 'Changed', budget_schedule_delete: 'Deleted', rank_schedule_group_delete: 'Deleted',
}
/** What a person set inside a helper of Nexus. */
const HELPER: Record<string, string> = { BUDGET_POOL: 'Budget pool', COVERAGE_SET: 'Coverage of the searches', RANK_TARGET: 'Goal of a place in the search', HARVEST_POLICY: 'When a word is added', ADS_AUTOMATION_STATE: 'Target ACoS of the account' }
/** Pressed alone, a switch: on or off, and nothing else in the same save. */
const switched = (b: Obj, a: Obj): [string | null, string] | null => {
  const only = Array.isArray(a.fields) ? a.fields.length === 1 && a.fields[0] === 'enabled' : Object.keys({ ...b, ...a }).filter((k) => k !== '_mode' && k !== 'version').join() === 'enabled'
  return only && typeof a.enabled === 'boolean' ? [a.enabled ? 'Off' : 'On', a.enabled ? 'On' : 'Off'] : null
}
/** The two brakes, each only when it moved. An empty one stands on its usual value. */
function brakes(o: Obj, other: Obj, hidden: boolean): string | null {
  const n = whole(o.maxActionsPerHour), cents = whole(o.maxHourlySpendCentsEur), moved = (k: string) => k in o && o[k] !== other[k]
  const parts = [moved('maxActionsPerHour') && (n === null ? 'the usual number of changes an hour' : `${n} changes an hour`), moved('maxHourlySpendCentsEur') && !hidden && (cents === null ? 'the usual spend an hour' : `€${(cents / 100).toLocaleString('en-GB')} an hour`)].filter(Boolean)
  return parts.length ? parts.join(', ') : null
}
const pair = (o: Obj): string | null => (o.enabled === false || (o.minBidCents == null && o.maxBidCents == null) ? null : `${whole(o.minBidCents) ?? ''}|${whole(o.maxBidCents) ?? ''}`)
const cap = (o: Obj): string | null => (o.enabled === false || whole(o.dailyCapCents) === null ? null : String(whole(o.dailyCapCents)))

/** Null: no line of this kind. `nameOf`: the name of a rule or a schedule that is still there; `shop`: whose log it is. */
export function controlSaid(r: ControlRow, nameOf: (id: string) => string | null | undefined, hidden: boolean, shop: 'Amazon' | 'eBay' = 'Amazon'): Said | null {
  const b = obj(r.payloadBefore), a = obj(r.payloadAfter), note = text(obj(r.evidence).note), called = nameOf(r.entityId ?? '') ?? text(a.name) ?? text(b.name)
  switch (r.actionType) {
    case 'halt_automation': return word('stop_start', shop, 'Runs', 'Stopped')
    case 'resume_automation': return word('stop_start', shop, 'Stopped', 'Runs')
    case 'limit_stop': case 'limit_start': { const s = ebayLimitSaid(r)!; return word('stop_start', s.what, s.from === 'Running' ? 'Runs' : 'Stopped', s.to === 'Running' ? 'Runs' : 'Stopped') }
    // How far Nexus may go on one eBay campaign: the page names the campaign.
    case 'set_automation_policy': return b.posture !== a.posture || b.protected === a.protected ? word('rule_switch', '', text(b.posture), text(a.posture)) : word('rule_switch', '', b.protected ? 'Protected' : 'Not protected', a.protected ? 'Protected' : 'Not protected')
    case 'set_automation_mode': return word('rule_switch', shop, levelWord(b.globalMode), levelWord(a.globalMode))
    // The note is "<name> → <LEVEL>".
    case 'set_automation_level': return word('rule_switch', r.entityType === 'ADS_DIAL' ? shop : note?.split(' → ')[0] ?? 'A helper of Nexus', levelWord(b.autonomy ?? b.level), levelWord(a.autonomy ?? a.level))
    case 'set_rule_autonomy': return word('rule_level', called ?? note?.split(' → ')[0] ?? 'A rule', levelWord(b.level), levelWord(a.level))
    case 'confirm_harvest_auto': return word('rule_level', called ?? 'A rule', null, 'Auto')
    case 'clear_harvest_auto': return word('rule_level', called ?? 'A rule', 'Auto', 'Not Auto any more')
    case 'tune_engine_setting': return r.entityId === 'breaker' ? word('limit', 'Brakes of Nexus', brakes(b, a, hidden), brakes(a, b, hidden)) : word('helper', HELPER[r.entityType ?? ''] ?? 'A helper of Nexus', null, 'Changed')
    case 'create_rule': case 'update_rule': case 'archive_rule': case 'restore_rule': case 'delete_rule': case 'undo_rule_asks': { const on = r.actionType !== 'update_rule' ? null : ruleLevel(a) && ruleLevel(a) !== ruleLevel(b) ? [ruleLevel(b), ruleLevel(a)] as const : switched(b, a); return on ? word('rule_level', called ?? 'A rule', ...on) : word('rule', called ?? 'A rule', null, BECAME[r.actionType]!) }
    case 'budget_schedule_create': case 'budget_schedule_update': case 'budget_schedule_delete': case 'rank_schedule_group_delete': { const on = r.actionType === 'budget_schedule_update' ? switched(b, a) : null; return word('schedule', called ?? 'A schedule', on?.[0] ?? null, on?.[1] ?? BECAME[r.actionType]!) }
    case 'set_bid_policy': case 'delete_bid_policy': case 'set_spend_ceiling': case 'delete_spend_ceiling': {
      const o = { ...b, ...a }, bids = r.actionType.endsWith('bid_policy'), of = o.grain === 'MARKET' && text(o.scopeId) ? countryOf(String(o.scopeId)) : text(o.label) ?? 'Amazon', value = (x: Obj) => (hidden ? null : bids ? pair(x) : cap(x))
      return { what: 'limit', unit: bids ? 'range' : 'money', about: `${of}: ${bids ? 'older limit of the bids' : 'most that budgets may go up in a day'}`, before: value(b), after: value(a), ...(o.grain === 'MARKET' ? { market: String(o.scopeId) } : {}) }
    }
    case 'add_keyword_protection': case 'remove_keyword_protection': { const o = { ...b, ...a }, add = r.actionType.startsWith('add'), m = text(o.marketplace); return { ...word('protected', text(o.term) ?? 'A word', add ? null : 'Protected', add ? 'Protected' : 'Not any more'), ...(m ? { market: m } : {}) } }
    case 'set_tax_out': { const { from, to } = taxOutWords(b, a); return word('limit', `${adsPlaceName(r.entityId ?? '', null)}: what a sale leaves for ads`, from, to) }
    case 'tax_rate_moved': { const m = text(a.market) ?? text(b.market), pct = (v: unknown) => (typeof v === 'number' ? String(v) : null); return { what: 'limit', unit: 'percent', about: `${adsPlaceName(r.entityId ?? '', m)}: tax in the price`, before: pct(b.pct), after: pct(a.pct), ...(m ? { market: m } : {}) } }
    case 'create_dsp_campaign': return word('campaign_new', called ?? 'A campaign', null, null)
    default: return null
  }
}

/** A level of an engine, and "May Nexus change it" of a campaign, from the log of the platform. */
export function switchSaid(r: { action: string; entityId: string; before: unknown; after: unknown; metadata: unknown }, engineName: (key: string) => string): Said {
  const b = obj(r.before), a = obj(r.after), yes = (v: unknown) => (v === true ? 'Yes' : v === false ? 'No' : null)
  return r.action === 'set_live_writes' ? word('may', text(obj(r.metadata).campaignName) ?? 'A campaign', yes(b.liveBidWritesEnabled), yes(a.liveBidWritesEnabled)) : word('rule_switch', engineName(r.entityId), levelWord(b.mode), levelWord(a.mode))
}

/** The numbers of Ads settings › Limits and of the letter, by their column. Any other one stands under the label it was saved with. */
const LIMIT: Record<string, string> = {
  minBidCents: 'lowest bid', maxBidCents: 'highest bid', maxChangePct: 'most a bid may move at once', monthlySpendCapCents: 'most to spend in a month', targetPct: 'target', targetLoPct: 'target, from', targetHiPct: 'target, up to', targetKind: 'kind of target', goal: 'goal', goalNote: 'words to the goal',
  maxActionsPerRun: 'most changes in one look', protect: 'protected', stopBidCents: 'bid of a stop', stopMethod: 'way of a stop', exploreBudgetCents: 'money to try things in a day', claudeAutonomy: 'what Claude may do alone',
}
const valueOf = (v: unknown): string | null => (v == null || v === '' ? null : typeof v === 'boolean' ? (v ? 'Yes' : 'No') : typeof v === 'string' ? (/^[A-Z][A-Z_]+$/.test(v) && v !== 'ACOS' && v !== 'ROAS' ? `${v[0]}${v.slice(1).toLowerCase().replace(/_/g, ' ')}` : v) : typeof v === 'number' ? String(v) : 'Changed')
/** Each number that a save of the limits moved, as a line of its own: "Italy: highest bid, €0.70 → €0.90". */
export function limitsSaid(r: { level: string; market: string; changes: unknown }, label: string | null, hidden: boolean): Said[] {
  const own = r.level.toUpperCase() === 'MARKET', of = r.market === 'ALL' ? 'Amazon' : own ? countryOf(r.market) : `${label?.replace(/\s\([A-Z]{2,3}\)$/, '') ?? 'A product'}, ${countryOf(r.market)}`
  return (Array.isArray(r.changes) ? r.changes.map(obj) : []).flatMap((c): Said[] => {
    const field = text(c.field); if (!field) return []
    const money = /Cents$/.test(field), said = LIMIT[field] ?? (text(c.label) ?? field).replace(/\s*\([^)]*\)/g, '').replace(/^[A-Z](?=[a-z])/, (x) => x.toLowerCase()), value = (v: unknown) => (money && hidden ? null : valueOf(v))
    return [{ what: 'limit', unit: money ? 'money' : /Pct$/.test(field) ? 'percent' : 'word', about: `${of}: ${said}`, before: value(c.from), after: value(c.to), ...(r.market === 'ALL' ? {} : { market: r.market }) }]
  })
}
