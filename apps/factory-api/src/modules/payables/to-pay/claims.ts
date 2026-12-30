import type { Prisma } from '@nexus/factory-db'
import type { PeriodLockOverride } from '@nexus/factory-domain/accounting/contracts'
import { dayWords } from '@nexus/factory-domain/accounting/periods'
import { inWords, DomainError, NotFoundError, ValidationError } from '@nexus/factory-domain/core/errors'
import { isUuid } from '@nexus/factory-domain/core/ids'
import { can } from '@nexus/factory-domain/core/permissions'
import { businessDate, type BusinessDate } from '@nexus/factory-domain/core/time'
import { asMoney, markMoney } from '@nexus/factory-domain/money/marked'
import { PAYABLES_PAY } from '@nexus/factory-domain/payables/permissions'
import { payableOf } from '@nexus/factory-domain/payables/proposal/rules'
import type { Asks } from '@nexus/factory-domain/payables/to-pay/rules'
import { claimWithVat, creditSettles, keptOpen, keptStateOf, sureClaim, type KeptState } from '@nexus/factory-domain/payables/to-pay/claims'
import { command, type CommandCaller, type CommandTools } from '../../../core/command'
import { actorOf, type OfficeContext } from '../../../core/context'
import { serverClock } from '../../../core/time'
import { honourPeriodLocks, periodLockPreview } from '../../accounting/period-guard'
import { keptByApprovedList, lockCredits, openCreditsOf, refreshDraftLines, settleCreditOf, settledWithInvoice, transferOf } from '../pay-with'
import { RefusedError } from '../invoices'
import { invoiceInCommand, invoiceRecord, officeInvoice, type InvoiceRow, type Reader } from '../store'
import { CLAIM_RECORD, KEPT_ACTIONS, keptOf, keptOfSuppliers, keptStep, type Kept } from './kept-state'
import { saidOf } from './tie-state'
import { companyDay, companyZones, readableZone } from '../../../core/zones'

/**
 * Broken goods and the invoice that asks for all of them. The invoice of an order names the claims of the same order for a credit that the
 * supplier has not settled yet: its number, what it asks, and whether the supplier said yes. So nobody says yes to a full invoice, or pays it,
 * without having read it.
 *
 *   paid whole      the supplier's credit note comes off when it is here (../pay-with.ts)
 *   paid less it    a claim with the supplier's yes and a sum: that sum, with the VAT of its goods, is kept back once. The credit note that names
 *                   the claim is settled with that payment, and comes off no other invoice; what it gives more or less than was kept back is said
 *                   until a person says that it is paid. None comes: what was kept back is to pay after all, and that is said too.
 *
 * Nothing is kept back while a credit note of the supplier is here that names no claim: it may be the very one. Every step takes the claim's row
 * first (after the invoices' rows), so one claim is kept back once, whoever presses at the same moment.
 *
 * A credit note is offered the claims it may be for, the one whose sum fits first: "It is for claim …", "It is not" (./claim-tie.ts).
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
  /** It can be kept back from the payment now. */
  readonly keep: boolean
  /** A credit note of theirs that names no claim: it may be for this one, and until somebody says so nothing is kept back. */
  readonly creditHere: { readonly id: string; readonly number: string } | null
}

