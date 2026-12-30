import type { SalesOrderStatus } from '@nexus/factory-domain/sales/orders/orders'
import { isStalePrice } from '@nexus/factory-domain/pricing/write-words'
import { isApiError, issuePath, type ApiError, type ApiIssue } from '../api/errors'
import { pageLanguage } from '../api/shape-sentence'
import type { Locale } from '../i18n/locales'
import type { SheetDepartmentStep } from '../orders-sheet/model'
import { ADD_TERM } from '../order-draft/add-door' // owr-s4-35: S2's add=1 door of the request pages
import { absAmount, belowZero, decimalOf, decimalSumOf, sumAmounts, type Unclear } from './decimal-sum'
import type { PriceLine, PriceOrder, PricesRead } from './schema'

/**
 * owr-s4-4 step 4.1 — THE PRICES SHEET's rules, pure (no React, no fetch): the rows (P = an order, C = one of its lines), the columns and
 * the coloured strip per door (prototype sheet.js `sheetCols` / `sheetGroups` :42-55), what a typed price is (`sheetSetLine` yprice /
 * fprice: refused "Type a number, or a sum like =480+20." · "A price cannot be under 0." · "A price has 6 digits at most: up to €
 * 999,999."), who may type where, the factory price's tag, the equal states, the totals of the shown or selected orders (Decimal sums
 * of the server's order totals), the KPI words, the rows that changed (they flash), and every toast. Each door maps its read in, answers
 * its acts and opens its orders.
 */

/** The part's own words (`messages/<locale>/prices-sheet.json`). */
export const NS = 'prices-sheet'

export type PricesDoor = 'office' | 'portal'

// ---- the tabs and the KPI tiles -----------------------------------------------------------------------------------------------

export const PRICE_TABS = ['all', 'neq', 'open', 'eq'] as const
export type PriceTab = (typeof PRICE_TABS)[number]
export const isPriceTab = (value: string | null | undefined): value is PriceTab => (PRICE_TABS as readonly string[]).includes(value ?? '')
/** A tab's tone (prototype `PRICE_FILTERS`): Not equal red · Not priced yet yellow · Equal emerald. */
export const TAB_TONE: Readonly<Record<PriceTab, 'red' | 'yellow' | 'emerald' | null>> = Object.freeze({ all: null, neq: 'red', open: 'yellow', eq: 'emerald' })

/** owr-s4-13 (look S4 K3): a tile's tone = the design's (prototype js/sheet.js:234 `t-red` · `t-yellow` · `t-emerald` · `t-violet`), a DS grid tone. */
export type KpiTone = 'red' | 'yellow' | 'emerald' | 'violet'

export interface KpiTile {
  readonly id: 'neq' | 'open' | 'eq' | 'own' | 'official'
  /** The words; a count tile's words follow its count ("Line not equal" / "Lines not equal"). */
  readonly key: string
  readonly count?: number
  readonly amount?: string
  readonly tone: KpiTone
  /** The tab a count tile filters (the same rows as the tab); null for the two totals. */
  readonly tab: PriceTab | null
}

/** The five tiles (prototype `pricesPage`): three counts that filter, then the customer's own total and the official total (lock). */
export function kpiTilesOf(kpis: PricesRead['kpis'], door: PricesDoor): KpiTile[] {
  return [
    { id: 'neq', key: 'kpi.notEqual', count: kpis.notEqual, tone: 'red', tab: 'neq' },
    { id: 'open', key: 'kpi.notPriced', count: kpis.notPriced, tone: 'yellow', tab: 'open' },
    { id: 'eq', key: 'kpi.equal', count: kpis.equal, tone: 'emerald', tab: 'eq' },
    { id: 'own', key: `kpi.own.${door}`, amount: kpis.ownTotal, tone: 'emerald', tab: null },
    { id: 'official', key: 'kpi.official', amount: kpis.officialTotal, tone: 'violet', tab: null },
  ]
}

// ---- the sheet's geometry (owr-s4-13, look S4 K4 / K6) ------------------------------------------------------------------------

/** A row of the sheet: the design's 40 px (prototype css/v2.css:436 `.sheet th,.sheet td{height:40px;padding:0 10px}`), not the DS media
 * row's 52; the 32 px picture of the order and the line still fits (4 px above and below). */
export const PRICE_ROW_PX = 40

/**
 * owr-s4-15a (look S4 K13, P1 / P8 and the agreed grid A1 / A8 / A14): the heads row and the strip above it as the design's table, not
 * the DS compact header (28 px each) — prototype css/v2.css:436 `.sheet th,.sheet td{height:40px}` (the heads), :438 `.sheet thead
 * tr.strip th{…height:30px}` (the strip). The agreed grid is the same table (js/sheet.js:256-257 `table.sheet pl`): it takes both too.
 */
export const SHEET_HEAD_PX = 40
export const SHEET_STRIP_PX = 30

/**
 * owr-s4-20a (look S4 K21, P1 / P8; owr-s4-15a open point 4): the totals row as the design's table foot — prototype css/v2.css:465
 * `.sheet tfoot td{…height:44px}` — never the DS's pinned row at the heads' 40 px (NexusGrid IE.4: a page may bring its own row height).
 */
export const SHEET_TOTALS_PX = 44

/** A row's height: the totals row (AG's pinned bottom row) 44 px, every other row the design's 40 px. */
export function priceRowHeightOf(params: { readonly node: { readonly rowPinned?: string | null } }): number {
  return params.node.rowPinned ? SHEET_TOTALS_PX : PRICE_ROW_PX
}

