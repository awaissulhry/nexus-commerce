/**
 * Buying — the suppliers: the list (All suppliers) and one supplier's products and costs. READ ONLY, but saveSupplierCosts.
 *
 *   on time   share of the finished orders that came by their day; "not known" under 3 finished orders
 *   late by   days late on average over the finished orders (0 = never late); "not known" under 3
 *   spend     what was ordered in 12 months, each currency apart, and in euro when a rate is stored
 *   state     active · new (nothing finished yet) · paused (switched off)
 */
import type { Prisma } from '@prisma/client'
import prisma from '../../db.js'
import { ORDERED_POS } from '../supply/supplier-scorecard.js'
import { sanitizeSupplierProductInput, unwirePrimarySupplier, wirePrimarySupplier } from '../supply/supplier.service.js'
import { BuyingError } from './buying-error.js'
import { daysNeeded } from './make-order.js'
import { earningsOf } from './one-sale.js'
import { familyRows } from './order-lines.js'
import { allOrders, inEuro, ratesFor } from './order-list.js'
import { countryWords } from './order-place.js'
import { daysBetween } from './order-state.js'
import { LANGUAGE_NAMES, languageOf } from './order-words.js'

const YEAR = 365 * 86_400_000
/** Under so many finished orders a percentage says nothing. */
export const ENOUGH_ORDERS = 3
type Entry = Awaited<ReturnType<typeof allOrders>>[number]
type Rates = ReadonlyMap<string, number | null>

function money(entries: readonly Entry[], rates: Rates) {
  const by = new Map<string, number>()
  for (const e of entries) by.set(e.po.currencyCode, (by.get(e.po.currencyCode) ?? 0) + e.po.totalCents)
  const byCurrency = [...by].map(([currency, cents]) => ({ currency, cents, euroCents: inEuro(cents, currency, rates) })).sort((a, b) => b.cents - a.cents)
  return { byCurrency, euroCents: byCurrency.some((c) => c.euroCents == null) ? null : byCurrency.reduce((n, c) => n + c.euroCents!, 0) }
}
/** Pure. From the day that was promised to the day it came. */
export function punctual(orders: ReadonlyArray<{ due: Date | null; came: Date | null }>) {
  const days = orders.flatMap((o) => (o.due && o.came ? [daysBetween(o.due, o.came)] : []))
  const enough = days.length >= ENOUGH_ORDERS
  return { finished: days.length, onTimePercent: enough ? Math.round((days.filter((d) => d <= 0).length / days.length) * 100) : null, lateByDays: enough ? Math.round(days.reduce((n, d) => n + Math.max(0, d), 0) / days.length) : null }
}

