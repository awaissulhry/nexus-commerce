import type { Prisma } from '@nexus/factory-db'
import { DomainError } from '@nexus/factory-domain/core/errors' // owr-s4-ov4c (A19)
import type { FreightBilled, ShipmentFreight } from '@nexus/factory-domain/invoicing/charges/charges'
import type { CreditedInvoice, CreditedLine } from '@nexus/factory-domain/invoicing/credit-note/credit-note'
import type { DepositInvoiceFacts } from '@nexus/factory-domain/invoicing/from-shipment/deductions'
import type { InvoicedQuantity, OrderLinePrice, ShippedQuantity } from '@nexus/factory-domain/invoicing/from-shipment/shipped'
import type { ShipInvoiceType } from '@nexus/factory-domain/invoicing/from-shipment/deadlines'
import { treatmentOf } from '@nexus/factory-domain/invoicing/invoices'
import { invoiceTypePreset, type InvoiceTiming } from '@nexus/factory-domain/sales/terms/terms'
import { treatmentKey, type VatTreatment } from '@nexus/factory-domain/tax/vat-treatment'
import { readInvoice, readLines, type Reader } from '../store'
// B-OP-045 (order page N6, lines-derived): a shipment's orders are its lines' orders.
import { orderIdsOfShipments } from '../../shipping/shipments/orders-of'
import { PART_SOURCE } from '@nexus/factory-domain/shipping/warehouse-leg/parts'

/**
 * What invoices of shipped goods, deductions and credit notes read (B-W1-51): DDTs and the garments their shipments
 * carried (shipping's Ddt, DdtCancellation, Shipment, ShipmentLine), what invoice lines bill of them, the order's prices
 * (sales' SalesOrderLine and SalesOrderLineSize; the orders module of B-W1-25 is not built: its table is read as the
 * accepted version made it), the deposit invoices of orders with what is credited and deducted of them, and the invoice a
 * credit note credits. Every read names its columns; row-level security decides what a reader finds.
 */

const day = (value: Date): string => value.toISOString().slice(0, 10)

export interface DdtRow {
  readonly id: string
  readonly number: string
  readonly date: string
  readonly companyId: string
  readonly partyId: string
  readonly shipmentId: string
  /** The note of some pieces that left our warehouse on their own (shipping/warehouse-parts): it bills those, never the whole shipment. */
  readonly partId: string | null
  readonly shipmentNumber: string
  readonly shipmentStatus: string
  readonly salesOrderId: string
  /** B-OP-045 (order page N6): every order its shipment carries (its lines' orders), the first (salesOrderId) first. */
  readonly salesOrderIds: readonly string[]
  readonly cancelled: boolean
  /** B-W2a-54: the shipment's freight charged (B-W2a-48 Shipment.freightCharge: minor units, null = not decided) in the order's currency. */
  readonly freightCharge: number | null
  readonly orderCurrency: string
  /** B-W2b-GF2: the shipment's ship-to snapshot (its country, postal code and town tell a special fiscal territory apart). */
  readonly shipTo: unknown
}

const SHIPMENT_OF_DDT = { number: true, status: true, salesOrderId: true, freightCharge: true, shipTo: true, salesOrder: { select: { currency: true } } } as const satisfies Prisma.ShipmentSelect

type ShipmentOfDdt = Prisma.ShipmentGetPayload<{ select: typeof SHIPMENT_OF_DDT }>
interface PartOfDdt {
  readonly id: string
  readonly shipmentId: string
  readonly shipTo: unknown
  readonly shipment: ShipmentOfDdt
  readonly first: boolean
  readonly orders: readonly string[]
}
/** What a note carried: the whole of its shipment, or some of its pieces (`part`). */
interface GoodsOfDdt {
  readonly shipmentId: string
  readonly shipment: ShipmentOfDdt
  readonly part: PartOfDdt | null
}

/**
 * The pieces from our warehouse these notes carried, by the part each names as its source: where they went, the orders they are of, and
 * whether the part is the first of its shipment that stands (the shipment's freight is charged once, with that one).
 */
