/**
 * Buying — what the one Order window shows before anything is made (planOrders, READ ONLY), and what its two buttons do
 * (placeOrders: "Approve and send · n" and "Draft only").
 *
 * One block for each supplier; in it one row for each product and colour with ALL its sizes, so a size nobody thought of is
 * seen. Under each size: sold, here, on the way (size-table.ts). Everything is filled in: pieces, price, warehouse, day,
 * address, language. The window can open from the suggestions, for one supplier, for drafts that exist, or for a saved list.
 */
import type { Prisma } from '@prisma/client'
import prisma from '../../db.js'
import { attachPoToRecommendation } from '../replenishment-recommendation.service.js'
import { draftLineCosts } from '../supply/draft-line-costs.service.js'
import { ORDERED_POS } from '../supply/supplier-scorecard.js'
import { readApprover, readYesRule } from './approval-limit.js'
import { BuyingError } from './buying-error.js'
import { dayIn, editHead, editLines, languageIn, mailIn } from './edit-draft.js'
import { announceOrder, daysNeeded, makeOrder, sameOrderJustMade, type OrderSource } from './make-order.js'
import { priceMissing, shownPrice, shownTotal } from './line-price.js'
import { familyRows, type FamilyRow } from './order-lines.js'
import { ratesFor } from './order-list.js'
import { countryWords } from './order-place.js'
import { languageOf } from './order-words.js'
import { addressOf, refusedResult, sendOne, SUPPLIER_MAIL_SWITCH, supplierMailOn, type SendResult } from './send-order.js'
import { sizeFacts, type SizeFacts } from './size-table.js'
import { today } from './wish-day.js'

export interface PlanInput {
  /** Products to order; with none of these four: every suggestion that waits. A list that is there and empty is refused. */
  productIds?: string[]
  supplierIds?: string[]
  orderIds?: string[]
  /** "Order again": the pieces of these orders for a NEW order, with the prices and the day of today. */
  again?: boolean
  listId?: string
  /** Pieces for some products, over what the suggestion says (the product window, "Raise PO-0139 to 22"). */
  quantities?: Record<string, number>
  /** One supplier: products to add (with 0 pieces), or lines of a file and of written words (by our SKU or their number). */
  forSupplier?: { supplierId: string; productIds?: string[]; lines?: Array<{ sku: string; quantity: number; unitCostCents?: number | null }> }
}
const SUPPLIER = {
  id: true, name: true, country: true, contactName: true, email: true, isActive: true, defaultCurrency: true, language: true, paymentTerms: true, minOrderCents: true,
  leadTimeDays: true, productionTimeDays: true, productionUnitsPerDay: true, shippingTimeDays: true,
  contacts: { where: { email: { not: null } }, orderBy: [{ isPrimary: 'desc' }, { createdAt: 'asc' }], take: 1, select: { email: true } },
} satisfies Prisma.SupplierSelect
interface Wanted { supplierId: string; quantities: Map<string, number>; costs: Map<string, number>; /** Marked "Free of charge" on the order or the list. */ free: Set<string>; suggested: Map<string, string>; order?: { id: string; number: string; version: number; status: string }; head?: { warehouseId: string | null; date: Date | null; emailTo: string | null; language: string | null; notes: string | null; paymentTerms: string | null; currency: string; shipToAddress?: unknown }; loose?: Array<{ sku: string; name: string; quantity: number; unitCostCents: number | null; freeOfCharge: boolean; noPrice: boolean }> }

