/**
 * Returns › Why they come back. What is sold and what came back is the size map of Insights (services/numbers/sizes.ts), what a
 * return costs is services/numbers too (costs.ts here): no second definition. This file only groups, finds what stands out, and
 * puts the button beside it that repairs it. READ ONLY.
 *
 *   finding SIZE     one size comes back much more often than the other sizes of its product, and the buyers say why
 *   finding BROKEN   a product comes back broken again and again
 *   Did it help?     a size table a person changed: what came back 90 days before, and since then
 *
 * A cost that is not known is counted and named, never 0. Under 15 pieces sold the map shows no colour: too few to say.
 * The list of buyers is only for eBay and our own shops, and only for people who may see customers. The 14 days are a right of the
 * buyer: nothing here refuses one.
 */
import { REASON_IDS, REASONS, type ReasonId, type WhyCell, type WhyView } from '@nexus/shared/returns'
import type { Prisma } from '@prisma/client'
import prisma from '../../../db.js'
import { csvDocument } from '../../../lib/csv.js'
import type { Viewer } from '../../../lib/auth/viewer.js'
import { addDays, dayOf, rangeOfDays } from '../../numbers/period.js'
import { readSizeMap, scalesOf, type SizeCell, type SizeRow } from '../../numbers/sizes.js'
import type { SaleLine } from '../../numbers/definition.js'
import type { ProductInfo } from '../../numbers/products.js'
import { readSales, type Reading } from '../../numbers/sales.js'
import { countryName } from '../../numbers/vat.js'
import { channelLabel } from '../../pim/matrix-cells.js'
import { returnCosts } from './costs.js'
import { deskContext, readDesk, type Desk } from './facts.js'
import { returnTabs } from './read.js'

const DAY = 86_400_000
const PERIODS = [30, 90, 365]
const READ_MAX = 5_000
/** Fewer sold pieces say nothing. */
const ENOUGH = 15
const MANY_BUYERS = 8
/** A buyer who sent back so many parcels in the period stands in the list. */
const OFTEN = 3
const percent = (part: number, of: number) => (of > 0 ? Math.round((part / of) * 1000) / 10 : null)
const whole = (part: number, of: number) => (of > 0 ? Math.round((part / of) * 100) : 0)

type Why = Map<ReasonId, number>
const add = (map: Map<string, Why>, id: string, reason: ReasonId, pieces: number) => { const own = map.get(id) ?? new Map(); own.set(reason, (own.get(reason) ?? 0) + pieces); map.set(id, own) }
const listOf = (why: Why | undefined) => [...(why ?? [])].sort((a, b) => b[1] - a[1]).map(([id, pieces]) => ({ id, pieces }))

function cellOf(c: SizeCell, why: Why | undefined): WhyCell {
  const share = percent(c.back, c.soldLong)
  return { productId: c.productId, size: c.size, sold: c.soldLong, back: c.back, percent: share, tone: c.soldLong < ENOUGH || share === null ? 'none' : share >= 15 ? 'high' : share >= 10 ? 'some' : 'few', way: c.backWhy, why: listOf(why) }
}

