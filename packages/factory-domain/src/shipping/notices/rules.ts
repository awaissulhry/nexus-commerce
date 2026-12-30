import { saidAlways } from '../../core/errors'
import { businessDate } from '../../core/time'
import { trackingPageOf } from '../labels/tracking'
import { hasTestLabel } from '../exceptions/rules'
import { sizeOnPaper } from '../../product/styles/to-measure'

/**
 * The shipping notice to the customer (B-W2b-398; LOG-061 "Shipping notice to the customer"; design warehouse.shipments
 * Tracking & delivery › "Customer notice": the shipping mail to the customer in their language, sent at, to whom,
 * delivery state, Send again), pure. apps/factory-api's modules/shipping/notices sends it.
 *
 *   by itself   when the goods leave (SHIPPED) with their tracking numbers: only while the site's switch
 *               ShippingSettings.customerNoticeOn is on (OFF by default: the Owner's rule of 11-13, a message that goes out
 *               by itself waits for his switch), once per shipment. It is no mail of its own: the one mail that says that the
 *               goods left then lists the parcels too, and stands as the notice (tracking-link/make)
 *   by hand     "Send again" from the shipment (shipping.manage): a person's act, not held by the switch
 *   never       a shipment with a TEST label (B-W2b-390): no customer ever gets a TEST tracking number; a shipment that has
 *               not left, or was cancelled; one without a tracking number (our own van, the customer collects)
 *
 * The mail says, in the customer's language (the contact's, else the customer's, else the order's): the customer's
 * reference and our order, the carrier, the expected day, each parcel's tracking number and carrier page (https only) and
 * what is in it (style, colour, sizes and pieces). Never a price, never a person of ours.
 */

export const NOTICE_TEMPLATE = 'shipping.customer_notice'

export const NOTICE_HELD = ['SWITCH_OFF', 'NOT_LEFT', 'CANCELLED', 'TEST_LABELS', 'NO_TRACKING', 'NO_RECIPIENT', 'SENT'] as const
export type NoticeHeld = (typeof NOTICE_HELD)[number]

export const NOTICE_HELD_WORDS: Readonly<Record<NoticeHeld, string>> = Object.freeze({
  SWITCH_OFF: saidAlways("The site's customer notice is off (Shipping settings): nothing is mailed by itself; Send again mails it by hand.", 'L’avviso al cliente di questo stabilimento è spento (impostazioni di spedizione): nulla parte da solo; «Invia di nuovo» lo manda a mano.'),
  NOT_LEFT: saidAlways('The goods have not left yet: the notice goes when they leave with their tracking numbers.', 'La merce non è ancora partita: l’avviso va quando parte con i suoi numeri di tracciamento.'),
  CANCELLED: saidAlways('The shipment is cancelled: no notice goes.', 'La spedizione è annullata: non va nessun avviso.'),
  TEST_LABELS: saidAlways('The shipment left with TEST labels (test mode): no customer ever gets a TEST tracking number.', 'La spedizione è partita con etichette di PROVA: nessun cliente riceve mai un numero di prova.'),
  NO_TRACKING: saidAlways('The shipment has no carrier tracking number (our own van, or the customer collects): there is nothing to follow.', 'La spedizione non ha un numero del corriere (va con il nostro furgone o la ritira il cliente): non c’è nulla da seguire.'),
  NO_RECIPIENT: saidAlways('The customer has no active orders contact with an e-mail address: add one on the customer first.', 'Il cliente non ha un contatto attivo per gli ordini con un indirizzo e-mail: prima aggiungine uno.'),
  SENT: saidAlways('The notice of this shipment was sent already.', 'L’avviso di questa spedizione è già andato.'),
})

export const noticeHeldPath = (code: NoticeHeld): string => `refusal/${code}`

export interface NoticeFacts {
  readonly status: string
  /** B-OS-022 (order shipments 1/1): `manualTrackingNumber` — the number typed by hand for a parcel no label tracks. */
  readonly parcels: readonly { readonly carrierParcelId: string | null; readonly trackingNumber: string | null; readonly manualTrackingNumber?: string | null }[]
  /** B-W2b-390: a carrier booked by hand has its tracking number typed on the shipment. */
  readonly manualTrackingNumber: string | null
  readonly recipients: number
  readonly switchOn: boolean
  /** Sent by itself (the leaving handler) or by a person. */
  readonly automatic: boolean
  /** A notice of this shipment was sent by itself before (the automatic one goes once). */
  readonly sentBefore: boolean
}

