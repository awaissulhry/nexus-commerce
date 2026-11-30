import type { BookKind, BookOrder, CustomerRecord, CustomerRow, Money, PartPatch, PayRow, PayState } from './api'
import type { OrderStatusCode } from '../../../lib/order-cells/model'

/**
 * owr-s3-2 — the book's rules without a screen (design `prototype/js/crm.js`): kinds and their tones, the paid state of a customer, the
 * filters and counts of the two grids, the totals, the talk links (WhatsApp, e-mail, phone: links only, nothing is sent), an order's
 * address, picture and status chip, the number cell's sums (`=1200+250`, exact: never a float) and the payment window's checks. Pure.
 */

export const BOOK_NS = 'portal-book'

/** The export's file: ONE spreadsheet of the brand (the server's XLSX). */
export const XLSX_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'

/** The design's CC_TONE: the letters picture of a customer takes the tone of its kind. */
export const KIND_TONE: Readonly<Record<BookKind, 'blue' | 'violet' | 'orange' | 'cyan'>> = Object.freeze({ RIDER: 'blue', TEAM: 'violet', SHOP: 'orange', COMPANY: 'cyan' })

/** The largest amount a field of this book takes: € 9 999 999 (the design's CC_AMT_MAX; the server's BOOK_AMOUNT_MAX), minor units. */
export const AMOUNT_MAX = 999_999_900

/** The design's ccInit: the first letters of the first two words ("Team Alfa Racing" → "TA"). */
export function customerLetters(name: string): string {
  const letters = name
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((word) => [...word][0] ?? '')
    .join('')
    .toLocaleUpperCase()
  return letters || '?'
}

/** A main contact as the grids read it (the first of the customer's people). */
export interface MainContact {
  readonly name: string | null
  readonly phone: string | null
  readonly email: string | null
}

/** The customer's first name for a message ("Hello Marco,"): the main contact's first word, else the customer's. */
export const firstName = (customer: { readonly name: string; readonly contact: MainContact | null }): string => ((customer.contact?.name ?? '').trim() || customer.name).split(/\s+/)[0] ?? customer.name

// ── the paid state (design ccState) ─────────────────────────────────────────────────────────────────────────────────────────
export const PAY_CHIPS: readonly Exclude<PayState, 'NO_SALE'>[] = ['NOT_PAID', 'PART_PAID', 'PAID']
export const PAY_TONE: Readonly<Record<PayState, 'slate' | 'red' | 'yellow' | 'emerald'>> = Object.freeze({ NO_SALE: 'slate', NOT_PAID: 'red', PART_PAID: 'yellow', PAID: 'emerald' })

/** The server's own state; without money (no prices) a customer reads as "No sale yet" and the pages draw no flag. */
export const payStateOf = (money: Money | undefined): PayState => money?.state ?? 'NO_SALE'

/** How much of what was sold came in, 0 … 100 (the bar). */
export function paidPercent(money: Money | undefined): number {
  if (!money || money.sold <= 0) return 0
  return Math.max(0, Math.min(100, Math.round((money.received / money.sold) * 100)))
}

// ── the grids' filters and counts ─────────────────────────────────────────────────────────────────────────────────────────────
export type KindFilter = 'ALL' | BookKind
export type PayFilter = 'ALL' | Exclude<PayState, 'NO_SALE'>

/** The words the search looks in (design custPage): name, kind word, the main contact's name, e-mail, phone, the delivery address. */
export function searchTextOf(customer: CustomerRow, kindWord: string): string {
  const contact = customer.contact
  return [customer.name, kindWord, contact?.name ?? '', contact?.email ?? '', contact?.phone ?? '', customer.delivery?.line ?? '', customer.delivery?.city ?? ''].join(' ').toLowerCase()
}

export function customersShown(list: readonly CustomerRow[], filter: KindFilter, query: string, kindWord: (kind: BookKind) => string): CustomerRow[] {
  const q = query.trim().toLowerCase()
  return list.filter((customer) => (filter === 'ALL' || customer.kind === filter) && (!q || searchTextOf(customer, kindWord(customer.kind)).includes(q)))
}

/** The kind chips' counts over the customers the page holds (in use, or the archive while its chip is on: design ccLive). */
export function kindCounts(list: readonly Pick<CustomerRow, 'kind'>[]): Readonly<Record<KindFilter, number>> {
  const counts: Record<KindFilter, number> = { ALL: list.length, RIDER: 0, TEAM: 0, SHOP: 0, COMPANY: 0 }
  for (const customer of list) counts[customer.kind] += 1
  return counts
}