/** What stands out, most pieces first. PURE. */
export function findingsOf(rows: readonly SizeRow[], whyOf: ReadonlyMap<string, Why>, products: ReadonlyMap<string, Pick<ProductInfo, 'parentId'>>): Array<Omit<WhyView['findings'][number], 'buttons'>> {
  type Hit = { row: SizeRow; cell: SizeCell }
  const sizes = new Map<string, Hit[]>()
  const out: Array<Omit<WhyView['findings'][number], 'buttons'> & { weight: number }> = []
  for (const row of rows) {
    for (const cell of row.cells) if (cell.backOften && cell.backWhy && cell.size) {
      const key = `${products.get(cell.productId)?.parentId ?? row.groupId}|${cell.size.toLowerCase()}|${cell.backWhy}`
      sizes.set(key, [...(sizes.get(key) ?? []), { row, cell }])
    }
    const sum = row.cells.reduce((n, c) => ({ sold: n.sold + c.soldLong, back: n.back + c.back }), { sold: 0, back: 0 })
    const bad = row.cells.reduce((n, c) => n + (whyOf.get(c.productId)?.get('broken') ?? 0) + (whyOf.get(c.productId)?.get('defect') ?? 0) + (whyOf.get(c.productId)?.get('quality') ?? 0), 0)
    if (bad >= 3 && bad / Math.max(1, sum.back) >= 0.4) {
      const same = rows.filter((r) => r.groupId !== row.groupId && r.type === row.type).flatMap((r) => r.cells).reduce((n, c) => ({ sold: n.sold + c.soldLong, back: n.back + c.back }), { sold: 0, back: 0 })
      const other = percent(same.back, same.sold)
      out.push({ id: `broken:${row.groupId}`, kind: 'BROKEN', title: 'It comes back broken', name: row.name, colour: row.colour, image: row.photo, productId: row.cells[0].productId, productIds: row.cells.map((c) => c.productId), size: null, groupId: row.groupId, bars: [{ label: 'This product', percent: percent(sum.back, sum.sold) ?? 0 }, ...(other === null ? [] : [{ label: row.type ? 'Same kind' : 'Others', percent: other }])], words: `${bad} of ${sum.back} came back broken or not good enough.`, weight: bad })
    }
  }
  for (const [, hits] of sizes) {
    const [first] = hits
    const way = first.cell.backWhy!
    const mine = hits.reduce((n, { cell }) => ({ sold: n.sold + cell.soldLong, back: n.back + cell.back }), { sold: 0, back: 0 })
    const rest = hits.flatMap(({ row, cell }) => row.cells.filter((c) => c.productId !== cell.productId)).reduce((n, c) => ({ sold: n.sold + c.soldLong, back: n.back + c.back }), { sold: 0, back: 0 })
    const said = hits.reduce((n, { cell }) => n + (whyOf.get(cell.productId)?.get(way) ?? 0), 0)
    const other = percent(rest.back, rest.sold)
    out.push({
      id: `size:${first.cell.productId}`, kind: 'SIZE', title: `Size ${first.cell.size} runs ${way}`, name: first.row.name, colour: hits.map((h) => h.row.colour).filter(Boolean).join(' and ') || null, image: first.row.photo, productId: first.cell.productId, productIds: hits.map((h) => h.cell.productId), size: first.cell.size, groupId: first.row.groupId,
      bars: [{ label: `Size ${first.cell.size}`, percent: percent(mine.back, mine.sold) ?? 0 }, ...(other === null ? [] : [{ label: 'Other sizes', percent: other }])],
      words: `${said} of ${mine.back} buyers say “too ${way}”.${hits.length > 1 ? ` In ${hits.length} colours, so look at the size table.` : ''}${mine.sold < 20 ? ` Only ${mine.sold} sold: look again in a month.` : ''}`, weight: mine.back,
    })
  }
  return out.sort((a, b) => b.weight - a.weight || a.id.localeCompare(b.id)).slice(0, 8).map(({ weight: _weight, ...f }) => f)
}

interface Scope { all?: boolean; types?: string[]; lineIds?: string[]; productIds?: string[] }
async function buttonsFor(findings: ReturnType<typeof findingsOf>, products: ReadonlyMap<string, ProductInfo>): Promise<WhyView['findings']> {
  if (!findings.length) return []
  const ids = [...new Set(findings.flatMap((f) => f.productIds))]
  const [rule, lots, rules, suppliers] = await Promise.all([
    prisma.messageRule.findFirst({ where: { kind: 'SIZE_CHECK' }, select: { isOn: true, scope: true } }), prisma.lot.findMany({ where: { productId: { in: ids } }, orderBy: { receivedAt: 'desc' }, select: { productId: true } }),
    prisma.replenishmentRule.findMany({ where: { productId: { in: ids }, preferredSupplierId: { not: null } }, select: { productId: true, preferredSupplierId: true } }), prisma.supplierProduct.findMany({ where: { productId: { in: ids } }, select: { productId: true, supplierId: true } }),
  ])
  const scope = (rule?.scope ?? {}) as Scope
  const asked = (id: string) => !!rule?.isOn && (scope.all || scope.productIds?.includes(id) || scope.lineIds?.includes(products.get(id)?.parentId ?? '') || scope.types?.includes(products.get(id)?.type ?? ''))
  return findings.map((f) => {
    if (f.kind === 'SIZE') return { ...f, buttons: [{ id: 'size_table' as const, label: 'Fix size table', about: f.productId }, { id: 'ask_first' as const, label: 'Ask before we ship', about: f.productIds.join(','), ...(f.productIds.every(asked) ? { held: 'Messages asks these buyers already.' } : {}) }] }
    const supplier = rules.find((r) => f.productIds.includes(r.productId))?.preferredSupplierId ?? suppliers.find((s) => s.productId && f.productIds.includes(s.productId))?.supplierId ?? null
    return { ...f, buttons: [{ id: 'delivery' as const, label: 'Check delivery', about: f.productId, ...(lots.some((l) => f.productIds.includes(l.productId)) ? {} : { held: 'No delivery with a lot number is noted for it.' }) }, { id: 'supplier' as const, label: 'Write to supplier', ...(supplier ? { about: supplier } : { held: 'No supplier is noted for it.' }) }] }
  })
}