const CLAIM_COLUMNS = {
  id: true,
  number: true,
  status: true,
  sentAt: true,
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
/** With the day we asked for it, on its company's clock: a credit note of a day before is not for it. */
async function withSentDay<Row extends { readonly sentAt: Date | null; readonly companyId: string }>(db: Reader, rows: readonly Row[]): Promise<(Row & SentClaim)[]> {
  const zoneOf = await companyZones(db)
  return rows.map((row) => ({ ...row, sentDay: row.sentAt === null ? null : businessDate(row.sentAt, zoneOf(row.companyId)) }))
}
interface SentClaim {
  readonly sentDay: BusinessDate | null
}
const readClaims = async (db: Reader, where: { readonly partyIds: readonly string[]; readonly companyIds: readonly string[]; readonly closedToo?: boolean }) =>
  withSentDay(
    db,
    await db.supplierClaim.findMany({
      where: { partyId: { in: [...where.partyIds] }, companyId: { in: [...where.companyIds] }, remedy: 'CREDIT', status: { in: where.closedToo ? ['SENT', 'ACCEPTED', 'CLOSED'] : ['SENT', 'ACCEPTED'] }, creditNotes: { none: { status: { not: 'VOIDED' } } } },
      select: CLAIM_COLUMNS,
      orderBy: [{ sentAt: 'asc' }, { number: 'asc' }],
    }),
  )

/** The purchase orders a claim is about: its own, its receipt's, its lines'. */
const ordersOf = (claim: ClaimFacts): Set<string> =>
  new Set([claim.purchaseOrderId, claim.goodsReceipt?.purchaseOrderId, ...claim.lines.flatMap((line) => [line.receiptLine?.purchaseOrderLine?.purchaseOrderId, line.receiptLine?.receipt.purchaseOrderId, line.lot?.receiptLine?.purchaseOrderLine?.purchaseOrderId])].filter((id): id is string => typeof id === 'string'))

/** The credit notes of these suppliers that name no claim: the open ones, and those that are settled already (one of them may have been this claim's). */
const creditsWithoutClaim = (db: Reader, sides: readonly { readonly companyId: string; readonly partyId: string }[]) =>
  db.supplierInvoice.findMany({
    where: { kind: 'CREDIT_NOTE', claimId: null, status: { not: 'VOIDED' }, partyId: { in: [...new Set(sides.map((side) => side.partyId))] }, companyId: { in: [...new Set(sides.map((side) => side.companyId))] } },
    select: { id: true, number: true, version: true, status: true, companyId: true, partyId: true, currency: true, creditOfId: true, issueDate: true, netTotal: true, grossTotal: true },
    orderBy: [{ issueDate: 'asc' }, { id: 'asc' }],
  })
const fitsClaim = (credit: { readonly netTotal: number; readonly grossTotal: number }, net: number | null): boolean => net !== null && (creditSettles(Math.abs(credit.netTotal), net) || creditSettles(Math.abs(credit.grossTotal), net))

/** The open claims beside each of these invoices: of the same supplier and order, for a credit, not settled yet. */
export async function claimsBeside(db: Reader, invoices: readonly Pick<InvoiceRow, 'id' | 'kind' | 'companyId' | 'partyId' | 'currency'>[]): Promise<Map<string, ClaimBeside[]>> {
  const out = new Map<string, ClaimBeside[]>()
  const own = invoices.filter((invoice) => invoice.kind === 'INVOICE')
  if (own.length === 0) return out
  const claims = await readClaims(db, { partyIds: [...new Set(own.map((row) => row.partyId))], companyIds: [...new Set(own.map((row) => row.companyId))] })
  if (claims.length === 0) return out
  const kept = await keptOf(db, claims.map((claim) => claim.id))
  const credits = await creditsWithoutClaim(db, own)
  const said = await saidOf(db, credits.map((credit) => credit.id))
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
    const beside = claims.filter((claim) => claim.companyId === invoice.companyId && claim.partyId === invoice.partyId && claim.currency === invoice.currency && (kept.get(claim.id)?.done ?? true) && [...ordersOf(claim)].some((id) => orders.has(id)))
    if (beside.length > 0)
      out.set(
        invoice.id,
        beside.map((claim) => {
          const gross = claim.expectedCreditAmount === null ? null : claimWithVat(claim.expectedCreditAmount, rates(claim))
          // An open one may be for anything of theirs, until somebody says that it is not for this claim; one that is settled counts when it came after the claim and its sum is the claim's.
          const here = credits.find((credit) => credit.companyId === claim.companyId && credit.partyId === claim.partyId && !said(credit.id).notFor.has(claim.id) && (credit.status !== 'PAID' || (claim.sentDay !== null && credit.issueDate.getTime() >= Date.parse(claim.sentDay) && fitsClaim(credit, claim.expectedCreditAmount))))
          return { id: claim.id, number: claim.number, status: claim.status as 'SENT' | 'ACCEPTED', net: claim.expectedCreditAmount, gross, currency: claim.currency, keep: claim.status === 'ACCEPTED' && gross !== null && gross > 0 && !here, creditHere: here ? { id: here.id, number: here.number } : null }
        }),
      )
  }
  return out
}

/** The claims' rows, taken for this change in one order: whoever keeps back, settles or puts back the same claim waits here. */
export async function lockClaims(tools: Pick<CommandTools, 'tx'>, claimIds: readonly string[]): Promise<void> {
  for (const id of [...new Set(claimIds)].sort()) await tools.tx.$queryRaw`SELECT id FROM "SupplierClaim" WHERE id = ${id}::uuid FOR UPDATE`
}
const claimChanged = () => new DomainError('conflict', 'This claim is not one that can be kept back from this invoice any more: look again.', [{ path: 'refusal/CLAIM_CHANGED', ...inWords('The claim changed meanwhile.', 'Il reclamo è cambiato proprio ora.') }], { en: 'This claim is not one that can be kept back from this invoice any more: look again.', it: 'Questo reclamo non si può più trattenere da questa fattura: guarda di nuovo.' })