/** The suggestions that wait, each with its supplier; `without`: the ones nobody can order yet. */
async function fromSuggestions(input: PlanInput): Promise<{ wanted: Wanted[]; without: string[] }> {
  const recs = await prisma.replenishmentRecommendation.findMany({
    where: { status: 'ACTIVE', needsReorder: true, isManufactured: false, product: { deletedAt: null }, ...(input.productIds?.length ? { productId: { in: input.productIds } } : {}) },
    select: { id: true, productId: true, reorderQuantity: true, preferredSupplierId: true },
  })
  // A product can hold one row for each channel: the largest need counts, never their sum.
  const need = new Map<string, (typeof recs)[number]>()
  for (const r of recs) if ((need.get(r.productId)?.reorderQuantity ?? -1) < r.reorderQuantity) need.set(r.productId, r)
  const ids = [...new Set([...need.keys(), ...(input.productIds ?? [])])]
  const [rules, stars] = await Promise.all([
    prisma.replenishmentRule.findMany({ where: { productId: { in: ids } }, select: { productId: true, preferredSupplierId: true } }),
    prisma.supplierProduct.findMany({ where: { productId: { in: ids }, isPrimary: true, supplier: { isActive: true } }, select: { productId: true, supplierId: true } }),
  ])
  const by = new Map<string, Wanted>(); const without: string[] = []
  for (const id of ids) {
    const supplierId = need.get(id)?.preferredSupplierId ?? rules.find((r) => r.productId === id)?.preferredSupplierId ?? stars.find((s) => s.productId === id)?.supplierId
    if (input.supplierIds?.length && (!supplierId || !input.supplierIds.includes(supplierId))) continue
    if (!supplierId) { without.push(id); continue }
    const block = by.get(supplierId) ?? { supplierId, quantities: new Map(), costs: new Map(), free: new Set(), suggested: new Map() }
    block.quantities.set(id, Math.max(0, need.get(id)?.reorderQuantity ?? 0))
    if (need.has(id)) block.suggested.set(id, need.get(id)!.id)
    by.set(supplierId, block)
  }
  for (const id of input.supplierIds ?? []) if (!by.has(id)) by.set(id, { supplierId: id, quantities: new Map(), costs: new Map(), free: new Set(), suggested: new Map() })
  return { wanted: [...by.values()], without }
}

/** Lines without a product of ours (a sample, a line from an old file): the size table does not show them, so they are named beside it. */
const looseOf = (items: ReadonlyArray<{ productId: string | null; sku: string; factoryName: string | null; quantityOrdered: number; unitCostCents: number; freeOfCharge: boolean }>): NonNullable<Wanted['loose']> =>
  items.filter((i) => !i.productId).map((i) => ({ sku: i.sku, name: i.factoryName ?? i.sku, quantity: i.quantityOrdered, unitCostCents: shownPrice(i), freeOfCharge: i.freeOfCharge, noPrice: priceMissing(i) }))

async function fromOrders(ids: string[], again = false): Promise<Wanted[]> {
  const orders = await prisma.purchaseOrder.findMany({ where: { id: { in: ids }, deletedAt: null }, include: { items: { orderBy: [{ lineOrder: 'asc' }, { id: 'asc' }] } } })
  return ids.flatMap((id) => {
    const po = orders.find((o) => o.id === id)
    if (!po?.supplierId) return []
    const [quantities, costs, free] = [new Map<string, number>(), new Map<string, number>(), new Set<string>()]
    // A stored 0 is "not known": then the price of today counts, or the page says "Not known". Free is free for that one order.
    for (const i of po.items) if (i.productId) { quantities.set(i.productId, (quantities.get(i.productId) ?? 0) + i.quantityOrdered); if (!again && i.freeOfCharge) free.add(i.productId); else if (!again && i.unitCostCents > 0) costs.set(i.productId, i.unitCostCents) }
    if (again) return [{ supplierId: po.supplierId, quantities, costs, free, suggested: new Map(), head: { warehouseId: po.warehouseId, date: null, emailTo: po.emailTo || null, language: po.language, notes: null, paymentTerms: po.paymentTerms, currency: po.currencyCode }, loose: looseOf(po.items) }]
    return [{ supplierId: po.supplierId, quantities, costs, free, suggested: new Map(), order: { id: po.id, number: po.poNumber, version: po.version, status: po.status }, head: { warehouseId: po.warehouseId, date: po.expectedDeliveryDate, emailTo: po.emailTo, language: po.language, notes: po.notes, paymentTerms: po.paymentTerms, currency: po.currencyCode, shipToAddress: po.shipToAddress }, loose: looseOf(po.items) }]
  })
}
async function fromList(id: string): Promise<Wanted[]> {
  const list = await prisma.poTemplate.findFirst({ where: { id, deletedAt: null }, include: { items: true } })
  if (!list?.supplierId) return []
  return [{ supplierId: list.supplierId, quantities: new Map(list.items.flatMap((i) => (i.productId ? [[i.productId, i.quantityOrdered] as const] : []))), costs: new Map(), free: new Set(list.items.flatMap((i) => (i.productId && i.freeOfCharge ? [i.productId] : []))), suggested: new Map(), head: { warehouseId: list.warehouseId, date: null, emailTo: null, language: null, notes: list.notes, paymentTerms: null, currency: list.currencyCode }, loose: looseOf(list.items.map((i) => ({ ...i, factoryName: null }))) }]
}

