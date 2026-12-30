import type { ModelStyle } from '../../../../../lib/order-lines/model'
import type { OwnColumn, OwnValue } from '../../../../../lib/order-lines/schema'
import type { LineShipTo } from '../../../../../lib/order-draft/schema'
import { plainWords } from '../../../../../lib/lines-grid/choices'
import { inputOfWrite, AS_ORDER, MTM_VALUE, TYPED_ADDRESS, type RowInputContext } from '../../../../../lib/lines-grid/draft/model'
import type { CellInput, RowCells } from '../../../../../lib/lines-grid/model'
import type { AskRefusal } from '../../../../../lib/lines-grid/order/asks'
import { ownWordsOf, type OrderCell } from '../../../../../lib/lines-grid/order/cells'
import { isOrderLine, sizeKey, type OrderGridLine, type OrderLineIn } from '../../../../../lib/lines-grid/order/model'
import type { OrderGridPrices } from '../../../../../lib/lines-grid/order/OrderLinesGrid'
import { noteStandsInDescription, productTypeOf, typedDescriptionOf, type KnownProduct } from '../../../../../lib/lines-grid/order/schema'
import { isNewKey, isTypedOut, saysTheSame, typedCellsOf, type SameOfHost, type Typed, type TypedCells, type TypedLine } from '../../../../../lib/lines-grid/order/typed'
import { lineTotalOf, priceCheckOf, type PriceCheck } from '../../../../../lib/lines-grid/prices'
import { typedPrices, type TypedPrices } from '@nexus/factory-domain/sales/order-price/typed'
import { gridRowWords } from '@nexus/factory-domain/sales/portal-ordering/grid'
import { askRowWords } from '@nexus/factory-domain/sales/line-asks/rules'
import { piecesKept } from '@nexus/factory-domain/sales/orders/orders' // next round B11
import type { StyleDetail } from '../../../inquiries/api'
import type { AmendLineInput, LineDetailsInput, Order, OrderLine } from '../../api'
import { amendHeld, closableLines, closeLinesHeld, type CellFloors } from '../../daily-model'
import type { Freeze } from '../../depth/api'
import type { OrderAbilities, Phrase } from '../../model'
import type { BrandPriceRow } from '../../price-check/api'
import { baseSizesOf, goodsLines } from '../lines-draft'
import { cellLockOf, priceLockOf, type CellLock } from '../lines-table'

/**
 * Session 2 PR 4 (O1, O2, D5, D6; design 4) — the office's side of a confirmed order's Lines grid, pure: the order's lines as the grid's
 * rows, what each cell takes, the prices beside the customer's own (a price holder only), and what "Review and save" sends: ONE body of the
 * amendment (or of the priced change), made of everything typed. A row not touched goes as `{ id }`, so another person's change is never
 * put back; a line whose sizes are all typed to 0 is left out (the server takes it out; it stays to be seen under "Taken out").
 */

/** "Anna, Bo +2"; null: nobody can say, or this reader may not know. */
export const namesText = (madeFor: OrderLine['madeFor']): string | null => (madeFor ? `${madeFor.names.join(', ')}${madeFor.count > madeFor.names.length ? ` +${madeFor.count - madeFor.names.length}` : ''}` : null)

/** The order's goods lines as the grid's rows read them. `note`: the customer's words; the floor's own note is never one (`floorNoteOf`). */
export function officeLinesIn(order: Pick<Order, 'lines'>, known: (styleId: string) => KnownProduct | null): OrderLineIn[] {
  return goodsLines(order).map((line) => {
    const product = known(line.styleId)
    return {
      id: line.id,
      seq: line.seq,
      product: { id: line.styleId, name: line.style?.name.trim() || line.style?.code || line.description?.trim() || '', code: line.style?.code ?? '', own: product?.ownLabel ?? null },
      words: null,
      kind: productTypeOf(product?.productType ?? line.style?.productType),
      kindName: product?.kindName ?? null,
      picture: line.picture?.small?.url ?? product?.picture ?? null,
      colour: line.colourway ? { id: line.colourwayId, name: line.colourway.name || line.colourway.code } : null,
      colourText: null,
      material: line.materialText ?? line.material?.name ?? null,
      madeToMeasure: line.kind === 'MADE_TO_MEASURE',
      person: line.rider?.name ?? namesText(line.madeFor),
      note: line.customerNote ?? typedDescriptionOf(line),
      shipTo: line.shipTo,
      shipToAddressId: line.shipToAddressId ?? null,
      filesCount: line.filesCount ?? line.artworkCount ?? 0,
      sizes: line.sizes.map((size) => ({ size: size.size, pieces: size.quantity })),
      pieces: line.quantity,
      sizeText: line.sizeText ?? null,
      status: line.status,
      takenOut: line.takenOut === true,
    }
  })
}

