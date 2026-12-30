import { dayWords } from '@nexus/factory-domain/accounting/periods'
import { inWords, DomainError, ForbiddenError, NotFoundError } from '@nexus/factory-domain/core/errors'
import { isUuid } from '@nexus/factory-domain/core/ids'
import { can } from '@nexus/factory-domain/core/permissions'
import { asMoney, markMoney } from '@nexus/factory-domain/money/marked'
import { PAYABLES_APPROVE, PAYABLES_MANAGE, PAYABLES_VIEW } from '@nexus/factory-domain/payables/permissions'
import { payableOf } from '@nexus/factory-domain/payables/proposal/rules'
import { PURCHASING_CLAIMS_MANAGE } from '@nexus/factory-domain/purchasing/claims/permissions'
import type { MatchStatus } from '@nexus/factory-domain/payables/match'
import type { InvoiceStatus } from '@nexus/factory-domain/payables/rules'
import { command, type CommandCaller, type CommandTools } from '../../../core/command'
import { actorOf, type OfficeContext } from '../../../core/context'
import { serverClock } from '../../../core/time'
import { whoMay } from '../../../platform/auth/roles/who'
import { honourPeriodLocks } from '../../accounting/period-guard'
import { closeClaimInCommand, reopenClaimInCommand } from '../../purchasing/claims/claims'
import { detailInCommand, RefusedError } from '../invoices'
import { refreshDraftLines } from '../pay-with'
import { dayOf, invoiceInCommand, invoiceRecord, officeInvoice, officeOf, RECORD, type InvoiceRow, type Reader } from '../store'
import { claimsBeside, claimsForCredit, creditsForClaim, keptRows, keptView, likelyClaims, lockClaims, settleWithKept, sureClaimFor } from './claims'
import { inOrder } from '../history'
import { CLAIM_RECORD, KEPT_ACTIONS, keptOf, keptStep } from './kept-state'
import { saidOf, TIE_ACTIONS } from './tie-state'

/**
 * Which claim of broken goods a supplier's credit note is for, and the way back. Said by who looks after claims and supplier invoices both, on the
 * credit note's page or on the claim's: yes, or no. The app says it by itself with the credit note's own yes when supplier, order and sum are the
 * same and nothing else fits (payables/to-pay/claims.ts sureClaim).
 *
 *   tied    the credit note names the claim; an accepted claim closes with it, and a sum that was kept back for it is settled
 *   untied  all of that goes back: the claim is accepted again, its discrepancies stand where they stood, what was kept back waits again. By who may
 *           tie; and one that the app made with a person's own yes, by that person too: they take back what their press did, and nothing else.
 */

interface ClaimFacts {
  readonly id: string
  readonly number: string
  readonly companyId: string
  readonly siteId: string
  readonly partyId: string
}
const scopeOfClaim = (claim: ClaimFacts) => ({ companyId: claim.companyId, siteId: claim.siteId, partyId: claim.partyId })
const scopeOfInvoice = (invoice: Pick<InvoiceRow, 'companyId' | 'partyId'>) => ({ companyId: invoice.companyId, partyId: invoice.partyId })
const payloadOf = (invoice: InvoiceRow, claimId: string) => ({ supplierInvoiceId: invoice.id, partyId: invoice.partyId, status: invoice.status as InvoiceStatus, matchStatus: invoice.matchStatus as MatchStatus, supplierClaimId: claimId })

