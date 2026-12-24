/**
 * Buying — change an order the supplier does not have yet: its head, its lines, its supplier; and make one of several.
 *
 *   editHead        warehouse, date, note, address, language, mail address, payment; the supplier too
 *   editLines       all lines at once (the pages save the whole table)
 *   changeSupplier  the new supplier's price, currency, numbers and names. (The old price with a new name stood there before.)
 *   mergeOrders     several drafts of one supplier become one; the others are cancelled with its number
 *
 * An order that was approved but never left (no address, mail switched off) can still be changed: it is a draft again then,
 * and needs its yes again. A copied link of it stops: it would show numbers nobody approved.
 * Every write is a compare-and-set on `version`: what somebody else changed meanwhile is never written over.
 */
import { Prisma } from '@prisma/client'
import prisma from '../../db.js'
import { publishInboundEvent } from '../inbound-events.service.js'
import { publishPoEvent } from '../po-events.service.js'
import { draftLineCosts } from '../supply/draft-line-costs.service.js'
import { retireExpectedShipments } from '../supply/inbound-shipment.service.js'
import { PO_SECRET_OMIT } from '../supply/po-secrets.js'
import { BuyingError } from './buying-error.js'
import { noteForSupplier } from './order-words.js'
import { fillLines, makeOrder, announceOrder, totalOf, type MakeOrderLine } from './make-order.js'

type Tx = Prisma.TransactionClient
const EDITABLE = ['DRAFT', 'REVIEW', 'APPROVED'] as const
const VIEW = { supplier: true, warehouse: true, items: { orderBy: [{ lineOrder: 'asc' }, { id: 'asc' }] } } satisfies Prisma.PurchaseOrderInclude

const mismatch = (current: unknown) => new BuyingError('VERSION', 'Version mismatch — PO was changed by someone else', 409, { current })
const LANGUAGES = new Set(['en', 'it', 'zh'])
export const languageIn = (value: unknown): string | null => {
  if (value === null || value === '') return null
  if (typeof value !== 'string' || !LANGUAGES.has(value)) throw new BuyingError('LANGUAGE', 'The language is English, Italian or Chinese.', 400)
  return value
}
const MAIL = /^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/
export const mailIn = (value: unknown): string | null => {
  const text = typeof value === 'string' ? value.trim() : ''
  if (!text) return null
  if (text.length > 254 || !MAIL.test(text)) throw new BuyingError('MAIL_ADDRESS', 'This is not an e-mail address. Write it like name@company.com.', 400)
  return text
}
export const dayIn = (value: unknown, what = 'date'): Date | null => {
  if (value === null || value === '') return null
  const date = new Date(String(value))
  if (Number.isNaN(date.getTime())) throw new BuyingError('DATE', `The ${what} is not a day. Write it like 2027-02-14.`, 400)
  return date
}

/** Locks the order and checks that it may still be changed. */
async function claim(tx: Tx, id: string, version: number | undefined) {
  await tx.$queryRaw`SELECT id FROM "PurchaseOrder" WHERE id = ${id} FOR UPDATE`
  const po = await tx.purchaseOrder.findUnique({ where: { id }, select: { id: true, poNumber: true, status: true, version: true, supplierId: true, currencyCode: true, deletedAt: true } })
  if (!po) throw new BuyingError('NOT_FOUND', 'PO not found', 404)
  if (po.deletedAt) throw new BuyingError('IN_BIN', `${po.poNumber} is in the bin. Restore it first.`)
  if (!(EDITABLE as readonly string[]).includes(po.status)) throw new BuyingError('SENT', `PO is ${po.status}; the supplier has it: change it with "Save and tell the supplier"`)
  if (version !== undefined && po.version !== version) throw mismatch({ id: po.id, version: po.version, status: po.status })
  return po
}
/** An approved order that is changed is a draft again: its yes was for other numbers. */
const backToDraft = (status: string): Prisma.PurchaseOrderUncheckedUpdateInput => (status === 'APPROVED'
  ? { status: 'DRAFT', reviewedAt: null, reviewedByUserId: null, approvedAt: null, approvedByUserId: null, supplierAckToken: null, supplierAckExpiresAt: null } : {})