/** What really scrolls sideways in the grid (AG Grid 36: `.ag-grid-viewport`, the rows' viewport; the header and the scroll bar follow
 * it): the scroll hint (lib/scroll-hint, prototype js/app.js:323 `sheetEdge`) reads and moves it — no second scroll box. */
export const SHEET_SCROLLER = '.ag-grid-viewport'

// ---- the rows -----------------------------------------------------------------------------------------------------------------

export type RowKind = 'P' | 'C'

export interface SheetRow {
  readonly key: string
  readonly kind: RowKind
  readonly order: PriceOrder
  readonly line: PriceLine | null
}

export const orderKey = (order: Pick<PriceOrder, 'kind' | 'id'>): string => `o:${order.kind}:${order.id}`
export const lineKey = (order: Pick<PriceOrder, 'kind' | 'id'>, line: Pick<PriceLine, 'lineId'>): string => `l:${order.kind}:${order.id}:${line.lineId}`
export const TOTALS_KEY = 'totals'

/** Each order (P) and, unless the person shut it, its lines (C) right under it; the read's order. No "New row" (prices). */
export function sheetRowsOf(orders: readonly PriceOrder[], shut: ReadonlySet<string>): SheetRow[] {
  const rows: SheetRow[] = []
  for (const order of orders) {
    const key = orderKey(order)
    rows.push({ key, kind: 'P', order, line: null })
    if (shut.has(key)) continue
    for (const line of order.lines) rows.push({ key: lineKey(order, line), kind: 'C', order, line })
  }
  return rows
}

// ---- the columns and the strip --------------------------------------------------------------------------------------------------

export type PriceColumn = 'what' | 'customer' | 'pieces' | 'where' | 'ownPrice' | 'ownTotal' | 'equal' | 'factoryPrice' | 'factoryTotal'
export type PriceGroup = 'order' | 'production' | 'yours' | 'eq' | 'ours'

/**
 * The data columns (prototype `sheetCols`, prices): the office adds "Customer" after "Subject · product". N12 (the Owner 2026-12-17): the act
 * column is no data column — the design system's actionsColumn after the bands, pinned right (view/PriceCells `actColumnOf`).
 */
export function columnsOf(door: PricesDoor): PriceColumn[] {
  return ['what', ...(door === 'office' ? (['customer'] as const) : []), 'pieces', 'where', 'ownPrice', 'ownTotal', 'equal', 'factoryPrice', 'factoryTotal']
}

export const COLUMN_GROUP: Readonly<Record<PriceColumn, PriceGroup>> = Object.freeze({
  what: 'order',
  customer: 'order',
  pieces: 'order',
  where: 'production',
  ownPrice: 'yours',
  ownTotal: 'yours',
  equal: 'eq',
  factoryPrice: 'ours',
  factoryTotal: 'ours',
})

/** The strip's tones (prototype `sheetGroups`): Order slate · Production orange · the customer's prices emerald · "=" slate · the factory's violet. */
export const GROUP_TONE: Readonly<Record<PriceGroup, string>> = Object.freeze({ order: 'slate', production: 'orange', yours: 'emerald', eq: 'slate', ours: 'violet' })

/** The lock in the strip stands over the side this person cannot change: the factory's on the portal, the customer's in the office. */
export const lockedGroupOf = (door: PricesDoor): PriceGroup => (door === 'portal' ? 'ours' : 'yours')

/** Each column's first width (px, prototype `sheetCols` prices); the identity column is 256. The factory's price: the lock, the longest tag ("speciale") and the price stand whole beside each other. */
export const COLUMN_WIDTH: Readonly<Record<PriceColumn, number>> = Object.freeze({ what: 190, customer: 150, pieces: 70, where: 200, ownPrice: 136, ownTotal: 104, equal: 104, factoryPrice: 172, factoryTotal: 104 })
export const IDENTITY_WIDTH = 256
export const NUMBER_COLUMNS: ReadonlySet<PriceColumn> = new Set<PriceColumn>(['pieces', 'ownPrice', 'ownTotal', 'factoryPrice', 'factoryTotal'])
/** The columns a person may hide in Customise (the order's subject, the prices and "Equal?" always stay). */
export const OPTIONAL_COLUMNS: readonly PriceColumn[] = ['customer', 'pieces', 'where', 'ownTotal', 'factoryTotal']

/** The strip's bands: each run of neighbouring columns of one group is one band. */
export function groupsOf(columns: readonly PriceColumn[]): Array<{ readonly group: PriceGroup; readonly columns: PriceColumn[] }> {
  const out: Array<{ group: PriceGroup; columns: PriceColumn[] }> = []
  for (const column of columns) {
    const group = COLUMN_GROUP[column]
    const last = out[out.length - 1]
    if (last && last.group === group) last.columns.push(column)
    else out.push({ group, columns: [column] })
  }
  return out
}

// ---- typing a price -----------------------------------------------------------------------------------------------------------

export type PriceTyped = { readonly kind: 'empty' } | { readonly kind: 'bad' } | { readonly kind: 'negative' } | { readonly kind: 'big' } | Unclear | { readonly kind: 'value'; readonly value: string }

/** A price is 0 to 999,999 (design round 36, QA W1-28 / W2-06). */
export const PRICE_MAX = '999999'

/**
 * A typed price (the customer's own, or the office's on an ORDER line): empty takes it away; a number or a sum like `=480+20` is worked out
 * in Decimal; under 0 → "negative"; more than 999,999 → "big"; a number that can be read two ways → "unclear"; anything else → "bad". The typed text stays on a refusal.
 */