/**
 * Inside the payment: what is kept back for these claims, written in their history. Each has the supplier's yes and a sum, none was kept back
 * before, no credit note of theirs waits without a claim, and together they are less than what goes out.
 */
export async function takeClaimsOff(tools: CommandTools, invoice: InvoiceRow, claimIds: readonly string[], goesOut: number): Promise<{ readonly id: string; readonly number: string; readonly amount: number }[]> {
  if (claimIds.length === 0) return []
  await lockCredits(tools, invoice.id)
  await lockClaims(tools, claimIds.filter(isUuid))
  const beside = (await claimsBeside(tools.tx, [invoice])).get(invoice.id) ?? []
  const taken = [...new Set(claimIds)].map((id) => {
    const claim = beside.find((entry) => entry.id === id)
    if (claim?.creditHere) throw new DomainError('conflict', `Credit note ${claim.creditHere.number} of this supplier is here and names no claim: say first which claim it is for.`, [{ path: 'refusal/CLAIM_CREDIT_HERE', ...inWords(`Credit note ${claim.creditHere.number} names no claim.`, `La nota di credito ${claim.creditHere.number} non dice per quale reclamo è.`) }], { en: `Credit note ${claim.creditHere.number} of this supplier is here and names no claim: say first which claim it is for.`, it: `La nota di credito ${claim.creditHere.number} di questo fornitore è qui e non dice per quale reclamo è: prima scrivilo.` })
    if (!claim?.keep || claim.gross === null) throw claimChanged()
    return { id: claim.id, number: claim.number, amount: claim.gross }
  })
  if (taken.reduce((sum, claim) => sum + claim.amount, 0) >= goesOut) throw new DomainError('conflict', `The claims are as much as invoice ${invoice.number} asks, or more: pay it whole, or wait for the credit note.`, [{ path: 'refusal/CLAIMS_OVER', ...inWords('The claims are as much as the invoice.', 'I reclami sono quanto la fattura.') }], { en: `The claims are as much as invoice ${invoice.number} asks, or more: pay it whole, or wait for the credit note.`, it: `I reclami sono quanto la fattura ${invoice.number}, o di più: pagala intera, o aspetta la nota di credito.` })
  for (const claim of taken) tools.audit({ action: KEPT_ACTIONS.TAKEN, recordType: CLAIM_RECORD, recordId: claim.id, companyId: invoice.companyId, after: { step: await keptStep(tools, claim.id), supplierInvoiceId: invoice.id, invoice: invoice.number, kept: markMoney('cost', claim.amount) } })
  return taken
}

/** What was kept back with this invoice's payment. */
const keptWith = async (db: Reader, invoice: Pick<InvoiceRow, 'id' | 'companyId' | 'partyId'>): Promise<Kept[]> => (await keptOfSuppliers(db, [invoice])).filter((kept) => kept.invoiceId === invoice.id)

/**
 * The payment is taken back: what was kept back for claims is open again, and the credit note settled with it for that. Refused while a person says
 * that the rest was paid: that was money too, and its word goes back first. Answers the credit notes that open again: their month is asked for too.
 */
export async function putClaimsBack(tools: CommandTools, invoice: InvoiceRow, reason: string): Promise<string[]> {
  await lockCredits(tools, invoice.id)
  await lockClaims(tools, (await keptWith(tools.tx, invoice)).map((kept) => kept.claimId))
  const credits: string[] = []
  for (const kept of await keptWith(tools.tx, invoice)) {
    if (kept.done) throw new DomainError('conflict', `What was kept back from invoice ${invoice.number} was said settled: take that back first.`, [{ path: 'refusal/REST_DONE', ...inWords('What was kept back was said settled.', 'Quello che hai trattenuto è segnato come chiuso.') }], { en: `What was kept back from invoice ${invoice.number} was said settled: take that back first.`, it: `Quello che hai trattenuto dalla fattura ${invoice.number} è segnato come chiuso: prima annulla quello.` })
    if (kept.creditId) credits.push(kept.creditId)
    tools.audit({ action: KEPT_ACTIONS.BACK, recordType: CLAIM_RECORD, recordId: kept.claimId, companyId: invoice.companyId, after: { step: await keptStep(tools, kept.claimId), supplierInvoiceId: invoice.id, invoice: invoice.number }, reason })
  }
  return credits
}