async function partsOfDdts(db: Reader, partIds: readonly string[]): Promise<Map<string, PartOfDdt>> {
  if (partIds.length === 0) return new Map()
  const rows = await db.shipmentWarehousePart.findMany({ where: { id: { in: [...partIds] } }, select: { id: true, shipmentId: true, shipTo: true, seq: true, shipment: { select: SHIPMENT_OF_DDT }, lines: { select: { shipmentLine: { select: { salesOrderLine: { select: { orderId: true } } } } }, orderBy: { id: 'asc' } } } })
  const first = new Map((await db.shipmentWarehousePart.groupBy({ by: ['shipmentId'], where: { shipmentId: { in: rows.map((row) => row.shipmentId) }, takenBackAt: null }, _min: { seq: true } })).map((row) => [row.shipmentId, row._min.seq]))
  return new Map(rows.map((row) => [row.id, { id: row.id, shipmentId: row.shipmentId, shipTo: row.shipTo, shipment: row.shipment, first: first.get(row.shipmentId) === row.seq, orders: [...new Set(row.lines.map((line) => line.shipmentLine.salesOrderLine.orderId))] }]))
}

export async function readDdts(db: Reader, where: Prisma.DdtWhereInput, take = 500, /* N33: a list read whole, batch by batch */ skip = 0): Promise<DdtRow[]> {
  const rows = await db.ddt.findMany({
    // Goods shipped with DDTs: a shipment's DDTs (a DDT for another reason, W2a wave 6/7, carries no sale; B-W2a-54).
    where: { AND: [where, { OR: [{ shipmentId: { not: null } }, { sourceType: PART_SOURCE }] }] },
    take,
    ...(skip > 0 ? { skip } : {}),
    orderBy: [{ documentDate: 'asc' }, { number: 'asc' }, { id: 'asc' }],
    select: {
      id: true,
      number: true,
      documentDate: true,
      companyId: true,
      partyId: true,
      shipmentId: true,
      sourceId: true,
      cancellations: { select: { id: true }, take: 1 },
      // B-W2b-GF2: the ship-to (a special fiscal territory outside the EU's VAT area makes the goods an export).
      shipment: { select: SHIPMENT_OF_DDT },
    },
  })
  const parts = await partsOfDdts(db, rows.flatMap((row) => (row.shipmentId === null && row.sourceId !== null ? [row.sourceId] : [])))
  // A note of a shipment, or of some of its pieces from our warehouse; any other note sells nothing.
  const goodsOf = (row: (typeof rows)[number]): GoodsOfDdt | null => {
    if (row.shipmentId !== null && row.shipment !== null) return { shipmentId: row.shipmentId, shipment: row.shipment, part: null }
    const part = row.sourceId === null ? undefined : parts.get(row.sourceId)
    return part ? { shipmentId: part.shipmentId, shipment: part.shipment, part } : null
  }
  const goods = rows.flatMap((row) => {
    const of = goodsOf(row)
    return of ? [{ row, of }] : []
  })
  // B-OP-045: the orders each DDT's shipment carries (one query for all; several since B-OP-047).
  const carried = await orderIdsOfShipments(db, goods.map(({ of }) => ({ id: of.shipmentId, salesOrderId: of.shipment.salesOrderId })))
  return goods.map(({ row, of }) => ({
    id: row.id,
    number: row.number,
    date: day(row.documentDate),
    companyId: row.companyId,
    partyId: row.partyId,
    shipmentId: of.shipmentId,
    partId: of.part?.id ?? null,
    shipmentNumber: of.shipment.number,
    shipmentStatus: of.shipment.status,
    salesOrderId: of.part?.orders[0] ?? of.shipment.salesOrderId,
    salesOrderIds: of.part?.orders ?? carried.get(of.shipmentId) ?? [of.shipment.salesOrderId],
    cancelled: row.cancellations.length > 0,
    // The freight of the shipment is charged once: with its own note, or with the first of its pieces that stands.
    freightCharge: of.part && !of.part.first ? null : of.shipment.freightCharge,
    orderCurrency: of.shipment.salesOrder.currency,
    shipTo: of.part ? of.part.shipTo : of.shipment.shipTo,
  }))
}

