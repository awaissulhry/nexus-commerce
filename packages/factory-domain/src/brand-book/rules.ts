import type { BusinessDate } from '../core/time'

/**
 * Your customers — the rules of the brand's own book (owr- S3, owr-s3-1; plan.md § 1 group 1, D10, D11 line 5; R3 § 1A, § 3A;
 * design order-workflow-2026-11-25 § 5h, R27–R31, R33; prototype crm.js, rec.js ccBody). Pure: the API reads and writes the book
 * (apps/factory-api modules/brand-book), these say what a value means and the words of every refusal (Italian and English, the
 * portal person's language). The factory reads NOTHING of the book; this file holds no person and no number of any brand.
 *
 *   kinds, methods      the design's chips: Rider · Team · Shop · Company; Bank transfer · Cash · Card · PayPal · Other
 *   limits              the database's checks (…_owr_book_prices_guards), so the API refuses first and in words
 *   moneyOf             sold · received · open · paid too much · the state chip (Not paid · Part paid · Paid in full), as crm.js
 *                       ccSold / ccPaid / ccOpen / ccOver / ccState — in minor units, never a float
 *   paymentDayProblem   a payment came in today or before, and not before 2000 (round 36)
 *   addressLineOf       "street, postcode city, country" (crm.js ccAddrLine); deliveryAddressOf: the Delivery one, else the first
 *   matchesSearch       the grid's search: name, kind, contacts (name, e-mail, phone), cities and countries
 *   BOOK_AGREEMENT      the processing agreement (GDPR art. 28) in force: a PLACEHOLDER key until the Owner's adviser gives the text
 *                       (plan.md § 4 item 2). Never legal words here: the web shows the text of the key.
 *   CHANGE_KEYS         what a line of the brand's own history says ("What changed"), as stable keys the web puts in words
 */

export const BRAND_CUSTOMER_KINDS = ['RIDER', 'TEAM', 'SHOP', 'COMPANY'] as const
export type BrandCustomerKind = (typeof BRAND_CUSTOMER_KINDS)[number]

export const BRAND_PAYMENT_METHODS = ['BANK_TRANSFER', 'CASH', 'CARD', 'PAYPAL', 'OTHER'] as const
export type BrandPaymentMethod = (typeof BRAND_PAYMENT_METHODS)[number]

/** The largest amount the book takes, minor units (€ 9 999 999: the prototype's CC_AMT_MAX; the database's check). */
export const BOOK_AMOUNT_MAX = 999_999_900

/** The longest text of each cell (the database's checks, brand-book.prisma). */
export const BOOK_LIMITS = Object.freeze({
  name: 120,
  note: 2000,
  contactName: 120,
  role: 60,
  phone: 40,
  email: 254,
  addressLabel: 60,
  lines: 300,
  postcode: 20,
  city: 100,
  country: 60,
  linkLabel: 60,
  url: 500,
  paymentNote: 200,
  search: 60,
})

/** At most this many customers in one brand's book answer (a brand has far fewer). */
export const BOOK_CUSTOMERS_MAX = 5000
/** The history lines one customer's page shows ("What changed"), newest first. */
export const BOOK_CHANGES_SHOWN = 100

/**
 * The processing agreement (GDPR art. 28) the brand accepts once before the book opens (R3 decision 6 a; plan.md § 4 item 2).
 * `final: false`: the text is a placeholder until the Owner's privacy adviser gives it — a new text is a new `textVersion`, and every
 * brand accepts it again before the book opens again. The web shows the words of `textKey`; this file never holds legal words.
 */
export const BOOK_AGREEMENT = Object.freeze({ textVersion: 'placeholder-2026-11-30', textKey: 'brandBook.agreement.placeholder', final: false })

/**
 * owr-s3-1b (lead 68's decision, shared-asks 03:13): the PLACEHOLDER text may be accepted only where FACTORY_ENV is local (the test
 * server, the look copy) — and in the automated test runs (FACTORY_ENV test, loopback only: the env loader refuses it elsewhere).
 * Anywhere else (staging, production) acceptance is refused in words until the Owner's real text replaces the placeholder (final).
 */
export const PLACEHOLDER_ENVIRONMENTS: ReadonlySet<string> = new Set(['local', 'test'])

/** Whether the agreement in force may be accepted here: its real text always; the placeholder only on this machine's test servers. */
export const agreementAcceptable = (agreement: { readonly final: boolean }, environment: string | null | undefined): boolean =>
  agreement.final || (environment !== null && environment !== undefined && PLACEHOLDER_ENVIRONMENTS.has(environment))

