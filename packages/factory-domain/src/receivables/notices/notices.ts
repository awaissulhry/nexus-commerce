import { saidAlways } from '../../core/errors'
import type { CurrencyCode, MinorUnits } from '../../core/money'
import { formatDate, formatMoney } from '../../documents/format'
import type { BusinessDate } from '../../core/time'
import type { LadderStep } from '../ladder'

/**
 * Payment received notices and trusted reminder levels (B-W2b-402; FIN-128, FIN-113; the Owner's rule of 11-13: every
 * message that would go out by itself has a per-company switch, OFF by default), pure.
 *
 *   to staff      a payment recorded: the people who follow the customer and the people whose orders it pays hear it (an
 *                 amount only with the price grain); a deposit paid: the order's maker and who releases production at the
 *                 company hear that production may start (the work orders' deposit gate reads the request PAID at once)
 *   to customer   a bank transfer recorded: an e-mail to the customer's invoice contacts with what arrived and what it paid,
 *                 only while the company's switch (ReceivablesSettings.paymentNoticeToCustomerOn) is on; FAKE mail locally
 *   trusted level a customer's level (Party.reminderTrustedLevel, 1 to 10; null: none): the ladder's e-mail reminders up to
 *                 that level go without a person, only while the company's reminders are switched on and nothing holds them
 * The wording is a placeholder to confirm with the accountant (WORDING_TO_CONFIRM).
 */

export const NOTICE_WORDING_TO_CONFIRM = 'The payment received notice is a placeholder text: confirm its wording with the accountant before switching the notice on.'

export interface PaymentNoticeInput {
  readonly language: 'it' | 'en'
  readonly companyName: string
  readonly customerName: string
  readonly receivedOn: BusinessDate
  readonly currency: CurrencyCode
  readonly amount: MinorUnits
  /** The invoices (and the orders of deposit requests) it was placed on, by their numbers. */
  readonly placed: readonly { readonly number: string; readonly amount: MinorUnits }[]
  /** What of it is not placed yet (kept on account). */
  readonly unplaced: MinorUnits
}

/**
 * The customer's notice in its language (it, else en), said twice. `body` stands in the customer's own chat, read by everybody of theirs: it names no
 * sum. `textWithSums` is what the mail itself says, with the sums, while everybody it goes to reads prices.
 */
export function paymentNoticeMail(input: PaymentNoticeInput): { readonly subject: string; readonly body: string; readonly textWithSums: string } {
  const { language, placed, unplaced } = input
  const it = language === 'it'
  const day = formatDate(input.receivedOn, language)
  const sum = (amount: MinorUnits) => formatMoney(amount, input.currency, language)
  const text = (first: string, lines: readonly string[], left: readonly string[]) =>
    [it ? `Gentile ${input.customerName},` : `Dear ${input.customerName},`, '', first, ...(lines.length > 0 ? ['', it ? 'È stato imputato a:' : 'It was placed on:', ...lines] : []), ...left, '', it ? 'Grazie.' : 'Thank you.', input.companyName].join('\n')
  const rest = placed.length > 0 ? (it ? 'Una parte resta a Vostro credito.' : 'A part of it stays on your account as a credit.') : it ? 'Resta a Vostro credito.' : 'It stays on your account as a credit.'
  return {
    subject: it ? 'Abbiamo ricevuto il vostro pagamento' : 'We received your payment',
    body: text(it ? `abbiamo ricevuto il Vostro pagamento del ${day}.` : `we received your payment of ${day}.`, placed.map((line) => `- ${line.number}`), unplaced > 0 ? ['', rest] : []),
    textWithSums: text(it ? `abbiamo ricevuto il Vostro pagamento di ${sum(input.amount)} del ${day}.` : `we received your payment of ${sum(input.amount)} of ${day}.`, placed.map((line) => `- ${line.number}: ${sum(line.amount)}`), unplaced > 0 ? ['', it ? `Restano a Vostro credito ${sum(unplaced)}.` : `${sum(unplaced)} stays on your account as a credit.`] : []),
  }
}

/** Why a customer's notice did not go by itself (null: it goes). */
export const NOTICE_HELD = {
  SWITCHED_OFF: saidAlways("The company's payment received notice to customers is switched off (the Owner's switch).", 'L’avviso “pagamento arrivato” per i clienti è spento.'),
  NOT_A_TRANSFER: saidAlways('Only a bank transfer (typed, matched from the bank or a Ri.Ba. paid) is told this way: the card provider tells its own.', 'Così si avvisa solo per un bonifico: per una carta avvisa chi fa i pagamenti online.'),
  VOIDED: saidAlways('The payment was voided before the notice went.', 'Il pagamento è stato annullato prima dell’avviso.'),
  NO_CONTACT: saidAlways('Nobody of the customer who sees prices gets invoices by e-mail.', 'Nessuna persona del cliente riceve le fatture per e-mail e può vedere i prezzi.'),
} as const
export type NoticeHeld = keyof typeof NOTICE_HELD

export const MAX_TRUSTED_LEVEL = 10

/** The ladder steps a trusted level lets go without a person (the e-mail ones; a letter or a call always waits). */
export const trustedSteps = (level: number | null, ladder: readonly LadderStep[]): LadderStep[] => (level === null ? [] : ladder.filter((step) => step.level <= level && step.action === 'EMAIL'))

/** Whether a reminder of `level` sent as `action` to a customer of `trustedLevel` may go by itself (the switch and holds aside). */
export const trustedFor = (trustedLevel: number | null, reminder: { readonly level: number; readonly action: string; readonly byHand: boolean }): boolean =>
  trustedLevel !== null && !reminder.byHand && reminder.action === 'EMAIL' && reminder.level <= trustedLevel

export const TRUST_WORDS = {
  NONE: { en: 'Every reminder to this customer waits for a person.', it: 'Ogni sollecito a questo cliente aspetta una persona.' },
  LEVEL: { en: 'E-mail reminders up to level {level} go by themselves while reminders are switched on and nothing holds them; a letter, a call or a higher level waits for a person.', it: 'I solleciti via e-mail fino al livello {level} partono da soli quando i solleciti sono attivi e nulla li trattiene; una lettera, una telefonata o un livello più alto aspettano una persona.' },
} as const

export const trustWords = (level: number | null): { readonly en: string; readonly it: string } =>
  level === null ? TRUST_WORDS.NONE : { en: TRUST_WORDS.LEVEL.en.replace('{level}', String(level)), it: TRUST_WORDS.LEVEL.it.replace('{level}', String(level)) }