export function priceTyped(text: string): PriceTyped {
  const source = text.replace(/−/g, '-')
  if (/^\s*-\s*[\d.,]+\s*$/.test(source)) return { kind: 'negative' }
  const sum = decimalSumOf(source)
  if (sum.kind !== 'value') return sum
  if (belowZero(sum.value)) return { kind: 'negative' }
  if (decimalOf(sum.value)?.greaterThan(PRICE_MAX)) return { kind: 'big' }
  return { kind: 'value', value: sum.value }
}

/** A person of the customer who only reads this page (Finance): no own price to type, no draft to delete. */
export const readsOnly = (door: PricesDoor, mayTake: boolean, acts: Pick<ActMay, 'deleteDraft'>): boolean => door === 'portal' && !mayTake && !acts.deleteDraft

/** The customer types its own price where the read allows it (DRAFT; SENT with D6; an open ORDER) — only on the portal. */
export const mayTypeOwn = (door: PricesDoor, line: PriceLine): boolean => door === 'portal' && line.own.editable

/**
 * The office types its own price, with the price right, on a line of any life (owb-of-wf4, the Owner 2026-11-30 "Follow the design":
 * prototype sheet.js:110 fprice `ed: !portal && money`): an ORDER line (an amendment), a DRAFT or SENT line (the request line's own
 * price of ours, carried onto the order at Confirm). Was: an ORDER line only, a DRAFT / SENT line "Confirm the order first".
 */
export const mayTypeOurs = (door: PricesDoor, mayPrice: boolean): boolean => door === 'office' && mayPrice

/** The undo arrow "Back to the agreed price (€ n)": a price typed by hand on a line that has an agreed price (office, price right; any life). */
export const mayBack = (door: PricesDoor, line: PriceLine, mayPrice: boolean): boolean => door === 'office' && mayPrice && line.factory.source === 'HAND' && line.factory.agreed !== null

// ---- the factory price's tag and the equal states ------------------------------------------------------------------------------

export interface Tag {
  readonly key: string
  readonly tip: string
  readonly tipParams?: Readonly<Record<string, string>>
  /** "offered" and "by hand" / "special" read as a price someone set apart (prototype `.ptag.hand`). */
  readonly apart: boolean
}

/**
 * The tag before the factory price (prototype sheet.js:108): "agreed" (from the agreed prices) · "offered" (an OFFER: waits for the
 * customer's yes; lead answer: shown "offered") · "by hand" (office) / "special" (portal) for a price typed on the line. owr-s4-10 (the
 * "agreed" bug): a price from today's price list carries NO tag — it is not an agreed price (the customer's Agreed prices page may hold
 * none), and the design draws no tag for it; its hover says where it comes from (`listTipOf`).
 */
export function factoryTagOf(line: PriceLine, door: PricesDoor): Tag | null {
  const factory = line.factory
  if (factory.price === null || factory.source === null || factory.source === 'LIST') return null
  if (factory.source === 'HAND') return { key: door === 'office' ? 'tag.byHand' : 'tag.special', tip: factory.agreed === null ? 'tag.tip.hand' : 'tag.tip.handAgreed', tipParams: factory.agreed === null ? undefined : { price: factory.agreed }, apart: true }
  if (factory.source === 'OFFER') return { key: 'tag.offered', tip: 'tag.tip.offered', apart: true }
  return { key: 'tag.agreed', tip: factory.step === null ? 'tag.tip.agreed' : 'tag.tip.agreedStep', tipParams: factory.step === null ? undefined : { step: factory.step }, apart: false }
}

/** owr-s4-10: the hover of a factory price from today's price list ("From the price list: no agreed price yet."); null for any other. */
export const listTipOf = (line: PriceLine): string | null => (line.factory.price !== null && line.factory.source === 'LIST' ? 'tag.tip.list' : null)

/**
 * owr-s4-10 (P1 bug: "Piece 10 of 1"): a line's place in its order, 1 to n (prototype sheetIdentity "Piece ${i + 1} of n", sheetCell
 * "Race suit ${i + 1}") — never the line's stored position (an order line's `seq` counts 10, 20, …).
 */
export function pieceNoOf(order: Pick<PriceOrder, 'lines'>, line: Pick<PriceLine, 'lineId' | 'seq'>): number {
  const at = order.lines.findIndex((entry) => entry.lineId === line.lineId)
  return at >= 0 ? at + 1 : line.seq
}

/**
 * owr-s4-10 (P1, P7): what names an order in the sheet and its cards — the number the read gives (the portal reads the customer's own
 * "Your order 14", never the office's series: B-TH-303); a draft has none ("Draft", as the orders sheet). owr-s4-16 (look S4 P7; design
 * core.js:352 `portalNo`): a SENT order on the portal is "Your order 7" from the read's `yourNumber`, in the reader's language (the same
 * words as an order's; S2's #2391 gives it at the first Send); a draft keeps "Draft" even with a stray number (D7); one sent before the
 * number existed, or an older answer, "Your order". The office names every row by its own series, as before.
 */
export function orderNameOf(order: Pick<PriceOrder, 'kind' | 'number' | 'yourNumber'>, door: PricesDoor, t: (key: string) => string, locale: Locale): string {
  if (door === 'portal' && order.kind === 'SENT' && order.yourNumber) return order.yourNumber.words[locale]
  if (order.number.trim() !== '') return order.number
  return t(door === 'portal' && order.kind !== 'DRAFT' ? 'id.yourOrder' : 'id.draft')
}

/**
 * owr-s4-14a (look S4 K11, P1 / P7 / P8 / P14): an order's picture, built from its lines (the read sends the lines' pictures; the order's
 * own `picture` stays null — no server change): its first piece's picture with "+n" for the other pieces (prototype js/ui.js:14 `orderPic`:
 * `itemPic(o.items[0], size, { more: o.items.length - 1 })`; the sheet's js/sheet.js:127 `orderPage(o, 30)`). The first line that has a
 * picture gives it; no line with one: none (the placeholder). `count` = the order's lines (the part draws "+count − 1").
 */
