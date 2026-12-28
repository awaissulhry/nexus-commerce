/**
 * Stock and buy box as the ads see it: one line for each product family with trouble. Who may sell what is judged by
 * readStockAdGroups (ads-stock-risk.service.ts), as the retail guard and Claude's stock tools judge it, so no page says another
 * thing. Read only: no stock is written, and the pieces at Amazon are only ever read.
 */
import type { AdsManagerRef } from '@nexus/shared/ads-manager'
import type { AdsTodayHold } from '@nexus/shared/ads-today'
import prisma from '../../../db.js'
import { FACE_IMAGE_ORDER_BY, FACE_IMAGE_SELECT, pickFaceImage } from '../../product-read-cache.service.js'
import { readStockAdGroups, type StockAdGroup, type StockProduct } from '../ads-stock-risk.service.js'
import { read } from '../manager/run.js'
import type { Alert } from './alerts.js'
import { isOn, limitOf, type Limits } from './alerts-pure.js'
import { money } from './asks-pure.js'
import { sharedRead } from './shared-read.js'

const DAY = 86_400_000
export type HoldTrouble = AdsTodayHold['trouble']

export interface Family { id: string; name: string; image: string | null; sku: string | null; products: StockProduct[]; campaigns: Map<string, { name: string; market: string | null; currency: string; low: { at: Date; by: string | null } | null; families: number; allOut: boolean }>; next: { day: string; units: number | null } | null; oldUnits: number }
/** A part of the sizes that are gone is trouble from this share on: one of many is a normal day. */
const SIZES_GONE = 0.25

/** The trouble of a family, the one that needs a person first. Pure. */
export function troubleOf(f: Pick<Family, 'products' | 'campaigns' | 'oldUnits'>): HoldTrouble | null {
  if (!f.products.length) return null
  const out = f.products.filter((p) => p.units <= 0).length, low = [...f.campaigns.values()].filter((c) => c.low).length
  if (out === f.products.length) return 'sold_out'
  if (low && f.products.every((p) => p.recovered || p.units <= 0)) return 'back'
  const paced = f.products.filter((p) => p.unitsPerDay), days = daysLeft(f.products), lead = Math.max(0, ...paced.map((p) => p.lowBelowDays ?? 0))
  if (days !== null && lead > 0 && days < lead) return 'ends_soon'
  if (f.products.some((p) => p.units > 0 && p.hasBuyBox === false)) return 'buy_box'
  if (out / f.products.length >= SIZES_GONE) return 'sizes_gone'
  return f.oldUnits > 0 ? 'old_stock' : null
}
/** Days until all of it is sold at the pace of today; null: no pace is known. Pure. */
export function daysLeft(products: ReadonlyArray<Pick<StockProduct, 'units' | 'unitsPerDay'>>): number | null {
  const pace = products.reduce((n, p) => n + (p.unitsPerDay ?? 0), 0)
  return pace > 0 ? Math.floor(products.reduce((n, p) => n + Math.max(0, p.units), 0) / pace) : null
}

/** The rules and engines that put bids low for stock: only their stops are lifted here, never a budget's or a person's. */
async function stockStoppers(by: ReadonlyArray<string | null>): Promise<(actor: string | null) => { mine: boolean; name: string | null }> {
  const ids = [...new Set(by.flatMap((b) => (b ? [b.replace(/^(automation:)+/, '').replace(/^rule-/, '')] : [])))], rules = await prisma.automationRule.findMany({ where: { id: { in: ids } }, select: { id: true, name: true, actions: true } })
  const own = new Map(rules.map((r) => [r.id, { name: r.name, stock: JSON.stringify(r.actions ?? '').includes('retail_guard') }]))
  return (actor) => { const id = actor?.replace(/^(automation:)+/, '').replace(/^rule-/, '') ?? '', r = own.get(id); return { mine: r ? r.stock : /retail|stock/i.test(id), name: r?.name ?? (/retail|stock/i.test(id) ? 'Stop when sold out' : null) } }
}

