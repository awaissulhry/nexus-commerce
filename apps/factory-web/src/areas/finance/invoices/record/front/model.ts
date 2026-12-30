import { isSelfInvoiceDocType } from '@nexus/factory-domain/invoicing/self-invoices/self-invoices'
import type { Checks, Invoice, Related, Sdi } from '../../../_shared/api'
import { checkOf, dueDateOf, PAYABLE, sdiErrorKey, rejectionOf, type Phrase } from '../../../_shared/model'
import type { MailState, Press } from '../../desk/api'
import type { PriceCheck } from '../../../../sales/orders/price-check/api'
import { isStop } from '../../desk/model'

/** The front of one invoice, pure: what is right and what is not before it goes, what happened after, its money in lines. */
export type TaxOffice = 'accountant' | 'none' | 'paused' | 'several' | 'practice' | 'linked' | null

export interface CheckRow {
  readonly key: string
  readonly state: 'ok' | 'stop' | 'warning'
  readonly words: Phrase & { readonly from: 'finance' | 'finance-desk' }
  readonly fix: ReturnType<typeof checkOf>['fix']
}
/**
 * "Before it goes": the two things a person looks for (the customer with their tax number, every piece with a price) and whatever is not
 * right yet. A stop is repaired first; a warning may be passed with a reason.
 */
export function checkRows(invoice: Pick<Invoice, 'lines' | 'docType'>, checks: Pick<Checks, 'problems'> | null): CheckRow[] {
  if (!checks) return []
  const rows = checks.problems.map((problem, index): CheckRow => {
    const said = checkOf(problem)
    return { key: `${problem.code}|${problem.path}|${index}`, state: isStop(problem) ? 'stop' : 'warning', words: { key: said.key, ...(said.params ? { params: said.params } : {}), from: 'finance' }, fix: said.fix }
  })
  const pieces = invoice.lines.filter((line) => line.kind === 'GOODS').reduce((sum, line) => sum + Number(line.quantity), 0)
  const party = rows.some((row) => row.fix === 'party')
  const lines = rows.some((row) => row.fix === 'lines')
  return [
    ...(party ? [] : [{ key: 'party', state: 'ok' as const, words: { key: isSelfInvoiceDocType(invoice.docType) ? 'front.ok.supplier' : 'front.ok.party', from: 'finance-desk' as const }, fix: 'none' as const }]),
    ...(lines || pieces === 0 ? [] : [{ key: 'price', state: 'ok' as const, words: { key: 'front.ok.price', params: { count: pieces }, from: 'finance-desk' as const }, fix: 'none' as const }]),
    ...rows,
  ]
}

/** A line the customer names another price for than the order: said, never a stop. */
export interface TheirPrice {
  readonly lineId: string
  readonly label: string
  readonly theirs: string
  readonly ours: string
}
/** The lines of this invoice whose price the customer sees otherwise (their unit price, else what they reckon for the line), not accepted by hand. */
export function theirPricesOf(invoice: Pick<Invoice, 'lines'>, check: PriceCheck | null, say: (amount: number) => string): TheirPrice[] {
  if (!check || check.accepted) return []
  const here = new Set(invoice.lines.flatMap((line) => (line.salesOrderLineId ? [line.salesOrderLineId] : [])))
  return check.lines
    .filter((line) => here.has(line.lineId) && line.priceMatch === 'NOT_EQUAL' && (line.row?.unitPrice != null || line.brandAmount !== null))
    .map((line) => ({ lineId: line.lineId, label: line.label, ...(line.row?.unitPrice != null ? { theirs: say(Math.round(Number(line.row.unitPrice) * 100)), ours: say(Math.round(Number(line.ourUnitPrice) * 100)) } : { theirs: say(line.brandAmount!), ours: say(line.ourAmount) }) }))
}