/** Why the notice does not go now; null: it goes. */
export function noticeHeld(facts: NoticeFacts): NoticeHeld | null {
  if (facts.status === 'CANCELLED') return 'CANCELLED'
  if (facts.status !== 'SHIPPED' && facts.status !== 'DELIVERED' && facts.status !== 'RETURNED') return 'NOT_LEFT'
  if (hasTestLabel(facts.parcels) || (facts.manualTrackingNumber ?? '').startsWith('TEST-')) return 'TEST_LABELS'
  // B-OS-022: a parcel's number typed by hand is something to follow too.
  if (!facts.parcels.some((parcel) => parcel.trackingNumber !== null || Boolean(parcel.manualTrackingNumber)) && !facts.manualTrackingNumber) return 'NO_TRACKING'
  if (facts.automatic && !facts.switchOn) return 'SWITCH_OFF'
  if (facts.automatic && facts.sentBefore) return 'SENT'
  if (facts.recipients === 0) return 'NO_RECIPIENT'
  return null
}

// ---- the mail -------------------------------------------------------------------------------------------------------

export type NoticeLocale = 'it' | 'en'

export interface NoticeParcel {
  readonly seq: number
  readonly trackingNumber: string | null
  readonly trackingUrl: string | null
  readonly contents: readonly { readonly style: string; readonly colour: string; readonly sizes: readonly { readonly size: string; readonly quantity: number }[] }[]
}

export interface NoticeInput {
  readonly locale: NoticeLocale
  /** The delivery note's legal number (DDT), when there is one. Never the office's number of the shipment. */
  readonly deliveryNote: string | null
  /** The order as the customer names it (its PO, its own number); null: the mail names no number. Never the office's. */
  readonly customerRef: string | null
  readonly carrierName: string | null
  readonly manualTrackingNumber: string | null
  readonly expectedDeliveryAt: Date | null
  readonly parcels: readonly NoticeParcel[]
}

const WORDS = {
  en: {
    subject: (reference: string) => `Your order${reference} is on its way`,
    hello: 'Hello,',
    left: (reference: string) => `your order${reference} has left us.`,
    carrier: (name: string) => `Carrier: ${name}`,
    expected: (day: string) => `Expected delivery: ${day}`,
    tracking: 'Tracking number',
    parcel: (seq: number, of: number) => `Parcel ${seq} of ${of}`,
    contents: 'Contents',
    pieces: (count: number) => (count === 1 ? '1 piece' : `${count} pieces`),
    note: (number: string) => `Delivery note: ${number}`,
    follow: 'Track the parcel',
    thanks: 'Thank you.',
  },
  it: {
    subject: (reference: string) => `Il vostro ordine${reference} è in viaggio`,
    hello: 'Gentile cliente,',
    left: (reference: string) => `il vostro ordine${reference} è partito.`,
    carrier: (name: string) => `Vettore: ${name}`,
    expected: (day: string) => `Consegna prevista: ${day}`,
    tracking: 'Numero di tracciamento',
    parcel: (seq: number, of: number) => `Collo ${seq} di ${of}`,
    contents: 'Contenuto',
    pieces: (count: number) => (count === 1 ? '1 capo' : `${count} capi`),
    note: (number: string) => `DDT: ${number}`,
    follow: 'Seguite il pacco',
    thanks: 'Grazie.',
  },
} as const