type Paid = Pick<InvoiceRow, 'id' | 'partyId' | 'companyId' | 'status' | 'paidOn' | 'paymentRef' | 'grossTotal' | 'withholdingAmount'>
/** What left the bank for each paid invoice: what it asks, less the credit notes that went off in its payment and what is still kept back. */
export async function wentOutOf(db: Reader, invoices: readonly Paid[]): Promise<Map<string, number>> {
  if (invoices.length === 0) return new Map()
  const kept = await keptOfSuppliers(db, invoices)
  const credits = await db.supplierInvoice.findMany({ where: { kind: 'CREDIT_NOTE', creditOfId: { in: invoices.map((invoice) => invoice.id) }, status: 'PAID' }, select: { id: true, creditOfId: true, paidOn: true, paymentRef: true, grossTotal: true, withholdingAmount: true } })
  const withIt = await settledWithInvoice(db, invoices, credits)
  const off = new Map<string, number>()
  const less = (id: string, amount: number) => off.set(id, (off.get(id) ?? 0) + amount)
  for (const credit of credits) if (withIt.has(credit.id)) less(credit.creditOfId!, Math.abs(payableOf(credit)))
  for (const entry of kept) less(entry.invoiceId, keptOpen(entry))
  return new Map(invoices.map((invoice) => [invoice.id, Math.max(0, payableOf(invoice) - (off.get(invoice.id) ?? 0))]))
}
export const wentOutFor = async (db: Reader, invoice: Paid): Promise<number> => (await wentOutOf(db, [invoice])).get(invoice.id)!

/**
 * What each invoice asks of one transfer of the bank: what goes out for it (`transfer`: its credit notes with a yes off), or the whole. One that is
 * said paid already asks what went out then; `rest` is that sum for it and the whole for an open one, so that beside a paid one another may still
 * be paid whole.
 */
export async function askedOf(db: Reader, invoices: readonly Paid[], credits?: Awaited<ReturnType<typeof openCreditsOf>>): Promise<Map<string, Required<Asks>>> {
  const open = invoices.filter((invoice) => invoice.status !== 'PAID')
  const missing = open.filter((invoice) => !credits?.has(invoice.id)).map((invoice) => invoice.id)
  const off = new Map([...(await openCreditsOf(db, missing)), ...(credits ?? [])])
  const went = await wentOutOf(db, invoices.filter((invoice) => invoice.status === 'PAID'))
  return new Map(
    invoices.map((invoice) => {
      const [out, whole] = [went.get(invoice.id), payableOf(invoice)]
      return [invoice.id, out === undefined ? { transfer: transferOf(invoice, off.get(invoice.id) ?? []), whole, rest: whole } : { transfer: out, whole, rest: out }]
    }),
  )
}

/**
 * A credit note names a claim that was kept back: it belongs to that payment, and comes off no other invoice. With its yes it is settled with it: on
 * the payment's day, or on its own when it is later, or today when that month is closed. What it gives more or less stays said (`keptStateOf`).
 * Called when it names the claim, and when it gets its yes. One that an approved payment list counts stays where it is: refused in words.
 */
