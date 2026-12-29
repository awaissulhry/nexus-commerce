/**
 * GET /advertising/today/log — every change of the ads of both shops in one list: who, what, from what to what, why, did it arrive,
 * and the way back. Amazon: the change feed of all pages (ads-changes.service.ts); eBay: its own log (one/history.ts). What stands on
 * the page of one campaign and what stands here are the same lines.
 *
 * The filters, the search, the pages and the file work on all lines of the chosen time, not on the page a person sees. The hourly
 * plans write every 15 minutes: they are left out where the lines are read, so that they never push a person's change out, and their
 * number is counted beside it.
 */
import type { AdsOneChange } from '@nexus/shared/ads-one'
import { ADS_TODAY_FATE, ADS_TODAY_MAKERS, type AdsTodayChange, type AdsTodayHelp, type AdsTodayLog, type AdsTodayLogHead, type AdsTodayMaker, type AdsTodayWent } from '@nexus/shared/ads-today'
import prisma from '../../../db.js'
import { logger } from '../../../utils/logger.js'
import { detectDrift } from '../../marketing/ebay-ads-automation.service.js'
import { marketCurrency, marketCurrencyRows } from '../../pim/market-currency.js'
import { listChanges, parseActor, type ChangeRow } from '../ads-changes.service.js'
import { limitsSaid, switchSaid, type Said } from '../one/controls.js'
import { ebayChanges, linesOf, whoOf } from '../one/history.js'
import { read } from '../manager/run.js'
import { ADS_CLOCK, dayIn } from '../overview/clock.js'
import { romeMidnight } from '../top-bar/top-bar.service.js'
import { ebayMarket } from './asks-pure.js'
import { helpOf } from './kinds.js'
import { peopleOf } from './people.js'
import { placesOf } from './places.js'
import { sharedRead } from './shared-read.js'

/** The most lines of one time that are read. When there are more, the page says so. */
export const LOG_MOST = 10_000
export interface LogQuery {
  from: Date; to: Date; hourly: boolean; channels: readonly string[] | null; markets: readonly string[] | null; places: readonly string[] | null
  maker: readonly AdsTodayMaker[]; what: readonly string[]; went: readonly string[]; by: string | null; campaign: string | null; portfolio: string | null; product: string | null
  help: readonly AdsTodayHelp[]; q: string; canBack: boolean; noName: boolean; noReason: boolean; page: number; per: number
  /** Nothing said: the newest first. */ sort?: LogSort; dir?: 'asc' | 'desc'
}
export const LOG_SORTS = ['when', 'who', 'name', 'market', 'shop'] as const
export type LogSort = (typeof LOG_SORTS)[number]
export interface LogLine extends AdsTodayChange { product: string | null; portfolio: string | null; /** What it changed, as the judge names it: `<entity>|bid`. */ lever?: string }

// ── one line ────────────────────────────────────────────────────────────────────────────────────

