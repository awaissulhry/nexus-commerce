import type { Prisma } from '@nexus/factory-db'
import { inWords, ConflictError, NotFoundError, ValidationError } from '@nexus/factory-domain/core/errors'
import { isUuid, newId } from '@nexus/factory-domain/core/ids'
import { fromMinorUnits, toMinorUnits } from '@nexus/factory-domain/core/money'
import { businessDate, type BusinessDate } from '@nexus/factory-domain/core/time'
import { chargeVat } from '@nexus/factory-domain/invoicing/charges/charges'
import { withoutDdtDeadline } from '@nexus/factory-domain/invoicing/from-shipment/deadlines'
import { planDeductions, type DeductionPlan } from '@nexus/factory-domain/invoicing/from-shipment/deductions'
import { draftGoodsLines, notInvoiced, placeWithoutDdt, type NotInvoicedRow, type ShipmentWithoutDdt } from '@nexus/factory-domain/invoicing/from-shipment/shipped'
import { invoiceCurrencyOf } from '@nexus/factory-domain/invoicing/language-currency/language-currency'
import { computeInvoiceTotals, MAX_CAUSALE, MAX_INVOICE_LINES } from '@nexus/factory-domain/invoicing/invoices'
import { INVOICES_MANAGE, INVOICES_VIEW } from '@nexus/factory-domain/invoicing/permissions'
import { asMoney } from '@nexus/factory-domain/money/marked'
import { Dec } from '@nexus/factory-domain/tax/decimal'
import { lineAmount } from '@nexus/factory-domain/tax/vat-summary'
import { treatmentKey } from '@nexus/factory-domain/tax/vat-treatment'
import { command, type CommandCaller, type CommandTools } from '../../../core/command'
import { decidedVat, insertDraft, type PaymentInput, type PreparedLine } from '../drafts'
import { assertMay, invoiceDetail, officeContextOf, readInvoice, type InvoiceDetail, type Reader } from '../store'
import { orderTermsSource } from '../terms'
import { companiesAbroad, refusedFor, refuseOtherStart } from '../abroad'
import { draftPlanOf, goingTo, vatFor } from './draft'
import { changeFeeLinesFor } from './fees'
import { lockInvoicing } from './locks'
import { depositInvoicesFirst } from '../../payments/deposit-invoice'
import { depositInvoicesOf, orderPrices, /* B-OP-033 */ presetsOf } from './store'
// B-W2b-330 (SAL-181): the orders' fees, invoiced once.
import { priceHoldsInvoice, refusePriceHolds } from '../../sales/order-price/may-invoice'
import { feeLinesFor } from '../../sales/price-waterfall/fee-invoicing'
// B-OP-045 (order page N6, lines-derived): the orders a shipment carries.
import { orderIdsOfShipments, ordersOfShipment } from '../../shipping/shipments/orders-of'
// B-OP-033 (order page N5): a shipment made elsewhere, invoiced citing its paper DDT.
import { chooseAbroad, chooseInvoiceType, presetDeadline, type ShipInvoiceType } from '@nexus/factory-domain/invoicing/from-shipment/deadlines'
import { PAPER_DDT_REF } from '@nexus/factory-domain/invoicing/fatturapa/build'
import { formatDateIt } from '@nexus/factory-domain/invoicing/fatturapa/format'
import { citableOnInvoice } from '@nexus/factory-domain/shipping/elsewhere'
import { shipToAddress } from '@nexus/factory-domain/tax/special-territories'
import { companyDay, companyZones } from '../../../core/zones'
import { type GroupToday } from '../../../core/today'

