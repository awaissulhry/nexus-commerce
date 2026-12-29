import { inWords, type Issue } from '../../core/errors'
import { orderVerdict, STATUS_NAMES, type Cutoffs, type Words } from '../change-requests/rules'
import type { SalesOrderStatus } from '../orders/orders'
import { GRID_ROW_CODES, gridRowWords, type GridLineCells, type GridRowCode } from '../portal-ordering/grid'
import type { LineKind } from '../portal-ordering/rules'
import type { BusinessDate } from '../../core/time'
import { ONE_PERSON_WORDS } from '../../product/styles/to-measure'

/**
 * s2-lines-tabs (session 2 PR 3, the Owner's plan of 2026-12-17: O1, N10, D9): a NEW LINE the customer asks for after Confirm — the pure
 * rules of the one table OrderLineAsk.
 *
 *   one ask   one row of the Lines tab: one product (of its catalogue, or its own words) in one size, its pieces, material, colour,
 *             note, own values and own delivery address. It is never a line of the order before the factory confirms it, and it never holds
 *             a price (the price comes in at Confirm, onto the order line).
 *   states    ASKED (waits for the factory) → CONFIRMED (the factory made its order line) | REFUSED (with a reason the customer reads) |
 *             WITHDRAWN (by the customer). The three end states never change again and nothing is deleted; "Ask again" after a refusal or a
 *             withdrawal is a NEW ask that names the old one.
 *   who       the customer's Buyer, Production and Admin ask (portal.salesOrders.ask); the Designer only reads (D9). The office confirms
 *             and refuses (orders.manage).
 *   nothing   is required of a row but a value: an ask with no size or no pieces yet is kept, and the factory names what is missing when it
 *   blocks    confirms (askMissing). Only the order's own state holds an ask: shipped, closed or cancelled — or past the company's own
 *             "no more changes from …" setting (the cut-off of a change).
 */

export const LINE_ASK_STATUSES = ['ASKED', 'CONFIRMED', 'REFUSED', 'WITHDRAWN'] as const
export type LineAskStatus = (typeof LINE_ASK_STATUSES)[number]

export const LINE_ASK_MOVES = ['CHANGE', 'CONFIRM', 'REFUSE', 'WITHDRAW', 'ASK_AGAIN'] as const
export type LineAskMove = (typeof LINE_ASK_MOVES)[number]

/** The state a move leaves the ask in; ASK_AGAIN leaves it as it is (the new ask is another row). */
const MOVES: Readonly<Record<LineAskMove, { readonly from: readonly LineAskStatus[]; readonly to: LineAskStatus | null }>> = Object.freeze({
  CHANGE: { from: ['ASKED'], to: 'ASKED' },
  CONFIRM: { from: ['ASKED'], to: 'CONFIRMED' },
  REFUSE: { from: ['ASKED'], to: 'REFUSED' },
  WITHDRAW: { from: ['ASKED'], to: 'WITHDRAWN' },
  ASK_AGAIN: { from: ['REFUSED', 'WITHDRAWN'], to: null },
})

/** What the Status column says of a new line, both doors. */
export const LINE_ASK_WORDS: Readonly<Record<LineAskStatus, Words>> = Object.freeze({
  ASKED: { it: 'Nuova, attende la fabbrica', en: 'New, waits for the factory' },
  CONFIRMED: { it: 'Confermata', en: 'Confirmed' },
  REFUSED: { it: 'Rifiutata', en: 'Refused' },
  WITHDRAWN: { it: 'Ritirata', en: 'Taken back' },
})

const ANSWERED: Readonly<Record<Exclude<LineAskStatus, 'ASKED'>, Words>> = Object.freeze({
  CONFIRMED: { it: 'La fabbrica ha già confermato questa riga.', en: 'The factory already confirmed this line.' },
  REFUSED: { it: 'La fabbrica ha già rifiutato questa riga.', en: 'The factory already refused this line.' },
  // By the customer, or with its order when that ended.
  WITHDRAWN: { it: 'Questa riga è stata ritirata.', en: 'This line was taken back.' },
})
const STILL_WAITS: Words = Object.freeze({ it: 'Questa riga attende ancora la fabbrica: cambiatela, non chiedetela di nuovo.', en: 'This line still waits for the factory: change it, do not ask again.' })
const IS_A_LINE: Words = Object.freeze({ it: "Questa riga è già nell'ordine.", en: 'This line is already on the order.' })

/** Why a move is not possible from this state, in words (null: it is). */
export function askMoveProblem(status: LineAskStatus, move: LineAskMove): Words | null {
  if (MOVES[move].from.includes(status)) return null
  if (move === 'ASK_AGAIN') return status === 'ASKED' ? STILL_WAITS : IS_A_LINE
  return status === 'ASKED' ? STILL_WAITS : ANSWERED[status]
}