export const lineOf = (order: Pick<Order, 'lines'>, row: Pick<OrderGridLine, 'lineId'> | null): OrderLine | null => (row?.lineId ? (order.lines.find((line) => line.id === row.lineId) ?? null) : null)

/** The order's pieces as they will be made: what was closed of a line is not among them. */
export const piecesToMake = (order: Pick<Order, 'lines'>): number => goodsLines(order).reduce((sum, line) => sum + (line.takenOut ? 0 : piecesKept(line.quantity, line.closedShort?.quantity)), 0) // next round B11: the ONE rule

/** The pieces a row of a line closed with fewer pieces will still be made in (those sent are among them); null: it is not closed, or its size is not told apart. */
export function toMakeOf(order: Pick<Order, 'lines'>, row: OrderGridLine): number | null {
  const line = lineOf(order, row)
  if (!line?.closedShort) return null
  const size = row.size === null ? undefined : line.sizes.find((entry) => entry.size === row.size)
  if (size) return size.quantity - size.progress.closedShort
  return row.rowsOfLine === 1 ? line.quantity - line.closedShort.quantity : null
}

/** Whether a line typed out altogether closes with fewer pieces instead of going: work orders make pieces of it. */
export const closesShort = (order: Pick<Order, 'lines'>, rows: readonly TypedLine[], row: TypedLine): boolean =>
  row.lineId !== null && rows.every((other) => other.lineId !== row.lineId || isTypedOut(other)) && (lineOf(order, row)?.progress.inWorkOrders ?? 0) > 0

/** The two texts of a line that have no column: on the order, and for the floor (typed in the ⋯, saved with the rest). */
export const LINE_TEXTS = ['text:order', 'text:floor'] as const
export type LineText = (typeof LINE_TEXTS)[number]
export const isLineText = (cell: string): cell is LineText => (LINE_TEXTS as readonly string[]).includes(cell)
export const lineTextOf = (line: Pick<OrderLine, 'description' | 'note'> | null, cell: LineText): string => (cell === 'text:order' ? line?.description : line?.note)?.trim() ?? ''

const wordsIn = (input: CellInput | undefined): string | null => (input?.kind === 'pick' ? input.label.trim() || null : input?.kind === 'words' ? input.text.trim() || null : null)
/** A size cell as the server takes it: "to measure" goes by its own word, never by the words of the list. */
const sizeIn = (input: CellInput | undefined): string | null => (input?.kind === 'pick' && input.value === MTM_VALUE ? MTM_VALUE : wordsIn(input))
const numberIn = (input: CellInput | undefined): number | null => (input?.kind === 'number' && input.value !== null && Number.isFinite(input.value) ? input.value : null)
const samePrice = (one: number | null, two: string | null | undefined): boolean => (two === null || two === undefined ? one === null : one !== null && one === Number(two))

/** The prices of this order as they are read and typed here: without VAT, also where a private customer's order holds them with theirs. */
export const typedOn = (order: { readonly lines: readonly Pick<OrderLine, 'vatRatePct'>[]; readonly priceBasis?: Order['priceBasis'] }): TypedPrices =>
  typedPrices({ withVat: order.priceBasis === 'GROSS', rate: order.lines.find((line) => line.vatRatePct != null)?.vatRatePct ?? null })
/** A line's price as the page says it; none: undefined or null, as it came. */
const shownOf = (order: PricedLines, price: string | null | undefined): string | null | undefined => (price == null ? price : typedOn(order).shown(price))
type PricedLines = Pick<Order, 'lines'> & { readonly priceBasis?: Order['priceBasis'] }

/** "Typed back to what it says", of the office: the line's own value (never what the customer asks), its price and its texts. */
export const officeSameOf =
  (order: PricedLines): SameOfHost =>
  (row, cell, input) => {
    if (cell === 'price:factory') return input.kind === 'number' && input.keep === true ? false : samePrice(numberIn(input), shownOf(order, lineOf(order, row)?.unitPrice))
    if (isLineText(cell)) return (wordsIn(input) ?? '') === lineTextOf(lineOf(order, row), cell)
    return saysTheSame({ ...row, asked: {} }, cell, input)
  }

