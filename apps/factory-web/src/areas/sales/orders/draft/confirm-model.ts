import { formatMoney } from '../../../../lib/i18n/format'
import type { Locale } from '../../../../lib/i18n/locales'
import { shipToWordsOf } from '../../../../lib/lines-grid/draft/model'
import { productRowsOf, rowLabelOf, stillOpenEntries, type ProductRow, type StillOpenEntry } from '../../../../lib/order-draft/model'
import { textCardOf, type WrittenRequest } from '../../../../lib/order-draft/written'
import type { DraftRecord, StillOpen } from '../../../../lib/order-draft/schema'
import type { Translate } from '../../../../lib/i18n/messages'
import { needsOf, newProductsOf, priceOf, sizesTypedOf, targetOf, type LineAsk, type LineFacts, type LineNeed, type LinesEntry } from '../confirm-row/model'
import type { ConfirmLineView } from '../confirm-row/view/ConfirmLines'
import { typedShown } from '../../../../lib/i18n/typed-decimal'
import { plainNumber } from '../../../../lib/lines-grid/numbers'
import type { SentLines } from '../confirm-row/why'
import type { ConfirmAnswer, ConfirmBody, OtherRows } from './api'

/**
 * The Confirm window of a draft or sent order (THE SIMPLE ORDER START, od-w2.2; R1; 10-design-r1 § 4), pure: its rows as the lines a
 * Confirm asks (confirm-row/model: the product, the colour, the sizes), the body they make, and the window's own parts — the promised day,
 * the open details, the order's text. A row with its style, its colour and its own size run is a line as it is (no map); any other row is
 * mapped into ONE line. A made-to-measure row confirms as an order; a quote is the button beside it (today's GATE-MTM rule). "Missing" lives only here.
 */

/** What a row is: one that is a line as it is, or one the window maps. */
const readyRow = (row: ProductRow): boolean => row.style !== null && row.colourwayId !== null && row.pieces.mode === 'SIZES' && row.pieces.sizes.length > 0

/** The rows as the window asks them; `others`: what the server says of the rows without a product (null: not read). */
export function linesAskedOf(rows: readonly ProductRow[], others: OtherRows | null): LineAsk[] {
  return rows.map((row): LineAsk => {
    const other = others?.rows.find((entry) => entry.lineId === row.id)
    const sizes = row.pieces.mode === 'SIZES' ? row.pieces.sizes : []
    const one = sizes.length === 1 ? sizes[0]! : null
    return {
      id: row.id,
      seq: row.seq,
      words: other?.words ?? row.words,
      kind: other?.kind ?? null,
      style: row.style,
      colourwayId: row.colourwayId,
      colourText: row.colourwayId ? null : row.colour,
      close: other?.close ?? [],
      madeToMeasure: row.sizing === 'MADE_TO_MEASURE',
      size: one?.size ?? null,
      pieces: one?.quantity ?? (row.pieces.mode === 'TOTAL' && row.pieces.total > 0 ? row.pieces.total : null),
      run: sizes.length > 1 ? sizes : [],
      people: row.pieces.mode === 'PEOPLE' ? row.pieces.people : null,
      sizesMayFollow: true,
      ready: readyRow(row),
      mayChange: !(row.catalogue && readyRow(row)), // a whole line of the list is changed in the grid (the server maps none)
    }
  })
}

/** Each row that still needs something before the Confirm, by its place: the window lists them. */
export const confirmNeedsOf = (asks: readonly LineAsk[], entries: LinesEntry, facts: LineFacts): readonly { readonly seq: number; readonly needs: readonly LineNeed[] }[] => asks.map((ask) => ({ seq: ask.seq ?? 0, needs: needsOf(ask, entries, facts) })).filter((row) => row.needs.length > 0)

