import type { Locale } from '../../email/rules'

/**
 * The mail that brings a party its shipment's documents link (B-W1-49; LOG-020; SAL-099), pure: its subject and its
 * text, in Italian or English (the languages mail has; email/rules localeOf). The text is a record mail on the
 * shipment's thread, so the API stores it as the thread's message — but the link is a bearer key, so the stored text
 * never holds it: `url` null writes the line the thread keeps instead. The mail itself (with the link) is composed in
 * memory and sent at once, like a sign-in mail.
 */

export interface DocumentsLinkMail {
  readonly locale: Locale
  /** The delivery note's legal number (DDT), when there is one. Never the office's number of the shipment. */
  readonly deliveryNote: string | null
  /** The order as the party names it (its PO, its own number), when known. Never the office's number. */
  readonly customerRef: string | null
  /** The documents the link shows now, by title. */
  readonly titles: readonly string[]
  readonly expiresAt: Date
  /** Sent because the party asked for a new link. */
  readonly renewal: boolean
}

const TEXT = {
  it: {
    subject: (order: string) => `Documenti del vostro ordine${order}`,
    hello: 'Buongiorno,',
    left: (order: string, note: string) => `ecco i documenti del vostro ordine${order}${note}. Potete leggerli e scaricarli da questa pagina:`,
    renewal: (order: string, note: string) => `come richiesto, ecco un nuovo link ai documenti del vostro ordine${order}${note}:`,
    note: (number: string) => ` (DDT ${number})`,
    kept: 'Link personale inviato solo per e-mail: non è conservato qui.',
    list: 'Documenti:',
    expires: (when: string) => `Il link funziona fino al ${when}. Quando non si apre più, dalla stessa pagina potete chiederne uno nuovo: lo inviamo a questo indirizzo.`,
  },
  en: {
    subject: (order: string) => `The papers of your order${order}`,
    hello: 'Hello,',
    left: (order: string, note: string) => `here are the papers of your order${order}${note}. You can read and download them on this page:`,
    renewal: (order: string, note: string) => `as you asked, here is a new link to the papers of your order${order}${note}:`,
    note: (number: string) => ` (delivery note ${number})`,
    kept: 'A personal link, sent by e-mail only: it is not kept here.',
    list: 'Papers:',
    expires: (when: string) => `The link works until ${when}. When it no longer opens, you can ask for a new one on the same page: we send it to this address.`,
  },
} as const

const DAY = 86_400_000
/** The last day it opens on every clock of the world: nobody has to know which one the hour is of. */
const lastDay = (expiresAt: Date, locale: Locale): string => dayOf(new Date(expiresAt.getTime() - DAY), locale)

const dayOf = (date: Date, locale: Locale): string => new Intl.DateTimeFormat(locale === 'it' ? 'it-IT' : 'en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }).format(date)

/** A title as the mail lists it: a note that was annulled and a paper that was wrong say so, `rightOne`: with the right one beside it. */
export function countsNoMore(title: string, entry: { readonly annulled: boolean; readonly replacedOn: string | null }, locale: Locale, rightOne: boolean): string {
  if (entry.annulled) return `${title} (${locale === 'it' ? 'annullato, non vale più' : 'annulled, not valid any more'})`
  if (entry.replacedOn === null) return title
  const words = locale === 'it' ? (rightOne ? 'sostituita il' : 'non vale più dal') : rightOne ? 'replaced on' : 'not valid since'
  return `${title} (${words} ${dayOf(new Date(`${entry.replacedOn}T00:00:00Z`), locale)})`
}

/** The subject and text; `url` null gives the text the thread keeps (no link). */
export function documentsLinkMail(input: DocumentsLinkMail, url: string | null): { readonly subject: string; readonly body: string } {
  const words = TEXT[input.locale]
  const order = input.customerRef ? ` ${input.customerRef}` : ''
  const note = input.deliveryNote ? words.note(input.deliveryNote) : ''
  const opening = input.renewal ? words.renewal(order, note) : words.left(order, note)
  const list = input.titles.length > 0 ? [words.list, ...input.titles.map((title) => `- ${title}`)].join('\n') : ''
  const body = [words.hello, `${opening}\n${url ?? `[${words.kept}]`}`, list, words.expires(lastDay(input.expiresAt, input.locale))].filter((part) => part !== '').join('\n\n')
  return { subject: words.subject(order), body }
}
