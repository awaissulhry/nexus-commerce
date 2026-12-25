/**
 * Buying — change an order the supplier does not have yet: its head, its lines, its supplier; and make one of several.
 *
 *   editHead        warehouse, date, note, address, language, mail address, payment; the supplier too
 *   editLines       all lines at once (the pages save the whole table)
 *   changeSupplier  the new supplier's price, currency, numbers and names. (The old price with a new name stood there before.)
 *   mergeOrders     several drafts of one supplier become one; the others are cancelled with its number
 *
 * An order that was approved but never left (no address, mail switched off) can still be changed: it is a draft again then,
 * and needs its yes again. A copied link of it stops: it would show numbers nobody approved. The same for an order that waits
 * for its yes: the wish is taken back, the approver's link ends, and "Approve and send" asks them anew with the new total.
 * (Until 2026-12-25 it kept waiting: asked for 6,000, changed to 600,000, and the yes sent the 600,000.)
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
import { priceMissing } from './line-price.js'
import { assertNewDay, isOver } from './wish-day.js'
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
/** "2027-02-28" is a day, "2027-02-31" and "28/02/2027" are none. */
export const dayExists = (text: string): boolean => { const at = /^\d{4}-\d{2}-\d{2}$/.test(text) ? new Date(`${text}T00:00:00Z`) : null; return !!at && !Number.isNaN(at.getTime()) && at.toISOString().slice(0, 10) === text }
export const dayIn = (value: unknown, what = 'date'): Date | null => {
  if (value === null || value === '') return null
  // One way only: "03/04/2027" is two days, and JavaScript takes the American one without a word.
  const text = value instanceof Date ? value.toISOString() : String(value)
  const date = dayExists(text.slice(0, 10)) && (text.length === 10 || text[10] === 'T') ? new Date(text) : new Date(NaN)
  if (Number.isNaN(date.getTime())) throw new BuyingError('DATE', `The ${what} is not a day. Write it like 2027-02-14.`, 400)
  return date
}