export function orderPictureOf(order: Pick<PriceOrder, 'lines'>): { readonly url: string | null; readonly product: string; readonly count: number } {
  const first = order.lines.find((line) => line.picture?.url) ?? null
  return { url: first?.picture?.url ?? null, product: first?.product ?? '', count: order.lines.length }
}

/**
 * owr-s4-14a (look S4 P14): a phone card's second line — the office's "subject · customer", only the parts that exist (an order with no
 * subject reads "Seed Racing", never "· Seed Racing"); the portal's: the subject.
 */
export function cardSubOf(order: Pick<PriceOrder, 'subject' | 'customer'>, door: PricesDoor): string {
  const parts = door === 'office' ? [order.subject, order.customer?.name ?? ''] : [order.subject]
  return parts
    .map((part) => part.trim())
    .filter((part) => part !== '')
    .join(' · ')
}

export type EqualState = { readonly kind: 'none' } | { readonly kind: 'equal' } | { readonly kind: 'notEqual'; readonly diff: string; readonly lower: boolean }

/** A line: "✓ Equal", or "≠ € 40" (the difference for one piece; `lower` = the customer's price is the lower one), or nothing to compare. */
export function equalOf(line: PriceLine): EqualState {
  if (line.equal === null) return { kind: 'none' }
  if (line.equal === 'EQUAL') return { kind: 'equal' }
  return { kind: 'notEqual', diff: absAmount(line.diff) ?? '0.00', lower: belowZero(line.diff) }
}

export type OrderEqual = { readonly kind: 'none' } | { readonly kind: 'equal' } | { readonly kind: 'partly'; readonly open: number } | { readonly kind: 'notEqual'; readonly unequal: number; readonly compared: number }

/** An order: "≠ n of m" while a line differs, "✓ Equal" once every line has both prices and agrees, how many lines still miss one, nothing before any line is compared. */
export function orderEqualOf(order: PriceOrder): OrderEqual {
  const { compared, unequal, open } = order.totals
  if (compared === 0) return { kind: 'none' }
  if (unequal > 0) return { kind: 'notEqual', unequal, compared }
  return open > 0 ? { kind: 'partly', open } : { kind: 'equal' }
}

// ---- the totals row -----------------------------------------------------------------------------------------------------------

export interface Totals {
  readonly orders: number
  /** The totals are those of the selected orders ("Totals of n selected orders"). */
  readonly selected: boolean
  readonly pieces: number
  readonly own: string | null
  readonly factory: string | null
  readonly unequal: number
  readonly compared: number
  /** Own − factory over the orders (signed). */
  readonly diff: string | null
}

/** The totals of the selected orders, else of every order shown: the server's order totals summed in Decimal (never a JavaScript number). */
export function totalsOf(orders: readonly PriceOrder[], selected: ReadonlySet<string>): Totals {
  const picked = orders.filter((order) => selected.has(orderKey(order)))
  const base = picked.length > 0 ? picked : orders
  return {
    orders: base.length,
    selected: picked.length > 0,
    pieces: base.reduce((sum, order) => sum + order.totals.pieces, 0),
    own: sumAmounts(base.map((order) => order.totals.own)),
    factory: sumAmounts(base.map((order) => order.totals.factory)),
    unequal: base.reduce((sum, order) => sum + order.totals.unequal, 0),
    compared: base.reduce((sum, order) => sum + order.totals.compared, 0),
    diff: sumAmounts(base.map((order) => order.totals.diff)),
  }
}

// ---- what "Take the factory price" reaches -------------------------------------------------------------------------------------

/** Every line of these orders whose own price differs from (or misses) a factory price, and that the customer may change. */
export function takeableOf(orders: readonly PriceOrder[]): Array<{ readonly order: PriceOrder; readonly line: PriceLine }> {
  return orders.flatMap((order) => order.lines.filter((line) => line.factory.price !== null && line.equal !== 'EQUAL' && line.own.editable).map((line) => ({ order, line })))
}

/** How many lines of an order "Take the factory price" would change (the bulk button's count). */
export const takeableCount = (orders: readonly PriceOrder[]): number => takeableOf(orders).length

// ---- the rows that changed (they flash once) ---------------------------------------------------------------------------------

const lineSignature = (line: PriceLine): string => [line.own.price, line.factory.price, line.factory.source, line.equal, line.pieces].join('|')

/**
 * The rows a new read changed (walk 10: Otto types 500, Bianca's row flashes): each line whose own price, factory price, source, equal
 * state or pieces moved, and its order. A row new to the read flashes too; nothing flashes on the first read.
 */
export function changedKeysOf(before: PricesRead | null, after: PricesRead): string[] {
  if (!before) return []
  const old = new Map<string, string>()
  for (const order of before.orders) for (const line of order.lines) old.set(lineKey(order, line), lineSignature(line))
  const keys = new Set<string>()
  for (const order of after.orders) {
    for (const line of order.lines) {
      const key = lineKey(order, line)
      if (old.get(key) !== lineSignature(line)) {
        keys.add(key)
        keys.add(orderKey(order))
      }
    }
  }
  return [...keys]
}

/** How long a changed row flashes (the orders sheet's flash look); with reduced motion it does not flash at all. */
export const FLASH_MS = 1600

/** The live events after which the sheet reads again: an agreed price, a customer's price on an order, an order or a request line. */
export function touchesPrices(type: string): boolean {
  return type === 'agreed_price.changed' || type === 'sales_order.brand_price_changed' || type.startsWith('sales_order.') || type.startsWith('portal_order_request.')
}

