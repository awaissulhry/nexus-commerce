import { said, inWords, type Issue } from '../../core/errors'
import type { MinorUnits } from '../../core/money'
import { amendStateProblem } from '../amendments/amendments'
import { CANCEL_STATUSES, FINAL_STATUSES, type SalesOrderStatus } from './orders'

/**
 * A sales order every day (B-W2a-30; SAL-209, SAL-210, SAL-211, SAL-217; the design's order record band overflow:
 * Amend order, Close remaining lines, Cancel order with what it leaves behind, Copy as new quote), pure.
 *
 *   dailyActions   what the record may do besides the W1 moves (orders.ts orderActions), each held with its reason in
 *                  words
 *   closeShortPlan "Close remaining lines" (SAL-210): the pieces of a line that will not be made or shipped (what is left
 *                  of it after what shipped), while CONFIRMED, IN_PRODUCTION, READY or PARTLY_SHIPPED; every line closed
 *                  or shipped in full and something shipped → the order is SHIPPED. Closing every line of an order that
 *                  shipped nothing is a cancellation, not a close
 *   reopenPlan     "Reopen lines" (its reversal) while the order is not closed (a SHIPPED order reopened goes back to
 *                  PARTLY_SHIPPED)
 *   cancelImpact   the cancel's impact check (SAL-211): what stops it (a draft work order, a shipment being packed, an
 *                  invoice of the order: never deleted, a credit note is Finance's), what it changes (its OPEN deposit
 *                  requests and payment steps are cancelled with it) and what it leaves behind, named (open work orders
 *                  and the leather they cut, reserved stock, purchase orders planning counted for it, a paid deposit and
 *                  its deposit invoice). Words carry no amount: the amounts travel beside them, with the price grain
 */

export const DAILY_ORDER_ACTIONS = ['amend', 'closeLines', 'reopenLines', 'copyAsQuote'] as const
export type DailyOrderAction = (typeof DAILY_ORDER_ACTIONS)[number]

/** Lines are closed short (and reopened) only in these states (the …_sales_w2a_guards line trigger). */
export const CLOSE_SHORT_STATUSES: readonly SalesOrderStatus[] = Object.freeze(['CONFIRMED', 'IN_PRODUCTION', 'READY', 'PARTLY_SHIPPED'])
/** A SHIPPED order whose lines were closed may still reopen them (it goes back to PARTLY_SHIPPED first). */
export const REOPEN_STATUSES: readonly SalesOrderStatus[] = Object.freeze([...CLOSE_SHORT_STATUSES, 'SHIPPED'])

/** One line as the close reads it: its pieces, what shipped of it, whether it is closed short now. */
export interface ShortLine {
  readonly id: string
  readonly seq: number
  readonly quantity: number
  readonly shipped: number
  readonly closedShort: boolean
  /**
   * gh-s1-cancel-money (glitch hunt P0): FEE = a charge line. It ships nothing, so it always had "something left" and was closed
   * with the rest — and a closed charge is never invoiced (price-waterfall/fee-invoicing.ts). It is never closed short.
   */
  readonly kind?: string | undefined
}

const isCharge = (line: Pick<ShortLine, 'kind'>): boolean => line.kind === 'FEE'
const leftOf = (line: ShortLine): number => Math.max(0, line.quantity - line.shipped)
const lineWord = (seq: number): string => `Line ${seq}`

export interface DailyActionView {
  readonly action: DailyOrderAction
  readonly allowed: boolean
  readonly held: string | null
}

/** The record's daily actions (the band's overflow), each held with its first reason. Who may run them is the API's. */
export function dailyActions(status: SalesOrderStatus, lines: readonly ShortLine[]): DailyActionView[] {
  const anyShipped = lines.some((line) => line.shipped > 0)
  const open = lines.filter((line) => !line.closedShort && leftOf(line) > 0)
  const amendProblem = amendStateProblem(status)
  const closeHeld = !CLOSE_SHORT_STATUSES.includes(status)
    ? said(`The order is ${status}: its lines are no longer closed.`, 'Le righe di questo ordine non si chiudono più.')
    : open.length === 0
      ? said('Nothing is left to close: every line shipped in full or is closed already.', 'Non c’è più niente da chiudere: ogni riga è spedita del tutto o già chiusa.')
      : !anyShipped && open.length === lines.filter((line) => !line.closedShort).length && open.length === 1
        ? said('Nothing has shipped and this is the only open line: cancel the order instead.', 'Non è partito niente e questa è l’unica riga aperta: annulla l’ordine.')
        : null
  const reopenHeld = !REOPEN_STATUSES.includes(status) ? said(`The order is ${status}: its closed lines stay closed.`, 'Le righe chiuse di questo ordine restano chiuse.') : lines.some((line) => line.closedShort) ? null : said('No line is closed short.', 'Nessuna riga è chiusa prima del tempo.')
  return [
    { action: 'amend', allowed: amendProblem === null, held: amendProblem },
    { action: 'closeLines', allowed: closeHeld === null, held: closeHeld },
    { action: 'reopenLines', allowed: reopenHeld === null, held: reopenHeld },
    { action: 'copyAsQuote', allowed: true, held: null },
  ]
}