/** The window's final button waits while a row still needs something: its words name the first such row, and how many there are. */
export function confirmHeldOf(asks: readonly LineAsk[], entries: LinesEntry, facts: LineFacts): { readonly seq: number; readonly needs: readonly LineNeed[]; readonly count: number } | null {
  if (asks.length === 0) return { seq: 0, needs: [], count: 0 }
  const waiting = confirmNeedsOf(asks, entries, facts)
  return waiting.length > 0 ? { ...waiting[0]!, count: waiting.length } : null
}

/** A row made to measure: the Confirm makes an order of it, and the window offers a quote beside it. */
export const hasMadeToMeasure = (asks: readonly Pick<LineAsk, 'madeToMeasure'>[]): boolean => asks.some((ask) => ask.madeToMeasure)

/** What the office reads beside what was made: the server's own words ("54 long" is made as 54), and what a quote left out; each once. */
export const madeNotesOf = (made: Pick<ConfirmAnswer['made'], 'warnings' | 'dropped'>, locale: Locale, f: Translate): string[] => [
  ...new Set([...made.warnings.map((words) => words[locale]), ...made.dropped.map((left) => (left.size === null ? f('cf.leftOut', { seq: left.seq }) : f('cf.leftOutSize', { seq: left.seq, size: left.size })))]),
]

/** The accept body: the rows mapped (their product and colour, what the office types over their sizes), the prices typed (the price right
 * only), as an order; and which row stands at each place of it (confirm-row/why). */
export function confirmBodyOf(asks: readonly LineAsk[], entries: LinesEntry, facts: LineFacts, seesPrices: boolean): { readonly body: Omit<ConfirmBody, 'version'>; readonly sent: SentLines } {
  const map: NonNullable<ConfirmBody['map']> = []
  const lines: NonNullable<ConfirmBody['lines']> = []
  const products = newProductsOf(asks.filter((ask) => entries.lines[ask.id]?.open), entries, facts)
  for (const ask of asks) {
    const entry = entries.lines[ask.id]
    if (!entry) continue
    const unitPrice = seesPrices ? priceOf(entry.unitPrice) : null
    if (entry.open) {
      const sizes = sizesTypedOf(ask, entries, facts)
      map.push({ lineId: ask.id, into: [{ ...targetOf(ask, entry, products, facts), ...(sizes && sizes.length > 0 ? { sizes } : {}), ...(unitPrice ? { unitPrice } : {}) }] })
    } else if (unitPrice) lines.push({ lineId: ask.id, unitPrice })
  }
  return {
    body: { as: 'ORDER', ...(map.length > 0 ? { map } : {}), ...(products.length > 0 ? { newProducts: products.map((product) => product.body) } : {}), ...(lines.length > 0 ? { lines } : {}) },
    sent: { lines: map.map((entry) => entry.lineId), prices: lines.map((entry) => entry.lineId), newProducts: products.map((product) => product.lineIds[0]!) },
  }
}

/** What the window says of each line beside its fields: its files, its own address and note, what was picked for it, its price now. */
export function confirmLinesSaidOf(record: DraftRecord, asks: readonly LineAsk[], quote: boolean, t: Translate, locale: Locale): ConfirmLineView[] {
  const { request } = record
  const rows = productRowsOf(request, locale)
  const lines = new Map([...request.lines, ...(request.customLines ?? [])].map((line) => [line.id, line]))
  return asks.flatMap((ask) => {
    const row = rows.find((entry) => entry.id === ask.id)
    const line = lines.get(ask.id)
    if (!row || !line) return []
    const choices = row.choices.map((choice) => `${choice.topic}: ${choice.picked ?? t('state.OPEN')}`).join(' · ')
    const price = record.seesPrices ? (line.priceNow ?? null) : null
    return [
      {
        ask,
        title: rowLabelOf(row, t),
        name: t('row.label', { seq: row.seq }),
        asked: null,
        files: row.files.map((file) => file.originalName),
        goesTo: shipToWordsOf(line.shipTo), // N22: a hidden address says none (who confirms sees addresses)
        note: line.note,
        choices: choices ? t(quote ? 'cf.travelQuote' : 'cf.travel', { words: choices }) : null,
        priceNow: price === null ? null : formatMoney(Number(price), request.currency, locale),
        priceNet: price,
        priceTyped: price === null ? null : typedShown(plainNumber(price, 2), locale),
      },
    ]
  })
}

