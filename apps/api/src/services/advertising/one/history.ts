/**
 * GET /advertising/one/history — every change of a campaign, an ad group or a portfolio: who, what, from what to what, why,
 * did the shop take it, and can it go back. Amazon: the change feed of all pages (ads-changes.service.ts), so a line here and a
 * line there never disagree. eBay: its own log, and the changes of its rules, which can go back.
 */
import type { AdsOneBackState, AdsOneChange, AdsOneHistory, AdsOneKind } from '@nexus/shared/ads-one'
import prisma from '../../../db.js'
import { listChanges, type ChangeRow } from '../ads-changes.service.js'
import type { ManagerRights } from '../manager/query.js'
import { read } from '../manager/run.js'
import { rollbackWindowMsFor } from '../rollback.service.js'
import { stoodAt } from '../../marketing/ebay-take-back.js'
import { keywordWords } from '@nexus/shared/ads-manager'
import { controlSaid } from './controls.js'
import { campaignAt, groupAt, portfolioAt, type OneAt } from './where.js'

export interface HistoryQuery { campaign?: string; group?: string; portfolio?: string; from: Date; to: Date; limit: number }

/** Every field and every action the ads log writes, as one plain kind (`history-kinds.vitest.test.ts` reads them from the code). */
export const FIELD: Record<string, AdsOneKind> = {
  dailyBudget: 'budget', AD_BUDGET_UPDATE: 'budget', bid: 'bid', AD_BID_UPDATE: 'bid', defaultBid: 'start_bid', status: 'status', AD_ENTITY_STATE_UPDATE: 'status', name: 'name', portfolioId: 'portfolio', AD_CAMPAIGN_PORTFOLIO_UPDATE: 'portfolio',
  PLACEMENT_TOP: 'place_top', PLACEMENT_REST_OF_SEARCH: 'place_rest', PLACEMENT_PRODUCT_PAGE: 'place_page', update_placement_bidding: 'places', biddingStrategy: 'bidding_type', AD_BIDDING_STRATEGY_UPDATE: 'bidding_type', startDate: 'first_day', endDate: 'last_day', targetAcos: 'target_acos', set_campaign_goal: 'target_acos',
  dailyBudgetCurrency: 'currency', existence: 'found', AD_CAMPAIGN_NAME_UPDATE: 'name', bid_set_by_engine: 'bid', set_campaign_authority_pins: 'locks', set_campaign_bid_bounds: 'limits_bid', set_campaign_budget_bounds: 'limits_budget', set_campaign_own_bid_limit: 'limit_own',
  AD_PORTFOLIO_UPDATE: 'cap', AD_PORTFOLIO_CREATE: 'portfolio_new', create_campaign: 'campaign_new', retire_negative: 'block_gone', keep_paused: 'kept_off', release_kept_paused: 'kept_off_over', kept_paused_ended: 'kept_off_over', kept_paused_refused: 'kept_off_no',
  coverage_engine_observe: 'page_one_saw', launch_verification: 'checked', reconcile_verification: 'checked', set_harvest_destination: 'harvest_place', create_sd_creative: 'picture', update_sd_creative: 'picture', create_ad_asset: 'picture', custom_event: 'note',
  bulksheet_create_campaign: 'campaign_new', bulksheet_create_ad_group: 'group_new', bulksheet_create_ad_target: 'keyword_new', bulksheet_create_product_ad: 'ad_new', create_keyword: 'keyword_new', create_target: 'product_new', create_negative_keyword: 'block', create_negative_product_target: 'block', create_product_ad: 'ad_new', create_ad_group: 'group_new',
}
const MONEY = new Set<string>(['budget', 'bid', 'start_bid', 'cap']), PERCENT = new Set<string>(['place_top', 'place_rest', 'place_page', 'target_acos'])
const LIMITS = new Set<string>(['limits_bid', 'limits_budget'])

