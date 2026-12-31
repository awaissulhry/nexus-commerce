import { parsePrice } from '../../../lib/typed-price'
import type { SizeGridColour, SizeGridSize, SizeGridValue } from '@nexus/ui/grid/size-grid/index'
import { formatLegalMoney, formatNumber } from '../../../lib/i18n/format'
import type { Locale } from '../../../lib/i18n/locales'
import type {
  ApprovalReason,
  ApprovalRow,
  ApprovalStatus,
  PartyDetail,
  QuoteDetail,
  QuoteIssue,
  QuoteLine,
  QuoteListRow,
  QuoteOrder, // F-CQ-102
  QuoteStatus,
  QuoteVersionRow,
  SendCheck,
  StyleDetail,
  StyleRow,
  VersionStatus,
} from './api'
// B-W2b-382: the style block's rows, one per colourway (record/lines/key.ts).
import { colourRowsOf, gridLinesOf } from './record/lines/key'
// B-TH-257: "Customer sees: …" — the portal's own mapping of a request's state.
import { REQUEST_STATE_WORDS, requestStateOf, type PortalRequestState } from '@nexus/factory-domain/sales/portal-requests/state'
// F-CQ-102: the quotes list's group term and the "ends soon" days — the before-order rule's own (B-CQ-001).
import { ENDS_SOON_DAYS, QUOTE_GROUP_TERMS, type QuoteGroupTerm } from '@nexus/factory-domain/sales/before-order/groups'
// N33: the filter bar above the list.
import { addDays } from '@nexus/factory-domain/sales/quotes/quotes'
import { QUOTE_FILTERS } from '@nexus/factory-domain/views/filters/lists/sales'
import { addressBar, olderWindow, valuesIn, withoutField } from '../../../list-frame/filters/model'
import { pageDayOf } from '../../../lib/i18n/clock'
import { sized } from '../../../lib/size'
import { fitsAt } from './record/missing/model'

/**
 * The quotes screens' pure rules (SCR-034 list, SCR-035 record; B-W1-21, B-W1-24): what a person may see of the money
 * (their grains), what the next step is and why it is held, how lines group into style blocks and size grids, and how a
 * typed grid becomes the line writes. No fetching, no React: the tests hold them.
 */

export type Tone = 'neutral' | 'info' | 'success' | 'warning' | 'danger'

/** What money the person sees: the API drops what a grain does not reach; the screens say why a column is absent. */
export interface Grains {
  price: boolean
  cost: boolean
  margin: boolean
}

export function grainsOf(permissions: readonly string[]): Grains {
  const held = new Set(permissions)
  return { price: held.has('money.price'), cost: held.has('money.cost'), margin: held.has('money.margin') }
}

// ---- F-CP-146 (money wall D1-c, review A8): a person without the price grain sends no price key -------------------------

/** The keys of a quote line write that are prices — a discount % too: a percent of a price is a price. */
export const QUOTE_LINE_PRICE_KEYS = ['unitPrice', 'listUnitPrice', 'discountPct'] as const

/**
 * A quote line write as this person may send it: without the price grain NO price key at all — not even an empty one (the API's
 * grain wall refuses a body that names a price field, null included), nor a size's own price; the line then takes the customer's
 * price list, as the API reads a missing price. A price holder's body is sent as it is.
 */
export function quoteLineBody<T extends Record<string, unknown>>(body: T, grains: Pick<Grains, 'price'>): T {
  if (grains.price) return body
  const out: Record<string, unknown> = { ...body }
  for (const key of QUOTE_LINE_PRICE_KEYS) delete out[key]
  if (Array.isArray(out.sizes)) out.sizes = out.sizes.map((size: unknown) => (size && typeof size === 'object' ? Object.fromEntries(Object.entries(size).filter(([key]) => key !== 'unitPrice')) : size))
  return out as T
}

/** A priced document (the quote's PDF) is sent by someone who sees prices: why Send waits, or null. */
export const pricedSendHeld = (grains: Pick<Grains, 'price'> | undefined): { key: string } | null => (grains && !grains.price ? { key: 'pricedPdf.held' } : null)
// ---- end F-CP-146

// ---- B-CP-012 (the money wall, end check): an approval rule is a money flag the API leaves out without its grain ---------------
/**
 * The "Needs approval" words: with the broken rules the person reads ("Needs approval: margin under the floor"); when none is
 * readable (Sales: the margin floor is the margin grain's) the words alone — never a colon with nothing after it.
 */
export const needsApprovalKey = (reasons: string, where: 'summary' | 'held'): string => (reasons !== '' ? `${where}.needsApproval` : where === 'summary' ? 'moneyWall.needsApproval' : 'moneyWall.needsApprovalFirst')
// ---- end B-CP-012

export interface QuoteAbilities {
  view: boolean
  manage: boolean
  approve: boolean
  send: boolean
  /** Sets what things cost (the standard costs): writes by hand what a product of a quote costs. */
  costs?: boolean
  /** Makes products: a quote's line may ask for one that is not there yet. */
  products?: boolean
}

export function abilitiesOf(permissions: readonly string[]): QuoteAbilities {
  const held = new Set(permissions)
  return { view: held.has('quotes.view'), manage: held.has('quotes.manage'), approve: held.has('quotes.approve'), send: held.has('quotes.send'), costs: held.has('costing.rates.manage'), products: held.has('product.styles.manage') }
}

// ---- words and tones ----------------------------------------------------------------------------------------------------

export const STATUS_TONE: Record<QuoteStatus | VersionStatus, Tone> = {
  DRAFT: 'neutral',
  PENDING_APPROVAL: 'warning',
  APPROVED: 'info',
  SENT: 'info',
  ACCEPTED: 'success',
  DECLINED: 'danger',
  EXPIRED: 'neutral',
  SUPERSEDED: 'neutral',
  CANCELLED: 'neutral',
}

export const APPROVAL_TONE: Record<ApprovalStatus, Tone> = { PENDING: 'warning', APPROVED: 'success', REJECTED: 'danger', WITHDRAWN: 'neutral' }

/** Minor units (cents) as money in the person's language, as the design writes it (lib/i18n/format formatMoney): `6240 €` / `€ 6,240`. */
export function money(minor: number | null | undefined, currency: string, locale: Locale): string {
  if (minor === null || minor === undefined) return '—'
  return formatNumber(minor / 100, locale, { style: 'currency', currency })
}

/** owr-b-10: a legal amount (an invoice, a credit note, a payment) keeps its cents: `€ 6,240.00` / `6240,00 €`; '—' without one. */
export function legalMoney(minor: number | null | undefined, currency: string, locale: Locale): string {
  if (minor === null || minor === undefined) return '—'
  return formatLegalMoney(minor / 100, currency, locale)
}