export interface HeadInput {
  version?: number
  supplierId?: string | null
  warehouseId?: string | null
  expectedDeliveryDate?: string | null
  notes?: string | null
  shipToAddress?: Record<string, unknown> | null
  language?: string | null
  emailTo?: string | null
  paymentTerms?: string | null
}

/** What the supplier reads changes the yes; where the mail goes does not. */
export async function editHead(id: string, input: HeadInput) {
  const done = await prisma.$transaction(async (tx) => {
    const po = await claim(tx, id, input.version)
    if (input.supplierId !== undefined && input.supplierId !== po.supplierId) await reprice(tx, po, input.supplierId)
    const has = (key: keyof HeadInput) => input[key] !== undefined
    const seen = has('warehouseId') || has('expectedDeliveryDate') || has('notes') || has('shipToAddress') || has('paymentTerms') || (has('supplierId') && input.supplierId !== po.supplierId)
    await tx.purchaseOrder.update({
      where: { id },
      data: {
        version: { increment: 1 }, ...(seen ? backToDraft(po.status) : {}),
        ...(has('warehouseId') ? { warehouseId: input.warehouseId || null } : {}),
        ...(has('expectedDeliveryDate') ? { expectedDeliveryDate: dayIn(input.expectedDeliveryDate) } : {}),
        ...(has('notes') ? { notes: input.notes } : {}),
        ...(has('language') ? { language: languageIn(input.language) } : {}),
        ...(has('emailTo') ? { emailTo: mailIn(input.emailTo) } : {}),
        ...(has('paymentTerms') ? { paymentTerms: input.paymentTerms?.trim() || null } : {}),
        ...(has('shipToAddress') ? { shipToAddress: input.shipToAddress && typeof input.shipToAddress === 'object' ? (input.shipToAddress as Prisma.InputJsonValue) : Prisma.JsonNull } : {}),
      } as Prisma.PurchaseOrderUncheckedUpdateInput,
    })
    return tx.purchaseOrder.findUniqueOrThrow({ where: { id }, include: VIEW, omit: PO_SECRET_OMIT })
  })
  publishPoEvent({ type: 'po.updated', poId: id, reason: 'header', ts: Date.now() })
  return done
}

/** "Their reference": the number the supplier gave the order. Ours to note at any time; the order itself does not change. */
export async function setTheirNumber(id: string, value: unknown): Promise<{ theirNumber: string | null }> {
  const theirNumber = typeof value === 'string' && value.trim() ? value.trim().slice(0, 120) : null
  const done = await prisma.purchaseOrder.updateMany({ where: { id, deletedAt: null }, data: { supplierReference: theirNumber } })
  if (!done.count) throw new BuyingError('NOT_FOUND', 'This order is not there any more.', 404)
  publishPoEvent({ type: 'po.updated', poId: id, reason: 'their-number', ts: Date.now() })
  return { theirNumber }
}

type LineInput = { sku: string; productId?: string | null; supplierSku?: string | null; quantityOrdered: number; /** Left out (a person who may not see costs): the price stays. */ unitCostCents?: number | null; note?: string | null; lineOrder?: number; factoryName?: string | null; factorySize?: string | null; factorySpec?: string | null }
type Naming = { factoryName: string | null; factorySize: string | null; factorySpec: string | null }
/**
 * The factory's names of each sent line: a field the line sends wins (null clears it), else what the stored line of that SKU
 * had. Two lines with one SKU keep theirs in turn. A new SKU starts empty.
 */