/** Who wrote a change of Amazon, as a person knows them. Pure. */
export function makerOf(actor: string | null, r: Pick<ChangeRow, 'source' | 'origin'>, who: AdsOneChange['who']['kind']): AdsTodayMaker {
  if (who === 'shop') return 'shop'
  if (who === 'claude') return 'claude'
  if (r.source === 'operator') return 'you'
  if (/^automation:budget-schedule-/.test(actor ?? '')) return 'schedule'
  if (who === 'brain') return 'brain'
  if (/autopilot/.test(actor ?? '')) return 'goal'
  if (/^automation:budget/.test(actor ?? '')) return 'budget'
  if (/^automation:(rank-|dayparting)/.test(actor ?? '')) return 'plan'
  return r.origin.kind === 'rule' ? 'rule' : 'engine'
}
/** The plan of an AI goal signs as `autopilot-<its id>`: so a goal finds its own changes. Pure. */
export const goalOf = (actor: string | null): string | null => /autopilot-([\w-]+)$/.exec(actor ?? '')?.[1] ?? null
/** What became of it: Nexus' own check, or the shop. "Replaced": a newer change came before this one was sent. Pure. */
export function wentOf(c: Pick<AdsOneChange, 'what' | 'shop'>, state: string | null): AdsTodayWent {
  if (c.what === 'note') return 'note'
  if (c.shop === 'refused') return state === 'SUPERSEDED' ? 'replaced' : state === 'CANCELLED' || state === 'SKIPPED' ? 'held' : 'refused'
  return c.shop === 'not_by_us' ? 'changed_there' : c.shop === 'nexus' && state === null && SENT.has(c.what) ? 'not_known' : c.shop === 'arrived' || c.shop === 'on_its_way' || c.shop === 'stopped' || c.shop === 'test' ? c.shop : 'nexus'
}
/** These go to the shop: without a word about their delivery nobody knows if they arrived. */
const SENT = new Set(['bid', 'start_bid', 'budget', 'place_top', 'place_rest', 'place_page', 'places', 'status', 'bidding_type', 'block', 'keyword_new', 'product_new', 'rate'])
/** A reason names bids and budgets. That there is one may be known: "no reason was written" would be wrong. */
export const REASON_HIDDEN = 'Hidden from you: it names money'
const DONE_BACK = /^(already undone|taken back)/i

/** The tax switch of eBay is written in the log of the ads of Amazon, as the one of Amazon is: the line belongs to eBay. */
const ofEbay = (r: Pick<ChangeRow, 'entity'>): boolean => r.entity.type === 'TAX_SWITCH' && r.entity.id === 'EBAY'
export function amazonLine(r: ChangeRow, c: AdsOneChange, person: string | null, product: string | null, portfolio: string | null, hidden = false): LogLine {
  const maker = makerOf(r.actor, r, c.who.kind), went = r.nexusOnly ? 'nexus' : wentOf(c, r.delivery?.state ?? null)
  const back: AdsTodayChange['back'] = went === 'on_its_way' && r.queueId ? { can: 'stop', id: r.queueId } : c.back.can === 'back' ? { can: 'back', id: c.back.id, until: c.back.until ?? null, via: 'log' } : DONE_BACK.test(r.undoBlockedReason ?? '') ? { can: 'done' } : { can: 'no', why: c.back.can === 'no' ? c.back.why : '' }
  return {
    id: `amazon:${c.id}`, at: c.at, channel: ofEbay(r) ? 'ebay' : 'amazon', market: r.marketplace ?? c.market ?? null, currency: c.currency, maker, by: maker === 'you' ? person : maker === 'plan' || maker === 'rule' || maker === 'schedule' || maker === 'engine' ? c.who.name : null, makerId: maker === 'goal' ? goalOf(r.actor) : r.origin.id, what: c.what,
    name: c.what === 'note' ? r.newValue ?? '' : c.about ?? c.campaign?.name ?? r.entity.name ?? '', campaign: c.campaign, unit: c.unit, before: c.what === 'note' ? null : c.before, after: c.what === 'note' ? null : c.after, why: /* a sentence of Nexus, without an amount: everybody may read it */ r.nexusOnly ? r.reason : hidden && r.reason ? REASON_HIDDEN : c.why, evidence: hidden ? null : r.evidence, went, error: c.error, tries: r.delivery?.attempts ?? null, back, count: c.count, run: null, product, portfolio, ...(r.source !== 'operator' ? { lever: `${r.entity.id}|${/^PLACEMENT/.test(r.field) ? `placement:${r.field}` : r.field}` } : {}),
  }
}
export function ebayLine(c: AdsOneChange, person: string | null, market: string | null, product: string | null): LogLine {
  const maker: AdsTodayMaker = c.who.kind === 'person' ? 'you' : c.who.kind === 'shop' ? 'shop' : 'rule'
  return {
    id: `ebay:${c.id}`, at: c.at, channel: 'ebay', market, currency: c.currency, maker, by: maker === 'you' ? person : c.who.name, makerId: null, what: c.what, name: c.about ?? c.campaign?.name ?? '', campaign: c.campaign ? { ...c.campaign, channel: 'ebay' } : null, unit: c.unit, before: c.before, after: c.after, why: c.why,
    evidence: null, went: maker === 'shop' ? 'changed_there' : wentOf(c, null), error: c.error, tries: null, back: c.back.can === 'rule' ? { can: 'back', id: c.back.id, until: null, via: 'ebay' } : { can: 'no', why: c.back.can === 'no' ? c.back.why : '' }, count: c.count, run: null, product, portfolio: null,
  }
}

