import type { Prisma } from '@nexus/factory-db'
import { can, reachesEveryParty } from '@nexus/factory-domain/core/permissions'
import { toUtcIso } from '@nexus/factory-domain/core/time'
import { addDays } from '@nexus/factory-domain/money/currency/rates'
import { asMoney } from '@nexus/factory-domain/money/marked'
import type { MatchStatus } from '@nexus/factory-domain/payables/match'
import { payableOf } from '@nexus/factory-domain/payables/proposal/rules'
import { needsSecondApproval } from '@nexus/factory-domain/payables/proposal/approvals'
import { PAYABLES_PAY } from '@nexus/factory-domain/payables/permissions'
import type { InvoiceStatus } from '@nexus/factory-domain/payables/rules'
import { claimsLeftOff } from '@nexus/factory-domain/payables/to-pay/claims'
import { byDueDay, toPayPartOf, toPayStateOf } from '@nexus/factory-domain/payables/to-pay/rules'
import { PAYMENTS_BANK_MATCH } from '@nexus/factory-domain/payments/bank/permissions'
import { isOwnReference } from '@nexus/factory-domain/payments/payments'
import { maskedIban } from '@nexus/factory-domain/purchasing/bank/rules'
import type { CommandCaller } from '../../../core/command'
import { actorOf } from '../../../core/context'
import { serverClock } from '../../../core/time'
import { payableAccountOf } from '../../purchasing/bank/store'
import { firstYesOf } from '../approve'
import { openCreditsOf, transferOf } from '../pay-with'
import { weekEnd } from '../invoices'
import { dayDate, dayOf, INVOICE_COLUMNS, officeOf, peopleNames, scopeOf, type InvoiceRow, type Reader } from '../store'
import { unacceptedOf } from '../views'
import { bankSaysOf, invoicesOfMatch, namesSupplierInvoice, type BankSays } from './bank-says'
import { claimsBeside, keptRows, keptView, wentOutOf, type ClaimBeside } from './claims'
import { dayToSay, groupToday } from '../../../core/today'
import { contradicted } from '../from-file/beside'

/**
 * GET /payables/to-pay (payables.view; amounts with the cost grain only): every open invoice of a supplier the person reaches, where it
 * stands and in which part of the list, with what it is for, how much it differs from its order, who said yes and the supplier's checked
 * account (covered: its whole number is read on the supplier, with the right to see it). And the last ones said paid.
 */

const MOST = 300
const PAID_SHOWN = 20
const PAID_DAYS = 60

/** The first line's words and the orders its lines name, per invoice. */
async function whatFor(db: Reader, ids: readonly string[]) {
  const out = new Map<string, { what: string | null; orders: { kind: 'PURCHASE' | 'SUBCONTRACT'; id: string; number: string }[] }>()
  if (ids.length === 0) return out
  const lines = await db.supplierInvoiceLine.findMany({ where: { invoiceId: { in: [...ids] } }, select: { invoiceId: true, description: true, purchaseOrderLineId: true, subcontractOrderId: true }, orderBy: [{ invoiceId: 'asc' }, { seq: 'asc' }] })
  const purchase = new Map((await db.purchaseOrderLine.findMany({ where: { id: { in: lines.flatMap((line) => (line.purchaseOrderLineId ? [line.purchaseOrderLineId] : [])) } }, select: { id: true, purchaseOrder: { select: { id: true, number: true } } } })).map((row) => [row.id, row.purchaseOrder]))
  const subcontract = new Map((await db.subcontractOrder.findMany({ where: { id: { in: lines.flatMap((line) => (line.subcontractOrderId ? [line.subcontractOrderId] : [])) } }, select: { id: true, number: true } })).map((row) => [row.id, row]))
  for (const line of lines) {
    const entry = out.get(line.invoiceId) ?? { what: line.description.slice(0, 160), orders: [] }
    const order = line.purchaseOrderLineId ? purchase.get(line.purchaseOrderLineId) : undefined
    const work = line.subcontractOrderId ? subcontract.get(line.subcontractOrderId) : undefined
    if (order && !entry.orders.some((known) => known.id === order.id)) entry.orders.push({ kind: 'PURCHASE', ...order })
    if (work && !entry.orders.some((known) => known.id === work.id)) entry.orders.push({ kind: 'SUBCONTRACT', ...work })
    out.set(line.invoiceId, entry)
  }
  return out
}