/** A sentence of the log without its amounts: "bid 45¢ exceeds the 40¢ ceiling" → "bid … exceeds the … ceiling". */
export const withoutAmounts = (text: string): string => text.replace(/(?:[€£$]|\b(?:EUR|GBP|SEK|PLN|USD)\s)\s?\d[\d.,]*\d|(?:[€£$]|\b(?:EUR|GBP|SEK|PLN|USD)\s)\s?\d|\d[\d.,]*\s?(?:¢|€|£|\$|(?:EUR|GBP|SEK|PLN|USD|cents?)\b)/g, '…')
/** The raw words of a shop that refused, for the same person: there a bid stands without its currency, so every number goes but a percent and the code of the answer. */
export const refusalWithoutAmounts = (text: string, gone = '…'): string => text.replace(/(?<!HTTP )(?<![\w.,])\d(?:[\d.,]*\d)?(?![\w%]|\s%|[.,]\d)/g, gone)
interface Changed { field: string; oldValue: string | null; newValue: string | null; reason: string | null; evidence?: unknown; delivery?: { lastError: string | null } | null; stopped?: { why?: string } }
/**
 * A change for a person who may not see ad spend: that it changed, who, when and what became of it stay; what it was and is now, the
 * reason and the numbers behind it go. A number under a kind nobody knows yet counts as money.
 */
export function changeWithoutMoney<T extends Changed>(r: T): T {
  const kind = FIELD[r.field], value = (v: string | null) => (v == null || (kind ? MONEY.has(kind) || LIMITS.has(kind) : Number.isFinite(Number(v))) ? null : withoutAmounts(v))
  return {
    ...r, oldValue: value(r.oldValue), newValue: value(r.newValue), reason: null, ...('evidence' in r ? { evidence: null } : {}),
    ...(r.delivery?.lastError ? { delivery: { ...r.delivery, lastError: refusalWithoutAmounts(withoutAmounts(r.delivery.lastError)) } } : {}), ...(r.stopped?.why ? { stopped: { ...r.stopped, why: withoutAmounts(r.stopped.why) } } : {}),
  }
}
/** What a line of the log kept before and after it, for the same person: its words and its yes and no. No number, and no amount in a sentence. */
export function snapshotWithoutMoney(v: unknown): unknown {
  if (typeof v === 'number' || (typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v)))) return null
  if (typeof v === 'string') return withoutAmounts(v)
  if (Array.isArray(v)) return v.map(snapshotWithoutMoney)
  return v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, snapshotWithoutMoney(x)])) : v
}
/** Every sentence of an answer without its amounts; `gone`: keys whose value goes too. */
export function wordsWithoutAmounts(v: unknown, gone?: RegExp): unknown {
  if (typeof v === 'string') return withoutAmounts(v)
  if (Array.isArray(v)) return v.map((x) => wordsWithoutAmounts(x, gone))
  return v && Object.getPrototypeOf(v) === Object.prototype ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, gone?.test(k) ? null : wordsWithoutAmounts(x, gone)])) : v
}
const PROPOSED = /(Cents|CentsMax|Eur|[dD]ailyBudget)$|^(value|from|to)$/
/**
 * What was written down after a yes, for the same person. Each kind of action has names of its own there ("newDailyBudget", "was"), so no
 * list of names is safe: every number goes, and a sentence loses all of its numbers but a percent. An id and a time stay.
 */
function doneWithoutNumbers(v: unknown): unknown {
  if (typeof v === 'number') return null
  if (typeof v === 'string') return /^-?\d{1,9}(?:[.,]\d+)?$/.test(v) ? null : /\s/.test(v) ? refusalWithoutAmounts(withoutAmounts(v)) : v
  if (Array.isArray(v)) return v.map(doneWithoutNumbers)
  return v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, doneWithoutNumbers(x)])) : v
}
/** A question of a rule for the same person: what it wants to change and why, and what became of it, without the bid or the budget. */
export const questionWithoutMoney = <T extends object>(q: T): T =>
  wordsWithoutAmounts({ ...q, ...('appliedResult' in q ? { appliedResult: doneWithoutNumbers(q.appliedResult) } : {}) }, PROPOSED) as T
const KIND_OF: Record<string, string> = { schedule: 'plan', plan: 'plan', rule: 'rule' }

export function whoOf(r: Pick<ChangeRow, 'source' | 'origin' | 'actor'>): AdsOneChange['who'] {
  if (/claude|agent:/i.test(r.actor ?? '')) return { kind: 'claude', name: null }
  if (r.source === 'operator') return { kind: 'person', name: null }
  if (r.source === 'external') return { kind: 'shop', name: null }
  if (r.source === 'system') return { kind: 'engine', name: null }
  if (/brain/i.test(r.actor ?? '')) return { kind: 'brain', name: null }
  const kind = KIND_OF[r.origin.kind]
  return kind ? { kind: kind as 'plan', name: r.origin.name } : { kind: 'engine', name: r.origin.name }
}

