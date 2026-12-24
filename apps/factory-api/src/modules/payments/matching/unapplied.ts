import type { FactoryClient } from '@nexus/factory-db'
import { NotFoundError } from '@nexus/factory-domain/core/errors'
import { can, type Actor } from '@nexus/factory-domain/core/permissions'
import { asMoney } from '@nexus/factory-domain/money/marked'
import { PAYMENTS_VIEW } from '@nexus/factory-domain/payments/permissions'
import type { CommandCaller } from '../../../core/command'
import { actorOf } from '../../../core/context'
import { serverClock } from '../../../core/time'
import { balancesOf } from '../credit-balance'
import { officeContextOf, partyRef } from '../store'
import { toleranceOf } from '../write-offs/sums'
import { openItemsOf } from './facts'
// N33: the filter bar.
import { NOT_PLACED_FILTERS, NOT_PLACED_VALUES, type NotPlacedFacts } from '@nexus/factory-domain/views/filters/lists/finance'
import { rowTest } from '@nexus/factory-domain/views/filters/spec'
import { asksOf } from '../../../platform/list-filters/where'
import { companyDay } from '../../../core/zones'

/**
 * The unapplied cash queue (B-W2b-393; FIN-117; design finance.payments tile "Not placed on an invoice", Rows ▾ "Not
 * placed"): every RECEIVED payment of a company with money not placed on an invoice or a deposit request — its amount less
 * its allocations, its live refunds and what an OVERPAYMENT write-off keeps — oldest first, in ONE queue (whether it came
 * from a bank line or was typed by hand), each with how long it waits, what its customer still has open (to place it:
 * W1's POST /payments/:id/allocations), whether the leftover is within the write-off tolerance (POST
 * /payments/:id/write-offs), and the bank line it came from. `totals` are the tile: how many, and how much per currency.
 *
 *   GET /payments/unapplied?companyId[&partyId][&f][&cursor][&limit]    payments.view over the company and each customer
 *
 * N33: the filter bar's term `f` narrows the queue before it is cut into pages, so the totals are its too.
 */

const day = (value: Date): string => value.toISOString().slice(0, 10)

/** The payments with money not placed this person may see, longest waiting first: of one company, or (N33: the choices of the bar) of all. */
export async function unplacedPayments(db: FactoryClient, actor: Actor, query: { readonly companyId?: string | undefined; readonly partyId?: string | undefined }) {
  const companyId = query.companyId ?? null
  const partyId = query.partyId ?? null
  const rows = await db.$queryRaw<{ id: string; companyId: string; partyId: string; amount: number; currency: string; receivedOn: Date; externalRef: string; unplaced: bigint }[]>`
      SELECT p.id, p."companyId", p."partyId", p.amount, p.currency, p."receivedOn", p."externalRef",
             p.amount - coalesce(a.allocated, 0) - coalesce(r.refunded, 0) - coalesce(w.written, 0) AS unplaced
        FROM "Payment" p
        LEFT JOIN LATERAL (SELECT sum(pa.amount) AS allocated FROM "PaymentAllocation" pa WHERE pa."paymentId" = p.id) a ON true
        LEFT JOIN LATERAL (SELECT sum(rf.amount) AS refunded FROM "Refund" rf WHERE rf."paymentId" = p.id AND rf.status IN ('DUE', 'PAID')) r ON true
        LEFT JOIN LATERAL (SELECT sum(wo.amount) AS written FROM "PaymentWriteOff" wo WHERE wo."paymentId" = p.id AND wo.kind = 'OVERPAYMENT') w ON true
       WHERE p.status = 'RECEIVED'
         AND (${companyId}::uuid IS NULL OR p."companyId" = ${companyId}::uuid)
         AND (${partyId}::uuid IS NULL OR p."partyId" = ${partyId}::uuid)
         AND p.amount - coalesce(a.allocated, 0) - coalesce(r.refunded, 0) - coalesce(w.written, 0) > 0
       ORDER BY p."receivedOn", p.id`
  // Each customer's payments only with payments.view over it (a grant may name customers).
  return rows.filter((row) => can(actor, PAYMENTS_VIEW, { companyId: row.companyId, partyId: row.partyId }))
}

