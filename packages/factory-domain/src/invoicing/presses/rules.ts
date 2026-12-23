import type { PaidBefore } from '../../documents/model'
import type { DocumentLanguage } from '../../documents/model'
import { formatDate, formatMoney } from '../../documents/format'
import type { MinorUnits } from '../../core/money'
import { UNDO_NOTICE_WAIT_MS } from '../../portal/notifications/undo-wait'

/**
 * A press about money that waits on the server before it is final (factory-db money-presses.prisma), pure: how long it waits, what it may
 * become, why a part of it was not done, and the words of the mail an invoice goes with. The button "Undo" stands for ten seconds on the
 * screen; the server waits a little longer, so a press on Undo in the last second still arrives in time.
 */

export const PRESS_KINDS = ['INVOICE_SEND', 'REMINDER_SEND'] as const
export type PressKind = (typeof PRESS_KINDS)[number]
export const PRESS_STATUSES = ['WAITING', 'TAKEN_BACK', 'REFUSED', 'ACTED', 'DONE'] as const
export type PressStatus = (typeof PRESS_STATUSES)[number]

export const PRESS_WAIT_MS = UNDO_NOTICE_WAIT_MS
/** The seconds the screen shows Undo for. */
export const PRESS_UNDO_SECONDS = 10
/** What each further row of one press adds to its wait: half of it to ask the row, half to take it back. */
export const PRESS_ROW_MS = 1000
/** So long after its time a press that is not done is worth a person's look (the worker tries again by itself meanwhile). */
export const PRESS_LATE_MS = 5 * 60_000
/** At most this many rows in one press ("Invoice and send 12"). */
export const MAX_PRESSES = 50

/** The one moment a whole press goes at: all its rows together, with room to ask each and to take each back. */
export const pressGoesAt = (pressed: Date, rows: number): Date => new Date(pressed.getTime() + PRESS_WAIT_MS + (Math.max(1, rows) - 1) * PRESS_ROW_MS)
/** What stays of the wait for the server itself once the screen's seconds are over: the Undo's own way, row after row. */
const undoRoomMs = (rows: number): number => PRESS_WAIT_MS - PRESS_UNDO_SECONDS * 1000 - 1000 + ((Math.max(1, rows) - 1) * PRESS_ROW_MS) / 2
/** Another row is still asked: whoever pressed keeps the full seconds of Undo after it. */
export const mayAskAnother = (goesAt: Date, now: Date, rows: number): boolean => goesAt.getTime() - now.getTime() >= PRESS_UNDO_SECONDS * 1000 + undoRoomMs(rows)
/** The seconds of Undo that are really left when the answer goes out: never more than the server still keeps. */
export const undoSecondsLeft = (goesAt: Date, now: Date, rows: number): number => Math.min(PRESS_UNDO_SECONDS, Math.max(1, Math.floor((goesAt.getTime() - now.getTime() - undoRoomMs(rows)) / 1000)))

/** How long a job still waits for the press's time (never below 0). */
export const pressWaitMs = (goesAt: Date | string, now: Date): number => Math.max(0, new Date(goesAt).getTime() - now.getTime())

/** Why the mail with the paper did not go; the screen words them and offers the link, the download and WhatsApp beside it. */
export const MAIL_NOT_SENT = {
  NO_MAILBOX: 'No e-mail can go out from this company yet: it has no sending address.',
  NO_CONTACT: 'No person of the customer has an e-mail address for invoices or orders.',
  BOUNCED: 'The address bounced or complained before: correct it at the customer first.',
  NO_PAPER: 'The PDF is not made yet.',
  NO_RIGHT: 'The person who pressed may not write e-mails.',
  REFUSED: 'The e-mail was not taken.',
  CAME_BACK: 'The e-mail came back: the address does not take it.',
} as const
export type MailNotSent = keyof typeof MAIL_NOT_SENT
export const MAIL_STATES = ['NOT_ASKED', 'QUEUED', 'NOT_SENT'] as const
export type MailState = (typeof MAIL_STATES)[number]
export const TAX_OFFICE_STATES = ['NOT_ASKED', 'SENT', 'NOT_SENT'] as const
export type TaxOfficeState = (typeof TAX_OFFICE_STATES)[number]

/** What became of a press's parts (MoneyPress.outcome). */
export interface PressOutcome {
  readonly number?: string | null
  readonly mail?: { readonly state: MailState; readonly problem?: MailNotSent | null; readonly emailId?: string | null; readonly to?: readonly string[] }
  readonly taxOffice?: { readonly state: TaxOfficeState; readonly problem?: string | null }
}

