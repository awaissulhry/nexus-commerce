import { saidAlways } from '../../core/errors'
import type { PaidBefore } from '../../documents/model'
import type { DocumentLanguage } from '../../documents/model'
import { formatDate, formatMoney } from '../../documents/format'
import type { MinorUnits } from '../../core/money'
import { UNDO_NOTICE_WAIT_MS } from '../../portal/notifications/undo-wait'
import type { DepositStays } from '../../documents/model'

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
  NO_MAILBOX: saidAlways('No e-mail can go out from this company yet: it has no sending address.', 'Da questa società non può ancora partire una e-mail: manca il suo indirizzo.'),
  NO_CONTACT: saidAlways('No person of the customer has an e-mail address for invoices or orders.', 'Nessuna persona del cliente ha un indirizzo e-mail per fatture o ordini.'),
  NO_PRICES: saidAlways('The login of this person shows no prices, and the invoice shows prices: choose another person.', 'Questa persona non può vedere i prezzi, e la fattura li mostra: scegline un’altra.'),
  BOUNCED: saidAlways('The address bounced or complained before: correct it at the customer first.', 'A questo indirizzo le e-mail tornano indietro: prima correggilo nella scheda del cliente.'),
  NO_PAPER: saidAlways('The PDF is not made yet.', 'Il PDF non è ancora pronto.'),
  NO_RIGHT: saidAlways('The person who pressed may not write e-mails.', 'Chi ha premuto non può scrivere e-mail.'),
  REFUSED: saidAlways('The e-mail was not taken.', 'L’e-mail non è stata presa.'),
  CAME_BACK: saidAlways('The e-mail came back: the address does not take it.', 'L’e-mail è tornata indietro: l’indirizzo non la prende.'),
  OUR_OWN: 'It is our own document about the bill of this supplier: it goes to the tax office, never to them.',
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
  CHANGED: saidAlways('It changed after you pressed: look at it again.', 'È cambiata dopo che hai premuto: guardala di nuovo.'),
  GONE: saidAlways('It is not there any more.', 'Non c’è più.'),
  ALREADY: saidAlways('Somebody else did it already.', 'Lo ha già fatto qualcun altro.'),
  NO_RIGHT: saidAlways('The person who pressed may not do this any more.', 'Chi ha premuto non ha più il permesso.'),
  FAILED: saidAlways('It could not be done, and nothing went out. Press again.', 'Non è riuscito, e non è partito niente. Premi di nuovo.'),
  LINK_PAUSED: saidAlways('The link to the tax office is paused. Switch it on, or send this to the customer only.', 'Il collegamento con l’Agenzia delle Entrate è in pausa: riaccendilo, o manda la fattura solo al cliente.'),
  LINK_SEVERAL: saidAlways('The company has more than one link to the tax office, so nobody can say which to use. Leave one, or send this to the customer only.', 'La società ha più di un collegamento con l’Agenzia delle Entrate, e non si sa quale usare: lasciane uno, o manda la fattura solo al cliente.'),
  DAY_CHANGED: saidAlways('The day changed meanwhile: it would have another date and another number than you saw. Look at it again.', 'È cambiato il giorno: la fattura avrebbe un’altra data e un altro numero. Guardala di nuovo.'),
} as const
export type PressRefused = keyof typeof PRESS_REFUSED