export function payCounts(list: readonly Pick<PayRow, 'money'>[]): Readonly<Record<PayFilter, number>> {
  const counts: Record<PayFilter, number> = { ALL: list.length, NOT_PAID: 0, PART_PAID: 0, PAID: 0 }
  for (const row of list) {
    const state = payStateOf(row.money)
    if (state !== 'NO_SALE') counts[state] += 1
  }
  return counts
}

export const paymentsShown = <T extends Pick<PayRow, 'money'>>(list: readonly T[], filter: PayFilter): T[] => list.filter((row) => filter === 'ALL' || payStateOf(row.money) === filter)

export interface PayTotals {
  readonly sold: number
  readonly received: number
  /** What the customers who owe still owe: one customer's overpayment never hides another's debt (design payPage). */
  readonly owed: number
  readonly over: number
  readonly owing: number
}

export function payTotals(list: readonly Pick<PayRow, 'money'>[]): PayTotals {
  let sold = 0
  let received = 0
  let owed = 0
  let over = 0
  let owing = 0
  for (const { money } of list) {
    if (!money) continue
    sold += money.sold
    received += money.received
    over += money.over
    if (money.open > 0) {
      owed += money.open
      owing += 1
    }
  }
  return { sold, received, owed, over, owing }
}

export const ordersLinked = (list: readonly Pick<CustomerRow, 'orders'>[]): number => list.reduce((sum, customer) => sum + customer.orders.count, 0)

/**
 * The Delete window's two counts before the press (R30 a: no order and no payment = deleted; else the archive). The list row names
 * its orders, not its payments: a customer with a payment and no order is counted "deleted" here and the server archives it (the
 * answer's toast says what really happened). Ask to S: a row's `inUse`.
 */
export function deleteOutcome(list: readonly Pick<CustomerRow, 'orders'>[]): { readonly deleted: number; readonly archived: number } {
  const archived = list.filter((customer) => customer.orders.count > 0).length
  return { deleted: list.length - archived, archived }
}

// ── an order of the book ──────────────────────────────────────────────────────────────────────────────────────────────────────
/** The portal address of an order: the order once it is one, else its Draft or Sent order. */
export function orderHref(prefix: string, order: Pick<BookOrder, 'kind' | 'salesOrderId' | 'requestId'>): string {
  return order.kind === 'ORDER' && order.salesOrderId ? `${prefix}/orders/${encodeURIComponent(order.salesOrderId)}` : `${prefix}/orders/requests/${encodeURIComponent(order.requestId ?? '')}`
}

/** Whose picture an order draws (the portal's batch reads: a customer's order, or its Draft or Sent order). */
export function pictureOf(order: Pick<BookOrder, 'kind' | 'salesOrderId' | 'requestId'>): { readonly source: 'customerOrder' | 'customerRequest'; readonly id: string } {
  return order.kind === 'ORDER' && order.salesOrderId ? { source: 'customerOrder', id: order.salesOrderId } : { source: 'customerRequest', id: order.requestId ?? '' }
}

const STATUS_CODES: ReadonlySet<string> = new Set(['CONFIRMED', 'IN_PRODUCTION', 'READY', 'PARTLY_SHIPPED', 'SHIPPED', 'CLOSED', 'CANCELLED', 'PENDING_APPROVAL', 'DELIVERED', 'DRAFT', 'SENT', 'ACCEPTED', 'REFUSED', 'WITHDRAWN'])
/** The status the shared chip draws (its nine life words); an unknown status draws no chip. */
export const chipStatusOf = (order: Pick<BookOrder, 'status'>): OrderStatusCode | null => (STATUS_CODES.has(order.status) ? (order.status as OrderStatusCode) : null)

export const customerHref = (prefix: string, customerId: string, tab?: 'overview' | 'work' | 'money' | 'people'): string =>
  `${prefix}/customers/${encodeURIComponent(customerId)}${tab && tab !== 'overview' ? `?tab=${tab}` : ''}`

// ── a write's answer (the whole customer) as a row of each grid ────────────────────────────────────────────────────────────────
const mainOf = (record: CustomerRecord) => {
  const first = record.contacts[0]
  return first ? { id: first.id, name: first.name, phone: first.phone, email: first.email, version: first.version } : null
}

export function rowOfRecord(record: CustomerRecord): CustomerRow {
  return { id: record.id, name: record.name, kind: record.kind, archived: record.archived, erased: record.erased, version: record.version, contact: mainOf(record), delivery: record.delivery, orders: { count: record.orders.length, first: record.orders[0] ?? null } }
}