export interface ClosePlan {
  readonly close: readonly { readonly id: string; readonly seq: number; readonly closedShortQuantity: number }[]
  /** After the close every line is shipped in full or closed, and something shipped: the order is SHIPPED. */
  readonly done: boolean
}

/**
 * What "Close remaining lines" closes: the lines named (none: every open line with something left), each closed for
 * what is left of it (its pieces less what shipped of it). Refused, in words by path: another state, a line named twice
 * or not of the order, a line closed already or shipped in full, every line of an order that shipped nothing.
 */
export function closeShortPlan(status: SalesOrderStatus, lines: readonly ShortLine[], lineIds: readonly string[]): ClosePlan | Issue[] {
  if (!CLOSE_SHORT_STATUSES.includes(status)) return [{ path: 'body', ...inWords(`The order is ${status}: its lines are no longer closed short.`, 'In questo stato dell’ordine le righe non si chiudono più con meno pezzi.') }]
  const issues: Issue[] = []
  const byId = new Map(lines.map((line) => [line.id, line]))
  const chosen: ShortLine[] = []
  if (lineIds.length === 0) {
    chosen.push(...lines.filter((line) => !line.closedShort && !isCharge(line) && leftOf(line) > 0))
    if (chosen.length === 0) issues.push({ path: 'body/lineIds', ...inWords('Nothing is left to close: every line shipped in full or is closed already.', 'Non resta niente da chiudere: ogni riga è spedita tutta o già chiusa.') })
  }
  const seen = new Set<string>()
  lineIds.forEach((lineId, index) => {
    const line = byId.get(lineId)
    const at = `body/lineIds/${index}`
    if (!line) return void issues.push({ path: at, ...inWords('Not a line of this order.', 'Non è una riga di questo ordine.') })
    if (seen.has(lineId)) return void issues.push({ path: at, ...inWords('This line is named twice.', 'Questa riga è indicata due volte.') })
    seen.add(lineId)
    if (line.closedShort) return void issues.push({ path: at, ...inWords(`${lineWord(line.seq)} is closed short already.`, `La riga ${line.seq} è già chiusa con meno pezzi.`) })
    if (isCharge(line)) return void issues.push({ path: at, ...inWords(`${lineWord(line.seq)} is a charge: it ships nothing and is never closed short (it is invoiced with the goods).`, `La riga ${line.seq} è un costo aggiuntivo: non si spedisce e non si chiude con meno pezzi (si fattura con la merce).`) })
    if (leftOf(line) === 0) return void issues.push({ path: at, ...inWords(`${lineWord(line.seq)} shipped in full: nothing is left to close.`, `La riga ${line.seq} è spedita tutta: non resta niente da chiudere.`) })
    chosen.push(line)
  })
  if (issues.length > 0) return issues
  const closing = new Set(chosen.map((line) => line.id))
  const anyShipped = lines.some((line) => line.shipped > 0)
  // The goods lines decide whether the order is left empty or done: a charge line ships nothing and stays (invoiced with the goods).
  const after = lines.filter((line) => !isCharge(line)).map((line) => ({ ...line, closedShort: line.closedShort || closing.has(line.id) }))
  if (!anyShipped && after.every((line) => line.closedShort)) return [{ path: 'body/lineIds', ...inWords('Nothing has shipped: closing every line would leave an empty order. Cancel the order instead.', 'Non è partito niente: chiudere tutte le righe lascerebbe un ordine vuoto. Annulla l’ordine.') }]
  return {
    close: chosen.sort((a, b) => a.seq - b.seq).map((line) => ({ id: line.id, seq: line.seq, closedShortQuantity: leftOf(line) })),
    done: anyShipped && after.every((line) => line.closedShort || leftOf(line) === 0),
  }
}