// ── all lines of a time ─────────────────────────────────────────────────────────────────────────

interface Loaded { lines: LogLine[]; hourly: number; /** Not all of the time is read: every line from here on is. Null: all of it. */ older: string | null; unread: string[] }
export async function load(from: Date, to: Date, hourly: boolean, hidden: boolean, costs: boolean): Promise<Loaded> {
  const unread: string[] = [], or = <T>(part: string, work: Promise<T>, none: T): Promise<T> => work.catch((e: unknown) => { unread.push(part); logger.warn('[ads-today] a part of the change log could not be read', { part, error: e instanceof Error ? e.message : String(e) }); return none })
  const [amazon, ebay, there, plans, limits, switches] = await Promise.all([
    or('Amazon', amazonLines(from, to, hourly, hidden), { lines: [], readFrom: null }), or('eBay', ebayLines(from, to, hidden, costs), []), or('changes at eBay', driftLines(from, to, hidden), []),
    or('hourly', read<{ n: number }>(`SELECT COUNT(*)::int AS n FROM "CampaignBidHistory" WHERE "changedAt" >= $1 AND "changedAt" <= $2 AND "changedBy" LIKE 'automation:rank-%'`, [from, to]), [{ n: 0 }]),
    or('the limits', limitLines(from, to, hidden), []), or('the switches', switchLines(from, to), []),
  ])
  if (amazon.deliveryUnread) unread.push(ADS_TODAY_FATE)
  return { ...wholeFrom(onlyChanges([...amazon.lines, ...ebay, ...there, ...limits, ...switches]), amazon.readFrom), hourly: plans[0]?.n ?? 0, unread }
}
/** A look that Nexus wrote down (is a new campaign there at the shop, is the ad on page one) changed nothing: it stands in the history of its campaign, not here, and is not counted. Pure. */
const LOOKS = new Set<string>(['checked', 'page_one_saw'])
export const onlyChanges = <L extends Pick<LogLine, 'what'>>(lines: readonly L[]): L[] => lines.filter((l) => !LOOKS.has(l.what))
/**
 * All sources, the newest first. Where Amazon has more lines than are read, the lines of the others end there too: a list that goes on with
 * eBay alone, and tiles that count it, would look like days on which nothing changed at Amazon. Pure.
 */
