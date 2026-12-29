import { inWords, DomainError, ValidationError } from '@nexus/factory-domain/core/errors'
import { refuseWhatStands, StandsOnItError } from '@nexus/factory-domain/core/take-back'
import { confirmBackHeld, confirmBackStops, CONFIRM_BACK_ACTION, printGoesToo, TAKE_BACK_CONFIRM, type ConfirmBackFacts } from '@nexus/factory-domain/sales/orders/confirm-back'
import { TAKE_BACK_PRINT } from '@nexus/factory-domain/production/print-start/take-back'
import { salesOrderMachine } from '@nexus/factory-domain/sales/orders/orders'
import { assertTransition } from '@nexus/factory-domain/state/machine'
import { ORDERS_MANAGE } from '@nexus/factory-domain/sales/orders/permissions'
import { customerRefOf } from '@nexus/factory-domain/sales/customer-numbers'
import { command, type CommandCaller, type CommandTools } from '../../../core/command'
import type { OfficeContext } from '../../../core/context'
import { sendEmail } from '../../../platform/email-out/outbound'
import { lockAll } from '../../payments/locks'
import { printStandsOf, takePrintBackInCommand } from '../../production/print-start/take-back'
import { officeContextOf } from '../orders/access'
import { officeOrder } from '../orders/moves'
import { cancelScheduleInCommand } from '../orders/schedule'
import { lockOrder, readOrder, readOrderFacts, type OrderRow, type Reader } from '../orders/store'

/**
 * TAKE BACK THE CONFIRM (orders.manage: who confirms takes back) — reached by "Undo" right after the press and by "Take back…" on the order
 * later. The order keeps its number, lines, files, people and teams and waits for our yes again (PENDING_APPROVAL; the database lets this one
 * move pass only while this command names its code). In the same command: a print nobody started yet goes back with it, its unpaid deposit asks
 * and payment steps are closed (the next yes makes them again: orders/confirmed-again.ts), an audit row, `sales_order.status_changed`.
 *
 *   the customer   told only if they were told it is confirmed: the portal's own notice says it waits for our yes again; one who had the
 *                  order's paper by mail gets a short mail. Undone in the first seconds, nobody hears anything.
 *   a reason       asked only then; it stays in the history.
 */
export const REASON_WORDS = Object.freeze({ en: 'The customer was told that this order is confirmed: write why it is taken back.', it: 'Il cliente sa già che questo ordine è confermato: scrivete perché lo annullate.' })

const PAID_LABEL = 'Deposit'

/** What stands on the order's confirm now (the read of the order and the command ask this one). */
export async function confirmBackFactsOf(db: Reader, order: Pick<OrderRow, 'id' | 'status' | 'quoteVersionId'>): Promise<ConfirmBackFacts> {
  const facts = await readOrderFacts(db, order)
  const requests = await db.depositRequest.findMany({ where: { OR: [{ orderId: order.id }, ...(order.quoteVersionId ? [{ quoteVersionId: order.quoteVersionId, orderId: null }] : [])] }, select: { id: true, status: true }, orderBy: { id: 'asc' } })
  const placed = requests.length > 0 ? await db.paymentAllocation.groupBy({ by: ['depositRequestId'], where: { depositRequestId: { in: requests.map((row) => row.id) } }, _sum: { amount: true } }) : []
  const paidOn = new Map(placed.map((row) => [row.depositRequestId, row._sum.amount ?? 0]))
  const { print, stands, workOrders } = await printStandsOf(db, order.id, 'ALL')
  const printed = new Set(workOrders.map((row) => row.id))
  return {
    status: order.status,
    print,
    printStands: stands,
    // A first piece is no part of a print: it is taken back, or cancelled, on its own.
    workOrders: facts.workOrders.filter((row) => row.releasedAt !== null && row.status !== 'CANCELLED' && !printed.has(row.id)).map((row) => ({ id: row.id, number: row.number })),
    paid: requests.filter((row) => row.status === 'PAID' || (paidOn.get(row.id) ?? 0) !== 0).map((row) => ({ id: row.id, label: PAID_LABEL })),
    invoices: await standingInvoicesOf(db, facts.invoices),
    shipments: facts.shipments.filter((row) => row.status !== 'CANCELLED').map((row) => ({ id: row.id, number: row.number })),
  }
}