/** Locks the order and checks that it may still be changed. */
async function claim(tx: Tx, id: string, version: number | undefined) {
  await tx.$queryRaw`SELECT id FROM "PurchaseOrder" WHERE id = ${id} FOR UPDATE`
  const po = await tx.purchaseOrder.findUnique({ where: { id }, select: { id: true, poNumber: true, status: true, version: true, supplierId: true, currencyCode: true, expectedDeliveryDate: true, deletedAt: true } })
  if (!po) throw new BuyingError('NOT_FOUND', 'PO not found', 404)
  if (po.deletedAt) throw new BuyingError('IN_BIN', `${po.poNumber} is in the bin. Restore it first.`)
  if (!(EDITABLE as readonly string[]).includes(po.status)) throw new BuyingError('SENT', `PO is ${po.status}; the supplier has it: change it with "Save and tell the supplier"`)
  if (version !== undefined && po.version !== version) throw mismatch({ id: po.id, version: po.version, status: po.status })
  return po
}
/** An order that is approved, or waits for its yes, and is changed is a draft again: the yes was asked for other numbers. */
const backToDraft = (status: string): Prisma.PurchaseOrderUncheckedUpdateInput => (status === 'APPROVED' || status === 'REVIEW'
  ? { status: 'DRAFT', reviewedAt: null, reviewedByUserId: null, approvedAt: null, approvedByUserId: null, sendWhenApproved: null, approverAckToken: null, approverAckExpiresAt: null, supplierAckToken: null, supplierAckExpiresAt: null } : {})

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
    if (has('expectedDeliveryDate')) assertNewDay(dayIn(input.expectedDeliveryDate), po.expectedDeliveryDate)
    const asks = has('warehouseId') || has('expectedDeliveryDate') || has('shipToAddress') || has('paymentTerms') || (has('supplierId') && input.supplierId !== po.supplierId)
    // The note stands behind a copied link too; an approver was asked for the goods and the money, not for a note.
    const seen = asks || (has('notes') && po.status !== 'REVIEW')
    await tx.purchaseOrder.update({
      where: { id },
      data: {
        version: { increment: 1 }, ...(seen ? backToDraft(po.status) : {}),
        ...(has('warehouseId') ? { warehouseId: input.warehouseId || null } : {}),
        ...(has('expectedDeliveryDate') ? { expectedDeliveryDate: dayIn(input.expectedDeliveryDate) } : {}),
        ...(has('notes') ? { notes: input.notes } : {}),
        ...(has('language') ? { language: languageIn(input.language) } : {}),
        // '': a person emptied the field, so no mail goes out (send-order.ts › addressOf).
        ...(has('emailTo') ? { emailTo: input.emailTo === '' ? '' : mailIn(input.emailTo) } : {}),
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

type LineInput = { sku: string; productId?: string | null; supplierSku?: string | null; quantityOrdered: number; /** Left out (a person who may not see costs): the price stays. */ unitCostCents?: number | null; /** "Free of charge"; left out: the mark stays as long as no price is typed. */ freeOfCharge?: boolean; note?: string | null; lineOrder?: number; factoryName?: string | null; factorySize?: string | null; factorySpec?: string | null }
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
 * without it, and send them back that way. Then the line keeps its price; a new line gets the supplier's. A typed price takes
 * the mark "Free of charge" away; the mark makes the price 0 on purpose.
 */
export async function withCosts<T extends { sku: string; productId?: string | null; quantityOrdered: number; unitCostCents?: number | null; freeOfCharge?: boolean | null }>(
  tx: Tx, po: { supplierId: string | null; currencyCode: string }, lines: readonly T[], stored: ReadonlyArray<{ sku: string; unitCostCents: number; freeOfCharge?: boolean }>,
): Promise<Array<Omit<T, 'unitCostCents' | 'freeOfCharge'> & { quantityOrdered: number; unitCostCents: number; freeOfCharge: boolean }>> {
  const old = new Map(stored.map((s) => [s.sku, s]))
  // A stored 0 is no price: the supplier's price of today may be known meanwhile.
  const open = lines.filter((l) => l.unitCostCents == null && !old.get(l.sku)?.unitCostCents && l.productId)
  const costs = open.length ? await draftLineCosts(po.supplierId, open.map((l) => l.productId!), { currencyCode: po.currencyCode, db: tx }) : null
  return lines.map((l) => {
    if (!Number.isInteger(Number(l.quantityOrdered ?? 0))) throw new BuyingError('LINE_QUANTITY', `${l.sku}: pieces are whole numbers.`, 400)
    const typed = l.unitCostCents == null ? null : Math.max(0, Math.round(Number(l.unitCostCents) || 0))
    const freeOfCharge = !typed && (l.freeOfCharge ?? old.get(l.sku)?.freeOfCharge ?? false)
    return {
      ...l, quantityOrdered: Math.max(0, Math.round(Number(l.quantityOrdered) || 0)), freeOfCharge,
      unitCostCents: freeOfCharge ? 0 : typed ?? (old.get(l.sku)?.unitCostCents || (l.productId ? costs?.costOf(l.productId) : 0) || 0),
    }
  })
}

export async function editLines(id: string, input: { version: number; items: LineInput[] }) {
  if (!input.items.length) throw new BuyingError('NO_LINES', 'items[] required (cannot empty a PO)', 400)
  const done = await prisma.$transaction(async (tx) => {
    const po = await claim(tx, id, input.version)
    const stored = await tx.purchaseOrderItem.findMany({ where: { purchaseOrderId: id }, orderBy: [{ lineOrder: 'asc' }, { id: 'asc' }], select: { sku: true, unitCostCents: true, freeOfCharge: true, factoryName: true, factorySize: true, factorySpec: true } })
    const items = await withCosts(tx, po, input.items, stored)
    const naming = keepFactoryNaming(items, stored)
    await tx.purchaseOrderItem.deleteMany({ where: { purchaseOrderId: id } })
    await tx.purchaseOrderItem.createMany({
      data: items.map((it, i) => ({
        purchaseOrderId: id, productId: it.productId ?? null, sku: it.sku, supplierSku: it.supplierSku ?? null, quantityOrdered: it.quantityOrdered,
        unitCostCents: it.unitCostCents, freeOfCharge: it.freeOfCharge, note: it.note ?? null, lineOrder: it.lineOrder ?? i, ...naming[i],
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
  const lines: MakeOrderLine[] = items.map((i) => ({ productId: i.productId, sku: i.sku, quantity: Math.max(1, i.quantityOrdered), note: i.note, freeOfCharge: i.freeOfCharge }))
  const { rows } = await fillLines(tx, supplierId, currency, lines)
  let totalCents = 0
  for (const [i, item] of items.entries()) {
    // No price from the new supplier: the old one stays only in the same currency, as a first guess a person sees.
    const unitCostCents = item.freeOfCharge ? 0 : supplier ? rows[i].unitCostCents || (currency === po.currencyCode ? item.unitCostCents : 0) : item.unitCostCents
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
    if (sent.length) throw new BuyingError('MERGE_DRAFTS', `Only drafts become one order. ${sent.map((p) => p.poNumber).join(', ')} ${sent.length === 1 ? 'is' : 'are'} no draft any more.`)
    const only = <T>(values: T[], refuse: (found: T[]) => BuyingError): T => {
      const found = [...new Set(values)]
      if (found.length > 1) throw refuse(found)
      return found[0]
    }
    const supplierId = only(pos.map((p) => p.supplierId), (supplierIds) => new BuyingError('MERGE_SUPPLIER', 'These drafts go to different suppliers. Only drafts of one supplier become one order.', 409, { supplierIds }))
    if (!supplierId) throw new BuyingError('MERGE_SUPPLIER', 'These drafts have no supplier yet. Pick one first.', 409, { supplierIds: [null] })
    const currencyCode = only(pos.map((p) => p.currencyCode), (currencies) => new BuyingError('MERGE_CURRENCY', `These drafts are in different currencies: ${currencies.join(', ')}. They cannot become one order.`, 409, { currencies }))
    const warehouseId = only(pos.map((p) => p.warehouseId), (warehouseIds) => new BuyingError('MERGE_WAREHOUSE', 'These drafts go to different warehouses. Make it the same in all of them first.', 409, { warehouseIds }))

    // Goods for another address never go to the warehouse by a merge (they did until 2026-12-25), nor a mail to another person.
    const same = (field: 'shipToAddress' | 'emailTo' | 'language' | 'paymentTerms', what: string) => {
      if (new Set(pos.map((p) => JSON.stringify(p[field] ?? null))).size > 1) throw new BuyingError('MERGE_HEAD', `These drafts have another ${what}. Make it the same in all of them first.`)
      return pos[0][field]
    }
    const head = { shipToAddress: same('shipToAddress', 'delivery address') as Record<string, unknown> | null, emailTo: same('emailTo', 'e-mail address') as string | null, language: same('language', 'language') as string | null, paymentTerms: same('paymentTerms', 'payment') as string | null }

    // One line per product: the pieces added, the price in the middle, the first words that are not empty. A price nobody knows
    // stays "not known": the middle of 0 and 20 is no price.
    const lines = new Map<string, MakeOrderLine & { sku: string; cents: number; open: boolean }>()
    for (const item of pos.flatMap((p) => p.items)) {
      const key = `${item.productId ?? ''}|${item.sku}`
      const own = lines.get(key)
      if (!own) { lines.set(key, { productId: item.productId, sku: item.sku, supplierSku: item.supplierSku, quantity: item.quantityOrdered, cents: item.unitCostCents * item.quantityOrdered, open: priceMissing(item), freeOfCharge: item.freeOfCharge, note: item.note, factoryName: item.factoryName, factorySize: item.factorySize, factorySpec: item.factorySpec }); continue }
      own.quantity += item.quantityOrdered
      own.cents += item.unitCostCents * item.quantityOrdered
      own.open ||= priceMissing(item)
      own.freeOfCharge &&= item.freeOfCharge
      for (const field of ['note', 'supplierSku', 'factoryName', 'factorySize', 'factorySpec'] as const) own[field] ||= item[field]
    }
    // The first day of the drafts that is still ahead. All are over: the supplier's own time counts, as for a new order.
    const days = pos.flatMap((p) => (p.expectedDeliveryDate && !isOver(p.expectedDeliveryDate) ? [p.expectedDeliveryDate.getTime()] : []))
    const { order } = await makeOrder({
      source: 'MERGE', supplierId, currencyCode, warehouseId: warehouseId ?? undefined, createdBy: input.actor, createKey: input.createKey, ...head,
      expectedDeliveryDate: input.expectedDeliveryDate ? dayIn(input.expectedDeliveryDate) : days.length ? new Date(Math.min(...days)) : undefined,
      notes: input.notes?.trim() || [...new Set(pos.flatMap((p) => { const note = noteForSupplier(p.notes); return note ? [note] : [] }))].join('\n') || null,
      remark: `Merged from ${pos.map((p) => p.poNumber).join(', ')}`,
      lines: [...lines.values()].filter((l) => l.quantity > 0).map(({ cents, open, ...l }) => ({ ...l, unitCostCents: open ? 0 : Math.round(cents / l.quantity) })),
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