/** Why a press was refused when its time came, beside the checks of the issue itself. */
export const PRESS_REFUSED = {
  CHANGED: 'It changed after you pressed: look at it again.',
  GONE: 'It is not there any more.',
  ALREADY: 'Somebody else did it already.',
  NO_RIGHT: 'The person who pressed may not do this any more.',
  FAILED: 'It could not be done, and nothing went out. Press again.',
  DAY_CHANGED: 'The day changed meanwhile: it would have another date and another number than you saw. Look at it again.',
} as const
export type PressRefused = keyof typeof PRESS_REFUSED

/** The refusals of an Undo. */
export const PRESS_UNDO_REFUSALS = {
  ACTED: 'It is done already: an invoice that has its number is repaired only with a credit note, a mail that went cannot come back.',
  TAKEN_BACK: 'It was taken back already.',
  REFUSED: 'It was not done, so there is nothing to take back.',
} as const
export type PressUndoRefusal = keyof typeof PRESS_UNDO_REFUSALS
export const pressUndoRefusal = (status: PressStatus): PressUndoRefusal | null => (status === 'WAITING' ? null : status === 'DONE' ? 'ACTED' : status)

/** What stands in a list as one row for each customer: goods that left together become one invoice (one customer, one company, one money). */
export interface PickedGoods {
  readonly companyId: string
  readonly partyId: string
  readonly currency: string
  readonly ddtId: string | null
  readonly shipmentId: string | null
  readonly salesOrderId?: string | null
  /** The day they left (YYYY-MM-DD): one invoice holds the delivery notes of one month. */
  readonly leftOn: string
  /** The payment terms their orders were made with: goods sold on 90 days do not fall due with goods sold on 30. */
  readonly terms?: string | undefined
}
export interface GoodsAsk {
  readonly ddtIds?: readonly string[]
  readonly shipmentId?: string
  readonly salesOrderId?: string
}
/**
 * One invoice for each customer of what was picked: their delivery notes of one month and of the same payment terms together (one deferred
 * invoice holds one month);
 * goods that left without a delivery note each their own (the law asks an immediate invoice for them). In the order they were picked.
 */
export function onePerCustomer(picked: readonly PickedGoods[]): GoodsAsk[] {
  const together = new Map<string, string[]>()
  const asks: (GoodsAsk | { readonly key: string })[] = []
  for (const row of picked) {
    if (row.ddtId) {
      const key = `${row.companyId}|${row.partyId}|${row.currency}|${row.leftOn.slice(0, 7)}|${row.terms ?? ''}`
      const ids = together.get(key)
      if (ids) {
        if (!ids.includes(row.ddtId)) ids.push(row.ddtId)
      } else {
        together.set(key, [row.ddtId])
        asks.push({ key })
      }
    } else if (row.shipmentId) asks.push({ shipmentId: row.shipmentId, ...(row.salesOrderId ? { salesOrderId: row.salesOrderId } : {}) })
  }
  return asks.map((ask) => ('key' in ask ? { ddtIds: together.get(ask.key)! } : ask))
}

/** The sums a person saw before the press: the whole invoice beside the list, or only the goods of the rows that were ticked. */
export interface SeenSums {
  readonly gross?: MinorUnits | undefined
  readonly goods?: MinorUnits | undefined
}
/** The invoice is not the one that was seen: a price or a quantity changed in between. The goods of the list are added up size by size, so some cents of rounding are no change. */
export const seenOtherwise = (seen: SeenSums, now: { readonly gross: MinorUnits; readonly goodsLines: readonly MinorUnits[] }): boolean =>
  (seen.gross !== undefined && seen.gross !== now.gross) || (seen.goods !== undefined && Math.abs(seen.goods - now.goodsLines.reduce((sum, net) => sum + net, 0)) > now.goodsLines.length * 5)

export interface InvoiceMailFacts {
  readonly language: DocumentLanguage
  readonly creditNote: boolean
  readonly number: string
  readonly issueDate: string
  readonly total: MinorUnits
  readonly currency: string
  readonly dueDate: string | null
  /** What is left to pay (0: nothing is asked for). */
  readonly open: MinorUnits
  /** Money they paid for these goods that is not placed on the invoice yet (a deposit without an invoice of its own): it is not asked again. */
  readonly before?: MinorUnits
  /** What is placed on it already. */
  readonly paid?: MinorUnits
  /** What they paid before that this invoice does not take: it stays for the next one. */
  readonly kept?: MinorUnits
  readonly orders: readonly string[]
  readonly contactName: string | null
  readonly companyName: string
  /** A sentence of the person who sends it. */
  readonly message?: string | null
  readonly senderName?: string | null
  /** What the customer paid before, as the paper takes it off (a company outside Italy). */
  readonly paidBefore?: readonly PaidBefore[] | undefined
}