// ---- owb-of5 step 4 (design plan § 5g, § 5zl A "Confirm the order"; L1 pick A: the stops of today stay) --------------------------------

/** The Promised field as the window opens: the day the customer wants, when it is not past; else empty (the person types it). */
export const promiseStartOf = (requested: string | null | undefined, today: string): string => (requested && requested.slice(0, 10) >= today ? requested.slice(0, 10) : '')

/** What the Promised field holds, in words: the factory's usual day (from how many orders), the day the customer asked for, nothing yet (pick one); a day the person typed says itself. */
export const promiseHintOf = (promise: string, requested: string | null | undefined, usual: { readonly day: string } | null = null): 'cf.usual' | 'cf.promiseAsked' | 'cf.promisePick' | null =>
  promise.trim() === '' ? 'cf.promisePick' : promise.trim() === usual?.day ? 'cf.usual' : promise.trim() === requested?.slice(0, 10) ? 'cf.promiseAsked' : null

/**
 * Why the promised day cannot be sent (a key of the flow's words): empty, or a day in the past; null: it can. owr-s2-ov2a (BLOCKS
 * A14): "No date yet" (`noDate`) sends none — the server takes an order without one; the day is promised later on the order.
 */
export function promiseProblemOf(value: string, today: string, noDate = false): 'cf.promiseEmpty' | 'cf.promisePast' | null {
  if (noDate) return null
  const day = value.trim()
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return 'cf.promiseEmpty'
  return day < today ? 'cf.promisePast' : null
}

/**
 * PR-3 (B8): the promised day's problem as the Confirm window SAYS it — at its field (red, `aria-invalid`) and on the act — only once the
 * person touched it: typed a day or pressed the act (`touched`, the hook's). The window opened with the field red; until touched the act
 * may be pressed, and its press says it (the hook sends nothing while `promiseProblemOf` stands).
 */
export const promiseSaidOf = (state: { readonly promise: string; readonly noDate: boolean; readonly touched?: boolean | undefined }, today: string): ReturnType<typeof promiseProblemOf> =>
  state.touched ? promiseProblemOf(state.promise, today, state.noDate) : null

/**
 * The open details the window shows as yellow lines: what the draft left open that is NOT a stop today (the still-open items the
 * order does not need to confirm — sizing, an option, the delivery date …). The stops (a product, a colour, pieces, an address) are
 * the window's own fields and its held button, never a yellow line.
 */
export function openDetailsOf(stillOpen: StillOpen | undefined, rows: readonly ProductRow[], t: Translate): StillOpenEntry[] {
  if (!stillOpen) return []
  // A row that names its sizes ("L", "made to measure") says how it is sized: nothing is open there.
  const sized = new Set(rows.flatMap((row) => (row.pieces.mode === 'SIZES' && row.pieces.sizes.length > 0 ? [row.id] : [])))
  return stillOpenEntries({ ...stillOpen, items: stillOpen.items.filter((item) => !item.confirmNeeds && !(item.kind === 'SIZING' && item.lineId !== null && sized.has(item.lineId))) }, rows, t)
}

/**
 * owr-s1-f4c (F4 row 37): an order that came as TEXT (the customer's words: textCardOf) with a line still without a product — the ONE rule of
 * the Draft / Sent page's notice and of the Confirm window, which shows the customer's text (null: none written) beside the product it asks
 * (session 2 PR 4, D3: the product is picked or made in the window; the sheet is no detour any more). Null: every line names its product.
 */
export function textOrderOf(request: Parameters<typeof productRowsOf>[0] & WrittenRequest): { readonly text: string | null } | null {
  const card = textCardOf(request)
  return card && productRowsOf(request).some((row) => row.style === null) ? { text: card.text } : null
}