/** The claim a person speaks about, theirs to look after; not found for who may not read it. */
async function claimToSay(caller: CommandCaller, context: OfficeContext, claimId: string): Promise<ClaimFacts & { readonly status: string; readonly remedy: string | null }> {
  const claim = isUuid(claimId) ? await caller.withClient((client) => client.supplierClaim.findUnique({ where: { id: claimId }, select: { id: true, number: true, companyId: true, siteId: true, partyId: true, status: true, remedy: true } })) : null
  if (!claim || !can(actorOf(context), 'purchasing.view', scopeOfClaim(claim))) throw new NotFoundError('Supplier claim not found.')
  if (!can(actorOf(context), PURCHASING_CLAIMS_MANAGE, scopeOfClaim(claim))) throw new ForbiddenError()
  return claim
}
const settles = (claim: { readonly status: string; readonly remedy: string | null }): boolean => claim.remedy === 'CREDIT' && (claim.status === 'ACCEPTED' || claim.status === 'CLOSED')
const notAccepted = (claim: { readonly number: string; readonly status: string; readonly remedy: string | null }) =>
  new RefusedError([{ code: 'NOT_ACCEPTED_FOR_CREDIT', ...inWords(`Claim ${claim.number} is ${claim.status.toLowerCase()}${claim.remedy ? ` for a ${claim.remedy.toLowerCase()}` : ''}: a credit note settles a claim the supplier accepted for a credit.`, `Il reclamo ${claim.number} non aspetta una nota di credito: va bene solo un reclamo che il fornitore ha accettato con un accredito.`) }])

/** Inside the command, the claim's row taken: the credit note names it, and an accepted claim closes. */
async function tieInCommand(tools: CommandTools, invoice: InvoiceRow, claim: Pick<ClaimFacts, 'id' | 'number' | 'siteId'>, byItself: boolean): Promise<boolean> {
  const fresh = await tools.tx.supplierClaim.findUniqueOrThrow({ where: { id: claim.id }, select: { number: true, status: true, remedy: true } })
  if (!settles(fresh)) throw notAccepted(fresh)
  // One credit note for one claim: with a second one, the first could go and nobody would settle what the second one says.
  const other = await tools.tx.supplierInvoice.findFirst({ where: { claimId: claim.id, id: { not: invoice.id }, status: { not: 'VOIDED' } }, select: { number: true } })
  if (other) throw new RefusedError([{ code: 'CLAIM_HAS_CREDIT', ...inWords(`Credit note ${other.number} settles claim ${claim.number} already: say first that it is not for this claim.`, `La nota di credito ${other.number} è già per il reclamo ${claim.number}: prima scrivi che non è per questo reclamo.`) }])
  const closes = fresh.status === 'ACCEPTED'
  if (closes) await closeClaimInCommand(tools, claim.id, `Credit note ${invoice.number} of ${dayWords(invoice.issueDate.toISOString().slice(0, 10))} settles it.`, invoice.id)
  await tools.tx.supplierInvoice.update({ where: { id: invoice.id }, data: { claimId: claim.id, claimSiteId: claim.siteId }, select: { id: true } })
  tools.audit({ action: TIE_ACTIONS.TIED, recordType: RECORD, recordId: invoice.id, companyId: invoice.companyId, ...(byItself ? { reason: 'By itself: supplier, order and sum are the same.' } : {}), after: { step: invoice.version, supplierClaimId: claim.id, claimNumber: claim.number, claimClosed: closes, ...(byItself ? { byItself: true } : {}) } })
  tools.emit({ type: closes ? 'supplier_invoice.claim_settled' : 'supplier_invoice.claim_matched', subject: invoice.id, companyId: invoice.companyId, payload: payloadOf(invoice, claim.id) })
  return closes
}

/** With its yes, a credit note settles the one claim it can only be for. Nothing happens when nobody can be sure. */
export async function tieByItself(tools: CommandTools, creditId: string): Promise<void> {
  const sure = await sureClaimFor(tools.tx, await invoiceInCommand(tools.tx, creditId))
  if (!sure) return
  await lockClaims(tools, [sure.id])
  // Looked at again with its row taken: another credit note, or a person, may have settled it meanwhile.
  const credit = await invoiceInCommand(tools.tx, creditId)
  if ((await sureClaimFor(tools.tx, credit))?.id === sure.id) await tieInCommand(tools, credit, sure, true)
}

/**
 * payables.manage + purchasing.claims.manage: the credit note names the claim it settles, and an accepted claim closes. A claim closed before it came
 * (settled by hand) is matched only: it stays closed. One that names a claim already says so in words.
 */