/** Size tables a person changed: 90 days before, and since then. */
async function helpedBy(now: Date, timeZone: string, rows: readonly SizeRow[], products: ReadonlyMap<string, ProductInfo>, ctx: Reading): Promise<WhyView['helped']> {
  const tables = await prisma.bodySizeTable.findMany({ where: { level: { in: ['PRODUCT', 'LINE'] }, updatedAt: { gte: new Date(now.getTime() - 180 * DAY) } }, orderBy: { updatedAt: 'desc' }, take: 5, select: { id: true, level: true, targetId: true, updatedAt: true } })
  if (!tables.length) return []
  const today = dayOf(now, timeZone)
  const first = tables.reduce((m, t) => (t.updatedAt < m ? t.updatedAt : m), now)
  const range = rangeOfDays(addDays(dayOf(first, timeZone), -90), today, timeZone)
  const [lines, items] = await Promise.all([
    readSales(range, ctx), prisma.returnItem.findMany({ where: { productId: { not: null }, return: { status: { not: 'REJECTED' }, OR: [{ requestedAt: { gte: range.from } }, { requestedAt: null, createdAt: { gte: range.from } }] } }, select: { productId: true, quantity: true, return: { select: { requestedAt: true, createdAt: true } } } }),
  ])
  return tables.flatMap((t): WhyView['helped'] => {
    const ids = new Set([...products.values()].filter((p) => (t.level === 'PRODUCT' ? p.id === t.targetId : p.parentId === t.targetId || p.id === t.targetId)).map((p) => p.id))
    const row = rows.find((r) => r.cells.some((c) => ids.has(c.productId)))
    if (!row) return []
    const day = dayOf(t.updatedAt, timeZone)
    const share = (from: string, to: string) => {
      const sold = lines.filter((l: SaleLine) => l.productId && ids.has(l.productId) && l.day >= from && l.day < to).reduce((n, l) => n + l.pieces, 0)
      const back = items.filter((i) => ids.has(i.productId!) && (() => { const at = dayOf(i.return.requestedAt ?? i.return.createdAt, timeZone); return at >= from && at < to })()).reduce((n, i) => n + i.quantity, 0)
      return sold >= 8 ? percent(back, sold) : null
    }
    // Returns come some weeks after the sale: before 30 days a better number says nothing.
    const early = now.getTime() - t.updatedAt.getTime() < 30 * DAY
    return [{ id: t.id, words: 'New size table', name: row.name, image: row.photo, at: t.updatedAt.toISOString(), before: share(addDays(day, -90), day), after: early ? null : share(day, addDays(today, 1)) }]
  })
}

async function buyersOf(desks: readonly Desk[], perEuro: (currency: string, day: string) => number | null, timeZone: string): Promise<WhyView['buyers']> {
  const own = new Map<string, Desk[]>()
  for (const d of desks) { const id = d.ret.order?.customerId; if (id && ['EBAY', 'SHOPIFY'].includes(d.row.channel)) own.set(id, [...(own.get(id) ?? []), d]) }
  const often = [...own].filter(([, list]) => list.length >= OFTEN).sort((a, b) => b[1].length - a[1].length).slice(0, MANY_BUYERS)
  if (!often.length) return []
  const orders = await prisma.order.findMany({ where: { customerId: { in: often.map(([id]) => id) }, deletedAt: null, replacesReturnId: null, status: { not: 'CANCELLED' } }, select: { customerId: true, totalPrice: true, currencyCode: true, purchaseDate: true, createdAt: true } })
  return often.map(([id, list]) => {
    const all = orders.filter((o) => o.customerId === id)
    const eur = all.reduce((n, o) => { const rate = perEuro(o.currencyCode ?? 'EUR', dayOf(o.purchaseDate ?? o.createdAt, timeZone)); return n + (rate ? Math.round((Number(o.totalPrice) * 100) / rate) : 0) }, 0)
    const why = new Map<ReasonId, number>()
    for (const d of list) why.set(d.reason, (why.get(d.reason) ?? 0) + 1)
    const top = listOf(why)[0]
    return { id, name: list[0].row.buyer ?? 'Not known', channel: list[0].row.channel, back: list.length, of: Math.max(all.length, list.length), boughtEur: eur, words: `${top.pieces} of ${list.length}: ${REASONS[top.id].toLowerCase()}` }
  })
}