async function forSupplier(file: NonNullable<PlanInput['forSupplier']>): Promise<{ wanted: Wanted[]; notFound: string[] }> {
  const lines = (Array.isArray(file.lines) ? file.lines : []).slice(0, 2000).map((l) => ({ ...l, sku: String(l.sku ?? '').trim() })).filter((l) => l.sku)
  const skus = [...new Set(lines.map((l) => l.sku))]
  const [products, offers] = await Promise.all([
    prisma.product.findMany({ where: { sku: { in: skus, mode: 'insensitive' }, isParent: false, deletedAt: null }, select: { id: true, sku: true } }),
    prisma.supplierProduct.findMany({ where: { supplierId: file.supplierId, supplierSku: { in: skus, mode: 'insensitive' } }, select: { productId: true, supplierSku: true } }),
  ])
  const ours = new Map(products.map((p) => [p.sku.toLowerCase(), p.id])); const theirs = new Map(offers.map((o) => [o.supplierSku!.toLowerCase(), o.productId]))
  const [quantities, costs] = [new Map((file.productIds ?? []).map((id) => [id, 0])), new Map<string, number>()]; const notFound: string[] = []
  for (const l of lines) {
    const id = ours.get(l.sku.toLowerCase()) ?? theirs.get(l.sku.toLowerCase())
    if (!id) { notFound.push(l.sku); continue }
    quantities.set(id, (quantities.get(id) ?? 0) + Math.max(0, Math.floor(Number(l.quantity) || 0)))
    if (l.unitCostCents != null && Number.isInteger(l.unitCostCents) && l.unitCostCents > 0) costs.set(id, l.unitCostCents)
  }
  return { wanted: [{ supplierId: file.supplierId, quantities, costs, free: new Set(), suggested: new Map() }], notFound }
}

const iso = (at: Date | null) => at?.toISOString().slice(0, 10) ?? null