/** A DDT's shipment freight as the charge rules read it (B-W2a-54). */
export const freightOf = (ddt: DdtRow): ShipmentFreight => ({ ddtId: ddt.id, ddtNumber: ddt.number, ddtDate: ddt.date, shipmentNumber: ddt.shipmentNumber, amount: ddt.freightCharge, currency: ddt.orderCurrency })

/** The FREIGHT lines of TD01/TD24 invoices on these DDTs (drafts too, marked), but invoice `except` (B-W2a-54). */
export async function freightBilledOf(db: Reader, ddtIds: readonly string[], except: string | null = null): Promise<(FreightBilled & { readonly invoiceId: string; readonly draft: boolean })[]> {
  if (ddtIds.length === 0) return []
  const rows = await db.invoiceLine.findMany({
    where: { ddtId: { in: [...ddtIds] }, kind: 'CHARGE', chargeKind: 'FREIGHT', invoice: { docType: { in: ['TD01', 'TD24'] }, ...(except ? { id: { not: except } } : {}) } },
    select: { invoiceId: true, ddtId: true, invoice: { select: { number: true, status: true } } },
  })
  return rows.map((row) => ({ invoiceId: row.invoiceId, ddtId: row.ddtId!, invoiceNumber: row.invoice.number, draft: row.invoice.status === 'DRAFT' }))
}

/** How each of these customers is invoiced (B-W2a-19 Party.invoiceTiming): the type its shipped goods get by default. */
export async function presetsOf(db: Reader, partyIds: readonly string[]): Promise<Map<string, { readonly timing: InvoiceTiming; readonly preset: ShipInvoiceType }>> {
  if (partyIds.length === 0) return new Map()
  const rows = await db.party.findMany({ where: { id: { in: [...new Set(partyIds)] } }, select: { id: true, invoiceTiming: true } })
  return new Map(rows.map((row) => [row.id, { timing: row.invoiceTiming, preset: invoiceTypePreset(row.invoiceTiming) }]))
}

/**
 * The garments each DDT's shipment carried, per order line and size. B-OP-045 (N6): only the lines of `orderIds` when given (a
 * shared shipment's DDT carries several orders' goods; an invoice bills only its chosen orders' lines).
 */
export async function shippedOf(db: Reader, ddts: readonly Pick<DdtRow, 'id' | 'shipmentId' | 'partId'>[], /* B-OP-045 */ orderIds?: readonly string[]): Promise<ShippedQuantity[]> {
  if (ddts.length === 0) return []
  const lines = await db.shipmentLine.findMany({ where: { shipmentId: { in: [...new Set(ddts.map((ddt) => ddt.shipmentId))] }, ...(orderIds ? { salesOrderLine: { orderId: { in: [...orderIds] } } } : {}) }, select: { shipmentId: true, salesOrderLineId: true, size: true, quantity: true } })
  const whole = ddts.filter((ddt) => ddt.partId === null).flatMap((ddt) => lines.filter((line) => line.shipmentId === ddt.shipmentId).map((line) => ({ ddtId: ddt.id, salesOrderLineId: line.salesOrderLineId, size: line.size, quantity: line.quantity })))
  // Pieces from our warehouse: only what went with that note.
  const noteOf = new Map(ddts.flatMap((ddt) => (ddt.partId === null ? [] : [[ddt.partId, ddt.id] as const])))
  if (noteOf.size === 0) return whole
  const pieces = await db.shipmentWarehousePartLine.findMany({ where: { partId: { in: [...noteOf.keys()] }, ...(orderIds ? { shipmentLine: { salesOrderLine: { orderId: { in: [...orderIds] } } } } : {}) }, select: { partId: true, quantity: true, shipmentLine: { select: { salesOrderLineId: true, size: true } } } })
  return [...whole, ...pieces.map((line) => ({ ddtId: noteOf.get(line.partId)!, salesOrderLineId: line.shipmentLine.salesOrderLineId, size: line.shipmentLine.size, quantity: line.quantity }))]
}

