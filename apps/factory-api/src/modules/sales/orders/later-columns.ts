import { heldGrains } from '@nexus/factory-domain/auth/grains/grains'
import type { Actor } from '@nexus/factory-domain/core/permissions'
import type { BusinessDate } from '@nexus/factory-domain/core/time'
import { asMoney, type Money } from '@nexus/factory-domain/money/marked'
import { atRiskOf, openUnitsOf, orderMoneyOf, riskDaysFor, chargedOn, shareOf, undecidedVatOf, VAT_DECIDED, type AtRisk, type OrderMoneyFacts, type OrderMoneyInvoice, type UndecidedVat } from '@nexus/factory-domain/sales/orders/later-columns' // B-OP-022: + the facts' types
import type { SalesOrderStatus } from '@nexus/factory-domain/sales/orders/orders'
import { PRIORITY_WORDS, type SalesOrderPriorityLevel } from '@nexus/factory-domain/sales/orders-depth/rules'
import { cutCountsOf } from '../../production/cutting/views'
import { scanProgressOf } from '../../production/scans/progress'
import { orderCustomerUrgency, type CustomerUrgency } from './customer-urgency'
import { orderCustomerUrgencyStates, type OrderUrgencyState } from './customer-urgency' // B-CW-010
// B-OM-001 (order money tab M1-B1): the small differences written off on the invoices count.
import { movedFromDeposits, type MovedDepositMoney } from '../../payments/paid-on-deposit'
import { underpaymentsWrittenOff } from '../../payments/write-offs/sums'
import type { Reader } from './store'
import { riskRulesOf } from './view-facts'
import type { GroupToday } from '../../../core/today'

/**
 * The later columns of a Sales › Orders row (B-TH-059; threads plan TH-4; features O-SAL-ORD-LIST.grid-F16 Progress,
 * -F17 Paid and balance, -F18 the order note and priority, O-SAL-ORD-LIST.tiles-F05 At risk; gaps N23, ORD-G08; wall W27),
 * read for one page of rows, one query per kind. Every row is an order the reader's orders.view already reaches (the list's
 * scopeWhere), and every figure is that order's own — no other customer's record is read into it.
 *
 *   openUnits        the pieces it still owes (factory-domain later-columns openUnitsOf: open orders, less closed short and
 *                    shipped), the overall view's "Open pcs" door sums exactly these
 *   progress         only when the list asks (`progress=true`: the column is shown, the file writes it — it reads the floor's
 *                    records of every work order of the page): the cells of its lines in work orders past DRAFT (not REPAIR,
 *                    not cancelled) — `inWork` their pieces, `cut` from the cutting log, `sewn` and `finished` from the
 *                    floor's scans, the same counts as the work order record (cutCountsOf, scanProgressOf), summed over every
 *                    work order and site; a step no cell counts stays null ("—"), never a made-up 0; null: no work order
 *                    past DRAFT yet. Totals only: never a person's or a station's output (Statuto dei Lavoratori art. 4).
 *   paid, balance    money.price (factory-domain orderMoneyOf): read only for a reader holding the price grain, dropped by
 *                    the grain filter for everyone else (absent, not empty)
 *   sites            the sites that make it: its lines' sites and those of its work orders (not cancelled), each once
 *   internalNote     the order note (office only: the partner role can neither read nor write it)
 *   priority         the office's own level, number and urgent reason (SalesOrder.priorityLevel, priority, urgentReason)
 *   atRisk           the ORDER_LATE_RISK rule's own reading for the order's company (factory-domain atRiskOf, riskDaysFor):
 *                    days left and the rule's threshold; null: not at risk, or no enabled rule
 *   customerUrgency  the customer's own mark, read-only (./customer-urgency: the production lane's reader; null until then)
 *   customerUrgencyState  B-CW-010: the same mark as the chip says it — the state of four, its place in the customer's own Urgent
 *                    list, our lock, the open "Urgent – asked"; null: none counts (no kept order, the customer's switch off, or a
 *                    reader without states). `customerUrgency` is derived from it (URGENT, else REGULAR), so the two never differ.
 *   progress.ordered B-CW-015: the pieces ORDERED (the lines' quantities, fees left out) — the order page's "Sewn 152 of 244" base
 */