export async function planOrders(input: PlanInput, options: { mayApprove: boolean; now?: Date }) {
  const now = options.now ?? new Date()
  // A list that names nothing (the ticks went, the products are gone) is never "everything that waits": the window came with all of it, ready to send.
  const lists = [input.productIds, input.supplierIds, input.orderIds]
  if (!input.forSupplier?.supplierId && !input.listId && lists.some((ids) => ids !== undefined) && !lists.some((ids) => ids?.length)) throw new BuyingError('BAD_INPUT', 'Tick a product, a supplier or an order first.', 400)
  const file = input.forSupplier?.supplierId ? await forSupplier(input.forSupplier) : null
  const { wanted, without } = file ? { wanted: file.wanted, without: [] as string[] } : input.orderIds?.length ? { wanted: await fromOrders(input.orderIds, input.again === true), without: [] as string[] } : input.listId ? { wanted: await fromList(input.listId), without: [] as string[] } : await fromSuggestions(input)
  for (const [id, quantity] of Object.entries(input.quantities ?? {})) for (const w of wanted) if (w.quantities.has(id)) w.quantities.set(id, Math.max(0, Math.floor(Number(quantity) || 0)))
  const supplierIds = [...new Set(wanted.map((w) => w.supplierId))]
  const asked = [...new Set(wanted.flatMap((w) => [...w.quantities.keys()]))]
  const [suppliers, offers, warehouses, approver, rule] = await Promise.all([
    prisma.supplier.findMany({ where: { id: { in: supplierIds } }, select: SUPPLIER }),
    prisma.supplierProduct.findMany({ where: { supplierId: { in: supplierIds } }, select: { supplierId: true, productId: true, supplierSku: true, moq: true, casePack: true, leadTimeDaysOverride: true, productionTimeDaysOverride: true, productionUnitsPerDayOverride: true, shippingTimeDaysOverride: true, costCents: true, currencyCode: true } }),
    prisma.warehouse.findMany({ where: { isActive: true, sharedFromLocationId: null }, orderBy: [{ isDefault: 'desc' }, { name: 'asc' }], select: { id: true, name: true, city: true, isDefault: true } }),
    readApprover(),
    readYesRule(prisma as never),
  ])
  const rows = await familyRows(asked, { whole: true })
  const rowOf = new Map(rows.flatMap((r) => r.sizes.map((s) => [s.productId, r] as const)))
  const sizes = rows.flatMap((r) => r.sizes)
  const [facts, waiting, past] = await Promise.all([
    sizeFacts(sizes, { now }),
    prisma.purchaseOrderItem.findMany({ where: { productId: { in: sizes.map((s) => s.productId) }, quantityOrdered: { gt: 0 }, purchaseOrder: { deletedAt: null, status: { in: ['DRAFT', 'REVIEW', 'APPROVED'] }, supplierId: { in: supplierIds } } }, select: { productId: true, quantityOrdered: true, purchaseOrder: { select: { id: true, poNumber: true, supplierId: true } } } }),
    prisma.purchaseOrderItem.findMany({ where: { productId: { in: sizes.map((s) => s.productId) }, purchaseOrder: { ...ORDERED_POS, supplierId: { in: supplierIds } } }, orderBy: { purchaseOrder: { createdAt: 'desc' } }, take: 3000, select: { productId: true, unitCostCents: true, purchaseOrder: { select: { supplierId: true, currencyCode: true, createdAt: true } } } }),
  ])
  const moreRows = await familyRows([...new Set(offers.map((o) => o.productId))].filter((id) => !rowOf.has(id)).slice(0, 2000))
  const blocks = []
  for (const w of wanted) {
    const supplier = suppliers.find((s) => s.id === w.supplierId)
    if (!supplier) continue
    const mine = offers.filter((o) => o.supplierId === supplier.id)
    const offerOf = new Map(mine.map((o) => [o.productId, o]))
    const families = [...new Set([...w.quantities.keys()].flatMap((id) => (rowOf.has(id) ? [rowOf.get(id)!] : [])))]
    const all = families.flatMap((f) => f.sizes.map((s) => s.productId))
    const prices = await draftLineCosts(supplier.id, all, { currencyCode: w.head?.currency })
    const currency = prices.currencyCode
    const priceOf = (id: string): number | null => w.costs.get(id) ?? (prices.costOf(id) || null)
    const lines = families.map((f) => rowView(f, w, facts, priceOf, offerOf, past.filter((p) => p.purchaseOrder.supplierId === supplier.id && p.purchaseOrder.currencyCode === currency)))
    const others = new Map<string, { orderId: string; number: string; pieces: number }>()
    for (const l of waiting) {
      if (l.purchaseOrder.supplierId !== supplier.id || l.purchaseOrder.id === w.order?.id || !all.includes(l.productId!)) continue
      const own = others.get(l.purchaseOrder.id) ?? { orderId: l.purchaseOrder.id, number: l.purchaseOrder.poNumber, pieces: 0 }
      others.set(l.purchaseOrder.id, { ...own, pieces: own.pieces + l.quantityOrdered })
    }
    const days = daysNeeded(supplier, w.quantities.size ? [...w.quantities].map(([id, quantity]) => ({ quantity, offer: offerOf.get(id) })) : [{ quantity: 1 }])
    blocks.push({
      key: w.order?.id ?? supplier.id, order: w.order ?? null,
      supplier: { id: supplier.id, name: supplier.name, country: countryWords(supplier.country), contact: supplier.contactName, active: supplier.isActive, minOrderCents: (supplier.defaultCurrency ?? 'EUR').toUpperCase() === currency ? supplier.minOrderCents : null, days },
      currency, warehouseId: w.head?.warehouseId ?? warehouses[0]?.id ?? null, date: iso(w.head?.date ?? null) ?? (w.order ? null : iso(new Date(today(now).getTime() + days * 86_400_000))),
      /** '': a person chose "no mail" for this order; null: there is no address. */
      emailTo: w.head?.emailTo === '' ? '' : addressOf({ emailTo: w.head?.emailTo, supplier }), language: languageOf({ language: w.head?.language }, supplier), paymentTerms: w.head?.paymentTerms ?? supplier.paymentTerms, notes: w.head?.notes ?? null,
      shipToAddress: w.head?.shipToAddress ?? null,
      /** Lines without a product (a sample, a line from an old file): they go along as they are. */
      loose: w.loose ?? [],
      /** Sizes of these rows whose price stands in another currency (old-prices.ts): not taken by itself, a person says which one. */
      oldPrices: mine.filter((o) => all.includes(o.productId) && (o.costCents ?? 0) > 0 && !!o.currencyCode && o.currencyCode.toUpperCase() !== currency).length,
      rows: lines, waiting: [...others.values()], suggestions: [...w.suggested.values()],
      more: moreRows.filter((r) => r.sizes.some((s) => offerOf.has(s.productId))).map((r) => ({ key: r.key, name: r.name, colour: r.colour, productIds: r.sizes.map((s) => s.productId) })),
    })
  }
  const rates = await ratesFor(blocks.map((b) => b.currency))
  const rateDay = [...rates.keys()].some((c) => c !== 'EUR') ? await prisma.fxRate.findFirst({ where: { fromCurrency: 'EUR', toCurrency: { in: [...rates.keys()] } }, orderBy: { asOf: 'desc' }, select: { asOf: true } }) : null
  const names = without.length ? await prisma.product.findMany({ where: { id: { in: without } }, select: { id: true, name: true, sku: true } }) : []
  return {
    blocks, withoutSupplier: names, notFound: file?.notFound ?? [], warehouses, soldDays: 30,
    limit: { always: rule.always, euroCents: rule.limitCents, askedPerson: approver?.name ?? null, mayApprove: options.mayApprove },
    rates: [...rates].map(([currency, perEuro]) => ({ currency, perEuro })), ratesOf: rateDay?.asOf ?? null,
    mail: { on: await supplierMailOn(), switch: SUPPLIER_MAIL_SWITCH },
  }
}