export function payRowOfRecord(record: CustomerRecord): PayRow {
  const last = record.payments && record.payments.length > 0 ? [...record.payments].sort((a, b) => b.paidOn.localeCompare(a.paidOn))[0]! : null
  return { id: record.id, name: record.name, kind: record.kind, version: record.version, contact: mainOf(record), orders: record.orders, money: record.money, lastPayment: last ? { paidOn: last.paidOn, amount: last.amount } : null }
}

// ── talk: links that open the brand's OWN apps, the text ready (design waLink, mailLink, mailMany, telLink) ───────────────────────
export const waLink = (phone: string | null | undefined, text: string): string => `https://wa.me/${String(phone ?? '').replace(/[^0-9]/g, '')}${text ? `?text=${encodeURIComponent(text)}` : ''}`
export const mailLink = (email: string | null | undefined, subject: string, body: string): string =>
  `mailto:${encodeURIComponent(email ?? '')}?subject=${encodeURIComponent(subject)}${body ? `&body=${encodeURIComponent(body)}` : ''}`
export const mailMany = (emails: readonly string[], subject: string, body: string): string =>
  `mailto:?bcc=${emails.map(encodeURIComponent).join(',')}&subject=${encodeURIComponent(subject)}${body ? `&body=${encodeURIComponent(body)}` : ''}`
export const telLink = (phone: string | null | undefined): string => `tel:${String(phone ?? '').replace(/[^0-9+]/g, '')}`
export const hasText = (value: string | null | undefined): value is string => !!value && value.trim() !== ''
/** A link of "Other links" opens only when it is a web address. */
export const isWebLink = (url: string | null | undefined): url is string => !!url && /^https?:\/\//i.test(url.trim())

/** The e-mail addresses of the main contacts of a selection (the bulk "E-mail the selected"). */
export const mailsOf = (list: readonly { readonly contact: MainContact | null }[]): string[] =>
  list.flatMap((customer) => {
    const email = customer.contact?.email
    return hasText(email) ? [email.trim()] : []
  })

// ── money in words ────────────────────────────────────────────────────────────────────────────────────────────────────────────
/** Minor units as the cell's typed value ("1450", "1450.5"): what the cell shows when it is edited again. */
export function minorToTyped(minor: number | null | undefined): string {
  if (minor === null || minor === undefined) return ''
  const sign = minor < 0 ? '-' : ''
  const abs = Math.abs(minor)
  const whole = Math.floor(abs / 100)
  const cents = abs % 100
  return cents === 0 ? `${sign}${whole}` : `${sign}${whole}.${String(cents).padStart(2, '0')}`
}

/**
 * A typed amount in minor units — a number ("1450", "1.450,50", "1450.5") or a sum (`=1200+250`, `3*150`, brackets; design calcOf).
 * Exact: the sum is worked out in fractions (BigInt), rounded half up to the cent at the end, never in floats.
 * `null`: the cell is empty. `undefined`: not a number or a sum (the cell says so).
 */
export function parseAmount(raw: string): number | null | undefined {
  const typed = raw.trim().replace(/^€\s*/, '').replace(/\s+/g, '')
  if (typed === '' || typed === '=') return null
  const expression = typed.startsWith('=') ? typed.slice(1) : typed
  const value = evaluate(expression)
  if (!value) return undefined
  const minor = roundToCents(value)
  if (minor === undefined || !Number.isSafeInteger(minor)) return undefined
  return minor
}

type Fraction = { readonly n: bigint; readonly d: bigint }

/** One number token: "1450", "1450.5", "1450,50", "1.450,50", "1,450.50". */
function numberOf(token: string): Fraction | undefined {
  let text = token
  const comma = text.lastIndexOf(',')
  const dot = text.lastIndexOf('.')
  if (comma >= 0 && dot >= 0) {
    // the later sign is the decimal one; the other groups thousands
    text = comma > dot ? text.replace(/\./g, '').replace(',', '.') : text.replace(/,/g, '')
  } else if (comma >= 0) {
    text = /^\d{1,3}(,\d{3})+$/.test(text) ? text.replace(/,/g, '') : text.replace(',', '.')
  }
  if (!/^\d+(\.\d+)?$/.test(text)) return undefined
  const [whole, part = ''] = text.split('.')
  const d = 10n ** BigInt(part.length)
  return { n: BigInt(whole ?? '0') * d + BigInt(part || '0'), d }
}