export async function families(oldDays = 180, now = new Date()): Promise<{ list: Family[]; products: number; stoppedBy: (actor: string | null) => { mine: boolean; name: string | null } }> {
  const { adGroups } = await readStockAdGroups({}), ids = [...new Set(adGroups.flatMap((g) => g.productIds))]
  if (!ids.length) return { list: [], products: 0, stoppedBy: () => ({ mine: false, name: null }) }
  const parents = new Map((await prisma.product.findMany({ where: { id: { in: ids } }, select: { id: true, parentId: true } })).map((p) => [p.id, p.parentId ?? p.id])), roots = [...new Set(parents.values())]
  const [heads, coming, aged, stoppedBy] = await Promise.all([
    prisma.product.findMany({ where: { id: { in: roots } }, select: { id: true, name: true, sku: true, images: { select: FACE_IMAGE_SELECT, orderBy: FACE_IMAGE_ORDER_BY, take: 5 } } }), arrivals(ids, now), agedUnits(ids, oldDays), stockStoppers(adGroups.map((g) => g.campaign.floor?.by ?? null)),
  ])
  const by = new Map<string, Family>(heads.map((h) => [h.id, { id: h.id, name: h.name, sku: h.sku, image: pickFaceImage(h.images), products: [], campaigns: new Map(), next: null, oldUnits: 0 }])), inCampaign = new Map<string, Set<string>>(), out = new Map<string, boolean>()
  const seen = new Set<string>()
  for (const g of adGroups) for (const p of g.products) {
    const root = parents.get(p.productId), f = root ? by.get(root) : undefined
    if (!f) continue
    if (!seen.has(p.productId)) { seen.add(p.productId); f.products.push(p); const n = coming.get(p.productId); if (n && (!f.next || n.day < f.next.day)) f.next = { day: n.day, units: n.units }; else if (n && f.next && n.day === f.next.day) f.next = { day: n.day, units: (f.next.units ?? 0) + n.units }; f.oldUnits += aged.get(p.productId) ?? 0 }
    inCampaign.set(g.campaign.id, (inCampaign.get(g.campaign.id) ?? new Set()).add(f.id)); out.set(g.campaign.id, (out.get(g.campaign.id) ?? true) && p.units <= 0)
    const stop = lowOfGroup(g), mine = stop && stoppedBy(stop.by).mine ? stop : null
    f.campaigns.set(g.campaign.id, { name: g.campaign.name, market: g.campaign.marketplace, currency: g.campaign.currency, low: f.campaigns.get(g.campaign.id)?.low ?? mine, families: 0, allOut: false })
  }
  for (const f of by.values()) for (const [id, c] of f.campaigns) { c.families = inCampaign.get(id)?.size ?? 1; c.allOut = out.get(id) ?? false }
  return { list: [...by.values()], products: ids.length, stoppedBy }
}
const lowOfGroup = (g: StockAdGroup) => g.campaign.floor ?? (g.ownFloor ? { at: g.ownFloor.at, by: g.ownFloor.by } : null)
export async function arrivals(ids: string[], now: Date): Promise<Map<string, { day: string; units: number }>> {
  const rows = await read<{ id: string; day: Date; units: number }>(`SELECT DISTINCT ON (i."productId") i."productId" AS id, s."expectedAt" AS day, (i."quantityExpected" - i."quantityReceived")::int AS units FROM "InboundShipmentItem" i JOIN "InboundShipment" s ON s.id = i."inboundShipmentId"
    WHERE i."productId" = ANY($1::text[]) AND s."expectedAt" >= $2 AND s.status::text IN ('SUBMITTED', 'IN_TRANSIT', 'ARRIVED', 'RECEIVING', 'PARTIALLY_RECEIVED') AND i."quantityExpected" > i."quantityReceived" ORDER BY i."productId", s."expectedAt"`, [ids, now])
  return new Map(rows.map((r) => [r.id, { day: r.day.toISOString().slice(0, 10), units: r.units }]))
}
/** Pieces that lie at Amazon longer than the limit: its own groups of age, the newest report of each product and market. */
export async function agedUnits(ids: string[], days: number): Promise<Map<string, number>> {
  const rows = await read<{ id: string; a: number; b: number; c: number }>(`SELECT id, SUM(a)::int AS a, SUM(b)::int AS b, SUM(c)::int AS c FROM (SELECT DISTINCT ON (sku, marketplace) "productId" AS id, "quantityInAge181_270" AS a, "quantityInAge271_365" AS b, "quantityInAge365Plus" AS c FROM "FbaStorageAge"
    WHERE "productId" = ANY($1::text[]) ORDER BY sku, marketplace, "polledAt" DESC) x GROUP BY 1`, [ids])
  return new Map(rows.map((r) => [r.id, (days <= 180 ? r.a : 0) + (days <= 270 ? r.b : 0) + r.c]))
}

const familiesNow = (oldDays: number) => sharedRead(`stock:${oldDays}`, 45, () => families(oldDays))
const WEIGHT: Record<HoldTrouble, number> = { sold_out: 0, back: 1, ends_soon: 2, buy_box: 3, sizes_gone: 4, old_stock: 5 }
export async function holdsNow(limits: Limits): Promise<AdsTodayHold[]> {
  const { list, stoppedBy } = await familiesNow(limitOf(limits, 'old_stock'))
  return list.flatMap((f): AdsTodayHold[] => {
    const trouble = troubleOf(f), campaigns = [...f.campaigns.values()], low = campaigns.filter((c) => c.low)
    if (!trouble || (trouble === 'old_stock' && !isOn(limits, 'old_stock')) || (trouble === 'buy_box' && !isOn(limits, 'buy_box'))) return []
    return [{ product: { id: f.id, name: f.name, image: f.image, sku: f.sku }, trouble, units: f.products.reduce((n, p) => n + Math.max(0, p.units), 0), daysLeft: daysLeft(f.products), next: f.next, campaigns: campaigns.length, only: campaigns.filter((c) => c.families === 1).length, low: low.length, lowBy: low[0] ? stoppedBy(low[0].low!.by).name : null, oldUnits: f.oldUnits || null }]
  }).sort((a, b) => WEIGHT[a.trouble] - WEIGHT[b.trouble] || b.campaigns - a.campaigns || a.product.name.localeCompare(b.product.name))
}

