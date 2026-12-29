import type { Locale } from '../../email/rules'
import type { ShipmentStatus } from '../shipments'
import { BUSINESS_TIME_ZONE } from '../../core/time'

/**
 * The mail that brings a customer the branded tracking page of a shipment (B-W2b-170; LOG-062), pure: its subject and
 * text in Italian or English (the languages mail has). The link is a bearer key: the API keeps the subject only (the
 * outbound row, no body) and composes the text with the link in memory after its command, like the claim link's mail.
 */

export interface TrackingLinkMail {
  readonly locale: Locale
  readonly companyName: string
  /** The delivery note's legal number (DDT), when there is one: what the customer holds in its hands. Never the office's number of the shipment. */
  readonly deliveryNote: string | null
  readonly orderNumber: string | null
  /** The customer's own reference of the order, said first when known. */
  readonly customerRef: string | null
  readonly status: ShipmentStatus
  readonly carrierName: string | null
  /** The carrier's expected delivery, while packed or on the way. */
  readonly expectedDeliveryAt: Date | null
  /** The clock its day is written on: the company's. */
  readonly timeZone?: string | undefined
  /** Sent because the customer asked for a new link. */
  readonly renewal: boolean
}

const day = (instant: Date, locale: Locale, timeZone: string = BUSINESS_TIME_ZONE): string => new Intl.DateTimeFormat(locale === 'it' ? 'it-IT' : 'en-GB', { timeZone, dateStyle: 'long' }).format(instant)

const TEXT = {
  it: {
    state: (status: ShipmentStatus) => (status === 'PACKED' ? 'è pronto' : status === 'DELIVERED' ? 'è consegnato' : 'è in viaggio'),
    subject: (order: string, state: string) => `Il vostro ordine${order} ${state}`,
    note: (number: string) => ` (DDT ${number})`,
    hello: 'Buongiorno,',
    where: (status: ShipmentStatus, order: string, note: string) =>
      status === 'PACKED'
        ? `il vostro ordine${order} è imballato e attende il corriere${note}.`
        : status === 'DELIVERED'
          ? `il vostro ordine${order} è stato consegnato${note}.`
          : `il vostro ordine${order} è in viaggio${note}.`,
    renewal: (order: string, note: string) => `come richiesto, ecco un nuovo link per seguire il vostro ordine${order}${note}.`,
    carrier: (name: string) => `Corriere: ${name}.`,
    eta: (when: string) => `Consegna prevista: ${when}.`,
    follow: 'Seguitelo da questa pagina, nella vostra lingua: dove si trova, le notizie del corriere e i documenti della spedizione.',
    kept: 'Link personale inviato solo per e-mail.',
    ends: 'La pagina resta aperta fino a 60 giorni dopo la consegna. Se qualcosa non va, dalla stessa pagina potete segnalarcelo.',
  },
  en: {
    state: (status: ShipmentStatus) => (status === 'PACKED' ? 'is ready' : status === 'DELIVERED' ? 'was delivered' : 'is on its way'),
    subject: (order: string, state: string) => `Your order${order} ${state}`,
    note: (number: string) => ` (delivery note ${number})`,
    hello: 'Hello,',
    where: (status: ShipmentStatus, order: string, note: string) =>
      status === 'PACKED'
        ? `your order${order} is packed and waits for the carrier${note}.`
        : status === 'DELIVERED'
          ? `your order${order} was delivered${note}.`
          : `your order${order} is on its way${note}.`,
    renewal: (order: string, note: string) => `as you asked, here is a new link to follow your order${order}${note}.`,
    carrier: (name: string) => `Carrier: ${name}.`,
    eta: (when: string) => `Expected delivery: ${when}.`,
    follow: "Follow it on this page, in your language: where it is, the carrier's news and the shipment's papers.",
    kept: 'A personal link, sent by e-mail only.',
    ends: 'The page stays open until 60 days after delivery. If something is wrong, you can tell us from the same page.',
  },
} as const