/** What "Reopen lines" reopens: the closed lines named (none: every closed line). */
export function reopenPlan(status: SalesOrderStatus, lines: readonly ShortLine[], lineIds: readonly string[]): { readonly reopen: readonly string[] } | Issue[] {
  if (!REOPEN_STATUSES.includes(status)) return [{ path: 'body', ...inWords(`The order is ${status}: its closed lines stay closed.`, 'In questo stato dell’ordine le righe chiuse restano chiuse.') }]
  const byId = new Map(lines.map((line) => [line.id, line]))
  if (lineIds.length === 0) {
    const closed = lines.filter((line) => line.closedShort).map((line) => line.id)
    return closed.length > 0 ? { reopen: closed } : [{ path: 'body/lineIds', ...inWords('No line is closed short.', 'Nessuna riga è chiusa con meno pezzi.') }]
  }
  const issues: Issue[] = []
  const seen = new Set<string>()
  lineIds.forEach((lineId, index) => {
    const line = byId.get(lineId)
    const at = `body/lineIds/${index}`
    if (!line) return void issues.push({ path: at, ...inWords('Not a line of this order.', 'Non è una riga di questo ordine.') })
    if (seen.has(lineId)) return void issues.push({ path: at, ...inWords('This line is named twice.', 'Questa riga è indicata due volte.') })
    seen.add(lineId)
    if (!line.closedShort) issues.push({ path: at, ...inWords(`${lineWord(line.seq)} is not closed short.`, `La riga ${line.seq} non è chiusa con meno pezzi.`) })
  })
  return issues.length > 0 ? issues : { reopen: [...seen] }
}

// ---- the cancel's impact check -----------------------------------------------------------------------------------------

export const IMPACT_CODES = [
  // what stops the cancellation
  'STATE',
  'DRAFT_WORK_ORDERS',
  'SHIPMENT_IN_PREPARATION',
  'SHIPPED',
  'INVOICE_DRAFT',
  'INVOICE_ISSUED',
  // what it changes
  'DEPOSITS_CANCELLED',
  'PAYMENT_STEPS_CANCELLED',
  // what it leaves behind
  'WORK_ORDERS_OPEN',
  // gh-s1-cancel-words (glitch hunt 12-07, F7): a COMPLETED work order takes no change — its garments are made and stay.
  'WORK_ORDERS_MADE',
  'LEATHER_CUT',
  'STOCK_RESERVED',
  'PURCHASE_ORDERS',
  'DEPOSIT_PAID',
  // gh-s1-cancel-money (glitch hunt P0): an OPEN request with money on it — the rest is no longer asked, what is paid stays.
  'DEPOSIT_PART_PAID',
  'PAYMENT_STEPS_PAID',
  // gh-s1-cancel-words (F8) + gh-s1-cancel-requests: the customer's change requests that still wait — the cancel refuses them.
  'CHANGE_REQUESTS_OPEN',
] as const
export type ImpactCode = (typeof IMPACT_CODES)[number]

export interface ImpactRef {
  /** The record's type, as record links name it (WorkOrder, Shipment, Invoice, DepositRequest, …). */
  readonly type: string
  readonly id: string
  readonly number: string | null
}

export interface ImpactItem {
  readonly code: ImpactCode
  /** In words, without an amount. */
  readonly message: string
  readonly refs: readonly ImpactRef[]
  /** The money it is about (price grain), when it is about money: VAT included, minor units. */
  readonly amount: MinorUnits | null
}

