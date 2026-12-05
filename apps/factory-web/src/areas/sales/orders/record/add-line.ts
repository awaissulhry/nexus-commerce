import { CHOICE_LIMITS } from '@nexus/factory-domain/sales/portal-ordering/choices'
import { MATERIAL_TOPIC } from '@nexus/factory-domain/sales/portal-ordering/line-moves'
import { modelChoiceOf } from '../../../../lib/order-lines/model'
import type { CustomLineFields, SizeAsk } from '../../../../lib/order-draft/schema'
import type { StyleDetail } from '../../quotes/api'
import type { Order, OrderStyleRow } from '../api'
import { amendHeld } from '../daily-model'
import type { OrderAbilities, Phrase } from '../model'
import { lineIdentity, newLineKey, type NewLine } from './lines-draft'
import { printedOnceOf } from './print/model'

/**
 * owr-s2-f2b (finish audit OFFICE-ORDERS row 6 + W7; prototype oplus.js:112-118 `laddModal`, :143-146 `lineAdd`, rec.js:323 `lineMay`,
 * core.js:570) — "Add a line" on a confirmed order, pure:
 *   the model   a style the order may take (Your designs: the customer's brand; The factory's range: no brand). "A new design: New: <kind>"
 *               and "As in my message" are left out: no app write makes a confirmed line without a style (SalesOrderLine.styleId NOT NULL).
 *   material    the style's leathers ("Not decided yet" first; the one leather preset; "—" when the style offers none).
 *   colour      only when the style has more than one ACTIVE colourway (a confirmed line needs one; P has none — the app's one extra).
 *   pieces      a whole number 1..99,999 (P's refusal words; never rounded).
 *   sizes       "they can come later": P's order, pieces × size ("2 × 50, 1 × 52"); only sizes the colour offers; their sum = the pieces.
 *               Empty: the line lands in the table with its size boxes (one offered size takes all the pieces).
 * The window adds ONE draft row; Review and save writes it (the one amendment path — the lead's word 2026-12-03).
 *
 * owr-s2-addline (plan-S2-addline; P core.js:705 `sheetAddLine`, oplus.js:112-118 `laddModal`, :140-143 `lineAdd`): the SAME window on a
 * Draft / Sent order writes a REQUEST line at once (`requestLineOf` → the office's custom-lines route), with P's two more models — "A new
 * design" ("New: <kind>", the record's garment types) and "As in my message" — and its own holds (`requestLineHeldOf`): the model, the
 * reading, the pieces, the sizes; never the colour (optional: the Confirm window asks it), an equal line or a list price.
 */

export const PIECES_MAX = 99_999

export interface AddLineLeather {
  readonly valueId: string
  readonly name: string
}

/** owr-s2-addline: a model the window offers — Your designs (a brand: the customer's) · The factory's range (no brand). */
export type AddLineStyle = Pick<OrderStyleRow, 'id' | 'code' | 'name' | 'brand' | 'colourways'>

/**
 * The window's state (the containers': use-lines-draft.ts on a confirmed order, draft/use-request-add-line.ts on a Draft / Sent order).
 * `styles` / `leathers` null: still read.
 */
export interface AddLineState {
  readonly styles: readonly AddLineStyle[] | null
  readonly problem: Phrase | null
  /** owr-s2-addline: the model picked, as the Model select's value (lib/order-lines `modelValueOf`): `style:<id>` · `new:<code>` · `text`
   * (a request's only) · '' = not chosen yet. */
  readonly model: string
  /** The picked style as read (its colours and the sizes each offers); null while it is read. */
  readonly style: StyleDetail | null
  readonly leathers: readonly AddLineLeather[] | null
  /** '' = "Not decided yet". */
  readonly leatherId: string
  readonly colourwayId: string | null
  readonly pieces: string
  readonly sizes: string
  /** owr-s2-addline: a request line is being written (the window waits for the answer). */
  readonly busy?: boolean
}

export const ADD_LINE_EMPTY: AddLineState = Object.freeze({ styles: null, problem: null, model: '', style: null, leathers: null, leatherId: '', colourwayId: null, pieces: '1', sizes: '' }) as AddLineState