/**
 * Goods shipped WITHOUT a DDT (B-W2b-GB02, G148; B-W1-51's gap "a shipment shipped without a DDT is not in the list"):
 * a shipment whose `ddtRequired` is false leaves with its immediate invoice instead of a DDT (DPR 633/1972 art. 21 c.4).
 * Its invoice lines name the order line and size and no DDT (an invoice line names no shipment), so what is invoiced of
 * such shipments is placed on them in the order they left (factory-domain from-shipment/shipped `placeWithoutDdt`): the
 * issued invoices first, then the drafts.
 *
 *   the list        shippedNotInvoiced's `shipments` (queue.ts): every SHIPPED or DELIVERED shipment without a DDT with
 *                   goods no issued invoice bills, its lines as the DDTs' are, its value at the order's prices (price
 *                   grain) and the deadline of its immediate invoice (12 days after it left; deadlines withoutDdtDeadline).
 *                   Home's "Invoices to issue" counts it too (insights/sources/invoicing.ts).
 *   the draft       POST /invoicing/invoices/from-shipment {shipmentId}: ONE command under the orders' 'shipment' locks:
 *                   a TD01 of what is left of the shipment (any shipment without a DDT not cancelled or returned: the
 *                   invoice may be made before the goods leave, as it travels with them), priced from the order and taxed
 *                   for the customer today, its freight once (when no invoice bills goods of it yet), the orders' fees
 *                   and the issued deposit invoices deducted, as the DDT draft does (draft.ts). Nothing left → 409 in words.
 *
 * B-OP-033 (order page N5): a shipment made ELSEWHERE (B-OP-032) left with a paper DDT, not a Nexus one, so it is in this list
 * too: its invoice cites the paper DDT ({kind DDT, number, date} in documentRefs → FatturaPA DatiDDT and the copy), and its
 * type and deadline follow the customer's terms as a DDT's do (deadlines presetDeadline / chooseInvoiceType: TD24 by the 15th
 * of the next month when deferred, else TD01 within 12 days of the paper DDT). One recorded with an immediate invoice instead
 * (ddtRequired false) is a TD01 as before. UNVERIFIED (GATE-ACCOUNTANT, plan §7): how the invoice names a paper DDT.
 */

/** The history's row of an invoice made from one shipment: its `after.shipment` is the shipment's number. */
const FROM_SHIPMENT_ACTION = 'invoices.fromShipment'
const LIVE = ['DRAFT', 'PACKED', 'SHIPPED', 'DELIVERED'] as const
/** owb- (S3 ss1): straight to the customer (no leg through our warehouse), or its leg sent on. */
const SENT_ON_OR_STRAIGHT: Prisma.ShipmentWhereInput = { OR: [{ warehouseLeg: { is: null } }, { warehouseLeg: { is: { forwardedAt: { not: null } } } }] }
const LEFT = ['SHIPPED', 'DELIVERED'] as const
const BATCH = 500 // N33
const day = (value: Date): BusinessDate => value.toISOString().slice(0, 10)

export interface ShipmentRow {
  readonly id: string
  readonly number: string
  readonly status: string
  readonly shippedOn: BusinessDate | null
  readonly companyId: string
  readonly partyId: string
  readonly salesOrderId: string
  readonly freightCharge: number | null
  readonly currency: string
  /** The ship-to as the shipment keeps it: goods that leave the country of a company outside Italy are an export. */
  readonly shipTo: unknown
  readonly order: string
  readonly lines: readonly { readonly salesOrderLineId: string; readonly size: string; readonly quantity: number }[]
  /** B-OP-033: made elsewhere, with the paper DDT it left with (its invoice cites it); null: no paper DDT (an immediate invoice). */
  readonly paperDdt: { readonly number: string; readonly date: BusinessDate } | null
}

/** The shipments without a DDT these conditions find (cancelled and returned ones never), oldest first. */
export async function shipmentsWithoutDdt(db: Reader, where: Prisma.ShipmentWhereInput, take = 500, /* N33 */ skip = 0): Promise<ShipmentRow[]> {
  const rows = await db.shipment.findMany({
    // B-OP-033: a shipment made elsewhere has no Nexus DDT either (its paper DDT travelled with it).
    where: { AND: [where, { OR: [{ ddtRequired: false }, { origin: 'ELSEWHERE' }], status: { in: [...LIVE] } }] },
    take,
    ...(skip > 0 ? { skip } : {}),
    orderBy: [{ shippedAt: { sort: 'asc', nulls: 'last' } }, { createdAt: 'asc' }, { id: 'asc' }],
    select: {
      id: true,
      number: true,
      status: true,
      shippedAt: true,
      createdAt: true,
      companyId: true,
      partyId: true,
      salesOrderId: true,
      freightCharge: true,
      shipTo: true,
      salesOrder: { select: { currency: true } },
      lines: { select: { salesOrderLineId: true, size: true, quantity: true } },
      // B-OP-033 (the office reads them; invoicing never runs as the floor).
      origin: true,
      externalDdtNumber: true,
      externalDdtDate: true,
    },
  })
  const zoneOf = await companyZones(db)
  return rows.map((row) => ({
    id: row.id,
    number: row.number,
    status: row.status,
    shippedOn: row.shippedAt ? businessDate(row.shippedAt, zoneOf(row.companyId)) : null,
    companyId: row.companyId,
    partyId: row.partyId,
    salesOrderId: row.salesOrderId,
    freightCharge: row.freightCharge,
    currency: row.salesOrder.currency,
    shipTo: row.shipTo,
    // Shipped ones first, by the moment they left; then the ones still in the house, by when they were made.
    order: `${row.shippedAt ? `0|${row.shippedAt.toISOString()}` : `1|${row.createdAt.toISOString()}`}|${row.number}`,
    lines: row.lines,
    paperDdt: row.origin === 'ELSEWHERE' && row.externalDdtNumber && row.externalDdtDate ? { number: row.externalDdtNumber, date: day(row.externalDdtDate) } : null, // B-OP-033
  }))
}