export async function listSupplierBoard(query: { q?: string; country?: string; state?: string; sort?: string }, options: { mayMoney: boolean; now?: Date }) {
  const now = options.now ?? new Date()
  const [suppliers, entries, offers, follows, recs, made, newProducts] = await Promise.all([
    prisma.supplier.findMany({ include: { contacts: { orderBy: [{ isPrimary: 'desc' }, { createdAt: 'asc' }], take: 3 } }, orderBy: { name: 'asc' } }),
    allOrders(now, { deletedAt: null, supplierId: { not: null } }),
    prisma.supplierProduct.findMany({ select: { supplierId: true, productId: true } }),
    prisma.supplierFollowUp.findMany({ where: { status: 'OPEN' }, orderBy: { dueDate: 'asc' }, select: { id: true, supplierId: true, title: true, nextAction: true, dueDate: true } }),
    prisma.replenishmentRecommendation.findMany({ where: { status: 'ACTIVE', needsReorder: true, isManufactured: false, preferredSupplierId: { not: null } }, select: { preferredSupplierId: true }, distinct: ['preferredSupplierId'] }),
    prisma.workOrder.count({ where: { status: { in: ['PLANNED', 'IN_PROGRESS'] } } }),
    prisma.developmentProject.count({ where: { linkedProductId: null, status: { not: 'DROPPED' } } }),
  ])
  const rates = await ratesFor(entries.map((e) => e.po.currencyCode))
  const got = new Set<string>(ORDERED_POS.status.in)
  const rows = suppliers.map((s) => {
    const mine = entries.filter((e) => e.po.supplierId === s.id)
    const finished = mine.filter((e) => e.facts.state === 'received')
    const open = mine.filter((e) => e.facts.group === 'on-the-way' || (e.facts.group === 'with-supplier' && e.facts.state !== 'declined'))
    const follow = follows.find((f) => f.supplierId === s.id)
    return {
      id: s.id, name: s.name, countryCode: s.country, country: countryWords(s.country), currency: (s.defaultCurrency ?? 'EUR').toUpperCase(), language: languageOf(null, s),
      contact: s.contactName ?? s.contacts.find((c) => c.isPrimary)?.name ?? null, email: s.email ?? s.contacts.find((c) => c.email)?.email ?? null, days: daysNeeded(s, [{ quantity: 1 }]),
      ...punctual(finished.map((e) => ({ due: e.facts.due.date, came: e.facts.due.cameAt }))),
      spend: { ...money(mine.filter((e) => got.has(e.po.status) && e.po.createdAt.getTime() >= now.getTime() - YEAR), rates), months: 12 },
      openOrders: { count: open.length, ...money(open, rates), late: open.some((e) => e.facts.due.lateDays > 0) },
      productIds: offers.filter((o) => o.supplierId === s.id).map((o) => o.productId), minOrderCents: s.minOrderCents, followUp: follow ? { id: follow.id, words: follow.title, dueDate: follow.dueDate } : null,
      state: !s.isActive ? ('paused' as const) : finished.length ? ('active' as const) : ('new' as const), toOrder: recs.some((r) => r.preferredSupplierId === s.id),
    }
  })
  type Row = (typeof rows)[number]
  const q = query.q?.trim().toLowerCase()
  const found = rows.filter((r) => (!q || [r.name, r.contact, r.country, r.email].some((v) => v?.toLowerCase().includes(q))) && (!query.country || query.country.split(',').includes(r.countryCode ?? '')) && (!query.state || query.state.split(',').includes(r.state)))
  const spend = (r: Row) => r.spend.byCurrency.reduce((n, c) => n + (c.euroCents ?? 0), 0)
  const byName = (a: Row, b: Row) => a.name.localeCompare(b.name)
  const sorts: Record<string, (a: Row, b: Row) => number> = {
    // The order of the rows would tell who gets the most money.
    spend: options.mayMoney ? (a, b) => spend(b) - spend(a) || byName(a, b) : byName, name: byName, open: (a, b) => b.openOrders.count - a.openOrders.count || byName(a, b),
    follow: (a, b) => (a.followUp?.dueDate.getTime() ?? Infinity) - (b.followUp?.dueDate.getTime() ?? Infinity) || byName(a, b), on_time: (a, b) => (a.onTimePercent ?? 101) - (b.onTimePercent ?? 101) || byName(a, b),
  }
  found.sort(sorts[query.sort ?? ''] ?? sorts.spend)
  // Two photos stand in each row: the products of all rows in one read.
  const families = await familyRows([...new Set(found.flatMap((r) => r.productIds))])
  const nameOf = new Map(suppliers.map((s) => [s.id, s.name]))
  return {
    rows: found.map(({ productIds, ...r }) => { const own = new Set(productIds); const mine = families.filter((f) => f.sizes.some((s) => own.has(s.productId))); return { ...r, products: mine.slice(0, 2).map((f) => ({ name: f.name, colour: f.colour, photoUrl: f.photoUrl })), productCount: mine.length } }),
    total: found.length, languages: LANGUAGE_NAMES, counts: { toOrder: rows.filter((r) => r.toOrder).length, all: rows.length, made, newProducts },
    /** "Do today": what is due today or before, the oldest first. */
    doToday: follows.filter((f) => daysBetween(f.dueDate, now) >= 0).map((f) => ({ id: f.id, supplierId: f.supplierId, supplier: nameOf.get(f.supplierId) ?? '', words: f.nextAction ?? f.title, dueDate: f.dueDate, lateDays: daysBetween(f.dueDate, now) })),
    readAt: now,
  }
}

const same = <T,>(values: readonly T[]): T | null => (values.length && values.every((v) => v === values[0]) ? values[0] : null)
const mean = (values: readonly number[]): number | null => (values.length ? Math.round(values.reduce((a, b) => a + b, 0) / values.length) : null)