/** A unit price as the API writes it ("450", "12.5") in the person's language, 2 to 4 decimals. */
export function unitPrice(value: string | null | undefined, currency: string, locale: Locale): string {
  if (value === null || value === undefined || value === '') return '—'
  const number = Number(value)
  if (!Number.isFinite(number)) return '—'
  return formatNumber(number, locale, { style: 'currency', currency, minimumFractionDigits: 2, maximumFractionDigits: 4 })
}

/** A percentage the API writes as text ("34.5357") with one decimal: `34,5 %` / `34.5%`. */
export function percent(value: string | null | undefined, locale: Locale): string {
  if (value === null || value === undefined || value === '') return '—'
  const number = Number(value)
  if (!Number.isFinite(number)) return '—'
  return formatNumber(number / 100, locale, { style: 'percent', minimumFractionDigits: 1, maximumFractionDigits: 1 })
}

/** A typed price in either language's way, as the API takes it (gh-s1-price-parse: one rule for every screen, lib/typed-price.ts). */
export { parsePrice }

/** A typed percentage 0–100 ("30", "12,5") as the API takes it; null when it is not one. */
export function parsePercent(text: string): string | null {
  const normalised = text.trim().replace(',', '.').replace(/%$/, '').trim()
  if (!/^\d{1,3}(\.\d{1,4})?$/.test(normalised)) return null
  return Number(normalised) <= 100 ? normalised : null
}