export async function settleClaim(caller: CommandCaller, invoiceId: string, input: { readonly version: number; readonly claimId: string }, idempotencyKey?: string) {
  const { context, invoice: seen } = await officeInvoice(caller, invoiceId, PAYABLES_MANAGE)
  if (seen.kind !== 'CREDIT_NOTE') throw new RefusedError([{ code: 'NOT_A_CREDIT_NOTE', ...inWords('A claim is settled by the supplier’s credit note: this is an invoice.', 'Un reclamo si chiude con la nota di credito del fornitore: questa è una fattura.') }])
  if (seen.status === 'VOIDED') throw new RefusedError([{ code: 'VOIDED', ...inWords('A voided credit note settles nothing.', 'Una nota di credito annullata non chiude niente.') }])
  const claim = await claimToSay(caller, context, input.claimId)
  if (claim.partyId !== seen.partyId || claim.companyId !== seen.companyId) throw new RefusedError([{ code: 'OTHER_SUPPLIER', ...inWords(`Claim ${claim.number} is of another supplier or company.`, `Il reclamo ${claim.number} è di un altro fornitore o di un’altra società.`) }])
  const named = (claimId: string) => new RefusedError([{ code: 'CLAIM_NAMED', ...inWords(claimId === claim.id ? `This credit note settles claim ${claim.number} already.` : 'This credit note settles another claim already: say first that it is not for that one.', claimId === claim.id ? `Questa nota di credito è già per il reclamo ${claim.number}.` : 'Questa nota di credito è già per un altro reclamo: prima scrivi che non è per quello.') }])
  if (seen.claimId !== null) throw named(seen.claimId)
  if (!settles(claim)) throw notAccepted(claim)
  const { result } = await command(caller, { name: 'payables.settleClaim', idempotencyKey, input: { invoiceId, ...input }, record: invoiceRecord(invoiceId, input.version, { claimId: input.claimId }) }, async (tools) => {
    const invoice = await invoiceInCommand(tools.tx, invoiceId)
    if (invoice.claimId !== null) throw named(invoice.claimId)
    await lockClaims(tools, [claim.id])
    const claimClosed = await tieInCommand(tools, invoice, claim, false)
    await settleWithKept(tools, invoiceId)
    return { invoice: await detailInCommand(tools, invoiceId), claim: { id: claim.id, number: claim.number, status: 'CLOSED' as const }, claimClosed }
  })
  return result
}

/** The invoice a credit note came off before its claim moved it to the payment that kept the sum back; none when that one is voided or counted in a list with its yes. */
async function whereItWas(tools: CommandTools, credit: InvoiceRow, claimId: string): Promise<string | null | undefined> {
  const moved = inOrder(await tools.tx.auditLog.findMany({ where: { recordType: RECORD, recordId: credit.id, action: 'payables.nameInvoice' }, orderBy: [{ at: 'asc' }, { id: 'asc' }], select: { recordId: true, before: true, after: true } })).at(-1)
  const [before, after] = [(moved?.before ?? {}) as { creditOfId?: unknown }, (moved?.after ?? {}) as { creditOfId?: unknown; forClaim?: unknown }]
  if (after.forClaim !== claimId || after.creditOfId !== credit.creditOfId) return undefined
  if (typeof before.creditOfId !== 'string') return null
  const back = await tools.tx.supplierInvoice.findUnique({ where: { id: before.creditOfId }, select: { id: true, status: true } })
  const listed = await tools.tx.paymentProposalLine.count({ where: { supplierInvoiceId: before.creditOfId, proposal: { status: 'APPROVED' } } })
  return back && back.status !== 'VOIDED' && listed === 0 ? back.id : null
}