/** The payment state chip of a customer (crm.js ccState). */
export const BOOK_PAYMENT_STATES = ['NO_SALE', 'NOT_PAID', 'PART_PAID', 'PAID'] as const
export type BookPaymentState = (typeof BOOK_PAYMENT_STATES)[number]
/** The Payments grid's chips (All is every customer in use; NO_SALE shows only under All). */
export const BOOK_PAYMENT_CHIPS = ['NOT_PAID', 'PART_PAID', 'PAID'] as const

export interface BookMoney {
  /** What the brand sells this customer's orders for ("You sell it for", summed), minor units. */
  readonly sold: number
  /** What the customer paid (payments not taken out), minor units. */
  readonly received: number
  /** What is still to come: sold − received, never below 0. */
  readonly open: number
  /** What the customer paid TOO MUCH (round 36): received − sold when above 0, else 0. */
  readonly over: number
  readonly state: BookPaymentState
}

/** Sold, received, open, paid too much and the state (crm.js ccSold … ccState). Nulls (not typed yet) count 0. */
export function moneyOf(saleAmounts: readonly (number | null)[], payments: readonly number[]): BookMoney {
  const sold = saleAmounts.reduce<number>((sum, amount) => sum + (amount ?? 0), 0)
  const received = payments.reduce((sum, amount) => sum + amount, 0)
  const state: BookPaymentState = sold === 0 ? 'NO_SALE' : received <= 0 ? 'NOT_PAID' : received < sold ? 'PART_PAID' : 'PAID'
  return { sold, received, open: Math.max(0, sold - received), over: Math.max(0, received - sold), state }
}

/**
 * What a new or changed payment leaves paid too much (the window warns before the save, round 36; never refused: a customer may pay
 * too much): `amount` minus what is open without the payment being changed (`changedFrom`), when above 0, else 0.
 */
export function paidTooMuchBy(money: BookMoney, amount: number, changedFrom = 0): number {
  const room = money.sold - (money.received - changedFrom)
  return Math.max(0, amount - Math.max(0, room))
}

/** Why a payment day is refused (round 36: 31/12/2999 and 01/01/1900 were taken), or null. */
export function paymentDayProblem(day: BusinessDate, today: BusinessDate): 'FUTURE' | 'TOO_EARLY' | null {
  if (day > today) return 'FUTURE'
  if (day < '2000-01-01') return 'TOO_EARLY'
  return null
}

/** A trimmed text, or null when blank. */
export const textOrNull = (value: string | null | undefined): string | null => (value === undefined || value === null || value.trim() === '' ? null : value.trim())

export interface BookAddress {
  readonly lines: string | null
  readonly postcode: string | null
  readonly city: string | null
  readonly country: string | null
  readonly isDelivery: boolean
  readonly seq: number
}

/** "street, postcode city, country" (crm.js ccAddrLine); '' when nothing is typed. */
export function addressLineOf(address: Pick<BookAddress, 'lines' | 'postcode' | 'city' | 'country'>): string {
  const street = textOrNull(address.lines)?.replace(/\s*\n\s*/g, ', ') ?? null
  const town = [textOrNull(address.postcode), textOrNull(address.city)].filter(Boolean).join(' ')
  return [street, town || null, textOrNull(address.country)].filter(Boolean).join(', ')
}

/** The customer's delivery address (crm.js ccAddr): the one marked Delivery, else the first by place; null: none. */
export function deliveryAddressOf<A extends Pick<BookAddress, 'isDelivery' | 'seq'>>(addresses: readonly A[]): A | null {
  const sorted = [...addresses].sort((a, b) => a.seq - b.seq)
  return sorted.find((address) => address.isDelivery) ?? sorted[0] ?? null
}

/** Whether an address can be put on an order ("Deliver directly"): a street and a city at least (crm.js ccShipTo). */
export const mayDeliverTo = (address: Pick<BookAddress, 'lines' | 'city'> | null): boolean => address !== null && textOrNull(address.lines) !== null && textOrNull(address.city) !== null

export interface SearchableCustomer {
  readonly name: string
  readonly kind: BrandCustomerKind
  readonly contacts: readonly { readonly name: string | null; readonly email: string | null; readonly phone: string | null }[]
  readonly addresses: readonly { readonly city: string | null; readonly country: string | null }[]
}

/** The grid's search (crm.js custPage): every word of the name, kind, contacts and places, ignoring case. */
export function matchesSearch(customer: SearchableCustomer, q: string | null | undefined): boolean {
  const words = (q ?? '').trim().toLowerCase()
  if (words === '') return true
  const text = [
    customer.name,
    customer.kind,
    ...customer.contacts.map((contact) => [contact.name, contact.email, contact.phone].filter(Boolean).join(' ')),
    ...customer.addresses.map((address) => [address.city, address.country].filter(Boolean).join(' ')),
  ]
    .join(' ')
    .toLowerCase()
  return text.includes(words)
}

