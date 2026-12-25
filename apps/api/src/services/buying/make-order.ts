/**
 * Buying — the ONE way to make a purchase order.
 *
 * Every door comes here: the Order dialog, New purchase order, Replenishment, the robots, saved lists and their clock, a
 * file, a merge, a sample and Claude. (Until 2026-12-24 ten places wrote orders, each a little different: no warehouse, no
 * date, no factory names, three shapes of number, a price in the wrong currency.) What a door leaves out is filled in here:
 *
 *   warehouse   the business's own default
 *   date        today + how long the supplier needs (making + way; the slowest line counts). `null` = "no date", on purpose
 *   currency    the supplier's
 *   price       the supplier's own price in that currency (draft-line-costs.service.ts), never the landed cost. Not known: 0, and
 *               the draft cannot leave until a person types it (line-price.ts)
 *   names       the supplier's number and the names the factory uses, from the supplier's list
 *   number      PO-YYMMDD-XXXX, one shape
 *
 * A double press makes one order: `createKey` is unique per business, and the second request with the same key gets the
 * first order back (`made: false`). Nothing here approves, sends or mails.
 */
import { Prisma } from '@prisma/client'
import prisma from '../../db.js'
import { workspaceIdForQuery } from '../../lib/workspace-context.js'
import { effectiveLeadTimeDays } from '../replenishment-math.service.js'
import { publishPoEvent } from '../po-events.service.js'
import { draftLineCosts } from '../supply/draft-line-costs.service.js'
import { BuyingError } from './buying-error.js'

export const ORDER_SOURCES = ['HAND', 'SUGGESTIONS', 'SUPPLIER', 'REPEAT', 'SCHEDULE', 'ROBOT', 'RULE', 'IMPORT', 'MERGE', 'CLAUDE', 'SAMPLE'] as const
export type OrderSource = (typeof ORDER_SOURCES)[number]
export type Db = Prisma.TransactionClient | typeof prisma

export interface MakeOrderLine {
  productId?: string | null
  /** Needed only for a line without a product. */
  sku?: string | null
  quantity: number
  /** Left out: the supplier's price. */
  unitCostCents?: number | null
  /** A person marked it "Free of charge": 0 on purpose. Never set by a robot. Without it a price of 0 is "not known" (line-price.ts). */
  freeOfCharge?: boolean | null
  supplierSku?: string | null
  note?: string | null
  factoryName?: string | null
  factorySize?: string | null
  factorySpec?: string | null
}
export interface MakeOrderInput {
  source: OrderSource
  supplierId: string | null
  lines: MakeOrderLine[]
  warehouseId?: string | null
  /** Left out: today + the supplier's time. null: no date. */
  expectedDeliveryDate?: Date | null
  currencyCode?: string | null
  /** The note the SUPPLIER reads (mail, PDF, public page). */
  notes?: string | null
  /** Why it was made, for us only: a comment on the order. A robot's reason never goes to the supplier. */
  remark?: string | null
  createdBy?: string | null
  createKey?: string | null
  shipToAddress?: Record<string, unknown> | null
  language?: string | null
  /** null: the supplier's own address. '': nobody, the person sends the link (send-order.ts, addressOf). */
  emailTo?: string | null
  paymentTerms?: string | null
  sendWhenApproved?: boolean
  poKind?: string
  developmentProjectId?: string | null
}

const ORDER_INCLUDE = { items: { orderBy: [{ lineOrder: 'asc' }, { id: 'asc' }] } } satisfies Prisma.PurchaseOrderInclude
export type MadeOrder = Prisma.PurchaseOrderGetPayload<{ include: typeof ORDER_INCLUDE }>

const DAY = 86_400_000
const MAX_LINES = 1000

export function orderNumber(now = new Date()): string {
  const day = `${String(now.getFullYear()).slice(2)}${String(now.getMonth() + 1).padStart(2, '0')}${String(now.getDate()).padStart(2, '0')}`
  return `PO-${day}-${Math.random().toString(36).slice(2, 6).toUpperCase().padEnd(4, '0')}`
}

