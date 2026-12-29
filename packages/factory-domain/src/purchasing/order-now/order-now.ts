import type { StandsOn } from '../../core/take-back'
import type { BusinessDate } from '../../core/time'
import { formatDate, formatQuantity } from '../../documents/format'
import type { DocumentLanguage } from '../../documents/model'
import { UNDO_NOTICE_WAIT_MS } from '../../portal/notifications/undo-wait'
import { purchaseOrderOpening, uomText } from '../document'
import { GOODS_ARE_HERE, GOODS_ARE_HERE_REASON } from '../price-after/price-after'

/**
 * ORDERING IN ONE PRESS: the things to buy from one supplier become one purchase order, and the same press sends it. Three equal ways:
 *
 *   MAIL       the app sends the mail with the order's PDF and the confirm link
 *   WHATSAPP   the page opens WhatsApp with the text below; the person sends it. The app sends nothing and notes "sent outside"
 *   PHONE      the person ordered by phone; nothing is sent, only noted
 *
 * The order stays a draft while the Undo stands (the wait of every act that tells somebody outside, undo-wait): the server holds it, not the
 * browser, so a closed page loses nothing, and an Undo in time leaves nobody told. After the wait the worker sends it exactly as the Send
 * window does. Each of the three waits: also a call that was not made is taken back with one press.
 *
 * What the supplier reads is in its language when we have words for it (Italian), else English; the person reads it before the press, so the
 * page composes the same text from these functions. It names our order's number, the things, how many, the day and the person's own word:
 * never a price, a customer, a customer's order or another supplier. Pure.
 */

export const ORDER_HOWS = ['MAIL', 'WHATSAPP', 'PHONE'] as const
export type OrderHow = (typeof ORDER_HOWS)[number]

/** Every way an order leaves the drafts by one press: the three above, and an order written for goods that are here already (../price-after). */
export const GOING_HOWS = [...ORDER_HOWS, GOODS_ARE_HERE] as const
export type GoingHow = (typeof GOING_HOWS)[number]

/** How an order that the app did not mail was placed: kept as the reason of "sent outside the app". */
export const OUTSIDE_REASON: Readonly<Record<Exclude<GoingHow, 'MAIL'>, string>> = Object.freeze({ WHATSAPP: 'Ordered by WhatsApp.', PHONE: 'Ordered by phone.', HERE: GOODS_ARE_HERE_REASON })

/** What an Undo leaves: LIST the things are to buy again and the order is taken back; DRAFT the order waits as a draft. */
export const ORDER_BACK = ['LIST', 'DRAFT'] as const
export type OrderBack = (typeof ORDER_BACK)[number]

export const MAX_ORDER_WORD = 1000

/** When an order pressed at `at` goes. */
export const orderGoesAt = (at: Date): Date => new Date(at.getTime() + UNDO_NOTICE_WAIT_MS)

/** How long the worker still waits before it sends an order pressed at `occurredAt` (never longer than the whole wait). */
export function orderWaitMs(event: { readonly occurredAt: string }, now: Date): number {
  const at = Date.parse(event.occurredAt)
  return Number.isFinite(at) ? Math.min(UNDO_NOTICE_WAIT_MS, Math.max(0, at + UNDO_NOTICE_WAIT_MS - now.getTime())) : UNDO_NOTICE_WAIT_MS
}

/** One thing of the order, as the supplier reads it. */
export interface OrderedThing {
  readonly name: string
  readonly colour: string | null
  /** The supplier's own number for it. */
  readonly code: string | null
  readonly quantity: string
  readonly uom: string
}

export interface SupplierWords {
  readonly language: DocumentLanguage
  /** The order's number; null while the order is not made yet (the window's preview). */
  readonly number: string | null
  /** The person at the supplier; null: no name. */
  readonly recipientName: string | null
  readonly companyName: string
  readonly things: readonly OrderedThing[]
  readonly needDate: BusinessDate
  /** The person's own word. */
  readonly note: string | null
}

const WORDS = {
  it: {
    order: 'vorremmo ordinare:',
    code: (code: string) => `cod. ${code}`,
    need: (day: string) => `Ci serve per il ${day}.`,
    number: (number: string) => `Il nostro numero d'ordine: ${number}.`,
    next: 'Il numero del nostro ordine arriva qui.',
    price: 'Prezzi come concordato.',
  },
  en: {
    order: 'we would like to order:',
    code: (code: string) => `code ${code}`,
    need: (day: string) => `We need it by ${day}.`,
    number: (number: string) => `Our order number: ${number}.`,
    next: 'Our order number comes here.',
    price: 'Prices as agreed.',
  },
} as const

const thingLine = (thing: OrderedThing, language: DocumentLanguage): string => {
  const what = [thing.name, thing.colour].filter(Boolean).join(', ')
  return `- ${formatQuantity(thing.quantity, language)} ${uomText(thing.uom, language)} ${what}${thing.code ? ` (${WORDS[language].code(thing.code)})` : ''}`
}

/** The WhatsApp text. */
export function orderChatText(input: SupplierWords): string {
  const words = WORDS[input.language]
  const note = input.note?.trim()
  return [
    purchaseOrderOpening({ language: input.language, recipientName: input.recipientName }),
    '',
    words.order,
    ...input.things.map((thing) => thingLine(thing, input.language)),
    '',
    `${words.need(formatDate(input.needDate, input.language))} ${words.price}`,
    ...(note ? [note] : []),
    input.number === null ? words.next : words.number(input.number),
    '',
    input.companyName,
  ].join('\n')
}

/** The opening of the mail when the person added a word: the usual opening, then the word (the link paragraph follows by itself). */
export function orderMailMessage(input: Pick<SupplierWords, 'language' | 'number' | 'recipientName' | 'note'>): string | null {
  const note = input.note?.trim()
  if (!note) return null
  return `${purchaseOrderOpening({ language: input.language, recipientName: input.recipientName, number: input.number ?? '…' })}\n\n${note}`
}

/**
 * The digits WhatsApp opens a chat with, or null: a number without its country code ("+39 …" or "0039 …") names nobody for sure, so the
 * page opens WhatsApp with the text and the person picks the contact.
 */
export function whatsappDigits(phone: string | null | undefined): string | null {
  const text = (phone ?? '').trim()
  const digits = text.replace(/\D/g, '')
  if (text.startsWith('+')) return digits.length >= 8 && digits.length <= 15 ? digits : null
  if (digits.startsWith('00')) return digits.length >= 10 && digits.length <= 17 ? digits.slice(2) : null
  return null
}

/** The address that opens WhatsApp with the text (and the chat, when the number says whose). */
export const whatsappHref = (digits: string | null, text: string): string => `https://wa.me/${digits ?? ''}?text=${encodeURIComponent(text)}`

/** Why an Undo comes too late: the order left. It is changed or cancelled on its own page, where the supplier hears it. */
export function orderLeftStands(order: { readonly id: string; readonly number: string }): StandsOn {
  return {
    type: 'PurchaseOrder',
    id: order.id,
    label: order.number,
    words: { en: `Order ${order.number} already went to the supplier`, it: `L'ordine ${order.number} è già partito per il fornitore` },
    first: { en: 'change it or cancel it on the order', it: "modificalo o annullalo sull'ordine" },
  }
}