/** The feed keeps a budget in whole money and a bid in the smallest unit; a target ACoS as a part of one. */
function valueOf(what: string, v: string | null): string | null {
  if (v == null) return null
  const n = Number(v)
  if (!Number.isFinite(n)) return v
  return what === 'budget' ? String(Math.round(n * 100)) : what === 'target_acos' && n <= 5 ? String(Math.round(n * 10_000) / 100) : v
}
const SHOP: Record<string, AdsOneChange['shop']> = { APPLIED: 'arrived', CONFIRMED: 'arrived', SUCCESS: 'arrived', LIVE: 'arrived', DONE: 'arrived', FAILED: 'refused', SKIPPED: 'refused', CANCELLED: 'refused', SUPERSEDED: 'refused' }
/** These end in Nexus: the log says SUCCESS for them, but no shop ever hears of a lock or a limit. */
const STAYS = new Set<AdsOneKind>(['locks', 'limits_bid', 'limits_budget', 'target_acos', 'kept_off', 'kept_off_over', 'kept_off_no', 'page_one_saw', 'checked', 'harvest_place', 'note', 'may', 'rule_switch', 'stop_start', 'rule_level', 'helper', 'rule', 'schedule', 'limit', 'protected'])
const shopOf = (r: ChangeRow, what: AdsOneKind): AdsOneChange['shop'] => (STAYS.has(what) ? 'nexus' : shopSaid(r))
const shopSaid = (r: ChangeRow): AdsOneChange['shop'] => (r.source === 'external' ? 'not_by_us' : r.stopped ? 'stopped' : !r.delivery ? 'nexus' : SHOP[r.delivery.state] ?? 'on_its_way')

/** Names of what lies under the campaigns: a bid is "of a keyword". */
async function namesOf(rows: ChangeRow[]): Promise<Map<string, string>> {
  const ids = (type: string) => [...new Set(rows.filter((r) => r.entity.type === type).map((r) => r.entity.id))]
  const [targets, groups, ads] = await Promise.all([
    prisma.adTarget.findMany({ where: { id: { in: ids('AD_TARGET') } }, select: { id: true, expressionValue: true } }),
    prisma.adGroup.findMany({ where: { id: { in: ids('AD_GROUP') } }, select: { id: true, name: true } }),
    prisma.adProductAd.findMany({ where: { id: { in: ids('PRODUCT_AD') } }, select: { id: true, sku: true, asin: true } }),
  ])
  return new Map([...targets.map((t) => [t.id, keywordWords(t.expressionValue)] as const), ...groups.map((g) => [g.id, g.name] as const), ...ads.map((a) => [a.id, a.sku ?? a.asin ?? 'an ad'] as const)])
}

async function amazonIds(q: HistoryQuery, at: OneAt | null): Promise<string[]> {
  const where = q.group ? 'g.id = $1' : q.portfolio ? 'c."portfolioId" = $1' : 'c.id = $1'
  const rows = await read<{ id: string }>(`WITH g AS (SELECT g.id, g."campaignId" AS cid FROM "AdGroup" g JOIN "Campaign" c ON c.id = g."campaignId" WHERE ${where})
    SELECT g.id FROM g UNION SELECT t.id FROM "AdTarget" t JOIN g ON g.id = t."adGroupId" UNION SELECT a.id FROM "AdProductAd" a JOIN g ON g.id = a."adGroupId"${q.group ? '' : ` UNION SELECT c.id FROM "Campaign" c WHERE ${where}`}`, [q.group ? at!.groupId : q.portfolio ?? at!.campaignId])
  return [...rows.map((r) => r.id), ...(q.portfolio ? [q.portfolio] : [])]
}

/** Pure: many of one kind by the same one in the same minute are one line: "31 bids". */
export function together(changes: AdsOneChange[]): AdsOneChange[] {
  const by = new Map<string, AdsOneChange[]>()
  for (const c of changes) {
    const key = c.about && (c.what === 'bid' || c.what === 'status') ? `${c.what}|${c.who.kind}|${c.who.name}|${c.campaign?.id}|${c.shop === 'stopped'}|${c.at.slice(0, 16)}` : c.id
    by.set(key, [...(by.get(key) ?? []), c])
  }
  const same = (list: AdsOneChange[], of: 'before' | 'after') => (list.every((c) => c[of] === list[0]![of]) ? list[0]![of] : null)
  return [...by.values()].flatMap((list): AdsOneChange[] => {
    if (list.length < 4) return list
    const bad = list.find((c) => c.shop === 'refused')
    return [{ ...list[0]!, id: `many:${list[0]!.id}`, about: null, count: list.length, before: same(list, 'before'), after: same(list, 'after'), why: list.every((c) => c.why === list[0]!.why) ? list[0]!.why : null, shop: bad ? 'refused' : list[0]!.shop, error: bad?.error ?? null, back: { can: 'no', why: 'Many changes in one line: open the keyword to take its own one back.' } }]
  })
}