/** One request with this key at a time, until the transaction ends. */
const lockKey = (tx: Prisma.TransactionClient, key: string) =>
  tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`make-order:${workspaceIdForQuery()}:${key}`}, 0))`

async function freeNumber(db: Db): Promise<string> {
  for (let i = 0; i < 5; i++) {
    const number = orderNumber()
    if (!(await db.purchaseOrder.findFirst({ where: { poNumber: number }, select: { id: true } }))) return number
  }
  throw new Error('No free order number was found. Try again.')
}

const day = (at: Date) => new Date(Date.UTC(at.getUTCFullYear(), at.getUTCMonth(), at.getUTCDate()))
const offerSelect = { productId: true, supplierSku: true, factoryName: true, factorySize: true, factorySpec: true, leadTimeDaysOverride: true, productionTimeDaysOverride: true, productionUnitsPerDayOverride: true, shippingTimeDaysOverride: true } as const
const supplierSelect = { id: true, name: true, isActive: true, defaultCurrency: true, leadTimeDays: true, productionTimeDays: true, productionUnitsPerDay: true, shippingTimeDays: true } as const
type Offer = Prisma.SupplierProductGetPayload<{ select: typeof offerSelect }>
type SupplierTimes = Pick<Prisma.SupplierGetPayload<{ select: typeof supplierSelect }>, 'leadTimeDays' | 'productionTimeDays' | 'productionUnitsPerDay' | 'shippingTimeDays'>

/** How many days this supplier needs for these pieces: the slowest line counts. */
export function daysNeeded(supplier: SupplierTimes, lines: ReadonlyArray<{ quantity: number; offer?: Partial<Offer> | null }>): number {
  return Math.max(0, ...lines.map(({ quantity, offer }) => effectiveLeadTimeDays({
    productionTimeDays: offer?.productionTimeDaysOverride ?? supplier.productionTimeDays,
    productionUnitsPerDay: offer?.productionUnitsPerDayOverride ?? supplier.productionUnitsPerDay,
    shippingTimeDays: offer?.shippingTimeDaysOverride ?? supplier.shippingTimeDays,
    expectedQty: quantity, legacyLeadTimeDays: offer?.leadTimeDaysOverride ?? supplier.leadTimeDays,
  }).leadTimeDays))
}

/** The lines as they stand in the database: product found, names and price filled in. */
export async function fillLines(db: Db, supplierId: string | null, currency: string | null, lines: readonly MakeOrderLine[]) {
  const skus = [...new Set(lines.filter((l) => !l.productId && l.sku?.trim()).map((l) => l.sku!.trim()))]
  const ids = [...new Set(lines.map((l) => l.productId).filter((id): id is string => !!id))]
  const products = ids.length || skus.length
    ? await db.product.findMany({ where: { OR: [{ id: { in: ids } }, { sku: { in: skus }, deletedAt: null }] }, select: { id: true, sku: true } })
    : []
  const byId = new Map(products.map((p) => [p.id, p]))
  const bySku = new Map(products.map((p) => [p.sku, p]))
  const found = lines.map((line) => (line.productId ? byId.get(line.productId) : bySku.get(line.sku?.trim() ?? '')) ?? null)
  const productIds = [...new Set(found.flatMap((p) => (p ? [p.id] : [])))]
  const costs = await draftLineCosts(supplierId, productIds, { currencyCode: currency, db })
  const offers = new Map<string, Offer>((supplierId && productIds.length
    ? await db.supplierProduct.findMany({ where: { supplierId, productId: { in: productIds } }, select: offerSelect }) : []).map((o) => [o.productId, o]))
  const rows = lines.map((line, lineOrder) => {
    const product = found[lineOrder]
    const sku = product?.sku ?? line.sku?.trim()
    if (!sku) throw new BuyingError('LINE_PRODUCT', `Line ${lineOrder + 1}: this product is not there any more. Take the line out.`)
    const quantity = Number(line.quantity)
    if (!Number.isInteger(quantity) || quantity < 1) throw new BuyingError('LINE_QUANTITY', `${sku}: type how many pieces, a whole number, 1 or more.`)
    if (line.unitCostCents != null && !(Number.isInteger(line.unitCostCents) && line.unitCostCents >= 0)) throw new BuyingError('LINE_COST', `${sku}: the cost is not an amount.`)
    const offer = product ? offers.get(product.id) : undefined
    return {
      productId: product?.id ?? null, sku, lineOrder, quantityOrdered: quantity,
      unitCostCents: line.freeOfCharge ? 0 : line.unitCostCents || (product ? costs.costOf(product.id) : 0),
      freeOfCharge: line.freeOfCharge === true,
      supplierSku: line.supplierSku ?? offer?.supplierSku ?? null,
      note: line.note ?? null,
      factoryName: line.factoryName ?? offer?.factoryName ?? null,
      factorySize: line.factorySize ?? offer?.factorySize ?? null,
      factorySpec: line.factorySpec ?? offer?.factorySpec ?? null,
    }
  })
  return { rows, currencyCode: costs.currencyCode, offers }
}
export const totalOf = (rows: ReadonlyArray<{ quantityOrdered: number; unitCostCents: number }>) => rows.reduce((sum, r) => sum + r.quantityOrdered * r.unitCostCents, 0)

async function write(tx: Prisma.TransactionClient, input: MakeOrderInput): Promise<{ order: MadeOrder; made: boolean }> {
  const createKey = input.createKey?.trim().slice(0, 200) || null
  if (createKey) {
    await lockKey(tx, createKey)
    const same = await tx.purchaseOrder.findFirst({ where: { createKey }, include: ORDER_INCLUDE })
    if (same) return { order: same, made: false }
  }
  if (!input.lines.length) throw new BuyingError('NO_LINES', 'This order has no lines yet.')
  if (input.lines.length > MAX_LINES) throw new BuyingError('TOO_MANY_LINES', `One order takes at most ${MAX_LINES} lines.`)
  const supplier = input.supplierId ? await tx.supplier.findUnique({ where: { id: input.supplierId }, select: supplierSelect }) : null
  if (input.supplierId && !supplier) throw new BuyingError('SUPPLIER_NOT_FOUND', 'This supplier is not there any more.')
  if (supplier && !supplier.isActive && input.source !== 'MERGE') throw new BuyingError('SUPPLIER_OFF', `${supplier.name} is switched off. Switch it on first.`)

  const { rows, currencyCode, offers } = await fillLines(tx, supplier?.id ?? null, input.currencyCode ?? null, input.lines)
  const warehouseId = input.warehouseId ?? (await tx.warehouse.findFirst({ where: { isDefault: true }, select: { id: true } }))?.id ?? null
  const expectedDeliveryDate = input.expectedDeliveryDate !== undefined ? input.expectedDeliveryDate
    : supplier ? new Date(day(new Date()).getTime() + daysNeeded(supplier, rows.map((r) => ({ quantity: r.quantityOrdered, offer: r.productId ? offers.get(r.productId) : null }))) * DAY) : null
  const order = await tx.purchaseOrder.create({
    data: {
      poNumber: await freeNumber(tx), supplierId: supplier?.id ?? null, warehouseId, status: 'DRAFT', expectedDeliveryDate, currencyCode,
      totalCents: totalOf(rows), notes: input.notes?.trim() || null, createdBy: input.createdBy ?? null, createKey, source: input.source,
      language: input.language ?? null, emailTo: input.emailTo?.trim() ?? null, paymentTerms: input.paymentTerms?.trim() || null,
      sendWhenApproved: input.sendWhenApproved ?? null, poKind: input.poKind ?? 'STANDARD', developmentProjectId: input.developmentProjectId ?? null,
      ...(input.shipToAddress && typeof input.shipToAddress === 'object' ? { shipToAddress: input.shipToAddress as Prisma.InputJsonValue } : {}),
      items: { create: rows },
      ...(input.remark?.trim() ? { comments: { create: [{ body: input.remark.trim(), userId: input.createdBy ?? null }] } } : {}),
    },
    include: ORDER_INCLUDE,
  })
  return { order, made: true }
}

/**
 * Makes one DRAFT order. Inside `tx` when the caller has a transaction (then the caller announces the order after its own
 * commit, with `announceOrder`); else in its own, and announced here.
 */
export async function makeOrder(input: MakeOrderInput, tx?: Prisma.TransactionClient): Promise<{ order: MadeOrder; made: boolean }> {
  if (tx) return write(tx, input)
  const done = await prisma.$transaction((own) => write(own, input), { maxWait: 10_000, timeout: 30_000 })
  if (done.made) announceOrder(done.order)
  return done
}

/** Live lists show the new order. Only after the commit: an order that was rolled back never announces itself. */
export const announceOrder = (order: { id: string; poNumber: string }) => publishPoEvent({ type: 'po.created', poId: order.id, poNumber: order.poNumber, ts: Date.now() })

const SAME_WINDOW = 10 * 60_000
const linesKey = (lines: ReadonlyArray<{ sku: string; quantityOrdered: number }>) => lines.map((l) => `${l.sku}=${l.quantityOrdered}`).sort().join('|')
/** The same supplier with the same pieces a moment ago (two windows, two people): that order, or null. */
export async function sameOrderJustMade(db: Db, supplierId: string, lines: ReadonlyArray<{ sku: string; quantityOrdered: number }>, now = new Date()): Promise<{ id: string; poNumber: string } | null> {
  const recent = await db.purchaseOrder.findMany({
    where: { supplierId, deletedAt: null, status: { not: 'CANCELLED' }, createdAt: { gte: new Date(now.getTime() - SAME_WINDOW) } },
    orderBy: { createdAt: 'desc' }, take: 20, select: { id: true, poNumber: true, items: { select: { sku: true, quantityOrdered: true } } },
  })
  const want = linesKey(lines)
  const same = recent.find((po) => linesKey(po.items) === want)
  return same ? { id: same.id, poNumber: same.poNumber } : null
}