export async function settleWithKept(tools: CommandTools, creditId: string): Promise<void> {
  const credit = await invoiceInCommand(tools.tx, creditId)
  if (credit.kind !== 'CREDIT_NOTE' || credit.claimId === null || (credit.status !== 'APPROVED' && credit.status !== 'RECEIVED' && credit.status !== 'DISPUTED')) return
  await lockClaims(tools, [credit.claimId])
  const kept = (await keptOf(tools.tx, [credit.claimId])).get(credit.claimId)
  if (!kept || kept.done || kept.creditId !== null) return
  const invoice = await tools.tx.supplierInvoice.findUniqueOrThrow({ where: { id: kept.invoiceId }, select: { id: true, number: true, status: true, currency: true, paidOn: true, paymentRef: true } })
  if (invoice.status !== 'PAID' || invoice.paidOn === null || invoice.paymentRef === null) return
  if (invoice.currency !== credit.currency) throw new DomainError('conflict', `Credit note ${credit.number} is in ${credit.currency}, and invoice ${invoice.number}, from which its claim was kept back, in ${invoice.currency}.`, [{ path: 'refusal/OTHER_CURRENCY', ...inWords('Another currency than the invoice.', 'Ha una valuta diversa dalla fattura.') }], { en: `Credit note ${credit.number} is in ${credit.currency}, and invoice ${invoice.number}, from which its claim was kept back, in ${invoice.currency}.`, it: `La nota di credito ${credit.number} è in ${credit.currency}, e la fattura ${invoice.number}, da cui hai trattenuto il suo reclamo, in ${invoice.currency}.` })
  if (credit.creditOfId !== invoice.id) {
    await keptByApprovedList(tools.tx, credit)
    await tools.tx.supplierInvoice.update({ where: { id: credit.id }, data: { creditOfId: invoice.id }, select: { id: true } })
    // Said in its history, so that it goes back where it was when it turns out to be for something else (./claim-tie.ts).
    tools.audit({ action: 'payables.nameInvoice', recordType: 'SupplierInvoice', recordId: credit.id, companyId: credit.companyId, before: { creditOfId: credit.creditOfId }, after: { step: credit.version, creditOfId: invoice.id, forClaim: credit.claimId } })
    if (credit.creditOfId) await refreshDraftLines(tools, { id: credit.creditOfId, companyId: credit.companyId })
  }
  if (credit.status !== 'APPROVED') return
  const [paidOn, issued, today] = [invoice.paidOn.toISOString().slice(0, 10), credit.issueDate.toISOString().slice(0, 10), await companyDay(tools.tx, credit.companyId, tools.now)]
  const later = paidOn < issued ? issued : paidOn
  const day = (await periodLockPreview(tools.tx, { companyId: credit.companyId, day: later, refused: '' })) ? today : later
  await honourPeriodLocks(tools, [{ companyId: credit.companyId, day, refused: `credit note ${credit.number} is not settled on ${dayWords(day)}`, path: 'body', record: { type: 'SupplierInvoice', id: credit.id } }])
  await settleCreditOf(tools, credit.id, invoice.id, { paidOn: day, paymentRef: invoice.paymentRef })
  tools.audit({ action: KEPT_ACTIONS.SETTLED, recordType: CLAIM_RECORD, recordId: kept.claimId, companyId: credit.companyId, after: { step: await keptStep(tools, kept.claimId), supplierInvoiceId: invoice.id, invoice: invoice.number, creditNoteId: credit.id, creditNote: credit.number, credited: markMoney('cost', Math.abs(payableOf(credit))) } })
}

/** Refused: this credit note belongs to the payment its claim was kept back from. */
export async function heldByKept(db: Reader, credit: Pick<InvoiceRow, 'id' | 'number' | 'claimId' | 'kind'>): Promise<void> {
  if (credit.kind !== 'CREDIT_NOTE' || credit.claimId === null) return
  const kept = (await keptOf(db, [credit.claimId])).get(credit.claimId)
  if (!kept || (kept.done && kept.creditId !== credit.id)) return
  const invoice = await db.supplierInvoice.findUnique({ where: { id: kept.invoiceId }, select: { number: true } })
  throw new RefusedError([{ code: 'KEPT_WITH_PAYMENT', ...inWords(`The sum of its claim was kept back when invoice ${invoice?.number ?? ''} was paid: credit note ${credit.number} belongs to that payment.`, `La somma del suo reclamo è già trattenuta dalla fattura ${invoice?.number ?? ''}, che è pagata: la nota di credito ${credit.number} va con quel pagamento.`) }])
}

export interface KeptRow {
  readonly claim: { readonly id: string; readonly number: string }
  readonly invoice: { readonly id: string; readonly number: string; readonly version: number }
  readonly supplier: { readonly id: string; readonly name: string }
  readonly companyId: string
  readonly state: KeptState
  readonly amount: number
  readonly open: number
  readonly currency: string
  readonly since: string
  readonly credit: { readonly id: string; readonly number: string } | null
}

/** What is still open of what was kept back, for these suppliers' invoices: said until it is settled, however long ago the payment was. */
export async function keptRows(db: Reader, where: Prisma.SupplierInvoiceWhereInput): Promise<KeptRow[]> {
  const actions = await db.auditLog.findMany({ where: { recordType: CLAIM_RECORD, action: KEPT_ACTIONS.TAKEN }, distinct: ['recordId'], select: { recordId: true } })
  const open = [...(await keptOf(db, actions.map((row) => row.recordId))).values()].filter((kept) => !kept.done)
  if (open.length === 0) return []
  const invoices = new Map((await db.supplierInvoice.findMany({ where: { AND: [where, { id: { in: open.map((kept) => kept.invoiceId) } }] }, select: { id: true, number: true, version: true, companyId: true, company: { select: { timezone: true } }, currency: true, party: { select: { id: true, legalName: true } } } })).map((row) => [row.id, row]))
  const claims = new Map((await db.supplierClaim.findMany({ where: { id: { in: open.map((kept) => kept.claimId) } }, select: { id: true, number: true, status: true, remedy: true, creditNotes: { where: { status: { not: 'VOIDED' } }, select: { id: true, number: true, status: true } } } })).map((row) => [row.id, row]))
  return open
    .flatMap((kept): KeptRow[] => {
      const [invoice, claim] = [invoices.get(kept.invoiceId), claims.get(kept.claimId)]
      if (!invoice || !claim) return []
      const credit = claim.creditNotes[0] ?? null
      const state = keptStateOf(kept, { status: claim.status, remedy: claim.remedy, creditWaits: credit !== null && credit.status !== 'PAID' })
      return state ? [{ claim: { id: claim.id, number: claim.number }, invoice: { id: invoice.id, number: invoice.number, version: invoice.version }, supplier: { id: invoice.party.id, name: invoice.party.legalName }, companyId: invoice.companyId, state, amount: kept.amount, open: Math.abs(keptOpen(kept)), currency: invoice.currency, since: businessDate(new Date(kept.since), readableZone(invoice.company.timezone)), credit: credit ? { id: credit.id, number: credit.number } : null }] : []
    })
    .sort((a, b) => a.since.localeCompare(b.since) || a.claim.number.localeCompare(b.claim.number))
}