export function keepFactoryNaming(sent: ReadonlyArray<{ sku: string } & { [K in keyof Naming]?: string | null }>, stored: ReadonlyArray<{ sku: string } & Naming>): Naming[] {
  const unused = [...stored]
  return sent.map((line) => {
    const at = unused.findIndex((s) => s.sku === line.sku)
    const match = at >= 0 ? unused.splice(at, 1)[0] : null
    const pick = (field: keyof Naming) => (line[field] !== undefined ? line[field] ?? null : match?.[field] ?? null)
    return { factoryName: pick('factoryName'), factorySize: pick('factorySize'), factorySpec: pick('factorySpec') }
  })
}

/**
 * Whole pieces, and a price for each line. A price that was not sent is not 0: people without the cost right get the lines
 * without it, and send them back that way. Then the line keeps its price; a new line gets the supplier's.
 */
export async function withCosts<T extends { sku: string; productId?: string | null; quantityOrdered: number; unitCostCents?: number | null }>(
  tx: Tx, po: { supplierId: string | null; currencyCode: string }, lines: readonly T[], stored: ReadonlyArray<{ sku: string; unitCostCents: number }>,
): Promise<Array<Omit<T, 'unitCostCents'> & { quantityOrdered: number; unitCostCents: number }>> {
  const old = new Map(stored.map((s) => [s.sku, s.unitCostCents]))
  const open = lines.filter((l) => l.unitCostCents == null && !old.has(l.sku) && l.productId)
  const costs = open.length ? await draftLineCosts(po.supplierId, open.map((l) => l.productId!), { currencyCode: po.currencyCode, db: tx }) : null
  return lines.map((l) => ({
    ...l, quantityOrdered: Math.max(0, Math.round(Number(l.quantityOrdered) || 0)),
    unitCostCents: l.unitCostCents != null ? Math.max(0, Math.round(Number(l.unitCostCents) || 0)) : old.get(l.sku) ?? (l.productId ? costs?.costOf(l.productId) : 0) ?? 0,
  }))
}

export async function editLines(id: string, input: { version: number; items: LineInput[] }) {
  if (!input.items.length) throw new BuyingError('NO_LINES', 'items[] required (cannot empty a PO)', 400)
  const done = await prisma.$transaction(async (tx) => {
    const po = await claim(tx, id, input.version)
    const stored = await tx.purchaseOrderItem.findMany({ where: { purchaseOrderId: id }, orderBy: [{ lineOrder: 'asc' }, { id: 'asc' }], select: { sku: true, unitCostCents: true, factoryName: true, factorySize: true, factorySpec: true } })
    const items = await withCosts(tx, po, input.items, stored)
    const naming = keepFactoryNaming(items, stored)
    await tx.purchaseOrderItem.deleteMany({ where: { purchaseOrderId: id } })
    await tx.purchaseOrderItem.createMany({
      data: items.map((it, i) => ({
        purchaseOrderId: id, productId: it.productId ?? null, sku: it.sku, supplierSku: it.supplierSku ?? null, quantityOrdered: it.quantityOrdered,
        unitCostCents: it.unitCostCents, note: it.note ?? null, lineOrder: it.lineOrder ?? i, ...naming[i],
      })),
    })
    await tx.purchaseOrder.update({ where: { id }, data: { totalCents: totalOf(items), version: { increment: 1 }, ...backToDraft(po.status) } })
    return tx.purchaseOrder.findUniqueOrThrow({ where: { id }, include: VIEW, omit: PO_SECRET_OMIT })
  })
  publishPoEvent({ type: 'po.updated', poId: id, reason: 'lines', ts: Date.now() })
  return done
}