/** A portfolio stands in the change log by its number: a person reads its name. */
async function foldersOf(rows: ChangeRow[]): Promise<Map<string, string>> {
  const ids = [...new Set(rows.filter((r) => FIELD[r.field] === 'portfolio').flatMap((r) => [r.oldValue, r.newValue]).filter((v): v is string => !!v))]
  return ids.length ? new Map((await prisma.amazonAdsPortfolio.findMany({ where: { externalPortfolioId: { in: ids } }, select: { externalPortfolioId: true, name: true } })).map((p) => [p.externalPortfolioId, p.name])) : new Map()
}

/** What a line of the log keeps in its own two snapshots: the locks, the limits, the target, a portfolio. The change feed gives only the kind. */
type Snap = Record<string, unknown>
export function fromSnapshots(action: string, before: Snap, after: Snap, hidden: boolean): Pick<AdsOneChange, 'what' | 'unit' | 'before' | 'after'> | null {
  const next = { ...before, ...after }, cents = (v: unknown) => (typeof v === 'number' ? String(v) : ''), pair = (o: Snap, a: string, b: string) => (o[a] == null && o[b] == null ? null : `${cents(o[a])}|${cents(o[b])}`)
  if (action === 'set_campaign_authority_pins') {
    const locked = (o: Snap) => [o.pinBids === true && 'bids', o.pinPlacement === true && 'places', o.pinBudget === true && 'budget'].filter(Boolean).join(',') || null
    return { what: 'locks', unit: 'word', before: locked(before), after: locked(next) }
  }
  if (action === 'set_campaign_bid_bounds') return { what: 'limits_bid', unit: 'range', before: hidden ? null : pair(before, 'minBidCents', 'maxBidCents'), after: hidden ? null : pair(next, 'minBidCents', 'maxBidCents') }
  if (action === 'set_campaign_budget_bounds') return { what: 'limits_budget', unit: 'range', before: hidden ? null : pair(before, 'minBudgetCents', 'maxBudgetCents'), after: hidden ? null : pair(next, 'minBudgetCents', 'maxBudgetCents') }
  if (action === 'set_campaign_goal') { const pct = (v: unknown) => (typeof v === 'number' ? valueOf('target_acos', String(v)) : null); return { what: 'target_acos', unit: 'percent', before: pct(before.targetAcos), after: pct(next.targetAcos) } }
  if (action === 'set_campaign_own_bid_limit') { const times = (v: unknown) => (typeof v === 'number' ? String(v) : null); return { what: 'limit_own', unit: 'word', before: times(before.multiple), after: times(next.multiple) } }
  if (action !== 'AD_PORTFOLIO_UPDATE') return null
  if (next.name !== before.name) return { what: 'name', unit: 'word', before: String(before.name ?? ''), after: String(next.name ?? '') }
  const cap = (o: Snap) => (o.budgetAmount == null || hidden ? null : String(Math.round(Number(o.budgetAmount) * 100)))
  return { what: 'cap', unit: 'money', before: cap(before), after: cap(next) }
}
const SNAPPED = new Set(['set_campaign_authority_pins', 'set_campaign_bid_bounds', 'set_campaign_budget_bounds', 'set_campaign_goal', 'set_campaign_own_bid_limit', 'AD_PORTFOLIO_UPDATE'])
/** Names of the rules and the schedules that lines of the log stand on. */
async function ownerNames(rows: ReadonlyArray<{ entityType: string | null; entityId: string | null }>): Promise<(id: string) => string | null> {
  const ids = (type: string) => [...new Set(rows.flatMap((r) => (r.entityType === type && r.entityId ? [r.entityId] : [])))], [rules, plans] = [ids('RULE'), ids('BUDGET_SCHEDULE')]
  const found = await Promise.all([rules.length ? prisma.automationRule.findMany({ where: { id: { in: rules } }, select: { id: true, name: true } }) : [], plans.length ? prisma.budgetSchedule.findMany({ where: { id: { in: plans } }, select: { id: true, name: true } }) : []])
  const names = new Map(found.flat().map((x) => [x.id, x.name]))
  return (id) => names.get(id) ?? null
}
async function snapshotsOf(rows: ChangeRow[], hidden: boolean) {
  // A line without a kind of its own stands on no campaign, or is written by something new: its row says what it is about.
  const ids = rows.filter((r) => r.id.startsWith('a:') && !r.stopped && (SNAPPED.has(r.field) || !FIELD[r.field])).map((r) => r.id.slice(2))
  const logs = ids.length ? await prisma.advertisingActionLog.findMany({ where: { id: { in: ids } }, select: { id: true, actionType: true, entityType: true, entityId: true, payloadBefore: true, payloadAfter: true, evidence: true } }) : [], nameOf = await ownerNames(logs)
  return new Map<string, NonNullable<ReturnType<typeof fromSnapshots>> & { about?: string; market?: string }>(logs.flatMap((l) => { const x = SNAPPED.has(l.actionType) ? fromSnapshots(l.actionType, (l.payloadBefore ?? {}) as Snap, (l.payloadAfter ?? {}) as Snap, hidden) : controlSaid(l, nameOf, hidden); return x ? [[`a:${l.id}`, x] as const] : [] }))
}

