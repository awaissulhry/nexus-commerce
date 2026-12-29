/**
 * GET /advertising/products/history?id=&from=&to= — everything that happened to one product on one line: its ads (the Change log), its
 * price, when it was sold out and back, its photos and its stage. Newest first. A change of an hourly plan is left out, as in the log.
 */
import type { AdsProductHistory } from '@nexus/shared/ads-products'
import { ADS_TODAY_FATE } from '@nexus/shared/ads-today'
import prisma from '../../../db.js'
import { sellable } from '../manager/products.js'
import { logLines } from '../today/log.js'
import { line, ofLog, stagesOf, together } from './one-pure.js'
import { familyOf, parts } from './plan.js'

const MOST = 500, cents = (v: unknown): string | null => (v === null || v === undefined ? null : String(Math.round(Number(v) * 100)))
export async function productHistory(id: string, from: Date, to: Date, hidden: boolean): Promise<AdsProductHistory | null> {
  const f = await familyOf(id); if (!f) return null
  const unread: string[] = [], or = parts(unread), all = [...new Set([f.id, ...sellable(f)])], at = { gte: from, lte: to }
  const [log, prices, out, photos, stages] = await Promise.all([
    or('changes of the ads', logLines({ from, to, hourly: false, channels: null, markets: null, places: null, maker: [], what: [], went: [], by: null, campaign: null, portfolio: null, product: f.id, help: [], q: '', canBack: false, noName: false, noReason: false, page: 1, per: MOST }, hidden)),
    or('prices', prisma.priceChangeEvent.findMany({ where: { productId: { in: all }, changedAt: at }, select: { id: true, sku: true, marketplace: true, oldPrice: true, newPrice: true, currency: true, source: true, changedAt: true }, orderBy: { changedAt: 'desc' }, take: MOST })),
    or('sold-out days', prisma.stockoutEvent.findMany({ where: { productId: { in: all }, OR: [{ startedAt: at }, { endedAt: at }] }, select: { id: true, sku: true, startedAt: true, endedAt: true }, take: MOST })),
    or('photos', prisma.productEvent.findMany({ where: { aggregateId: { in: all }, aggregateType: 'Product', eventType: 'IMAGES_UPDATED', createdAt: at }, select: { id: true, createdAt: true }, orderBy: { createdAt: 'desc' }, take: MOST })),
    or('stages', prisma.adsStrategy.findMany({ where: { channel: 'AMAZON', level: 'PRODUCT', scopeId: f.id }, select: { id: true, market: true } }).then(async (own) => { const of = new Map(own.map((s) => [s.id, s.market])), rows = await prisma.adsStrategyVersion.findMany({ where: { strategyId: { in: own.map((s) => s.id) } }, select: { id: true, strategyId: true, version: true, values: true, actor: true, createdAt: true }, take: 1000 }); return rows.map((r) => ({ ...r, market: of.get(r.strategyId)! })) })),
  ])
  if (log?.unread.some((part) => part !== 'hourly' && part !== ADS_TODAY_FATE)) unread.push('changes of the ads')
  // More changes of all the ads in these days than are read: the older ones of this product are missing too.
  if (log?.older) unread.push('older changes of the ads')
  const inside = (d: Date | null): d is Date => !!d && d >= from && d <= to, lines = [
    ...(log?.lines ?? []).map(ofLog), ...stagesOf(stages ?? [], from).filter((s) => s.at <= to.toISOString()),
    ...together([
      ...(prices ?? []).map((p) => line({ id: `price:${p.id}`, at: p.changedAt.toISOString(), kind: 'price', what: p.source === 'PROMO_START' ? 'sale_start' : p.source === 'PROMO_END' ? 'sale_end' : 'price', name: p.sku, market: p.marketplace, before: cents(p.oldPrice), after: cents(p.newPrice), currency: p.currency, unit: 'money', maker: p.source === 'REPRICER' ? 'rule' : null })),
      ...(out ?? []).flatMap((o) => [...(inside(o.startedAt) ? [line({ id: `out:${o.id}`, at: o.startedAt.toISOString(), kind: 'stock', what: 'sold_out', name: o.sku })] : []), ...(inside(o.endedAt) ? [line({ id: `back:${o.id}`, at: o.endedAt.toISOString(), kind: 'stock', what: 'back', name: o.sku })] : [])]),
      ...(photos ?? []).map((p) => line({ id: `photo:${p.id}`, at: p.createdAt.toISOString(), kind: 'photo', what: 'photos' })),
    ]),
  ].sort((a, b) => b.at.localeCompare(a.at))
  return { id: f.id, from: from.toISOString(), to: to.toISOString(), lines: lines.slice(0, MOST), total: lines.length, unread }
}