/** Inside the command: the credit note is for no claim any more, and everything the tie did goes back. */
export async function untieInCommand(tools: CommandTools, creditId: string, reason: string, path: string): Promise<{ readonly claimId: string; readonly number: string; readonly opened: boolean } | null> {
  const credit = await invoiceInCommand(tools.tx, creditId)
  const claimId = credit.claimId
  if (claimId === null) return null
  await lockClaims(tools, [claimId])
  const claim = await tools.tx.supplierClaim.findUniqueOrThrow({ where: { id: claimId }, select: { number: true, status: true, closedAt: true } })
  const kept = (await keptOf(tools.tx, [claimId])).get(claimId)
  if (kept?.creditId === credit.id) {
    if (kept.done) throw new DomainError('conflict', `What was kept back for claim ${claim.number} was said settled: take that back first.`, [{ path: 'refusal/REST_DONE', ...inWords('What was kept back was said settled.', 'Quello che hai trattenuto è segnato come chiuso.') }], { en: `What was kept back for claim ${claim.number} was said settled: take that back first.`, it: `Quello che hai trattenuto per il reclamo ${claim.number} è segnato come chiuso: prima annulla quello.` })
    const day = dayOf(credit.paidOn)!
    await honourPeriodLocks(tools, [{ companyId: credit.companyId, day, refused: `credit note ${credit.number} of ${dayWords(day)} is not opened again`, path, record: { type: RECORD, id: credit.id } }])
    await tools.tx.supplierInvoice.update({ where: { id: credit.id }, data: { status: 'APPROVED', paidOn: null, paymentRef: null }, select: { id: true } })
    tools.audit({ action: 'payables.takeBackPaid', recordType: RECORD, recordId: credit.id, companyId: credit.companyId, reason, before: { status: 'PAID', paidOn: day, paymentRef: credit.paymentRef }, after: { status: 'APPROVED', takenOff: kept.invoiceId } })
    tools.audit({ action: KEPT_ACTIONS.UNSETTLED, recordType: CLAIM_RECORD, recordId: claimId, companyId: credit.companyId, reason, after: { step: await keptStep(tools, claimId), supplierInvoiceId: kept.invoiceId, creditNoteId: credit.id, creditNote: credit.number, credited: markMoney('cost', Math.abs(payableOf(credit))) } })
    tools.emit({ type: 'supplier_invoice.payment_taken_back', subject: credit.id, companyId: credit.companyId, payload: { supplierInvoiceId: credit.id, partyId: credit.partyId, status: 'APPROVED', matchStatus: credit.matchStatus as MatchStatus } })
  }
  const back = kept ? await whereItWas(tools, credit, claimId) : undefined
  await tools.tx.supplierInvoice.update({ where: { id: credit.id }, data: { claimId: null, claimSiteId: null, ...(back === undefined ? {} : { creditOfId: back }) }, select: { id: true } })
  if (back !== undefined) tools.audit({ action: 'payables.nameInvoice', recordType: RECORD, recordId: credit.id, companyId: credit.companyId, before: { creditOfId: credit.creditOfId }, after: { step: credit.version, creditOfId: back } })
  // Closed by a credit note, and none names it any more: it is open again. One that a person closed stays closed. The close that stands is the one of its time.
  const tie = (await saidOf(tools.tx, [credit.id]))(credit.id).tie
  const close = claim.closedAt && (await tools.tx.auditLog.findFirst({ where: { recordType: CLAIM_RECORD, recordId: claimId, action: 'purchasing.claims.close', at: claim.closedAt }, orderBy: { id: 'desc' }, select: { after: true } }))
  const byCredit = typeof (close?.after as { creditNoteId?: unknown } | null | undefined)?.creditNoteId === 'string' || (tie?.claimId === claimId && tie.claimClosed)
  const opened = claim.status === 'CLOSED' && byCredit && (await tools.tx.supplierInvoice.count({ where: { claimId, status: { not: 'VOIDED' } } })) === 0
  if (opened) await reopenClaimInCommand(tools, claimId, reason)
  const after = await invoiceInCommand(tools.tx, credit.id)
  if (after.status === 'APPROVED' && after.creditOfId) await refreshDraftLines(tools, { id: after.creditOfId, companyId: after.companyId })
  tools.audit({ action: TIE_ACTIONS.UNTIED, recordType: RECORD, recordId: credit.id, companyId: credit.companyId, reason, after: { step: credit.version, supplierClaimId: claimId, claimNumber: claim.number, claimOpened: opened } })
  tools.emit({ type: 'supplier_invoice.claim_untied', subject: credit.id, companyId: credit.companyId, payload: { ...payloadOf(after, claimId), claimOpened: opened } })
  return { claimId, number: claim.number, opened }
}