// ---- what a cell takes --------------------------------------------------------------------------------------------------------------------------
export interface OfficeHeld {
  /** Why nothing of the lines changes now (the order's state, no right), in words; null: it may. */
  readonly change: string | null
  /** Why the customer's own columns are only read; null: their values may be typed. */
  readonly own: string | null
  readonly t: (key: string, params?: Record<string, string | number>) => string
}

/** Why this cell takes nothing now, in words with the way on; null: it does. A company rule is no hold: Review and save asks for the reason. */
export function heldOfOffice(row: OrderGridLine, cell: string, order: Pick<Order, 'lines'>, held: OfficeHeld): string | null {
  const { t } = held
  if (!isOrderLine(row) && !isNewKey(row.id)) return row.state === 'REFUSED' ? t('order.refusedStays') : t('order.askStays')
  if (cell.startsWith('own:')) return held.own
  if (held.change) return held.change
  if (isNewKey(row.id)) return null
  // Made for one person: its size, its pieces and its colour stay. Its price changes like any other line's.
  const measured = cell === 'size' || cell === 'pieces' || cell === 'colour'
  if (row.madeToMeasure && measured) return t('order.mtmStays')
  if (lineOf(order, row)?.closedShort) return t('order.closedStays')
  return null
}

/** What a new row still needs before it can be saved, by column ("Colour, Pieces"). A product of one colour, or of one size, needs no pick. */
export function missingOfNew(cells: RowCells, style: StyleDetail | null | undefined): OrderCell[] {
  const out: OrderCell[] = []
  if (cells.product?.kind !== 'pick') out.push('product')
  else {
    if (colourOfNew(cells, style) === null) out.push('colour')
    if (sizeOfNew(cells, style) === null) out.push('size')
  }
  if (!((numberIn(cells.pieces) ?? 0) > 0)) out.push('pieces')
  return out
}
/** The colours a product may be taken in now, as the Colour list says them. */
export const coloursOf = (style: StyleDetail): { readonly id: string; readonly name: string }[] => activeColours(style).map((colour) => ({ id: colour.id, name: colour.name || colour.code }))

/**
 * FR-7 (fix round 2026-12-21, R2 #21): the page's product list for the grid, each product with its colours once the container has read it
 * (`tab.styles`), as the draft page writes a read colour into its list (OfficeDraftPage). The grid's Colour list of a row whose product
 * waits in its cells looks in this list only (row-product.ts), so a picked product now offers its colours, and the list follows the read.
 * A product not read yet, or whose read failed, keeps no colours (the grid may still read it; a colour may be typed in words); nothing
 * read: the same list.
 */
export function stylesWithColours(products: readonly ModelStyle[], read: Readonly<Record<string, StyleDetail | null | undefined>>): readonly ModelStyle[] {
  if (!products.some((style) => !style.colours && read[style.id])) return products
  return products.map((style) => {
    const detail = style.colours ? null : read[style.id]
    return detail ? { ...style, colours: coloursOf(detail) } : style
  })
}
/** A leather a product is offered in: the one picked decides the agreed price of a new line. */
export interface ProductLeather {
  /** The option value the server knows it by. */
  readonly id: string
  readonly name: string
  readonly code: string
}
/**
 * The leather of its product a new row says: the one picked, else the one its words name (typed, pasted, copied from a line); a product of
 * one leather needs no pick. null: none, or words of the person's own.
 */
export function leatherOfNew(cells: RowCells, leathers: readonly ProductLeather[]): ProductLeather | null {
  const word = wordsIn(cells.material)
  if (word === null) return leathers.length === 1 ? leathers[0]! : null
  const picked = cells.material?.kind === 'pick' ? cells.material.value : null
  const named = leathers.filter((leather) => plainWords(leather.name) === plainWords(word))
  return leathers.find((leather) => leather.id === picked) ?? (named.length === 1 ? named[0]! : null)
}
const activeColours = (style: StyleDetail | null | undefined) => (style?.colourways ?? []).filter((colour) => colour.status === 'ACTIVE')
const colourOfNew = (cells: RowCells, style: StyleDetail | null | undefined): string | null => {
  if (cells.colour) return cells.colour.kind === 'pick' ? cells.colour.value : null
  const colours = activeColours(style)
  return colours.length === 1 ? colours[0]!.id : null
}
/** The sizes a product is made in (a colour may have fewer). */
export function sizesOfStyle(style: StyleDetail | null | undefined, colourwayId?: string | null): readonly string[] {
  const offered = style?.colourways.find((colour) => colour.id === colourwayId)?.offeredSizes ?? []
  return offered.length > 0 ? offered : (style?.sizes ?? [])
}
const sizeOfNew = (cells: RowCells, style: StyleDetail | null | undefined): string | null => {
  if (cells.size) return sizeIn(cells.size)
  const sizes = sizesOfStyle(style, colourOfNew(cells, style))
  return sizes.length === 1 ? sizes[0]! : null
}