export async function unappliedQueue(caller: CommandCaller, query: { readonly companyId: string; readonly partyId?: string | undefined; /** N33 */ readonly f?: string | undefined; readonly cursor?: number | undefined; readonly limit: number }) {
  const context = officeContextOf(caller)
  const actor = actorOf(context)
  if (!can(actor, PAYMENTS_VIEW, { companyId: query.companyId })) throw new NotFoundError('Company not found.')
  const asks = asksOf(actor, NOT_PLACED_FILTERS, query.f) // N33
  return caller.withClient(async (db) => {
    const today = await companyDay(db, query.companyId, serverClock.now())
    const tolerance = (await toleranceOf(db, query.companyId)).amount
    const unplacedOf = (row: { readonly unplaced: bigint }) => Number(row.unplaced)
    const withinTolerance = (row: { readonly unplaced: bigint }) => tolerance !== null && unplacedOf(row) <= tolerance
    // N33: the filter bar, before the queue is counted and cut.
    const passes = rowTest<typeof NOT_PLACED_FILTERS, NotPlacedFacts>(NOT_PLACED_FILTERS, asks, NOT_PLACED_VALUES, today)
    const queue = (await unplacedPayments(db, actor, query)).filter((row) => passes({ partyId: row.partyId, receivedOn: day(row.receivedOn), unplaced: unplacedOf(row), within: withinTolerance(row) }))
    const start = query.cursor ?? 0
    const page = queue.slice(start, start + query.limit)
    const partyIds = [...new Set(page.map((row) => row.partyId))]
    const parties = partyIds.length === 0 ? [] : await db.party.findMany({ where: { id: { in: partyIds } }, select: { id: true, code: true, legalName: true, tradeName: true } })
    const lines = page.length === 0 ? [] : await db.bankMatch.findMany({ where: { paymentId: { in: page.map((row) => row.id) }, acceptedAt: { not: null }, reversedAt: null }, select: { paymentId: true, bankLineId: true, bankLine: { select: { bookedOn: true } } } })
    const open = partyIds.length === 0 ? [] : await openItemsOf(db, query.companyId)
    return {
      companyId: query.companyId,
      tolerance: asMoney('price', tolerance),
      totals: { count: queue.length, amounts: balancesOf(queue.map((row) => ({ currency: row.currency, unplaced: unplacedOf(row) }))).map((entry) => ({ currency: entry.currency, amount: asMoney('price', entry.amount) })) },
      payments: page.map((row) => {
        const received = day(row.receivedOn)
        const line = lines.find((entry) => entry.paymentId === row.id)
        const unplaced = unplacedOf(row)
        return {
          id: row.id,
          partyId: row.partyId,
          party: { id: row.partyId, ...partyRef(parties.find((party) => party.id === row.partyId)) },
          receivedOn: received,
          externalRef: row.externalRef,
          currency: row.currency,
          amount: asMoney('price', row.amount),
          unplacedAmount: asMoney('price', unplaced),
          waitingDays: Math.max(0, Math.round((Date.parse(`${today}T00:00:00Z`) - Date.parse(`${received}T00:00:00Z`)) / 86_400_000)),
          // How many items the customer still has open in the currency (W1's open items say how much; placing is W1's allocation).
          openItems: open.filter((item) => item.partyId === row.partyId && item.currency === row.currency).length,
          writeOffWithinTolerance: withinTolerance(row),
          bankLine: line ? { id: line.bankLineId, bookedOn: day(line.bankLine.bookedOn) } : null,
        }
      }),
      nextCursor: start + query.limit < queue.length ? start + query.limit : null,
    }
  })
}
