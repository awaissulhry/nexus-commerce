/**
 * GET /advertising/overview/movers — the products, campaigns or keywords whose sales from ads were far from a normal day on the
 * newest day that was read. A normal day is the average of the 14 days before, counting only days that were read: a day nobody
 * read is not a day without a sale. The numbers are those of the Ad Manager's lists (manager/numbers.ts).
 */
import type { AdsOverviewBy, AdsOverviewMover, AdsOverviewMovers } from '@nexus/shared/ads-overview'
import prisma from '../../../db.js'
import { familyAds } from '../manager/products.js'
import { readNumbers, type Report } from '../manager/numbers.js'
import { managerScope, microsPerMinor, type ManagerPlace, type ManagerScope } from '../manager/scope.js'
import { addDays, daysOf, hundredthsToMinor } from '../places/sums.js'
import type { ChoiceQuery } from '../places/places.service.js'
import { ADS_CLOCK, dayIn } from './clock.js'

const BEFORE = 14, MOST = 5
/** One thing at one place in one window, in the smallest unit of its currency. */
export interface MoveRow { id: string; place: string; channel: string; currency: string | null; sales: number; spend: number; orders: number }

/** Pure: the biggest steps up and down. `days`: how many days before were read, by place. */
export function movesOf(now: readonly MoveRow[], before: readonly MoveRow[], days: ReadonlyMap<string, number>): { up: Array<MoveRow & { usual: number }>; down: Array<MoveRow & { usual: number }> } {
  const key = (r: MoveRow) => `${r.channel}|${r.id}|${r.currency}`, all = new Map<string, MoveRow & { usual: number }>(), at = (r: MoveRow) => { const k = key(r), x = all.get(k) ?? { ...r, sales: 0, spend: 0, orders: 0, usual: 0 }; all.set(k, x); return x }
  for (const r of now) { const x = at(r); x.sales += r.sales; x.spend += r.spend; x.orders += r.orders }
  for (const r of before) { const n = days.get(r.place) ?? 0; if (n > 0) at(r).usual += r.sales / n }
  const rows = [...all.values()].map((r) => ({ ...r, usual: Math.round(r.usual) })), step = (r: { sales: number; usual: number }) => r.sales - r.usual
  // Under one unit of money nothing really moved.
  return { up: rows.filter((r) => step(r) >= 100).sort((a, b) => step(b) - step(a)).slice(0, MOST), down: rows.filter((r) => step(r) <= -100).sort((a, b) => step(a) - step(b)).slice(0, MOST) }
}

const REPORTS: Record<Exclude<AdsOverviewBy, 'products'>, Record<string, Report>> = { campaigns: { AMAZON: 'amazon_campaign', EBAY: 'ebay_campaign' }, keywords: { AMAZON: 'amazon_target', EBAY: 'ebay_keyword' } }
async function rowsOf(by: AdsOverviewBy, scope: ManagerScope, places: readonly ManagerPlace[], channel: string, from: string, to: string): Promise<MoveRow[]> {
  if (by === 'products') return (await familyAds({ filters: { ranges: {} } }, { ...scope, places: [...places] }, { from, to })).flatMap((r) => (r.family ? [{ id: r.family, place: r.place, channel, currency: r.cur, sales: r.sales ?? 0, spend: r.spend ?? 0, orders: r.orders ?? 0 }] : []))
  const n = await readNumbers(REPORTS[by][channel]!, { from, to }), placeOf = new Map(places.flatMap((p) => p.raws.map((raw) => [raw, p] as const)))
  return n.k.flatMap((id, i) => {
    const p = placeOf.get(n.x[i]!), currency = n.c1[i] ?? p?.currency ?? null
    return p && id ? [{ id, place: p.id, channel, currency, sales: hundredthsToMinor(n.sales![i] ?? 0, currency ?? 'EUR'), spend: Math.round((n.cost![i] ?? 0) / microsPerMinor(currency)), orders: n.orders![i] ?? 0 }] : []
  })
}