/** The first letters of a name (crm.js ccInit): "Rossi Moto Club" → "RM". */
export const initialsOfCustomer = (name: string): string =>
  (name.trim() || '?')
    .split(/\s+/)
    .map((word) => word[0] ?? '')
    .slice(0, 2)
    .join('')
    .toUpperCase()

/**
 * What a line of the brand's own history says (BrandCustomerChange.what): a stable key the web words (plan/S3-book-contract.md § 7;
 * crm.js ccLog's words: "Name", "Kind", "Order linked", "Part payment received" …). A changed cell of a contact, an address or a link
 * is `<part>.<field>` ("contact.phone": "Contact · phone"). `before` and `after` hold the values the screen showed (a number in minor
 * units on a money line, a kind code, an order's own number).
 */
export const CHANGE_KEYS = Object.freeze({
  created: 'customer.new',
  name: 'customer.name',
  kind: 'customer.kind',
  note: 'customer.note',
  archived: 'customer.archived',
  back: 'customer.back',
  deleted: 'customer.deleted',
  erased: 'customer.erased',
  contactAdded: 'contact.added',
  contactRemoved: 'contact.removed',
  addressAdded: 'address.added',
  addressRemoved: 'address.removed',
  delivery: 'address.delivery',
  linkAdded: 'link.added',
  linkRemoved: 'link.removed',
  orderLinked: 'order.linked',
  orderMovedAway: 'order.movedAway',
  saleAmount: 'order.saleAmount',
  deliverOn: 'deliver.on',
  deliverOff: 'deliver.off',
  paymentFull: 'payment.full',
  paymentPart: 'payment.part',
  paymentChanged: 'payment.changed',
  paymentTakenOut: 'payment.takenOut',
  exported: 'book.exported',
})
export type ChangeKey = (typeof CHANGE_KEYS)[keyof typeof CHANGE_KEYS] | `${'contact' | 'address' | 'link'}.${string}`

/** A changed cell of a contact, an address or a link: "contact.phone" ("Contact · phone"). */
export const cellKey = (part: 'contact' | 'address' | 'link', field: string): ChangeKey => `${part}.${field}`

/** A history line whose values are contact details: of a contact, an address or a delivery (N22: not shown to a designer who does not see them). */
export const isContactDetail = (what: string): boolean => /^(contact|address|deliver)\./.test(what)

/**
 * The refusal codes of the book (an issue `refusal/<CODE>`; plan/S3-book-contract.md § 0): the web words them by the code.
 * BOOK_NOT_ACCEPTED (the art. 28 gate), TEXT_CHANGED, TEXT_NOT_READY (the placeholder outside a local server), NAME_NEEDED, ORDER_NOT_YOURS, ORDER_GONE, ORDER_PAID, NOTHING_OPEN,
 * DAY_IN_FUTURE, DAY_TOO_EARLY, AMOUNT_TOO_BIG, AMOUNT_NEEDED, PAYMENT_ORDER, TAKEN_OUT, ADDRESS_NEEDED, SHIPPED, ERASED, ARCHIVED,
 * NOT_ARCHIVED.
 */
export const BOOK_REFUSALS = ['BOOK_NOT_ACCEPTED', 'TEXT_CHANGED', 'TEXT_NOT_READY', 'NAME_NEEDED', 'ORDER_NOT_YOURS', 'ORDER_GONE', 'ORDER_PAID', 'NOTHING_OPEN', 'DAY_IN_FUTURE', 'DAY_TOO_EARLY', 'AMOUNT_TOO_BIG', 'AMOUNT_NEEDED', 'PAYMENT_ORDER', 'TAKEN_OUT', 'ADDRESS_NEEDED', 'SHIPPED', 'ERASED', 'ARCHIVED', 'NOT_ARCHIVED'] as const
export type BookRefusal = (typeof BOOK_REFUSALS)[number]

