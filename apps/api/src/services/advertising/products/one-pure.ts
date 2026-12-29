/** The page of one product, the parts that count and no more: no database, no clock (`one.vitest.test.ts`). */
import { adsPiece, pieceLimit } from '@nexus/shared/ads-left'
import type { AdsHappened, AdsLightState, AdsProductLight, AdsProductPieceAt, AdsProductPlanAt, AdsProductSizeBack, AdsProductSizes, AdsProductWord, AdsStage, AdsStageDoes } from '@nexus/shared/ads-products'
import { ADS_STAGES, isAdsStage } from '@nexus/shared/ads-products'
import { returnFitDirection } from '../../reviews/review-fit.js'
import { defaultPhases } from '../ads-playbook/defaults.js'
import type { PhaseRecipes, TemplateDoc } from '../ads-playbook/doc.js'
import type { PhaseCheck } from '../ads-playbook/phase-check.js'
import { ebayMarket } from '../today/asks-pure.js'
import type { LogLine } from '../today/log.js'
import type { TaxView } from '../../ads-core/market-tax.js'
import { bySize, howOf, taxOf } from './pure.js'

// ── the plan ──
export type Phases = TemplateDoc['phases']
const START = defaultPhases([], {})
/** What Nexus does in each stage, from the playbook and the numbers it holds for this product. Pure. */
export function doesOf(phases: Phases | null, recipes: PhaseRecipes | null): AdsStageDoes[] {
  return ADS_STAGES.map((stage) => {
    const p = phases?.[stage] ?? START[stage]!, own = recipes?.[stage], kept = Object.values(p.slots ?? {})
    return {
      stage, targetAcosPct: own?.targetAcosPct ?? null, keywordAfterOrders: p.harvestCadence === 'off' ? null : own?.harvestMinOrders ?? p.recipe.harvest?.minOrders ?? null, blockAfterClicks: own?.negateMinClicks ?? p.recipe.negate?.minClicks ?? null,
      topOfSearch: p.rank?.performance ?? 'off', looks: p.harvestCadence, research: kept.includes('floor') || (!phases && stage === 'DEFEND') ? 'low' : p.weights || (!phases && stage === 'CLEAR_STOCK') ? 'more' : 'normal',
    }
  })
}
/** The check of a stage as a page says it. Pure. */
export function checkOf(c: PhaseCheck | null): Pick<AdsProductPlanAt, 'since' | 'days' | 'heldDays' | 'next' | 'ready'> {
  if (!c) return { since: null, days: null, heldDays: 0, next: [], ready: null }
  const to = c.proposal?.to
  return {
    since: c.since, days: c.daysInPhase, heldDays: c.hold.held ? c.hold.daysLeft : 0, ready: isAdsStage(to) ? to : null,
    next: c.exits.map((e) => ({ to: isAdsStage(e.to) ? (e.to as AdsStage) : 'ask' as const, met: e.met, lines: e.conditions.map((k) => { const now = (k as unknown as Record<string, unknown>)[k.metric]; return { metric: k.metric, op: k.op, value: k.value, windowDays: k.windowDays ?? null, now: typeof now === 'number' ? now : null, met: k.met } }) })),
  }
}
export const light = (id: AdsProductLight['id'], state: AdsLightState, n: number | null = null, of: number | null = null): AdsProductLight => ({ id, state, n, of })
/** Few or no sizes: a warning; none at all: it stops you. Pure. */
export const partLight = (id: AdsProductLight['id'], good: number, of: number): AdsProductLight => light(id, of === 0 ? 'unknown' : good === of ? 'ok' : good === 0 ? 'no' : 'look', good, of)

// ── money ──
export interface Economics { marketplace: string; priceCents: number | null; currency: string; cogsCents: number | null; ebayFeesCents: number | null; shippingCostCents: number | null }
/** One listing of eBay as one piece. Pure. */
export function ebayPiece(e: Economics, tax: TaxView, pieces: number): AdsProductPieceAt {
  const how = howOf(tax, e.marketplace), piece = adsPiece({ priceCents: e.priceCents, ...taxOf(tax.rate(e.marketplace)), costCents: e.cogsCents, feeCents: e.ebayFeesCents, shippingCents: e.shippingCostCents, returnsCents: null })
  return { channel: 'EBAY', market: ebayMarket(e.marketplace) ?? e.marketplace, currency: e.currency, pieces, from: 'listing', piece, how, ...pieceLimit(piece, how) }
}
// ── sizes ──
export interface Kid { id: string; size: string | null; colour: string | null }
/** What comes back of each size, most first; a size nobody bought is left out. Pure. */
export function backsOf(kids: readonly Kid[], sold: ReadonlyMap<string, number>, back: ReadonlyArray<{ id: string; units: number; reason: string | null; notes: string | null }>): AdsProductSizeBack[] {
  return kids.map((k) => {
    const own = back.filter((b) => b.id === k.id), n = own.reduce((x, b) => x + b.units, 0), s = sold.get(k.id) ?? 0, way = (d: 'small' | 'large') => own.reduce((x, b) => x + (returnFitDirection(b.reason, b.notes) === d ? b.units : 0), 0)
    return { colour: k.colour, size: k.size, sold: s, back: n, pct: s > 0 ? Math.round((n / s) * 1000) / 10 : null, small: way('small'), large: way('large') }
  }).filter((r) => r.sold > 0 || r.back > 0).sort((a, b) => b.back - a.back || (b.pct ?? 0) - (a.pct ?? 0) || bySize(a.size ?? '', b.size ?? ''))
}
/** For each colour: ad groups that hold only it, and those it shares. Pure. */
export function groupsOf(ads: ReadonlyArray<{ group: string; product: string }>, kids: readonly Kid[], strangers: ReadonlySet<string> = new Set()): AdsProductSizes['groups'] {
  const colour = new Map(kids.map((k) => [k.id, k.colour])), by = new Map<string, Set<string>>()
  for (const a of ads) { const c = colour.get(a.product); by.set(a.group, (by.get(a.group) ?? new Set()).add(c ?? '?')) }
  return [...new Set(kids.flatMap((k) => (k.colour ? [k.colour] : [])))].map((c) => { const has = [...by].filter(([, s]) => s.has(c)), own = has.filter(([g, s]) => s.size === 1 && !strangers.has(g)).length; return { colour: c, own, shared: has.length - own } }).sort((a, b) => b.own + b.shared - a.own - a.shared || a.colour.localeCompare(b.colour))
}