/** What TD01/TD24 lines bill of these DDTs (drafts too, marked), but invoice `except`. */
export async function invoicedOf(db: Reader, ddtIds: readonly string[], except: string | null = null): Promise<InvoicedQuantity[]> {
  if (ddtIds.length === 0) return []
  const rows = await db.invoiceLine.findMany({
    where: { ddtId: { in: [...ddtIds] }, kind: 'GOODS', salesOrderLineId: { not: null }, size: { not: null }, invoice: { docType: { in: ['TD01', 'TD24'] }, ...(except ? { id: { not: except } } : {}) } },
    select: { invoiceId: true, ddtId: true, salesOrderLineId: true, size: true, quantity: true, invoice: { select: { number: true, status: true } } },
  })
  return rows.map((row) => ({ invoiceId: row.invoiceId, number: row.invoice.number, draft: row.invoice.status === 'DRAFT', ddtId: row.ddtId!, salesOrderLineId: row.salesOrderLineId!, size: row.size!, quantity: row.quantity.toFixed(4) }))
}

/** The order lines' prices, codes and VAT rate, as the order holds them. */
export async function orderPrices(db: Reader, lineIds: readonly string[]): Promise<Map<string, OrderLinePrice & { readonly customerRef: string | null; readonly currency: string; readonly priceToFollow: boolean }>> {
  if (lineIds.length === 0) return new Map()
  const rows = await db.salesOrderLine.findMany({
    where: { id: { in: [...new Set(lineIds)] } },
    select: {
      id: true,
      orderId: true,
      description: true,
      unitPrice: true,
      priceToFollow: true, // owr-s4-ov4c (A19)
      vatRatePct: true,
      order: { select: { number: true, customerRef: true, currency: true } },
      style: { select: { code: true, name: true } },
      colourway: { select: { code: true, name: true } },
      sizes: { select: { size: true, unitPrice: true } },
    },
  })
  return new Map(
    rows.map((row) => [
      row.id,
      {
        salesOrderLineId: row.id,
        orderId: row.orderId,
        orderNumber: row.order.number,
        customerRef: row.order.customerRef,
        currency: row.order.currency,
        description: row.description?.trim() || `${row.style.name} ${row.colourway.name}`,
        itemCode: `${row.style.code}-${row.colourway.code}`,
        unitPrice: row.unitPrice.toFixed(6),
        sizePrices: Object.fromEntries(row.sizes.map((size) => [size.size, size.unitPrice === null ? null : size.unitPrice.toFixed(6)])),
        vatRatePct: row.vatRatePct === null || row.vatRatePct.isZero() ? null : row.vatRatePct.toFixed(2),
        priceToFollow: row.priceToFollow, // owr-s4-ov4c (A19)
      },
    ]),
  )
}

/**
 * owr-s4-ov4c (BLOCKS A19 "Price to follow"; money integrity — a hard stop, never overridden): an order line saved with its price to
 * follow is not invoiced until a price holder sets its price (the database's factory_invoice_line_guard holds the same rule). Refused
 * in words, one line each (issue `check/PRICE_TO_FOLLOW`).
 */
export function refusePriceToFollow(prices: ReadonlyMap<string, { readonly priceToFollow: boolean; readonly orderNumber: string; readonly itemCode: string | null; readonly description: string }>): void {
  const waiting = [...prices.values()].filter((price) => price.priceToFollow)
  if (waiting.length === 0) return
  const nameOf = (price: { readonly orderNumber: string; readonly itemCode: string | null; readonly description: string }) => `${price.itemCode ?? price.description} of order ${price.orderNumber}`
  const message = `The price of ${waiting.map(nameOf).join(', ')} is still to follow: a price holder sets it first (Prices, or an amendment of the order), then it is invoiced.`
  throw new DomainError('conflict', message, waiting.map((price) => ({ path: 'check/PRICE_TO_FOLLOW', message: `The price of ${nameOf(price)} is still to follow.` })))
}

