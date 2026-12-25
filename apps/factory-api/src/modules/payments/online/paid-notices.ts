import type { FastifyInstance, FastifyRequest } from 'fastify'
import { besideTransaction } from '@nexus/factory-db'
import { heldGrains } from '@nexus/factory-domain/auth/grains/grains'
import { DomainError, ForbiddenError, InvalidStateError, NotFoundError, ValidationError } from '@nexus/factory-domain/core/errors'
import { newId } from '@nexus/factory-domain/core/ids'
import { can } from '@nexus/factory-domain/core/permissions'
import { businessDate, type BusinessDate } from '@nexus/factory-domain/core/time'
import { markMoney } from '@nexus/factory-domain/money/marked'
import { PAID_WORDS, paidRefusal, type PaidRefusal } from '@nexus/factory-domain/payments/online/paid-notices'
import { PORTAL_PAYMENTS_VIEW } from '@nexus/factory-domain/payments/online/permissions'
import { customerNumberOf } from '@nexus/factory-domain/sales/customer-numbers'
import { PORTAL_PAYMENTS_NOTIFY } from '@nexus/factory-domain/sales/portal-orders/permissions'
import type { CommandTx } from '../../../core/command'
import { actorOf, requireContext } from '../../../core/context'
import { officeAuthOf } from '../../../platform/auth/sessions/office-auth'
import { portalSessionOf, type PortalSession } from '../../../platform/auth/portal/authenticator'
import { systemCallerOf } from '../../../platform/files/files'
import { asPerson } from '../../../platform/portal/tasks/as-person'
import { commandOn } from '../../../platform/portal/tasks/clock'
import { accountOf, keptPaperOf, type KeptPaper } from '../../invoicing/paper-kept'
import { openInvoices } from '../../receivables/store'
import { companyBankDetails, transferReferencesOf } from '../../sales/deposits/deposits'
import type { Reader } from './store'
import { companyDay } from '../../../core/zones'

/**
 * Paying the factory by bank transfer, from the customer's side: where to pay each open paper, and "I paid it".
 *
 *   payFactsOf   for each open invoice or deposit: the customer's own orders it is of, the account and the words of the transfer, and what
 *                the customer said of it. The account is the one the paper itself says (invoicing/paper-kept accountOf: as kept at its issue,
 *                or the one its terms name), a deposit's the company's; read in the tenant's scope, the partner role reads no account.
 *   POST /portal/payments/notices            {items}: one press for all the papers ticked, each with everything still open on it, all of
 *                                            them or none. One notice each (PaymentNotice, OPEN) on the paper's order; nothing owed changes.
 *   POST /portal/payments/notices/take-back  {noticeIds}: while the factory did not answer (TAKEN_BACK); pressed twice, the same.
 *
 * An invoice needs the right to see what the organisation owes (portal.payments.view: Finance, the Admin); a deposit is told by whoever may
 * tell (portal.payments.notify: the Buyer too). Another customer's paper reads as one that is not there.
 */

type Locale = 'it' | 'en'

export interface PayFacts {
  /** The order the notice stands on (the invoice's own, else the first of its lines'); null: of no order. */
  readonly orderId: string | null
  readonly orders: readonly { readonly id: string; readonly words: { readonly it: string; readonly en: string } }[]
  readonly bank: KeptPaper['bank']
  readonly reference: string
  /** What the customer said of it and the factory did not answer yet (it can be taken back until then). */
  readonly told: { readonly noticeId: string; readonly paidOn: BusinessDate } | null
}

interface Asked {
  readonly companyId: string
  readonly partyId: string
  readonly invoiceIds: readonly string[]
  readonly deposits: readonly { readonly id: string; readonly orderId: string | null }[]
}

type Orders = ReadonlyMap<string, { readonly id: string; readonly customerSeq: number | null; readonly customerRef: string | null }>
const ordersOf = async (db: Reader | CommandTx, partyId: string, ids: readonly string[]): Promise<Orders> =>
  new Map(ids.length === 0 ? [] : (await db.salesOrder.findMany({ where: { id: { in: [...new Set(ids)] }, partyId }, select: { id: true, customerSeq: true, customerRef: true } })).map((row) => [row.id, row]))