/** The products of one supplier, one row for each product and colour, with what one sale earns. */
export async function readSupplierProducts(supplierId: string) {
  const supplier = await prisma.supplier.findUnique({ where: { id: supplierId } })
  if (!supplier) throw new BuyingError('NOT_FOUND', 'This supplier is not there any more.', 404)
  const currency = (supplier.defaultCurrency ?? 'EUR').toUpperCase()
  const offers = await prisma.supplierProduct.findMany({ where: { supplierId } })
  const ids = offers.map((o) => o.productId)
  const [families, sales, products, past, rates] = await Promise.all([
    familyRows(ids), earningsOf(ids), prisma.product.findMany({ where: { id: { in: ids } }, select: { id: true, costPrice: true } }),
    prisma.purchaseOrderItem.findMany({ where: { productId: { in: ids }, purchaseOrder: { ...ORDERED_POS, supplierId, currencyCode: currency } }, orderBy: { purchaseOrder: { createdAt: 'desc' } }, take: 5000, select: { productId: true, unitCostCents: true, purchaseOrderId: true, purchaseOrder: { select: { createdAt: true } } } }),
    ratesFor([currency]),
  ])
  const offerOf = new Map(offers.map((o) => [o.productId, o]))
  const costOf = new Map(products.flatMap((p) => (p.costPrice == null ? [] : [[p.id, Math.round(Number(p.costPrice) * 100)] as const])))
  const rows = families.map((f) => {
    const mine = f.sizes.flatMap((s) => { const o = offerOf.get(s.productId); return o ? [o] : [] })
    const own = new Set(mine.map((o) => o.productId))
    const orders = new Map<string, { at: Date; costCents: number }>()
    for (const p of past) if (own.has(p.productId ?? '') && !orders.has(p.purchaseOrderId)) orders.set(p.purchaseOrderId, { at: p.purchaseOrder.createdAt, costCents: p.unitCostCents })
    const cost = same(mine.map((o) => o.costCents))
    const costIn = same(mine.map((o) => (o.currencyCode ?? currency).toUpperCase()))
    const real = mean(mine.flatMap((o) => (o.lastLandedCostCents ? [o.lastLandedCostCents] : []))) ?? mean(mine.flatMap((o) => { const c = costOf.get(o.productId); return c == null ? [] : [c] }))
    // Sizes with their own prices: the middle of them.
    const each = mean(mine.flatMap((o) => (o.costCents == null ? [] : [o.costCents])))
    const euro = each == null || costIn !== currency || mine.some((o) => o.costCents == null) ? null : inEuro(each, currency, rates)
    const sale = mine.map((o) => sales.get(o.productId)).find((s) => s?.priceCents != null)
    return {
      key: f.key, name: f.name, colour: f.colour, sku: f.sku, photoUrl: f.photoUrl, productIds: [...own],
      sizes: f.sizes.length > 1 ? { first: f.sizes[0].label, last: f.sizes[f.sizes.length - 1].label, count: f.sizes.length } : null,
      theirNumber: same(mine.map((o) => o.supplierSku)), costCents: cost, costPerSize: cost == null && mine.some((o) => o.costCents != null), costIn, costSince: mine.map((o) => o.updatedAt).sort((a, b) => b.getTime() - a.getTime())[0] ?? null,
      lastOrders: [...orders.values()].slice(0, 4).reverse(), realCostCents: real,
      /** What stands on top of their price today (transport, customs), in euro: a new price moves the real cost by its own step. */
      onTopCents: real != null && euro != null ? Math.max(0, real - euro) : null,
      sale: sale ? { priceCents: sale.priceCents, beforeCostCents: sale.beforeCostCents, profitCents: sale.beforeCostCents != null && real != null ? sale.beforeCostCents - real : null } : null,
      /** Each size apart: "Sizes and names" of the row. */
      each: f.sizes.flatMap((z) => { const o = offerOf.get(z.productId); return o ? [{ productId: o.productId, sku: z.sku, label: z.label, supplierSku: o.supplierSku, factoryName: o.factoryName, factorySize: o.factorySize, costCents: o.costCents, moq: o.moq, casePack: o.casePack, leadTimeDaysOverride: o.leadTimeDaysOverride, productionTimeDaysOverride: o.productionTimeDaysOverride, productionUnitsPerDayOverride: o.productionUnitsPerDayOverride, shippingTimeDaysOverride: o.shippingTimeDaysOverride, isPrimary: o.isPrimary }] : [] }),
      minimum: same(mine.map((o) => o.moq)), casePack: same(mine.map((o) => o.casePack)), days: daysNeeded(supplier, mine.map((offer) => ({ quantity: 1, offer }))), main: mine.length > 0 && mine.every((o) => o.isPrimary),
    }
  })
  return { supplier: { id: supplier.id, name: supplier.name, currency, language: languageOf(null, supplier), minOrderCents: supplier.minOrderCents, days: supplier.productionTimeDays ?? supplier.leadTimeDays, daysOnTheWay: supplier.shippingTimeDays, paymentTerms: supplier.paymentTerms, priceList: supplier.priceList }, perEuro: rates.get(currency) ?? null, rows }
}