export interface OfficeRules {
  readonly order: Pick<Order, 'lines'>
  readonly rows: readonly OrderGridLine[]
  /** A product as read for this customer; undefined: not read yet. */
  readonly styleOf: (styleId: string) => StyleDetail | null | undefined
  readonly floors: CellFloors
  readonly context: RowInputContext
}

/** What the server would refuse for the WHOLE save, said in its cell at once with the way on; null: it can go. `cells`: everything typed in the row. */
export function officeRefusalOf(cells: RowCells, row: OrderGridLine | null, rules: OfficeRules): AskRefusal | null {
  // Pieces that are no number, words too long: the draft grid's own words. 0 on an order's row is no fault: the size, or the line, goes out.
  const { ['price:factory']: price, pieces: count, ...rest } = cells
  const goesOut = !!row && isOrderLine(row) && count?.kind === 'number' && count.value === 0
  const made = inputOfWrite({ key: row?.id ?? 'r-new', cells: { ...rest, ...(count && !goesOut ? { pieces: count } : {}) } }, null, rules.context)
  if ('refusal' in made) return made.refusal
  if (price && (price.kind !== 'number' || (price.value !== null && !(price.value >= 0)))) return { cell: 'price:factory', key: 'draft.price' }
  const size = sizeIn(cells.size)
  if (!row || !isOrderLine(row)) {
    const product = cells.product
    if (product && product.kind !== 'pick' && product.kind !== 'clear') return { cell: 'product', key: 'order.newFromList' }
    const style = product?.kind === 'pick' ? rules.styleOf(product.value) : null
    if (!style) return null
    if (size === MTM_VALUE && !style.mtmAllowed) return { cell: 'size', key: 'order.newNotMtm' }
    if (cells.colour && cells.colour.kind !== 'clear' && !activeColours(style).some((colour) => cells.colour?.kind === 'pick' && colour.id === cells.colour.value)) return { cell: 'colour', key: 'order.colourFromList' }
    const sizes = sizesOfStyle(style, colourOfNew(cells, style))
    return size !== null && size !== MTM_VALUE && sizes.length > 0 && !sizes.includes(size) ? { cell: 'size', key: 'order.sizeNotMade', params: { size } } : null
  }
  if (price && price.kind === 'number' && price.value === null) return { cell: 'price:factory', key: 'order.priceStays' }
  if (cells.product) return { cell: 'product', words: gridRowWords('KIND_CHANGE') }
  const line = lineOf(rules.order, row)
  const style = line ? rules.styleOf(line.styleId) : null
  const colour = cells.colour
  if (colour && (colour.kind !== 'pick' || (style && colour.value !== line?.colourwayId && !activeColours(style).some((entry) => entry.id === colour.value)))) return { cell: 'colour', key: 'order.colourFromList' }
  if (cells.size) {
    if (size === MTM_VALUE && !style?.mtmAllowed) return { cell: 'size', key: 'order.newNotMtm' }
    if (size === null) return { cell: 'size', key: 'order.sizeStays' }
    if (rules.rows.some((other) => other.id !== row.id && other.lineId === row.lineId && other.size === size)) return { cell: 'size', words: gridRowWords('SIZE_TWICE', size) }
    const sizes = sizesOfStyle(style, colour?.kind === 'pick' ? colour.value : line?.colourwayId)
    if (size !== row.size && size !== MTM_VALUE && sizes.length > 0 && !sizes.includes(size)) return { cell: 'size', key: 'order.sizeNotMade', params: { size } }
  }
  const pieces = cells.pieces ? numberIn(cells.pieces) : row.pieces
  if (cells.pieces && pieces === null) return { cell: 'pieces', key: 'order.piecesStay' }
  // One garment to measure is one person's; a new row may say several, they become a row each.
  if ((cells.pieces || cells.size) && (size ?? row.size) === MTM_VALUE && (pieces ?? 0) > Math.max(1, row.size === MTM_VALUE ? (row.pieces ?? 0) : 0)) return { cell: 'pieces', words: askRowWords('MTM_ONE_PERSON') }
  // Pieces of a line whose sizes follow go with a size; 0 takes the line out whatever its sizes.
  if (cells.pieces && row.size === null && !cells.size && pieces !== 0) return { cell: 'size', words: gridRowWords('PIECES_NEED_SIZE'), waits: true }
  // What was sent stays on the order, in the size it was sent in.
  const shipped = row.size ? (rules.floors[row.lineId!]?.[row.size]?.shipped ?? 0) : 0
  if (shipped > 0 && ((pieces ?? 0) < shipped || (size !== null && size !== row.size))) return { cell: cells.pieces ? 'pieces' : 'size', key: 'order.shipped', params: { count: shipped } }
  return null
}