// ---- a failed read is never drawn as data (owr-s4-15a, look round 3 "to check": zeros after a 429) ------------------------------

/** What a read asked for: the tab, the search and the door's own key (the office's customer chip). */
export const readTermsKey = (terms: { readonly tab: PriceTab; readonly q: string }, doorKey: string): string => JSON.stringify([terms.tab, terms.q.trim(), doorKey])

/**
 * What stays on screen after a read failed (a 429, a lost connection): the read of the SAME terms (a live re-read, a re-read after an act,
 * Try again) stays under the error's words; a read of OTHER terms (another tab, a search, another customer) is never shown under the new
 * ones — its rows would stand under a tab they do not belong to. Null: the page has no read and draws only the words.
 */
export function afterFailedRead<R>(shown: R | null, shownTerms: string | null, asked: string): R | null {
  return shown !== null && shownTerms === asked ? shown : null
}

/**
 * What the sheet draws (look S4 P8 after a 429: every tile 0, empty tabs and no words). With a read: the tiles, the card and the sheet
 * (the error's words above them when the last read failed). With none: never the tiles, the tab counts or the totals row — they would read
 * 0 as if 0 were the data — but the read's words: "Reading the prices…" while it reads, the error with Try again once it failed.
 */
export type SheetFace = 'sheet' | 'reading' | 'failed'
export const sheetFaceOf = (hasRead: boolean, loading: boolean, failed: boolean): SheetFace => (hasRead ? 'sheet' : failed && !loading ? 'failed' : 'reading')

// ---- the acts and their answers -----------------------------------------------------------------------------------------------

/** Every change the sheet asks its door for. */
export type PricesAct =
  | { readonly kind: 'own'; readonly order: PriceOrder; readonly line: PriceLine; readonly price: string | null }
  | { readonly kind: 'ours'; readonly order: PriceOrder; readonly line: PriceLine; readonly price: string; /** Why a price of 0 is free. */ readonly freeReason?: string }
  | { readonly kind: 'back'; readonly order: PriceOrder; readonly line: PriceLine }
  | { readonly kind: 'take'; readonly lines: ReadonlyArray<{ readonly order: PriceOrder; readonly line: PriceLine }>; readonly scope: 'one' | 'bulk' }
  /** owr-s4-23: delete a DRAFT (the bin, after its window asked): the door's existing delete of a draft, at the draft's own version. */
  | { readonly kind: 'deleteDraft'; readonly order: PriceOrder }

/** `held`: the server has its own reason (`words`), said as it is. */
export type RefusalWhy = 'price' | 'negative' | 'big' | 'forbidden' | 'stale' | 'held' | 'gone' | 'offline' | 'failed'

export type PricesAnswer = { readonly ok: true; readonly count: number; /** The page said it already, with its Undo. */ readonly said?: true } | { readonly ok: false; readonly why: RefusalWhy; readonly words?: string; /** The words are in the reader's language already. */ readonly said?: true }

/** A typed price's refusal (the typed text stays). */
export function typedRefusalOf(typed: PriceTyped): RefusalWhy | null {
  if (typed.kind === 'bad') return 'price'
  if (typed.kind === 'negative') return 'negative'
  if (typed.kind === 'big') return 'big'
  return null
}

/** Somebody else changed the order or the line since it was read; every other 409 has its own reason. */
export const changedSince = (error: unknown): boolean => isApiError(error) && error.kind === 'conflict' && (isStalePrice(error.english) || error.issues.some((issue) => issuePath(issue) === 'version'))

/** The rule of the order that said no to this line; null: what was typed is no price. */
const ruleOf = (error: ApiError): ApiIssue | null => error.issues.find((issue) => /^body[/.](lines|freeReason)/.test(issuePath(issue)) && !!issue.message) ?? null

/** An error of the door's call, as the reason the person reads (never a 500 page). */
export function refusalWhyOf(error: unknown): RefusalWhy {
  if (!isApiError(error)) return 'failed'
  if (error.kind === 'forbidden' || error.kind === 'signed_out') return 'forbidden'
  if (error.kind === 'conflict') return changedSince(error) ? 'stale' : 'held'
  if (error.kind === 'not_found') return 'gone'
  if (error.kind === 'invalid') return ruleOf(error) ? 'held' : 'price'
  if (error.kind === 'unavailable' || error.kind === 'rate_limited') return 'offline'
  return 'failed'
}

/** An error as the sheet's answer: the server's own reason goes with it. */
export function refusedAnswerOf(error: unknown): PricesAnswer {
  const why = refusalWhyOf(error)
  if (why !== 'held' || !isApiError(error)) return { ok: false, why }
  const rule = ruleOf(error)
  return rule?.words ? { ok: false, why, words: rule.words[pageLanguage()], said: true } : { ok: false, why, words: rule?.message ?? error.message }
}

export type ToastTone = 'success' | 'info' | 'warning' | 'danger'

export interface Toast {
  readonly key: string
  readonly params?: Readonly<Record<string, string | number>>
  readonly tone: ToastTone
  /** The server's own reason, instead of the key's words. */
  readonly words?: string
}

/** A refusal in words: the typed ones are warnings, a 403 says the door's words ("Prices are not part of your access."). */
export function refusalToastOf(why: RefusalWhy, door: PricesDoor): Toast {
  const typed = why === 'price' || why === 'negative' || why === 'big'
  return { key: why === 'forbidden' ? `refused.forbidden.${door}` : `refused.${why}`, tone: typed ? 'warning' : 'danger' }
}