/** The changes of the feed as lines of a page. `currencyOf`: the money of a campaign, for lines of more than one market. */
export async function linesOf(found: ChangeRow[], hidden: boolean, currencyOf: (r: ChangeRow) => string | null): Promise<AdsOneChange[]> {
  const items = hidden ? found.map(changeWithoutMoney) : found
  const [names, folders, snaps] = await Promise.all([namesOf(items), foldersOf(items), snapshotsOf(items, hidden)])
  const campaigns = new Map(items.flatMap((r) => (r.campaign?.name ? [[r.campaign.id, r.campaign.name] as const] : [])))
  return items.map((r): AdsOneChange => {
    const snap = snaps.get(r.id), what = snap?.what ?? FIELD[r.field] ?? 'other'
    const window = r.field === 'dailyBudget' ? 'AD_BUDGET_UPDATE' : /^PLACEMENT/.test(r.field) ? 'update_placement_bidding' : 'AD_BID_UPDATE'
    const back: AdsOneBackState = r.undoable && r.undoActionLogId ? { can: 'back', id: r.undoActionLogId, until: new Date(r.at.getTime() + rollbackWindowMsFor(window)).toISOString() } : { can: 'no', why: r.stopped ? '' : r.undoBlockedReason ?? 'This kind of change has no way back yet. Change it by hand.' }
    const once = valueOf(what, r.newValue), resend = shopOf(r, what) === 'refused' && once != null && MONEY.has(what) ? { resend: { way: 'again' as const, id: r.entity.id, value: once } } : {}
    const about = snap?.about ?? (r.entity.type === 'CAMPAIGN' ? null : names.get(r.entity.id) ?? null)
    return {
      ...resend, id: r.id, at: r.at.toISOString(), who: whoOf(r), what, about, campaign: r.campaign ? { id: r.campaign.id, name: r.campaign.name ?? campaigns.get(r.campaign.id) ?? '' } : null, ...(snap ? { unit: snap.unit, before: snap.before, after: snap.after } : {
        unit: MONEY.has(what) ? 'money' as const : PERCENT.has(what) ? 'percent' as const : 'word' as const, before: folders.get(r.oldValue ?? '') ?? valueOf(what, r.oldValue), after: folders.get(r.newValue ?? '') ?? valueOf(what, r.newValue),
      }), currency: currencyOf(r), ...(snap?.market ? { market: snap.market } : {}), why: r.reason, shop: shopOf(r, what), error: r.delivery?.lastError ?? null, back, count: 1,
    }
  })
}

async function amazonHistory(q: HistoryQuery, at: OneAt | null, hidden: boolean): Promise<AdsOneHistory> {
  const ids = await amazonIds(q, at)
  const { items } = await listChanges({ entityIds: ids.length ? ids : ['-'], from: q.from, to: q.to, limit: q.limit })
  const currency = (await prisma.campaign.findFirst({ where: q.portfolio ? { portfolioId: q.portfolio } : { id: at!.campaignId }, select: { dailyBudgetCurrency: true } }))?.dailyBudgetCurrency ?? null
  const changes = await linesOf(items, hidden, () => currency)
  return { changes: together(changes), from: q.from.toISOString(), to: q.to.toISOString(), older: items.length >= q.limit ? items.at(-1)!.at.toISOString() : null }
}