/** An order as its customer names it: its PO, else "Your order 12", the words of every other page; never the factory's number. */
function ownWords(order: { readonly customerSeq: number | null; readonly customerRef: string | null }): { it: string; en: string } | null {
  const own = order.customerRef?.trim()
  return own ? { it: own, en: own } : (customerNumberOf('ORDER', order.customerSeq)?.words ?? null)
}

export async function payFactsOf(db: Reader | CommandTx, asked: Asked): Promise<ReadonlyMap<string, PayFacts>> {
  const { companyId, partyId } = asked
  const invoices =
    asked.invoiceIds.length === 0
      ? []
      : await db.invoice.findMany({
          where: { id: { in: [...asked.invoiceIds] }, companyId, buyerPartyId: partyId },
          select: { id: true, companyId: true, number: true, paymentTerms: true, paperKept: true, salesOrderId: true, lines: { select: { salesOrderLine: { select: { orderId: true } } }, orderBy: { seq: 'asc' } } },
        })
  const ofInvoice = new Map(invoices.map((row) => [row.id, [...new Set([...(row.salesOrderId ? [row.salesOrderId] : []), ...row.lines.flatMap((line) => (line.salesOrderLine ? [line.salesOrderLine.orderId] : []))])]]))
  const orders = await ordersOf(db, partyId, [...[...ofInvoice.values()].flat(), ...asked.deposits.flatMap((row) => (row.orderId ? [row.orderId] : []))])
  // What the customer said and the factory did not answer yet: on the paper itself, or on its order as a whole (its Money tab: "the rest").
  // Once the factory recorded a payment, what is still open on the paper is owed again.
  const notices =
    orders.size === 0
      ? []
      : await db.paymentNotice.findMany({
          where: { partyId, salesOrderId: { in: [...orders.keys()] }, state: 'OPEN' },
          select: { id: true, salesOrderId: true, invoiceId: true, depositRequestId: true, milestoneId: true, paidOn: true, amount: true },
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        })
  const wholeOf = await wholeNotices(db, { companyId, partyId }, notices)
  const toldBy = (mine: (row: (typeof notices)[number]) => boolean): PayFacts['told'] => {
    const row = notices.find(mine)
    return row ? { noticeId: row.id, paidOn: businessDate(row.paidOn, 'UTC') } : null
  }
  const known = (ids: readonly string[]) => ids.flatMap((id) => (orders.has(id) ? [orders.get(id)!] : []))
  const named = (rows: ReturnType<typeof known>): PayFacts['orders'] => rows.flatMap((row) => { const words = ownWords(row); return words ? [{ id: row.id, words }] : [] })
  const facts = new Map<string, PayFacts>()
  for (const row of invoices) {
    const rows = known(ofInvoice.get(row.id) ?? [])
    const ids = new Set(rows.map((order) => order.id))
    facts.set(row.id, {
      orderId: rows[0]?.id ?? null,
      orders: named(rows),
      bank: await accountOf(db as Reader, row, keptPaperOf(row.paperKept)),
      reference: row.number ?? '',
      told: toldBy((one) => one.invoiceId === row.id || (ids.has(one.salesOrderId) && wholeOf.has(one.id))),
    })
  }
  const account = asked.deposits.length === 0 ? null : await companyBankDetails(db as Reader, companyId)
  const references = await transferReferencesOf(db, asked.deposits.map((row) => row.id))
  for (const row of asked.deposits) {
    const rows = known(row.orderId ? [row.orderId] : [])
    facts.set(row.id, {
      orderId: rows[0]?.id ?? null,
      orders: named(rows),
      bank: account,
      reference: references.get(row.id) ?? '',
      told: toldBy((one) => one.depositRequestId === row.id),
    })
  }
  return facts
}

/**
 * The notices on an order as a whole ("the rest", its Money tab) that pay all its open invoices: only those are said of each invoice. One that
 * pays a part names none of them, and hides none: which one was meant, nobody wrote.
 */