export function wholeFrom(lines: readonly LogLine[], readFrom: Date | null): { lines: LogLine[]; older: string | null } {
  const older = readFrom?.toISOString() ?? null
  return { lines: lines.filter((l) => !older || l.at >= older).sort((a, b) => b.at.localeCompare(a.at) || a.id.localeCompare(b.id)), older }
}
/** What the judge found, beside the change it looked at: the same thing, changed at the same minute. `hidden`: that it helped, not the ACoS. Pure. */
export function withHelp(lines: readonly LogLine[], judged: ReadonlyArray<{ entityId: string; lever: string; changedAt: Date; verdict: string; outcome: string | null; evidence: unknown }>, hidden = false): LogLine[] {
  const by = new Map<string, typeof judged[number][]>()
  for (const j of judged) by.set(`${j.entityId}|${j.lever}`, [...(by.get(`${j.entityId}|${j.lever}`) ?? []), j])
  const pct = (v: unknown) => (typeof v === 'number' && !hidden ? Math.round(v * 1000) / 10 : null)
  return lines.map((l) => {
    const j = l.lever ? by.get(l.lever)?.find((x) => Math.abs(x.changedAt.getTime() - Date.parse(l.at)) < 60_000) : undefined, v = j && helpOf(j)
    if (!v) return l
    const w = (j.evidence as { window?: { entity?: { before?: { acos?: unknown }; after?: { acos?: unknown } } | null } | null } | null)?.window
    return { ...l, help: { v, was: pct(w?.entity?.before?.acos), is: pct(w?.entity?.after?.acos) } }
  })
}
async function amazonLines(from: Date, to: Date, hourly: boolean, hidden: boolean): Promise<{ lines: LogLine[]; readFrom: Date | null; deliveryUnread?: true }> {
  const [{ items, readFrom, deliveryUnread }, judged] = await Promise.all([
    listChanges({ from, to, limit: LOG_MOST, most: LOG_MOST, ...(hourly ? {} : { without: 'hourly' as const }) }),
    prisma.adsAutoUndoJudgement.findMany({ where: { final: true, changedAt: { gte: new Date(from.getTime() - 60_000), lte: to } }, select: { entityId: true, lever: true, changedAt: true, verdict: true, outcome: true, evidence: true }, take: 5000 }),
  ])
  const places = await placesOf({ amazon: items.map((r) => r.campaign?.id) }), [lines, people] = await Promise.all([linesOf(items, hidden, (r) => places.amazon(r.campaign?.id).currency), peopleOf(items.map((r) => (r.source === 'operator' ? r.actor : null)))])
  const payIn = lines.some((c) => c.market) ? await payer() : () => null
  return { lines: withHelp(items.map((r, i) => { const p = places.amazon(r.campaign?.id); return amazonLine(r, lines[i]!.market ? { ...lines[i]!, currency: payIn(lines[i]!.market!) } : lines[i]!, people(r.actor), p.product?.id ?? null, p.portfolio?.id ?? null, hidden) }), judged, hidden), readFrom: readFrom ?? null, deliveryUnread }
}
/** The money of a market of Amazon; one that is not set up has none. */
async function payer(): Promise<(market: string) => string | null> {
  const rows = await marketCurrencyRows('AMAZON')
  return (market) => { try { return marketCurrency('AMAZON', market, rows) } catch { return null } }
}
/** A line about something that has no campaign, or that another log of Nexus holds. It ends in Nexus: no shop ever hears of it. */
function ownLine(x: { id: string; at: Date; actor: string | null; why: string | null; currency: string | null; campaign?: AdsOneChange['campaign'] }, s: Said, person: string | null, hidden = false): LogLine {
  const r = { ...parseActor(x.actor), actor: x.actor, reason: x.why, evidence: null, delivery: null, entity: { name: null }, field: '', newValue: null } as unknown as ChangeRow
  return amazonLine(r, { id: x.id, at: x.at.toISOString(), who: whoOf(r), what: s.what, about: s.about, campaign: x.campaign ?? null, unit: s.unit, before: s.before, after: s.after, currency: x.currency, ...(s.market ? { market: s.market } : {}), why: x.why, shop: 'nexus', error: null, back: { can: 'no', why: '' }, count: 1 }, person, null, null, hidden)
}
/** The numbers of Ads settings › Limits: each save is a version, and says itself what it moved. */
async function limitLines(from: Date, to: Date, hidden: boolean): Promise<LogLine[]> {
  const rows = await prisma.adsStrategyVersion.findMany({ where: { channel: 'AMAZON', createdAt: { gte: from, lte: to } }, orderBy: { createdAt: 'desc' }, take: 1000, select: { id: true, strategyId: true, market: true, level: true, changes: true, actor: true, reason: true, createdAt: true } })
  if (!rows.length) return []
  const [strategies, people, payIn] = await Promise.all([prisma.adsStrategy.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.strategyId))] } }, select: { id: true, label: true } }), peopleOf(rows.map((r) => r.actor)), payer()]), label = new Map(strategies.map((s) => [s.id, s.label]))
  return rows.flatMap((r) => limitsSaid(r, label.get(r.strategyId) ?? null, hidden).map((s, i) => ownLine({ id: `limit:${r.id}:${i}`, at: r.createdAt, actor: r.actor, why: r.reason, currency: r.market === 'ALL' ? null : payIn(r.market) }, s, people(r.actor), hidden)))
}
/** How far an engine may go, and "Nexus may change it" of a campaign: the log of the platform keeps these. */
async function switchLines(from: Date, to: Date): Promise<LogLine[]> {
  const rows = await prisma.auditLog.findMany({ where: { action: { in: ['set_engine_switch', 'set_live_writes'] }, createdAt: { gte: from, lte: to } }, orderBy: { createdAt: 'desc' }, take: 1000, select: { id: true, action: true, entityId: true, before: true, after: true, metadata: true, userId: true, createdAt: true } })
  if (!rows.length) return []
  const { ENGINES } = await import('../../automation/engine-switch.service.js'), engines = ENGINES as Record<string, { name?: string; automation?: string } | undefined>
  // The switches of prices and of FBA stand in the same log, and are no ads.
  const ours = rows.filter((r) => r.action === 'set_live_writes' || /^A\d/.test(engines[r.entityId]?.automation ?? '')), [people, places] = await Promise.all([peopleOf(ours.map((r) => r.userId)), placesOf({ amazon: ours.map((r) => (r.action === 'set_live_writes' ? r.entityId : null)) })])
  return ours.map((r) => {
    const s = switchSaid(r, (key) => engines[key]?.name ?? key), p = places.amazon(r.entityId)
    return { ...ownLine({ id: `switch:${r.id}`, at: r.createdAt, actor: r.userId ? `user:${r.userId}` : null, why: null, currency: null, campaign: r.action === 'set_live_writes' ? { id: r.entityId, name: s.about } : null }, s, people(r.userId)), market: p.market, product: p.product?.id ?? null, portfolio: p.portfolio?.id ?? null }
  })
}
async function ebayLines(from: Date, to: Date, hidden: boolean, costs: boolean): Promise<LogLine[]> {
  const { changes, actors, items } = await ebayChanges({ from, to, limit: LOG_MOST }, null, hidden, costs), [places, people] = await Promise.all([placesOf({ amazon: [], ebay: changes.map((c) => c.campaign?.id), items: [...items.values()].flat() }), peopleOf(actors.values())])
  return changes.map((c) => { const p = places.ebay(c.campaign?.id, items.get(c.id)); return ebayLine(c, people(actors.get(c.id)), p.market, p.product?.id ?? null) })
}
/** What stands at eBay and was not set by Nexus: nobody told Nexus when, so it stands at the time Nexus set the old value last. */
async function driftLines(from: Date, to: Date, hidden: boolean): Promise<LogLine[]> {
  const rows = (await detectDrift()).filter((d) => d.setAt >= from.toISOString() && d.setAt <= to.toISOString()), items = [...new Set(rows.flatMap((d) => (d.listingId ? [d.listingId] : [])))]
  if (!rows.length) return []
  const [titles, places] = await Promise.all([prisma.ebayListingIndex.findMany({ where: { itemId: { in: items } }, select: { itemId: true, title: true } }), placesOf({ amazon: [], ebay: rows.map((d) => d.campaignId), items })]), title = new Map(titles.map((t) => [t.itemId, t.title]))
  return rows.map((d): LogLine => {
    const p = places.ebay(d.campaignId, d.listingId ? [d.listingId] : []), budget = d.kind === 'budget', ad = d.kind === 'ad_removed', id = `${d.campaignId}|${d.kind}|${d.listingId ?? ''}`
    return {
      id: `there:${id}`, at: d.setAt, channel: 'ebay', market: ebayMarket(d.marketplace), currency: p.currency, maker: 'shop', by: null, makerId: null, what: budget ? 'budget' : ad ? 'listings_out' : 'rate', name: d.listingId ? title.get(d.listingId) ?? d.listingId : d.campaignName, campaign: { id: d.campaignId, name: d.campaignName, channel: 'ebay' },
      unit: budget ? 'money' : ad ? 'word' : 'percent', before: ad ? 'ad' : hidden ? null : String(d.nexusValue), after: ad ? 'gone' : hidden || d.ebayValue === null ? null : String(d.ebayValue), why: null, evidence: null, went: 'changed_there', error: null, tries: null, back: { can: 'keep', id }, count: 1, run: null, product: p.product?.id ?? null, portfolio: null,
    }
  })
}
/** `costs`: may see what a product costs. A read that does not say so gets none. */
const loaded = (q: Pick<LogQuery, 'from' | 'to' | 'hourly'>, hidden: boolean, costs = false) => sharedRead(`log:${q.from.toISOString().slice(0, 13)}:${q.to.toISOString().slice(0, 13)}:${q.hourly}:${hidden}:${costs}`, 30, () => load(q.from, q.to, q.hourly, hidden, costs))