/** The toast of an act (prototype app.js): a typed price says nothing (the toolbar's autosave says "Saved"); the rest word for word. */
export function toastOf(act: PricesAct, answer: PricesAnswer, door: PricesDoor): Toast | null {
  // owr-s4-23 (prototype app.js:217 binDraft: "The draft is deleted. It was never sent."): a held delete says why (`draftRefusalOf`)
  if (act.kind === 'deleteDraft') return answer.ok ? { key: 'toast.draftDeleted', tone: 'success' } : draftRefusalOf(answer.why, door)
  if (!answer.ok) return { ...refusalToastOf(answer.why, door), ...(answer.words ? { words: answer.words } : {}) }
  if (act.kind === 'back') return { key: 'toast.back', tone: 'success' }
  if (act.kind === 'take') {
    if (act.scope === 'one') return { key: 'toast.takeOne', tone: 'success' }
    return answer.count > 0 ? { key: 'toast.takeMany', params: { count: answer.count }, tone: 'success' } : { key: 'toast.takeNone', tone: 'info' }
  }
  return null
}

/** Every toast and refusal key the part may show (a test holds each in English AND Italian). */
export const TOAST_KEYS: readonly string[] = Object.freeze([
  'toast.back',
  'toast.takeOne',
  'toast.takeMany',
  'toast.takeNone',
  'toast.draftDeleted', // owr-s4-23
  'refused.price',
  'refused.negative',
  'refused.big',
  'refused.forbidden.office',
  'refused.forbidden.portal',
  'refused.stale',
  'refused.changed',
  'refused.emptied',
  'refused.waits',
  'refused.held',
  'refused.gone',
  'refused.offline',
  'refused.failed',
  'refused.draftHeld.office', // owr-s4-23: the existing held words of each door's delete
  'refused.draftHeld.portal',
])

// ---- the keys (ONE ⓘ in the foot) and the phone ---------------------------------------------------------------------------------

export const PRICE_KEYS: ReadonlyArray<{ readonly keys: readonly string[]; readonly id: string }> = Object.freeze([
  { keys: ['↑', '↓', '←', '→'], id: 'arrows' },
  { keys: ['↵'], id: 'enter' },
  { keys: ['Tab'], id: 'tab' },
  { keys: ['Esc'], id: 'esc' },
  { keys: ['Space'], id: 'select' },
  { keys: ['⇧', 'click'], id: 'range' },
])

/** Under this width of its own room the sheet gives way to cards (the design's 719 px: `.only-wide` / `.ocards`). */
export const CARDS_BELOW_PX = 720
export const isCardsRoom = (width: number): boolean => width > 0 && width < CARDS_BELOW_PX

/** A card's line (prototype `pricesPage` .ocards): its equal state in words, the own total, the official total. */
export type CardEqual = { readonly kind: 'notEqual'; readonly diff: string } | { readonly kind: 'equal' } | { readonly kind: 'partly'; readonly open: number } | { readonly kind: 'open' }

export function cardEqualOf(order: PriceOrder): CardEqual {
  if (order.totals.unequal > 0) return { kind: 'notEqual', diff: absAmount(order.totals.diff) ?? '0.00' }
  if (order.totals.compared > 0) return order.totals.open > 0 ? { kind: 'partly', open: order.totals.open } : { kind: 'equal' }
  return { kind: 'open' }
}

// ---- the act column (prototype sheetCell 'act': the design's acts per state) ----------------------------------------------------

/** The order's main act: "Send…" (the customer's draft), "Confirm" (the office's draft or sent order), else "Open ›". */
export type MainAct = 'open' | 'send' | 'confirm'
/** The customer's second act, an icon: Withdraw a draft or a sent order; ask the factory to cancel after Confirm. */
export type SideAct = 'withdraw' | 'askCancel'
export type RowAct = MainAct | SideAct
/** owr-s4-f7 (PORTAL H11): the acts the portal's Prices sheet does IN PLACE (S2's Orders sheet mechanics), not through a link. */
export type InPlaceAct = 'send' | 'withdraw' | 'askCancel'

/** Who may do which act (the door reads it from the person's rights; the act itself lives on today's order page, through its door). */
export interface ActMay {
  readonly send: boolean
  readonly confirm: boolean
  readonly withdraw: boolean
  readonly askCancel: boolean
  /**
   * owr-s4-23: the draft row's bin (`mayDeleteDraft`) — the right today's delete of a draft checks at its door: the portal's drafts bar
   * `portal.orderDrafts.edit`, never in a preview (S2's OrdersPage `mayDraft`); the office's orders.manage (S2's office sheet
   * `may.deleteDraft`, officeDiscard's ORDERS_MANAGE) — and there each row's own `mayDiscard` too. Absent: no bin.
   */
  readonly deleteDraft?: boolean
  /**
   * owr-s4-35 (full list row 1): the portal's "+" on a DRAFT row — the right S2's portal add=1 door opens the picker for: a draft keeper
   * (`portal.orderDrafts.edit`), never in a preview. Absent: no portal "+". (The office's "+" asks `confirm`.)
   */
  readonly addToDraft?: boolean
}

export const NO_ACTS: ActMay = Object.freeze({ send: false, confirm: false, withdraw: false, askCancel: false })

const isLife = (order: Pick<PriceOrder, 'life'>, ...lives: string[]): boolean => lives.includes(order.life)

/** The main act per state (S2's orders sheet `mainActOf`, the same rule): office Confirm on a draft / sent order; portal Send… on a draft. */
export function mainActOf(order: Pick<PriceOrder, 'kind' | 'life'>, door: PricesDoor, may: ActMay): MainAct {
  if (door === 'office' && order.kind !== 'ORDER' && isLife(order, 'DRAFT', 'SENT') && may.confirm) return 'confirm'
  if (door === 'portal' && order.kind === 'DRAFT' && isLife(order, 'DRAFT') && may.send) return 'send'
  return 'open'
}