/** The state after a move; throws nothing: the caller asked askMoveProblem first. */
export const askStatusAfter = (status: LineAskStatus, move: LineAskMove): LineAskStatus => (MOVES[move].from.includes(status) ? (MOVES[move].to ?? status) : status)

/** The reason a refusal needs (the customer reads it). */
export const MAX_REFUSE_REASON = 2000
export function refuseAskProblems(reason: string | null | undefined): Issue[] {
  const text = (reason ?? '').trim()
  if (text === '') return [{ path: 'body/reason', ...inWords('Say why the line is refused: the customer reads it.', 'Scrivi perché la riga è rifiutata: il cliente lo legge.') }]
  return text.length > MAX_REFUSE_REASON ? [{ path: 'body/reason', ...inWords(`At most ${MAX_REFUSE_REASON} characters.`, `Al massimo ${MAX_REFUSE_REASON} caratteri.`) }] : []
}

// ---- may the customer ask for a new line now ---------------------------------------------------------------------------

/** At most this many asks wait on one order (a paste of a big block goes in several writes). */
export const MAX_WAITING_ASKS = 200

export interface NewLineVerdict {
  readonly possible: boolean
  readonly words: Words | null
}

/**
 * Whether the order takes a new line from the portal now: the states a change is asked in, and the company's own "no more changes from …"
 * setting (its change cut-off), in the words of a change's verdict. A request that waits, or a made-to-measure unit on the order, never
 * holds a new line: it is its own ask.
 */
export function newLineVerdict(order: { readonly status: SalesOrderStatus; readonly promiseDate: BusinessDate | null }, cutoffs: Cutoffs, today: BusinessDate): NewLineVerdict {
  const found = orderVerdict('CHANGE', { status: order.status, promiseDate: order.promiseDate, lines: [], openRequestDay: null }, cutoffs, today)
  if (found.possible) return { possible: true, words: null }
  if (found.code === 'NOT_ASKABLE') {
    const name = STATUS_NAMES[order.status]
    return { possible: false, words: { it: `L'ordine è già ${name.it}: scriveteci per un altro pezzo, o fate un nuovo ordine.`, en: `The order is already ${name.en}: write to us for another piece, or make a new order.` } }
  }
  return { possible: false, words: found.words }
}

// ---- the ask's cells and the grid's rule -------------------------------------------------------------------------------

/** The cells of an ask as it is stored (the row's one size; a made-to-measure row is one person: one piece). */
export interface LineAskCells {
  readonly kind: LineKind
  readonly styleId: string | null
  readonly colourwayId: string | null
  readonly description: string | null
  readonly garmentType: string | null
  readonly colourText: string | null
  readonly size: string | null
  readonly quantity: number | null
  readonly note: string | null
}

/** A stored ask as the grid's one rule reads a line (portal-ordering/grid gridLineAfter): one row = one product in ONE size. */
export function askAsGridLine(ask: LineAskCells): GridLineCells {
  const mtm = ask.kind === 'MADE_TO_MEASURE'
  const sized = !mtm && ask.size !== null && ask.quantity !== null
  return {
    kind: ask.kind,
    styleId: ask.styleId,
    colourwayId: ask.colourwayId,
    description: ask.description,
    garmentType: ask.garmentType,
    colourText: ask.colourText,
    sizing: mtm ? 'MADE_TO_MEASURE' : sized ? 'STANDARD' : null,
    quantity: ask.kind === 'DESCRIBED' ? ask.quantity : null,
    byPerson: mtm,
    sizes: sized ? [{ size: ask.size!, quantity: ask.quantity! }] : [],
    note: ask.note,
  }
}

/** The grid's line as an ask stores it. */
export function gridLineAsAsk(line: GridLineCells): LineAskCells {
  const size = line.sizes[0]
  return {
    kind: line.kind,
    styleId: line.styleId,
    colourwayId: line.colourwayId,
    description: line.description,
    garmentType: line.garmentType,
    colourText: line.colourText,
    size: size?.size ?? null,
    quantity: line.kind === 'MADE_TO_MEASURE' ? null : (size?.quantity ?? line.quantity),
    note: line.note,
  }
}

/** The pieces of an ask (a made-to-measure row is one person); null: not said yet. */
export const askPieces = (ask: Pick<LineAskCells, 'kind' | 'quantity'>): number | null => (ask.kind === 'MADE_TO_MEASURE' ? 1 : ask.quantity)

// ---- a row's verdict ---------------------------------------------------------------------------------------------------

/** Why a row of the portal's batch was not asked: the grid's own reasons, and an ask's. */
export const LINE_ASK_ROW_CODES = [...GRID_ROW_CODES, 'ASK_ANSWERED', 'CHANGED_MEANWHILE', 'NOTHING_ASKED', 'MTM_ONE_PERSON'] as const
export type LineAskRowCode = (typeof LINE_ASK_ROW_CODES)[number]