/**
 * What is left to invoice of these shipments (rows keyed as DDTs' with `ddtId` = the shipment's id): every shipment
 * without a DDT of the same order lines and every invoice line without a DDT of them are read, so the placing follows
 * the order the goods left in.
 */
export async function leftWithoutDdt(db: Reader, shipments: readonly ShipmentRow[], except: string | null = null): Promise<NotInvoicedRow[]> {
  const lineIds = [...new Set(shipments.flatMap((shipment) => shipment.lines.map((line) => line.salesOrderLineId)))]
  if (lineIds.length === 0) return []
  const all = await shipmentsWithoutDdt(db, { lines: { some: { salesOrderLineId: { in: lineIds } } } }, 5000)
  const billed = await db.invoiceLine.findMany({
    where: { ddtId: null, kind: 'GOODS', milestoneId: null, salesOrderLineId: { in: lineIds }, size: { not: null }, invoice: { docType: { in: ['TD01', 'TD24'] }, ...(except ? { id: { not: except } } : {}) } },
    select: { invoiceId: true, salesOrderLineId: true, size: true, quantity: true, invoice: { select: { number: true, status: true } } },
  })
  const placed = placeWithoutDdt(
    all.map((shipment): ShipmentWithoutDdt => ({ shipmentId: shipment.id, order: shipment.order, lines: shipment.lines })),
    billed.map((line) => ({ invoiceId: line.invoiceId, number: line.invoice.number, draft: line.invoice.status === 'DRAFT', salesOrderLineId: line.salesOrderLineId!, size: line.size!, quantity: line.quantity.toFixed(4) })),
  )
  const asked = new Set(shipments.map((shipment) => shipment.id))
  return notInvoiced(placed.shipped, placed.invoiced).filter((row) => asked.has(row.ddtId))
}

/**
 * Which of these shipments travel without a DDT and have an invoice, draft or issued, that bills their garments (one with its own note never).
 * An invoice line names no shipment, and placing it by who left first (leftWithoutDdt) is right for a sum, not for one shipment: the box of
 * Tuesday would lend its invoice to the box of Monday. So: the shipment its invoice was made from, as the history of the invoice says; an
 * invoice made another way stands for every shipment of the same order line and size. So does one that bills more of a line and size than its
 * own shipment carried: the rest is somebody else's garments, and nobody can say whose.
 */