type Past = { productId: string | null; unitCostCents: number; purchaseOrder: { createdAt: Date } }
function rowView(f: FamilyRow, w: Wanted, facts: ReadonlyMap<string, SizeFacts>, priceOf: (id: string) => number | null, offers: ReadonlyMap<string, { moq: number; casePack: number | null; supplierSku: string | null }>, past: readonly Past[]) {
  const known = f.sizes.map((s) => priceOf(s.productId)).filter((c): c is number => c != null)
  const last = past.find((p) => f.sizes.some((s) => s.productId === p.productId))
  const same = new Set(known).size === 1 ? known[0] : null
  return {
    key: f.key, familyId: f.familyId, name: f.name, colour: f.colour, sku: f.sku, photoUrl: f.photoUrl,
    /** One price for the row; null: not known, or each size has its own (`costPerSize`). */
    unitCostCents: same, costPerSize: new Set(known).size > 1, lastCostCents: last?.unitCostCents ?? null, lastCostAt: last?.purchaseOrder.createdAt ?? null,
    cells: f.sizes.map((s) => ({
      productId: s.productId, sku: s.sku, label: s.label, quantity: w.quantities.get(s.productId) ?? 0, unitCostCents: w.free.has(s.productId) ? 0 : priceOf(s.productId) ?? same,
      /** `noPrice` stays for people who may not see the price itself: the order cannot leave while it is true. */
      freeOfCharge: w.free.has(s.productId), noPrice: !w.free.has(s.productId) && (priceOf(s.productId) ?? same) == null, suggested: w.suggested.has(s.productId),
      minimum: offers.get(s.productId)?.moq ?? null, casePack: offers.get(s.productId)?.casePack ?? null, theirNumber: offers.get(s.productId)?.supplierSku ?? null, ...facts.get(s.productId)!,
    })),
  }
}