export interface HappenedRow {
  readonly key: string
  readonly state: 'done' | 'now' | 'next' | 'bad'
  readonly words: Phrase
  readonly at: string | null
  /** A day (YYYY-MM-DD), when it is no moment. */
  readonly day?: string | null
  readonly by?: string | null
}
/** The accountant gives the company's invoices in, and a person said of this one that it stays with the app (Settings, "keep it in To do"). */
export const keptHere = (sdi: Pick<Sdi, 'canSend' | 'wentAnotherWay'> | null | undefined): boolean => sdi?.canSend === true && sdi.wentAnotherWay === false
/** "What happened": the number, each mail, what the tax office said, the wait for the money, paid. */
export function happenedOf(invoice: Pick<Invoice, 'number' | 'issuedAt' | 'status' | 'docType' | 'openAmount' | 'paymentTerms'>, mail: MailState | null, sdi: Sdi | null, taxOffice: TaxOffice | undefined, today: string): HappenedRow[] {
  const rows: HappenedRow[] = [{ key: 'number', state: 'done', words: { key: 'front.did.number', params: { number: invoice.number ?? '—' } }, at: invoice.issuedAt }]
  for (const sent of [...(mail?.sent ?? [])].reverse()) {
    const back = ['BOUNCED', 'COMPLAINED', 'FAILED'].includes(sent.status)
    rows.push({ key: `mail|${sent.id}`, state: back ? 'bad' : 'done', words: { key: back ? 'front.did.mailBack' : 'front.did.mail', params: { to: sent.to.join(', ') } }, at: sent.at, by: sent.by })
  }
  if (mail && mail.sent.length === 0 && mail.problem !== 'OUR_OWN') rows.push({ key: 'mail', state: 'next', words: { key: 'front.did.noMail' }, at: null })
  // The app never hears whether the accountant did it: it says who has it, and no more. One that a person kept for the app when the accountant took
  // over is not with the accountant.
  if (taxOffice === 'accountant' && invoice.status === 'ISSUED') rows.push(keptHere(sdi) ? { key: 'tax', state: 'next', words: { key: 'front.did.taxNot' }, at: null } : { key: 'tax', state: 'now', words: { key: 'front.did.taxAccountant' }, at: null })
  if (taxOffice && taxOffice !== 'none' && taxOffice !== 'accountant') {
    const last = sdi?.sends.at(-1) ?? null
    if (invoice.status === 'REJECTED') {
      const code = sdi ? (rejectionOf(sdi)?.errors[0]?.code ?? null) : null
      rows.push({ key: 'tax', state: 'bad', words: { key: 'front.did.taxNo' }, at: last?.outcomeAt ?? null, ...(code && sdiErrorKey(code) ? { by: null } : {}) })
    } else if (invoice.status === 'DELIVERED' || invoice.status === 'NOT_DELIVERABLE') rows.push({ key: 'tax', state: 'done', words: { key: invoice.status === 'DELIVERED' ? 'front.did.taxYes' : 'front.did.taxDrawer' }, at: last?.outcomeAt ?? null })
    else if (invoice.status === 'SENT') rows.push({ key: 'tax', state: 'now', words: { key: 'front.did.taxWaits' }, at: last?.sentAt ?? null })
    else rows.push({ key: 'tax', state: 'next', words: { key: 'front.did.taxNot' }, at: null })
  }
  if (PAYABLE.includes(invoice.docType) && invoice.openAmount !== undefined) {
    const due = dueDateOf(invoice)
    if (invoice.openAmount > 0) {
      rows.push({ key: 'wait', state: due && due < today ? 'bad' : 'now', words: { key: due && due < today ? 'front.did.late' : 'front.did.waits' }, at: null, day: due })
      rows.push({ key: 'paid', state: 'next', words: { key: 'front.did.paid' }, at: null })
    } else rows.push({ key: 'paid', state: 'done', words: { key: 'front.did.paid' }, at: null })
  }
  return rows
}

export interface CameIn {
  readonly allocationId: string
  readonly paymentId: string
  readonly reference: string
  readonly day: string
  readonly amount: number | undefined
}
/** The money on this invoice now: a payment taken off it again is not there. */
export const cameInOf = (related: Pick<Related, 'payments'> | null): CameIn[] =>
  (related?.payments ?? []).filter((row) => row.reversalOfId === null && !row.reversed && (row.amount ?? 1) > 0).map((row) => ({ allocationId: row.allocationId, paymentId: row.paymentId, reference: row.externalRef, day: row.receivedOn, amount: row.amount }))

/** The press that waits on this draft, or was refused. */
export const pressOn = (presses: readonly Press[], invoiceId: string): Press | null => presses.find((press) => press.recordId === invoiceId && ['WAITING', 'ACTED', 'REFUSED'].includes(press.status)) ?? null
