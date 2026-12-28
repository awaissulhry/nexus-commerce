/**
 * GET /advertising/calendar — what comes, on one line of days (packages/shared/ads-calendar.ts). Each source is read on its own and named
 * when it fails: the events of Commerce, budget schedules with a date, special days of the hourly plans, goods on their way, the stock.
 * Reads only. A plan is moved through its own route.
 */
import type { AdsCalDate, AdsCalendar, AdsCalReady } from '@nexus/shared/ads-calendar'
import prisma from '../../../db.js'
import { logger } from '../../../utils/logger.js'
import { read } from '../manager/run.js'
import { productBoard } from '../products/board.js'
import { families, sellable } from '../manager/products.js'
import { placesOf } from '../today/places.js'
import { clashesOf, demandOf, gapOf, holidaysOf, isoDay, monday, plus, salesOf } from './pure.js'

const READY_DAYS = 90, list = (v: unknown): Array<Record<string, unknown>> => (Array.isArray(v) ? (v as Array<Record<string, unknown>>) : []), num = (v: unknown): number => Number(String(v ?? '').replace(',', '.'))
/** Does this schedule give more money in one of its hours? Pure. */
export const givesMore = (type: string, windows: unknown): boolean => list(windows).some((w) => { const v = num(w.value); return Number.isFinite(v) && (type === 'budget-multiplier' ? v > 1 : w.adj === 'incPct' && v > 0) })
const cut = (d: Pick<AdsCalDate, 'from' | 'to'>, from: string, to: string): boolean => d.to >= from && d.from <= to