/** owr-s2-addline: the style the window's model names (null: no style picked — nothing, "New: <kind>" or "As in my message"). */
export function styleIdOf(model: string): string | null {
  const choice = modelChoiceOf(model)
  return choice?.kind === 'STYLE' ? choice.styleId : null
}

/**
 * W7 (P rec.js:323 `may.add` + core.js:570): "Add a line" is drawn only for who changes the order (orders.manage) while it is CONFIRMED
 * and not printed yet; after the first print a change is an ask. Hidden outside it, as P (rec.js:385) — never a greyed button.
 */
export const addLineShown = (order: Pick<Order, 'status' | 'chain'>, can: Pick<OrderAbilities, 'manage'>): boolean => can.manage && order.status === 'CONFIRMED' && !printedOnceOf(order.chain)

/** The door is drawn and the order's state lets the lines change now (the daily rule): the window may open. */
export const addLineOpens = (order: Order, can: OrderAbilities): boolean => addLineShown(order, can) && amendHeld(order, can) === null

/** The style's ACTIVE colourways (the only ones a line may take). */
export const activeColourwaysOf = (style: StyleDetail | null): StyleDetail['colourways'] => (style ? style.colourways.filter((colourway) => colourway.status === 'ACTIVE') : [])

/** P's pieces: a whole number from 1 to 99,999, else null (never rounded). */
export function piecesOf(text: string): number | null {
  const trimmed = text.trim()
  if (!/^\d{1,5}$/.test(trimmed)) return null
  const value = Number(trimmed)
  return value >= 1 && value <= PIECES_MAX ? value : null
}

export type SizesRead =
  | { readonly kind: 'empty' }
  | { readonly kind: 'read'; readonly sizes: Readonly<Record<string, number>>; readonly sum: number }
  | { readonly kind: 'bad'; readonly token: string }
  | { readonly kind: 'notOffered'; readonly size: string }

/**
 * "2 × 50, 1 × 52" (pieces × size, P's order; × x X or *; commas, semicolons or "·" between): the pieces of each offered size.
 * owr-s2-addline: `offered` null = any size (a request line with no style: free size words, as its route takes them).
 */
export function sizesOfText(text: string, offered: readonly string[] | null): SizesRead {
  const tokens = text
    .split(/[,;·]+/)
    .map((token) => token.trim())
    .filter((token) => token !== '')
  if (tokens.length === 0) return { kind: 'empty' }
  const sizes: Record<string, number> = {}
  for (const token of tokens) {
    const match = /^(\d{1,5})\s*[×xX*]\s*(\S{1,12})$/.exec(token)
    if (!match) return { kind: 'bad', token }
    const pieces = Number(match[1])
    const size = offered === null ? match[2]! : offered.find((entry) => entry.toLowerCase() === match[2]!.toLowerCase())
    if (!size) return { kind: 'notOffered', size: match[2]! }
    if (pieces < 1) return { kind: 'bad', token }
    sizes[size] = (sizes[size] ?? 0) + pieces
  }
  return { kind: 'read', sizes, sum: Object.values(sizes).reduce((total, value) => total + value, 0) }
}

/** The colour the window uses: the one picked, else the style's only ACTIVE colourway. */
export function colourwayOf(state: Pick<AddLineState, 'colourwayId' | 'style'>): string | null {
  const active = activeColourwaysOf(state.style)
  if (state.colourwayId && active.some((colourway) => colourway.id === state.colourwayId)) return state.colourwayId
  return active.length === 1 ? active[0]!.id : null
}

/** The sizes the picked colour offers (else the style's run). */
export function offeredOf(state: Pick<AddLineState, 'colourwayId' | 'style'>): readonly string[] {
  const colourwayId = colourwayOf(state)
  const colourway = state.style?.colourways.find((entry) => entry.id === colourwayId)
  return colourway && colourway.offeredSizes.length > 0 ? colourway.offeredSizes : (state.style?.sizes ?? [])
}

/**
 * Why "Add the line" waits (the words of order-record-flow `lm.addLine.held.*`), or null: the model, the colour, the pieces, the sizes,
 * the same line already on the order or in the draft, and — for who sees no prices — a colour no price list prices for the customer.
 */