/**
 * POST /payables/claims/:claimId/kept-back (payables.pay): what stayed open of a sum that was kept back is settled, on this day: we paid it, or theirs
 * came in. `done: false` takes that word back. The invoice's version guards it, and the claim's row.
 */
export async function keptBackDone(caller: CommandCaller, claimId: string, input: { readonly invoiceVersion: number; readonly done: boolean; readonly paidOn?: string | null | undefined; readonly paymentRef?: string | null | undefined; readonly periodLockOverride?: PeriodLockOverride | undefined }, idempotencyKey?: string): Promise<{ readonly done: boolean; readonly invoiceVersion: number }> {
  const seen = isUuid(claimId) ? (await caller.withClient((db) => keptOf(db, [claimId]))).get(claimId) : undefined
  if (!seen) throw new NotFoundError('Nothing was kept back for this claim.')
  const { invoice: paid } = await officeInvoice(caller, seen.invoiceId, PAYABLES_PAY)
  const today = await caller.withClient((db) => companyDay(db, paid.companyId, serverClock.now()))
  const day = input.paidOn ?? today
  if (day > today) throw new ValidationError('The payment is dated in the future.', [{ path: 'body/paidOn', ...inWords('Record it once the money moved.', 'Scrivilo quando i soldi si sono mossi.') }], 'Il giorno del pagamento deve ancora venire.')
  const { result } = await command(caller, { name: 'payables.keptBackDone', idempotencyKey, input: { claimId, ...input }, record: invoiceRecord(seen.invoiceId, input.invoiceVersion) }, async (tools) => {
    await lockClaims(tools, [claimId])
    const invoice = await invoiceInCommand(tools.tx, seen.invoiceId)
    const kept = (await keptOf(tools.tx, [claimId])).get(claimId)
    if (!kept || kept.invoiceId !== invoice.id || kept.done === input.done) throw new DomainError('conflict', 'This changed meanwhile: look again.', [{ path: 'refusal/KEPT_CHANGED', ...inWords('It changed meanwhile.', 'È cambiato proprio ora.') }], { en: 'This changed meanwhile: look again.', it: 'È cambiato proprio ora: guarda di nuovo.' })
    const open = keptOpen({ ...kept, done: false })
    if (input.done) await honourPeriodLocks(tools, [{ companyId: invoice.companyId, day, refused: `the rest of invoice ${invoice.number} is not recorded on ${dayWords(day)}`, path: 'body/paidOn', record: { type: 'SupplierInvoice', id: invoice.id } }], input.periodLockOverride)
    // A claim that was free again meanwhile (its credit note came, or it was kept back another time) is not kept back a second time.
    else if (kept.creditId === null && (await tools.tx.supplierInvoice.count({ where: { claimId, status: { not: 'VOIDED' } } })) > 0) throw new DomainError('conflict', 'A credit note names this claim now: this cannot be taken back.', [{ path: 'refusal/KEPT_CHANGED', ...inWords('A credit note names the claim now.', 'Ora c’è una nota di credito per il reclamo.') }], { en: 'A credit note names this claim now: this cannot be taken back.', it: 'Ora c’è una nota di credito per questo reclamo: non si annulla più.' })
    tools.audit({ action: input.done ? KEPT_ACTIONS.DONE : KEPT_ACTIONS.UNDONE, recordType: CLAIM_RECORD, recordId: claimId, companyId: invoice.companyId, after: { step: await keptStep(tools, claimId), supplierInvoiceId: invoice.id, invoice: invoice.number, open: markMoney('cost', open), ...(input.done ? { paidOn: day, paymentRef: input.paymentRef?.trim() || null } : {}) } })
    tools.audit({ action: input.done ? 'payables.keptBackDone' : 'payables.keptBackUndone', recordType: 'SupplierInvoice', recordId: invoice.id, companyId: invoice.companyId, after: { supplierClaimId: claimId, open: markMoney('cost', open) } })
    return { done: input.done }
  })
  const [after] = await caller.withClient((db) => db.supplierInvoice.findMany({ where: { id: seen.invoiceId }, select: { version: true } }))
  return { done: result.done, invoiceVersion: after!.version }
}

