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
  readonly shipmentNumber: string
  /** The order as the party names it (its PO, its own number), when known. Never the office's number. */
  readonly customerRef: string | null
  /** The documents the link shows now, by title. */
  readonly titles: readonly string[]
  /** Whether a declaration of conformity is among them. */
  readonly declaration: boolean
  readonly expiresAt: Date
  /** Sent because the party asked for a new link. */
  readonly renewal: boolean
}

const TEXT = {
  it: {
    subject: (shipment: string, declaration: boolean) => `Spedizione ${shipment}: documenti${declaration ? ' e dichiarazione di conformità' : ''}`,
    hello: 'Buongiorno,',
    left: (shipment: string, order: string) => `ecco i documenti della spedizione ${shipment}${order}. Potete leggerli e scaricarli da questa pagina:`,
    renewal: (shipment: string, order: string) => `come richiesto, ecco un nuovo link ai documenti della spedizione ${shipment}${order}:`,
    order: (ref: string | null) => (ref ? ` (vostro ordine ${ref})` : ''),
    kept: 'Link personale inviato solo per e-mail: non è conservato qui.',
    list: 'Documenti:',
    expires: (when: string) => `Il link funziona fino al ${when}. Quando non si apre più, dalla stessa pagina potete chiederne uno nuovo: lo inviamo a questo indirizzo.`,
  },
  en: {
    subject: (shipment: string, declaration: boolean) => `Shipment ${shipment}: documents${declaration ? ' and declaration of conformity' : ''}`,
    hello: 'Hello,',
    left: (shipment: string, order: string) => `here are the documents of shipment ${shipment}${order}. You can read and download them on this page:`,
    renewal: (shipment: string, order: string) => `as you asked, here is a new link to the documents of shipment ${shipment}${order}:`,
    order: (ref: string | null) => (ref ? ` (your order ${ref})` : ''),
    kept: 'A personal link, sent by e-mail only: it is not kept here.',
    list: 'Documents:',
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
  const order = words.order(input.customerRef)
  const opening = input.renewal ? words.renewal(input.shipmentNumber, order) : words.left(input.shipmentNumber, order)
  const list = input.titles.length > 0 ? [words.list, ...input.titles.map((title) => `- ${title}`)].join('\n') : ''
  const body = [words.hello, `${opening}\n${url ?? `[${words.kept}]`}`, list, words.expires(lastDay(input.expiresAt, input.locale))].filter((part) => part !== '').join('\n\n')
  return { subject: words.subject(input.shipmentNumber, input.declaration), body }
}