export async function overviewMovers(q: ChoiceQuery & { by: AdsOverviewBy }, now: Date = new Date()): Promise<AdsOverviewMovers> {
  const yesterday = addDays(dayIn(now, ADS_CLOCK), -1), first = addDays(yesterday, -BEFORE - 3)
  const scope = await managerScope({ at: q.at, channels: q.channels, markets: q.markets, from: first, to: yesterday }, 'campaigns'), days: AdsOverviewMovers['days'] = [], nowRows: MoveRow[] = [], oldRows: MoveRow[] = [], readBefore = new Map<string, number>()
  for (const channel of ['AMAZON', 'EBAY']) {
    const places = scope.places.filter((p) => p.channel === channel), day = daysOf(first, yesterday).filter((d) => places.some((p) => p.readDays.has(d))).at(-1)
    if (!day || day < addDays(yesterday, -3)) continue
    const from = addDays(day, -BEFORE), to = addDays(day, -1), before = daysOf(from, to)
    for (const p of places) readBefore.set(p.id, before.filter((d) => p.readDays.has(d)).length)
    const [a, b] = await Promise.all([rowsOf(q.by, scope, places, channel, day, day), rowsOf(q.by, scope, places, channel, from, to)])
    days.push({ channel, day, before: Math.max(0, ...places.map((p) => readBefore.get(p.id)!)) }); nowRows.push(...a); oldRows.push(...b)
  }
  const { up, down } = movesOf(nowRows, oldRows, readBefore), about = await namesOf(q.by, [...up, ...down]), marketOf = new Map(scope.places.map((p) => [p.id, p.market]))
  const line = (r: MoveRow & { usual: number }): AdsOverviewMover => {
    const x = about.get(`${r.channel}|${r.id}`)
    return { key: `${r.channel}|${r.id}|${r.currency}`, id: x?.id ?? r.id, name: x?.name ?? 'Not in Nexus any more', channel: r.channel, market: q.by === 'products' ? null : marketOf.get(r.place) ?? null, currency: r.currency, campaign: x?.campaign ?? null, salesCents: r.sales, usualCents: r.usual, spendCents: r.spend, orders: r.orders, acos: r.sales > 0 ? (r.spend / r.sales) * 100 : null }
  }
  return { by: q.by, days, up: up.map(line), down: down.map(line) }
}

type Named = Map<string, { id: string; name: string; campaign: { id: string; name: string } | null }>
async function namesOf(by: AdsOverviewBy, rows: readonly MoveRow[]): Promise<Named> {
  const ids = (channel: string) => rows.filter((r) => r.channel === channel).map((r) => r.id), out: Named = new Map()
  if (by === 'products') { for (const p of await prisma.product.findMany({ where: { id: { in: rows.map((r) => r.id) } }, select: { id: true, name: true } })) for (const ch of ['AMAZON', 'EBAY']) out.set(`${ch}|${p.id}`, { id: p.id, name: p.name, campaign: null }); return out }
  if (by === 'campaigns') {
    const [a, e] = await Promise.all([prisma.campaign.findMany({ where: { externalCampaignId: { in: ids('AMAZON') } }, select: { id: true, name: true, externalCampaignId: true } }), prisma.ebayCampaign.findMany({ where: { externalCampaignId: { in: ids('EBAY') } }, select: { id: true, name: true, externalCampaignId: true } })])
    for (const [ch, list] of [['AMAZON', a], ['EBAY', e]] as const) for (const c of list) out.set(`${ch}|${c.externalCampaignId}`, { id: c.id, name: c.name, campaign: { id: c.id, name: c.name } })
    return out
  }
  const campaign = { select: { id: true, name: true } } as const
  const [a, e] = await Promise.all([
    prisma.adTarget.findMany({ where: { id: { in: ids('AMAZON') } }, select: { id: true, expressionValue: true, adGroup: { select: { campaign } } } }),
    prisma.ebayKeyword.findMany({ where: { externalKeywordId: { in: ids('EBAY') } }, select: { id: true, externalKeywordId: true, text: true, campaign } }),
  ])
  for (const t of a) out.set(`AMAZON|${t.id}`, { id: t.id, name: t.expressionValue, campaign: t.adGroup.campaign })
  for (const k of e) out.set(`EBAY|${k.externalKeywordId}`, { id: k.id, name: k.text, campaign: k.campaign })
  return out
}