/** The customer's icon act (S2's `sideActOf`): Withdraw before Confirm; ask to cancel while confirmed, in production or ready. */
export function sideActOf(order: Pick<PriceOrder, 'life'>, door: PricesDoor, may: ActMay): SideAct | null {
  if (door !== 'portal') return null
  // owr-s4-f7 (PORTAL H11): the "×" of a SENT order only, as S2's Orders sheet (a draft has its bin; withdrawing is for a sent order).
  if (isLife(order, 'SENT') && may.withdraw) return 'withdraw'
  if (isLife(order, 'CONFIRMED', 'IN_PRODUCTION', 'READY_TO_SHIP') && may.askCancel) return 'askCancel'
  return null
}

// ---- a line's "Where it is" (prototype sheetCell 'where' on a piece: the stage of its slowest basket) ----------------------------

/** The fixed department a line's work is in now (its stage, through the orders sheet's ONE stage map), or null: not started or unknown. */
/**
 * owr-s4-f6 (PRODUCTS row 17; prototype sheet.js:105): a piece row's department = where its line's SLOWEST basket is (the read's
 * `where.department`); none in work (or a "Status" customer, whose read sends none): null — the office then says "—", the portal the
 * order's life (P: the level "Status" shows the status only, on the piece row too). Never the order's plain stage any more.
 */
export function lineDepartmentOf(line: Pick<PriceLine, 'where'>): number | null {
  return line.where?.department ?? null
}
/** owr-s4-f6 (office): one of the line's baskets has an open problem — the red flag beside its department. */
export const lineProblemOf = (line: Pick<PriceLine, 'where'>): boolean => line.where?.problem === true

// ---- owr-s4-20d (look S4 K17, P1 / P8): the order's department bar on its P row ----------------------------------------------------

/** The read's department state as the ONE part's (lib/orders-sheet DeptDots), mapped as S2's doors map theirs (office-sheet/map.ts). */
const DEPARTMENT_STATE: Readonly<Record<NonNullable<PriceOrder['departments']>[number]['state'], SheetDepartmentStep['state']>> = Object.freeze({ DONE: 'done', NOW: 'now', TO_COME: 'later' })

/**
 * owr-s4-20d (look S4 K17; prototype js/sheet.js:127 `deptBar(o)` after the order's name, js/ui.js:59): an ORDER row's department bar as
 * the ONE part draws it (lib/orders-sheet DeptDots: done · now · later) — the read's steps in their order. A DRAFT or SENT row (a request)
 * none, even if a read sent some; an order the read sends none for (no route, walled, an older answer): none. No step = no bar.
 */
export function orderStepsOf(order: Pick<PriceOrder, 'kind' | 'departments'>): SheetDepartmentStep[] {
  if (order.kind !== 'ORDER') return []
  return (order.departments ?? []).map((step) => ({ no: step.no, state: DEPARTMENT_STATE[step.state] }))
}

// ---- owr-s4-21 (look S4 K17, P8): the office's "+" (Add a piece to this order) on the P row ----------------------------------------

/**
 * The one ORDER status that takes the office's "+", as the design: prototype core.js:496 `canEditOrder = (o, door) => door === 'portal' ?
 * ['draft','sent'] : ['draft','sent','confirmed']` — of the orders, only a CONFIRMED one (never In production, never Ready, though their
 * lines may still be amended on the order page). The order status enum's name for it (factory-domain sales/orders `SalesOrderStatus`).
 */
export const ADD_PIECE_STATUS: SalesOrderStatus = 'CONFIRMED'

/**
 * owr-s4-21 (prototype js/sheet.js:127 `canEditOrder(o, door) ? ibtn('sheetAddLine', o.id, 'plus', 'Add a piece to this order', 'ghost')`,
 * core.js:705 `sheetAddLine`): the "+" after the row's name and its department bar; the phone cards none (oplus.js:59). owr-s4-35 (full
 * list row 1, the Owner's yes 2026-12-02; core.js:496 `canEditOrder = (o, door) => door === 'portal' ? ['draft','sent'] :
 * ['draft','sent','confirmed']`):
 *   office  a DRAFT or a SENT request (the request's own status) and a CONFIRMED order (`ADD_PIECE_STATUS`), for a person who may change
 *           orders (`may.confirm`: orders.manage, Prices by customer `officeActsOf` — the right the draft page's own Add and the order
 *           page's "Add a line" ask; a SENT request: the confirm right, S2's `sentAdds`)
 *   portal  a DRAFT only, for a draft keeper (`may.addToDraft`: portal.orderDrafts.edit, never in a preview — S2's add=1 door's rule).
 *           KEPT without a "+": a SENT row — the customer changes a sent order by "Take it back" first (plan.md § 4 G1; the server takes
 *           a customer's line only on a draft)
 * Facts the page already has, never a new read. The page it opens decides once more (S2's add=1 doors: else the page only, no window).
 */
export function mayAddPiece(order: Pick<PriceOrder, 'kind' | 'life'>, door: PricesDoor, may: Pick<ActMay, 'confirm' | 'addToDraft'>): boolean {
  if (door === 'portal') return order.kind === 'DRAFT' && order.life === 'DRAFT' && may.addToDraft === true
  if (!may.confirm) return false
  if (order.kind === 'ORDER') return order.life === ADD_PIECE_STATUS
  return (order.kind === 'DRAFT' && order.life === 'DRAFT') || (order.kind === 'SENT' && order.life === 'SENT')
}

/** S2's door on the order page (owr-s2-27, `areas/sales/orders/record/lines-add-door.ts`): its Lines tab, and "Add a line" once. */
export const ADD_PIECE_TERMS = 'tab=lines&add=1'