// ── the two buttons ──────────────────────────────────────────────────────────────────────────────────────────────────
export interface PlaceBlock {
  key: string
  /** A draft that exists: it is changed and sent; else a new order is made. */
  orderId?: string | null
  version?: number
  supplierId: string
  warehouseId?: string | null
  date?: string | null
  emailTo?: string | null
  language?: string | null
  notes?: string | null
  paymentTerms?: string | null
  /** Another place than the warehouse. */
  shipToAddress?: Record<string, unknown> | null
  lines: Array<{ productId?: string | null; sku?: string | null; quantity: number; unitCostCents?: number | null; freeOfCharge?: boolean; note?: string | null }>
  /** The person saw that the same order was made a moment ago, and wants it all the same. */
  again?: boolean
  /** The lines are ALL lines of the order, also those without a product of ours (the order's own window). Left out: such a line
   *  that is not named stays as it is (the Order window does not show it in its table). */
  allLines?: boolean
}
const SOURCES = new Set<OrderSource>(['HAND', 'SUGGESTIONS', 'SUPPLIER', 'REPEAT'])

export async function placeOrders(input: { action: 'send' | 'draft'; blocks: PlaceBlock[]; source?: string }, options: { actor: string | null; mayApprove: boolean; pressKey: string | null }): Promise<{ results: Array<SendResult & { key: string; version: number | null }> }> {
  if (input.action !== 'send' && input.action !== 'draft') throw new BuyingError('BAD_INPUT', 'Say whether to send or to keep a draft.', 400)
  if (!Array.isArray(input.blocks) || !input.blocks.length) throw new BuyingError('NO_LINES', 'Pick a supplier and a product first.', 400)
  if (input.blocks.length > 50) throw new BuyingError('TOO_MANY', 'At most 50 suppliers in one press.', 400)
  const source: OrderSource = SOURCES.has(input.source as OrderSource) ? (input.source as OrderSource) : 'HAND'
  const results: Array<SendResult & { key: string; version: number | null }> = []
  // One after the other. One supplier that cannot go never stops the others.
  for (const block of input.blocks) {
    let result: SendResult
    let id: string | null = block.orderId ?? null
    try {
      id = id ? await changeDraft(id, block) : await newOrder(block, source, options)
      result = input.action === 'send' ? await sendOne(id, options) : await draftResult(id)
    } catch (error) {
      result = refusedResult(error, id ? { orderId: id } : null)
    }
    const version = result.orderId ? (await prisma.purchaseOrder.findUnique({ where: { id: result.orderId }, select: { version: true } }))?.version ?? null : null
    results.push({ ...result, key: block.key, version })
  }
  return { results }
}

const wantedLines = (block: PlaceBlock) => (Array.isArray(block.lines) ? block.lines : []).filter((l) => {
  const quantity = Number(l.quantity)
  if (l.quantity != null && !Number.isInteger(quantity)) throw new BuyingError('LINE_QUANTITY', `Pieces are whole numbers: ${String(l.quantity)} is none.`, 400)
  return quantity > 0
})

/** Do these lines say what the order of the same press says? A price that was not sent says nothing. */
function sameNumbers(stored: ReadonlyArray<{ productId: string | null; sku: string; quantityOrdered: number; unitCostCents: number }>, sent: PlaceBlock['lines']): boolean {
  // By product or by SKU: a line sent with a SKU only may stand under the product it names.
  const open = new Map<string, number>()
  for (const i of stored) open.set(i.sku, (open.get(i.sku) ?? 0) + i.quantityOrdered)
  for (const l of sent) {
    const row = stored.find((i) => (l.productId ? i.productId === l.productId : i.sku === l.sku?.trim()))
    if (!row) return false
    open.set(row.sku, open.get(row.sku)! - Number(l.quantity))
  }
  if ([...open.values()].some((n) => n !== 0)) return false
  return sent.every((l) => !l.unitCostCents || stored.some((i) => (l.productId ? i.productId === l.productId : i.sku === l.sku?.trim()) && i.unitCostCents === l.unitCostCents))
}