async function wholeNotices(db: Reader | CommandTx, scope: { readonly companyId: string; readonly partyId: string }, notices: readonly { readonly id: string; readonly salesOrderId: string; readonly invoiceId: string | null; readonly depositRequestId: string | null; readonly milestoneId: string | null; readonly amount: number }[]): Promise<ReadonlySet<string>> {
  const whole = notices.filter((one) => one.invoiceId === null && one.depositRequestId === null && one.milestoneId === null)
  if (whole.length === 0) return new Set()
  const papers = (await openInvoices(db as Reader, scope)).filter((row) => row.docType !== 'TD05')
  const orderIds = [...new Set(whole.map((one) => one.salesOrderId))]
  const lines = papers.length === 0 ? [] : await db.invoice.findMany({ where: { id: { in: papers.map((row) => row.id) }, OR: [{ salesOrderId: { in: orderIds } }, { lines: { some: { salesOrderLine: { orderId: { in: orderIds } } } } }] }, select: { id: true, salesOrderId: true, lines: { where: { salesOrderLine: { orderId: { in: orderIds } } }, select: { salesOrderLine: { select: { orderId: true } } } } } })
  const openOfOrder = (orderId: string): number => {
    const mine = new Set(lines.filter((row) => row.salesOrderId === orderId || row.lines.some((line) => line.salesOrderLine?.orderId === orderId)).map((row) => row.id))
    return papers.filter((row) => mine.has(row.id)).reduce((sum, row) => sum + row.instalments.reduce((part, entry) => part + entry.open, 0), 0)
  }
  return new Set(whole.filter((one) => one.amount >= openOfOrder(one.salesOrderId)).map((one) => one.id))
}

