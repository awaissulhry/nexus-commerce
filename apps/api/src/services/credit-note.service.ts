/**
 * F1.4 — Italian nota di credito (credit note) number assignment.
 *
 * Italian fiscal law (DPR 633/72 Art. 26) requires a credit note for
 * every refund of a sale invoice. Without it, refunded VAT remains
 * owed to the state — a category of audit failure that costs more
 * than the refund itself.
 *
 * Per-(fiscalYear, issuer) sequence is gap-free + monotonic; one issuer per
 * business (O2, business-identity.service), so each business has its own series.
 * Idempotent: re-calling assignCreditNoteNumber for the same refundId
 * returns the existing number instead of burning a new one.
 *
 * Format: "NC-NNNNN/YYYY" — "NC-" prefix differentiates credit notes
 * from regular invoice numbers in operator-facing list views; the
 * SDI dispatch path strips the prefix when populating <Numero/>.
 *
 * Pattern mirrors fiscal-invoice.service.ts (F.2).
 */

import type { Prisma } from '@prisma/client'
import prisma from '../db.js'
import { logger } from '../utils/logger.js'
import { currentInvoiceIssuer } from './business-identity.service.js'
import { publishEvent } from '../lib/events/publish.js'
import { businessPlace } from './numbers/period.js'
import { orderedSkuOf } from './orders/change-size/changes.js'
import { creditSums, fiscalYearOf, keptSums, PAPER_ORDER_SELECT, paperOf, type PaperSums } from './fiscal-paper.js'
import { keptWords, PAPER_BUYER_SELECT, paperWords } from './orders/paper-buyer.js'
import { paperRule } from './paper-rule.js'
import { PIECE_SELECT, piecesOfMoney } from './returns/rest-of-refund.js'

export interface CreditNoteAssignment {
  creditNoteNumber: string
  sequenceNumber: number
  fiscalYear: number
  issuer: string
  issuedAt: Date
  amountCents: number
  currencyCode: string
  causale: string | null
  originalInvoiceId: string | null
  /** What the credit note says, kept with its number; null = shared over the goods, by the rule of its moment (fiscal-paper.ts). */
  sums: PaperSums | null
  /** True when the assignment was made on this call; false when an
   *  existing CreditNote was returned. */
  newlyAssigned: boolean
}

function formatCreditNoteNumber(seq: number, year: number): string {
  return `NC-${seq.toString().padStart(5, '0')}/${year}`
}

/**
 * Assign (or return the existing) credit note number for a refund.
 * Atomic under concurrent callers via raw INSERT ... ON CONFLICT.
 *
 * Throws when the refund isn't found. Returns newlyAssigned=true on
 * first call, false on subsequent calls (same number).
 *
 * `causale` is the Italian fiscal "reason" string — usually
 * "Resa merce — RMA-XXXXX". When omitted we synthesise from the
 * Return.rmaNumber.
 */
