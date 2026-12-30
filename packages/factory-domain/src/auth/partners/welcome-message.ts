import { nameIn } from '../../core/names'
import { BUSINESS_TIME_ZONE } from '../../core/time'
import type { PartnerKind } from './kinds'

/**
 * The few words an office person sends with the link of a first visit (WhatsApp, a message of their own): in the invited PERSON's
 * language, not the office's. Pure. The link stands on its own line, so a phone makes it a link; the words say it works once, until
 * when, and ask not to pass it on.
 */

export interface WelcomeMessage {
  readonly locale: 'it' | 'en'
  /** The invited person, as the message greets them (their first name). */
  readonly name: string
  /** Who sends it ("Sam Sales"), as the person knows them. */
  readonly from: string
  /** The factory, as partners know it. */
  readonly factory: string
  readonly link: string
  readonly expiresAt: Date
  /** The clock its day is written on: the company's. */
  readonly timeZone?: string | undefined
  /** What the person comes for: a supplier's or a workshop's reads our orders, an accountant (GUEST) our books. Absent: a customer's. */
  readonly kind?: PartnerKind | null | undefined
  /** They used the portal before: the link sets a new password, it is no first visit. */
  readonly again?: boolean | undefined
  /** With `again`: a person without a password; the link signs them in and lives 15 minutes. */
  readonly signIn?: boolean | undefined
}

/** The first word of a name ("Paolo Prova" → "Paolo"); the name itself when it is one word. */
export const firstName = (name: string): string => name.trim().split(/\s+/)[0] ?? ''

const dayOf = (at: Date, locale: 'it' | 'en', timeZone: string = BUSINESS_TIME_ZONE): string => new Intl.DateTimeFormat(locale === 'it' ? 'it-IT' : 'en-GB', { day: 'numeric', month: 'long', timeZone }).format(at)

const READS_OUR_ORDERS = { it: 'Qui leggete i nostri ordini, ci dite quando parte la merce e ci scrivete:', en: 'Here you read our orders, tell us when the goods leave and write to us:' } as const
const COMES_FOR: Readonly<Record<PartnerKind, { readonly it: string; readonly en: string }>> = {
  CUSTOMER: { it: 'Qui ci mandate gli ordini, vedete i vostri modelli e ci scrivete:', en: 'Here you send us orders, see your designs and write to us:' },
  SUPPLIER: READS_OUR_ORDERS,
  SUBCONTRACTOR: READS_OUR_ORDERS,
  GUEST: { it: 'Qui trovate i nostri file contabili e ci scrivete:', en: 'Here you find our accounting files and write to us:' },
}

export function welcomeMessage(input: WelcomeMessage): string {
  const until = dayOf(input.expiresAt, input.locale, input.timeZone)
  const name = firstName(input.name)
  const from = firstName(input.from)
  const of = (words: string): string => nameIn(words, 'factory', input.factory)
  if (input.signIn) {
    return input.locale === 'it'
      ? `Buongiorno ${name}, sono ${from} ${of('di {factory}.')} Con questo link entrate nel portale:\n${input.link}\nFunziona una volta sola, per 15 minuti. Per favore non inoltratelo.`
      : `Hello ${name}, this is ${from} ${of('from {factory}.')} With this link you sign in to the portal:\n${input.link}\nIt works once, for 15 minutes. Please do not pass it on.`
  }
  if (input.locale === 'it') {
    const why = input.again ? 'Con questo link scegliete una nuova password:' : COMES_FOR[input.kind ?? 'CUSTOMER'].it
    return `Buongiorno ${name}, sono ${from} ${of('di {factory}.')} ${why}\n${input.link}\nFunziona una volta sola, fino al ${until}. Per favore non inoltratelo.`
  }
  const why = input.again ? 'With this link you choose a new password:' : COMES_FOR[input.kind ?? 'CUSTOMER'].en
  return `Hello ${name}, this is ${from} ${of('from {factory}.')} ${why}\n${input.link}\nIt works once, until ${until}. Please do not pass it on.`
}
