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
 */

export const PIECES_MAX = 99_999

export interface AddLineLeather {
  readonly valueId: string
  readonly name: string
}

/** The window's state (the container's: use-lines-draft.ts). `styles` / `leathers` null: still read. */
export interface AddLineState {
  readonly styles: readonly OrderStyleRow[] | null
  readonly problem: Phrase | null
  readonly styleId: string | null
  /** The picked style as read (its colours and the sizes each offers); null while it is read. */
  readonly style: StyleDetail | null
  readonly leathers: readonly AddLineLeather[] | null
  /** '' = "Not decided yet". */
  readonly leatherId: string
  readonly colourwayId: string | null
  readonly pieces: string
  readonly sizes: string
}

export const ADD_LINE_EMPTY: AddLineState = Object.freeze({ styles: null, problem: null, styleId: null, style: null, leathers: null, leatherId: '', colourwayId: null, pieces: '1', sizes: '' }) as AddLineState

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

/** "2 × 50, 1 × 52" (pieces × size, P's order; × x X or *; commas, semicolons or "·" between): the pieces of each offered size. */
export function sizesOfText(text: string, offered: readonly string[]): SizesRead {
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
    const size = offered.find((entry) => entry.toLowerCase() === match[2]!.toLowerCase())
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
  if (!state.styleId) return { key: 'lm.addLine.held.model' }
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
  if (input.have.has(lineIdentity(state.styleId, colourwayId, state.leatherId || null))) return { key: 'lm.addLine.held.already' }
  const row = state.styles?.find((entry) => entry.id === state.styleId)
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