export async function billedOfWithoutDdt(db: Reader, shipmentIds: readonly string[]): Promise<Set<string>> {
  const own = shipmentIds.length === 0 ? [] : await shipmentsWithoutDdt(db, { id: { in: [...shipmentIds] } })
  if (own.length === 0) return new Set()
  const lineIds = [...new Set(own.flatMap((shipment) => shipment.lines.map((line) => line.salesOrderLineId)))]
  const billed = await db.invoiceLine.findMany({
    where: { ddtId: null, kind: 'GOODS', milestoneId: null, salesOrderLineId: { in: lineIds }, size: { not: null }, invoice: { docType: { in: ['TD01', 'TD24'] } } },
    select: { invoiceId: true, salesOrderLineId: true, size: true, quantity: true },
  })
  if (billed.length === 0) return new Set()
  const made = await db.auditLog.findMany({ where: { recordType: 'Invoice', recordId: { in: [...new Set(billed.map((line) => line.invoiceId))] }, action: FROM_SHIPMENT_ACTION }, select: { recordId: true, after: true } })
  const madeFrom = new Map(made.map((row) => [row.recordId, (row.after as { shipment?: string } | null)?.shipment ?? null]))
  // What each shipment an invoice was made from carried, and what the invoice bills, of each order line and size.
  const sources = [...new Set([...madeFrom.values()].filter((number) => number !== null))]
  const carried = new Map((sources.length === 0 ? [] : await shipmentsWithoutDdt(db, { number: { in: sources }, companyId: { in: [...new Set(own.map((shipment) => shipment.companyId))] } })).map((shipment) => [shipment.number, shipment]))
  const same = (a: { salesOrderLineId: string | null; size: string | null }, b: { salesOrderLineId: string | null; size: string | null }): boolean => a.salesOrderLineId === b.salesOrderLineId && a.size === b.size
  const billsMore = (line: (typeof billed)[number], from: string): boolean => {
    const held = (carried.get(from)?.lines ?? []).filter((row) => same(row, line)).reduce((sum, row) => sum + row.quantity, 0)
    return billed.filter((row) => row.invoiceId === line.invoiceId && same(row, line)).reduce((sum, row) => sum.plus(row.quantity.toString()), new Dec(0)).greaterThan(held)
  }
  const bills = (line: (typeof billed)[number], shipment: ShipmentRow): boolean => {
    const from = madeFrom.get(line.invoiceId) ?? null
    return (from === null || from === shipment.number || billsMore(line, from)) && shipment.lines.some((held) => held.salesOrderLineId === line.salesOrderLineId && held.size === line.size)
  }
  return new Set(own.filter((shipment) => billed.some((line) => bills(line, shipment))).map((shipment) => shipment.id))
}
export const billedWithoutDdt = async (db: Reader, shipmentId: string): Promise<boolean> => (await billedOfWithoutDdt(db, [shipmentId])).has(shipmentId)

/** shippedNotInvoiced's shipments without a DDT (queue.ts), per shipment, in the reader's scope (`where`). */
export async function queueWithoutDdt(db: Reader, where: Prisma.ShipmentWhereInput, days: GroupToday) {
  // owb- (order workflow, S3 ss1; settle L5, S3 lead yes 09:05): a shipment through our warehouse first is listed once the warehouse
  // sent it on to the customer (until then the goods are ours: nothing is sold).
  // N33: every one of them, 500 at a time (it stopped at the oldest 500 and dropped the invoiced ones after: a newer one was never listed).
  const shipments: ShipmentRow[] = []
  const rows: NotInvoicedRow[] = []
  for (let skip = 0; ; skip += BATCH) {
    const batch = await shipmentsWithoutDdt(db, { AND: [where, { status: { in: [...LEFT] } }, SENT_ON_OR_STRAIGHT] }, BATCH, skip)
    shipments.push(...batch)
    rows.push(...(await leftWithoutDdt(db, batch)).filter((row) => row.notInvoiced.gt(0)))
    if (batch.length < BATCH) break
  }
  if (rows.length === 0) return []
  const prices = await orderPrices(db, rows.map((row) => row.salesOrderLineId))
  const open = shipments.filter((shipment) => rows.some((row) => row.ddtId === shipment.id))
  // B-OP-045 (order page N6): every order each shipment carries (its lines' orders, the first first).
  const carried = await orderIdsOfShipments(db, open)
  const orderIds = [...new Set(open.flatMap((shipment) => carried.get(shipment.id) ?? [shipment.salesOrderId]))]
  const paid = orderIds.length > 0 ? await db.paymentAllocation.findMany({ where: { depositRequest: { orderId: { in: orderIds } } }, select: { amount: true, depositRequest: { select: { orderId: true } } } }) : []
  const orders = new Map((await db.salesOrder.findMany({ where: { id: { in: orderIds } }, select: { id: true, number: true } })).map((order) => [order.id, order]))
  // B-OP-033: a paper DDT's deadline follows the customer's terms, as a Nexus DDT's does.
  const presets = await presetsOf(db, open.filter((shipment) => shipment.paperDdt !== null).map((shipment) => shipment.partyId))
  const abroad = await companiesAbroad(db, open.map((shipment) => shipment.companyId))
  return open.map((shipment) => {
    const today = days.of(shipment.companyId)
    const lines = rows
      .filter((row) => row.ddtId === shipment.id)
      .map((row) => {
        const price = prices.get(row.salesOrderLineId)
        const unit = price ? (price.sizePrices[row.size] ?? price.unitPrice) : null
        const currency = price?.currency ?? shipment.currency
        return {
          salesOrderLineId: row.salesOrderLineId,
          orderId: price?.orderId ?? null,
          orderNumber: price?.orderNumber ?? null,
          description: price?.description ?? null,
          size: row.size,
          shipped: row.shipped.toString(),
          invoiced: row.invoiced.toString(),
          inDraft: row.inDraft.toString(),
          notInvoiced: row.notInvoiced.toString(),
          unitPrice: asMoney('price', unit),
          netAmount: asMoney('price', unit === null ? null : toMinorUnits(lineAmount(new Dec(unit), row.notInvoiced), currency)),
          drafts: row.invoices.filter((invoice) => invoice.draft).map((invoice) => invoice.invoiceId),
        }
      })
    const carriedIds = carried.get(shipment.id) ?? [shipment.salesOrderId]
    return {
      shipmentId: shipment.id,
      number: shipment.number,
      shippedOn: shipment.shippedOn!,
      companyId: shipment.companyId,
      partyId: shipment.partyId,
      orders: carriedIds.flatMap((id) => (orders.has(id) ? [{ id, number: orders.get(id)!.number }] : [])), // B-OP-045
      lines,
      valueAmount: asMoney('price', lines.reduce((sum, line) => sum + (line.netAmount ?? 0), 0)),
      depositPaidAmount: asMoney('price', paid.filter((row) => !!row.depositRequest?.orderId && carriedIds.includes(row.depositRequest.orderId)).reduce((sum, row) => sum + row.amount, 0)),
      drafts: [...new Set(lines.flatMap((line) => line.drafts))],
      deadline: abroad.has(shipment.companyId) ? null : shipment.paperDdt ? presetDeadline(shipment.paperDdt, presets.get(shipment.partyId)?.preset ?? 'TD01', today) : withoutDdtDeadline({ number: shipment.number, date: shipment.shippedOn! }, today),
      paperDdt: shipment.paperDdt, // B-OP-033
      freight: { amount: asMoney('price', shipment.freightCharge), currency: shipment.currency },
    }
  })
}