/** What there is to know of a cell before it is typed: what is cut or sent of the size, and a company rule that asks for a reason. */
export function cellFactsOf(row: OrderGridLine, cell: string, input: { readonly floors: CellFloors; readonly freeze: Freeze | null }): { readonly cut: number; readonly shipped: number; readonly lock: CellLock | null } | null {
  if (!row.lineId) return null
  if (cell === 'price:factory') {
    const lock = priceLockOf(input.freeze, row.lineId)
    return lock ? { cut: 0, shipped: 0, lock } : null
  }
  if ((cell !== 'size' && cell !== 'pieces') || row.size === null) return null
  const floor = input.floors[row.lineId]?.[row.size]
  const lock = cellLockOf(input.freeze, row.lineId, row.size)
  return floor || lock ? { cut: floor?.cut ?? 0, shipped: floor?.shipped ?? 0, lock } : null
}

// ---- money: a person with the price right only --------------------------------------------------------------------------------------------------
/**
 * The factory's price of each line and the customer's own. MONEY WALL: null without the price right — then the grid has no price column, and
 * nothing says that one is missing. `brand`: the customer's prices of the price check (null: not read yet, or not read at all).
 */
export function officePricesOf(order: PricedLines & Pick<Order, 'currency'>, brand: readonly { readonly lineId: string; readonly row: Pick<BrandPriceRow, 'unitPrice'> | null }[] | null, may: { readonly sees: boolean; readonly types: boolean }): OrderGridPrices | null {
  if (!may.sees) return null
  const own = new Map((brand ?? []).map((line) => [line.lineId, line.row?.unitPrice ?? null]))
  const typed = typedOn(order)
  return {
    currency: order.currency,
    typesBrand: false,
    typesFactory: may.types,
    byLine: Object.fromEntries(
      goodsLines(order).flatMap((line) => {
        const brand = own.get(line.id) ?? null
        const price = line.priceToFollow ? null : (line.unitPrice ?? null)
        // A size with a price of its own ("4XL: € 600.00"): its row says that one.
        const apart = line.priceToFollow ? [] : line.sizes.filter((size) => size.size !== null && size.unitPrice != null && Number(size.unitPrice) !== Number(price))
        return [[line.id, { brand, factory: price === null ? null : typed.shown(price) }], ...apart.map((size) => [sizeKey(line.id, size.size!), { brand, factory: typed.shown(size.unitPrice!) }])]
      }),
    ),
  }
}

/** What the bar sums: the Line total of every row as it stands there, with what is typed; null: no row has a price yet. */
export function moneyNowOf(rows: readonly TypedLine[], prices: OrderGridPrices | null): number | null {
  if (!prices) return null
  const totals = rows.flatMap((row) => {
    const typed = row.typed['price:factory']
    const read = row.lineId ? (prices.byLine[row.id] ?? prices.byLine[row.lineId])?.factory : null
    const total = lineTotalOf(typed === undefined ? read : typed.kind === 'number' && typed.value !== null ? String(typed.value) : null, row.typed.pieces?.kind === 'number' ? row.typed.pieces.value : row.pieces)
    return total === null ? [] : [total]
  })
  return totals.length > 0 ? totals.reduce((sum, total) => sum + total, 0) : null
}

/** The pieces of the order with what is typed; what the customer asks is not among them before its Confirm. */
export const piecesNowOf = (order: Pick<Order, 'lines'>, rows: readonly TypedLine[]): number =>
  rows.reduce((sum, row) => sum + (isNewKey(row.id) ? (row.pieces ?? 0) : isOrderLine(row) && row.typed.pieces?.kind === 'number' ? (row.typed.pieces.value ?? 0) - (row.pieces ?? 0) : 0), piecesToMake(order))

/** The price check of each line once, whatever sizes it has, with the price typed now. */
export function checksOf(rows: readonly TypedLine[], prices: OrderGridPrices | null): PriceCheck[] {
  const seen = new Set<string>()
  return rows.flatMap((row) => {
    const line = row.lineId ? prices?.byLine[row.lineId] : undefined
    if (!line || seen.has(row.lineId!)) return []
    seen.add(row.lineId!)
    const typed = row.typed['price:factory']
    return [priceCheckOf(line.brand, typed === undefined ? line.factory : typed.kind === 'number' && typed.value !== null ? String(typed.value) : null)]
  })
}