/** The words of every refusal and answer of the book, Italian ("voi") and English. */
export const BOOK_WORDS = Object.freeze({
  agreementNeeded: {
    it: "I vostri clienti si aprono quando la vostra azienda accetta l'accordo sul trattamento dei dati.",
    en: 'Your customers opens once your organisation accepts the data processing agreement.',
  },
  agreementVersion: { it: "Questo testo dell'accordo non è più quello in vigore. Ricaricate la pagina.", en: 'This agreement text is no longer the one in force. Reload the page.' },
  agreementNotReady: {
    it: "Il testo dell'accordo non è ancora pronto: la fabbrica lo aggiunge presto. I vostri clienti si aprono dopo che lo accettate.",
    en: 'The agreement text is not ready yet: the factory adds it soon. Your customers opens once you accept it.',
  },
  preview: { it: 'I clienti di un marchio non si vedono in un\'anteprima del portale.', en: "A brand's own customers are never shown in a preview of the portal." },
  noPrices: { it: 'I prezzi non fanno parte del vostro accesso.', en: 'Prices are not part of your access.' },
  readsOnly: { it: 'Potete leggere i vostri clienti, non cambiarli.', en: 'You can read your customers, not change them.' },
  notFound: { it: 'Il cliente non si trova.', en: 'Customer not found.' },
  partNotFound: { it: 'Questa riga non è più del cliente. Ricaricate la pagina.', en: 'This row is no longer on the customer. Reload the page.' },
  nameNeeded: { it: 'Un cliente ha bisogno di un nome.', en: 'A customer needs a name.' },
  tooLong: (limit: number) => ({ it: `Al massimo ${limit} caratteri.`, en: `At most ${limit} characters.` }),
  erased: { it: 'Questo cliente è stato cancellato del tutto: non cambia più.', en: 'This customer was erased: it never changes again.' },
  archived: { it: 'Questo cliente è nell\'archivio. Riportatelo indietro prima.', en: 'This customer is in the archive. Bring it back first.' },
  notArchived: { it: 'Questo cliente non è nell\'archivio.', en: 'This customer is not in the archive.' },
  orderNotFound: { it: 'L’ordine non si trova.', en: 'Order not found.' },
  orderGone: { it: 'Un ordine annullato o ritirato non si collega a un cliente.', en: 'A cancelled or withdrawn order is not linked to a customer.' },
  orderPaid: { it: 'Un pagamento nomina questo ordine: resta al suo cliente.', en: 'A payment names this order, so it stays with its customer.' },
  amountRange: { it: 'Scrivete un importo fino a € 9 999 999.', en: 'Type an amount up to € 9 999 999.' },
  amountNeeded: { it: "Scrivete l'importo che avete ricevuto.", en: 'Type the amount that you received.' },
  nothingOpen: { it: 'Per questo cliente non c\'è niente di aperto.', en: 'Nothing is open for this customer.' },
  dayFuture: { it: 'Un pagamento arriva oggi o prima. Scegliete quel giorno.', en: 'A payment came in today or before. Choose that day.' },
  dayTooEarly: { it: 'Scegliete il giorno in cui è arrivato il pagamento.', en: 'Choose the day the payment came in.' },
  paymentOrder: { it: 'Scegliete un ordine di questo cliente.', en: 'Choose an order of this customer.' },
  paymentTakenOut: { it: 'Questo pagamento è già stato tolto.', en: 'This payment was taken out already.' },
  paidTooMuch: (over: string) => ({ it: `${over} pagati in più.`, en: `${over} paid too much.` }),
  deliveryNeeded: { it: 'Indicate prima un indirizzo di consegna.', en: 'Give a delivery address first.' },
  deliveryShipping: { it: "L'ordine è già in spedizione: la consegna non cambia più.", en: 'The order is shipping already: its delivery no longer changes.' },
  deliveryOnlyOne: { it: 'Un solo indirizzo è quello di consegna: segnatene un altro per spostarlo.', en: 'One address is the delivery address: mark another one to move it.' },
  erasedKept: (count: number) => ({
    it: `Cliente cancellato. ${count === 1 ? "Un ordine consegnato direttamente tiene" : `${count} ordini consegnati direttamente tengono`} nome e indirizzo di consegna sul documento di trasporto (DDT).`,
    en: `Customer erased. ${count === 1 ? 'One order delivered directly keeps' : `${count} orders delivered directly keep`} the delivery name and address on its delivery note (DDT).`,
  }),
  erasedDone: { it: 'Cliente cancellato. Nome, contatti, indirizzi e note non ci sono più.', en: 'Customer erased. Its name, contacts, addresses and notes are gone.' },
  selectOne: { it: 'Selezionate almeno un cliente.', en: 'Select at least one customer.' },
})

export type BookLocale = 'it' | 'en'
export type BookWords = { readonly it: string; readonly en: string }

/** A euro amount of minor units in words ("€ 1 250,00"), for an answer's words only (screens format their own). */
export function euroWords(minor: number, locale: BookLocale): string {
  const sign = minor < 0 ? '-' : ''
  const whole = Math.floor(Math.abs(minor) / 100)
  const cents = String(Math.abs(minor) % 100).padStart(2, '0')
  const grouped = String(whole).replace(/\B(?=(\d{3})+(?!\d))/g, locale === 'it' ? '.' : ',')
  return `${sign}€ ${grouped}${locale === 'it' ? ',' : '.'}${cents}`
}