// ── the choice of a person ──────────────────────────────────────────────────────────────────────

/** Is this line in the chosen places? One without a market (a note, a change of the whole account) belongs to its channel. Pure. */
export function inPlaces(l: Pick<LogLine, 'channel' | 'market'>, q: Pick<LogQuery, 'channels' | 'markets' | 'places'>): boolean {
  if (q.places) return q.places.includes(`${l.channel}-${l.market}`)
  return (!q.channels || q.channels.includes(l.channel)) && (!q.markets || l.market === null || q.markets.includes(l.market))
}
const low = (s: string | null | undefined) => (s ?? '').toLowerCase()
/** Pure: does a line fit all filters but the places? */
export function fits(l: LogLine, q: Omit<LogQuery, 'from' | 'to' | 'hourly' | 'channels' | 'markets' | 'places' | 'page' | 'per' | 'sort' | 'dir'>): boolean {
  if (q.maker.length && !q.maker.includes(l.maker)) return false
  if (q.what.length && !q.what.includes(l.what)) return false
  if (q.went.length && !q.went.some((w) => (w === 'back' ? l.back.can === 'done' : w === 'bad' ? l.went === 'held' || l.went === 'refused' : l.went === w))) return false
  // One name, or ids: a goal asks for its plan and its two rules together.
  if (q.by && l.by !== q.by && !(l.makerId && q.by.split(',').includes(l.makerId))) return false
  if (q.campaign && l.campaign?.id !== q.campaign) return false
  if (q.portfolio && l.portfolio !== q.portfolio) return false
  if (q.product && l.product !== q.product) return false
  if (q.help.length && !(l.help && q.help.includes(l.help.v))) return false
  if (q.canBack && l.back.can !== 'back') return false
  if (q.noName && (l.by || l.maker === 'shop' || l.maker === 'brain' || l.maker === 'goal' || l.maker === 'budget')) return false
  if (q.noReason && (l.why || l.went === 'note')) return false
  const words = low(q.q).trim()
  return !words || [l.name, l.campaign?.name, l.by, l.why, l.what].some((x) => low(x).includes(words))
}
/** What did not arrive first, then what is on its way, then what is done. */
const WENT_ORDER: readonly AdsTodayChange['went'][] = ['refused', 'held', 'not_known', 'on_its_way', 'stopped', 'replaced', 'changed_there', 'test', 'arrived', 'nexus', 'note']
const wordsOf: Readonly<Record<Exclude<LogSort, 'when'>, (l: LogLine) => string | null>> = {
  who: (l) => `${String(ADS_TODAY_MAKERS.indexOf(l.maker)).padStart(2, '0')} ${low(l.by)}`, name: (l) => `${l.what} ${low(l.name)}`, market: (l) => l.market, shop: (l) => String(WENT_ORDER.indexOf(l.went)).padStart(2, '0'),
}
/** The whole list in the order a person pressed, before it is cut into pages. The same word: the newest first. No word: last. Pure. */
export function sortedLog(lines: readonly LogLine[], sort: LogSort = 'when', dir: 'asc' | 'desc' = 'desc'): readonly LogLine[] {
  if (sort === 'when') return dir === 'desc' ? lines : [...lines].reverse()
  const of = wordsOf[sort], way = dir === 'asc' ? 1 : -1
  return lines.map((l, i) => ({ l, i, w: of(l) })).sort((a, b) => (a.w === b.w ? a.i - b.i : a.w === null ? 1 : b.w === null ? -1 : a.w < b.w ? -way : way)).map((x) => x.l)
}
export async function logOf(q: LogQuery, hidden: boolean, costs = false): Promise<AdsTodayLog> {
  const all = await loaded(q, hidden, costs), fit = sortedLog(all.lines.filter((l) => inPlaces(l, q) && fits(l, q)), q.sort, q.dir), at = (q.page - 1) * q.per
  return { items: fit.slice(at, at + q.per).map(({ product: _, portfolio: __, lever: ___, ...l }) => l), total: fit.length, from: q.from.toISOString(), to: q.to.toISOString(), older: all.older, unread: all.unread }
}
/** All lines of the choice, for the file and the history of a product; `older` and `unread`: what is missing. */
export async function logLines(q: LogQuery, hidden: boolean, costs = false): Promise<Pick<Loaded, 'older' | 'unread'> & { lines: readonly LogLine[] }> { const all = await loaded(q, hidden, costs); return { lines: sortedLog(all.lines.filter((l) => inPlaces(l, q) && fits(l, q)), q.sort, q.dir), older: all.older, unread: all.unread } }