/** Where a line's factory price comes from, as the cell says it under the amount; null: nothing to say (the list's, or none). */
export const priceSourceOf = (line: OrderLine | null): 'agreed' | 'hand' | null => (line === null || line.priceToFollow || line.priceSource == null ? null : line.priceSource === 'AGREED' ? 'agreed' : 'hand')

/** The lines whose typed price is kept as the agreed one, with the price. */
export function keptPricesOf(rows: readonly OrderGridLine[], cells: TypedCells): { readonly lineId: string; readonly price: string }[] {
  const out = new Map<string, string>()
  for (const row of rows) {
    const input = cells.get(row.id)?.['price:factory']
    if (row.lineId && input?.kind === 'number' && input.keep && input.value !== null) out.set(row.lineId, String(input.value))
  }
  return [...out].map(([lineId, price]) => ({ lineId, price }))
}

// ---- take out -------------------------------------------------------------------------------------------------------------------------------------
/**
 * How a line leaves the order: typed as 0 pieces for "Review and save"; or, where pieces of it are gone already (or it is made for one
 * person), closed with the pieces it has; or why it stays, with the way on.
 */
export function takeOutWayOf(order: Order, lineId: string, floors: CellFloors, can: OrderAbilities): { readonly way: 'type' | 'close' } | { readonly way: 'held'; readonly why: Phrase } {
  const line = order.lines.find((entry) => entry.id === lineId)
  if (!line || line.closedShort) return { way: 'held', why: { key: 'lineMenu.held.removeClosed' } }
  const changeHeld = amendHeld(order, can)
  const sent = line.progress.shipped > 0 || Object.values(floors[lineId] ?? {}).some((size) => size.shipped > 0)
  if (changeHeld === null && line.kind === 'SIZE_GRID' && !sent) return { way: 'type' }
  const closeHeld = closeLinesHeld(order, can)
  if (closeHeld === null && closableLines(order).some((entry) => entry.line.id === lineId)) return { way: 'close' }
  return { way: 'held', why: changeHeld ?? closeHeld ?? { key: 'progress.held.nothingLeft' } }
}

// ---- what "Review and save" sends -----------------------------------------------------------------------------------------------------------------
export interface SaveBody {
  readonly lines: AmendLineInput[]
  readonly lineDetails: LineDetailsInput[]
  /** The row a problem of `lines/<index>` is about: an order line's id, or a new row's key. */
  readonly of: readonly string[]
  /** The keys of the new rows, in the order they are sent. */
  readonly added: readonly string[]
}

const deliverIn = (input: CellInput): { shipToAddressId?: string | null; shipTo?: LineShipTo | null } =>
  input.kind === 'pick' && input.value === TYPED_ADDRESS ? { shipTo: input.data as LineShipTo } : { shipToAddressId: input.kind === 'pick' && input.value !== AS_ORDER ? input.value : null }

/** The pieces of a line by size, with what is typed on its rows; null: no size and no piece of it is typed. */
function sizesTyped(line: OrderLine, rows: readonly OrderGridLine[], cells: TypedCells): Record<string, number> | null {
  const own = rows.filter((row) => row.lineId === line.id)
  if (!own.some((row) => cells.get(row.id)?.size || cells.get(row.id)?.pieces)) return null
  const out: Record<string, number> = { ...baseSizesOf(line) }
  const goals: [string, number][] = []
  for (const row of own) {
    const typed = cells.get(row.id)
    if (!typed?.size && !typed?.pieces) continue
    const goal = sizeIn(typed.size) ?? row.size
    const pieces = typed.pieces ? numberIn(typed.pieces) : row.pieces
    if (row.size !== null) delete out[row.size]
    if (goal !== null && pieces !== null) goals.push([goal, pieces])
  }
  for (const [size, pieces] of goals) out[size] = (out[size] ?? 0) + pieces
  return out
}
const sizeList = (sizes: Readonly<Record<string, number>>) => Object.entries(sizes).filter(([, quantity]) => quantity > 0).map(([size, quantity]) => ({ size, quantity }))

/**
 * Everything typed, as ONE body. A new row that still misses something is left out (`missingOfNew` holds the Review until it is complete).
 * Prices go only with the price right: without it nobody types one, and none is sent.
 */