async function newOrder(block: PlaceBlock, source: OrderSource, options: { actor: string | null; pressKey: string | null }): Promise<string> {
  const lines = wantedLines(block)
  const createKey = options.pressKey ? `${options.pressKey}:${block.key}` : null
  const ids = lines.flatMap((l) => (l.productId ? [l.productId] : []))
  const done = await prisma.$transaction(async (tx) => {
    // One supplier at a time (as the drafts of Replenishment): two people with the same list make one order, not two.
    await tx.$queryRaw`SELECT id FROM "Supplier" WHERE id = ${block.supplierId} FOR UPDATE`
    const mine = createKey ? await tx.purchaseOrder.findFirst({ where: { createKey }, select: { id: true, poNumber: true, items: { select: { productId: true, sku: true, quantityOrdered: true, unitCostCents: true } } } }) : null
    // The answer to the press before got lost, and the person typed other numbers meanwhile. Until 2026-12-25 they got the first
    // order back with its old numbers, and nobody said so.
    if (mine && !sameNumbers(mine.items, lines)) throw new BuyingError('OTHER_NUMBERS', `Your press before reached Nexus: ${mine.poNumber} has other numbers than these. Look at it first. If you press again, these numbers become a new order.`, 409, { orderId: mine.id, number: mine.poNumber })
    if (!mine && !block.again && lines.length) {
      const skus = new Map((await tx.product.findMany({ where: { id: { in: ids } }, select: { id: true, sku: true } })).map((p) => [p.id, p.sku]))
      const same = await sameOrderJustMade(tx, block.supplierId, lines.map((l) => ({ sku: (l.productId ? skus.get(l.productId) : l.sku) ?? '', quantityOrdered: Math.floor(Number(l.quantity)) })))
      if (same) throw new BuyingError('SAME_ORDER', `${same.poNumber} with the same pieces was made a moment ago. Open it, or order again on purpose.`, 409, { orderId: same.id, number: same.poNumber })
    }
    const made = await makeOrder({
      source, supplierId: block.supplierId, warehouseId: block.warehouseId || undefined, expectedDeliveryDate: block.date === undefined ? undefined : dayIn(block.date), notes: block.notes, createdBy: options.actor, createKey,
      language: languageIn(block.language ?? null), emailTo: await ownAddress(tx, block), paymentTerms: block.paymentTerms, shipToAddress: block.shipToAddress ?? undefined, lines,
    }, tx)
    if (made.made) {
      // The suggestions of these products are answered: they leave "To decide", as with every draft of Replenishment.
      const recs = await tx.replenishmentRecommendation.findMany({ where: { status: 'ACTIVE', needsReorder: true, productId: { in: ids } }, select: { id: true, productId: true, reorderQuantity: true } })
      for (const r of recs) {
        const quantity = Math.floor(Number(lines.find((l) => l.productId === r.productId)!.quantity))
        await attachPoToRecommendation({ recommendationId: r.id, poId: made.order.id, userId: options.actor, overrideQuantity: quantity === r.reorderQuantity ? null : quantity }, tx)
      }
    }
    return made
  }, { maxWait: 10_000, timeout: 30_000 })
  if (done.made) announceOrder(done.order)
  return done.order.id
}
/**
 * The address is kept on the order only when it is not the supplier's own: a new address of theirs must count later. An
 * emptied field ('') means nobody: the order is approved and a person sends the link. (Until 2026-12-25 it was the same as "not
 * given", so the mail went to the supplier although the field promised "you get a link to copy".)
 */
async function ownAddress(db: Prisma.TransactionClient | typeof prisma, block: PlaceBlock): Promise<string | null> {
  if (typeof block.emailTo === 'string' && !block.emailTo.trim()) return ''
  const typed = mailIn(block.emailTo ?? null)
  if (!typed) return null
  const supplier = await db.supplier.findUnique({ where: { id: block.supplierId }, select: { email: true, contacts: { where: { email: { not: null } }, orderBy: [{ isPrimary: 'desc' }, { createdAt: 'asc' }], take: 1, select: { email: true } } } })
  return supplier && addressOf({ supplier })?.toLowerCase() === typed.toLowerCase() ? null : typed
}

