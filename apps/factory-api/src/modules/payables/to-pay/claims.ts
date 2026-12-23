import { DomainError } from '@nexus/factory-domain/core/errors'
import { can } from '@nexus/factory-domain/core/permissions'
import { asMoney, markMoney } from '@nexus/factory-domain/money/marked'
import { payableOf } from '@nexus/factory-domain/payables/proposal/rules'
import { claimWithVat, creditSettles } from '@nexus/factory-domain/payables/to-pay/claims'
import { PAYABLES_MANAGE, PAYABLES_VIEW } from '@nexus/factory-domain/payables/permissions'
import { PURCHASING_CLAIMS_MANAGE } from '@nexus/factory-domain/purchasing/claims/permissions'
import type { CommandCaller, CommandTools } from '../../../core/command'
import { actorOf, type OfficeContext } from '../../../core/context'
import { settleCreditOf } from '../pay-with'
import { officeInvoice, type InvoiceRow, type Reader } from '../store'

/**
 * Broken goods and the invoice that asks for all of them. The invoice of an order names the claims of the same order for a credit that the
 * supplier has not settled yet: its number, what it asks, and whether the supplier said yes. So nobody says yes to a full invoice, or pays it,
 * without having read it.
 *
 *   paid whole       the supplier's credit note comes after; nothing else changes
 *   paid less it     (a claim with the supplier's yes) the claim's sum with its VAT is kept back. The claim's history says so (`TAKEN`), and the
 *                    credit note that settles the claim is settled with that payment: it never comes off another invoice too. The payment taken
 *                    back, the claim is open again (`BACK`).
 *
 * A credit note is offered the claims it may be for, the one whose sum fits first: "It is for claim …" (../approval.ts settleClaim).
 */
const TAKEN = 'payables.claimTakenOff'
const BACK = 'payables.claimPutBack'
const CLAIM = 'SupplierClaim'