// ---- the draft --------------------------------------------------------------------------------------------------------

export interface FromShipmentInput {
  readonly shipmentId: string
  /** B-OP-045: the order whose goods of the shipment this draft bills (required when it carries several). */
  readonly salesOrderId?: string | undefined
  readonly causale?: string | null | undefined
  readonly payment?: PaymentInput | null | undefined
  readonly internalNote?: string | null | undefined
}

export interface FromShipmentAnswer {
  readonly invoice: InvoiceDetail
  readonly deductions: DeductionPlan['skipped'][number][]
  readonly freight: { readonly reason: string }[]
}


/** B-OP-033: the draft's Causale — a deferred invoice's legal words, an immediate one citing the paper DDT, or "without a DDT". */
function defaultCausale(shipment: string, paper: { readonly number: string; readonly date: BusinessDate } | null, docType: ShipInvoiceType): string {
  if (!paper) return `Fattura immediata: merce spedita senza DDT (spedizione ${shipment})`
  if (docType === 'TD24') return 'Fattura differita (art. 21 c.4 lett. a DPR 633/1972)'
  return `Fattura immediata: merce spedita con DDT n. ${paper.number} del ${formatDateIt(paper.date)} (spedizione ${shipment})`
}
const blankToNull = (value: string | null | undefined): string | null => (value === undefined || value === null || value.trim() === '' ? null : value.trim())

/** invoices.manage: a TD01 draft of what is left of a shipment that leaves without a DDT (its immediate invoice). */
export async function createFromShipment(caller: CommandCaller, body: FromShipmentInput, idempotencyKey?: string): Promise<FromShipmentAnswer> {
  const context = officeContextOf(caller)
  if (!isUuid(body.shipmentId)) throw new ValidationError('Choose the shipment to invoice.', [{ path: 'body/shipmentId', ...inWords('Expected a shipment id.', 'Scegli una spedizione.') }], 'Scegli la spedizione da fatturare.')
  const first = await caller.withClient((client) => client.shipment.findUnique({ where: { id: body.shipmentId }, select: { companyId: true, partyId: true } }))
  assertMay(context, INVOICES_VIEW, INVOICES_MANAGE, first ? { companyId: first.companyId, partyId: first.partyId } : null, 'Shipment')
  const scope = { companyId: first!.companyId, partyId: first!.partyId }
  const plan = await draftPlanOf(caller, scope)
  const { result } = await command(caller, { name: 'invoices.createFromShipment', idempotencyKey, input: body }, async (tools): Promise<FromShipmentAnswer> => draftFromShipmentInCommand(tools, body, scope, plan))
  return result
}

