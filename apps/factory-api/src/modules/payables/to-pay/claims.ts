import { settledWithInvoice } from '../pay-with'
import { can } from '@nexus/factory-domain/core/permissions'
import { asMoney } from '@nexus/factory-domain/money/marked'
import { payableOf } from '@nexus/factory-domain/payables/proposal/rules'
import { claimWithVat, creditSettles } from '@nexus/factory-domain/payables/to-pay/claims'
import { PAYABLES_MANAGE, PAYABLES_VIEW } from '@nexus/factory-domain/payables/permissions'
import { PURCHASING_CLAIMS_MANAGE } from '@nexus/factory-domain/purchasing/claims/permissions'
import type { CommandCaller } from '../../../core/command'
import { actorOf, type OfficeContext } from '../../../core/context'
import { officeInvoice, type InvoiceRow, type Reader } from '../store'

/**
 * Broken goods and the invoice that asks for all of them. The invoice of an order names the claims of the same order for a credit that the
 * supplier has not settled yet: its number, what it asks, and whether the supplier said yes. So nobody says yes to a full invoice, or pays it,
 * without having read it. Nothing is kept back for a claim: the supplier's credit note comes off when it is here (../pay-with.ts).
 *
 * A credit note is offered the claims it may be for, the one whose sum fits first: "It is for claim …" (../approval.ts settleClaim).
 */
export interface ClaimBeside {
  readonly id: string
  readonly number: string
  /** ACCEPTED: the supplier said yes; SENT: they have not answered yet. */
  readonly status: 'SENT' | 'ACCEPTED'
  /** What it asks, without and with VAT (the VAT of the claimed goods' own lines). `net` null: nobody wrote a sum; `gross` null: its VAT is not one rate. */
  readonly net: number | null
  readonly gross: number | null
  readonly currency: string
}

const CLAIM_COLUMNS = {
  id: true,
  number: true,
  status: true,
  companyId: true,
  siteId: true,
  partyId: true,
  currency: true,
  remedy: true,
  expectedCreditAmount: true,
  purchaseOrderId: true,
  goodsReceipt: { select: { purchaseOrderId: true } },
  lines: { select: { itemId: true, receiptLine: { select: { purchaseOrderLineId: true, purchaseOrderLine: { select: { purchaseOrderId: true } }, receipt: { select: { purchaseOrderId: true } } } }, lot: { select: { receiptLine: { select: { purchaseOrderLineId: true, purchaseOrderLine: { select: { purchaseOrderId: true } } } } } } } },
} as const

type ClaimFacts = Awaited<ReturnType<typeof readClaims>>[number]
const readClaims = (db: Reader, where: { readonly partyIds: readonly string[]; readonly companyIds: readonly string[]; readonly closedToo?: boolean }) =>
  db.supplierClaim.findMany({
    where: { partyId: { in: [...where.partyIds] }, companyId: { in: [...where.companyIds] }, remedy: 'CREDIT', status: { in: where.closedToo ? ['SENT', 'ACCEPTED', 'CLOSED'] : ['SENT', 'ACCEPTED'] }, creditNotes: { none: { status: { not: 'VOIDED' } } } },
    select: CLAIM_COLUMNS,
    orderBy: [{ sentAt: 'asc' }, { number: 'asc' }],
  })

/** The purchase orders a claim is about: its own, its receipt's, its lines'. */
const ordersOf = (claim: ClaimFacts): Set<string> =>
  new Set([claim.purchaseOrderId, claim.goodsReceipt?.purchaseOrderId, ...claim.lines.flatMap((line) => [line.receiptLine?.purchaseOrderLine?.purchaseOrderId, line.receiptLine?.receipt.purchaseOrderId, line.lot?.receiptLine?.purchaseOrderLine?.purchaseOrderId])].filter((id): id is string => typeof id === 'string'))

/** The open claims beside each of these invoices: of the same supplier and order, for a credit, not settled yet. */
export async function claimsBeside(db: Reader, invoices: readonly Pick<InvoiceRow, 'id' | 'kind' | 'companyId' | 'partyId' | 'currency'>[]): Promise<Map<string, ClaimBeside[]>> {
  const out = new Map<string, ClaimBeside[]>()
  const own = invoices.filter((invoice) => invoice.kind === 'INVOICE')
  if (own.length === 0) return out
  const claims = await readClaims(db, { partyIds: [...new Set(own.map((row) => row.partyId))], companyIds: [...new Set(own.map((row) => row.companyId))] })
  if (claims.length === 0) return out
  const lines = await db.supplierInvoiceLine.findMany({ where: { invoiceId: { in: own.map((row) => row.id) }, purchaseOrderLineId: { not: null } }, select: { invoiceId: true, purchaseOrderLineId: true, vatRatePct: true } })
  const orderOf = new Map((await db.purchaseOrderLine.findMany({ where: { id: { in: lines.flatMap((line) => (line.purchaseOrderLineId ? [line.purchaseOrderLineId] : [])) } }, select: { id: true, purchaseOrderId: true } })).map((row) => [row.id, row.purchaseOrderId]))
  for (const invoice of own) {
    const mine = lines.filter((line) => line.invoiceId === invoice.id)
    const orders = new Set(mine.map((line) => orderOf.get(line.purchaseOrderLineId!)))
    // The VAT is that of the claimed goods' own lines; goods of two rates, or of none we know, are said without VAT.
    const rates = (claim: ClaimFacts): string[] => {
      const own = claim.lines.map((line) => line.receiptLine?.purchaseOrderLineId ?? line.lot?.receiptLine?.purchaseOrderLineId)
      const found = mine.filter((line) => own.includes(line.purchaseOrderLineId))
      return (found.length > 0 && own.every((id) => id && found.some((line) => line.purchaseOrderLineId === id)) ? found : mine).map((line) => line.vatRatePct.toFixed(2))
    }
    const beside = claims.filter((claim) => claim.companyId === invoice.companyId && claim.partyId === invoice.partyId && claim.currency === invoice.currency && [...ordersOf(claim)].some((id) => orders.has(id)))
    if (beside.length > 0) out.set(invoice.id, beside.map((claim) => ({ id: claim.id, number: claim.number, status: claim.status as 'SENT' | 'ACCEPTED', net: claim.expectedCreditAmount, gross: claim.expectedCreditAmount === null ? null : claimWithVat(claim.expectedCreditAmount, rates(claim)), currency: claim.currency })))
  }
  return out
}