/** The treatments of a stored VAT summary (Invoice.vatSummary). */
export function summaryEntries(value: unknown): { treatment: VatTreatment; taxable: number; vat: number }[] {
  if (!Array.isArray(value)) return []
  return value.flatMap((raw) => {
    const entry = raw as { rate?: string | null; nature?: string | null; legalRef?: string | null; taxable?: number; vat?: number }
    const treatment = treatmentOf({ vatRatePct: entry.rate ?? '0', vatNature: entry.nature ?? null, vatLegalRef: entry.legalRef ?? null })
    return treatment && typeof entry.taxable === 'number' && typeof entry.vat === 'number' ? [{ treatment, taxable: entry.taxable, vat: entry.vat }] : []
  })
}

/**
 * Deposit invoices (TD02, not drafts) with what is credited (issued TD04s) and deducted of them: by the orders they
 * belong to (`orderIds`: their request's order or the invoice's), or by id. `deductions`: 'issued' counts what issued
 * invoices deduct (the issue's check), 'all' drafts too (planning a new draft); invoice `except` is never counted.
 */
export async function depositInvoicesOf(db: Reader, which: { readonly orderIds?: readonly string[]; readonly ids?: readonly string[] }, options: { readonly deductions: 'issued' | 'all'; readonly except: string | null }): Promise<DepositInvoiceFacts[]> {
  const or: Prisma.InvoiceWhereInput[] = []
  if (which.orderIds && which.orderIds.length > 0) or.push({ salesOrderId: { in: [...which.orderIds] } }, { depositRequest: { orderId: { in: [...which.orderIds] } } })
  if (which.ids && which.ids.length > 0) or.push({ id: { in: [...which.ids] } })
  if (or.length === 0) return []
  const rows = await db.invoice.findMany({
    where: { OR: or, ...(which.ids && which.ids.length > 0 ? {} : { docType: 'TD02', status: { not: 'DRAFT' } }) },
    select: { id: true, companyId: true, docType: true, status: true, number: true, issueDate: true, netTotal: true, grossTotal: true, vatSummary: true },
  })
  if (rows.length === 0) return []
  const ids = rows.map((row) => row.id)
  // B-W2b-GB02 (G149): + the credit notes' VAT summary and the deduction lines' VAT: what is used per treatment.
  const credits = await db.invoice.findMany({ where: { creditOfId: { in: ids }, docType: 'TD04', status: { not: 'DRAFT' }, ...(options.except ? { id: { not: options.except } } : {}) }, select: { creditOfId: true, netTotal: true, grossTotal: true, vatSummary: true } })
  const deductions = await db.invoiceLine.findMany({
    where: { depositInvoiceId: { in: ids }, invoice: { ...(options.deductions === 'issued' ? { status: { not: 'DRAFT' } } : {}), ...(options.except ? { id: { not: options.except } } : {}) } },
    select: { depositInvoiceId: true, netAmount: true, vatRatePct: true, vatNature: true, vatLegalRef: true, invoice: { select: { number: true } } },
  })
  const add = (map: Map<string, number>, key: string, amount: number) => map.set(key, (map.get(key) ?? 0) + amount)
  return rows.map((row) => {
    const mine = deductions.filter((line) => line.depositInvoiceId === row.id)
    const credited = credits.filter((credit) => credit.creditOfId === row.id)
    return {
      id: row.id,
      companyId: row.companyId,
      docType: row.docType,
      status: row.status,
      number: row.number,
      issueDate: row.issueDate ? day(row.issueDate) : null,
      netTotal: row.netTotal,
      grossTotal: row.grossTotal,
      entries: summaryEntries(row.vatSummary),
      creditedNet: credited.reduce((sum, credit) => sum + credit.netTotal, 0),
      creditedGross: credited.reduce((sum, credit) => sum + credit.grossTotal, 0),
      deductedNet: mine.reduce((sum, line) => sum - line.netAmount, 0),
      deductedBy: [...new Set(mine.map((line) => line.invoice.number ?? 'a draft'))],
      // ---- B-W2b-GB02 (G149): per VAT treatment.
      creditedByTreatment: credited.reduce((map, credit) => {
        for (const entry of summaryEntries(credit.vatSummary)) add(map, treatmentKey(entry.treatment), entry.taxable)
        return map
      }, new Map<string, number>()),
      deductedByTreatment: mine.reduce((map, line) => {
        const vat = treatmentOf({ vatRatePct: line.vatRatePct.toFixed(2), vatNature: line.vatNature, vatLegalRef: line.vatLegalRef })
        if (vat) add(map, treatmentKey(vat), -line.netAmount)
        return map
      }, new Map<string, number>()),
      // ---- end B-W2b-GB02
    }
  })
}