/** One customer's notices are made one after the other, whichever page they come from: the second press reads the first's. */
export const lockPaidNotices = (tx: CommandTx, partyId: string): Promise<unknown> => tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`factory.paid-notices|${partyId}`}::text))`

const localeOf = (session: PortalSession): Locale => (session.person.locale === 'en' ? 'en' : 'it')

/** Whether this person may tell the factory that it paid (the open items say it, so no button promises more). */
export function mayTellPaid(request: FastifyRequest, session: PortalSession): boolean {
  const actor = actorOf(requireContext(request))
  return !session.preview && can(actor, PORTAL_PAYMENTS_NOTIFY, { companyId: session.company.id, partyId: session.partyId }) && heldGrains(actor).has('price')
}

function teller(request: FastifyRequest): { readonly session: PortalSession; readonly locale: Locale } {
  const session = portalSessionOf(request)
  const locale = localeOf(session)
  if (session.preview) throw new ForbiddenError(PAID_WORDS.PREVIEW[locale])
  if (!heldGrains(actorOf(requireContext(request))).has('price')) throw new ForbiddenError(PAID_WORDS.NO_PRICES[locale])
  if (!mayTellPaid(request, session)) throw new ForbiddenError()
  return { session, locale }
}

export type PaidItem = { readonly invoiceId: string } | { readonly depositRequestId: string }
const idOf = (item: PaidItem): string => ('invoiceId' in item ? item.invoiceId : item.depositRequestId)

/** What is still open on each of these papers, now: the notice names all of it. */
async function openOf(db: Reader | CommandTx, scope: { readonly companyId: string; readonly partyId: string }, items: readonly PaidItem[], today: BusinessDate) {
  const invoiceIds = items.flatMap((item) => ('invoiceId' in item ? [item.invoiceId] : []))
  const depositIds = items.flatMap((item) => ('depositRequestId' in item ? [item.depositRequestId] : []))
  const open = new Map<string, { readonly amount: number; readonly currency: string; readonly orderId: string | null }>()
  if (invoiceIds.length > 0) for (const row of await openInvoices(db as Reader, { ...scope, asOf: today, invoiceIds })) if (row.docType !== 'TD05') open.set(row.id, { amount: row.instalments.reduce((sum, entry) => sum + entry.open, 0), currency: row.currency, orderId: null })
  if (depositIds.length > 0) {
    for (const row of await db.depositRequest.findMany({ where: { id: { in: depositIds }, ...scope, status: 'OPEN' }, select: { id: true, amount: true, currency: true, orderId: true } })) {
      const placed = (await db.paymentAllocation.aggregate({ where: { depositRequestId: row.id }, _sum: { amount: true } }))._sum.amount ?? 0
      if (row.amount > placed) open.set(row.id, { amount: row.amount - placed, currency: row.currency, orderId: row.orderId })
    }
  }
  return open
}

/** POST /portal/payments/notices */
export async function tellPaid(app: FastifyInstance, request: FastifyRequest, body: { readonly items: readonly PaidItem[]; readonly paidOn?: BusinessDate | undefined }, idempotencyKey?: string) {
  const { session, locale } = teller(request)
  const system = systemCallerOf(request)(session.tenantId)
  const today = await system.withClient((db) => companyDay(db, session.company.id, officeAuthOf(app).clock.now()))
  const paidOn = body.paidOn ?? today
  if (paidOn > today) throw new ValidationError(PAID_WORDS.FUTURE[locale], [{ path: 'body/paidOn', message: PAID_WORDS.FUTURE[locale] }])
  if (new Set(body.items.map(idOf)).size !== body.items.length) throw new ValidationError(PAID_WORDS.TWICE[locale], [{ path: 'body/items', message: PAID_WORDS.TWICE[locale] }])
  const scope = { companyId: session.company.id, partyId: session.partyId }
  // Who may not read what the organisation owes cannot find out by telling: an invoice is then as one that is not there.
  const readsInvoices = can(actorOf(requireContext(request)), PORTAL_PAYMENTS_VIEW, scope)
  const { result } = await commandOn(app, request, { name: 'portalPayments.tellPaid', idempotencyKey, input: { items: body.items, paidOn } }, async (tools) => {
    // Two people of one customer press at the same moment: one after the other, and the second reads the first's notice. Everything is
    // checked in here: the same press sent again answers from its receipt, before any of it.
    await lockPaidNotices(tools.tx, session.partyId)
    // The account is the tenant's to read, not the customer's role's: beside this transaction, which holds the lock.
    const { open, facts } = await besideTransaction(() => system.withClient(async (db) => {
      const found = await openOf(db, scope, readsInvoices ? body.items : body.items.filter((item) => 'depositRequestId' in item), today)
      return {
        open: found,
        facts: await payFactsOf(db, { ...scope, invoiceIds: body.items.flatMap((item) => ('invoiceId' in item && found.has(item.invoiceId) ? [item.invoiceId] : [])), deposits: body.items.flatMap((item) => ('depositRequestId' in item && found.has(item.depositRequestId) ? [{ id: item.depositRequestId, orderId: found.get(item.depositRequestId)!.orderId }] : [])) }),
      }
    }))
    const issues = body.items.flatMap((item, index): { path: string; code: PaidRefusal; message: string }[] => {
      const paper = facts.get(idOf(item))
      const code = paidRefusal(paper ? { orderId: paper.orderId, told: paper.told !== null } : undefined)
      return code ? [{ path: `body/items/${index}`, code, message: PAID_WORDS[code][locale] }] : []
    })
    if (issues.length > 0) {
      if (issues.every((issue) => issue.code === 'NOT_FOUND')) throw new NotFoundError(PAID_WORDS.NOT_FOUND[locale])
      throw new DomainError('conflict', issues.find((issue) => issue.code !== 'NOT_FOUND')!.message, issues.map(({ path, message }) => ({ path, message })))
    }
    const rows = body.items.map((item) => ({ ...open.get(idOf(item))!, id: newId(), item, order: facts.get(idOf(item))!.orderId! }))
    for (const row of rows) {
      await tools.tx.paymentNotice.create({
        data: {
          id: row.id,
          companyId: scope.companyId,
          partyId: scope.partyId,
          salesOrderId: row.order,
          invoiceId: 'invoiceId' in row.item ? row.item.invoiceId : null,
          depositRequestId: 'depositRequestId' in row.item ? row.item.depositRequestId : null,
          amount: row.amount,
          currency: row.currency,
          paidOn: new Date(`${paidOn}T00:00:00.000Z`),
          createdById: session.userId,
          createdAt: tools.now,
          updatedAt: tools.now,
        },
        select: { id: true },
      })
      tools.audit({ action: 'portalPayments.tellPaid', recordType: 'SalesOrder', recordId: row.order, companyId: scope.companyId, after: { noticeId: row.id, ...row.item, amount: markMoney('price', row.amount), paidOn } })
      tools.emit({ type: 'payment_notice.sent', subject: row.order, companyId: scope.companyId, payload: { noticeId: row.id, salesOrderId: row.order, partyId: scope.partyId } })
    }
    return { noticeIds: rows.map((row) => row.id) }
  })
  return { noticeIds: result.noticeIds, paidOn }
}

/** A colleague took them back in the same moment: nothing is left to write, and it is the same answer. */
class BackAlready extends Error {}

/** POST /portal/payments/notices/take-back */
export async function takePaidBack(app: FastifyInstance, request: FastifyRequest, noticeIds: readonly string[], idempotencyKey?: string) {
  const { session, locale } = teller(request)
  const own = await request.withClient((client) => client.paymentNotice.findMany({ where: { id: { in: [...noticeIds] }, companyId: session.company.id }, select: { id: true, partyId: true, invoiceId: true, state: true } }))
  const readsInvoices = can(actorOf(requireContext(request)), PORTAL_PAYMENTS_VIEW, { companyId: session.company.id, partyId: session.partyId })
  const mine = own.filter((row) => row.partyId === session.partyId && (row.invoiceId === null || readsInvoices))
  if (mine.length !== new Set(noticeIds).size) throw new NotFoundError(PAID_WORDS.NOT_FOUND[locale])
  // Pressed twice, the same: they are taken back already.
  if (mine.every((row) => row.state === 'TAKEN_BACK')) return { takenBack: mine.map((row) => row.id) }
  // The notice's end is written by the tenant's system as this person's own act (the partner role only makes notices).
  const act = asPerson(request, { tenantId: session.tenantId, companyId: session.company.id, partyId: session.partyId, userId: session.userId })
  const { result } = await commandOn(app, act.caller, { name: 'portalPayments.takePaidBack', idempotencyKey, input: { noticeIds: [...noticeIds].sort(), sessionId: session.id } }, async (tools) => {
    const rows = await tools.tx.$queryRaw<{ id: string; state: string; salesOrderId: string; companyId: string }[]>`SELECT id::text AS id, state::text AS state, "salesOrderId"::text AS "salesOrderId", "companyId"::text AS "companyId" FROM "PaymentNotice" WHERE id = ANY(${[...noticeIds]}::uuid[]) AND "partyId" = ${session.partyId}::uuid ORDER BY id FOR UPDATE`
    if (rows.some((row) => row.state !== 'OPEN' && row.state !== 'TAKEN_BACK')) throw new InvalidStateError(PAID_WORDS.ANSWERED[locale])
    const waiting = rows.filter((one) => one.state === 'OPEN')
    if (waiting.length === 0) throw new BackAlready()
    for (const row of waiting) {
      await tools.tx.paymentNotice.update({ where: { id: row.id }, data: { state: 'TAKEN_BACK', takenBackAt: tools.now, takenBackById: session.userId, version: { increment: 1 } }, select: { id: true } })
      tools.audit({ action: 'portalPayments.takePaidBack', recordType: 'SalesOrder', recordId: row.salesOrderId, companyId: row.companyId, before: { noticeId: row.id, state: 'OPEN' }, after: { noticeId: row.id, state: 'TAKEN_BACK' }, as: act.as })
      tools.emit({ type: 'payment_notice.taken_back', subject: row.salesOrderId, companyId: row.companyId, payload: { noticeId: row.id, salesOrderId: row.salesOrderId, partyId: session.partyId } })
    }
    return { takenBack: rows.map((row) => row.id) }
  }).catch((error: unknown) => {
    if (error instanceof BackAlready) return { result: { takenBack: [...noticeIds] } }
    throw error
  })
  return { takenBack: result.takenBack }
}