export interface ClaimBeside {
  readonly id: string
  readonly number: string
  /** ACCEPTED: the supplier said yes; SENT: they have not answered yet. */
  readonly status: 'SENT' | 'ACCEPTED'
  /** What it asks, without and with VAT (as the invoice's own VAT); null: nobody wrote a sum. */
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
  lines: { select: { itemId: true, receiptLine: { select: { purchaseOrderLine: { select: { purchaseOrderId: true } }, receipt: { select: { purchaseOrderId: true } } } }, lot: { select: { receiptLine: { select: { purchaseOrderLine: { select: { purchaseOrderId: true } } } } } } } },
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

/** What a claim's sum was taken off with, as its history says; none: it was not, or the payment was taken back. */
async function takenOff(db: Reader, claimIds: readonly string[]): Promise<Map<string, { invoiceId: string; amount: number }>> {
  const taken = new Map<string, { invoiceId: string; amount: number }>()
  if (claimIds.length === 0) return taken
  for (const row of await db.auditLog.findMany({ where: { recordType: CLAIM, recordId: { in: [...claimIds] }, action: { in: [TAKEN, BACK] } }, orderBy: [{ at: 'asc' }, { id: 'asc' }], select: { recordId: true, action: true, after: true } })) {
    const after = row.after as { supplierInvoiceId?: unknown; kept?: unknown } | null
    const kept = after?.kept && typeof after.kept === 'object' ? (after.kept as { value?: unknown }).value : after?.kept
    if (row.action === TAKEN && typeof after?.supplierInvoiceId === 'string' && typeof kept === 'number') taken.set(row.recordId, { invoiceId: after.supplierInvoiceId, amount: kept })
    else taken.delete(row.recordId)
  }
  return taken
}

/** The open claims beside each of these invoices: of the same supplier and order, for a credit, not settled and not taken off yet. */
export async function claimsBeside(db: Reader, invoices: readonly Pick<InvoiceRow, 'id' | 'kind' | 'companyId' | 'partyId' | 'currency' | 'netTotal' | 'grossTotal'>[]): Promise<Map<string, ClaimBeside[]>> {
  const out = new Map<string, ClaimBeside[]>()
  const own = invoices.filter((invoice) => invoice.kind === 'INVOICE')
  if (own.length === 0) return out
  const claims = await readClaims(db, { partyIds: [...new Set(own.map((row) => row.partyId))], companyIds: [...new Set(own.map((row) => row.companyId))] })
  if (claims.length === 0) return out
  const taken = await takenOff(db, claims.map((claim) => claim.id))
  const lines = await db.supplierInvoiceLine.findMany({ where: { invoiceId: { in: own.map((row) => row.id) }, purchaseOrderLineId: { not: null } }, select: { invoiceId: true, purchaseOrderLineId: true } })
  const orderOf = new Map((await db.purchaseOrderLine.findMany({ where: { id: { in: lines.flatMap((line) => (line.purchaseOrderLineId ? [line.purchaseOrderLineId] : [])) } }, select: { id: true, purchaseOrderId: true } })).map((row) => [row.id, row.purchaseOrderId]))
  for (const invoice of own) {
    const orders = new Set(lines.filter((line) => line.invoiceId === invoice.id).map((line) => orderOf.get(line.purchaseOrderLineId!)))
    const beside = claims.filter((claim) => claim.companyId === invoice.companyId && claim.partyId === invoice.partyId && claim.currency === invoice.currency && !taken.has(claim.id) && [...ordersOf(claim)].some((id) => orders.has(id)))
    if (beside.length > 0) out.set(invoice.id, beside.map((claim) => ({ id: claim.id, number: claim.number, status: claim.status as 'SENT' | 'ACCEPTED', net: claim.expectedCreditAmount, gross: claim.expectedCreditAmount === null ? null : claimWithVat(claim.expectedCreditAmount, invoice), currency: claim.currency })))
  }
  return out
}

/** Inside the payment: what is kept back for these claims, written in their history. Each has the supplier's yes and a sum; together they are less than what goes out. */
export async function takeClaimsOff(tools: CommandTools, invoice: InvoiceRow, claimIds: readonly string[], goesOut: number): Promise<{ readonly id: string; readonly number: string; readonly amount: number }[]> {
  if (claimIds.length === 0) return []
  const beside = (await claimsBeside(tools.tx, [invoice])).get(invoice.id) ?? []
  const taken = [...new Set(claimIds)].map((id) => {
    const claim = beside.find((entry) => entry.id === id)
    if (!claim || claim.status !== 'ACCEPTED' || claim.gross === null || claim.gross <= 0) throw new DomainError('conflict', 'This claim is not one the supplier said yes to for this invoice any more: look again.', [{ path: 'refusal/CLAIM_CHANGED', message: 'The claim changed meanwhile.' }])
    return { id: claim.id, number: claim.number, amount: claim.gross }
  })
  if (taken.reduce((sum, claim) => sum + claim.amount, 0) >= goesOut) throw new DomainError('conflict', `The claims are as much as invoice ${invoice.number} asks, or more: pay it whole, or wait for the credit note.`, [{ path: 'refusal/CLAIMS_OVER', message: 'The claims are as much as the invoice.' }])
  for (const claim of taken) tools.audit({ action: TAKEN, recordType: CLAIM, recordId: claim.id, companyId: invoice.companyId, after: { supplierInvoiceId: invoice.id, invoice: invoice.number, kept: markMoney('cost', claim.amount) } })
  return taken
}

/** The payment was taken back: what was kept back for claims is open again. */
export async function putClaimsBack(tools: CommandTools, invoice: Pick<InvoiceRow, 'id' | 'companyId' | 'number'>, reason: string): Promise<void> {
  for (const claimId of await takenWith(tools.tx, invoice)) tools.audit({ action: BACK, recordType: CLAIM, recordId: claimId, companyId: invoice.companyId, after: { supplierInvoiceId: invoice.id, invoice: invoice.number }, reason })
}

const takenWith = async (db: Reader, invoice: Pick<InvoiceRow, 'id'> & { readonly companyId: string }): Promise<string[]> => {
  const partyId = (await db.supplierInvoice.findUnique({ where: { id: invoice.id }, select: { partyId: true } }))?.partyId
  if (!partyId) return []
  const claims = await db.supplierClaim.findMany({ where: { partyId, companyId: invoice.companyId, remedy: 'CREDIT' }, select: { id: true } })
  return [...(await takenOff(db, claims.map((claim) => claim.id)))].flatMap(([claimId, taken]) => (taken.invoiceId === invoice.id ? [claimId] : []))
}

/** What was kept back for claims with these paid invoices, by invoice: less left the bank than they ask. A claim whose credit note is settled with that invoice is said by the credit note. */
export async function keptBackOf(db: Reader, invoices: readonly Pick<InvoiceRow, 'id' | 'partyId' | 'companyId'>[]): Promise<Map<string, number>> {
  const kept = new Map<string, number>()
  if (invoices.length === 0) return kept
  const claims = await db.supplierClaim.findMany({ where: { partyId: { in: [...new Set(invoices.map((row) => row.partyId))] }, companyId: { in: [...new Set(invoices.map((row) => row.companyId))] }, remedy: 'CREDIT' }, select: { id: true, creditNotes: { where: { status: 'PAID' }, select: { creditOfId: true } } } })
  const settledWith = new Map(claims.map((claim) => [claim.id, claim.creditNotes.map((credit) => credit.creditOfId)]))
  for (const [claimId, { invoiceId, amount }] of await takenOff(db, claims.map((claim) => claim.id))) if (!settledWith.get(claimId)?.includes(invoiceId)) kept.set(invoiceId, (kept.get(invoiceId) ?? 0) + amount)
  return kept
}

/** What left the bank for a paid invoice: what it asks, less the credit notes settled with it and the claims kept back. */
export async function wentOutFor(db: Reader, invoice: Pick<InvoiceRow, 'id' | 'partyId' | 'companyId' | 'grossTotal' | 'withholdingAmount'>): Promise<number> {
  const settled = await db.supplierInvoice.findMany({ where: { kind: 'CREDIT_NOTE', creditOfId: invoice.id, status: 'PAID' }, select: { grossTotal: true, withholdingAmount: true } })
  return Math.max(0, payableOf(invoice) - settled.reduce((sum, credit) => sum + Math.abs(payableOf(credit)), 0) - ((await keptBackOf(db, [invoice])).get(invoice.id) ?? 0))
}

/**
 * A credit note names a claim whose sum was kept back already, and it has its yes: it is settled with that payment and comes off nothing else.
 * One of another sum stays open, and a person says what it comes off. Called when it names the claim, and when it gets its yes.
 */
export async function settleWithKeptBack(tools: CommandTools, credit: Pick<InvoiceRow, 'id' | 'claimId' | 'status' | 'kind' | 'grossTotal' | 'withholdingAmount'>): Promise<boolean> {
  if (credit.kind !== 'CREDIT_NOTE' || credit.claimId === null || credit.status !== 'APPROVED') return false
  const kept = (await takenOff(tools.tx, [credit.claimId])).get(credit.claimId)
  if (!kept || !creditSettles(Math.abs(payableOf(credit)), kept.amount)) return false
  const invoice = await tools.tx.supplierInvoice.findUnique({ where: { id: kept.invoiceId }, select: { id: true, status: true, paidOn: true, paymentRef: true } })
  if (!invoice || invoice.status !== 'PAID' || invoice.paidOn === null || invoice.paymentRef === null) return false
  await tools.tx.supplierInvoice.update({ where: { id: credit.id }, data: { creditOfId: invoice.id }, select: { id: true } })
  await settleCreditOf(tools, credit.id, invoice.id, { paidOn: invoice.paidOn.toISOString().slice(0, 10), paymentRef: invoice.paymentRef })
  return true
}

/** The claims a credit note may be for, the one whose sum fits first: of its supplier and company, for a credit, that no other credit note settles. */
export async function claimsForCredit(db: Reader, context: OfficeContext, credit: InvoiceRow): Promise<{ id: string; number: string; status: string; net: number | null; gross: number | null; fits: boolean; sameThing: boolean }[]> {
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
      gross: claim.expectedCreditAmount === null ? null : claimWithVat(claim.expectedCreditAmount, { netTotal: net, grossTotal: gross }),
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
      mayBeFor: mayBeFor.map(({ net, gross, ...claim }) => ({ ...claim, net: asMoney('cost', net), gross: asMoney('cost', gross) })),
      may: can(actor, PAYABLES_MANAGE, scope) && can(actor, PURCHASING_CLAIMS_MANAGE, scope),
    }
  })
}
