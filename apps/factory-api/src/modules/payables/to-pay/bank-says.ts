import type { Prisma } from '@nexus/factory-db'
import { payableOf } from '@nexus/factory-domain/payables/proposal/rules'
import { asksTogether, bankFits } from '@nexus/factory-domain/payables/to-pay/rules'
import { serverClock } from '../../../core/time'
import { openCreditsOf, transferOf } from '../pay-with'
import type { Reader } from '../store'
import { wentOutFor } from './claims'
import { groupToday } from '../../../core/today'

/**
 * What the bank says of supplier invoices that are still open here: a movement out that a person accepted for one, or that the matching found
 * for it (by its number, or its amount and whose account it went to; an equal amount alone says nothing). Nobody pays such an invoice again
 * without a word: the list says it beside the invoice, "I paid it" and the payment list of the week ask, and one press takes the day from the
 * bank (../approval.ts payFromBank).
 */
export interface BankSays {
  readonly matchId: string
  readonly lineId: string
  /** The day it left the bank. */
  readonly day: string
  /** Minor units that left the bank. */
  readonly amount: number
  /** A person said already that this movement paid it. */
  readonly accepted: boolean
  /** One transfer for several invoices of the supplier: the others, by number. */
  readonly together: readonly { readonly id: string; readonly number: string }[]
  /** It is what is transferred for the invoice (or for all of them together), or the whole; null: another amount, somebody looks at the two. */
  readonly fits: 'TRANSFER' | 'WHOLE' | null
  /** The bank paid the whole, no credit note taken off. */
  readonly whole: boolean
  readonly reference: string | null
}

/** The matches that name one of these invoices, as the first or as a further one. */
export const namesSupplierInvoice = (ids: readonly string[]): Prisma.BankMatchWhereInput => ({ OR: [{ supplierInvoiceId: { in: [...ids] } }, { moreSupplierInvoiceIds: { hasSome: [...ids] } }] })
/** Every invoice of a supplier a match names, the first one first. */
export const invoicesOfMatch = (match: { readonly supplierInvoiceId: string | null; readonly moreSupplierInvoiceIds: readonly string[] }): string[] => (match.supplierInvoiceId === null ? [] : [match.supplierInvoiceId, ...match.moreSupplierInvoiceIds])

const dayOf = (value: Date): string => value.toISOString().slice(0, 10)

export async function bankSaysOf(db: Reader, invoices: readonly { readonly id: string; readonly grossTotal: number; readonly withholdingAmount: number | null }[], credits?: Awaited<ReturnType<typeof openCreditsOf>>): Promise<Map<string, BankSays>> {
  const said = new Map<string, BankSays>()
  const ids = invoices.map((invoice) => invoice.id)
  if (ids.length === 0) return said
  const matches = await db.bankMatch.findMany({
    where: { AND: [namesSupplierInvoice(ids)], reversedAt: null, OR: [{ acceptedAt: { not: null } }, { confidence: { in: ['HIGH', 'MEDIUM'] } }] },
    select: { id: true, supplierInvoiceId: true, moreSupplierInvoiceIds: true, acceptedAt: true, confidence: true, bankLine: { select: { id: true, companyId: true, amount: true, bookedOn: true, valueOn: true, bankReference: true } } },
    orderBy: { id: 'asc' },
  })
  if (matches.length === 0) return said
  const days = await groupToday(db, serverClock.now())
  const all = [...new Set(matches.flatMap(invoicesOfMatch))]
  const strangers = all.filter((id) => !invoices.some((invoice) => invoice.id === id))
  const own = await openCreditsOf(db, all.filter((id) => credits === undefined || !credits.has(id)))
  const off = new Map([...own, ...(credits ?? [])])
  const others = strangers.length === 0 ? [] : await db.supplierInvoice.findMany({ where: { id: { in: strangers } }, select: { id: true, number: true, companyId: true, partyId: true, status: true, paidOn: true, paymentRef: true, grossTotal: true, withholdingAmount: true } })
  const asksOf = new Map<string, { transfer: number; whole: number }>()
  for (const invoice of invoices) asksOf.set(invoice.id, { transfer: transferOf(invoice, off.get(invoice.id) ?? []), whole: payableOf(invoice) })
  // One of them is paid already: what left the bank for it then, its credit notes and what was kept back taken off, is its part of the transfer.
  for (const other of others) asksOf.set(other.id, { transfer: other.status === 'PAID' ? await wentOutFor(db, other) : transferOf(other, off.get(other.id) ?? []), whole: payableOf(other) })
  const numbers = new Map((await db.supplierInvoice.findMany({ where: { id: { in: matches.flatMap((match) => (match.moreSupplierInvoiceIds.length > 0 ? invoicesOfMatch(match) : [])) } }, select: { id: true, number: true } })).map((row) => [row.id, row.number]))
  // One a person accepted first, then the surest, then the latest.
  const rank = (match: (typeof matches)[number]): string => `${match.acceptedAt ? 0 : match.confidence === 'HIGH' ? 1 : 2}`
  for (const match of [...matches].sort((a, b) => rank(a).localeCompare(rank(b)) || b.bankLine.bookedOn.getTime() - a.bankLine.bookedOn.getTime())) {
    if (match.bankLine.amount >= 0) continue
    const named = invoicesOfMatch(match)
    const value = match.bankLine.valueOn ? dayOf(match.bankLine.valueOn) : null
    const amount = -match.bankLine.amount
    const asks = asksTogether(named.flatMap((id) => (asksOf.has(id) ? [asksOf.get(id)!] : [])))
    for (const invoice of invoices) {
      if (said.has(invoice.id) || !named.includes(invoice.id)) continue
      said.set(invoice.id, {
        matchId: match.id,
        lineId: match.bankLine.id,
        day: value !== null && value <= days.of(match.bankLine.companyId) ? value : dayOf(match.bankLine.bookedOn),
        amount,
        accepted: match.acceptedAt !== null,
        together: named.filter((id) => id !== invoice.id).map((id) => ({ id, number: numbers.get(id) ?? '—' })),
        fits: bankFits(amount, asks),
        whole: amount === asks.whole,
        reference: match.bankLine.bankReference,
      })
    }
  }
  return said
}