/** Whole days from `today` (YYYY-MM-DD) to `day` (YYYY-MM-DD); negative when past. */
export function daysUntil(day: string, today: string): number {
  return Math.round((Date.parse(`${day}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86_400_000)
}

/** Today at the company (or its day of a moment), as YYYY-MM-DD: an offer ends when its last day ends there. */
export function companyToday(now: Date = new Date()): string {
  return pageDayOf(now)
}

// ---- the list (SCR-034) -------------------------------------------------------------------------------------------------

/** Saved filters the tiles and the Rows menu share (one filter model: a tile puts its chips in the filter row). */
export const QUOTE_TILES = ['myDrafts', 'waiting', 'sent', 'expiring', 'accepted'] as const
export type QuoteTile = (typeof QUOTE_TILES)[number]

export interface ListFilters {
  status: QuoteStatus | null
  mine: boolean
  /** Sent quotes whose offer ends within 7 days (N33: the server's filter). */
  expiring: boolean
  q: string
  /** F-SA-224: one customer's quotes (`?party=`, the Sales lists' one customer filter); none: every customer. */
  party?: string | null
  // ---- F-CQ-102 (customer page › Quotes & incoming, 10-design §3.3): the group and the order, each kept only when said.
  /**
   * A before-order group of quotes (`?group=`): the band's door, OPEN_QUOTES, or LIVE ("Not closed"). null: every state, said on
   * purpose (a host's default no longer applies); absent: the host's default (Sales › Quotes: every state).
   */
  group?: QuoteGroupTerm | null
  /** The order (`?sort=`): Most urgent first, Newest first (the server's default), Valid until soonest (N33: the server's, over the whole list). */
  sort?: QuoteListSort | null
  // ---- end F-CQ-102
  /** N33: the filter bar's term (`?f=`): what it holds beside the older single terms above (QUOTES_BAR.term is the whole bar). */
  f: string
}

export const NO_FILTERS: ListFilters = { status: null, mine: false, expiring: false, q: '', party: null, f: '' }

// ---- N33: the filter bar. ONE customer stays `?party=` and ONE state `?status=` (the tiles, the saved views and the rest of the page
// read them); `?expiring=1` shows as its days (today to 7 days on) and the server keeps those quotes over the whole list.
export const QUOTES_BAR = addressBar<typeof QUOTE_FILTERS, ListFilters>(QUOTE_FILTERS, {
  single: { customer: 'party', status: 'status' },
  older: { validUntil: (filters) => (filters.expiring ? olderWindow(companyToday(), addDays(companyToday(), ENDS_SOON_DAYS)) : null) },
  cleared: { expiring: false },
})

/** The bar changed. A state picked in it looks in every quote, not inside a group ("Not closed"); none any more: the group the list opens with. */
export function barChange(filters: ListFilters, term: string): ListFilters {
  const next: ListFilters = { ...filters, ...QUOTES_BAR.change(filters, term) }
  if (valuesIn(QUOTE_FILTERS, term, 'status').length > 0) return { ...next, group: null }
  if (valuesIn(QUOTE_FILTERS, QUOTES_BAR.term(filters), 'status').length > 0) delete next.group
  return next
}

/** What the bar adds to a tile's own terms: everything but the state (and, for "Expiring", the last day), which the tile says itself. */
export function tileBarTerm(tile: QuoteTile, f: string): string {
  const open = withoutField(f, 'status')
  return tile === 'expiring' ? withoutField(open, 'validUntil') : open
}

/** A tile is pressed: its own terms; the customer and the rest of the bar stay. */
export const tileFilters = (tile: QuoteTile, filters: ListFilters): ListFilters => ({ ...filtersOfTile(tile), party: filters.party ?? null /* F-SA-224 */, f: tileBarTerm(tile, filters.f) })
// ---- end N33

export function filtersOfTile(tile: QuoteTile): ListFilters {
  switch (tile) {
    case 'myDrafts':
      return { ...NO_FILTERS, status: 'DRAFT', mine: true }
    case 'waiting':
      return { ...NO_FILTERS, status: 'PENDING_APPROVAL' }
    case 'sent':
      return { ...NO_FILTERS, status: 'SENT' }
    case 'expiring':
      return { ...NO_FILTERS, status: 'SENT', expiring: true }
    case 'accepted':
      return { ...NO_FILTERS, status: 'ACCEPTED' }
  }
}

/** The tile whose filters are exactly these (aria-pressed), else null. */
export function tileOfFilters(filters: ListFilters): QuoteTile | null {
  return QUOTE_TILES.find((tile) => {
    const of = filtersOfTile(tile)
    return of.status === filters.status && of.mine === filters.mine && of.expiring === filters.expiring && filters.q.trim() === ''
  }) ?? null
}

/** What narrows the list beside its filter bar (N33: the customer, the state and the days are in the bar, which says and clears its own). */
export function activeFilterCount(filters: ListFilters): number {
  return (filters.mine ? 1 : 0) + (filters.q.trim() ? 1 : 0)
}

/** Rows the expiring filter keeps: sent, valid until today + 7 days at most, not past. */
export function isExpiring(row: Pick<QuoteListRow, 'status' | 'validUntil'>, today: string): boolean {
  if (row.status !== 'SENT' || !row.validUntil) return false
  const left = daysUntil(row.validUntil, today)
  return left >= 0 && left <= 7
}

export interface TileCount {
  /** null: not read yet (or the read failed): the tile shows "—", never 0. */
  count: number | null
  /** More than the read took (the list's page): the tile says "200+". */
  more: boolean
  /**
   * The value of the accepted tile (price grain only), one sum per currency in the order first met (gh-s1-quote, glitch hunt D8: a quote
   * takes its company's currency — never one "EUR" sum of many currencies). null: a row's amount is held from this reader.
   */
  values?: readonly { readonly currency: string; readonly amount: number }[] | null
}

/**
 * gh-s1-quote (glitch hunt 12-07, D4): how many quotes of a fresh first page differ from the rows on screen — a new one, or another
 * version of one shown. The list's resync says this, not "one more update" per poll.
 */
export function quotesMoved(shown: readonly Pick<QuoteListRow, 'id' | 'version'>[], fresh: readonly Pick<QuoteListRow, 'id' | 'version'>[]): number {
  const before = new Map(shown.map((row) => [row.id, row.version]))
  return fresh.filter((row) => before.get(row.id) !== row.version).length
}

/** A tile's count from one read of its status (`more`: the read had another page). */
export function tileCount(tile: QuoteTile, rows: readonly QuoteListRow[] | null, more: boolean, today: string, me: string): TileCount {
  if (!rows) return { count: null, more: false }
  const of = filtersOfTile(tile)
  const kept = rows.filter((row) => (!of.mine || row.createdById === me) && (!of.expiring || isExpiring(row, today)))
  const values = tile === 'accepted' && kept.every((row) => row.netAmount !== undefined) ? sumsByCurrency(kept) : null
  return { count: kept.length, more, ...(tile === 'accepted' ? { values } : {}) }
}

/** gh-s1-quote (D8): the net amounts added per currency, in the order the rows first name each. */
function sumsByCurrency(rows: readonly QuoteListRow[]): { readonly currency: string; readonly amount: number }[] {
  const sums = new Map<string, number>()
  for (const row of rows) sums.set(row.currency, (sums.get(row.currency) ?? 0) + (row.netAmount ?? 0))
  return [...sums].map(([currency, amount]) => ({ currency, amount }))
}

// ---- F-CQ-102 (customer page › Quotes & incoming, 10-design §3.3, §4.2–4.4; settles C4, C5, C6, C32, C33, C34): the Quotes list's
// terms and its row in words — the group (`group`: the band's doors, "Not closed" = LIVE), the order (`sort`: Most urgent first on the
// server, Newest first, Valid until soonest), the ONE chips cell "Where it is" (≤ 3 chips: the state and who it
// waits on, the one fact that matters now, what the customer sees in its portal; then a quiet line) and the date cell. Shared by
// Sales › Quotes and the customer's tab (one list, two hosts). Pure: the view says the words. No amount in any chip (money wall);
// no person and no approver role (C4, C32); a quote's age in calendar days (C33).

export const QUOTE_LIST_SORTS = ['urgent', 'newest', 'valid'] as const
export type QuoteListSort = (typeof QUOTE_LIST_SORTS)[number]
export type { QuoteGroupTerm }

export const isQuoteGroupTerm = (value: string | null | undefined): value is QuoteGroupTerm => value !== null && value !== undefined && (QUOTE_GROUP_TERMS as readonly string[]).includes(value)
export const isQuoteListSort = (value: string | null | undefined): value is QuoteListSort => value !== null && value !== undefined && (QUOTE_LIST_SORTS as readonly string[]).includes(value)

/** The urgent read refused above 2,000 quotes (B-CQ-011, `querystring/sort`): its own words; the view offers Newest first. */
export const URGENT_TOO_MANY = 'list.sort.tooMany'

/** The server's order term of a sort (newest is its default; N33: Valid until is the server's too). */
export const serverSortOf = (sort: QuoteListSort | null | undefined): 'urgent' | 'valid' | undefined => (sort === 'urgent' || sort === 'valid' ? sort : undefined)

/** Whole calendar days in Rome from an instant to `today` (0: today; never negative). */
export const daysSince = (instant: string, today: string): number => Math.max(0, daysUntil(today, companyToday(new Date(instant))))

/** Words of the list's catalogue (`sales`), with their parameters. */
export interface ListWords {
  readonly key: string
  readonly params?: Readonly<Record<string, string | number>>
}

/** One chip of the chips cell. */
export interface WhereChip extends ListWords {
  readonly tone: Tone
  /** pill: the state and who it waits on · tag: the one fact that matters now · dashed: what the customer sees in its portal. */
  readonly look: 'pill' | 'tag' | 'dashed'
  /** The chip opens the quote's order (with orders.view). */
  readonly order?: { readonly id: string; readonly number: string }
  /** "Customer sees: …": the portal's own state (the view says its words in the reader's language). */
  readonly portal?: PortalRequestState
  /** A day the view formats into `{date}` ("Reminded on 20 Nov"). */
  readonly at?: string
}

/** The chips cell of a row: at most 3 chips, then the quiet line's counts (styles, pieces; never an amount). */
export interface WhereCell {
  readonly chips: readonly WhereChip[]
  readonly styles: number
  readonly pieces: number
}

/** The short words of why an accepted quote's order waits (the chip; the quote page keeps its long sentence). */
const ORDER_WAITS_CHIP = (reason: QuoteOrder['reason']): ListWords | null => (reason ? { key: `list.where.orderWaits.${reason}` } : null)

/**
 * The chips cell of a quote row (10-design §4.3, C32, C33). `customer`: the one name of the customer on this host (the tab's own
 * name; on Sales › Quotes the row's). Chip 1 the state and who it waits on; chip 2 the one fact (approval rejected, the sent revision
 * the customer still holds, ends in N days, reminded on, why the order waits, the order cancelled); chip 3 what the customer sees in
 * its portal (a quote made from a request: the quote page's own "Customer sees").
 */
export function quoteWhereOf(row: QuoteListRow, today: string, customer: string): WhereCell {
  const chips: WhereChip[] = []
  const fact = (chip: Omit<WhereChip, 'look'>) => chips.push({ ...chip, look: 'tag' })
  switch (row.status) {
    case 'DRAFT':
      chips.push({ key: 'list.where.draftUs', tone: 'neutral', look: 'pill' })
      if (row.approval === 'REJECTED') fact({ key: 'list.where.approvalRejected', tone: 'danger' })
      else if (row.customerHolds) fact({ key: 'list.where.holdsSent', tone: 'info' })
      break
    case 'PENDING_APPROVAL':
      chips.push({ key: 'list.where.approval', tone: 'warning', look: 'pill' })
      break
    case 'APPROVED':
      chips.push({ key: 'list.where.approvedReady', tone: 'info', look: 'pill' })
      break
    case 'SENT': {
      const sent = row.sentAt ? daysSince(row.sentAt, today) : null
      chips.push(sent === null ? { key: 'list.where.sent', params: { customer }, tone: 'info', look: 'pill' } : sent === 0 ? { key: 'list.where.sentToday', params: { customer }, tone: 'info', look: 'pill' } : { key: 'list.where.sentAgo', params: { count: sent, customer }, tone: 'info', look: 'pill' })
      const left = row.validUntil ? daysUntil(row.validUntil, today) : null
      if (left !== null && left < 0) fact({ key: 'record.validEnded', tone: 'warning' })
      else if (left === 0) fact({ key: 'list.where.endsToday', tone: 'warning' })
      else if (left !== null && left <= ENDS_SOON_DAYS) fact({ key: 'list.where.endsIn', params: { count: left }, tone: 'warning' })
      else if (row.reminderSentAt) fact({ key: 'list.where.remindedOn', tone: 'neutral', at: row.reminderSentAt })
      break
    }
    case 'ACCEPTED': {
      const order = row.order ?? null
      if (order?.state === 'MADE' && order.number) {
        chips.push({ key: 'list.where.acceptedOrder', params: { order: order.number }, tone: 'success', look: 'pill', ...(order.id ? { order: { id: order.id, number: order.number } } : {}) })
        if (order.status === 'CANCELLED') fact({ key: 'list.where.orderCancelled', tone: 'neutral' })
      } else if (order?.state === 'WAITS') {
        chips.push({ key: 'list.where.acceptedWaits', tone: 'warning', look: 'pill' })
        const why = ORDER_WAITS_CHIP(order.reason)
        if (why) fact({ ...why, tone: order.reason === 'NOT_MADE' ? 'neutral' : 'warning' })
      } else chips.push({ key: 'status.ACCEPTED', tone: 'success', look: 'pill' })
      break
    }
    case 'DECLINED':
      chips.push({ key: 'list.where.declined', params: { customer }, tone: 'neutral', look: 'pill' })
      break
    case 'EXPIRED':
    case 'CANCELLED':
      chips.push({ key: `status.${row.status}`, tone: 'neutral', look: 'pill' })
      break
  }
  const sees = customerSeesOf(row)
  if (sees) chips.push({ key: 'record.customerSees', tone: 'neutral', look: 'dashed', portal: sees })
  return { chips: chips.slice(0, 3), styles: row.styleCount ?? (row.picture ? 1 : 0), pieces: row.units }
}

/** The date cell of a quote (10-design §4.4): the day and its quiet words, or none ("—": not sent yet). */
export interface DateCell {
  readonly day: string | null
  readonly note: ListWords | null
  readonly tone: Tone
}

/** Valid until: a sent quote's day with how long it stands (amber within 7 days), an expired one's with "Offer ended", a declined one's day. */
export function quoteDateOf(row: Pick<QuoteListRow, 'status' | 'validUntil'>, today: string): DateCell {
  if (!row.validUntil || !['SENT', 'EXPIRED', 'DECLINED'].includes(row.status)) return { day: null, note: null, tone: 'neutral' }
  if (row.status === 'DECLINED') return { day: row.validUntil, note: null, tone: 'neutral' }
  const left = daysUntil(row.validUntil, today)
  if (row.status === 'EXPIRED' || left < 0) return { day: row.validUntil, note: { key: 'record.validEnded' }, tone: 'neutral' }
  if (left === 0) return { day: row.validUntil, note: { key: 'list.where.endsToday' }, tone: 'warning' }
  return { day: row.validUntil, note: { key: 'record.validLeft', params: { count: left } }, tone: left <= ENDS_SOON_DAYS ? 'warning' : 'neutral' }
}
// ---- end F-CQ-102

// ---- the record (SCR-035) ----------------------------------------------------------------------------------------------

// ---- B-TH-257 (threads plan TH-6, O-SAL-QUO-REC.body-F01; the rule of picture 38): the quote on RecordFrame — tabs 7 → 5. Activity
// goes (the docked thread beside every tab, its tools in the thread's "⋯": R-ACT); Documents does work (the live and frozen PDF,
// the accept link, the evidence, the proofs, the deposit) and merges into Approval: "Approval & sending" (R-1, R-6). The quote's
// copies are "Revisions" (the tab id stays `versions`).
export const QUOTE_TABS = ['lines', 'price', 'terms', 'versions', 'approval'] as const
export type QuoteTab = (typeof QUOTE_TABS)[number]

/** Every old `?tab=` keeps working (R-8): the tab it merged into; Activity lands on Lines with the thread opened (RecordFrame). */
export const MERGED_TABS: Readonly<Record<string, QuoteTab>> = { documents: 'approval', activity: 'lines' }

/** The tab an address asks for: one of the five, an old one's new home, else Lines. */
export function tabOf(asked: string | null | undefined): QuoteTab {
  const value = asked ?? ''
  return (QUOTE_TABS as readonly string[]).includes(value) ? (value as QuoteTab) : (Object.hasOwn(MERGED_TABS, value) ? MERGED_TABS[value]! : 'lines') // TH-6 part B: never a name of Object's own (?tab=constructor)
}

/** A tab whose body is a wide grid (the colour × size grids of Lines): the docked thread takes one third under 1600 px (PL1, R-18). */
export const isWideTab = (tab: QuoteTab): boolean => tab === 'lines'

/**
 * "Customer sees: …" (O-SAL-QUO-REC.band-F05; review R-01): what the customer reads of the request this quote was made from, from the
 * quote's own state and its order's — the portal's one mapping (factory-domain portal-requests/state), so the office never reads
 * "Quote sent" for a draft. Null: no request behind the quote (made by hand), nothing is drawn.
 */
export function customerSeesOf(quote: Pick<QuoteDetail, 'status' | 'madeFrom' | 'order'>): PortalRequestState | null {
  if (!quote.madeFrom) return null
  // TH-6 part B (B-TH-257 follow-up): the request's own state (an older API answer has none: QUOTED, as it was) — a request the
  // customer withdrew reads as the portal reads it, never "Quote being prepared".
  return requestStateOf({ status: quote.madeFrom.status ?? 'QUOTED', quoteStatus: quote.status, orderStatus: quote.order?.state === 'MADE' ? quote.order.status : null, declineReason: quote.madeFrom.declineReason ?? null })
}

/**
 * TH-6 part B (B-TH-257 follow-up; B-TH-090's WITHDRAWN, B-TH-095's word): beside the customer's "Withdrawn", the office reads when the
 * customer withdrew the request (when the API says so). Null for every other state (the customer's word says it all).
 */
export function requestWithdrawnOf(quote: Pick<QuoteDetail, 'madeFrom'>): { readonly at: string | null } | null {
  return quote.madeFrom?.status === 'WITHDRAWN' ? { at: quote.madeFrom.closedAt ?? null } : null
}

/** The customer's own words of that state, in the reader's language (the same words the portal shows). */
export const customerSeesWords = (state: PortalRequestState, locale: Locale): string => REQUEST_STATE_WORDS[state][locale === 'en' ? 'en' : 'it']
// ---- end B-TH-257

/** The version can change: a DRAFT current version, and the person edits quotes. */
export function isEditable(quote: Pick<QuoteDetail, 'current'>, can: Pick<QuoteAbilities, 'manage'>): boolean {
  return can.manage && quote.current.status === 'DRAFT'
}

/** Why the lines and terms are read-only (a message key), or null when they can change. */
export function readOnlyReason(quote: Pick<QuoteDetail, 'current' | 'status'>, can: Pick<QuoteAbilities, 'manage'>): string | null {
  if (!can.manage) return 'readOnly.noRight'
  switch (quote.current.status) {
    case 'DRAFT':
      return null
    case 'PENDING_APPROVAL':
      return 'readOnly.pending'
    case 'APPROVED':
      return 'readOnly.approved'
    case 'SENT':
      return 'readOnly.sent'
    case 'ACCEPTED':
      return 'readOnly.accepted'
    default:
      return 'readOnly.closed'
  }
}

/** The waiting approval request of the current version, if any. */
export function pendingRequest(quote: Pick<QuoteDetail, 'approval'>) {
  return quote.approval.requests.find((request) => request.status === 'PENDING') ?? null
}

export type NextStep = 'askApproval' | 'send' | 'decide' | 'withdraw' | 'answer' | 'revise' | 'none'

export interface NextStepView {
  step: NextStep
  /** Why the primary cannot run now (a message key with its params), else null. */
  held: { key: string; params?: Record<string, string | number> } | null
}

/** The primary action of the band and the summary rail, by state (design: "Next step by state"). */
// F-CP-146: + the person's grains — Send of the priced PDF waits for someone who sees prices (said, never hidden).
export function nextStep(quote: QuoteDetail, me: string, can: QuoteAbilities, grains?: Pick<Grains, 'price'>): NextStepView {
  const status = quote.current.status
  if (status === 'DRAFT') {
    if (quote.approval.needed) {
      if (!can.manage) return { step: 'askApproval', held: { key: 'held.noManage' } }
      if (!quote.canAskApproval) return { step: 'askApproval', held: firstBlock(quote.issues) }
      return { step: 'askApproval', held: null }
    }
    if (!can.send) return { step: 'send', held: { key: 'held.noSend' } }
    return { step: 'send', held: pricedSendHeld(grains) }
  }
  if (status === 'PENDING_APPROVAL') {
    const request = pendingRequest(quote)
    if (request && request.createdById === me) return { step: 'withdraw', held: can.manage ? null : { key: 'held.noManage' } }
    if (can.approve) return { step: 'decide', held: null }
    return { step: 'withdraw', held: can.manage ? null : { key: 'held.noManage' } }
  }
  if (status === 'APPROVED') return { step: 'send', held: can.send ? pricedSendHeld(grains) /* F-CP-146 */ : { key: 'held.noSend' } }
  // The offer waits for its customer. They answer on their link, or they call: who sends offers writes it down.
  if (status === 'SENT' && can.send && grains?.price) return { step: 'answer', held: null }
  if (status === 'SENT') return { step: 'revise', held: can.manage ? null : { key: 'held.noManage' } }
  // F-CQ-204 (Q1-B3, C28): an expired or declined quote gets a new revision too ("Make revision N"; the API allows it) — for who manages.
  if ((status === 'EXPIRED' || status === 'DECLINED') && can.manage) return { step: 'revise', held: null }
  return { step: 'none', held: null }
}

/** The lines with a price of 0, by the number that the page gives them: a price nobody typed, or a free piece. */
export const linesWithoutPrice = (quote: Pick<QuoteDetail, 'issues' | 'lines'>): number[] => {
  const without = new Set(quote.issues.filter((issue) => issue.code === 'NOT_PRICED').map((issue) => issue.lineId))
  return quote.lines.filter((line) => without.has(line.id)).map((line) => line.seq)
}

/**
 * The word of a rule that asks an approver. A margin that nobody can count yet is no margin under the floor: what it costs is not written; nor is one
 * that rests on a cost by hand, which another person has to look at.
 */
export const ruleWord = (rule: { readonly reason: ApprovalReason; readonly known: boolean; readonly ownCost?: boolean | undefined; readonly alsoUnder?: boolean | undefined }): string =>
  rule.reason !== 'MARGIN_FLOOR' ? `reason.${rule.reason}` : !rule.known ? 'reason.COST_UNKNOWN' : rule.ownCost ? (rule.alsoUnder ? 'reason.FLOOR_OWN_COST' : 'reason.OWN_COST') : 'reason.MARGIN_FLOOR'

/** The words of a request, by the rules as they stand (its lines are frozen, so they are the ones it was asked for). */
export const requestWords = (reasons: readonly ApprovalReason[], rules: QuoteDetail['approval']['rules']): string[] =>
  reasons.map((reason) => {
    const rule = rules.find((one) => one.reason === reason)
    return ruleWord({ reason, known: rule?.known ?? true, ownCost: rule?.ownCost, alsoUnder: rule?.alsoUnder })
  })

/** The word of a request in the list of approvals: it keeps what it was asked for. */
export const askedWord = (row: { readonly ownCost?: boolean | undefined; readonly marginPct?: string | null | undefined; readonly marginFloorPct?: string | null | undefined }, reason: ApprovalReason): string =>
  ruleWord({ reason, known: row.marginPct !== null, ownCost: row.ownCost, alsoUnder: row.marginPct != null && row.marginFloorPct != null && Number(row.marginPct) < Number(row.marginFloorPct) })

export interface ProductWithoutCost {
  readonly styleId: string
  readonly code: string
  readonly name: string
  /** The net price of one piece, all its lines together; null: not seen, or no price. */
  readonly netUnit: string | null
  /** What a person wrote by hand; null: nothing yet. */
  readonly unitCost: string | null
}

/** The products of a quote whose cost nobody knows, or somebody wrote by hand; `rough`: also those that count with the rough standard of their kind. */
export function productsWithoutCost(quote: Pick<QuoteDetail, 'lines'>, rough = false): ProductWithoutCost[] {
  const open = quote.lines.filter((line) => line.kind !== 'FEE' && (!line.costComplete || line.costByHand === true || (rough && line.costRough === true)))
  return [...new Set(open.map((line) => line.styleId))].map((styleId) => {
    const lines = open.filter((line) => line.styleId === styleId)
    const pieces = lines.reduce((sum, line) => sum + line.quantity, 0)
    const net = lines.every((line) => typeof line.netAmount === 'number') ? lines.reduce((sum, line) => sum + line.netAmount!, 0) : null
    return { styleId, code: lines[0]!.style.code, name: lines[0]!.style.name, netUnit: net === null || net <= 0 || pieces <= 0 ? null : String(net / pieces / 100), unitCost: lines.find((line) => line.costByHand === true)?.unitCost ?? null }
  })
}

/** This person may write what a product of this quote costs (the server asks the same). */
export const mayWriteCost = (quote: Pick<QuoteDetail, 'current'>, can: Pick<QuoteAbilities, 'manage' | 'costs'>, grains: Pick<Grains, 'cost'>): boolean => quote.current.status === 'DRAFT' && can.manage && can.costs === true && grains.cost

/** Nothing but an unknown cost asks an approver: written, the quote may go by itself. */
export const onlyCostAsks = (quote: Pick<QuoteDetail, 'approval'>): boolean => {
  const broken = quote.approval.rules.filter((rule) => rule.broken)
  return broken.length > 0 && broken.every((rule) => ruleWord(rule) === 'reason.COST_UNKNOWN')
}

/** The margin in percent at a price and a cost of one piece. */
export const marginAt = (netUnit: string | null, cost: string): string | null => (netUnit === null || Number(netUnit) <= 0 ? null : String(((Number(netUnit) - Number(cost)) / Number(netUnit)) * 100))

/** The costs as typed: each as the server takes it, whether one is no number above 0, and what changes. */
export function costsTyped(products: readonly ProductWithoutCost[], typed: Readonly<Record<string, string>>): { byStyle: Record<string, string | null>; wrong: boolean; changes: { styleId: string; unitCost: string | null }[] } {
  const byStyle: Record<string, string | null> = {}
  let wrong = false
  const changes: { styleId: string; unitCost: string | null }[] = []
  for (const product of products) {
    const text = (typed[product.styleId] ?? '').trim()
    const cost = text === '' ? null : parsePrice(text)
    if (text !== '' && (cost === null || Number(cost) <= 0)) {
      wrong = true
      continue
    }
    byStyle[product.styleId] = cost
    if (cost === null ? product.unitCost !== null : product.unitCost === null || Number(cost) !== Number(product.unitCost)) changes.push({ styleId: product.styleId, unitCost: cost })
  }
  return { byStyle, wrong, changes }
}

/** The first issue that stops the approval request (BLOCKS), as a held reason. */
export function firstBlock(issues: readonly QuoteIssue[]): NextStepView['held'] {
  const block = issues.find((issue) => issue.severity === 'BLOCKS')
  return block ? { key: `issue.${block.code}`, params: { size: block.size ?? '' } } : { key: 'held.checking' }
}

/** Why the person may not decide this request now (a message key), or null: own request, no right, margin needed. */
export function decideHeld(quote: Pick<QuoteDetail, 'approval'>, me: string, can: Pick<QuoteAbilities, 'approve'>, grains: Grains): string | null {
  const request = pendingRequest(quote)
  if (!request) return 'decide.held.NOT_WAITING'
  if (request.createdById === me && quote.approval.alone !== 'MAY') return 'decide.held.OWN_REQUEST'
  if (!can.approve) return 'decide.held.NO_RIGHT'
  if (request.reasons.includes('MARGIN_FLOOR') && !grains.margin) return 'decide.held.NEEDS_MARGIN'
  if (request.yourCost) return 'decide.held.OWN_COST'
  return null
}

/** The margin against the floor, in one of three tones (the summary rail's meter; null without the margin grain). */
export function marginTone(marginPct: string | null | undefined, floorPct: string | null | undefined): Tone | null {
  if (marginPct === undefined || floorPct === undefined) return null
  if (marginPct === null || floorPct === null) return 'neutral'
  const margin = Number(marginPct)
  const floor = Number(floorPct)
  if (margin < 0) return 'danger'
  if (margin < floor) return 'warning'
  return 'success'
}

// ---- lines: style blocks and size grids ---------------------------------------------------------------------------------

export interface StyleBlock {
  styleId: string
  code: string
  name: string
  /** "Rev 3 released" / "Draft rev 4 — estimate" / none. */
  revision: { revision: number; status: string } | null
  lines: QuoteLine[]
}

/** Lines grouped by style, in the order the first line of each style was added. */
export function styleBlocks(lines: readonly QuoteLine[]): StyleBlock[] {
  const blocks: StyleBlock[] = []
  for (const line of [...lines].sort((a, b) => a.seq - b.seq)) {
    let block = blocks.find((entry) => entry.styleId === line.styleId)
    if (!block) {
      block = { styleId: line.styleId, code: line.style.code, name: line.style.name, revision: line.styleRevision, lines: [] }
      blocks.push(block)
    }
    block.lines.push(line)
  }
  return blocks
}

/** The quantities of a block's lines: colourway → size → pieces (B-W2b-382: its size-grid lines; a fee line has no sizes). */
export function gridValueOf(lines: readonly QuoteLine[]): Record<string, Record<string, number>> {
  const value: Record<string, Record<string, number>> = {}
  for (const line of gridLinesOf(lines)) value[line.colourwayId] = Object.fromEntries(line.sizes.map((row) => [row.size, row.quantity]))
  return value
}

/** The sizes a colour of a product is offered in: those with a SKU that is on; of a new product that has none yet, every size it was made with. */
export const sizesOffered = (style: { readonly sizes: readonly string[]; readonly matrix?: { readonly generated?: boolean | undefined } }, colourway: { readonly offeredSizes: readonly string[] }): string[] =>
  style.matrix?.generated === false ? [...style.sizes] : [...colourway.offeredSizes]

/** A block's columns and rows: the style's sizes and colourways when known (offered cells), else what the lines hold. */
export function gridShapeOf(lines: readonly QuoteLine[], style: StyleDetail | null, extraColourways: readonly string[] = []): { sizes: SizeGridSize[]; colours: SizeGridColour[] } {
  if (style) {
    const labels = new Map(style.matrix.sizes.map((size) => [size.code, size.label]))
    const sizes = style.sizes.map((code) => ({ key: code, label: sized(labels.get(code) ?? code) }))
    const wanted = new Set([...lines.map((line) => line.colourwayId), ...extraColourways])
    const colours = style.colourways
      .filter((colourway) => wanted.has(colourway.id))
      .map((colourway) => ({ key: colourway.id, label: `${colourway.code} · ${colourway.name}`, swatch: colourway.colour?.hex ?? null, offered: sizesOffered(style, colourway) }))
    return { sizes, colours }
  }
  const sizeKeys: string[] = []
  for (const line of lines) for (const row of line.sizes) if (!sizeKeys.includes(row.size)) sizeKeys.push(row.size)
  return {
    sizes: sizeKeys.map((key) => ({ key, label: sized(key) })),
    // B-W2b-382 (XF7:05): one row per colourway, also when a fee line shares a goods line's colourway.
    colours: colourRowsOf(lines),
  }
}

export type LineWrite =
  | { kind: 'add'; colourwayId: string; sizes: { size: string; quantity: number }[] }
  | { kind: 'edit'; lineId: string; colourwayId: string; sizes: { size: string; quantity: number }[] }
  | { kind: 'remove'; lineId: string; colourwayId: string }

const sizesOf = (row: Readonly<Record<string, number>> | undefined): { size: string; quantity: number }[] =>
  Object.entries(row ?? {})
    .filter(([, quantity]) => quantity > 0)
    .map(([size, quantity]) => ({ size, quantity }))

const sameSizes = (a: readonly { size: string; quantity: number }[], b: readonly { size: string; quantity: number }[]): boolean => {
  const key = (rows: readonly { size: string; quantity: number }[]) =>
    [...rows]
      .filter((row) => row.quantity > 0)
      .sort((x, y) => x.size.localeCompare(y.size))
      .map((row) => `${row.size}:${row.quantity}`)
      .join(',')
  return key(a) === key(b)
}

/**
 * What a person typed of a grid: the cells they changed, never the whole grid. `shown` is what stood there when they typed. The others
 * stay what the quote says, so a number a colleague saved meanwhile is neither hidden nor written over.
 */
export function typedCells(typed: SizeGridValue | undefined, shown: SizeGridValue, next: SizeGridValue): Record<string, Record<string, number>> {
  const out = Object.fromEntries(Object.entries(typed ?? {}).map(([colour, row]) => [colour, { ...row }]))
  for (const colour of new Set([...Object.keys(shown), ...Object.keys(next)])) {
    for (const size of new Set([...Object.keys(shown[colour] ?? {}), ...Object.keys(next[colour] ?? {})])) {
      const quantity = next[colour]?.[size] ?? 0
      if (quantity !== (shown[colour]?.[size] ?? 0)) out[colour] = { ...out[colour], [size]: quantity }
    }
  }
  return out
}

/** What is still to save after `written` was: the cells typed since. Null: nothing is left. */
export function cellsLeft(typed: SizeGridValue | undefined, written: SizeGridValue): Record<string, Record<string, number>> | null {
  const left = Object.entries(typed ?? {})
    .map(([colour, row]) => [colour, Object.fromEntries(Object.entries(row).filter(([size, quantity]) => written[colour]?.[size] !== quantity))] as const)
    .filter(([, row]) => Object.keys(row).length > 0)
  return left.length > 0 ? Object.fromEntries(left) : null
}

/** The typed cells over what the quote says now: what the grid shows, and what is saved. */
export function laidOver(saved: SizeGridValue, typed: SizeGridValue | undefined): Record<string, Record<string, number>> {
  const out = Object.fromEntries(Object.entries(saved).map(([colour, row]) => [colour, { ...row }]))
  for (const [colour, row] of Object.entries(typed ?? {})) out[colour] = { ...out[colour], ...row }
  return out
}

/**
 * What a typed grid asks of the API, colourway by colourway: a colourway with pieces and no line is added, a line whose
 * pieces changed is edited, a line left with no piece is removed (a size-grid line has at least one piece). Unchanged
 * rows ask nothing.
 */
export function lineWrites(lines: readonly QuoteLine[], typed: SizeGridValue): LineWrite[] {
  const writes: LineWrite[] = []
  for (const [colourwayId, row] of Object.entries(typed)) {
    // B-W2b-382: the colourway's size-grid line (a fee or made-to-measure line of that colourway is never edited from the grid).
    const line = gridLinesOf(lines).find((entry) => entry.colourwayId === colourwayId)
    const sizes = sizesOf(row)
    if (!line) {
      if (sizes.length > 0) writes.push({ kind: 'add', colourwayId, sizes })
    } else if (sizes.length === 0) {
      writes.push({ kind: 'remove', lineId: line.id, colourwayId })
    } else if (!sameSizes(line.sizes, sizes)) {
      writes.push({ kind: 'edit', lineId: line.id, colourwayId, sizes })
    }
  }
  return writes
}

/** The size-grid warnings of a block's lines: a size no valid certificate covers. */
export function certificateIssues(lines: readonly QuoteLine[]): { colour: string; size: string }[] {
  return lines.flatMap((line) => line.sizes.filter((row) => row.certificate.outcome === 'refused').map((row) => ({ colour: line.colourwayId, size: row.size })))
}

/** The lowest-margin line (margin grain), or null. */
export function lowestMarginLine(lines: readonly QuoteLine[]): QuoteLine | null {
  let lowest: QuoteLine | null = null
  for (const line of lines) {
    if (line.marginPct === undefined || line.marginPct === null) continue
    if (!lowest || Number(line.marginPct) < Number(lowest.marginPct)) lowest = line
  }
  return lowest
}

export function unitsOf(lines: readonly QuoteLine[]): number {
  return lines.reduce((sum, line) => sum + line.quantity, 0)
}

// ---- terms ----------------------------------------------------------------------------------------------------------------

export interface TermsDraft {
  contactId: string
  customerRef: string
  billToAddressId: string
  shipToAddressId: string
  language: 'it' | 'en'
  validUntil: string
  firmOffer: boolean
  promiseDate: string
  paymentTerms: string
  /** B-W2a-49: the library's terms ('' = none: the typed text is printed). */
  paymentTermsId: string
  depositPct: string
  depositKind: 'ACCONTO' | 'CAPARRA' | 'CAPARRA_PENITENZIALE'
  changeNote: string
}

export function termsDraftOf(quote: QuoteDetail): TermsDraft {
  const current = quote.current
  return {
    contactId: quote.contactId ?? '',
    customerRef: quote.customerRef ?? '',
    billToAddressId: current.billToAddressId ?? '',
    shipToAddressId: current.shipToAddressId ?? '',
    language: current.language === 'en' ? 'en' : 'it',
    validUntil: current.validUntil ?? '',
    firmOffer: current.firmOffer,
    promiseDate: current.promiseDate ?? '',
    paymentTerms: current.paymentTerms ?? '',
    paymentTermsId: current.paymentTermsId ?? '',
    depositPct: current.depositPct ?? '',
    depositKind: current.depositKind ?? 'ACCONTO',
    changeNote: current.changeNote ?? '',
  }
}

/** The fields that changed, as the PATCH sends them (empty text = null). */
/**
 * gh-s1-quote (glitch hunt 12-07, D2): the quote was read again under typed terms (the poll, a live change, the delivery card's save) —
 * the fields I changed keep what I typed, every other field takes the fresh quote's value. Nothing typed is lost; nobody else's
 * change is sent back by my save.
 */
export function rebaseTerms(shown: TermsDraft, typed: TermsDraft, fresh: TermsDraft): TermsDraft {
  const out = { ...fresh }
  for (const key of Object.keys(fresh) as (keyof TermsDraft)[]) if (typed[key] !== shown[key]) (out as Record<keyof TermsDraft, unknown>)[key] = typed[key]
  return out
}

export function termsPatch(before: TermsDraft, after: TermsDraft): Record<string, unknown> {
  const patch: Record<string, unknown> = {}
  const text = (value: string) => (value.trim() === '' ? null : value.trim())
  if (after.contactId !== before.contactId) patch.contactId = text(after.contactId)
  if (after.customerRef !== before.customerRef) patch.customerRef = text(after.customerRef)
  if (after.billToAddressId !== before.billToAddressId) patch.billToAddressId = text(after.billToAddressId)
  if (after.shipToAddressId !== before.shipToAddressId) patch.shipToAddressId = text(after.shipToAddressId)
  if (after.language !== before.language) patch.language = after.language
  if (after.validUntil !== before.validUntil) patch.validUntil = text(after.validUntil)
  if (after.firmOffer !== before.firmOffer) patch.firmOffer = after.firmOffer
  if (after.promiseDate !== before.promiseDate) patch.promiseDate = text(after.promiseDate)
  // Library terms print their own name: the typed text is sent only without them (or when it was changed by hand).
  if (after.paymentTermsId !== before.paymentTermsId) patch.paymentTermsId = text(after.paymentTermsId)
  if (after.paymentTerms !== before.paymentTerms && (after.paymentTermsId === '' || after.paymentTermsId === before.paymentTermsId)) patch.paymentTerms = text(after.paymentTerms)
  if (after.depositPct !== before.depositPct) patch.depositPct = after.depositPct.trim() === '' ? null : parsePercent(after.depositPct)
  if (after.depositKind !== before.depositKind) patch.depositKind = after.depositKind
  if (after.changeNote !== before.changeNote) patch.changeNote = text(after.changeNote)
  return patch
}

/** What stops the terms from being saved (message keys per field). */
export function termsProblems(draft: TermsDraft, today: string): Partial<Record<keyof TermsDraft, string>> {
  const problems: Partial<Record<keyof TermsDraft, string>> = {}
  if (draft.validUntil && draft.validUntil < today) problems.validUntil = 'terms.problem.validPast'
  if (draft.depositPct.trim() !== '' && parsePercent(draft.depositPct) === null) problems.depositPct = 'terms.problem.depositPct'
  return problems
}

/** A party's addresses that can be a bill-to / ship-to (active, and made for it; the default first). */
export function addressChoices(party: PartyDetail | null, kind: 'bill' | 'ship', /** what the quote has now stays in its list */ now = '') {
  if (!party) return []
  const active = party.addresses.filter((address) => address.status === 'ACTIVE' && (address.id === now || fitsAt(kind, address.kinds)))
  const isDefault = (address: (typeof active)[number]) => (kind === 'bill' ? address.isDefaultBillTo : address.isDefaultShipTo)
  return [...active].sort((a, b) => Number(isDefault(b)) - Number(isDefault(a)))
}

// ---- versions, links, approvals -------------------------------------------------------------------------------------------

/** The link card's state for the newest sent version: the live link, else the newest one's state; null: none made. */
export function linkSummary(versions: readonly QuoteVersionRow[]): { state: 'LIVE' | 'REVOKED' | 'USED_UP' | 'EXPIRED'; expiresAt: string; email: string | null; revision: number } | null {
  for (const version of versions) {
    if (version.links.length === 0) continue
    const live = version.links.find((link) => link.state === 'LIVE')
    const newest = live ?? [...version.links].sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0]!
    return { state: newest.state, expiresAt: newest.expiresAt, email: newest.email, revision: version.revision }
  }
  return null
}

/** The rule words of a request: margin, discount (no figure: the margin grain shows the numbers elsewhere). */
export function reasonKeys(reasons: readonly ApprovalReason[]): string[] {
  return reasons.map((reason) => `reason.${reason}`)
}

/** The approvals queue's next row after `id` (after a decision the next one opens), else the previous, else null. */
export function nextAfter(rows: readonly Pick<ApprovalRow, 'id'>[], id: string): string | null {
  const index = rows.findIndex((row) => row.id === id)
  if (index < 0) return rows[0]?.id ?? null
  return rows[index + 1]?.id ?? rows[index - 1]?.id ?? null
}

/** The send dialog's first blocking check (the Send button is held with it). */
export function firstBlockingCheck(check: Pick<SendCheck, 'checks'> | null): SendCheck['checks'][number] | null {
  return check?.checks.find((item) => item.severity === 'BLOCKS') ?? null
}

/** A style picker row's tags: released or an estimate, PPE class, made-to-measure. */
export function styleTags(style: Pick<StyleRow, 'revisionState' | 'ppeClass' | 'mtmAllowed'>): string[] {
  const tags = [style.revisionState === 'RELEASED' ? 'style.released' : style.revisionState === 'DRAFT' ? 'style.estimate' : 'style.noRevision']
  if (style.mtmAllowed) tags.push('style.mtm')
  return tags
}

// ---- B-W2a-49: list price, duplicate, start from a past quote -------------------------------------------------------------

/** How a line's price stands against the customer's price list: at it, below or above it (by hand or a discount), or no list. */
export type ListPriceState = 'atList' | 'below' | 'above' | 'noList'

export function listPriceState(line: Pick<QuoteLine, 'unitPrice' | 'listUnitPrice'>): ListPriceState {
  if (line.listUnitPrice === null || line.listUnitPrice === undefined || line.unitPrice === undefined) return 'noList'
  const list = Number(line.listUnitPrice)
  const price = Number(line.unitPrice)
  if (!Number.isFinite(list) || !Number.isFinite(price) || price === list) return 'atList'
  return price < list ? 'below' : 'above'
}

/** The difference from the list price in percent (one decimal as text "-5.0"), or null at the list price / without one. */
export function offListPct(line: Pick<QuoteLine, 'unitPrice' | 'listUnitPrice'>): string | null {
  if (listPriceState(line) === 'atList' || listPriceState(line) === 'noList') return null
  const list = Number(line.listUnitPrice)
  if (list <= 0) return null
  return (((Number(line.unitPrice) - list) / list) * 100).toFixed(4)
}

/**
 * What a copy left out, in this screen's words (the API answers English sentences: B-W2a-30 quotes/duplicate.ts — each
 * kind is matched here and said as a `sales` key; anything else says "no longer offered").
 */
export function droppedWords(dropped: { seq: number; size: string | null; reason: string }): { key: string; params: Record<string, string | number> } {
  if (/made-to-measure/i.test(dropped.reason)) return { key: 'dup.dropped.mtm', params: { line: dropped.seq } }
  if (dropped.size !== null) return { key: 'dup.dropped.size', params: { line: dropped.seq, size: dropped.size } }
  if (/none of its sizes/i.test(dropped.reason)) return { key: 'dup.dropped.noSizes', params: { line: dropped.seq } }
  return { key: 'dup.dropped.other', params: { line: dropped.seq } }
}

/** A copy's warnings in this screen's words: today only the price basis (net ⇄ VAT included) changed between customers. */
export function warningWords(warning: string): { key: string } {
  return /VAT/.test(warning) ? { key: 'dup.warning.basis' } : { key: 'dup.warning.other' }
}

/** The New quote dialog's "Start from" (design pop:quotes.new): Blank, or a past quote (Template, Inquiry: W2b). */
export const START_FROM = ['blank', 'past'] as const
export type StartFrom = (typeof START_FROM)[number]

/** A sent offer whose last day is over: its link takes no yes any more, a new version does. */
export const offerEnded = (quote: Pick<QuoteDetail, 'current'>, today: string): boolean => quote.current.status === 'SENT' && quote.current.validUntil !== null && quote.current.validUntil < today