/** Whether this person may say that a credit note is not for the claim it names. */
async function mayUntie(db: Reader, context: OfficeContext, invoice: InvoiceRow, claim: ClaimFacts): Promise<boolean> {
  const actor = actorOf(context)
  if (can(actor, PAYABLES_MANAGE, scopeOfInvoice(invoice)) && can(actor, PURCHASING_CLAIMS_MANAGE, scopeOfClaim(claim))) return true
  const { tie } = (await saidOf(db, [invoice.id]))(invoice.id)
  return tie !== null && tie.claimId === claim.id && tie.byItself && tie.byId === context.actorId && can(actor, PAYABLES_APPROVE, scopeOfInvoice(invoice))
}
const CLAIM_SCOPE = { id: true, number: true, companyId: true, siteId: true, partyId: true } as const

/** POST /payables/invoices/:invoiceId/not-for-claim: "It is not for this claim": the tie goes, or, before there is one, the question. */
export async function notForClaim(caller: CommandCaller, invoiceId: string, input: { readonly version: number; readonly claimId: string }, idempotencyKey?: string) {
  const { context, invoice: seen } = await officeInvoice(caller, invoiceId, PAYABLES_VIEW)
  if (seen.kind !== 'CREDIT_NOTE') throw new RefusedError([{ code: 'NOT_A_CREDIT_NOTE', ...inWords('A claim is settled by the supplier’s credit note: this is an invoice.', 'Un reclamo si chiude con la nota di credito del fornitore: questa è una fattura.') }])
  const tied = seen.claimId === input.claimId ? await caller.withClient((client) => client.supplierClaim.findUnique({ where: { id: input.claimId }, select: CLAIM_SCOPE })) : null
  if (tied) {
    if (!(await caller.withClient((client) => mayUntie(client, context, seen, tied)))) throw new ForbiddenError()
  } else {
    if (!can(actorOf(context), PAYABLES_MANAGE, scopeOfInvoice(seen))) throw new ForbiddenError()
    const claim = await claimToSay(caller, context, input.claimId)
    if (claim.partyId !== seen.partyId || claim.companyId !== seen.companyId) throw new RefusedError([{ code: 'OTHER_SUPPLIER', ...inWords(`Claim ${claim.number} is of another supplier or company.`, `Il reclamo ${claim.number} è di un altro fornitore o di un’altra società.`) }])
  }
  const { result } = await command(caller, { name: 'payables.notForClaim', idempotencyKey, input: { invoiceId, ...input }, record: invoiceRecord(invoiceId, input.version, { claimId: input.claimId }) }, async (tools) => {
    const invoice = await invoiceInCommand(tools.tx, invoiceId)
    if (invoice.claimId !== (tied ? tied.id : null)) throw new RefusedError([{ code: 'CLAIM_NAMED', ...inWords('Somebody said another claim meanwhile: look again.', 'Qualcuno ha scelto un altro reclamo proprio ora: guarda di nuovo.') }])
    const untied = tied ? await untieInCommand(tools, invoiceId, 'It is not for this claim.', 'body') : null
    if (!untied) {
      const claim = await tools.tx.supplierClaim.findUniqueOrThrow({ where: { id: input.claimId }, select: { number: true } })
      tools.audit({ action: TIE_ACTIONS.NOT_FOR, recordType: RECORD, recordId: invoiceId, companyId: invoice.companyId, after: { step: invoice.version, supplierClaimId: input.claimId, claimNumber: claim.number } })
      tools.emit({ type: 'supplier_invoice.changed', subject: invoiceId, companyId: invoice.companyId, payload: { supplierInvoiceId: invoiceId, partyId: invoice.partyId, status: invoice.status as InvoiceStatus, matchStatus: invoice.matchStatus as MatchStatus, fields: ['claimId'] } })
    }
    return { invoice: await detailInCommand(tools, invoiceId), claimOpened: untied?.opened ?? false }
  })
  return result
}