const FIELDS = ['costCents', 'supplierSku', 'factoryName', 'factorySize', 'moq', 'casePack', 'leadTimeDaysOverride', 'productionTimeDaysOverride', 'productionUnitsPerDayOverride', 'shippingTimeDaysOverride', 'isPrimary'] as const
export type CostRow = { productIds: string[] } & Partial<Record<(typeof FIELDS)[number], string | number | boolean | null>> & {
  /** Only in an Undo: the money of the old cost (an older row can say euro at a factory that sells in dollars). */
  currencyCode?: string | null
  /** Only in an Undo of the star: who had it, and whom Replenishment ordered from, before the press. null = nobody. */
  mainBefore?: { star: string | null; orders: string | null }
}
type Tx = Prisma.TransactionClient
const mainOf = async (tx: Tx, productId: string): Promise<NonNullable<CostRow['mainBefore']>> => {
  const [star, rule] = await Promise.all([tx.supplierProduct.findFirst({ where: { productId, isPrimary: true }, select: { supplierId: true } }), tx.replenishmentRule.findFirst({ where: { productId }, select: { preferredSupplierId: true } })])
  return { star: star?.supplierId ?? null, orders: rule?.preferredSupplierId ?? null }
}
/** Gives the star and the orders back to the factory of before. False: somebody chose another one meanwhile, and that one stays. */
async function putMainBack(tx: Tx, productId: string, supplierId: string, was: NonNullable<CostRow['mainBefore']>): Promise<boolean> {
  const now = await mainOf(tx, productId)
  if ([now.star, now.orders].some((id) => id !== null && id !== supplierId)) return false
  // Only a factory that is still there, and still makes this product.
  const there = async (id: string | null) => (id && await tx.supplier.count({ where: { id } }) ? id : null)
  await tx.supplierProduct.updateMany({ where: { productId, isPrimary: true }, data: { isPrimary: false } })
  if (was.star) await tx.supplierProduct.updateMany({ where: { productId, supplierId: was.star }, data: { isPrimary: true } })
  await tx.replenishmentRule.updateMany({ where: { productId }, data: { preferredSupplierId: await there(was.orders) } })
  return true
}
const idOrNull = (v: unknown) => (typeof v === 'string' && v ? v : null)