/** The lines at the new supplier's prices. A price nobody knows is 0 ("not known"): the old supplier's price is not theirs. */
async function reprice(tx: Tx, po: { id: string; currencyCode: string }, supplierId: string | null) {
  const supplier = supplierId ? await tx.supplier.findUnique({ where: { id: supplierId }, select: { id: true, name: true, isActive: true, defaultCurrency: true } }) : null
  if (supplierId && !supplier) throw new BuyingError('SUPPLIER_NOT_FOUND', 'Target supplier not found', 404)
  if (supplier && !supplier.isActive) throw new BuyingError('SUPPLIER_OFF', `${supplier.name} is switched off. Switch it on first.`)
  const items = await tx.purchaseOrderItem.findMany({ where: { purchaseOrderId: po.id }, orderBy: [{ lineOrder: 'asc' }, { id: 'asc' }] })
  const currency = supplier ? (supplier.defaultCurrency ?? 'EUR').toUpperCase() : po.currencyCode
  const lines: MakeOrderLine[] = items.map((i) => ({ productId: i.productId, sku: i.sku, quantity: Math.max(1, i.quantityOrdered), note: i.note }))
  const { rows } = await fillLines(tx, supplierId, currency, lines)
  let totalCents = 0
  for (const [i, item] of items.entries()) {
    // No price from the new supplier: the old one stays only in the same currency, as a first guess a person sees.
    const unitCostCents = supplier ? rows[i].unitCostCents || (currency === po.currencyCode ? item.unitCostCents : 0) : item.unitCostCents
    totalCents += unitCostCents * item.quantityOrdered
    await tx.purchaseOrderItem.update({
      where: { id: item.id },
      data: { unitCostCents, supplierSku: rows[i].supplierSku, factoryName: rows[i].factoryName, factorySize: rows[i].factorySize, factorySpec: rows[i].factorySpec },
    })
  }
  await tx.purchaseOrder.update({
    where: { id: po.id },
    data: { supplierId, currencyCode: currency, totalCents, emailTo: null, language: null, paymentTerms: null, supplierAckToken: null, supplierAckExpiresAt: null },
  })
}

export async function changeSupplier(id: string, supplierId: string | null): Promise<{ poId: string; poNumber: string; changed: boolean }> {
  const done = await prisma.$transaction(async (tx) => {
    const po = await claim(tx, id, undefined)
    if (po.supplierId === supplierId) return { poId: po.id, poNumber: po.poNumber, changed: false }
    await reprice(tx, po, supplierId)
    await tx.purchaseOrder.update({ where: { id }, data: { version: { increment: 1 }, ...backToDraft(po.status) } })
    return { poId: po.id, poNumber: po.poNumber, changed: true }
  })
  if (done.changed) publishPoEvent({ type: 'po.updated', poId: id, reason: 'supplier-reassigned', ts: Date.now() })
  return done
}