/** What the bank says of a row; `may`: this person says that it is this one (the payment and the bank's line, both rights over the whole company). */
function bankView(says: BankSays | undefined, context: ReturnType<typeof officeOf>, row: Pick<InvoiceRow, 'companyId'>, goesOut: number, claims: readonly ClaimBeside[]) {
  if (!says) return null
  const actor = actorOf(context)
  const may = can(actor, PAYABLES_PAY, { companyId: row.companyId }) && can(actor, PAYMENTS_BANK_MATCH, { companyId: row.companyId }) && reachesEveryParty(actor, PAYMENTS_BANK_MATCH, { companyId: row.companyId })
  return { matchId: says.matchId, lineId: says.lineId, day: says.day, amount: asMoney('cost', says.amount), accepted: says.accepted, fits: says.fits !== null, together: says.together.map((other) => other.number), less: says.fits === null && says.together.length === 0 ? claimsLeftOff(goesOut - says.amount, claims) : [], may }
}

export async function toPay(caller: CommandCaller, query: { readonly companyId?: string | undefined }) {
  const context = officeOf(caller)
  const now = serverClock.now()
  const base: Prisma.SupplierInvoiceWhereInput[] = [scopeOf(context), query.companyId ? { companyId: query.companyId } : {}]
  return caller.withClient(async (db) => {
    const days = await groupToday(db, now)
    const today = dayToSay(days, query.companyId)
    const open = await db.supplierInvoice.findMany({ where: { AND: [...base, { kind: 'INVOICE', status: { in: ['RECEIVED', 'APPROVED', 'DISPUTED'] } }] }, select: INVOICE_COLUMNS, orderBy: [{ dueDate: { sort: 'asc', nulls: 'last' } }, { id: 'asc' }], take: MOST + 1 })
    const shown = open.slice(0, MOST)
    const paid = await db.supplierInvoice.findMany({ where: { AND: [...base, { kind: 'INVOICE', status: 'PAID', paidOn: { gte: dayDate(addDays(today, -PAID_DAYS)) } }] }, select: INVOICE_COLUMNS, orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }], take: PAID_SHOWN })
    const credits = await db.supplierInvoice.count({ where: { AND: [...base, { kind: 'CREDIT_NOTE', status: { in: ['RECEIVED', 'APPROVED', 'DISPUTED'] } }] } })
    const ids = shown.map((row) => row.id)
    const what = await whatFor(db, [...ids, ...paid.map((row) => row.id)])
    const suppliers = new Map((await db.party.findMany({ where: { id: { in: [...new Set([...shown, ...paid].map((row) => row.partyId))] } }, select: { id: true, legalName: true } })).map((row) => [row.id, row.legalName]))
    const unaccepted = await unacceptedOf(db, ids)
    const differences = new Map((ids.length === 0 ? [] : await db.supplierInvoiceMatch.groupBy({ by: ['invoiceId'], where: { invoiceId: { in: ids }, withinTolerance: false, acceptedAt: null }, _sum: { differenceAmount: true } })).map((row) => [row.invoiceId, row._sum.differenceAmount ?? 0]))
    const lists = new Map((ids.length === 0 ? [] : await db.paymentProposalLine.findMany({ where: { supplierInvoiceId: { in: ids }, proposal: { status: { in: ['DRAFT', 'APPROVED'] } } }, select: { supplierInvoiceId: true, proposal: { select: { id: true, weekStart: true, status: true } } } })).map((row) => [row.supplierInvoiceId, { id: row.proposal.id, weekStart: dayOf(row.proposal.weekStart)!, approved: row.proposal.status === 'APPROVED' }]))
    const creditNotes = await openCreditsOf(db, ids)
    const bank = await bankSaysOf(db, shown, creditNotes)
    const claims = await claimsBeside(db, shown)
    const other = await contradicted(db, [...new Set([...shown, ...paid].map((row) => row.companyId))])
    const taxOfficeOf = (id: string) => {
      const says = other.get(id)
      return says ? { why: says.why, amount: asMoney('cost', says.now), currency: says.nowCurrency } : null
    }
    const kept = await keptRows(db, { AND: base })
    const lines = paid.length === 0 ? [] : await db.bankMatch.findMany({ where: { AND: [namesSupplierInvoice(paid.map((row) => row.id))], acceptedAt: { not: null }, reversedAt: null }, select: { supplierInvoiceId: true, moreSupplierInvoiceIds: true } })
    const byBank = new Set(lines.flatMap(invoicesOfMatch))
    // What really left the bank for the ones paid: the sum of their list, or the invoice less the credit notes settled with it.
    const byList = new Map((paid.length === 0 ? [] : await db.paymentProposalLine.findMany({ where: { supplierInvoiceId: { in: paid.map((row) => row.id) }, proposal: { status: 'PAID' } }, select: { supplierInvoiceId: true, amount: true } })).map((line) => [line.supplierInvoiceId, line.amount]))
    const left = await wentOutOf(db, paid)
    const wentOut = (row: InvoiceRow): number => byList.get(row.id) ?? left.get(row.id)!
    // The first of two yeses: only of the large ones that wait for one.
    const firstYes = new Map<string, string>()
    for (const row of shown.filter((entry) => entry.status === 'RECEIVED' && needsSecondApproval(entry.grossTotal, entry.currency))) {
      const { first, standing } = await firstYesOf(db, row)
      if (first && standing) firstYes.set(row.id, first.byId)
    }
    const people = await peopleNames(db, [...shown.map((row) => row.approvedById), ...firstYes.values()])
    const accounts = new Map<string, { id: string; masked: string; holder: string } | null>()
    for (const row of shown) {
      const key = `${row.partyId}|${row.currency}`
      if (accounts.has(key)) continue
      const account = await payableAccountOf(db, row.partyId, row.currency)
      accounts.set(key, account ? { id: account.id, masked: maskedIban(account.iban.slice(0, 2), account.iban.slice(-4)), holder: account.holder } : null)
    }
    const baseOf = (row: InvoiceRow) => ({
      id: row.id,
      companyId: row.companyId,
      supplier: { id: row.partyId, name: suppliers.get(row.partyId) ?? '?' },
      number: row.number,
      issueDate: dayOf(row.issueDate)!,
      // An old one has no line of its own: only its number and what was open of it.
      what: row.fromBefore ? null : (what.get(row.id)?.what ?? null),
      fromBefore: row.fromBefore,
      orders: what.get(row.id)?.orders ?? [],
      amount: asMoney('cost', payableOf(row)),
      currency: row.currency,
      dueDate: dayOf(row.dueDate),
      version: row.version,
    })
    const rows = shown
      .flatMap((row) => {
        const state = toPayStateOf({ status: row.status as InvoiceStatus, matchStatus: row.matchStatus as MatchStatus, unaccepted: unaccepted.get(row.id) ?? 0, firstYes: firstYes.has(row.id) })
        if (!state) return []
        const yes = row.approvedById ?? firstYes.get(row.id) ?? null
        return [
          {
            ...baseOf(row),
            state,
            part: toPayPartOf(state, dayOf(row.dueDate), weekEnd(days.of(row.companyId))),
            difference: asMoney('cost', state === 'DIFFERENT' ? (differences.get(row.id) ?? 0) : null),
            yes: yes ? { id: yes, name: people.get(yes) ?? null } : null,
            mine: row.createdById === context.actorId,
            account: accounts.get(`${row.partyId}|${row.currency}`) ?? null,
            taxOffice: taxOfficeOf(row.id),
            inList: lists.get(row.id) ?? null,
            creditNotes: (creditNotes.get(row.id) ?? []).map((credit) => ({ ...credit, amount: asMoney('cost', credit.amount) })),
            claims: (claims.get(row.id) ?? []).map((claim) => ({ id: claim.id, number: claim.number, status: claim.status, net: asMoney('cost', claim.net), gross: asMoney('cost', claim.gross), keep: claim.keep, creditHere: claim.creditHere })),
            transfer: asMoney('cost', transferOf(row, creditNotes.get(row.id) ?? [])),
            bankSays: bankView(bank.get(row.id), context, row, transferOf(row, creditNotes.get(row.id) ?? []), claims.get(row.id) ?? []),
          },
        ]
      })
      .sort(byDueDay)
    return {
      rows,
      kept: kept.map(keptView),
      paid: paid.map((row) => ({ ...baseOf(row), wentOut: asMoney('cost', wentOut(row)), paidOn: dayOf(row.paidOn)!, byBank: byBank.has(row.id), words: row.paymentRef !== null && isOwnReference(row.paymentRef) ? null : row.paymentRef, taxOffice: taxOfficeOf(row.id) })),
      credits,
      weekEnds: weekEnd(today),
      nextDue: rows.find((row) => row.part === 'LATER')?.dueDate ?? null,
      more: open.length > MOST,
      readAt: toUtcIso(now),
    }
  })
}