/** "Save 1 new cost": all rows in one step. The answer holds the values from before, in the same shape: Undo sends them back. */
export async function saveSupplierCosts(supplierId: string, rows: readonly CostRow[], actor: string | null): Promise<{ ok: true; saved: number; undo: CostRow[] }> {
  if (!Array.isArray(rows) || !rows.length || rows.length > 500) throw new BuyingError('BAD_INPUT', 'Nothing was changed.', 400)
  const supplier = await prisma.supplier.findUnique({ where: { id: supplierId }, select: { defaultCurrency: true } })
  if (!supplier) throw new BuyingError('NOT_FOUND', 'This supplier is not there any more.', 404)
  const currencyCode = (supplier.defaultCurrency ?? 'EUR').toUpperCase()
  return prisma.$transaction(async (tx) => {
    const undo: CostRow[] = []
    for (const row of rows) {
      const productIds = [...new Set<string>(Array.isArray(row?.productIds) ? row.productIds : [])]
      const clean = sanitizeSupplierProductInput(Object.fromEntries(FIELDS.flatMap((k) => (row[k] === undefined ? [] : [[k, row[k]]]))))
      if ('error' in clean) throw new BuyingError('BAD_INPUT', 'One of the values is not a number. Nothing was saved.', 400, { detail: clean.error })
      // The Undo of a cost says its money too; a typed cost never does.
      const money = clean.data.costCents === undefined ? null : row.currencyCode === undefined ? { currencyCode } : { currencyCode: typeof row.currencyCode === 'string' && /^[A-Z]{3}$/.test(row.currencyCode) ? row.currencyCode : null }
      const { isPrimary, ...values } = clean.data as typeof clean.data & { isPrimary?: boolean }
      const mainBefore = isPrimary !== undefined && row.mainBefore && typeof row.mainBefore === 'object' ? { star: idOrNull(row.mainBefore.star), orders: idOrNull(row.mainBefore.orders) } : null
      const fields = Object.keys(clean.data)
      if (!productIds.length || !fields.length) throw new BuyingError('BAD_INPUT', 'Nothing was changed.', 400)
      const before = await tx.supplierProduct.findMany({ where: { supplierId, productId: { in: productIds } } })
      if (before.length !== productIds.length) throw new BuyingError('NOT_FOUND', 'A product was taken from this supplier in the meantime. Read the list again.')
      for (const o of before) {
        undo.push({
          productIds: [o.productId], ...Object.fromEntries(fields.map((k) => [k, (o as unknown as Record<string, unknown>)[k] ?? null])), ...(money ? { currencyCode: o.currencyCode } : {}),
          ...(isPrimary !== undefined ? { mainBefore: await mainOf(tx, o.productId) } : {}),
        } as CostRow)
        // A cost typed here is in the supplier's currency, also where an older row says euro.
        if (Object.keys(values).length) await tx.supplierProduct.update({ where: { id: o.id }, data: { ...values, ...money } })
        if (isPrimary === undefined) continue
        if (mainBefore && !isPrimary) { await putMainBack(tx, o.productId, supplierId, mainBefore); continue }
        await tx.supplierProduct.update({ where: { id: o.id }, data: { isPrimary } })
        if (isPrimary) await wirePrimarySupplier(tx, o.productId, supplierId)
        else await unwirePrimarySupplier(tx, o.productId, supplierId)
      }
    }
    await tx.auditLog.create({ data: { userId: actor, entityType: 'Supplier', entityId: supplierId, action: 'costs', before: undo as unknown as Prisma.InputJsonValue, after: rows as unknown as Prisma.InputJsonValue, metadata: { source: 'suppliers' } } })
    return { ok: true as const, saved: undo.length, undo }
  }, { maxWait: 10_000, timeout: 30_000 })
}

export interface PriceListNote { name: string; bytes: number; at: string; found: number; lines: number; different: number }
/** What was read from their price list last, and whether a person wants to be asked before a cost changes (yes, until they say no). */
export async function savePriceList(supplierId: string, input: { file?: Partial<PriceListNote>; askFirst?: boolean }): Promise<{ ok: true }> {
  const supplier = await prisma.supplier.findUnique({ where: { id: supplierId }, select: { priceList: true } })
  if (!supplier) throw new BuyingError('NOT_FOUND', 'This supplier is not there any more.', 404)
  const old = (supplier.priceList && typeof supplier.priceList === 'object' && !Array.isArray(supplier.priceList) ? supplier.priceList : {}) as Prisma.JsonObject
  const whole = (v: unknown) => Math.max(0, Math.floor(Number(v) || 0))
  const file = input.file && typeof input.file.name === 'string' ? { name: input.file.name.slice(0, 200), bytes: whole(input.file.bytes), at: new Date().toISOString(), found: whole(input.file.found), lines: whole(input.file.lines), different: whole(input.file.different) } : null
  await prisma.supplier.update({ where: { id: supplierId }, data: { priceList: { ...old, ...(file ? { file } : {}), ...(typeof input.askFirst === 'boolean' ? { askFirst: input.askFirst } : {}) } } })
  return { ok: true }
}
