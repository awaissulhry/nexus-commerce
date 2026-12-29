import type { Prisma } from '@nexus/factory-db'
import { DEPOSIT_INVOICE_WAIT_MINUTES, ownInvoicesDue } from '@nexus/factory-domain/invoicing/deposit'
import { depositInvoiceDeadline, type HeldProblem } from '@nexus/factory-domain/invoicing/deposit-waits'
import type { CommandTx } from '../../core/command'
import type { GroupToday } from '../../core/today'
import { companiesAbroad } from '../invoicing/abroad'
import { orderVatOf } from '../invoicing/order-vat/facts'
import { depositPlacesOf } from './deposit-waiting'

/**
 * The paid deposits whose own invoice is due and not made. One read for everybody who says it: the page Invoices (invoicing/work), the page
 * Today (insights/sources/invoicing.ts), the order, and the worker that asks again (invoicing/presses/sweep.ts). It reads the money itself, not
 * the history: a deposit leaves it in the moment its invoice stands, whoever made it. Read only.
 *
 * Not in it: money whose ten minutes are not over (nobody has refused it yet), and one with a draft (the draft waits, and is said as that).
 */
const LATE_MS = (DEPOSIT_INVOICE_WAIT_MINUTES + 5) * 60_000

export interface DepositWaits {
  readonly depositRequestId: string
  readonly companyId: string
  readonly partyId: string
  readonly order: { readonly id: string; readonly number: string } | null
  readonly currency: string
  readonly amount: number
  /** The day the oldest of this money came: the days of the law count from it. */
  readonly paidOn: string
  readonly until: string
  readonly daysLeft: number
  readonly state: ReturnType<typeof depositInvoiceDeadline>['state']
  /** Why the last try was refused; empty: nobody has tried yet, or an older refusal kept only its sentence. */
  readonly problems: readonly HeldProblem[]
  readonly refused: boolean
  /** The order says VAT 0 and nothing proves it: a person's word first (invoicing/order-vat), the worker does not make it. */
  readonly vatFirst: boolean
}

const problemsOf = (after: Prisma.JsonValue): readonly HeldProblem[] => {
  const row = after as { problems?: HeldProblem[]; reason?: string } | null
  return row?.problems ?? (row?.reason ? [{ code: 'OTHER', path: '', message: row.reason }] : [])
}

/** The refusals of a deposit's own invoice for these payments, the newest first. */
export async function heldInvoicesOf(db: CommandTx, depositRequestId: string, paymentIds: readonly string[]): Promise<{ readonly paymentId: string; readonly problems: readonly HeldProblem[] }[]> {
  const rows = await db.auditLog.findMany({ where: { recordType: 'DepositRequest', recordId: depositRequestId, action: { endsWith: 'DepositInvoiceHeld' } }, select: { after: true }, orderBy: [{ at: 'desc' }, { id: 'desc' }] })
  return rows.flatMap((row) => {
    const paymentId = (row.after as { paymentId?: string } | null)?.paymentId
    return paymentId && paymentIds.includes(paymentId) ? [{ paymentId, problems: problemsOf(row.after) }] : []
  })
}

/** `where`: which deposits the reader may see. */
export async function depositsThatWait(db: CommandTx, where: Prisma.DepositRequestWhereInput, days: GroupToday, now: Date): Promise<DepositWaits[]> {
  const wanted: Prisma.DepositRequestWhereInput = { AND: [where, { fiscalDocument: 'TD02', status: { in: ['OPEN', 'PAID'] } }] }
  // First by the sums alone: what was paid and is on no invoice of the deposit. Nearly every deposit leaves here.
  const paid = await db.paymentAllocation.groupBy({ by: ['depositRequestId'], where: { depositRequest: wanted }, _sum: { amount: true } })
  const ids = paid.flatMap((row) => (row.depositRequestId && (row._sum.amount ?? 0) > 0 ? [row.depositRequestId] : []))
  if (ids.length === 0) return []
  const own = await db.invoice.findMany({ where: { depositRequestId: { in: ids }, docType: 'TD02' }, select: { depositRequestId: true, status: true, grossTotal: true, credits: { where: { docType: 'TD04', status: { not: 'DRAFT' } }, select: { grossTotal: true } } } })
  const drafted = new Set(own.filter((row) => row.status === 'DRAFT').map((row) => row.depositRequestId))
  const invoiced = new Map<string, number>()
  for (const row of own) if (row.status !== 'DRAFT') invoiced.set(row.depositRequestId!, (invoiced.get(row.depositRequestId!) ?? 0) + row.grossTotal - row.credits.reduce((sum, credit) => sum + credit.grossTotal, 0))
  const open = paid.flatMap((row) => (row.depositRequestId && !drafted.has(row.depositRequestId) && (row._sum.amount ?? 0) > (invoiced.get(row.depositRequestId) ?? 0) ? [row.depositRequestId] : []))
  if (open.length === 0) return []

  const requests = await db.depositRequest.findMany({ where: { id: { in: open } }, select: { id: true, companyId: true, partyId: true, currency: true, order: { select: { id: true, number: true } } }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] })
  const abroad = await companiesAbroad(db, requests.map((request) => request.companyId))
  const waits: DepositWaits[] = []
  for (const request of requests) {
    if (abroad.has(request.companyId)) continue
    const due = ownInvoicesDue(await depositPlacesOf(db, request.id))
    if (due.length === 0) continue
    const held = await heldInvoicesOf(db, request.id, due.map((money) => money.paymentId))
    const money = due.filter((entry) => now.getTime() - entry.writtenAt.getTime() >= LATE_MS || held.some((row) => row.paymentId === entry.paymentId))
    if (money.length === 0) continue
    const paidOn = money.map((entry) => entry.paidOn).sort()[0]!
    const { dueBy, daysLeft, state } = depositInvoiceDeadline(paidOn, days.of(request.companyId))
    waits.push({
      depositRequestId: request.id,
      companyId: request.companyId,
      partyId: request.partyId,
      order: request.order,
      currency: request.currency,
      amount: money.reduce((sum, entry) => sum + entry.amount, 0),
      paidOn,
      until: dueBy,
      daysLeft,
      state,
      problems: held[0]?.problems ?? [],
      refused: held.length > 0,
      vatFirst: request.order !== null && ((await orderVatOf(db, request.order.id, now))?.words ?? null) !== null,
    })
  }
  return waits.sort((a, b) => a.daysLeft - b.daysLeft || a.depositRequestId.localeCompare(b.depositRequestId))
}