/** The invoice a credit note credits, with what is credited (issued TD04s but `exceptCredit`), deducted and paid. */
export async function creditedInvoiceOf(db: Reader, invoiceId: string, exceptCredit: string | null): Promise<(CreditedInvoice & { readonly companyId: string; readonly buyerPartyId: string; readonly salesOrderId: string | null }) | null> {
  const invoice = await readInvoice(db, invoiceId)
  if (!invoice) return null
  const lines = await readLines(db, invoice.id)
  const credits = await db.invoice.findMany({ where: { creditOfId: invoice.id, docType: 'TD04', status: { not: 'DRAFT' }, ...(exceptCredit ? { id: { not: exceptCredit } } : {}) }, select: { netTotal: true, grossTotal: true } })
  const deducted = invoice.docType === 'TD02' ? await db.invoiceLine.aggregate({ where: { depositInvoiceId: invoice.id, invoice: { status: { not: 'DRAFT' } } }, _sum: { netAmount: true } }) : null
  // B-W2a-61: what PAID refunds of its credit notes gave back is no longer paid on it.
  const refunded = (await db.refund.aggregate({ where: { status: 'PAID', creditNote: { creditOfId: invoice.id } }, _sum: { amount: true } }))._sum.amount ?? 0
  const paid = (invoice.docType === 'TD02' ? invoice.grossTotal : ((await db.paymentAllocation.aggregate({ where: { invoiceId: invoice.id }, _sum: { amount: true } }))._sum.amount ?? 0)) - refunded
  const creditedLines: CreditedLine[] = lines.flatMap((line) => {
    const vat = treatmentOf({ vatRatePct: line.vatRatePct.toFixed(2), vatNature: line.vatNature, vatLegalRef: line.vatLegalRef })
    return vat ? [{ id: line.id, seq: line.seq, kind: line.kind, description: line.description, itemCode: line.itemCode, quantity: line.quantity.toFixed(4), uom: line.uom, unitPrice: line.unitPrice.toFixed(6), discountPct: line.discountPct === null ? null : line.discountPct.toFixed(4), vat, salesOrderLineId: line.salesOrderLineId, size: line.size }] : []
  })
  return {
    id: invoice.id,
    companyId: invoice.companyId,
    buyerPartyId: invoice.buyerPartyId,
    salesOrderId: invoice.salesOrderId,
    docType: invoice.docType,
    status: invoice.status,
    number: invoice.number,
    issueDate: invoice.issueDate ? day(invoice.issueDate) : null,
    currency: invoice.currency,
    priceBasis: invoice.priceBasis,
    netTotal: invoice.netTotal,
    grossTotal: invoice.grossTotal,
    summary: summaryEntries(invoice.vatSummary),
    lines: creditedLines,
    creditedNet: credits.reduce((sum, credit) => sum + credit.netTotal, 0),
    creditedGross: credits.reduce((sum, credit) => sum + credit.grossTotal, 0),
    deductedNet: deducted ? -(deducted._sum.netAmount ?? 0) : 0,
    paid,
  }
}