const MIX = { MONEY: 'Money back', CREDIT: 'Store credit', SWAP: 'Another size', NOTHING: 'No money' } as const
function mixOf(desks: readonly Desk[]): WhyView['mix'] {
  const count = { MONEY: 0, CREDIT: 0, SWAP: 0, NOTHING: 0 }
  for (const { facts, ret } of desks) {
    const kind = ret.refunds.find((r) => r.channelStatus === 'POSTED')?.kind
    if (facts.money === 'swapped' || kind === 'EXCHANGE') count.SWAP++
    else if (facts.money === 'paid') count[kind === 'STORE_CREDIT' ? 'CREDIT' : 'MONEY']++
    else if (facts.closed) count.NOTHING++
  }
  return (Object.keys(MIX) as Array<keyof typeof MIX>).flatMap((id) => (count[id] ? [{ id, name: MIX[id], returns: count[id] }] : []))
}
function daysToMoney(desks: readonly Desk[]): number | null {
  const days = desks.flatMap(({ facts, row }) => (row.ships === 'US' && facts.refund?.paidAt ? [Math.max(0, (facts.refund.paidAt.getTime() - new Date(row.askedAt).getTime()) / DAY)] : [])).sort((a, b) => a - b)
  return days.length < 3 ? null : Math.round(days[Math.floor(days.length / 2)] * 10) / 10
}

type Query = Record<string, unknown>
const text = (v: unknown) => (typeof v === 'string' ? v.trim() : '')