/** The mail an invoice (or a credit note) goes with, its PDF attached. Italian, or English for every other language. */
export function invoiceMail(facts: InvoiceMailFacts): { readonly subject: string; readonly body: string } {
  const it = facts.language === 'it'
  const day = (value: string) => formatDate(value, facts.language)
  const money = (amount: MinorUnits) => formatMoney(amount, facts.currency, facts.language)
  const name = facts.creditNote ? (it ? 'nota di credito' : 'credit note') : it ? 'fattura' : 'invoice'
  const orders = facts.orders.length > 0 ? (it ? ` (ordine ${facts.orders.join(', ')})` : ` (order ${facts.orders.join(', ')})`) : ''
  const hello = it ? (facts.contactName ? `Gentile ${facts.contactName},` : 'Buongiorno,') : facts.contactName ? `Dear ${facts.contactName},` : 'Hello,'
  const what = facts.creditNote
    ? it
      ? `in allegato trovate la nota di credito n. ${facts.number} del ${day(facts.issueDate)}${orders}: ${money(facts.total)}.`
      : `attached is credit note ${facts.number} of ${day(facts.issueDate)}${orders}: ${money(facts.total)}.`
    : it
      ? `in allegato trovate la fattura n. ${facts.number} del ${day(facts.issueDate)}${orders}: ${money(facts.total)}.`
      : `attached is invoice ${facts.number} of ${day(facts.issueDate)}${orders}: ${money(facts.total)}.`
  const before = Math.min(Math.max(0, facts.before ?? 0), facts.open)
  const left = facts.open - before
  const already = before + Math.max(0, facts.paid ?? 0)
  // The deposits the paper takes off, each with its day; none is told once its money is no longer there (given back since).
  const onPaper = (facts.paidBefore ?? []).filter((deposit) => deposit.takenOff)
  const onPaperSum = onPaper.reduce((sum, deposit) => sum + deposit.amountMinor, 0)
  const deposits = facts.creditNote || already < onPaperSum ? [] : onPaper.map((deposit) => (it ? `Acconto pagato il ${day(deposit.day)}: ${money(deposit.amountMinor)}.` : `Deposit paid on ${day(deposit.day)}: ${money(deposit.amountMinor)}.`))
  const rest = deposits.length > 0 && already === onPaperSum ? (it ? `Resta da pagare: ${money(left)}.` : `Still to pay: ${money(left)}.`) : it ? `Avete già pagato ${money(already)}: restano ${money(left)}.` : `You paid ${money(already)} already: ${money(left)} is left.`
  const paid = facts.creditNote || already <= 0 ? null : left > 0 ? rest : it ? 'È già pagata: grazie.' : 'It is paid already: thank you.'
  const stays = facts.creditNote || (facts.kept ?? 0) <= 0 ? null : it ? `Del vostro acconto restano ${money(facts.kept!)} per la prossima fattura.` : `${money(facts.kept!)} of your deposit stays for your next invoice.`
  const pay = facts.creditNote || left <= 0 ? null : facts.dueDate ? (it ? `Da pagare entro il ${day(facts.dueDate)}. Il conto è sulla fattura.` : `Please pay it by ${day(facts.dueDate)}. The account stands on the invoice.`) : null
  const ask = it ? 'Per qualsiasi domanda potete rispondere a questa e-mail.' : 'If you have any question, just reply to this e-mail.'
  const message = facts.message?.trim() || null
  const sign = [facts.senderName?.trim() || null, facts.companyName].filter((line): line is string => line !== null).join('\n')
  return {
    subject: it ? `${name.charAt(0).toUpperCase()}${name.slice(1)} ${facts.number} — ${facts.companyName}` : `${name.charAt(0).toUpperCase()}${name.slice(1)} ${facts.number} — ${facts.companyName}`,
    body: [hello, '', what, ...(paid || stays ? ['', ...(paid ? [...deposits, paid] : []), ...(stays ? [stays] : [])] : []), ...(pay ? ['', pay] : []), ...(message ? ['', message] : []), '', ask, '', sign].join('\n'),
  }
}