export interface LaterOrder {
  readonly id: string
  readonly companyId: string
  readonly status: SalesOrderStatus
  readonly promiseDate: BusinessDate | null
  readonly grossAmount: number
  readonly priority: number
  readonly priorityLevel: SalesOrderPriorityLevel
  readonly urgentReason: string | null
  readonly internalNote: string | null
}

export interface RowProgress {
  readonly inWork: number
  readonly cut: number | null
  readonly sewn: number | null
  readonly finished: number | null
  /** B-CW-015: the order's pieces ordered (every line but a fee): what the order page counts the steps of. */
  readonly ordered: number
}

export interface LaterColumns {
  readonly openUnits: number
  readonly progress?: RowProgress | null
  readonly paid: Money<'price', number>
  readonly balance: Money<'price', number>
  readonly sites: { readonly id: string; readonly code: string; readonly name: string }[]
  readonly internalNote: string | null
  readonly priority: { readonly level: SalesOrderPriorityLevel; readonly words: { readonly en: string; readonly it: string }; readonly number: number; readonly urgentReason: string | null }
  readonly atRisk: AtRisk | null
  readonly customerUrgency: CustomerUrgency | null
  /** B-CW-010: the customer's urgency with its place and state (null: none counts). */
  readonly customerUrgencyState: OrderUrgencyState | null
}

export interface LaterOptions {
  readonly today: GroupToday
  /** Count the progress (the Progress column is shown or written). */
  readonly progress: boolean
}

const GOODS_BILLS = ['TD01', 'TD24', 'TD05'] as const
const unique = <T>(values: readonly T[]): T[] => [...new Set(values)]
const sumOf = <T>(rows: readonly T[], value: (row: T) => number): number => rows.reduce((total, row) => total + value(row), 0)
/** A sum that stays null when nothing counts the step. */
function sumOrNull(values: Iterable<number | null>): number | null {
  let total: number | null = null
  for (const value of values) if (value !== null) total = (total ?? 0) + value
  return total
}