/** The day as the customer reads it (Rome's day, written out in their language). */
function dayWords(at: Date, locale: NoticeLocale): string {
  const [year, month, day] = businessDate(at).split('-').map((part) => Number.parseInt(part, 10))
  return new Intl.DateTimeFormat(locale === 'it' ? 'it-IT' : 'en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(Date.UTC(year!, month! - 1, day!)))
}

/** A mail names the order as the customer does; without a number of its own it names none. */
const named = (customerRef: string | null): string => (customerRef?.trim() ? ` ${customerRef.trim()}` : '')

/**
 * The notice's subject and its text (the page around it, the signature and the company's legal lines are the caller's). `follow`: the carrier's page,
 * when all parcels have one and the same or there is one parcel; its line in the text is the mail's button.
 */
export function noticeMail(input: NoticeInput): { readonly subject: string; readonly text: string; readonly follow: string | null } {
  const words = WORDS[input.locale]
  const reference = named(input.customerRef)
  const pages = [...new Set(input.parcels.map((parcel) => (parcel.trackingNumber ? trackingPageOf(parcel.trackingUrl) : null)))]
  const follow = pages.length === 1 ? pages[0]! : null
  const lines: string[] = [words.hello, '', words.left(reference), '']
  if (input.carrierName) lines.push(words.carrier(input.carrierName))
  if (input.expectedDeliveryAt) lines.push(words.expected(dayWords(input.expectedDeliveryAt, input.locale)))
  if (input.deliveryNote) lines.push(words.note(input.deliveryNote))
  if (input.manualTrackingNumber) lines.push(`${words.tracking}: ${input.manualTrackingNumber}`)
  if (follow) lines.push('', `${words.follow}: ${follow}`)
  lines.push(...parcelLines(input, follow))
  lines.push('', words.thanks)
  return { subject: words.subject(reference).slice(0, 200), text: lines.join('\n'), follow }
}

/** Each parcel: its number, its page when the mail has no one page for all, and what is in it. */
function parcelLines(input: Pick<NoticeInput, 'locale' | 'parcels'>, follow: string | null): string[] {
  const words = WORDS[input.locale]
  const lines: string[] = []
  for (const parcel of input.parcels) {
    const page = trackingPageOf(parcel.trackingUrl)
    lines.push('', words.parcel(parcel.seq, input.parcels.length))
    if (parcel.trackingNumber) lines.push(`${words.tracking}: ${parcel.trackingNumber}${page && !follow ? ` - ${page}` : ''}`)
    if (parcel.contents.length > 0) {
      lines.push(`${words.contents}:`)
      for (const item of parcel.contents) {
        const count = item.sizes.reduce((sum, entry) => sum + entry.quantity, 0)
        const sizes = item.sizes.map((entry) => `${sizeOnPaper(entry.size, input.locale)} × ${entry.quantity}`).join(', ')
        lines.push(`- ${item.style} · ${item.colour}: ${sizes} (${words.pieces(count)})`)
      }
    }
  }
  return lines
}

/** The notice inside the one mail that says that the goods left: the parcels, their numbers and what is in them. Its page follows every parcel, so no carrier's page stands here. */
export function parcelsInside(input: Pick<NoticeInput, 'locale' | 'parcels' | 'manualTrackingNumber'>): string {
  const typed = input.manualTrackingNumber ? [`${WORDS[input.locale].tracking}: ${input.manualTrackingNumber}`] : []
  return [...typed, ...parcelLines({ ...input, parcels: input.parcels.map((parcel) => ({ ...parcel, trackingUrl: null })) }, null)].join('\n').trim()
}

// ---- it did not leave after all --------------------------------------------------------------------------------------------------------

export const TAKEN_BACK_TEMPLATE = 'shipping.taken_back'

/** Of the mails of one shipment about its leaving: the addresses that believe it left (the last mail to each said so). */
export function toldItLeft(mails: readonly { readonly to: readonly string[]; readonly templateKey: string; readonly queuedAt: Date }[]): string[] {
  const last = new Map<string, { readonly at: number; readonly left: boolean }>()
  for (const mail of mails) {
    for (const address of mail.to) {
      const known = last.get(address)
      if (!known || mail.queuedAt.getTime() >= known.at) last.set(address, { at: mail.queuedAt.getTime(), left: mail.templateKey !== TAKEN_BACK_TEMPLATE })
    }
  }
  return [...last].filter(([, told]) => told.left).map(([address]) => address).sort()
}

const BACK = {
  en: {
    subject: (reference: string) => `Your order${reference} has not left yet`,
    lines: (reference: string) => ['Hello,', `we told you that your order${reference} has left us. That was too early: it is still here.`, 'We write to you again when it goes.'],
    thanks: 'Sorry for the trouble.',
  },
  it: {
    subject: (reference: string) => `Il vostro ordine${reference} non è ancora partito`,
    lines: (reference: string) => ['Gentile cliente,', `vi abbiamo scritto che il vostro ordine${reference} è partito. Era troppo presto: è ancora qui.`, 'Vi scriviamo di nuovo quando parte.'],
    thanks: 'Ci scusiamo per il disagio.',
  },
} as const

/** The short mail to who was told that it left (the footer is the caller's). Never why, never a person of ours. */
export function takenBackMail(input: Pick<NoticeInput, 'locale' | 'customerRef'>): { readonly subject: string; readonly text: string } {
  const words = BACK[input.locale]
  const reference = named(input.customerRef)
  return { subject: words.subject(reference).slice(0, 200), text: [...words.lines(reference).flatMap((line) => [line, '']), words.thanks].join('\n') }
}

/** The notice's language: the contact's, else the customer's, else the order's, else Italian. */
export function noticeLocaleOf(...languages: readonly (string | null | undefined)[]): NoticeLocale {
  const first = languages.find((language) => typeof language === 'string' && language.trim() !== '')
  return first && first.toLowerCase().startsWith('en') ? 'en' : first && !first.toLowerCase().startsWith('it') ? 'en' : 'it'
}