export function addLineHeldOf(state: AddLineState, input: { readonly have: ReadonlySet<string>; readonly seesPrices: boolean; readonly customer: string }): Phrase | null {
  const styleId = styleIdOf(state.model)
  if (!styleId) return { key: 'lm.addLine.held.model' }
  if (!state.style || state.leathers === null) return { key: 'lm.addLine.held.reading' }
  if (activeColourwaysOf(state.style).length === 0) return { key: 'lm.addLine.held.noColour' }
  const colourwayId = colourwayOf(state)
  if (!colourwayId) return { key: 'lm.addLine.held.colour' }
  const pieces = piecesOf(state.pieces)
  if (pieces === null) return { key: 'lm.addLine.held.pieces' }
  const sizes = sizesOfText(state.sizes, offeredOf(state))
  if (sizes.kind === 'bad') return { key: 'lm.addLine.held.sizesBad', params: { token: sizes.token } }
  if (sizes.kind === 'notOffered') return { key: 'lm.addLine.held.sizesNotOffered', params: { size: sizes.size } }
  if (sizes.kind === 'read' && sizes.sum !== pieces) return { key: 'lm.addLine.held.sizesSum', params: { sum: sizes.sum, pieces } }
  if (input.have.has(lineIdentity(styleId, colourwayId, state.leatherId || null))) return { key: 'lm.addLine.held.already' }
  const row = state.styles?.find((entry) => entry.id === styleId)
  if (!input.seesPrices && row?.colourways?.find((entry) => entry.id === colourwayId)?.listPriced === false) return { key: 'lm.addLine.held.noList', params: { customer: input.customer } }
  return null
}

/** The ONE new row the window adds (call only when `addLineHeldOf` is null): its cells from the sizes, else empty (one offered size: all). */
export function newLineOf(state: AddLineState): NewLine | null {
  const style = state.style
  const colourwayId = colourwayOf(state)
  const pieces = piecesOf(state.pieces)
  if (!style || !colourwayId || pieces === null) return null
  const colourway = style.colourways.find((entry) => entry.id === colourwayId)!
  const offered = offeredOf(state)
  const read = sizesOfText(state.sizes, offered)
  const sizes: Record<string, number> = read.kind === 'read' ? { ...read.sizes } : offered.length === 1 ? { [offered[0]!]: pieces } : {}
  const leatherId = state.leatherId || null
  return {
    key: newLineKey(style.id, colourwayId, leatherId),
    styleId: style.id,
    colourwayId,
    colour: `${colourway.code} · ${colourway.name}`,
    style: { code: style.code, name: style.name },
    sizes,
    price: '',
    description: '',
    note: '',
    ...(leatherId ? { options: [{ valueId: leatherId }] } : {}),
  }
}

// ---- owr-s2-addline (plan-S2-addline; P oplus.js:112-118 `laddModal`, :140-143 `lineAdd`): the window on a Draft / Sent order ----------

/** The request's own choices for the window: "New: <kind>" (the record's garment types) and the leathers a "New:" line may pick. */
export interface AddLineRequest {
  readonly kinds: readonly { readonly code: string; readonly words: string }[]
  readonly materials: readonly AddLineLeather[]
}

/**
 * The Material the window offers for the model picked: a style its leathers (as read), "New: <kind>" the request's materials (two at least:
 * a choice is between two), "As in my message" and no model none ("—").
 */
export function materialsOf(state: Pick<AddLineState, 'model' | 'leathers'>, request: Pick<AddLineRequest, 'materials'> | null): readonly AddLineLeather[] {
  const choice = modelChoiceOf(state.model)
  if (choice?.kind === 'STYLE') return state.leathers ?? []
  if (choice?.kind === 'NEW' && request && request.materials.length >= CHOICE_LIMITS.optionsMin) return request.materials
  return []
}

/** The sizes a request line may name: a style's offered sizes (its colour's when it has one, else its run); no style: any size (null). */
function requestOfferedOf(state: AddLineState): readonly string[] | null {
  if (!styleIdOf(state.model) || !state.style) return null
  const offered = offeredOf(state)
  return offered.length > 0 ? offered : null
}