/** GET /api/returns/desk/why?days=90&channel=EBAY&type=… */
export async function whyView(viewer: Viewer, q: Query, now = new Date()): Promise<WhyView> {
  const days = PERIODS.includes(Number(q.days)) ? Number(q.days) : 90
  const [channel, type] = [text(q.channel).toUpperCase() || null, text(q.type) || null]
  const context = await deskContext(now)
  const { ctx } = context
  const { timeZone } = ctx.place
  const from = rangeOfDays(addDays(dayOf(now, timeZone), 1 - days), dayOf(now, timeZone), timeZone).from
  const where: Prisma.ReturnWhereInput = { status: { not: 'REJECTED' }, OR: [{ requestedAt: { gte: from } }, { requestedAt: null, createdAt: { gte: from } }], ...(channel ? { channel } : {}) }
  const [map, read] = await Promise.all([readSizeMap({ ctx, filter: { channels: channel ? [channel] : [], markets: [] }, now, backDays: days }), readDesk(where, { context, take: READ_MAX })])
  const types = [...new Set(map.rows.flatMap((r) => r.type ?? []))].sort()
  const rows = type ? map.rows.filter((r) => r.type === type) : map.rows
  const wanted = new Set(rows.flatMap((r) => r.cells.map((c) => c.productId)))
  const desks = type ? read.desks.filter((d) => d.row.pieces.some((p) => p.productId && wanted.has(p.productId))) : read.desks

  const whyOf = new Map<string, Why>()
  const all: Why = new Map()
  for (const d of desks) for (const p of d.row.pieces) if (p.productId && wanted.has(p.productId)) { add(whyOf, p.productId, d.reason, p.quantity); all.set(d.reason, (all.get(d.reason) ?? 0) + p.quantity) }
  const sum = rows.flatMap((r) => r.cells).reduce((n, c) => ({ sold: n.sold + c.soldLong, back: n.back + c.back }), { sold: 0, back: 0 })

  // The map: products with three pieces or more back. One or two are chance.
  const shown = rows.filter((r) => r.cells.reduce((n, c) => n + c.back, 0) >= 3)
  const scales = scalesOf(shown).map((scale) => ({ sizes: scale.sizes, rows: scale.groupIds.map((groupId) => { const row = shown.find((r) => r.groupId === groupId)!; return { groupId, name: row.name, colour: row.colour, image: row.photo, cells: scale.sizes.map((size) => { const c = row.cells.find((x) => x.size?.toLowerCase() === size.toLowerCase()); return c ? cellOf(c, whyOf.get(c.productId)) : null }) } }) }))
  const inScales = new Set(scales.flatMap((s) => s.rows.map((r) => r.groupId)))
  // A product without sizes stands alone under "One size".
  const single = shown.filter((r) => !inScales.has(r.groupId))
  if (single.length) scales.push({ sizes: ['One size'], rows: single.map((row) => { const c = row.cells[0]; return { groupId: row.groupId, name: row.name, colour: row.colour, image: row.photo, cells: [cellOf(c, whyOf.get(c.productId))] } }) })

  const costs = viewer.seesMoney ? await returnCosts(desks, context) : null
  const known = costs ? desks.flatMap((d) => { const c = costs.get(d.row.id); return c && c.total !== null ? [{ d, c }] : [] }) : []
  const group = (key: (d: Desk) => string | null) => { const out = new Map<string, typeof known>(); for (const k of known) { const id = key(k.d); if (id) out.set(id, [...(out.get(id) ?? []), k]) } return out }
  const mean = (list: typeof known, part: 'there' | 'back' | 'fees' | 'lost' | 'total') => Math.round(list.reduce((n, k) => n + (k.c[part] ?? 0), 0) / Math.max(1, list.length))
  const costEur = known.reduce((n, k) => n + k.c.total!, 0)
  const countryCosts = group((d) => d.row.country)
  const countries = new Map<string, number>()
  for (const d of desks) if (d.row.country) countries.set(d.row.country, (countries.get(d.row.country) ?? 0) + 1)
  const people = viewer.can('customers.view')

  const [findings, helped, buyers, tabs] = await Promise.all([buttonsFor(findingsOf(rows, whyOf, map.products), map.products), helpedBy(now, timeZone, rows, map.products, ctx), people ? buyersOf(desks, ctx.perEuro, timeZone) : Promise.resolve([] as WhyView['buyers']), returnTabs(now)])
  return {
    readAt: now.toISOString(), days, channel, type,
    totals: { back: sum.back, sold: sum.sold, percent: percent(sum.back, sum.sold), ...(costs ? { costEur: known.length ? costEur : null, eachEur: known.length ? Math.round(costEur / known.length) : null, costKnown: known.length, costNotKnown: desks.length - known.length } : {}) },
    findings, scales, hidden: rows.filter((r) => { const back = r.cells.reduce((n, c) => n + c.back, 0); return back > 0 && back < 3 }).length,
    reasons: REASON_IDS.flatMap((id) => { const pieces = all.get(id) ?? 0; return pieces ? [{ id, label: REASONS[id], pieces, percent: whole(pieces, [...all.values()].reduce((a, b) => a + b, 0)) }] : [] }).sort((a, b) => b.pieces - a.pieces),
    ...(costs ? { costs: [...group((d) => d.row.channel)].map(([id, list]) => ({ id, name: id === 'MANUAL' ? 'Swap parcels' : channelLabel(id), returns: list.length, there: mean(list, 'there'), back: mean(list, 'back'), fees: list.some((k) => k.c.fees !== null) ? mean(list, 'fees') : null, feesNotKnown: list.filter((k) => k.c.fees === null).length, lost: mean(list, 'lost'), each: mean(list, 'total') })).sort((a, b) => b.each - a.each) } : {}),
    countries: [...countries].map(([id, returns]) => ({ id, name: countryName(id), returns, ...(costs ? { eachEur: countryCosts.get(id)?.length ? mean(countryCosts.get(id)!, 'total') : null } : {}) })).sort((a, b) => b.returns - a.returns || a.name.localeCompare(b.name)),
    buyers: buyers.map(({ boughtEur, ...b }) => ({ ...b, ...(viewer.seesMoney ? { boughtEur } : {}) })), buyersHeld: people ? null : 'You need the right: see customers.', helped, mix: mixOf(desks), daysToMoney: daysToMoney(desks), types, tabs,
  }
}

/** The size map as a file: one line for each size. */
export async function exportWhy(viewer: Viewer, q: Query, now = new Date()): Promise<{ body: string; filename: string }> {
  const view = await whyView(viewer, q, now)
  const rows = view.scales.flatMap((s) => s.rows.flatMap((r) => r.cells.flatMap((c) => (c ? [[r.name, r.colour ?? '', c.size ?? '', c.sold, c.back, c.percent ?? '', c.why.map((w) => `${REASONS[w.id]} ${w.pieces}`).join(', ')]] : []))))
  return { body: csvDocument(['Product', 'Colour', 'Size', 'Sold', 'Sent back', 'Percent', 'Why'], rows), filename: `why-returns-${view.days}-days-${now.toISOString().slice(0, 10)}.csv` }
}