/** + − × ÷ and brackets over exact fractions; undefined for anything else (or a division by zero). */
function evaluate(expression: string): Fraction | undefined {
  const tokens = expression.match(/\d[\d.,]*|[-+*/()×x÷]/g)
  if (!tokens || tokens.join('') !== expression.replace(/\s+/g, '')) return undefined
  let at = 0
  const peek = () => tokens[at]
  const add = (a: Fraction, b: Fraction): Fraction => ({ n: a.n * b.d + b.n * a.d, d: a.d * b.d })
  const neg = (a: Fraction): Fraction => ({ n: -a.n, d: a.d })
  const mul = (a: Fraction, b: Fraction): Fraction => ({ n: a.n * b.n, d: a.d * b.d })
  const div = (a: Fraction, b: Fraction): Fraction | undefined => (b.n === 0n ? undefined : { n: a.n * b.d * (b.n < 0n ? -1n : 1n), d: a.d * (b.n < 0n ? -b.n : b.n) })
  const atom = (): Fraction | undefined => {
    const token = peek()
    if (token === undefined) return undefined
    if (token === '-') {
      at += 1
      const inner = atom()
      return inner ? neg(inner) : undefined
    }
    if (token === '+') {
      at += 1
      return atom()
    }
    if (token === '(') {
      at += 1
      const inner = sum()
      if (!inner || peek() !== ')') return undefined
      at += 1
      return inner
    }
    at += 1
    return numberOf(token)
  }
  const product = (): Fraction | undefined => {
    let left = atom()
    while (left && (peek() === '*' || peek() === '×' || peek() === 'x' || peek() === '/' || peek() === '÷')) {
      const op = tokens[at++]
      const right = atom()
      if (!right) return undefined
      left = op === '/' || op === '÷' ? div(left, right) : mul(left, right)
    }
    return left
  }
  const sum = (): Fraction | undefined => {
    let left = product()
    while (left && (peek() === '+' || peek() === '-')) {
      const op = tokens[at++]
      const right = product()
      if (!right) return undefined
      left = op === '+' ? add(left, right) : add(left, neg(right))
    }
    return left
  }
  const value = sum()
  return value && at === tokens.length ? value : undefined
}

/** A fraction of whole units → minor units, half up (away from zero). */
function roundToCents(value: Fraction): number | undefined {
  const scaled = value.n * 100n
  const negative = scaled < 0n !== value.d < 0n
  const n = scaled < 0n ? -scaled : scaled
  const d = value.d < 0n ? -value.d : value.d
  const whole = n / d
  const rest = n % d
  const rounded = rest * 2n >= d ? whole + 1n : whole
  const signed = negative ? -rounded : rounded
  const result = Number(signed)
  return Number.isFinite(result) ? result : undefined
}

// ── the payment window (design payModal) ───────────────────────────────────────────────────────────────────────────────────────
/** A payment day: today or before, never before 2000 (round 36: 31/12/2999 and 01/01/1900 were taken). */
export function payDayProblem(day: string, today: string): 'missing' | 'future' | 'early' | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return 'missing'
  if (day > today) return 'future'
  if (day < '2000-01-01') return 'early'
  return null
}

/** What a typed payment is above what is open (the yellow warning before Save), minor units; 0 when it is not above. */
export const aboveOpen = (amount: number | null | undefined, room: number): number => (amount !== null && amount !== undefined && amount > Math.max(0, room) ? amount - Math.max(0, room) : 0)

/** The day in a time zone (the site's today), ISO. */
export const dayIn = (now: Date, timeZone: string): string => new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now)

/** The open of a customer once one payment is left out (the window that changes it: its room). */
export function roomWithout(money: Money | undefined, paymentAmount: number): number {
  return (money?.open ?? 0) + paymentAmount
}

/** Under 640 px of its own room a grid of the book is one stacked block per customer (design round 36), never the grid. */
export const PHONE_BELOW_PX = 640
export const isPhoneRoom = (width: number): boolean => width > 0 && width < PHONE_BELOW_PX

/** A typed cell of a contact, an address or a link (People & addresses). */
export type CellField = 'name' | 'role' | 'phone' | 'email' | 'label' | 'lines' | 'postcode' | 'city' | 'country' | 'url'
/** The body of ONE typed cell: its field, emptied to null when the cell is cleared. */
export function cellPatch(field: CellField, typed: string): PartPatch {
  const patch: { -readonly [K in CellField]?: string | null } = {}
  patch[field] = typed === '' ? null : typed
  return patch
}