export interface CancelFacts {
  readonly status: SalesOrderStatus
  /** The work orders of its lines (repairs left out), with the leather cut for them (hides, area in the base unit). */
  readonly workOrders: readonly { readonly id: string; readonly number: string; readonly status: string; readonly cutHides: number; readonly cutArea: string | null }[]
  readonly shipments: readonly { readonly id: string; readonly number: string; readonly status: string }[]
  /** `creditedInFull`: issued credit notes took all of its gross off (absent or false: part of it, or nothing). */
  readonly invoices: readonly { readonly id: string; readonly number: string | null; readonly docType: string; readonly status: string; readonly creditedInFull?: boolean | undefined }[]
  /** B-W2a-F2: `stepKind` BEFORE_SHIPPING for a before-shipping step's own request (the balance), else the deposit. */
  // gh-s1-cancel-money: `paid` = what its allocations placed on it (reversals counted); absent or 0: nothing paid on it.
  readonly deposits: readonly { readonly id: string; readonly status: string; readonly amount: MinorUnits; readonly stepKind?: string | null | undefined; readonly paid?: MinorUnits | undefined }[]
  /** B-W2a-F2: `depositRequestId` when the step is paid through a request of its own (the request is named instead). */
  readonly milestones: readonly { readonly id: string; readonly kind: string; readonly status: string; readonly amount: MinorUnits; readonly depositRequestId?: string | null | undefined }[]
  /** ACTIVE reservations held for its lines or its work orders. */
  readonly reservations: readonly { readonly id: string }[]
  /** Open purchase orders the latest planning counted on for its lines. */
  readonly purchaseOrders: readonly { readonly id: string; readonly number: string }[]
  /** gh-s1-cancel-words (F8): the customer's change requests still OPEN or COUNTERED on it (absent: none read). */
  readonly changeRequests?: readonly { readonly id: string }[] | undefined
}

export interface CancelImpact {
  readonly cancellable: boolean
  readonly blocks: readonly ImpactItem[]
  readonly touches: readonly ImpactItem[]
  readonly leavesBehind: readonly ImpactItem[]
}

// gh-s1-cancel-words (F7): the work orders the cancel's follow changes (order-apply CHANGEABLE_STATUSES past DRAFT) apart from the made ones.
const OPEN_WORK_ORDERS = new Set(['RELEASED', 'IN_PROGRESS', 'ON_HOLD'])
const MADE_WORK_ORDERS = new Set(['COMPLETED'])
const PREPARING = new Set(['DRAFT', 'PACKED'])
const LEFT = new Set(['SHIPPED', 'DELIVERED'])
const numbers = (refs: readonly ImpactRef[]): string => refs.map((ref) => ref.number ?? ref.id).join(', ')
const total = (rows: readonly { readonly amount: MinorUnits }[]): MinorUnits => rows.reduce((sum, row) => sum + row.amount, 0)

/** What a cancellation of the order would stop at, change and leave behind (the design's Cancel order dialog). */
/** "The deposit" / "The balance before shipping" / "The deposit and the balance before shipping" (B-W2a-F2). */
function askedWords(requests: CancelFacts['deposits']): { what: string; verb: 'is' | 'are'; it: 'it' | 'them' } {
  const balance = requests.some((row) => row.stepKind === 'BEFORE_SHIPPING')
  const deposit = requests.some((row) => row.stepKind !== 'BEFORE_SHIPPING')
  if (balance && deposit) return { what: 'The deposit and the balance before shipping', verb: 'are', it: 'them' }
  return { what: balance ? 'The balance before shipping' : 'The deposit', verb: 'is', it: 'it' }
}