/** Inside a command: the draft of what is left of a shipment without a DDT (see createFromShipment). */
export async function draftFromShipmentInCommand(tools: CommandTools, body: FromShipmentInput, scope: { companyId: string; partyId: string }, plan: Awaited<ReturnType<typeof draftPlanOf>>): Promise<FromShipmentAnswer> {
  const { tx } = tools
  const head = await tx.shipment.findUnique({ where: { id: body.shipmentId }, select: { id: true, number: true, status: true, ddtRequired: true, salesOrderId: true, /* B-OP-033 */ origin: true } })
  if (!head) throw new NotFoundError('Shipment not found.')
  // B-OP-033: a shipment made elsewhere is invoiced here too, citing its paper DDT.
  if (head.ddtRequired && head.origin !== 'ELSEWHERE') throw new ConflictError(`Shipment ${head.number} travels with a DDT: invoice its DDT (Invoice shipped goods).`, `La spedizione ${head.number} viaggia con un DDT: fai la fattura dal suo DDT.`)
  if (head.status === 'CANCELLED' || head.status === 'RETURNED') throw new ConflictError(`Shipment ${head.number} is ${head.status === 'CANCELLED' ? 'cancelled' : 'returned'}: there is nothing to invoice.`, head.status === 'CANCELLED' ? `La spedizione ${head.number} è annullata: non c’è niente da fatturare.` : `La spedizione ${head.number} è tornata indietro: non c’è niente da fatturare.`)
  // B-OP-045 (order page N6; P9: one invoice per order): the order this draft bills — the one asked (it must be on the
  // shipment: else as an unknown order), else its one order; several orders and none asked: 400 in words.
  const carried = await ordersOfShipment(tx, head)
  if (body.salesOrderId !== undefined && !carried.includes(body.salesOrderId)) throw new NotFoundError('Sales order not found.')
  if (body.salesOrderId === undefined && carried.length > 1) throw new ValidationError(`Shipment ${head.number} carries several orders: choose the order this invoice bills (one invoice per order).`, [{ path: 'body/salesOrderId', ...inWords('Required: the shipment carries several orders.', 'Scegli l’ordine: nella spedizione ce n’è più di uno.') }], `Nella spedizione ${head.number} ci sono più ordini: scegli per quale fai la fattura (una fattura per ordine).`)
  const billed = body.salesOrderId ?? carried[0]!
  // The goods of an order shipped without a DDT are placed in the order they left: one command at a time per order (every
  // order the shipment carries, B-OP-045).
  await lockInvoicing(tx, tools.context, 'shipment', carried)
  const [shipment] = await shipmentsWithoutDdt(tx, { id: body.shipmentId })
  const all = await leftWithoutDdt(tx, [shipment!])
  // B-OP-045: only the billed order's lines (another order of the shipment gets its own invoice).
  const orderOfLine = await orderPrices(tx, all.map((row) => row.salesOrderLineId))
  const left = all.filter((row) => row.toInvoice.gt(0) && orderOfLine.get(row.salesOrderLineId)?.orderId === billed)
  if (left.length === 0) {
    const holders = [...new Map(all.flatMap((row) => row.invoices).map((invoice) => [invoice.invoiceId, invoice])).values()]
    const issued = holders.filter((invoice) => !invoice.draft).map((invoice) => invoice.number)
    throw new ConflictError(
      holders.some((invoice) => invoice.draft)
        ? `The goods of shipment ${shipment!.number} are in a draft invoice already: issue or delete it.`
        : issued.length > 0
          ? `Shipment ${shipment!.number} is invoiced already (${issued.join(', ')}): goods are invoiced once; a correction is a credit note.`
          : `Shipment ${shipment!.number} carries nothing to invoice yet: pack its garments first.`,
      holders.some((invoice) => invoice.draft) ? `La merce della spedizione ${shipment!.number} è già in una bozza: falla partire o cancellala.` : issued.length > 0 ? `La spedizione ${shipment!.number} ha già la fattura (${issued.join(', ')}): la merce si fattura una volta sola, e si corregge con una nota di credito.` : `Nella spedizione ${shipment!.number} non c’è ancora niente da fatturare: prima metti i capi nelle scatole.`,
    )
  }
  // B-OP-045: another invoice of the billed order's goods (the freight goes once, with the first order's goods).
  const placedAny = all.filter((row) => orderOfLine.get(row.salesOrderLineId)?.orderId === billed).some((row) => row.invoiced.gt(0) || row.inDraft.gt(0))

  // B-OP-033 (order page N5): made elsewhere with a paper DDT — the invoice cites it, its type by the customer's terms (TD24 by
  // the 15th of the next month when deferred, else TD01 within 12 days of the DDT; late: TD01 now, as a DDT's).
  const paper = shipment!.paperDdt
  const today = await companyDay(tx, scope.companyId, tools.now)
  await refuseOtherStart(tx, scope.companyId, [shipment!.id])
  const abroad = plan.profile?.abroad !== undefined
  const profile = goingTo(plan.profile, shipToAddress(shipment!.shipTo).country ?? null)
  let docType: ShipInvoiceType = 'TD01'
  let dueBy: BusinessDate | null = null
  if (paper) {
    if (!citableOnInvoice(paper.number)) throw new ConflictError(`Paper DDT ${paper.number} of shipment ${shipment!.number} has more than 20 characters, or characters the e-invoice does not take: the invoice cannot cite it. Invoice it by hand and tell the accountant.`, `Il DDT di carta ${paper.number} della spedizione ${shipment!.number} ha più di 20 caratteri, o caratteri che la fattura elettronica non accetta. Scrivi la fattura a mano, e dillo al commercialista.`)
    const preset = (await presetsOf(tx, [scope.partyId])).get(scope.partyId)?.preset
    const choice = abroad ? chooseAbroad([paper]) : chooseInvoiceType([paper], today, undefined, 'body/shipmentId', preset)
    if (!choice.docType) throw new ConflictError(choice.words)
    docType = choice.docType
    dueBy = choice.deadline?.dueBy ?? null
  }
  // The goods lines, priced from the order and taxed for the customer today (the DDT draft's builder, no DDT named).
  const prices = await orderPrices(tx, left.map((row) => row.salesOrderLineId))
  // A line without a price waits for it, and a price the customer did not say yes to waits for that (sales/order-price may-invoice).
  refusePriceHolds(await priceHoldsInvoice(tx, [...prices.keys()], tools.now))
  const date = paper?.date ?? shipment!.shippedOn ?? today
  const goods = draftGoodsLines(left.map((row) => ({ ddtId: shipment!.id, ddtNumber: paper?.number ?? shipment!.number, ddtDate: date, salesOrderLineId: row.salesOrderLineId, size: row.size, quantity: row.toInvoice })), prices, vatFor(profile), abroad)
  if (goods.problems.length > 0) throw refusedFor(goods.problems, 'The goods cannot be priced from their order.')
  const billing = invoiceCurrencyOf([...prices.values()].map((price) => price.currency), plan.currency)
  if ('problem' in billing) throw new ConflictError(billing.problem)
  const currency = billing.currency
  const goodsVat = chargeVat(goods.lines.map((line) => line.core.vat), decidedVat(profile, 'GOODS', 'party/taxIdentity'))

  // Its freight, once: only while no invoice bills goods of it yet.
  const freightLines: PreparedLine[] = []
  const freightLeft: FromShipmentAnswer['freight'] = []
  const amount = shipment!.freightCharge
  if (amount !== null && amount > 0) {
    // B-OP-045: the freight goes once, on the first order's invoice.
    if (billed !== head.salesOrderId) freightLeft.push({ reason: `The freight of shipment ${shipment!.number} goes on the invoice of its first order.` })
    else if (placedAny) freightLeft.push({ reason: `Another invoice bills goods of shipment ${shipment!.number} already: add its freight there, or type it here.` })
    else if ('path' in goodsVat) freightLeft.push({ reason: goodsVat.message })
    else if (shipment!.currency !== currency) freightLeft.push({ reason: `The freight of shipment ${shipment!.number} is in ${shipment!.currency}, the invoice in ${currency}: type the line.` })
    else
      freightLines.push({
        core: { kind: 'CHARGE', description: abroad ? `Freight, shipment ${shipment!.number}` : `Spese di trasporto spedizione ${shipment!.number}`, itemCode: null, quantity: '1.0000', uom: null, unitPrice: fromMinorUnits(amount, currency).toFixed(6), discountPct: null, vat: goodsVat },
        salesOrderLineId: null,
        size: null,
        ddtId: null,
        chargeKind: 'FREIGHT',
      })
  }

  // The orders' fees and priced changes, and the issued deposit invoices deducted once (as the DDT draft does).
  const orderIds = [...new Set([...prices.values()].map((price) => price.orderId))]
  const fees = await feeLinesFor(tx, tools.context, orderIds, vatFor(profile))
  if (fees.problems.length > 0) throw refusedFor(fees.problems, "The orders' fees cannot be invoiced now.")
  const changeFees = await changeFeeLinesFor(tx, tools.context, orderIds, goodsVat, currency)
  if (changeFees.problems.length > 0) throw refusedFor(changeFees.problems, "The orders' change fees cannot be invoiced now.")
  const goodsTotals = computeInvoiceTotals(goods.lines.map((line) => line.core), 'NET', currency)
  const goodsNet = new Map<string, number>()
  goods.lines.forEach((line, index) => goodsNet.set(treatmentKey(line.core.vat), (goodsNet.get(treatmentKey(line.core.vat)) ?? 0) + goodsTotals.lines[index]!.netAmount))
  // Deposit money that still waits for its own invoice gets it first: this one takes it off.
  await depositInvoicesFirst(tools, scope, orderIds)
  const deposits = await depositInvoicesOf(tx, { orderIds }, { deductions: 'all', except: null })
  const deductions = planDeductions(deposits.filter((deposit) => deposit.companyId === scope.companyId), goodsNet, currency)

  const lines: PreparedLine[] = [
    ...goods.lines.map((line) => ({ core: line.core, salesOrderLineId: line.salesOrderLineId, size: line.size, ddtId: null })),
    ...freightLines,
    ...fees.lines,
    ...changeFees.lines,
    ...deductions.lines.map((line) => ({ core: line.core, salesOrderLineId: null, size: null, ddtId: null, depositInvoiceId: line.depositInvoiceId })),
  ]
  if (lines.length > MAX_INVOICE_LINES) throw new ConflictError(`This shipment makes ${lines.length} invoice lines; one invoice holds at most ${MAX_INVOICE_LINES}. Type the invoice in parts.`, `Questa spedizione fa ${lines.length} righe, e una fattura ne tiene al massimo ${MAX_INVOICE_LINES}: scrivi più fatture.`)
  const refs = [...new Set([...prices.values()].flatMap((price) => (price.customerRef ? [price.customerRef.trim().slice(0, 20)] : [])))].slice(0, 20)
  const id = newId()
  const salesOrderId = orderIds.length === 1 ? orderIds[0]! : null
  await insertDraft(
    tools,
    {
      id,
      companyId: scope.companyId,
      buyerPartyId: scope.partyId,
      docType, // B-OP-033: TD24 or TD01 by the customer's terms for a paper DDT; TD01 without a DDT
      priceBasis: 'NET',
      currency,
      salesOrderId,
      depositRequestId: null,
      causale: (body.causale === undefined ? abroad ? null : defaultCausale(shipment!.number, paper, docType) : blankToNull(body.causale))?.slice(0, MAX_CAUSALE) ?? null,
      // B-OP-033: the paper DDT beside the customer's POs (FatturaPA DatiDDT, the copy).
      documentRefs: refs.length > 0 || paper ? ([...refs.map((number) => ({ kind: 'PURCHASE_ORDER', number })), ...(paper ? [{ kind: PAPER_DDT_REF, number: paper.number, date: paper.date }] : [])] as Prisma.InputJsonValue) : null,
      payment: body.payment ?? null,
      termsSource: body.payment ? null : await orderTermsSource(tx, { salesOrderId, orderIds, partyId: scope.partyId }),
      internalNote: blankToNull(body.internalNote),
    },
    lines,
  )
  tools.audit({
    action: FROM_SHIPMENT_ACTION,
    recordType: 'Invoice',
    recordId: id,
    companyId: scope.companyId,
    after: {
      shipment: shipment!.number,
      docType,
      dueBy: paper || abroad ? dueBy : shipment!.shippedOn ? withoutDdtDeadline({ number: shipment!.number, date: shipment!.shippedOn }, today).dueBy : null,
      paperDdt: paper, // B-OP-033
      pieces: left.reduce((sum, row) => sum.plus(row.toInvoice), new Dec(0)).toString(),
      freight: freightLines.length > 0,
      fees: fees.lines.map((line) => line.salesOrderLineId),
      deducted: deductions.lines.map((line) => line.depositInvoiceId),
      notDeducted: deductions.skipped.map((entry) => entry.depositInvoiceId),
    },
  })
  return { invoice: await invoiceDetail(tx, (await readInvoice(tx, id))!), deductions: [...deductions.skipped], freight: freightLeft }
}