/** The tiles and the chips above the list: of the chosen time and places, without the other filters. `what`: only of these kinds (the page about budgets). */
export async function logHead(q: Pick<LogQuery, 'from' | 'to' | 'hourly' | 'channels' | 'markets' | 'places' | 'what'>, hidden: boolean, costs = false, now = new Date()): Promise<AdsTodayLogHead> {
  // Asked with the rights of the list beside it, it is the same read: the page asks for both at once, and it is a long one.
  const all = await loaded(q, hidden, costs)
  return { from: q.from.toISOString(), to: q.to.toISOString(), ...headOf(all.lines.filter((l) => inPlaces(l, q) && (!q.what.length || q.what.includes(l.what))), romeMidnight(now).toISOString()), hourly: all.hourly, older: all.older, unread: all.unread }
}
/** The day a person calls it: 23:30 UTC is the next day already. */
export const romeDay = (at: string): string => dayIn(new Date(at), ADS_CLOCK)
/** Pure. */
export function headOf(lines: readonly LogLine[], today: string): Omit<AdsTodayLogHead, 'from' | 'to' | 'hourly' | 'older' | 'unread'> {
  const real = lines.filter((l) => l.went !== 'note' && l.went !== 'changed_there'), n = (f: (l: LogLine) => boolean) => real.filter(f).reduce((x, l) => x + l.count, 0), days = new Map<string, number>(), by = new Map<string, AdsTodayLogHead['by'][number]>()
  for (const l of real) {
    const day = romeDay(l.at)
    days.set(day, (days.get(day) ?? 0) + l.count)
    if (!l.by || l.maker === 'you') continue
    const key = `${l.maker}|${l.makerId ?? l.by}`, b = by.get(key) ?? { maker: l.maker, id: l.makerId, name: l.by, n: 0, bad: 0 }
    b.n += l.count; if (l.went === 'held' || l.went === 'refused') b.bad += l.count
    by.set(key, b)
  }
  return {
    today: n((l) => l.at >= today), byDay: [...days].sort(([a], [b]) => a.localeCompare(b)).map(([day, x]) => ({ day, n: x })), byYou: n((l) => l.maker === 'you'), people: new Set(real.filter((l) => l.maker === 'you' && l.by).map((l) => l.by)).size, onTheirWay: n((l) => l.went === 'on_its_way'), notArrived: { held: n((l) => l.went === 'held'), refused: n((l) => l.went === 'refused') },
    withReason: { n: n((l) => !!l.why), all: n(() => true) }, takenBack: n((l) => l.back.can === 'done'), makers: Object.fromEntries(ADS_TODAY_MAKERS.map((m) => [m, lines.filter((l) => l.maker === m).reduce((x, l) => x + l.count, 0)])) as Record<AdsTodayMaker, number>, by: [...by.values()].sort((a, b) => b.bad - a.bad || b.n - a.n).slice(0, 12), newest: real[0]?.at ?? null,
  }
}