const ROW_WORDS: Readonly<Record<Exclude<LineAskRowCode, GridRowCode>, Words>> = Object.freeze({
  ASK_ANSWERED: { it: 'La fabbrica ha già risposto a questa riga: chiedetela di nuovo come nuova riga.', en: 'The factory already answered this line: ask for it again as a new line.' },
  CHANGED_MEANWHILE: { it: 'Un collega ha cambiato questa riga nel frattempo: rileggetela.', en: 'A colleague changed this line meanwhile: read it again.' },
  NOTHING_ASKED: { it: 'Questa riga è vuota: non è stata chiesta.', en: 'This row is empty: it was not asked.' },
  // Session 2 PR 4: the number of people is typed on a draft's row only; after Confirm one ask is one piece.
  MTM_ONE_PERSON: ONE_PERSON_WORDS,
})

export const askRowWords = (code: LineAskRowCode, size = ''): Words => (Object.hasOwn(ROW_WORDS, code) ? ROW_WORDS[code as Exclude<LineAskRowCode, GridRowCode>] : gridRowWords(code as GridRowCode, size))

// ---- the office's confirm ----------------------------------------------------------------------------------------------

/** What an order line needs and the ask (with what the office typed over it) does not say yet. */
export const ASK_MISSING = ['PRODUCT', 'COLOUR', 'SIZE', 'PIECES'] as const
export type AskMissing = (typeof ASK_MISSING)[number]

/** What the office typed over the ask's own cells when it confirms (absent: as asked). */
export interface AskConfirmTyped {
  /** The product it is made as (with a colour added to it or a product made new at the confirm: as the API's command made them). */
  readonly styleId?: string | undefined
  readonly colourwayId?: string | undefined
  readonly size?: string | undefined
  readonly pieces?: number | undefined
}

export interface AskConfirmLine {
  readonly styleId: string | null
  readonly colourwayId: string | null
  /** The size said (by the office, else the customer: a size of the product, or words); null: none. */
  readonly size: string | null
  readonly pieces: number | null
  /** Asked made to measure: the line is made "as an order" in the size the office picks, else in the product's base size. */
  readonly madeToMeasure: boolean
}

/**
 * The order line an ask becomes: the office's typed cell, else the ask's own. Another product than the one asked drops the asked colour
 * (a colour is one of its product's).
 */
export function askConfirmLine(ask: LineAskCells, typed: AskConfirmTyped = {}): AskConfirmLine {
  const styleId = typed.styleId ?? ask.styleId
  return {
    styleId,
    colourwayId: typed.colourwayId ?? (styleId === ask.styleId ? ask.colourwayId : null),
    size: typed.size?.trim() || ask.size,
    pieces: typed.pieces ?? askPieces(ask),
    madeToMeasure: ask.kind === 'MADE_TO_MEASURE',
  }
}

export function askMissing(line: AskConfirmLine): AskMissing[] {
  return [...(line.styleId === null ? (['PRODUCT'] as const) : []), ...(line.colourwayId === null ? (['COLOUR'] as const) : []), ...(line.size === null && !line.madeToMeasure ? (['SIZE'] as const) : []), ...(line.pieces === null ? (['PIECES'] as const) : [])]
}

export const ASK_MISSING_WORDS: Readonly<Record<AskMissing, Words>> = Object.freeze({
  PRODUCT: { it: 'Dite con quale prodotto si fa, o fatene un nuovo prodotto.', en: 'Say which product it is made as, or make it a new product.' },
  COLOUR: { it: 'Scegliete il colore, o aggiungetelo al prodotto.', en: 'Pick its colour, or add the colour to the product.' },
  SIZE: { it: 'Dite la taglia.', en: 'Say its size.' },
  PIECES: { it: 'Dite quanti pezzi.', en: 'Say how many pieces.' },
})

/** The size words of a made-to-measure line, when no size was said for it. */
export const MADE_TO_MEASURE_WORDS: Words = Object.freeze({ it: 'Su misura', en: 'Made to measure' })

/** The product, the colour and the choices a new line was asked in, in the customer's own words (a catalogue row needs none). */
export function askLineWords(ask: LineAskCells): string | null {
  if (ask.kind === 'CATALOGUE') return null
  const words = [ask.description, ask.colourText].map((text) => text?.trim() ?? '').filter((text) => text !== '')
  if (words.length === 0) return null
  const said = words.join(' · ')
  return said.length <= ASK_WORDS_MAX ? said : `${said.slice(0, ASK_WORDS_MAX - 1)}…`
}
/** An order line's description holds this much. */
const ASK_WORDS_MAX = 1000