/** The refusals of an Undo. */
export const PRESS_UNDO_REFUSALS = {
  ACTED: saidAlways('It is done already: an invoice that has its number is repaired only with a credit note, a mail that went cannot come back.', 'È già fatta: una fattura con il suo numero si corregge solo con una nota di credito, e una e-mail partita non torna.'),
  TAKEN_BACK: saidAlways('It was taken back already.', 'È già annullata.'),
  REFUSED: saidAlways('It was not done, so there is nothing to take back.', 'Non è stata fatta: non c’è niente da annullare.'),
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
  /** The parts of it that are still asked, each with its day (document `partsStillAsked`). */
  readonly payBy: readonly { readonly dueDate: string; readonly amountMinor: MinorUnits }[]
  /** What is left to pay (0: nothing is asked for). */
  readonly open: MinorUnits
  /** Money they paid for these goods that is not placed on the invoice yet (a deposit without an invoice of its own): it is not asked again. */
  readonly before?: MinorUnits
  /** What is placed on it already. */
  readonly paid?: MinorUnits
  /** What credit notes took off it. */
  readonly credited?: MinorUnits
  /** What they paid before that this invoice does not take: it stays for the next one. */
  readonly kept?: MinorUnits
  /** What becomes of it (absent: it stays for the next invoice). */
  readonly stays?: DepositStays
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
  // The deposits the paper takes off, each with its day; when their money is no longer there, that is told instead (the paper stays as it was).
  const onPaper = facts.creditNote ? [] : (facts.paidBefore ?? []).filter((deposit) => deposit.takenOff)
  const onPaperSum = onPaper.reduce((sum, deposit) => sum + deposit.amountMinor, 0)
  const credited = Math.max(0, facts.credited ?? 0)
  const deposits = onPaper.map((deposit) => (it ? `Acconto pagato il ${day(deposit.day)}: ${money(deposit.amountMinor)}.` : `Deposit paid on ${day(deposit.day)}: ${money(deposit.amountMinor)}.`))
  const rest = it ? `Resta da pagare: ${money(left)}.` : `Still to pay: ${money(left)}.`
  const said = (): string[] => {
    const lines: string[] = []
    if (onPaperSum > already) lines.push(it ? `Dell'acconto scritto sulla fattura ${money(onPaperSum - already)} non è più contato qui.` : `${money(onPaperSum - already)} of the deposit on the invoice is no longer counted here.`)
    else lines.push(...deposits)
    if (credited > 0) lines.push(it ? `Nota di credito: ${money(credited)}.` : `Credit note: ${money(credited)}.`)
    if (left <= 0) lines.push(already > 0 ? (it ? 'È già pagata: grazie.' : 'It is paid already: thank you.') : it ? 'Non c’è più niente da pagare.' : 'Nothing is left to pay.')
    else if (onPaperSum > 0 && already > onPaperSum) lines.push(it ? `In tutto avete pagato ${money(already)}, acconto compreso. ${rest}` : `In all you paid ${money(already)}, the deposit included. ${rest}`)
    else if (onPaperSum === 0 && already > 0) lines.push(it ? `Avete già pagato ${money(already)}: restano ${money(left)}.` : `You paid ${money(already)} already: ${money(left)} is left.`)
    else lines.push(rest)
    return lines
  }
  const paid = facts.creditNote || (already === 0 && credited === 0 && onPaperSum === 0) ? [] : said()
  const stays = facts.creditNote || (facts.kept ?? 0) <= 0 ? [] 
    : facts.stays === 'NOT_HERE'
      ? [it ? `${money(facts.kept!)} del vostro acconto non sono su questa fattura.` : `${money(facts.kept!)} of your deposit is not on this invoice.`]
    : facts.stays === 'OVER'
      ? [it ? `Avete pagato ${money(facts.kept!)} in più di quanto chiede l'ordine: diteci se restituirli o tenerli per il prossimo ordine.` : `You paid ${money(facts.kept!)} more than the order asks: tell us if we send it back or keep it for your next order.`]
      : [it ? `Del vostro acconto restano ${money(facts.kept!)} per la prossima fattura.` : `${money(facts.kept!)} of your deposit stays for your next invoice.`]
  const parts = facts.creditNote || left <= 0 ? [] : facts.payBy
  const by = parts.length === 1 ? (it ? `Da pagare entro il ${day(parts[0]!.dueDate)}.` : `Please pay it by ${day(parts[0]!.dueDate)}.`) : `${it ? 'Da pagare' : 'Please pay'}: ${parts.map((part) => (it ? `${money(part.amountMinor)} entro il ${day(part.dueDate)}` : `${money(part.amountMinor)} by ${day(part.dueDate)}`)).join(', ')}.`
  const pay = parts.length === 0 ? null : `${by} ${it ? 'Il conto è sulla fattura.' : 'The account stands on the invoice.'}`
  const ask = it ? 'Per qualsiasi domanda potete rispondere a questa e-mail.' : 'If you have any question, just reply to this e-mail.'
  const message = facts.message?.trim() || null
  // The person, then the company; one line when both have the same name.
  const person = facts.senderName?.trim() || null
  const sign = person !== null && person.toLowerCase() !== facts.companyName.trim().toLowerCase() ? `${person}\n${facts.companyName}` : facts.companyName
  return {
    subject: `${name.charAt(0).toUpperCase()}${name.slice(1)} ${facts.number}`,
    body: [hello, '', what, ...(paid.length + stays.length > 0 ? ['', ...paid, ...stays] : []), ...(pay ? ['', pay] : []), ...(message ? ['', message] : []), '', ask, '', sign].join('\n'),
  }
}