async function changeDraft(id: string, block: PlaceBlock): Promise<string> {
  const po = await prisma.purchaseOrder.findUnique({ where: { id }, include: { supplier: { select: { paymentTerms: true } }, items: { orderBy: [{ lineOrder: 'asc' }, { id: 'asc' }] } } })
  if (!po) throw new BuyingError('NOT_FOUND', 'This order is not there any more.', 404)
  if (block.version !== undefined && block.version !== po.version) throw new BuyingError('VERSION', `${po.poNumber} was changed in the meantime. Open it to see.`)
  const lines = wantedLines(block)
  let version = po.version
  // Lines without a product (a sample, a line from an old file) are not in the size table of the Order window: they stay.
  const loose = block.allLines ? [] : po.items.filter((i) => !i.productId)
  const next = lines.map((l) => {
    const old = po.items.find((i) => (l.productId ? i.productId === l.productId : i.sku === l.sku))
    const freeOfCharge = l.freeOfCharge ?? (l.unitCostCents ? false : old?.freeOfCharge ?? false)
    return { freeOfCharge, productId: l.productId ?? old?.productId ?? null, sku: old?.sku ?? l.sku ?? '', supplierSku: old?.supplierSku ?? null, note: l.note !== undefined ? l.note?.trim() || null : old?.note ?? null, quantityOrdered: Math.floor(Number(l.quantity)), unitCostCents: freeOfCharge ? 0 : l.unitCostCents ?? (old?.unitCostCents || undefined) }
  })
  const now = [...next, ...loose.filter((i) => !next.some((n) => n.sku === i.sku)).map(({ productId, sku, supplierSku, note, quantityOrdered, unitCostCents, freeOfCharge }) => ({ productId, sku, supplierSku, note, quantityOrdered, unitCostCents, freeOfCharge }))]
  if (!now.some((l) => l.quantityOrdered > 0)) throw new BuyingError('NO_LINES', `${po.poNumber} has no pieces yet.`)
  const missing = now.filter((l) => !l.sku)
  if (missing.length) { const skus = new Map((await prisma.product.findMany({ where: { id: { in: missing.flatMap((l) => (l.productId ? [l.productId] : [])) } }, select: { id: true, sku: true } })).map((p) => [p.id, p.sku])); for (const l of missing) l.sku = skus.get(l.productId ?? '') ?? '' }
  if (now.some((l) => !l.sku)) throw new BuyingError('LINE_PRODUCT', 'A product of this order is not there any more. Take the line out.')
  const shape = (rows: ReadonlyArray<{ sku: string; quantityOrdered: number; unitCostCents?: number; freeOfCharge: boolean; note: string | null }>) => JSON.stringify(rows.map((r) => [r.sku, r.quantityOrdered, r.unitCostCents ?? 0, r.freeOfCharge, r.note]).sort())
  if (shape(now) !== shape(po.items)) version = (await editLines(id, { version, items: now })).version
  const emailTo = block.emailTo === undefined ? undefined : await ownAddress(prisma, block)
  const head = {
    ...(block.warehouseId !== undefined && (block.warehouseId || null) !== po.warehouseId ? { warehouseId: block.warehouseId } : {}), ...(block.date !== undefined && iso(dayIn(block.date)) !== iso(po.expectedDeliveryDate) ? { expectedDeliveryDate: block.date } : {}),
    ...(block.notes !== undefined && (block.notes || null) !== po.notes ? { notes: block.notes || null } : {}), ...(block.language !== undefined && (block.language || null) !== po.language ? { language: block.language } : {}),
    ...(emailTo !== undefined && emailTo !== po.emailTo ? { emailTo } : {}), ...(block.shipToAddress !== undefined && JSON.stringify(block.shipToAddress ?? null) !== JSON.stringify(po.shipToAddress ?? null) ? { shipToAddress: block.shipToAddress } : {}), ...(block.paymentTerms !== undefined && (block.paymentTerms || null) !== (po.paymentTerms ?? po.supplier?.paymentTerms ?? null) ? { paymentTerms: block.paymentTerms } : {}),
  }
  if (Object.keys(head).length) await editHead(id, { version, ...head })
  return id
}

async function draftResult(id: string): Promise<SendResult> {
  const po = await prisma.purchaseOrder.findUniqueOrThrow({ where: { id }, include: { supplier: { select: { id: true, name: true } }, items: { select: { sku: true, quantityOrdered: true, unitCostCents: true, freeOfCharge: true } } } })
  return {
    orderId: po.id, number: po.poNumber, supplier: po.supplier, pieces: po.items.reduce((n, i) => n + i.quantityOrdered, 0), totalCents: shownTotal(po.totalCents, po.items), currency: po.currencyCode,
    outcome: 'DRAFT', title: 'Draft made', words: 'Nothing was sent.', code: null, limitCents: null, asked: null, mail: null,
  }
}