// ── words ──
export interface Asked { word: string; week: string; volume: number; seen: number; seenAll: number; clicked: number; clickedAll: number; bought: number; boughtAll: number }
export interface Paid { word: string; orders: number; clicks: number; spend: number; sales: number }
export const key = (s: string): string => s.trim().toLowerCase().replace(/\s+/g, ' ')
/** Our part of 100; a market that Amazon counted as 0 says nothing. */
const pct = (ours: number, all: number): number | null => (all > 0 ? Math.round(Math.max(0, Math.min(1, ours / all)) * 1000) / 10 : null)
/** Both reports by the same word: what sells most first, then what is searched most. Pure. */
export function wordsOf(asked: readonly Asked[], paid: readonly Paid[], keywords: ReadonlySet<string>): AdsProductWord[] {
  const out = new Map<string, AdsProductWord>(), blank = (word: string): AdsProductWord => ({ word, volume: 0, seenPct: null, clickedPct: null, boughtPct: null, orders: 0, clicks: 0, spendCents: 0, salesCents: 0, hasKeyword: keywords.has(key(word)) })
  for (const a of asked) out.set(key(a.word), { ...blank(a.word), volume: a.volume, seenPct: pct(a.seen, a.seenAll), clickedPct: pct(a.clicked, a.clickedAll), boughtPct: pct(a.bought, a.boughtAll) })
  for (const p of paid) { const w = out.get(key(p.word)) ?? blank(p.word); out.set(key(p.word), { ...w, orders: w.orders + p.orders, clicks: w.clicks + p.clicks, spendCents: (w.spendCents ?? 0) + p.spend, salesCents: (w.salesCents ?? 0) + p.sales }) }
  return [...out.values()].sort((a, b) => b.orders - a.orders || b.volume - a.volume || b.clicks - a.clicks || a.word.localeCompare(b.word))
}


// ── history ──
const MINUTE = 60_000
export const line = (o: Partial<AdsHappened> & Pick<AdsHappened, 'id' | 'at' | 'kind' | 'what'>): AdsHappened => ({ name: null, market: null, before: null, after: null, currency: null, unit: 'word', by: null, maker: null, n: 1, campaignId: null, help: null, ...o })
export const ofLog = (l: LogLine): AdsHappened => line({ id: l.id, at: l.at, kind: 'ads', what: l.what, name: l.name, market: l.market, before: l.before, after: l.after, currency: l.currency, unit: l.unit, by: l.by, maker: l.maker, n: l.count, campaignId: l.campaign?.id ?? null, help: l.help ? (l.help.v === 'few' ? 'early' : l.help.v) : null })
/** Many sizes at the same minute, the same thing: one line that says how many. Pure. */
export function together(rows: readonly AdsHappened[]): AdsHappened[] {
  const out = new Map<string, AdsHappened>()
  for (const r of rows) { const k = `${r.kind}|${r.what}|${r.market}|${r.before}|${r.after}|${Math.floor(Date.parse(r.at) / MINUTE)}`, at = out.get(k); out.set(k, at ? { ...at, n: at.n + r.n, name: at.name === r.name ? at.name : null } : r) }
  return [...out.values()]
}
/** The stage at each saved version of the strategy: only where it changed. Pure. */
export function stagesOf(versions: ReadonlyArray<{ id: string; strategyId: string; market: string; version: number; values: unknown; actor: string; createdAt: Date }>, from: Date): AdsHappened[] {
  const was = new Map<string, string | null>(), out: AdsHappened[] = []
  for (const v of [...versions].sort((a, b) => a.version - b.version)) {
    const goal = (v.values as { goal?: unknown } | null)?.goal, now = typeof goal === 'string' && goal ? goal : null, before = was.get(v.strategyId) ?? null
    if (now !== before && v.createdAt >= from) out.push(line({ id: `stage:${v.id}`, at: v.createdAt.toISOString(), kind: 'stage', what: 'stage', market: v.market, before, after: now, by: /^user:/.test(v.actor) ? 'a person' : null, maker: /^user:/.test(v.actor) ? 'you' : null }))
    was.set(v.strategyId, now)
  }
  return out
}