/** Its invoices that still ask for money: a credit note never stands, nor an invoice that credit notes brought to nothing. */
async function standingInvoicesOf(db: Reader, invoices: readonly { readonly id: string; readonly number: string | null; readonly docType: string }[]) {
  const billed = invoices.filter((row) => row.docType !== CREDIT_NOTE)
  if (billed.length === 0) return []
  const totals = new Map((await db.invoice.findMany({ where: { id: { in: billed.map((row) => row.id) } }, select: { id: true, grossTotal: true } })).map((row) => [row.id, row.grossTotal]))
  const credits = await db.invoice.groupBy({ by: ['creditOfId'], where: { creditOfId: { in: billed.map((row) => row.id) }, docType: CREDIT_NOTE, status: { not: 'DRAFT' } }, _sum: { grossTotal: true } })
  const credited = new Map(credits.map((row) => [row.creditOfId, row._sum.grossTotal ?? 0]))
  return billed.filter((row) => !credited.has(row.id) || credited.get(row.id)! < (totals.get(row.id) ?? 0)).map((row) => ({ id: row.id, number: row.number }))
}
const CREDIT_NOTE = 'TD04'

/** Whether somebody outside heard the yes: the portal's notice, or the order's confirmation by mail since the last yes; and to whom the mail went. */
export async function toldOfConfirm(db: Reader, orderId: string): Promise<{ readonly portal: boolean; readonly mailedTo: readonly string[] }> {
  const last = await db.notification.findFirst({
    where: { recordType: 'SalesOrder', recordId: orderId, messageKey: { in: ['portal.order.confirmed', 'portal.order.waiting_again'] } },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    select: { messageKey: true },
  })
  const [sent, back] = [
    await db.auditLog.findFirst({ where: { recordType: 'SalesOrder', recordId: orderId, action: 'orders.sendConfirmation' }, orderBy: [{ at: 'desc' }, { id: 'desc' }], select: { at: true, after: true } }),
    await db.auditLog.findFirst({ where: { recordType: 'SalesOrder', recordId: orderId, action: CONFIRM_BACK_ACTION }, orderBy: [{ at: 'desc' }, { id: 'desc' }], select: { at: true } }),
  ]
  const to = sent && (!back || sent.at > back.at) ? (sent.after as { to?: unknown } | null)?.to : null
  return { portal: last?.messageKey === 'portal.order.confirmed', mailedTo: Array.isArray(to) ? to.filter((entry): entry is string => typeof entry === 'string') : [] }
}

export async function takeConfirmBack(caller: CommandCaller, orderId: string, body: { readonly version?: number | undefined; readonly reason?: string | null | undefined }, idempotencyKey?: string) {
  const context = officeContextOf(caller)
  const order = await officeOrder(caller, orderId, ORDERS_MANAGE)
  const { result } = await command(caller, { name: CONFIRM_BACK_ACTION, idempotencyKey, input: { orderId, ...body } }, (tools) => takeConfirmBackInCommand(tools, context, order, body))
  return result
}

async function takeConfirmBackInCommand(tools: CommandTools, context: OfficeContext, seen: OrderRow, body: { readonly version?: number | undefined; readonly reason?: string | null | undefined }) {
  const { tx, now } = tools
  // The deposits' money locks before the order's row: a payment takes them in this order too.
  const asked = await tx.depositRequest.findMany({ where: { orderId: seen.id, status: 'OPEN' }, select: { id: true } })
  await lockAll(tx, context, 'deposit', asked.map((row) => row.id))
  const locked = await lockOrder(tx, seen.id, body.version)
  const held = confirmBackHeld(locked.status)
  if (held) throw new StandsOnItError([], held)
  const order = (await readOrder(tx, seen.id))!
  const facts = await confirmBackFactsOf(tx, order)
  refuseWhatStands(confirmBackStops(facts))
  const told = await toldOfConfirm(tx, order.id)
  const reason = body.reason?.trim() || null
  if ((told.portal || told.mailedTo.length > 0) && reason === null) throw new ValidationError(REASON_WORDS.en, [{ path: 'body/reason', ...inWords(REASON_WORDS.en, REASON_WORDS.it) }], REASON_WORDS.it)

  const printTakenBack = printGoesToo(facts)
  if (printTakenBack) await takePrintBackInCommand(tools, context, order.id, { reason, withConfirm: true })
  // Its work orders were released by hand and cancelled since: nothing of the work stands, so the start of the work goes back too.
  else if (order.status === 'IN_PRODUCTION') {
    assertTransition(salesOrderMachine, 'IN_PRODUCTION', 'CONFIRMED', { printTakenBack: true })
    await tx.$queryRaw`SELECT "factory_override_allow"(ARRAY[${TAKE_BACK_PRINT}]::text[], ${reason && reason.length >= 3 ? reason : 'The confirm was taken back.'}) AS ok`
    await tx.salesOrder.update({ where: { id: order.id }, data: { status: 'CONFIRMED', updatedAt: now }, select: { id: true } })
  }

  await tx.$queryRaw`SELECT "factory_override_allow"(ARRAY[${TAKE_BACK_CONFIRM}]::text[], ${reason && reason.length >= 3 ? reason : 'The confirm was taken back.'}) AS ok`
  await tx.salesOrder.update({ where: { id: order.id }, data: { status: 'PENDING_APPROVAL', updatedAt: now, version: { increment: 1 } }, select: { id: true } })
  const closed = await closeMoneyPlan(tools, order)
  const mailed = told.mailedTo.length > 0 ? await mailWaitsAgain(tools, context, order, told.mailedTo, closed.depositRequestIds.length > 0) : null
  tools.audit({
    action: CONFIRM_BACK_ACTION,
    recordType: 'SalesOrder',
    recordId: order.id,
    companyId: order.companyId,
    before: { status: locked.status },
    after: { status: 'PENDING_APPROVAL', closed, printTakenBack, told: told.portal || told.mailedTo.length > 0, ...(mailed === null ? {} : { mailed }) },
    ...(reason ? { reason } : {}),
  })
  tools.emit({ type: 'sales_order.status_changed', subject: order.id, companyId: order.companyId, payload: { orderId: order.id, number: order.number, from: locked.status, to: 'PENDING_APPROVAL', by: 'person', partyId: order.partyId } })
  return { orderId: order.id, number: order.number, printTakenBack, mailed }
}