/** The later columns of each order of the page, by order id; `shipped`: the pieces that left, as the row counts them. */
export async function orderLaterColumns(client: Reader, actor: Actor, orders: readonly LaterOrder[], shipped: ReadonlyMap<string, number>, options: LaterOptions): Promise<Map<string, LaterColumns>> {
  const out = new Map<string, LaterColumns>()
  if (orders.length === 0) return out
  const orderIds = orders.map((order) => order.id)

  const lines = await client.salesOrderLine.findMany({
    where: { takenOut: false, orderId: { in: orderIds } },
    select: { id: true, orderId: true, kind: true, quantity: true, closedShortQuantity: true, feeCreditedAt: true, netAmount: true, vatAmount: true, siteId: true },
  })
  const orderOfLine = new Map(lines.map((line) => [line.id, line.orderId]))
  const lineIds = lines.map((line) => line.id)

  // ---- work orders: sites and progress ------------------------------------------------------------------------------------
  const cells = lineIds.length > 0
    ? await client.workOrderSize.findMany({
        where: { salesOrderLineId: { in: lineIds }, workOrder: { kind: { not: 'REPAIR' }, status: { not: 'CANCELLED' } } },
        select: { id: true, salesOrderLineId: true, quantity: true, workOrder: { select: { id: true, siteId: true, styleId: true, status: true, heldFromStatus: true } } },
      })
    : []
  const counting = cells.filter((cell) => cell.workOrder.status !== 'DRAFT' && !(cell.workOrder.status === 'ON_HOLD' && cell.workOrder.heldFromStatus === 'DRAFT'))
  const siteIds = unique([...lines.flatMap((line) => (line.siteId ? [line.siteId] : [])), ...cells.map((cell) => cell.workOrder.siteId)])
  const siteOf = new Map(siteIds.length > 0 ? (await client.site.findMany({ where: { id: { in: siteIds } }, select: { id: true, code: true, name: true } })).map((site) => [site.id, site]) : [])
  const progressOf = new Map<string, { cut: number | null; sewn: number | null; finished: number | null }>()
  if (options.progress) {
    const workOrders = new Map(counting.map((cell) => [cell.workOrder.id, cell.workOrder]))
    for (const workOrder of [...workOrders.values()].sort((a, b) => (a.id < b.id ? -1 : 1))) {
      const cut = await cutCountsOf(client, workOrder.id, workOrder.styleId)
      const scanned = await scanProgressOf(client, { id: workOrder.id, siteId: workOrder.siteId })
      for (const cell of counting.filter((entry) => entry.workOrder.id === workOrder.id)) {
        const figures = scanned.get(cell.id)
        progressOf.set(cell.id, { cut: cut.get(cell.id) ?? null, sewn: figures?.sewn ?? null, finished: figures?.finished ?? null })
      }
    }
  }

  // ---- paid and balance (the price grain only) ----------------------------------------------------------------------------
  const money = heldGrains(actor).has('price') ? await orderMoneyFactsOf(client, orderIds, lines) : null // B-OP-022: the one reading

  // ---- at risk, customer urgency ------------------------------------------------------------------------------------------
  const rules = await riskRulesOf(client)
  // B-CW-010: the states when the reader has them (the mark is then derived from the state: no second read); else the marks alone.
  const urgencyStates = await orderCustomerUrgencyStates(client, orderIds)
  const urgency = urgencyStates ? null : await orderCustomerUrgency(client, orderIds)

  for (const order of orders) {
    const own = lines.filter((line) => line.orderId === order.id)
    const ownCells = cells.filter((cell) => cell.salesOrderLineId !== null && orderOfLine.get(cell.salesOrderLineId) === order.id)
    const ownCounting = counting.filter((cell) => cell.salesOrderLineId !== null && orderOfLine.get(cell.salesOrderLineId) === order.id)
    const ordered = sumOf(own, (line) => line.quantity)
    const closedShort = sumOf(own, (line) => line.closedShortQuantity ?? 0)
    const goodsOrdered = sumOf(own.filter((line) => line.kind !== 'FEE'), (line) => line.quantity) // B-CW-015: a fee has no pieces
    const sites = unique([...own.flatMap((line) => (line.siteId ? [line.siteId] : [])), ...ownCells.map((cell) => cell.workOrder.siteId)])
      .flatMap((id) => (siteOf.has(id) ? [siteOf.get(id)!] : []))
      .sort((a, b) => a.code.localeCompare(b.code))
    const progress: RowProgress | null =
      ownCounting.length === 0
        ? null
        : {
            inWork: sumOf(ownCounting, (cell) => cell.quantity),
            cut: sumOrNull(ownCounting.map((cell) => progressOf.get(cell.id)?.cut ?? null)),
            sewn: sumOrNull(ownCounting.map((cell) => progressOf.get(cell.id)?.sewn ?? null)),
            finished: sumOrNull(ownCounting.map((cell) => progressOf.get(cell.id)?.finished ?? null)),
            ordered: goodsOrdered, // B-CW-015
          }
    const answer = money ? orderMoneyOf(money.factsOf(order)) : { paid: 0, balance: 0 }
    const urgencyState = urgencyStates?.get(order.id) ?? null // B-CW-010
    out.set(order.id, {
      openUnits: openUnitsOf(order.status, ordered, closedShort, shipped.get(order.id) ?? 0),
      ...(options.progress ? { progress } : {}),
      paid: asMoney('price', answer.paid),
      balance: asMoney('price', answer.balance),
      sites,
      internalNote: order.internalNote,
      priority: { level: order.priorityLevel, words: PRIORITY_WORDS[order.priorityLevel], number: order.priority, urgentReason: order.urgentReason },
      atRisk: atRiskOf(order.status, order.promiseDate, options.today.of(order.companyId), riskDaysFor(rules, order.companyId)),
      // B-CW-010: one truth — the mark is the state's (URGENT, else REGULAR) when the reader gives states.
      customerUrgency: urgencyStates ? (urgencyState ? (urgencyState.state === 'URGENT' ? 'URGENT' : 'REGULAR') : null) : (urgency?.get(order.id) ?? null),
      customerUrgencyState: urgencyState,
    })
  }
  return out
}

// ── B-OP-022 (order page plan N3; 13-backend §3): ONE reading of an order's money — the list's row and the order page's Money ──
/** An order line as the money rule reads it: its order, its pieces and amounts, a fee credited against the bulk order. */
export interface MoneyLine {
  readonly id: string
  readonly orderId: string
  readonly kind: string
  readonly quantity: number
  readonly closedShortQuantity: number | null
  readonly feeCreditedAt: Date | null
  readonly netAmount: number
  readonly vatAmount: number
}