export const EBAY_WHAT: Record<string, AdsOneKind> = {
  set_campaign_budget: 'budget', bulk_update_ad_rates: 'rate', bulk_update_keywords: 'keywords', bulk_create_ads: 'listings_in', bulk_delete_ads: 'listings_out', pause_campaign: 'status', resume_campaign: 'status', end_campaign: 'status', clone_campaign: 'copied',
  bulk_create_keywords: 'keyword_new', bulk_create_negative_keywords: 'block', create_ad_group: 'group_new', update_campaign_identification: 'name', accept_drift: 'accepted', update_ad_rate_strategy: 'rate_cap',
  create_campaign: 'campaign_new', match_listing: 'matched', set_automation_policy: 'rule_switch', set_automation_mode: 'rule_switch', set_product_cost: 'cost',
}
export const PROPOSAL_WHAT: Record<string, AdsOneKind> = { adjust_ad_rate: 'rate', bid_down_keyword: 'bid', bid_up_keyword: 'bid', adjust_bid: 'bid', pause_ad: 'listings_out', pause_keyword: 'status', add_negative: 'block', adjust_budget: 'budget', rate_discovery_step: 'rate', reactivate_ad: 'listings_in' }

/** What a line of eBay's log is about, as one word: a state, a name. */
const wordIn = (o: Record<string, unknown>): string | null => ([o.status, o.name].find((v) => typeof v === 'string') as string | undefined) ?? null

/** The one listing that a line of eBay's log is about: its cost, its product, or the only one that came in or went out. */
function listingOf(a: { entityType: string; entityId: string; actionType: string; payloadAfter: unknown }): string | null {
  if (a.entityType === 'LISTING') return a.entityId
  const results = ((a.payloadAfter as { results?: Array<{ key?: unknown }> } | null)?.results ?? []), key = results.length === 1 ? results[0]?.key : null
  return (a.actionType === 'bulk_create_ads' || a.actionType === 'bulk_delete_ads') && typeof key === 'string' ? key : null
}
/** Every listing that a line of eBay's log is about: a rate for each, those that came in or went out, a cost, a product. */
export function itemsOf(a: { entityType: string; entityId: string; actionType: string; payloadAfter: unknown }): string[] {
  const after = (a.payloadAfter ?? {}) as { rates?: Record<string, unknown>; results?: Array<{ key?: unknown }> }
  if (a.entityType === 'LISTING') return [a.entityId]
  if (a.actionType === 'bulk_update_ad_rates') return Object.keys(after.rates ?? {})
  return a.actionType === 'bulk_create_ads' || a.actionType === 'bulk_delete_ads' ? (after.results ?? []).flatMap((r) => (typeof r.key === 'string' ? [r.key] : [])) : []
}
/** What the product cost, and costs now. Its sizes can have had more than one cost: then from the lowest to the highest. Pure. */
export function costMoved(before: Record<string, unknown>, after: Record<string, unknown>): Pick<AdsOneChange, 'unit' | 'before' | 'after'> {
  const cents = Object.values((before.costs ?? {}) as Record<string, unknown>).flatMap((v) => (v == null || !Number.isFinite(Number(v)) ? [] : [Math.round(Number(v) * 100)])), now = typeof after.costEur === 'number' ? Math.round(after.costEur * 100) : null
  const [low, high] = [Math.min(...cents), Math.max(...cents)], range = cents.length > 0 && low !== high, of = (a: number, b: number) => (range ? `${a}|${b}` : String(a))
  return { unit: range ? 'range' : 'money', before: cents.length ? of(low, high) : null, after: now === null ? null : of(now, now) }
}
async function ebayRuleNames(rows: ReadonlyArray<{ entityType: string; entityId: string }>): Promise<(id: string) => string | null> {
  const ids = [...new Set(rows.flatMap((r) => (r.entityType === 'RULE' ? [r.entityId] : [])))], names = new Map(ids.length ? (await prisma.ebayAdsRule.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } })).map((r) => [r.id, r.name]) : [])
  return (id) => names.get(id) ?? null
}