export async function assignCreditNoteNumber(
  refundId: string,
  opts: { at?: Date; causale?: string } = {},
): Promise<CreditNoteAssignment> {
  // O2 — the business's own series: Xavia keeps 'XAVIA', every other business its own (business-identity.service).
  const issuer = currentInvoiceIssuer()
  const issuedAt = opts.at ?? new Date()
  // The year at the place of the business, as for an invoice; read before the transaction.
  const fiscalYear = fiscalYearOf(issuedAt, (await businessPlace()).timeZone)

  return prisma.$transaction(async (tx) => {
    const existing = await tx.creditNote.findUnique({
      where: { refundId },
    })
    if (existing) {
      return {
        creditNoteNumber: existing.creditNoteNumber,
        sequenceNumber: existing.sequenceNumber,
        fiscalYear: existing.fiscalYear,
        issuer: existing.issuer,
        issuedAt: existing.issuedAt,
        amountCents: existing.amountCents,
        currencyCode: existing.currencyCode,
        causale: existing.causale,
        originalInvoiceId: existing.originalInvoiceId,
        sums: keptSums(existing.sums),
        newlyAssigned: false,
      }
    }

    const refund = await tx.refund.findUnique({
      where: { id: refundId },
      include: {
        return: {
          select: {
            rmaNumber: true,
            orderId: true,
            channelData: true,
            items: { select: PIECE_SELECT },
            order: { select: { marketplace: true, ...PAPER_BUYER_SELECT, ...PAPER_ORDER_SELECT } },
          },
        },
      },
    })
    if (!refund) {
      throw new Error(`Refund ${refundId} not found`)
    }

    // Lookup the original invoice (if one was issued for the order).
    // Returns NULL for pure B2C corrispettivi orders.
    const originalInvoice = refund.return?.orderId
      ? await tx.fiscalInvoice.findUnique({
          where: { orderId: refund.return.orderId },
          select: { id: true, sums: true, words: true },
        })
      : null
    // The lines of the invoice when they were kept: a credit note says the same lines as its invoice, whatever the business
    // counts today. Else the order as it was paid, once the business turned that on (paper-rule.ts); until then nothing is kept.
    const order = refund.return?.order
    const paper = keptSums(originalInvoice?.sums) ?? (order && (await paperRule(tx)).on ? paperOf(order) : null)
    // Only the pieces that came back stand on it, by the SKU the buyer ordered. One without its order line: the whole order, as before.
    // The rest of a refund stands on it with the pieces of the return it belongs to (returns/rest-of-refund.ts).
    const items = refund.return ? (await piecesOfMoney([refund.return], tx))(refund.return) : []
    const orderLines = items.every((i) => i.orderItemId) ? await tx.orderItem.findMany({ where: { id: { in: items.map((i) => i.orderItemId!) } }, select: { id: true, sku: true, orderedSku: true } }) : []
    const back = items.flatMap((i) => { const line = orderLines.find((l) => l.id === i.orderItemId); return line ? [{ name: orderedSkuOf(line), pieces: i.quantity }] : [] })
    const sums = paper?.lines.length ? creditSums(paper, refund.amountCents, back.length === items.length ? back : []) : null

    // The buyer and the names of its invoice; of the order when the invoice is from before, or when there is none.
    const words = keptWords(originalInvoice?.words) ?? (order ? await paperWords(tx, order) : null)

    const causale =
      opts.causale ??
      (refund.return?.rmaNumber
        ? `Resa merce — ${refund.return.rmaNumber}`
        : 'Resa merce')

    // Atomic counter increment + sequence return. The conflict target
    // must be the table's real unique key, its primary key
    // ("fiscalYear", "issuer"); any other column set makes PostgreSQL
    // refuse every call (42P10).
    const rows = await tx.$queryRaw<Array<{ current: number }>>`
      INSERT INTO "CreditNoteCounter" ("fiscalYear", "issuer", "current", "updatedAt")
      VALUES (${fiscalYear}, ${issuer}, 1, CURRENT_TIMESTAMP)
      ON CONFLICT ("fiscalYear", "issuer") DO UPDATE
        SET "current" = "CreditNoteCounter"."current" + 1,
            "updatedAt" = CURRENT_TIMESTAMP
      RETURNING "current"
    `
    const sequenceNumber = rows[0]?.current ?? 1
    const creditNoteNumber = formatCreditNoteNumber(sequenceNumber, fiscalYear)

    const created = await tx.creditNote.create({
      data: {
        refundId,
        originalInvoiceId: originalInvoice?.id ?? null,
        issuer,
        fiscalYear,
        sequenceNumber,
        creditNoteNumber,
        amountCents: refund.amountCents,
        currencyCode: refund.currencyCode,
        causale,
        issuedAt,
        ...(words ? { words: words as unknown as Prisma.InputJsonValue } : {}),
        ...(sums ? { sums: sums as unknown as Prisma.InputJsonValue } : {}),
      },
    })

    // 07 O14 — with the number, in the same transaction: ids and the number only.
    await publishEvent(tx, 'invoice.issued', { kind: 'CREDIT_NOTE', documentId: created.id, number: created.creditNoteNumber, orderId: refund.return?.orderId ?? null, refundId })

    logger.info('credit-note: assigned', {
      refundId,
      creditNoteNumber,
      issuer,
      fiscalYear,
      sequenceNumber,
      originalInvoiceId: originalInvoice?.id ?? null,
    })

    return {
      creditNoteNumber: created.creditNoteNumber,
      sequenceNumber: created.sequenceNumber,
      fiscalYear: created.fiscalYear,
      issuer: created.issuer,
      issuedAt: created.issuedAt,
      amountCents: created.amountCents,
      currencyCode: created.currencyCode,
      causale: created.causale,
      originalInvoiceId: created.originalInvoiceId,
      sums,
      newlyAssigned: true,
    }
  })
}

/**
 * Lookup an existing credit note assignment without creating one.
 * Returns null when no credit note has been issued yet for the refund.
 */
export async function getCreditNoteForRefund(
  refundId: string,
): Promise<CreditNoteAssignment | null> {
  const cn = await prisma.creditNote.findUnique({
    where: { refundId },
  })
  if (!cn) return null
  return {
    creditNoteNumber: cn.creditNoteNumber,
    sequenceNumber: cn.sequenceNumber,
    fiscalYear: cn.fiscalYear,
    issuer: cn.issuer,
    issuedAt: cn.issuedAt,
    amountCents: cn.amountCents,
    currencyCode: cn.currencyCode,
    causale: cn.causale,
    originalInvoiceId: cn.originalInvoiceId,
    sums: keptSums(cn.sums),
    newlyAssigned: false,
  }
}