/** One issued invoice that bills an order: what the rule reads of it (orderMoneyOf's), and its id and gross total. */
export interface OrderInvoiceShare extends OrderMoneyInvoice {
  readonly id: string
  readonly grossTotal: number
  /** All that is placed on it, by whichever order's deposit it came. */
  readonly placedInAll: number
  /** Of it, what came from THIS order's deposits: it stays this order's money whatever its share is. */
  readonly movedHere: number
  /** What its charges (transport, a fee …) add, this order's share, without and with VAT. */
  readonly charged: { readonly net: number; readonly gross: number }
}

/**
 * The money facts of some orders (factory-domain orderMoneyOf's inputs), read once: what is placed on their deposit requests;
 * the issued TD01/TD24/TD05 that bill them (by the order, or by a line of it) with what is placed on each, the net of every
 * order line each bills (the share of each order) and its credit notes' gross; the PAID refunds of those credit notes and of the
 * deposit invoices' credit notes. `lines`: every line of these orders. The list's later columns and the order page's settlement
 * (invoicing/from-shipment settlement.ts) ask this one reading, so a row and its page say the same paid and balance.
 * An order whose VAT is undecided: + the VAT its invoices added (`vatOf`), part of its total here; and for every order what its
 * invoices ask beside its lines (transport, a fee: `chargedOf`). Money moved from a deposit onto an invoice stays the deposit's.
 * B-OM-001: + per invoice the UNDERPAYMENT write-offs still standing on its allocations (payments write-offs sums, one query).
 */