/**
 * What a credit note gives back, as far as it says it: the order lines its own lines name, and their orders. One that names none is of the orders of
 * the invoice it comes off (`lines` null). Its own word goes before its invoice's: that one may be of several orders, and the credit note of one.
 */
interface GivenBack {
  readonly orders: ReadonlySet<string>
  readonly lines: ReadonlySet<string> | null
}
type Gives = { readonly id: string; readonly creditOfId: string | null }
async function givenBack(db: Reader, credits: readonly Gives[]): Promise<(credit: Gives) => GivenBack> {
  const lines = await db.supplierInvoiceLine.findMany({ where: { invoiceId: { in: credits.flatMap((credit) => [credit.id, ...(credit.creditOfId ? [credit.creditOfId] : [])]) }, purchaseOrderLineId: { not: null } }, select: { invoiceId: true, purchaseOrderLineId: true } })
  const orderOf = new Map((await db.purchaseOrderLine.findMany({ where: { id: { in: lines.map((line) => line.purchaseOrderLineId!) } }, select: { id: true, purchaseOrderId: true } })).map((row) => [row.id, row.purchaseOrderId]))
  const named = (invoiceId: string | null) => new Set(lines.filter((line) => line.invoiceId === invoiceId).map((line) => line.purchaseOrderLineId!))
  const orders = (ids: ReadonlySet<string>) => new Set([...ids].flatMap((id) => orderOf.get(id) ?? []))
  return (credit) => {
    const own = named(credit.id)
    return own.size > 0 ? { orders: orders(own), lines: own } : { orders: orders(named(credit.creditOfId)), lines: null }
  }
}
/** The order lines a claim is about. */
const orderLinesOf = (claim: ClaimFacts): Set<string> => new Set(claim.lines.flatMap((line) => line.receiptLine?.purchaseOrderLineId ?? line.lot?.receiptLine?.purchaseOrderLineId ?? []))
const sameOrder = (claim: ClaimFacts, given: GivenBack): boolean => [...ordersOf(claim)].some((id) => given.orders.has(id))
const sameGoods = (claim: ClaimFacts, given: GivenBack): boolean => {
  const about = orderLinesOf(claim)
  return given.lines === null ? given.orders.size === 1 : [...given.lines].every((id) => about.has(id))
}
const notBefore = (credit: { readonly issueDate: Date }, claim: SentClaim): boolean => claim.sentDay !== null && credit.issueDate.getTime() >= Date.parse(claim.sentDay)
type Credit = Pick<InvoiceRow, 'id' | 'kind' | 'status' | 'claimId' | 'companyId' | 'partyId' | 'currency' | 'creditOfId' | 'issueDate' | 'netTotal' | 'grossTotal'>

/** The claims a credit note may be for, whoever looks: of its supplier, company and currency, for a credit, that no credit note settles yet. */
async function claimsFor(db: Reader, credit: Credit) {
  if (credit.kind !== 'CREDIT_NOTE' || credit.claimId !== null || credit.status === 'VOIDED') return []
  const claims = (await readClaims(db, { partyIds: [credit.partyId], companyIds: [credit.companyId], closedToo: true })).filter((claim) => claim.currency === credit.currency)
  if (claims.length === 0) return []
  const given = (await givenBack(db, [credit]))(credit)
  const { notFor } = (await saidOf(db, [credit.id]))(credit.id)
  return claims.map((claim) => ({ claim, fits: fitsClaim(credit, claim.expectedCreditAmount), sameThing: sameOrder(claim, given), sameGoods: sameGoods(claim, given), saidNo: notFor.has(claim.id) }))
}