export async function adsCalendar(from: string, to: string, now = new Date()): Promise<AdsCalendar> {
  const unread: string[] = [], or = <T>(part: string, work: Promise<T>, none: T): Promise<T> => work.catch((e: unknown) => { unread.push(part); logger.warn('[ads-calendar] a part of the calendar could not be read', { part, error: e instanceof Error ? e.message : String(e) }); return none })
  const today = isoDay(now), a = new Date(`${from}T00:00:00Z`), z = new Date(`${to}T23:59:59.999Z`), years = [...new Set([Number(from.slice(0, 4)), Number(to.slice(0, 4))])], all = await families(), name = new Map(all.map((f) => [f.id, f.name])), root = new Map(all.flatMap((f) => f.members.map((m) => [m, f.id] as const))), own = [...new Set(all.flatMap(sellable))]
  const [events, budgets, specials, goods, board, sold, span] = await Promise.all([
    or('events of Commerce', prisma.retailEvent.findMany({ where: { startDate: { lte: z }, endDate: { gte: a } }, include: { priceActions: { where: { isActive: true }, select: { id: true } } }, orderBy: { startDate: 'asc' }, take: 300 }), []),
    or('budget schedules', prisma.budgetSchedule.findMany({ where: { neverExpire: false, startDate: { not: null, lte: z }, OR: [{ endDate: null }, { endDate: { gte: a } }] }, select: { id: true, name: true, type: true, campaigns: true, windows: true, startDate: true, endDate: true, enabled: true } }), []),
    or('special days', prisma.rankScheduleEvent.findMany({ where: { startsAt: { lte: z }, endsAt: { gte: a } }, select: { id: true, name: true, startsAt: true, endsAt: true, enabled: true, group: { select: { id: true, name: true, marketplace: true, enabled: true, schedules: { select: { campaignId: true } } } } } }), []),
    or('deliveries', read<{ id: string; day: string; units: number }>(`SELECT i."productId" AS id, s."expectedAt"::date::text AS day, SUM(i."quantityExpected" - i."quantityReceived")::int AS units FROM "InboundShipmentItem" i JOIN "InboundShipment" s ON s.id = i."inboundShipmentId"
       WHERE i."productId" = ANY($1::text[]) AND s."expectedAt" BETWEEN $2::date AND $3::date + 1 AND s.status::text IN ('SUBMITTED', 'IN_TRANSIT', 'ARRIVED', 'RECEIVING', 'PARTIALLY_RECEIVED') AND i."quantityExpected" > i."quantityReceived" GROUP BY 1, 2`, [own, from, to]), []),
    or('stock', productBoard(now), null), or('sales of a year ago', read<{ day: string; units: number }>(`SELECT date::text AS day, SUM("unitsSold")::float8 AS units FROM "ProductProfitDaily" WHERE date BETWEEN $1::date - 371 AND $2::date - 358 GROUP BY 1`, [from, to]), []), or('sales of a year ago', read<{ first: string | null; last: string | null }>(`SELECT MIN(date)::text AS first, MAX(date)::text AS last FROM "ProductProfitDaily"`, []), []),
  ])
  const places = await placesOf({ amazon: [...budgets.flatMap((b) => list(b.campaigns).map((c) => String(c.id ?? ''))), ...specials.flatMap((s) => s.group.schedules.map((x) => x.campaignId))] }), about = (ids: string[]) => { const p = new Map<string, string>(), m = new Set<string>(); for (const id of ids) { const x = places.amazon(id); if (x.product) p.set(x.product.id, x.product.name); if (x.market) m.add(x.market) } return { products: [...p].map(([id, n]) => ({ id, name: n })), markets: m.size ? [...m].sort() : null } }
  const blank = { markets: null, products: [], n: null, up: false, off: false, soft: false, lift: null, note: null }, landed = new Map<string, AdsCalDate>()
  for (const g of goods) { const id = root.get(g.id); if (!id) continue; const k = `goods:${id}:${g.day}`, had = landed.get(k); landed.set(k, had ? { ...had, n: (had.n ?? 0) + g.units } : { ...blank, id: k, kind: 'goods', name: name.get(id) ?? '', from: g.day, to: g.day, products: [{ id, name: name.get(id) ?? '' }], n: g.units }) }
  const gaps = new Map((board?.products ?? []).flatMap((f) => { const g = f.stock && name.has(f.id) ? gapOf({ id: f.id, name: name.get(f.id)!, units: f.stock.units, days: f.stock.days, next: f.stock.next }, today, plus(today, 120)) : null; return g ? [[f.id, g] as const] : [] }))
  const dates: AdsCalDate[] = [
    ...events.map((e): AdsCalDate => ({ ...blank, id: `event:${e.id}`, kind: isoDay(e.endDate) > plus(isoDay(e.startDate), 31) ? 'season' : 'sale', name: e.name, from: isoDay(e.startDate), to: isoDay(e.endDate), markets: e.marketplace ? [e.marketplace] : null, products: [], off: !e.isActive, lift: Number(e.expectedLift), note: e.priceActions.length ? 'price' : null })),
    ...years.flatMap(salesOf).filter((d) => !events.some((e) => e.isActive && isoDay(e.startDate) <= d.to && isoDay(e.endDate) >= d.from && e.name.toLowerCase().includes(d.name.toLowerCase().split(' ')[0]!))),
    ...budgets.map((b): AdsCalDate => { const ids = list(b.campaigns).map((c) => String(c.id ?? '')); return { ...blank, ...about(ids), id: `budget:${b.id}`, kind: 'plan', name: b.name, from: isoDay(b.startDate!), to: b.endDate ? isoDay(b.endDate) : to, n: ids.length, up: givesMore(b.type, b.windows), off: !b.enabled } }),
    ...specials.map((s): AdsCalDate => { const ids = s.group.schedules.map((x) => x.campaignId); return { ...blank, ...about(ids), id: `special:${s.id}`, kind: 'plan', name: `${s.group.name}: ${s.name}`, from: isoDay(s.startsAt), to: isoDay(new Date(Math.max(s.startsAt.getTime(), s.endsAt.getTime() - 1))), markets: s.group.marketplace ? [s.group.marketplace] : null, n: ids.length, off: !s.enabled || !s.group.enabled, note: s.group.id } }),
    ...landed.values(), ...[...gaps].map(([id, g]): AdsCalDate => ({ ...blank, id: `gap:${id}`, kind: 'trouble', name: name.get(id)!, from: g.from, to: g.to, products: [{ id, name: name.get(id)! }], note: g.free })),
  ].filter((d) => cut(d, from, to)).sort((x, y) => x.from.localeCompare(y.from) || x.name.localeCompare(y.name))
  // The products say themselves what they could not read. Without the stock no gap is known, so none is no "no clash".
  unread.push(...(board?.unread ?? []).filter((part) => part === 'stock' || part === 'deliveries'))
  const blind = !board || board.unread.includes('stock'), clashes = clashesOf(dates, gaps), read_ = span[0]?.first && span[0].last ? { first: span[0].first, last: span[0].last } : null
  return {
    from, to, today, dates, clashes, holidays: years.flatMap(holidaysOf).filter((h) => h.day >= from && h.day <= to), demand: demandOf(sold, from, Math.max(1, Math.round((Date.parse(to) - Date.parse(monday(from))) / (7 * 86_400_000))), read_), unread: [...new Set(unread)],
    ready: dates.filter((d) => d.kind === 'sale' && !d.off && d.to >= today && d.from <= plus(today, READY_DAYS)).map((d) => readyOf(d, dates, board?.products ?? null, blind ? null : clashes.length, gaps)),
  }
}
/** Six checks before a sale day. What could not be read is not "ready". `clashes` null: the stock was not read. Pure. */
export function readyOf(d: AdsCalDate, dates: readonly AdsCalDate[], facts: ReadonlyArray<{ id: string; costMissing: number; stock: { units: number } | null }> | null, clashes: number | null, gaps: ReadonlyMap<string, { from: string; to: string }>): AdsCalReady {
  const during = (kind: string) => dates.filter((x) => x.kind === 'plan' && x.id.startsWith(kind) && !x.off && x.from <= d.to && x.to >= d.from), known = facts?.filter((f) => f.stock) ?? [], good = known.filter((f) => { const g = gaps.get(f.id); return !g || g.from > d.to || g.to < d.from }), costs = facts?.filter((f) => !f.costMissing) ?? []
  return { id: d.id, checks: [
    { id: 'stock', ok: known.length > 0 && good.length === known.length, n: facts && clashes !== null ? good.length : null, of: facts && clashes !== null ? known.length : null }, { id: 'budget', ok: during('budget:').some((x) => x.up), n: during('budget:').length, of: null }, { id: 'hours', ok: during('special:').length > 0, n: during('special:').length, of: null },
    { id: 'price', ok: d.note === 'price', n: null, of: null }, { id: 'cost', ok: !!facts?.length && costs.length === facts.length, n: facts ? costs.length : null, of: facts?.length ?? null }, { id: 'clash', ok: clashes === 0, n: clashes, of: null },
  ] }
}