/** One order of several drafts. An order that was sent, changed or merged at the same moment stops the whole merge. */
export async function mergeOrders(input: { ids: string[]; notes?: string | null; expectedDeliveryDate?: string | null; actor: string | null; createKey?: string | null }) {
  const ids = [...new Set(input.ids)].sort()
  if (ids.length < 2) throw new BuyingError('MERGE_TWO', 'merge requires ≥2 ids', 400)
  const done = await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "PurchaseOrder" WHERE id = ANY(${ids}) ORDER BY id FOR UPDATE`
    const pos = await tx.purchaseOrder.findMany({ where: { id: { in: ids }, deletedAt: null }, include: { items: { orderBy: [{ lineOrder: 'asc' }, { id: 'asc' }] } } })
    if (pos.length !== ids.length) throw new BuyingError('NOT_FOUND', 'Some PO ids were not found', 404, { missing: ids.filter((x) => !pos.some((p) => p.id === x)) })
    if (input.createKey) {
      const same = await tx.purchaseOrder.findFirst({ where: { createKey: input.createKey }, select: { id: true, poNumber: true, totalCents: true, items: { select: { id: true } } } })
      if (same) return { order: same, pos: [], retired: [] as string[], made: false }
    }
    const sent = pos.filter((p) => p.status !== 'DRAFT')
    if (sent.length) throw new BuyingError('MERGE_DRAFTS', `Bulk merge requires every PO to be DRAFT; ${sent.length} are not (${sent.map((p) => p.poNumber).join(', ')})`)
    const only = <T>(values: T[], refuse: (found: T[]) => BuyingError): T => {
      const found = [...new Set(values)]
      if (found.length > 1) throw refuse(found)
      return found[0]
    }
    const supplierId = only(pos.map((p) => p.supplierId), (supplierIds) => new BuyingError('MERGE_SUPPLIER', 'All POs must share the same (non-null) supplier to merge', 409, { supplierIds }))
    if (!supplierId) throw new BuyingError('MERGE_SUPPLIER', 'All POs must share the same (non-null) supplier to merge', 409, { supplierIds: [null] })
    const currencyCode = only(pos.map((p) => p.currencyCode), (currencies) => new BuyingError('MERGE_CURRENCY', `All POs must share the same currency. Found: ${currencies.join(', ')}`, 409, { currencies }))
    const warehouseId = only(pos.map((p) => p.warehouseId), (warehouseIds) => new BuyingError('MERGE_WAREHOUSE', 'All POs must ship to the same warehouse', 409, { warehouseIds }))

    // One line per product: the pieces added, the price in the middle, the first words that are not empty.
    const lines = new Map<string, MakeOrderLine & { sku: string; cents: number }>()
    for (const item of pos.flatMap((p) => p.items)) {
      const key = `${item.productId ?? ''}|${item.sku}`
      const own = lines.get(key)
      if (!own) { lines.set(key, { productId: item.productId, sku: item.sku, supplierSku: item.supplierSku, quantity: item.quantityOrdered, cents: item.unitCostCents * item.quantityOrdered, note: item.note, factoryName: item.factoryName, factorySize: item.factorySize, factorySpec: item.factorySpec }); continue }
      own.quantity += item.quantityOrdered
      own.cents += item.unitCostCents * item.quantityOrdered
      for (const field of ['note', 'supplierSku', 'factoryName', 'factorySize', 'factorySpec'] as const) own[field] ||= item[field]
    }
    const days = pos.flatMap((p) => (p.expectedDeliveryDate ? [p.expectedDeliveryDate.getTime()] : []))
    const { order } = await makeOrder({
      source: 'MERGE', supplierId, currencyCode, warehouseId: warehouseId ?? undefined, createdBy: input.actor, createKey: input.createKey,
      expectedDeliveryDate: input.expectedDeliveryDate ? dayIn(input.expectedDeliveryDate) : days.length ? new Date(Math.min(...days)) : undefined,
      notes: input.notes?.trim() || [...new Set(pos.flatMap((p) => { const note = noteForSupplier(p.notes); return note ? [note] : [] }))].join('\n') || null,
      remark: `Merged from ${pos.map((p) => p.poNumber).join(', ')}`,
      lines: [...lines.values()].filter((l) => l.quantity > 0).map(({ cents, ...l }) => ({ ...l, unitCostCents: Math.round(cents / l.quantity) })),
    }, tx)
    await tx.purchaseOrder.updateMany({ where: { id: { in: ids } }, data: { status: 'CANCELLED', cancelledAt: new Date(), cancelledReason: `Merged into ${order.poNumber}`, version: { increment: 1 } } })
    // The suggestions that made the old drafts point at the order that holds their pieces now.
    await tx.replenishmentRecommendation.updateMany({ where: { resultingPoId: { in: ids } }, data: { resultingPoId: order.id } })
    const retired: string[] = []
    for (const id of ids) retired.push(...await retireExpectedShipments(tx, id, { bin: false }))
    return { order, pos, retired, made: true }
  }, { maxWait: 10_000, timeout: 30_000 })
  if (done.made) announceOrder(done.order)
  for (const p of done.pos) publishPoEvent({ type: 'po.transitioned', poId: p.id, poNumber: p.poNumber, fromStatus: 'DRAFT', toStatus: 'CANCELLED', ts: Date.now() })
  for (const shipmentId of done.retired) publishInboundEvent({ type: 'inbound.cancelled', shipmentId, ts: Date.now() })
  return { ok: true as const, newPoId: done.order.id, newPoNumber: done.order.poNumber, mergedFromCount: ids.length, mergedLines: done.order.items.length, totalCents: done.order.totalCents }
}