/**
 * Why "Add the line" waits on a Draft / Sent order (the words of order-record-flow `lm.addLine.held.*`), or null: the model, a style still
 * read, the pieces (1–99,999), the sizes (pieces × size; a style's offered sizes only; their sum = the pieces). Never held: the colour (the
 * Confirm window asks it), an equal line (P adds the same model again), a list price (the price is the office's, later).
 */
export function requestLineHeldOf(state: AddLineState): Phrase | null {
  const choice = modelChoiceOf(state.model)
  if (!choice) return { key: 'lm.addLine.held.model' }
  if (choice.kind === 'STYLE' && (!state.style || state.leathers === null)) return { key: 'lm.addLine.held.reading' }
  const pieces = piecesOf(state.pieces)
  if (pieces === null) return { key: 'lm.addLine.held.pieces' }
  const sizes = sizesOfText(state.sizes, requestOfferedOf(state))
  if (sizes.kind === 'bad') return { key: 'lm.addLine.held.sizesBad', params: { token: sizes.token } }
  if (sizes.kind === 'notOffered') return colourwayOf(state) ? { key: 'lm.addLine.held.sizesNotOffered', params: { size: sizes.size } } : { key: 'lm.addLine.held.sizesNotInModel', params: { size: sizes.size } }
  if (sizes.kind === 'read' && sizes.sum !== pieces) return { key: 'lm.addLine.held.sizesSum', params: { sum: sizes.sum, pieces } }
  return null
}

/**
 * The line's "Material" choice (names only, topic MATERIAL_TOPIC as the table reads it): every leather offered, the picked one or "Not
 * decided yet" (null). None with fewer than two (a choice is 2 to 6 options: a style's only leather is its product's own — nothing to
 * choose); more than six keep the picked one.
 */
function materialChoiceOf(offered: readonly AddLineLeather[], pickedId: string): Pick<CustomLineFields, 'choices'> {
  const names = [...new Set(offered.map((leather) => leather.name.trim()).filter((name) => name !== ''))]
  if (names.length < CHOICE_LIMITS.optionsMin) return {}
  const picked = offered.find((leather) => leather.valueId === pickedId)?.name.trim() || null
  const options = names.length <= CHOICE_LIMITS.optionsMax ? names : picked ? [...names.filter((name) => name !== picked).slice(0, CHOICE_LIMITS.optionsMax - 1), picked] : names.slice(0, CHOICE_LIMITS.optionsMax)
  return { choices: [{ topic: MATERIAL_TOPIC, options, picked }] }
}

/**
 * What "Add the line" writes on a Draft / Sent order (call when `requestLineHeldOf` is null) — the body of ONE custom line, at once (P
 * `lineAdd`): a style its `styleId`, its colour when picked (or its only ACTIVE one) and its Material choice; "New: <kind>" its
 * `garmentType` and the Material choice; "As in my message" nothing more. Always the pieces (`quantity`), and the sizes when typed.
 */
export function requestLineOf(state: AddLineState, request: Pick<AddLineRequest, 'materials'> | null): CustomLineFields | null {
  const choice = modelChoiceOf(state.model)
  const pieces = piecesOf(state.pieces)
  if (!choice || pieces === null) return null
  const read = sizesOfText(state.sizes, requestOfferedOf(state))
  if (read.kind === 'bad' || read.kind === 'notOffered' || (read.kind === 'read' && read.sum !== pieces)) return null
  const sizes: SizeAsk[] = read.kind === 'read' ? Object.entries(read.sizes).map(([size, quantity]) => ({ size, quantity })) : []
  const counted = { quantity: pieces, ...(sizes.length > 0 ? { sizes } : {}) }
  const material = materialChoiceOf(materialsOf(state, request), state.leatherId)
  if (choice.kind === 'STYLE') {
    if (!state.style) return null
    const colourwayId = colourwayOf(state)
    return { styleId: choice.styleId, ...(colourwayId ? { colourwayId } : {}), ...material, ...counted }
  }
  if (choice.kind === 'NEW') return { garmentType: choice.garmentType, ...material, ...counted }
  return counted
}