export async function orderMoneyFactsOf(client: Reader, orderIds: readonly string[], lines: readonly MoneyLine[]) {
  const orderOfLine = new Map(lines.map((line) => [line.id, line.orderId]))
  const lineIds = lines.map((line) => line.id)
  const requests = await client.depositRequest.findMany({ where: { orderId: { in: [...orderIds] } }, select: { id: true, orderId: true, status: true } })
  const orderOfRequest = new Map(requests.flatMap((request) => (request.orderId ? [[request.id, request.orderId] as const] : [])))
  const requestIds = [...orderOfRequest.keys()]
  const onRequests = requestIds.length > 0 ? await client.paymentAllocation.groupBy({ by: ['depositRequestId'], where: { depositRequestId: { in: requestIds } }, _sum: { amount: true } }) : []
  const invoices = await client.invoice.findMany({
    where: { docType: { in: [...GOODS_BILLS] }, status: { not: 'DRAFT' }, OR: [{ salesOrderId: { in: [...orderIds] } }, ...(lineIds.length > 0 ? [{ lines: { some: { salesOrderLineId: { in: lineIds } } } }] : [])] },
    select: { id: true, salesOrderId: true, grossTotal: true /* B-OP-022 */ },
  })
  const invoiceIds = invoices.map((invoice) => invoice.id)
  const billing = invoiceIds.length > 0 ? await client.invoiceLine.findMany({ where: { invoiceId: { in: invoiceIds }, salesOrderLineId: { not: null } }, select: { invoiceId: true, salesOrderLineId: true, netAmount: true, vatRatePct: true } }) : []
  // The orders made without tax details: their own total is net, the invoices add the VAT.
  const undecided = new Set((await client.salesOrder.findMany({ where: { id: { in: [...orderIds] }, taxMode: null }, select: { id: true } })).map((row) => row.id))
  const onInvoices = invoiceIds.length > 0 ? await client.paymentAllocation.groupBy({ by: ['invoiceId'], where: { invoiceId: { in: invoiceIds } }, _sum: { amount: true } }) : []
  const writtenOffOn = await underpaymentsWrittenOff(client, invoiceIds) // B-OM-001
  const depositInvoices = requestIds.length > 0 ? await client.invoice.findMany({ where: { docType: 'TD02', status: { not: 'DRAFT' }, depositRequestId: { in: requestIds } }, select: { id: true, depositRequestId: true } }) : []
  const credited = [...invoiceIds, ...depositInvoices.map((invoice) => invoice.id)]
  const credits = credited.length > 0 ? await client.invoice.findMany({ where: { docType: 'TD04', status: { not: 'DRAFT' }, creditOfId: { in: credited } }, select: { id: true, creditOfId: true, grossTotal: true } }) : []
  const refunds = credits.length > 0 ? await client.refund.groupBy({ by: ['creditNoteId'], where: { status: 'PAID', creditNoteId: { in: credits.map((credit) => credit.id) } }, _sum: { amount: true } }) : []
  const refundOf = new Map(refunds.flatMap((row) => (row.creditNoteId ? [[row.creditNoteId, row._sum.amount ?? 0] as const] : [])))
  const placedOn = new Map(onInvoices.flatMap((row) => (row.invoiceId ? [[row.invoiceId, row._sum.amount ?? 0] as const] : [])))
  const creditsOf = (invoiceId: string) => credits.filter((credit) => credit.creditOfId === invoiceId)

  const depositPlaced = new Map<string, number>()
  for (const row of onRequests) {
    const orderId = row.depositRequestId ? orderOfRequest.get(row.depositRequestId) : undefined
    if (orderId) depositPlaced.set(orderId, (depositPlaced.get(orderId) ?? 0) + (row._sum.amount ?? 0))
  }
  const depositRefunded = new Map<string, number>()
  for (const invoice of depositInvoices) {
    const orderId = invoice.depositRequestId ? orderOfRequest.get(invoice.depositRequestId) : undefined
    if (!orderId) continue
    depositRefunded.set(orderId, (depositRefunded.get(orderId) ?? 0) + sumOf(creditsOf(invoice.id), (credit) => refundOf.get(credit.id) ?? 0))
  }
  // Money moved from deposits: of these orders and of the others the same invoice bills.
  const moved = await movedOnto(client, requestIds, invoiceIds)
  const live = new Set(requests.filter((request) => request.status === 'OPEN' || request.status === 'PAID').map((request) => request.id))
  const movedLetGo = new Map<string, number>()
  for (const row of moved) {
    const orderId = orderOfRequest.get(row.depositRequestId)
    if (!orderId) continue
    depositPlaced.set(orderId, (depositPlaced.get(orderId) ?? 0) + row.amount)
    if (!live.has(row.depositRequestId)) movedLetGo.set(orderId, (movedLetGo.get(orderId) ?? 0) + row.amount)
  }
  // What the invoices ask beside the goods.
  const withCharges = invoiceIds.length > 0 ? [...new Set((await client.invoiceLine.findMany({ where: { invoiceId: { in: invoiceIds }, kind: 'CHARGE' }, select: { invoiceId: true }, distinct: ['invoiceId'] })).map((line) => line.invoiceId))] : []
  const chargeLines = withCharges.length > 0 ? await client.invoiceLine.findMany({ where: { invoiceId: { in: withCharges } }, select: { invoiceId: true, kind: true, netAmount: true, grossAmount: true, vatRatePct: true } }) : []
  const perInvoice = invoices.map((invoice) => {
    const own = billing.filter((line) => line.invoiceId === invoice.id)
    const whole = sumOf(own, (line) => line.netAmount)
    const partOf = new Map<string, number>()
    for (const line of own) {
      const orderId = line.salesOrderLineId ? orderOfLine.get(line.salesOrderLineId) : undefined
      if (orderId) partOf.set(orderId, (partOf.get(orderId) ?? 0) + line.netAmount)
    }
    const theirs = creditsOf(invoice.id)
    return { id: invoice.id, salesOrderId: invoice.salesOrderId, grossTotal: invoice.grossTotal, whole, partOf, placed: (placedOn.get(invoice.id) ?? 0) - sumOf(moved.filter((row) => row.invoiceId === invoice.id), (row) => row.amount), placedInAll: placedOn.get(invoice.id) ?? 0, charged: chargedOn(chargeLines.filter((line) => line.invoiceId === invoice.id).map((line) => ({ charge: line.kind === 'CHARGE', net: line.netAmount, gross: line.grossAmount, ratePct: line.vatRatePct.toString() }))), creditedGross: sumOf(theirs, (credit) => credit.grossTotal), refunded: sumOf(theirs, (credit) => refundOf.get(credit.id) ?? 0), writtenOff: writtenOffOn.get(invoice.id) ?? 0 /* B-OM-001 */ }
  })
  /** The invoices that bill an order, with its share: its lines' net over every order line's (none names a line: its own order's whole). */
  const invoicesOf = (orderId: string): OrderInvoiceShare[] =>
    perInvoice.flatMap((invoice) => {
      const share = invoice.whole !== 0 ? { part: invoice.partOf.get(orderId) ?? 0, whole: invoice.whole } : { part: invoice.salesOrderId === orderId ? 1 : 0, whole: 1 }
      return share.part === 0 ? [] : [{ id: invoice.id, grossTotal: invoice.grossTotal, placed: invoice.placed, placedInAll: invoice.placedInAll, movedHere: sumOf(moved.filter((row) => row.invoiceId === invoice.id && orderOfRequest.get(row.depositRequestId) === orderId), (row) => row.amount), charged: { net: shareOf(invoice.charged.net, share.part, share.whole), gross: shareOf(invoice.charged.gross, share.part, share.whole) }, creditedGross: invoice.creditedGross, refunded: invoice.refunded, writtenOff: invoice.writtenOff /* B-OM-001 */, ...share }]
    })
  const moneyLinesOf = (orderId: string) =>
    lines.filter((line) => line.orderId === orderId).map((line) => ({ quantity: line.quantity, closedShortQuantity: line.closedShortQuantity, netAmount: line.netAmount, vatAmount: line.vatAmount, feeCredited: line.kind === 'FEE' && line.feeCreditedAt !== null }))
  /** What the invoices added to an order whose VAT is undecided (none for the others); per invoice and rate, as the invoice sums its VAT. */
  const vatOf = (orderId: string): UndecidedVat => {
    if (!undecided.has(orderId)) return VAT_DECIDED
    const billed = new Map<string, { net: number; ratePct: string }>()
    for (const line of billing) {
      if (!line.salesOrderLineId || orderOfLine.get(line.salesOrderLineId) !== orderId) continue
      const ratePct = line.vatRatePct.toString()
      const key = `${line.invoiceId}:${ratePct}`
      billed.set(key, { net: (billed.get(key)?.net ?? 0) + line.netAmount, ratePct })
    }
    return undecidedVatOf(moneyLinesOf(orderId), [...billed.values()])
  }
  /** What the invoices ask of an order beside its lines (transport, packing, a change's fee), without and with VAT. */
  const chargedOf = (orderId: string): { readonly net: number; readonly gross: number } => {
    const own = invoicesOf(orderId)
    return { net: sumOf(own, (invoice) => invoice.charged.net), gross: sumOf(own, (invoice) => invoice.charged.gross) }
  }
  const depositsPaidOf = (orderId: string): number => (depositPlaced.get(orderId) ?? 0) - (depositRefunded.get(orderId) ?? 0)
  return {
    invoicesOf,
    vatOf,
    chargedOf,
    /** The deposits received for an order: what was paid on its deposit requests less the PAID refunds of their invoices' credit notes. */
    depositsPaidOf,
    /**
     * What the invoices of its goods were paid by themselves (less refunds, plus written off): the money of the plan's steps on the invoice.
     * A deposit's money that was moved there pays the deposit's own step, not these; unless that step was let go for the invoice.
     */
    goodsMoneyOf: (orderId: string, parts: { readonly paid: number; readonly writtenOff: number }): number => parts.paid - depositsPaidOf(orderId) + (movedLetGo.get(orderId) ?? 0) + parts.writtenOff,
    /** An order's money facts (orderMoneyOf's input): its gross, its lines, its deposits and its share of each invoice. B-OM-002: + its state. */
    factsOf(order: { readonly id: string; readonly grossAmount: number; readonly status?: SalesOrderStatus }): OrderMoneyFacts {
      return {
        ...(order.status !== undefined ? { status: order.status } : {}), // B-OM-002: a cancelled order owes 0
        grossAmount: order.grossAmount + vatOf(order.id).invoiced + chargedOf(order.id).gross,
        lines: moneyLinesOf(order.id),
        depositPlaced: depositPlaced.get(order.id) ?? 0,
        depositRefunded: depositRefunded.get(order.id) ?? 0,
        invoices: invoicesOf(order.id),
      }
    },
  }
}
/** Moved from these deposits, or from any deposit onto these invoices (an invoice may bill several orders): each once. */
async function movedOnto(client: Reader, requestIds: readonly string[], invoiceIds: readonly string[]): Promise<MovedDepositMoney[]> {
  if (invoiceIds.length === 0) return movedFromDeposits(client, requestIds)
  const others = await client.paymentAllocation.findMany({ where: { invoiceId: { in: [...invoiceIds] }, carriedFromId: { not: null } }, select: { carriedFrom: { select: { depositRequestId: true } } } })
  return (await movedFromDeposits(client, [...new Set([...requestIds, ...others.flatMap((row) => (row.carriedFrom?.depositRequestId ? [row.carriedFrom.depositRequestId] : []))])])).filter((row) => requestIds.includes(row.depositRequestId) || invoiceIds.includes(row.invoiceId))
}
// ── end B-OP-022 ──