/** The one claim a credit note settles without anybody saying so (payables/to-pay/claims.ts sureClaim), or null. */
export async function sureClaimFor(db: Reader, credit: Credit): Promise<{ readonly id: string; readonly number: string; readonly siteId: string } | null> {
  const found = await claimsFor(db, credit)
  if (found.length === 0) return null
  const kept = await keptOf(db, found.map(({ claim }) => claim.id))
  const sameSum = (net: number | null): boolean => net !== null && creditSettles(Math.abs(credit.netTotal), net)
  const id = sureClaim(
    found.map(({ claim, sameThing, sameGoods: goods, saidNo }) => ({ id: claim.id, accepted: claim.status === 'ACCEPTED' && !kept.get(claim.id)?.done, fits: sameSum(claim.expectedCreditAmount), sameOrder: sameThing, sameGoods: goods, noOrder: ordersOf(claim).size === 0, after: notBefore(credit, claim), saidNo })),
    (await creditsWithoutClaim(db, [credit])).filter((other) => other.id !== credit.id && other.currency === credit.currency && creditSettles(Math.abs(other.netTotal), Math.abs(credit.netTotal))).length,
  )
  return found.find(({ claim }) => claim.id === id)?.claim ?? null
}

/** The same for a reader of claims, the one whose sum fits first; what was kept back for one is settled with that payment. */
export async function claimsForCredit(db: Reader, context: OfficeContext, credit: InvoiceRow) {
  const found = (await claimsFor(db, credit)).filter(({ claim }) => claim.status !== 'SENT' && can(actorOf(context), 'purchasing.view', { companyId: claim.companyId, siteId: claim.siteId, partyId: claim.partyId }))
  if (found.length === 0) return []
  const kept = await keptOf(db, found.map(({ claim }) => claim.id))
  const from = new Map((await db.supplierInvoice.findMany({ where: { id: { in: [...kept.values()].map((entry) => entry.invoiceId) } }, select: { id: true, number: true } })).map((row) => [row.id, row.number]))
  // Kept back already: this credit note is settled with that payment, and gives so much more or less.
  const keptFor = (claimId: string) => {
    const entry = kept.get(claimId)
    return entry && !entry.done && entry.creditId === null && credit.status !== 'PAID' ? { invoice: from.get(entry.invoiceId) ?? '', amount: entry.amount, open: entry.amount - Math.abs(payableOf(credit)) } : null
  }
  return found
    .map(({ claim, fits, sameThing, saidNo }) => ({ id: claim.id, number: claim.number, status: claim.status as string, net: claim.expectedCreditAmount, fits, sameThing, saidNo, kept: keptFor(claim.id) }))
    .sort((a, b) => Number(a.saidNo) - Number(b.saidNo) || Number(b.fits) - Number(a.fits) || Number(b.sameThing) - Number(a.sameThing) || Number(b.status === 'ACCEPTED') - Number(a.status === 'ACCEPTED'))
    .slice(0, 5)
}

/** The numbers of the claims a credit note is likely for (its sum or its order), for who may not read claims, and for the bell: whoever looks after them says it. */
export async function likelyClaims(db: Reader, credit: Credit): Promise<{ readonly id: string; readonly number: string; readonly siteId: string }[]> {
  return (await claimsFor(db, credit)).filter(({ claim, fits, sameThing, saidNo }) => claim.status !== 'SENT' && (fits || sameThing) && !saidNo && (claim.status === 'ACCEPTED' || notBefore(credit, claim))).map(({ claim }) => ({ id: claim.id, number: claim.number, siteId: claim.siteId }))
}

/** The credit notes that may be for a claim, the one that fits first: of its supplier, company and currency, not older than it, that name no claim. */
export async function creditsForClaim(db: Reader, claimId: string) {
  const [claim] = await withSentDay(db, await db.supplierClaim.findMany({ where: { id: claimId }, select: CLAIM_COLUMNS }))
  if (!claim || claim.remedy !== 'CREDIT' || (claim.status !== 'ACCEPTED' && claim.status !== 'CLOSED')) return []
  if ((await db.supplierInvoice.count({ where: { claimId, status: { not: 'VOIDED' } } })) > 0) return []
  const credits = (await creditsWithoutClaim(db, [claim])).filter((credit) => credit.currency === claim.currency && notBefore(credit, claim))
  const [given, said] = [await givenBack(db, credits), await saidOf(db, credits.map((credit) => credit.id))]
  return credits
    .map((credit) => ({ id: credit.id, number: credit.number, version: credit.version, issueDate: credit.issueDate, status: credit.status as string, gross: Math.abs(credit.grossTotal), fits: fitsClaim(credit, claim.expectedCreditAmount), sameThing: sameOrder(claim, given(credit)), saidNo: said(credit.id).notFor.has(claim.id) }))
    .sort((a, b) => Number(a.saidNo) - Number(b.saidNo) || Number(b.fits) - Number(a.fits) || Number(b.sameThing) - Number(a.sameThing) || b.issueDate.getTime() - a.issueDate.getTime())
    .slice(0, 5)
}

export const keptView = ({ amount, open, ...row }: KeptRow) => ({ ...row, amount: asMoney('cost', amount), open: asMoney('cost', open) })