export function saveBodyOf(order: PricedLines, rows: readonly OrderGridLine[], cells: TypedCells, styleOf: OfficeRules['styleOf'], seesPrices: boolean, leathersOf: (styleId: string) => readonly ProductLeather[]): SaveBody {
  const lines: AmendLineInput[] = []
  const lineDetails: LineDetailsInput[] = []
  const of: string[] = []
  const added: string[] = []
  const onOrder = typedOn(order)
  for (const line of goodsLines(order)) {
    // What is of the line stands typed on every row of it; its sizes and pieces are read row by row.
    const typed: RowCells = Object.assign({}, ...rows.filter((row) => row.lineId === line.id).map((row) => cells.get(row.id) ?? {}))
    const sizes = line.kind === 'SIZE_GRID' && !line.closedShort ? sizesTyped(line, rows, cells) : null
    if (sizes && sizeList(sizes).length === 0) continue // every size to 0: taken out
    const price = seesPrices ? numberIn(typed['price:factory']) : null
    // The customer's words stand where they are: an older line has them in its description.
    const inDescription = !!typed.note && line.customerNote == null && noteStandsInDescription(line)
    of.push(line.id)
    lines.push({
      id: line.id,
      ...(sizes ? { sizes: sizeList(sizes) } : {}),
      ...(price !== null && !samePrice(price, shownOf(order, line.unitPrice)) ? { unitPrice: onOrder.onOrder(String(price)) } : {}),
      ...(typed.colour?.kind === 'pick' ? { colourwayId: typed.colour.value } : {}),
      ...(typed['text:order'] ? { description: wordsIn(typed['text:order']) } : inDescription ? { description: wordsIn(typed.note) } : {}),
      ...(typed['text:floor'] ? { note: wordsIn(typed['text:floor']) } : {}),
    })
    const details = { ...(typed.note && !inDescription ? { customerNote: wordsIn(typed.note) } : {}), ...(typed.material ? { materialText: wordsIn(typed.material) } : {}), ...(typed.deliver ? deliverIn(typed.deliver) : {}) }
    if (Object.keys(details).length > 0) lineDetails.push({ lineId: line.id, ...details })
  }
  for (const [key, typed] of cells) {
    if (!isNewKey(key) || typed.product?.kind !== 'pick') continue
    const style = styleOf(typed.product.value)
    if (missingOfNew(typed, style).length > 0) continue
    const price = seesPrices ? numberIn(typed['price:factory']) : null
    const leather = leatherOfNew(typed, leathersOf(typed.product.value))
    const newLine = lines.length
    of.push(key)
    added.push(key)
    lines.push({
      styleId: typed.product.value,
      colourwayId: colourOfNew(typed, style)!,
      sizes: [{ size: sizeOfNew(typed, style)!, quantity: numberIn(typed.pieces)! }],
      ...(price !== null ? { unitPrice: onOrder.onOrder(String(price)) } : {}),
      ...(leather ? { options: [{ valueId: leather.id }] } : {}),
      ...(typed['text:order'] ? { description: wordsIn(typed['text:order']) } : {}),
      ...(typed['text:floor'] ? { note: wordsIn(typed['text:floor']) } : {}),
    })
    const details = { ...(wordsIn(typed.note) ? { customerNote: wordsIn(typed.note) } : {}), ...(!leather && wordsIn(typed.material) ? { materialText: wordsIn(typed.material) } : {}), ...(typed.deliver && typed.deliver.kind === 'pick' && typed.deliver.value !== AS_ORDER ? deliverIn(typed.deliver) : {}) }
    if (Object.keys(details).length > 0) lineDetails.push({ newLine, ...details })
  }
  return { lines, lineDetails, of, added }
}

/** The values of the customer's own columns typed in a row, as their route takes them. */
export function ownValuesTyped(cells: RowCells, own: readonly OwnColumn[]): { readonly columnId: string; readonly value: OwnValue['value'] }[] {
  const typed = Object.fromEntries(Object.entries(cells).filter(([cell]) => cell.startsWith('own:')))
  if (Object.keys(typed).length === 0) return []
  const made = inputOfWrite({ key: 'own', cells: typed }, null, { door: 'office', own, materials: [], otherMaterial: '' })
  return 'row' in made ? [...(made.row.ownValues ?? [])] : []
}

/** What is typed, by row, for "what you changed is lost: line 2, Race suit No. 27". */
export function lostOf(rows: readonly OrderGridLine[], cells: TypedCells): { readonly seq: number | null; readonly name: string }[] {
  const seen = new Set<string>()
  return [...cells].flatMap(([key, typed]) => {
    const row = rows.find((entry) => entry.id === key)
    const id = row?.lineId ?? key
    if (seen.has(id)) return []
    seen.add(id)
    return [{ seq: row?.seq ?? null, name: row ? (row.product?.name ?? row.words ?? '') : (wordsIn(typed.product) ?? '') }]
  })
}