/** What a credit note's page says about its claim: the one it is for and who may take that off, or who may say which one it is for. */
export async function tieView(db: Reader, context: OfficeContext, invoice: InvoiceRow) {
  if (invoice.kind !== 'CREDIT_NOTE') return { tied: null, ask: null }
  if (invoice.claimId !== null) {
    const claim = await db.supplierClaim.findUnique({ where: { id: invoice.claimId }, select: CLAIM_SCOPE })
    if (!claim) return { tied: null, ask: null }
    const { tie } = (await saidOf(db, [invoice.id]))(invoice.id)
    return { tied: { id: claim.id, number: claim.number, byItself: tie?.claimId === claim.id && tie.byItself, may: invoice.status !== 'VOIDED' && (await mayUntie(db, context, invoice, claim)) }, ask: null }
  }
  const claims = await likelyClaims(db, invoice)
  if (claims.length === 0) return { tied: null, ask: null }
  const people = (await whoMay(db, [PURCHASING_CLAIMS_MANAGE], invoice.companyId, serverClock.now(), PAYABLES_MANAGE)).get(PURCHASING_CLAIMS_MANAGE) ?? []
  return { tied: null, ask: { claims: claims.slice(0, 3).map(({ id, number }) => ({ id, number })), who: people.filter((person) => person.id !== context.actorId).slice(0, 5).map((person) => person.name) } }
}

/** GET /payables/claims/:claimId/credit-notes (payables.view, for a reader of the claim): the credit notes that settle it, or that may be for it. */
export async function claimCredits(caller: CommandCaller, claimId: string) {
  const context = officeOf(caller)
  const actor = actorOf(context)
  return caller.withClient(async (db) => {
    const claim = isUuid(claimId) ? await db.supplierClaim.findUnique({ where: { id: claimId }, select: CLAIM_SCOPE }) : null
    if (!claim || !can(actor, 'purchasing.view', scopeOfClaim(claim))) throw new NotFoundError('Supplier claim not found.')
    if (!can(actor, PAYABLES_VIEW, { companyId: claim.companyId, partyId: claim.partyId })) throw new ForbiddenError()
    const may = can(actor, PAYABLES_MANAGE, { companyId: claim.companyId, partyId: claim.partyId }) && can(actor, PURCHASING_CLAIMS_MANAGE, scopeOfClaim(claim))
    const rows = await db.supplierInvoice.findMany({ where: { claimId, status: { not: 'VOIDED' } }, select: { id: true, number: true, version: true }, orderBy: [{ issueDate: 'asc' }, { id: 'asc' }] })
    const said = await saidOf(db, rows.map((row) => row.id))
    return {
      tied: rows.map((row) => ({ ...row, byItself: said(row.id).tie?.byItself ?? false })),
      mayBe: (await creditsForClaim(db, claimId)).map(({ gross, issueDate, ...row }) => ({ ...row, issueDate: dayOf(issueDate)!, gross: asMoney('cost', gross) })),
      may,
    }
  })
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
      mayBeFor: mayBeFor.map(({ net, kept, ...claim }) => ({ ...claim, net: asMoney('cost', net), kept: kept ? { invoice: kept.invoice, amount: asMoney('cost', kept.amount), open: asMoney('cost', kept.open) } : null })),
      kept: (invoice.kind === 'INVOICE' && invoice.status === 'PAID' ? await keptRows(db, { id: invoice.id }) : []).map(keptView),
      may: can(actor, PAYABLES_MANAGE, scope) && can(actor, PURCHASING_CLAIMS_MANAGE, scope),
      ...(await tieView(db, context, invoice)),
    }
  })
}