/** Sold out while its ads go on, and stock that is back while its bids are still low. */
export async function stockAlerts(limits: Limits, now: Date): Promise<{ alerts: Alert[]; products: number }> {
  const { list, products, stoppedBy } = await familiesNow(limitOf(limits, 'old_stock')), out: Alert[] = []
  for (const f of list) {
    const trouble = troubleOf(f), all = [...f.campaigns].map(([id, c]) => ({ id, ...c })), product: AdsManagerRef = { id: f.id, name: f.name }, currency = all[0]?.currency ?? null, markets = [...new Set(all.map((c) => c.market))]
    const base = { channel: 'amazon' as const, market: markets.length === 1 ? markets[0]! : null, currency, product, chart: null }
    if (trouble === 'sold_out' && isOn(limits, 'sold_out')) {
      const on = all.filter((c) => c.allOut && !c.low && c.currency === currency)
      if (!on.length) continue
      const cost = await read<{ id: string; cost: bigint; low: number | null; high: number | null }>(`SELECT c.id, (SELECT COALESCE(SUM(p."costMicros"), 0) FROM "AmazonAdsDailyPerformance" p WHERE p."entityType" = 'CAMPAIGN' AND p."localEntityId" = c.id AND p.date >= $2 AND COALESCE(p."reportRunId", '') <> 'ams-stream')::bigint AS cost,
          (SELECT MIN(t."bidCents") FROM "AdTarget" t JOIN "AdGroup" g ON g.id = t."adGroupId" WHERE g."campaignId" = c.id AND t."isNegative" = false AND t."bidCents" > 0)::int AS low, (SELECT MAX(t."bidCents") FROM "AdTarget" t JOIN "AdGroup" g ON g.id = t."adGroupId" WHERE g."campaignId" = c.id AND t."isNegative" = false)::int AS high
        FROM "Campaign" c WHERE c.id = ANY($1::text[])`, [on.map((c) => c.id), new Date(now.getTime() - 7 * DAY)]), by = new Map(cost.map((c) => [c.id, c])), cents = (id: string) => Math.round(Number(by.get(id)?.cost ?? 0) / 10_000), sum = on.reduce((n, c) => n + cents(c.id), 0)
      out.push({ ...base, id: `sold_out|${f.id}`, trouble: 'sold_out', serious: true, campaigns: on.map((c) => ({ id: c.id, name: c.name })), moneyCents: sum, since: null, facts: { campaigns: on.length, next: f.next?.day ?? null, units: 0, variations: f.products.length, cost: sum, days: 7 },
        choices: [{ repair: 'bids_low', more: 'cost', held: null, lines: on.sort((a, b) => cents(b.id) - cents(a.id)).map((c) => ({ id: c.id, name: c.name, campaign: { id: c.id, name: c.name }, now: by.get(c.id)?.low ? money(by.get(c.id)!.low, by.get(c.id)!.high) : null, next: money(2), more: money(cents(c.id)) })) }] })
    }
    if (trouble === 'back' && isOn(limits, 'still_low')) {
      const low = all.filter((c) => c.low), bids = await read<{ id: string; now: number | null; low: number | null; high: number | null }>(`SELECT g."campaignId" AS id, MIN(t."bidCents")::int AS now, MIN(t."suppressedFromBidCents")::int AS low, MAX(t."suppressedFromBidCents")::int AS high FROM "AdTarget" t JOIN "AdGroup" g ON g.id = t."adGroupId" WHERE g."campaignId" = ANY($1::text[]) AND t."isNegative" = false GROUP BY 1`, [low.map((c) => c.id)]), by = new Map(bids.map((b) => [b.id, b]))
      out.push({ ...base, id: `still_low|${f.id}`, trouble: 'still_low', serious: false, campaigns: low.map((c) => ({ id: c.id, name: c.name })), moneyCents: null, since: low.map((c) => c.low!.at.toISOString()).sort()[0] ?? null, facts: { campaigns: low.length, units: f.products.reduce((n, p) => n + Math.max(0, p.units), 0), by: stoppedBy(low[0]!.low!.by).name },
        choices: [{ repair: 'give_back', more: null, held: null, lines: low.map((c) => ({ id: c.id, name: c.name, campaign: { id: c.id, name: c.name }, now: money(by.get(c.id)?.now), next: by.get(c.id)?.low ? money(by.get(c.id)!.low, by.get(c.id)!.high) : null, more: null })) }] })
    }
  }
  return { alerts: out, products }
}