export function cancelImpact(facts: CancelFacts): CancelImpact {
  const blocks: ImpactItem[] = []
  const touches: ImpactItem[] = []
  const leavesBehind: ImpactItem[] = []
  const item = (code: ImpactCode, message: string, refs: ImpactRef[], amount: MinorUnits | null = null): ImpactItem => ({ code, message, refs, amount })

  // B-OO-003 (order overview N3): a waiting order (PENDING_APPROVAL) is one of CANCEL_STATUSES, so it gets no STATE block; the
  // only open states left out of them shipped something (the words below).
  if (!CANCEL_STATUSES.includes(facts.status)) {
    const why = FINAL_STATUSES.includes(facts.status) ? said(`The order is ${facts.status}: it never changes.`, 'Questo ordine non cambia più.') : said(`The order is ${facts.status}: goods left, so it is no longer cancelled (a return or a credit note is the way back).`, 'Questo ordine non si annulla più: la merce è partita. La strada è un reso o una nota di credito.')
    blocks.push(item('STATE', why, []))
  }
  const drafts = facts.workOrders.filter((row) => row.status === 'DRAFT').map((row) => ({ type: 'WorkOrder', id: row.id, number: row.number }))
  if (drafts.length > 0) blocks.push(item('DRAFT_WORK_ORDERS', said(`Its draft work orders are cancelled first (${numbers(drafts)}), so none is released for a cancelled order.`, `Prima si annullano i suoi ordini di lavoro in bozza (${numbers(drafts)}), così nessuno parte per un ordine annullato.`), drafts))
  const preparing = facts.shipments.filter((row) => PREPARING.has(row.status)).map((row) => ({ type: 'Shipment', id: row.id, number: row.number }))
  if (preparing.length > 0) blocks.push(item('SHIPMENT_IN_PREPARATION', said(`Shipments being packed for it are cancelled first in the warehouse (${numbers(preparing)}).`, `Prima il magazzino annulla le spedizioni in preparazione (${numbers(preparing)}).`), preparing))
  const left = facts.shipments.filter((row) => LEFT.has(row.status)).map((row) => ({ type: 'Shipment', id: row.id, number: row.number }))
  if (left.length > 0 && CANCEL_STATUSES.includes(facts.status)) blocks.push(item('SHIPPED', said(`Goods left with ${numbers(left)}: a shipped order is not cancelled (a return is the way back).`, `La merce è partita con ${numbers(left)}: un ordine spedito non si annulla (la strada è un reso).`), left))
  // A deposit invoice bills the deposit (named below), and a credit note is what takes an invoice back: neither asks for money for
  // the goods. An invoice credited in full asks for nothing any more, so it holds the cancel no longer; one credited in part does.
  const goodsInvoices = facts.invoices.filter((row) => row.docType !== 'TD02' && row.docType !== 'TD04' && !row.creditedInFull)
  const draftInvoices = goodsInvoices.filter((row) => row.status === 'DRAFT').map((row) => ({ type: 'Invoice', id: row.id, number: row.number }))
  if (draftInvoices.length > 0) blocks.push(item('INVOICE_DRAFT', said(`Draft invoices of the order are removed first in Finance (${draftInvoices.length}).`, `Prima l’amministrazione toglie le fatture in bozza dell’ordine (${draftInvoices.length}).`), draftInvoices))
  const issued = goodsInvoices.filter((row) => row.status !== 'DRAFT').map((row) => ({ type: 'Invoice', id: row.id, number: row.number }))
  if (issued.length > 0) blocks.push(item('INVOICE_ISSUED', said(`Invoices of the order were issued (${numbers(issued)}): a fiscal document is never deleted; Finance credits each in full first.`, `Per l’ordine sono già uscite fatture (${numbers(issued)}): un documento fiscale non si cancella; prima l’amministrazione le storna tutte con una nota di credito.`), issued))

  // gh-s1-cancel-money (glitch hunt P0): only a request with nothing paid on it is "not paid yet"; one paid in part is named below.
  const openDeposits = facts.deposits.filter((row) => row.status === 'OPEN' && !((row.paid ?? 0) > 0))
  if (openDeposits.length > 0) {
    const asked = askedWords(openDeposits)
    touches.push(item('DEPOSITS_CANCELLED', `${asked.what} not paid yet ${asked.verb} cancelled with the order: the customer is no longer asked for ${asked.it}.`, openDeposits.map((row) => ({ type: 'DepositRequest', id: row.id, number: null })), total(openDeposits)))
  }
  const openSteps = facts.milestones.filter((row) => row.status === 'OPEN')
  if (openSteps.length > 0) touches.push(item('PAYMENT_STEPS_CANCELLED', `${openSteps.length} open step(s) of the payment schedule are cancelled.`, openSteps.map((row) => ({ type: 'SalesOrderMilestone', id: row.id, number: null })), total(openSteps)))

  const open = facts.workOrders.filter((row) => OPEN_WORK_ORDERS.has(row.status)).map((row) => ({ type: 'WorkOrder', id: row.id, number: row.number }))
  // owr-s1-s7-fx (no-stops S7): the cancel's own follow cancels a work order (nothing cut, or Scrap picked) or keeps what is cut (B-OP-012).
  if (open.length > 0) leavesBehind.push(item('WORK_ORDERS_OPEN', `Its open work orders (${numbers(open)}) follow the cancel: each is cancelled, or keeps what is already in the works for Production to decide.`, open))
  const made = facts.workOrders.filter((row) => MADE_WORK_ORDERS.has(row.status)).map((row) => ({ type: 'WorkOrder', id: row.id, number: row.number }))
  if (made.length > 0) leavesBehind.push(item('WORK_ORDERS_MADE', `Its work orders already made (${numbers(made)}) take no change: their garments stay; Production decides what becomes of them (stock).`, made))
  const cut = facts.workOrders.filter((row) => row.cutHides > 0)
  if (cut.length > 0) {
    const hides = cut.reduce((sum, row) => sum + row.cutHides, 0)
    leavesBehind.push(item('LEATHER_CUT', `Leather was already cut for it: ${hides} hide(s) on ${numbers(cut.map((row) => ({ type: 'WorkOrder', id: row.id, number: row.number })))}.`, cut.map((row) => ({ type: 'WorkOrder', id: row.id, number: row.number }))))
  }
  // gh-s1-cancel-words (F12): the system releases them (the work order's cancel, and the nightly clean-up of a cancelled order's lines).
  if (facts.reservations.length > 0) leavesBehind.push(item('STOCK_RESERVED', `${facts.reservations.length} reservation(s) of stock are released by the system: tonight, or when their work order is cancelled.`, facts.reservations.map((row) => ({ type: 'Reservation', id: row.id, number: null }))))
  if (facts.purchaseOrders.length > 0) {
    const refs = facts.purchaseOrders.map((row) => ({ type: 'PurchaseOrder', id: row.id, number: row.number }))
    leavesBehind.push(item('PURCHASE_ORDERS', `Planning counted on purchase orders for it (${numbers(refs)}): they stay open; the buyer decides.`, refs))
  }
  const paid = facts.deposits.filter((row) => row.status === 'PAID')
  const td02 = facts.invoices.filter((row) => row.docType === 'TD02' && row.status !== 'DRAFT').map((row) => ({ type: 'Invoice', id: row.id, number: row.number }))
  if (paid.length > 0) {
    const refs = [...paid.map((row) => ({ type: 'DepositRequest', id: row.id, number: null })), ...td02]
    const asked = askedWords(paid)
    leavesBehind.push(item('DEPOSIT_PAID', `${asked.what} ${asked.verb === 'is' ? 'was' : 'were'} paid${td02.length > 0 ? ` and invoiced (${numbers(td02)})` : ''}: ${asked.it} ${asked.verb === 'is' ? 'stays' : 'stay'}; a refund or a credit note is Finance's.`, refs, total(paid)))
  }
  // gh-s1-cancel-money: the cancel still cancels it (the customer is no longer asked for the rest); the money on it stays where it is,
  // as on a paid one (a TD02 may be issued for it) — Finance gives it back. The amount beside it: what is paid, not what was asked.
  const partPaid = facts.deposits.filter((row) => row.status === 'OPEN' && (row.paid ?? 0) > 0)
  if (partPaid.length > 0) {
    const invoiced = paid.length > 0 ? [] : td02
    const refs = [...partPaid.map((row) => ({ type: 'DepositRequest', id: row.id, number: null })), ...invoiced]
    const asked = askedWords(partPaid)
    leavesBehind.push(item('DEPOSIT_PART_PAID', `${asked.what} ${asked.verb === 'is' ? 'was' : 'were'} paid in part${invoiced.length > 0 ? ` and invoiced (${numbers(invoiced)})` : ''}: the rest is no longer asked; what is paid stays — a refund or a credit note is Finance's.`, refs, partPaid.reduce((sum, row) => sum + (row.paid ?? 0), 0)))
  }
  // A step paid through its own request is named with the request above (B-W2a-F2), not twice.
  const settled = facts.milestones.filter((row) => row.status === 'PAID' && row.kind !== 'DEPOSIT' && !row.depositRequestId)
  if (settled.length > 0) leavesBehind.push(item('PAYMENT_STEPS_PAID', `${settled.length} paid step(s) of the payment schedule stay paid: a refund is Finance's.`, settled.map((row) => ({ type: 'SalesOrderMilestone', id: row.id, number: null })), total(settled)))

  // gh-s1-cancel-words (F8) + gh-s1-cancel-requests: the customer's change requests that still wait are answered by the cancel.
  const asks = (facts.changeRequests ?? []).map((row) => ({ type: 'OrderChangeRequest', id: row.id, number: null }))
  if (asks.length > 0) leavesBehind.push(item('CHANGE_REQUESTS_OPEN', `${asks.length} change request(s) of the customer still wait: the cancel refuses them with its reason (a counter-offer still waiting is taken back).`, asks))
  return { cancellable: blocks.length === 0, blocks, touches, leavesBehind }
}

/** The blocks of the impact as the machine's missing words (orders.ts SalesOrderFacts.cancelBlocks). */
export const cancelBlocksOf = (impact: CancelImpact): string[] => impact.blocks.filter((block) => block.code !== 'STATE' && block.code !== 'DRAFT_WORK_ORDERS').map((block) => block.message)