/** Whether the order keeps a goods line at all (an order of nothing is cancelled, never saved empty). */
export const keepsALine = (body: Pick<SaveBody, 'lines'>, order: Pick<Order, 'lines'>): boolean => body.lines.some((line) => !('id' in line) || !order.lines.find((entry) => entry.id === line.id)?.takenOut)

// ---- two people: what is typed, on the order as another person saved it ---------------------------------------------------------------------------
/** A cell both changed: mine stays typed until the person chooses; theirs is what the row says now. */
export interface OfficeClash {
  readonly rowId: string
  readonly cell: string
}
export interface Rebased {
  readonly clashes: readonly OfficeClash[]
  /** Lines of the fresh order another person changed or added. */
  readonly moved: readonly string[]
  /** Rows I typed on that are gone: what was typed on them went with them. */
  readonly gone: readonly string[]
}

type Say = (row: OrderGridLine, cell: string) => string
/** What a cell of an order line says now, in words: the grid's own, the line's price, its texts. */
export const sayOf =
  (order: PricedLines, t: (key: string) => string): Say =>
  (row, cell) =>
    cell === 'price:factory' ? (shownOf(order, lineOf(order, row)?.unitPrice) ?? '') : isLineText(cell) ? lineTextOf(lineOf(order, row), cell) : ownWordsOf(row, cell as OrderCell, t)

const SPOKEN = ['colour', 'size', 'pieces', 'material', 'note', 'deliver', 'price:factory', ...LINE_TEXTS] as const

/**
 * `typed` was typed on `base`; `fresh` is the order after another person's save. Everything not typed comes from `fresh`; a cell both changed
 * to different values is a clash; one they changed to exactly my value is no change of mine any more (the grid drops it).
 */
export function rebaseTyped(typed: Typed, base: { readonly order: PricedLines; readonly rows: readonly OrderGridLine[] }, fresh: { readonly order: PricedLines; readonly rows: readonly OrderGridLine[] }): Rebased {
  // Compared, never shown: a word's key stands for the word.
  const before = sayOf(base.order, (key) => key)
  const now = sayOf(fresh.order, (key) => key)
  const mine = typedCellsOf(typed, base.rows, officeSameOf(base.order))
  const still = typedCellsOf(typed, fresh.rows, officeSameOf(fresh.order))
  const clashes: OfficeClash[] = []
  const gone: string[] = []
  for (const [key, cells] of mine) {
    if (isNewKey(key)) continue
    const old = base.rows.find((row) => row.id === key)
    const row = fresh.rows.find((entry) => entry.id === key)
    if (!row) gone.push(key)
    else if (old) for (const cell of Object.keys(cells)) if (still.get(key)?.[cell] && before(old, cell) !== now(row, cell)) clashes.push({ rowId: key, cell })
  }
  const faceOf = (rows: readonly OrderGridLine[], say: Say, lineId: string) => JSON.stringify(rows.filter((row) => row.lineId === lineId).map((row) => SPOKEN.map((cell) => say(row, cell))))
  const moved = [...new Set(fresh.rows.flatMap((row) => (row.lineId ? [row.lineId] : [])))].filter((lineId) => faceOf(base.rows, before, lineId) !== faceOf(fresh.rows, now, lineId))
  return { clashes, moved, gone }
}

export const sameClash = (one: OfficeClash, two: OfficeClash): boolean => one.rowId === two.rowId && one.cell === two.cell
/** Take theirs: what I typed in that cell goes, whenever I typed it. */
export const withoutCell = (typed: Typed, at: OfficeClash, rows: readonly OrderGridLine[]): Typed => {
  const lineId = rows.find((row) => row.id === at.rowId)?.lineId ?? null
  // A cell of the line stands typed on every row of it.
  const here = (key: string) => key === at.rowId || (at.cell !== 'size' && at.cell !== 'pieces' && lineId !== null && rows.find((row) => row.id === key)?.lineId === lineId)
  return typed
    .map((step) => step.map((write) => (here(write.key) && at.cell in write.cells ? { key: write.key, cells: Object.fromEntries(Object.entries(write.cells).filter(([cell]) => cell !== at.cell)) } : write)).filter((write) => write.out || Object.keys(write.cells).length > 0))
    .filter((step) => step.length > 0)
}