/** What left the bank for a paid invoice: what it asks, less the credit notes that went off in its payment (not one whose money came back alone). */
export async function wentOutFor(db: Reader, invoice: Pick<InvoiceRow, 'id' | 'status' | 'paidOn' | 'paymentRef' | 'grossTotal' | 'withholdingAmount'>): Promise<number> {
  const settled = await db.supplierInvoice.findMany({ where: { kind: 'CREDIT_NOTE', creditOfId: invoice.id, status: 'PAID' }, select: { id: true, paidOn: true, paymentRef: true, grossTotal: true, withholdingAmount: true } })
  const withIt = await settledWithInvoice(db, invoice, settled)
  return Math.max(0, payableOf(invoice) - settled.filter((credit) => withIt.has(credit.id)).reduce((sum, credit) => sum + Math.abs(payableOf(credit)), 0))
}

/** The claims a credit note may be for, the one whose sum fits first: of its supplier and company, for a credit, that no other credit note settles. */
export async function claimsForCredit(db: Reader, context: OfficeContext, credit: InvoiceRow): Promise<{ id: string; number: string; status: string; net: number | null; fits: boolean; sameThing: boolean }[]> {
  if (credit.kind !== 'CREDIT_NOTE' || credit.claimId !== null || credit.status === 'VOIDED') return []
  const claims = (await readClaims(db, { partyIds: [credit.partyId], companyIds: [credit.companyId], closedToo: true })).filter(
    (claim) => claim.status !== 'SENT' && claim.currency === credit.currency && can(actorOf(context), 'purchasing.view', { companyId: claim.companyId, siteId: claim.siteId, partyId: claim.partyId }),
  )
  if (claims.length === 0) return []
  const lines = await db.supplierInvoiceLine.findMany({ where: { invoiceId: { in: [credit.id, ...(credit.creditOfId ? [credit.creditOfId] : [])] } }, select: { purchaseOrderLineId: true } })
  const orders = new Set((await db.purchaseOrderLine.findMany({ where: { id: { in: lines.flatMap((line) => (line.purchaseOrderLineId ? [line.purchaseOrderLineId] : [])) } }, select: { purchaseOrderId: true } })).map((row) => row.purchaseOrderId))
  const [net, gross] = [Math.abs(credit.netTotal), Math.abs(credit.grossTotal)]
  return claims
    .map((claim) => ({
      id: claim.id,
      number: claim.number,
      status: claim.status,
      net: claim.expectedCreditAmount,
      fits: claim.expectedCreditAmount !== null && (creditSettles(net, claim.expectedCreditAmount) || creditSettles(gross, claim.expectedCreditAmount)),
      sameThing: [...ordersOf(claim)].some((id) => orders.has(id)),
    }))
    .sort((a, b) => Number(b.fits) - Number(a.fits) || Number(b.sameThing) - Number(a.sameThing) || Number(b.status === 'ACCEPTED') - Number(a.status === 'ACCEPTED'))
    .slice(0, 5)
}

/** GET /payables/invoices/:invoiceId/claims (payables.view): the claims an invoice or a credit note has to do with. */
export async function invoiceClaims(caller: CommandCaller, invoiceId: string) {
  const { context, invoice } = await officeInvoice(caller, invoiceId, PAYABLES_VIEW)
  return caller.withClient(async (db) => {
    const beside = (await claimsBeside(db, [invoice])).get(invoice.id) ?? []
    const mayBeFor = await claimsForCredit(db, context, invoice)
    const scope = { companyId: invoice.companyId, partyId: invoice.partyId }
    const actor = actorOf(context)
    return {
      beside: beside.map((claim) => ({ id: claim.id, number: claim.number, status: claim.status, net: asMoney('cost', claim.net), gross: asMoney('cost', claim.gross) })),
      mayBeFor: mayBeFor.map(({ net, ...claim }) => ({ ...claim, net: asMoney('cost', net) })),
      may: can(actor, PAYABLES_MANAGE, scope) && can(actor, PURCHASING_CLAIMS_MANAGE, scope),
    }
  })
}
