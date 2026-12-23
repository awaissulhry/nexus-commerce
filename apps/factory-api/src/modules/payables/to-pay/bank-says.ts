import { businessDate } from '@nexus/factory-domain/core/time'
import { payableOf } from '@nexus/factory-domain/payables/proposal/rules'
import { bankFits } from '@nexus/factory-domain/payables/to-pay/rules'
import { serverClock } from '../../../core/time'
import { openCreditsOf, transferOf } from '../pay-with'
import type { Reader } from '../store'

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
  /** It is what is transferred for the invoice, or the whole of it; null: another amount, somebody looks at the two. */
  readonly fits: 'TRANSFER' | 'WHOLE' | null
  readonly reference: string | null
}

const dayOf = (value: Date): string => value.toISOString().slice(0, 10)

export async function bankSaysOf(db: Reader, invoices: readonly { readonly id: string; readonly grossTotal: number; readonly withholdingAmount: number | null }[], credits?: Awaited<ReturnType<typeof openCreditsOf>>): Promise<Map<string, BankSays>> {
  const said = new Map<string, BankSays>()
  const ids = invoices.map((invoice) => invoice.id)
  if (ids.length === 0) return said
  const matches = await db.bankMatch.findMany({
    where: { supplierInvoiceId: { in: ids }, reversedAt: null, OR: [{ acceptedAt: { not: null } }, { confidence: { in: ['HIGH', 'MEDIUM'] } }] },
    select: { id: true, supplierInvoiceId: true, acceptedAt: true, confidence: true, bankLine: { select: { id: true, amount: true, bookedOn: true, valueOn: true, bankReference: true } } },
    orderBy: { id: 'asc' },
  })
  if (matches.length === 0) return said
  const today = businessDate(serverClock.now())
  const off = credits ?? (await openCreditsOf(db, matches.map((match) => match.supplierInvoiceId!)))
  // One a person accepted first, then the surest, then the latest.
  const rank = (match: (typeof matches)[number]): string => `${match.acceptedAt ? 0 : match.confidence === 'HIGH' ? 1 : 2}`
  for (const match of [...matches].sort((a, b) => rank(a).localeCompare(rank(b)) || b.bankLine.bookedOn.getTime() - a.bankLine.bookedOn.getTime())) {
    const invoice = invoices.find((entry) => entry.id === match.supplierInvoiceId)!
    if (said.has(invoice.id) || match.bankLine.amount >= 0) continue
    const value = match.bankLine.valueOn ? dayOf(match.bankLine.valueOn) : null
    const amount = -match.bankLine.amount
    said.set(invoice.id, {
      matchId: match.id,
      lineId: match.bankLine.id,
      day: value !== null && value <= today ? value : dayOf(match.bankLine.bookedOn),
      amount,
      accepted: match.acceptedAt !== null,
      fits: bankFits(amount, { transfer: transferOf(invoice, off.get(invoice.id) ?? []), whole: payableOf(invoice) }),
      reference: match.bankLine.bankReference,
    })
  }
  return said
}