/**
 * owr-s4-35: S2's door on a request's own page (owr-s2-fl1 `lib/order-draft/add-door.ts` ADD_TERM): `?draft=<id>&add=1` — the office's
 * "Add a line" once (a DRAFT or SENT request), the portal's product picker once (a DRAFT).
 */
export const ADD_DRAFT_TERMS = `${ADD_TERM}=1`

/** A term after an address (`?` or `&`). */
export const withTerms = (href: string, terms: string): string => `${href}${href.includes('?') ? '&' : '?'}${terms}`

/** Where the "+" of an ORDER row goes: the order's own page with S2's door terms — `/w/<company>/sales/orders/<id>?tab=lines&add=1`. */
export const addPieceHrefOf = (orderHref: string): string => withTerms(orderHref, ADD_PIECE_TERMS)

/** The acts an address is asked for: the act column's, and the "+" (`add`, each door's own page: hrefOf). */
/** owr-s4-f2 (PRODUCTS row 15; P sheet.js:105): `where` — a piece's "Where it is": the office's Production tab, the portal's order page. */
export type HrefAct = RowAct | 'add' | 'where'

// ---- owr-s4-23 (look S4 round 5 part 2, "K17's draft bin"): the draft row's bin --------------------------------------------------

/**
 * The design's bin on a DRAFT row (prototype js/sheet.js:127 `o.life === 'draft' && (door === 'portal' || maySell()) ? ibtn('modal',
 * 'bindraft|' + id, 'trash', 'Delete this draft (it was never sent)', 'ghost')`): after the "+" place, on a draft only, for a person who
 * may delete it at that door (`ActMay.deleteDraft`). It asks first (DeleteDraftWindow, the design's `bindraft` window) and then deletes
 * through the door's EXISTING delete — the portal's `DELETE /portal/order-requests/:id` (S2's drafts bar, neworder `discardDraft`), the
 * office's `DELETE /sales/order-requests/:id` (S2's office sheet, office-sheet `discardDraft` = officeDiscard). No new command, no new
 * right. The office: only a draft never sent (its number empty — S2's office sheet `deleteDraft` asks `number === null`; a draft taken
 * back keeps its number and is withdrawn, never deleted: the server's G1) AND only where the read says this person may delete it
 * (`mayDiscard`, owr-s4-23 with S2's yes 2026-12-01: S2's office discard rule — orders.manage on the customer AND an office person
 * started it; Owner yes 1a). A draft the customer started, or a read that does not say: NO office bin — never a bin that fails, never a
 * held one on a draft the office could delete (lead af: honest UI). The portal reads no number on a draft (the RQ- wall): every DRAFT
 * row, as S2's drafts bar (its own drafts; the server still names who may, `draftRefusalOf`). The phone cards none (oplus.js:59).
 */
export function mayDeleteDraft(order: Pick<PriceOrder, 'kind' | 'number' | 'mayDiscard'>, door: PricesDoor, may: Pick<ActMay, 'deleteDraft'>): boolean {
  if (order.kind !== 'DRAFT' || may.deleteDraft !== true) return false
  return door === 'portal' || (order.number.trim() === '' && order.mayDiscard === true)
}

/**
 * A refused delete in words (prototype app.js:217 `binDraft`: a toast either way). A held one (403) says WHY in the existing words of
 * that door's delete — the office: the domain's `OFFICE_DRAFT_WORDS.DISCARD_HELD` ("Only a draft started in the office is discarded here;
 * the customer discards its own."); the portal: the draft page's `draftPage.discardHeld` (portal-ordering) — never the price page's
 * "Prices are not part of your access." A 400 / 422 is no typed price here: "It did not work." The rest as every act of the sheet.
 */
export function draftRefusalOf(why: RefusalWhy, door: PricesDoor): Toast {
  if (why === 'forbidden') return { key: `refused.draftHeld.${door}`, tone: 'danger' }
  if (why === 'price' || why === 'negative' || why === 'big') return { key: 'refused.failed', tone: 'danger' }
  return refusalToastOf(why, door)
}

// ---- Export (the shown rows as a spreadsheet file) ------------------------------------------------------------------------------

const csvCell = (value: string | number | null | undefined): string => {
  const text = value === null || value === undefined ? '' : String(value)
  return /[",\n;]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text
}

/**
 * The shown (or selected) orders as CSV: one line per order line; money as the server's decimal strings (never rounded here).
 * owr-f1-b (owr-s4-16): the order cell names the order as the screen does (`orderNameOf`: a SENT row on the portal "Your order 7",
 * a draft "Draft"), in the reader's language — never the bare `number` (empty on a portal request).
 */
export function csvOf(orders: readonly PriceOrder[], door: PricesDoor, head: Readonly<Record<string, string>>, t: (key: string) => string, locale: Locale): string {
  const columns = ['order', ...(door === 'office' ? ['customer'] : []), 'subject', 'product', 'material', 'pieces', 'own', 'ownTotal', 'equal', 'factory', 'factoryTotal']
  const lines = [columns.map((column) => csvCell(head[column] ?? column)).join(',')]
  for (const order of orders) {
    for (const line of order.lines) {
      const cells: Array<string | number | null> = [orderNameOf(order, door, t, locale), ...(door === 'office' ? [order.customer?.name ?? ''] : []), order.subject, `${line.product} ${pieceNoOf(order, line)}`, line.material, line.pieces, line.own.price, line.own.total, line.equal, line.factory.price, line.factory.total]
      lines.push(cells.map(csvCell).join(','))
    }
  }
  return `${lines.join('\n')}\n`
}