/** The changes of eBay: its own log, and what its rules did. Of one campaign (`at`), or of all of them. */
export async function ebayChanges(q: Pick<HistoryQuery, 'from' | 'to' | 'limit'>, at: Pick<OneAt, 'campaignId' | 'shopId'> | null, hidden: boolean, /** May see what a product costs. */ costs = false): Promise<{ changes: AdsOneChange[]; older: string | null; /** Who pressed, by the id of the line. */ actors: Map<string, string | null>; /** The eBay items a line is about, by its id. */ items: Map<string, string[]> }> {
  const [actions, proposals, campaigns] = await Promise.all([
    prisma.campaignAction.findMany({ where: { channel: 'EBAY', ...(at ? { entityId: at.shopId ?? '-' } : {}), createdAt: { gte: q.from, lte: q.to } }, orderBy: { createdAt: 'desc' }, take: q.limit }),
    prisma.ebayAdsProposal.findMany({ where: { status: { in: ['APPLIED', 'ROLLED_BACK'] }, ...(at ? { entityRef: { path: ['campaignId'], equals: at.campaignId } } : {}), decidedAt: { gte: q.from, lte: q.to } }, orderBy: { decidedAt: 'desc' }, take: at ? 200 : q.limit }),
    prisma.ebayCampaign.findMany({ where: at ? { id: at.campaignId } : {}, select: { id: true, name: true, externalCampaignId: true, budgetCurrency: true } }),
  ])
  const rules = new Map((await prisma.ebayAdsRule.findMany({ where: { id: { in: [...new Set(proposals.flatMap((p) => (p.ruleId ? [p.ruleId] : [])))] } }, select: { id: true, name: true } })).map((r) => [r.id, r.name]))
  const items = [...new Set([...actions.flatMap((a) => Object.keys((a.payloadAfter as { rates?: object } | null)?.rates ?? {})), ...proposals.flatMap((p) => { const l = (p.entityRef as { listingId?: string }).listingId; return l ? [l] : [] }), ...actions.flatMap((a) => { const l = listingOf(a); return l ? [l] : [] })])]
  const titles = new Map((await prisma.ebayListingIndex.findMany({ where: { itemId: { in: items } }, select: { itemId: true, title: true } })).map((l) => [l.itemId, l.title]))
  const name = (item: string) => titles.get(item) ?? item, nameOf = await ebayRuleNames(actions)
  const byId = new Map(campaigns.map((c) => [c.id, c])), byShop = new Map(campaigns.map((c) => [c.externalCampaignId, c]))
  const base = (c: (typeof campaigns)[number] | undefined) => ({ campaign: c ? { id: c.id, name: c.name } : at ? { id: at.campaignId, name: '' } : null, currency: c?.budgetCurrency ?? 'EUR', count: 1, error: null })
  const fromRules = proposals.map((p): AdsOneChange => {
    const ref = p.entityRef as { campaignId?: string; listingId?: string; keywordText?: string }, act = p.proposedAction as { from?: string; to?: string }, what = PROPOSAL_WHAT[p.kind] ?? 'other', hide = hidden && (what === 'bid' || what === 'budget' || what === 'rate')
    const why = (p.reasoning as { rule?: string; why?: string; facts?: Record<string, unknown> } | null)
    return { ...base(byId.get(ref.campaignId ?? '')), id: `p:${p.id}`, at: (p.decidedAt ?? p.updatedAt).toISOString(), who: { kind: 'rule', name: (p.ruleId && rules.get(p.ruleId)) ?? why?.rule ?? null }, what, about: ref.keywordText ?? (ref.listingId ? name(ref.listingId) : null), unit: 'word', before: hide ? null : stoodAt(p) ?? act.from ?? null, after: hide ? null : act.to ?? null, why: why?.why ?? null, shop: 'arrived', back: p.status === 'APPLIED' ? { can: 'rule', id: p.id } : { can: 'no', why: 'It was taken back.' } }
  })
  // A rule's change stands in both logs: the one with the way back stays.
  const near = (a: { createdAt: Date; entityId: string }) => fromRules.some((p) => p.campaign?.id === byShop.get(a.entityId)?.id && Math.abs(Date.parse(p.at) - a.createdAt.getTime()) < 120_000)
  const byHand = actions.filter((a) => !(a.userId?.startsWith('automation') && near(a))).map((a): AdsOneChange => {
    const [before, after] = [(a.payloadBefore ?? {}) as Record<string, unknown>, (a.payloadAfter ?? {}) as Record<string, unknown>]
    const what = EBAY_WHAT[a.actionType] ?? controlSaid(a, nameOf, hidden, 'eBay')?.what ?? 'other', rates = (after.rates ?? {}) as Record<string, unknown>, keys = Object.keys(rates), was = (before.rates ?? {}) as Record<string, unknown>
    const span = (r: Record<string, unknown>) => { const xs = keys.map((k) => Number(r[k])).filter(Number.isFinite); return xs.length ? (Math.min(...xs) === Math.max(...xs) ? `${xs[0]}%` : `${Math.min(...xs)}% to ${Math.max(...xs)}%`) : null }
    const mode = String(after._mode ?? ''), results = (after.results ?? []) as Array<{ ok?: boolean; error?: string | null; blocked?: string }>, bad = results.filter((x) => x.ok === false)
    // A switch, a stop, a rule: what it is about, and from what to what.
    const own = controlSaid(a, nameOf, hidden, 'eBay'), listing = listingOf(a)
    const values: { unit: AdsOneChange['unit']; before: string | null; after: string | null } = own ? { unit: own.unit, before: own.before, after: own.after } : a.actionType === 'set_product_cost' ? (costs ? costMoved(before, after) : { unit: 'money', before: null, after: null }) : what === 'budget' ? { unit: 'money', before: before.dailyBudget != null ? String(Math.round(Number(before.dailyBudget) * 100)) : null, after: after.dailyBudgetCents != null ? String(after.dailyBudgetCents) : null }
      : what === 'rate' ? { unit: 'word', before: span(was), after: span(rates) } : { unit: 'word', before: wordIn(before), after: wordIn(after) }
    if (hidden && (what === 'budget' || what === 'rate')) { values.before = null; values.after = null }
    const c = byShop.get(a.entityId), said = a.channelResponseStatus?.toUpperCase(), n = what === 'rate' ? keys.length : results.length
    const old = values.before && a.actionType !== 'accept_drift' ? (what === 'budget' ? { id: c?.id ?? at?.campaignId ?? '', value: values.before } : what === 'rate' && keys.length === 1 && /^[\d.]+%$/.test(values.before) ? { id: keys[0]!, value: values.before.replace('%', '') } : null) : null
    return {
      ...base(c), ...values, ...(old ? { resend: { way: 'old' as const, ...old } } : {}), id: `a:${a.id}`, at: a.createdAt.toISOString(), who: a.userId?.startsWith('automation') ? { kind: 'engine', name: 'eBay rules' } : a.actionType === 'accept_drift' ? { kind: 'shop', name: null } : { kind: 'person', name: null }, what,
      about: own?.about ? own.about : what === 'rate' ? (keys.length === 1 ? name(keys[0]!) : null) : listing ? name(listing) : null, count: Math.max(1, n), why: ((after.override as { reason?: string } | undefined)?.reason) ?? null, shop: mode === 'sandbox' ? 'test' : mode === 'local' ? 'nexus' : said === 'FAILED' || (bad.length && bad.length === results.length) ? 'refused' : said === 'PENDING' ? 'on_its_way' : 'arrived',
      error: hidden && bad.length ? refusalWithoutAmounts(withoutAmounts(bad[0]!.error ?? bad[0]!.blocked ?? '')) || null : bad[0]?.error ?? bad[0]?.blocked ?? null, back: { can: 'no', why: 'eBay: “Take back” is planned for a change by hand. Here you see the old value, so you can set it again.' },
    }
  })
  return { changes: [...byHand, ...fromRules].sort((a, b) => b.at.localeCompare(a.at)), older: actions.length >= q.limit ? actions.at(-1)!.createdAt.toISOString() : null, actors: new Map([...actions.map((a) => [`a:${a.id}`, a.userId] as const), ...proposals.map((p) => [`p:${p.id}`, p.decidedBy] as const)]),
    items: new Map([...actions.map((a) => [`a:${a.id}`, itemsOf(a)] as const), ...proposals.map((p) => { const l = (p.entityRef as { listingId?: string } | null)?.listingId; return [`p:${p.id}`, l ? [l] : []] as const })]) }
}

export async function historyOf(q: HistoryQuery, rights: ManagerRights): Promise<AdsOneHistory | null> {
  const hidden = !rights.adSpend
  if (q.portfolio) return (await portfolioAt(q.portfolio)) ? amazonHistory(q, null, hidden) : null
  const at = q.group ? await groupAt(q.group) : q.campaign ? await campaignAt(q.campaign) : null
  if (!at) return null
  if (at.channel === 'EBAY') { const { changes, older } = await ebayChanges(q, at, hidden); return { changes, older, from: q.from.toISOString(), to: q.to.toISOString() } }
  return amazonHistory({ ...q, campaign: at.campaignId, group: at.groupId }, at, hidden)
}