/** The unpaid deposit asks and payment steps closed with the confirm; the audit names them, the next yes makes them again. */
async function closeMoneyPlan(tools: CommandTools, order: OrderRow) {
  const { tx, now } = tools
  const note = 'The confirm was taken back: asked again with the next yes.'
  const requests = await tx.depositRequest.findMany({ where: { orderId: order.id, status: 'OPEN' }, select: { id: true }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] })
  const steps = await tx.salesOrderMilestone.findMany({ where: { orderId: order.id, status: 'OPEN' }, select: { kind: true, depositRequestId: true } })
  const later = new Set(steps.flatMap((step) => (step.kind === 'BEFORE_SHIPPING' && step.depositRequestId ? [step.depositRequestId] : [])))
  for (const request of requests) {
    await tx.depositRequest.update({ where: { id: request.id }, data: { status: 'CANCELLED', statusNote: note, updatedAt: now, version: { increment: 1 } }, select: { id: true } })
    tools.audit({ action: 'orders.cancelDeposit', recordType: 'DepositRequest', recordId: request.id, companyId: order.companyId, before: { status: 'OPEN' }, after: { status: 'CANCELLED', orderId: order.id }, reason: note })
  }
  const milestoneIds = await cancelScheduleInCommand(tools, order, 'the confirm was taken back', note)
  return { milestoneIds, depositRequestIds: requests.map((row) => row.id), depositRequestId: requests.find((row) => !later.has(row.id))?.id ?? null }
}

const MAIL = Object.freeze({
  en: (number: string, money: boolean) => ({ subject: `Your order ${number}: not confirmed yet`, body: `Your order ${number} is waiting for our yes again. The confirmation we sent you does not count for now.${money ? ' Please do not pay the deposit yet.' : ''} You hear from us as soon as it is confirmed.` }),
  it: (number: string, money: boolean) => ({ subject: `Il vostro ordine ${number}: non ancora confermato`, body: `Il vostro ordine ${number} è di nuovo in attesa della nostra conferma. La conferma che vi abbiamo mandato per ora non vale.${money ? ' Vi preghiamo di non pagare ancora l’acconto.' : ''} Vi scriviamo appena è confermato.` }),
})

/** The short mail to the addresses that had the order's paper; false: no mail can go now (the person tells the customer). */
async function mailWaitsAgain(tools: CommandTools, context: OfficeContext, order: OrderRow, to: readonly string[], money: boolean): Promise<boolean> {
  const sender = await tools.tx.user.findUnique({ where: { id: context.actorId }, select: { id: true, displayName: true, email: true } })
  if (!sender) return false
  const locale = order.language === 'en' ? 'en' : 'it'
  const mail = MAIL[locale](customerRefOf('ORDER', order.customerSeq) ?? '', money)
  try {
    await sendEmail(tools, { record: { type: 'SalesOrder', id: order.id }, sender: { userId: sender.id, name: sender.displayName, email: sender.email }, to: [...to], subject: mail.subject.replace('  ', ' '), body: mail.body.replace('  ', ' '), locale })
    return true
  } catch (error) {
    if (error instanceof DomainError) return false
    throw error
  }
}