/** How the mail names the goods: the order by the customer's own reference, else its own count, else no number at all; and the delivery note. */
const namesOf = (input: TrackingLinkMail): { readonly order: string; readonly note: string } => {
  const order = input.customerRef?.trim() || input.orderNumber
  return { order: order ? ` ${order}` : '', note: input.deliveryNote ? TEXT[input.locale].note(input.deliveryNote) : '' }
}

/**
 * B-W2b-422 (PLT-232): the values of the e-mail template `shipping.tracking_link` (factory-domain templates/mail.ts), so a
 * company's template in use says what this code says: the order (the customer's reference first), the shipment, where it is
 * (or the renewal's words), the carrier and expected delivery lines, the link (`url` null: the words that stand for it, as
 * the stored copy says). Without a template in use the mail is trackingLinkMail's.
 */
export function trackingLinkMailValues(input: TrackingLinkMail, url: string | null): Readonly<Record<string, string>> {
  const words = TEXT[input.locale]
  const { order, note } = namesOf(input)
  const expected = input.expectedDeliveryAt ? day(input.expectedDeliveryAt, input.locale, input.timeZone) : ''
  const facts = [input.carrierName ? words.carrier(input.carrierName) : null, expected ? words.eta(expected) : null].filter((line): line is string => line !== null)
  return {
    'order.number': order.trim(),
    'shipment.number': input.deliveryNote ?? '',
    'shipment.status': words.state(input.status),
    'shipment.where': input.renewal ? words.renewal(order, note) : words.where(input.status, order, note),
    'shipment.facts': facts.join('\n'),
    'carrier.name': input.carrierName ?? '',
    'delivery.expected': expected,
    trackingUrl: url ?? `[${words.kept}]`,
    'company.name': input.companyName,
  }
}

const PAPERS = {
  it: { list: 'I documenti di questa consegna:', all: (until: string) => `Si leggono e si scaricano qui fino al ${until}:`, none: (until: string) => `I documenti di questa consegna si leggono e si scaricano qui fino al ${until}:`, door: 'I documenti' },
  en: { list: 'The papers of this delivery:', all: (until: string) => `You can read and download them here until ${until}:`, none: (until: string) => `You can read and download the papers of this delivery here until ${until}:`, door: 'The papers' },
} as const

/**
 * The papers' own door in the mail that says that the goods left: their link (`url`; null: the words that stand for it in the record's conversation)
 * and what lies behind it, by title. The page of the parcel never shows the delivery note and ends soon after the goods arrived. One mail says both,
 * so nobody gets two for one parcel. It stands under the mail's text, a company's own words too.
 */
export function papersBeside(input: { readonly locale: Locale; readonly expiresAt: Date; readonly titles: readonly string[] }, url: string | null): string {
  const words = PAPERS[input.locale]
  // The last day it opens on every clock of the world.
  const until = day(new Date(input.expiresAt.getTime() - 86_400_000), input.locale, 'UTC')
  const door = `- ${words.door}: ${url ?? `[${TEXT[input.locale].kept}]`}`
  return input.titles.length === 0 ? `${words.none(until)}\n${door}` : [[words.list, ...input.titles.map((title) => `- ${title}`)].join('\n'), `${words.all(until)}\n${door}`].join('\n\n')
}

/** The subject and text; `url` null gives the text without the link (never stored with it). */
export function trackingLinkMail(input: TrackingLinkMail, url: string | null): { readonly subject: string; readonly body: string } {
  const words = TEXT[input.locale]
  const { order, note } = namesOf(input)
  const opening = input.renewal ? words.renewal(order, note) : words.where(input.status, order, note)
  const facts = [input.carrierName ? words.carrier(input.carrierName) : null, input.expectedDeliveryAt ? words.eta(day(input.expectedDeliveryAt, input.locale, input.timeZone)) : null].filter((line): line is string => line !== null)
  const body = [words.hello, opening, ...(facts.length > 0 ? [facts.join('\n')] : []), `${words.follow}\n${url ?? `[${words.kept}]`}`, words.ends].join('\n\n')
  return { subject: words.subject(order, words.state(input.status)), body }
}
