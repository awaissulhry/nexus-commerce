import { said } from '../../core/errors'
import { shipToSnapshot, type AddressFacts, type ShipToSnapshot } from '../quotes/send'
import { PEOPLE_LIMITS } from './people'
import type { CustomLineKind, LineKind, SizeAsk, Words } from './rules'
import { sizeShown } from '../../product/sizes/shown'

/**
 * s2-grid (session 2 PR 1, the Owner's plan of 2026-12-17: N3, N4, N8, D1, D4, D8): the pure rules of the lines GRID — the one table
 * the customer's portal and the office fill on a draft (and the office on a sent request).
 *
 *   one row = one product in ONE size (the Owner, O3): a size of the product's scale, made to measure, or the customer's own words;
 *            its pieces; two sizes are two rows. A row is a request line (PortalOrderRequestLine): its kind follows what the row holds
 *            (gridRowKind); its ONE size is the line's one size row with the pieces as its quantity (gridLineAfter).
 *   old line an old line with several sizes is one row per size: each row is laid over what the write's row before it left
 *            (gridLineAfter), so two rows of one line in one write both count.
 *   row key  the grid's own key of a row (clientKey): the batch write's idempotency per row — the same key twice is ONE line.
 *   value    a row with no value is never saved or sent: dropped at Send and at Confirm (rowHasValue).
 *   layout   the grid's columns of one record: hidden, their order, labels of built-in AND own columns (one label map); the shape the
 *            database checks (factory_line_layout_ok), said here first.
 *   address  a line's own delivery address: a copy in the order's shipTo shape (quotes/send shipToSnapshot), its address-book entry
 *            when picked from there; the shape the database checks (factory_line_ship_to_ok).
 *
 * Never a price here: a row's prices are the price grain's (the routes' marks); "Same?" (factory − brand) is the web's, from data only a
 * person with the price right reads.
 */

// ---- the row key -------------------------------------------------------------------------------------------------------

/** The grid's own key of a row (letters, digits, - and _; 1 to 64): the database's pattern too. */
export const ROW_KEY_PATTERN = /^[A-Za-z0-9_-]{1,64}$/

export const GRID_LIMITS = Object.freeze({
  /** Rows in one batch write (a paste of a big block goes in several writes). */
  rowsPerWrite: 200,
  /** Own values of one row in one write. */
  ownValuesPerRow: 20,
})

/** The keys of a batch that appear more than once (each row once per write). */
export function repeatedKeys(keys: readonly string[]): string[] {
  const seen = new Set<string>()
  const twice = new Set<string>()
  for (const key of keys) (seen.has(key) ? twice : seen).add(key)
  return [...twice]
}

// ---- one row = one product in one size ---------------------------------------------------------------------------------

/** What a row holds once its asked cells are laid over the line it changes (or over nothing, a new row). */
export interface GridRowFacts {
  /** The kind the row names (absent: it follows what the row holds, gridRowKind). */
  readonly asked?: LineKind | undefined
  readonly styleId: string | null
  readonly colourwayId: string | null
  /** The row's ONE size (a size of the product's scale or the customer's own words); null: none yet. */
  readonly size: string | null
  readonly pieces: number | null
  /** The Size cell says "Made to measure". */
  readonly madeToMeasure: boolean
  /** The sizes the product's colour offers the customer today (its scale); empty: none (no product or colour, or not sold to it). */
  readonly offered: readonly string[]
  /** The row names its product in words (a description or a garment type): a catalogue line has none. */
  readonly words: boolean
  /** The line counts its people (a described line by person). */
  readonly byPerson: boolean
  /** The line's other sizes (an old line with several: the sizes of its other rows); absent: none. */
  readonly others?: readonly string[] | undefined
}

export type GridRowRefusal = 'SIZE_NEEDS_PIECES' | 'PIECES_NEED_SIZE' | 'NOT_FROM_CATALOGUE' | 'MTM_PIECES' | 'NOT_MTM' | 'NAME_THE_SIZE' | 'SIZE_TWICE' | 'KIND_CHANGE'

/** The kind a row's line has (or why the row cannot be a line as asked). */
export type GridRowKind = { readonly ok: true; readonly kind: LineKind } | { readonly ok: false; readonly refusal: GridRowRefusal }

/**
 * The kind of a row's line, from what it holds (a kind asked must fit it):
 *   MADE_TO_MEASURE  the Size cell says "Made to measure" (always by person: its pieces are its people; a number typed counts them —
 *                    gridLineAfter `people`; it has no size of its own);
 *   CATALOGUE        a product AND its colour of the customer's catalogue, in a size of that colour's scale, with its pieces, and no
 *                    words of its own;
 *   DESCRIBED        anything else: words ("Other"), a product in the customer's own size words, pieces with no size yet, a product
 *                    with no colour or size yet — never refused (the office prices and confirms it).
 * A size needs its pieces (a line keeps a size only with 1 piece or more). The kind follows the row both ways as its cells fill. An old
 * line with several sizes has ONE kind: from the catalogue only while all its sizes are of the scale.
 */
export function gridRowKind(facts: GridRowFacts): GridRowKind {
  if (facts.asked === 'MADE_TO_MEASURE' || (facts.asked === undefined && facts.madeToMeasure)) {
    if (facts.size !== null) return { ok: false, refusal: 'MTM_PIECES' }
    return { ok: true, kind: 'MADE_TO_MEASURE' }
  }
  if (facts.madeToMeasure) return { ok: false, refusal: 'NOT_MTM' }
  if (facts.size !== null && facts.pieces === null) return { ok: false, refusal: 'SIZE_NEEDS_PIECES' }
  const others = facts.others ?? []
  const sized = facts.size !== null ? facts.offered.includes(facts.size) : facts.pieces === null && others.length > 0
  const fits = facts.styleId !== null && facts.colourwayId !== null && sized && others.every((size) => facts.offered.includes(size))
  if (facts.asked === 'CATALOGUE') {
    if (facts.pieces !== null && facts.size === null) return { ok: false, refusal: 'PIECES_NEED_SIZE' }
    return fits && !facts.byPerson ? { ok: true, kind: 'CATALOGUE' } : { ok: false, refusal: 'NOT_FROM_CATALOGUE' }
  }
  if (facts.asked === 'DESCRIBED') return { ok: true, kind: 'DESCRIBED' }
  return fits && !facts.words && !facts.byPerson ? { ok: true, kind: 'CATALOGUE' } : { ok: true, kind: 'DESCRIBED' }
}

/** A size of a line as the rows of ONE write see it. */
export interface GridLineSize extends SizeAsk {
  /** Its name when the write began, once a row of the write changed it: a row's `lineSize` is the name its reader knows. */
  readonly was?: string
}

/** The cells of a line that decide its kind and its sizes, with its note: as stored, or as the write's rows so far leave them. */
export interface GridLineCells {
  readonly kind: LineKind
  readonly styleId: string | null
  readonly colourwayId: string | null
  readonly description: string | null
  readonly garmentType: string | null
  readonly colourText: string | null
  readonly sizing: 'STANDARD' | 'MADE_TO_MEASURE' | null
  readonly quantity: number | null
  readonly byPerson: boolean
  readonly sizes: readonly GridLineSize[]
  readonly note: string | null
}

/** The same cells as one row asks them (absent: kept; null: cleared). */
export interface GridRowCells {
  readonly lineSize?: string | undefined
  readonly kind?: LineKind | undefined
  readonly styleId?: string | null | undefined
  readonly colourwayId?: string | null | undefined
  readonly description?: string | null | undefined
  readonly garmentType?: string | null | undefined
  readonly colourText?: string | null | undefined
  readonly size?: string | null | undefined
  readonly madeToMeasure?: boolean | undefined
  readonly pieces?: number | null | undefined
  readonly note?: string | null | undefined
}

/**
 * The line after the row; `kept`: the row changed none of its product, words, size, pieces or kind; `people`: the number typed on a
 * made-to-measure row, how many people it is for (absent: none typed, its people stay). Or why not (`size`: of SIZE_TWICE).
 */
export type GridLineAfter = { readonly ok: true; readonly line: GridLineCells; readonly kept: boolean; readonly people?: number } | { readonly ok: false; readonly refusal: GridRowRefusal; readonly size?: string }

const keep = <T>(asked: T | undefined, now: T): T => (asked === undefined ? now : asked)
const blank = (value: string | null): string | null => (value === null || value.trim() === '' ? null : value.trim())

/**
 * One row laid over its line (null: a new one). Several rows of one line in one write are laid one after the other, each over the line
 * the one before it left; a refused row leaves the line as it was.
 *
 *   kept     a row that changes no product, words, size, pieces or kind keeps the line's kind, sizes and total as they are (its note is
 *            laid on) — also when its product, colour or size is no longer offered: never another kind for a note alone.
 *   sizes    an old line with several sizes (D1; its price stays shared): a row that changes a size or its pieces names which one it
 *            stands for (`lineSize`, the name it had when the write began); the others stay. A size the line already has in another row is
 *            refused (SIZE_TWICE), never laid over it: its pieces would be lost. So is made to measure while other sizes stay.
 *
 * `offeredOf`: the sizes a product's colour offers the customer today (empty: not sold to it).
 */
export function gridLineAfter(line: GridLineCells | null, asked: GridRowCells, offeredOf: (styleId: string, colourwayId: string) => readonly string[]): GridLineAfter {
  const styleId = blank(keep(asked.styleId, line?.styleId ?? null))
  const colourwayId = blank(keep(asked.colourwayId, styleId === (line?.styleId ?? null) ? (line?.colourwayId ?? null) : null))
  const description = blank(keep(asked.description, line?.description ?? null))
  const garmentType = blank(keep(asked.garmentType, line?.garmentType ?? null))
  const colourText = blank(keep(asked.colourText, line?.colourText ?? null))
  const note = blank(keep(asked.note, line?.note ?? null))

  // The size the row stands for, and its pieces now (a described line's are its total).
  const sizes = line?.sizes ?? []
  const lineSize = line === null ? null : (asked.lineSize ?? null)
  const named = lineSize !== null ? sizes.find((entry) => (entry.was ?? entry.size) === lineSize) : sizes.length === 1 ? sizes[0] : undefined
  const total = line?.kind === 'DESCRIBED' && lineSize === null && sizes.length <= 1 ? line.quantity : null
  const was = { size: named?.size ?? null, pieces: total ?? named?.quantity ?? null }
  const size = blank(keep(asked.size, was.size))
  const pieces = keep(asked.pieces, was.pieces)
  // A size typed takes the row off "Made to measure" unless the row says it still is. Pieces alone do not: they count its people (a
  // customer who orders 3 made to measure types 3), unless the row names another kind with them.
  const typedOff = size !== was.size || (pieces !== was.pieces && asked.kind !== undefined && asked.kind !== 'MADE_TO_MEASURE')
  const madeToMeasure = asked.madeToMeasure ?? (!typedOff && line?.kind === 'MADE_TO_MEASURE')
  const people = (madeToMeasure || asked.kind === 'MADE_TO_MEASURE') && pieces !== null ? { people: pieces } : {}
  // A made-to-measure line's pieces are never its own cell: laid over it they change nothing of the line itself.
  const resized = size !== was.size || (pieces !== was.pieces && !(madeToMeasure && line?.kind === 'MADE_TO_MEASURE'))

  if (
    line !== null &&
    !resized &&
    madeToMeasure === (line.kind === 'MADE_TO_MEASURE') &&
    keep(asked.kind, line.kind) === line.kind &&
    styleId === line.styleId &&
    colourwayId === line.colourwayId &&
    description === blank(line.description) &&
    garmentType === blank(line.garmentType) &&
    colourText === blank(line.colourText)
  )
    return { ok: true, kept: true, line: { ...line, note }, ...people }

  if (!named && (lineSize !== null || (sizes.length > 1 && resized))) return { ok: false, refusal: 'NAME_THE_SIZE' }
  const others = sizes.filter((entry) => entry !== named)
  if (size !== null && others.some((entry) => entry.size === size)) return { ok: false, refusal: 'SIZE_TWICE', size }
  if (size === null && pieces !== null && others.length > 0) return { ok: false, refusal: 'PIECES_NEED_SIZE' }

  const byPerson = line?.byPerson === true && !resized
  const offered = styleId !== null && colourwayId !== null ? offeredOf(styleId, colourwayId) : []
  // PR-3 (B9): a row that only takes its size out of a line that keeps other sizes ("Take out" of one size) keeps the line's kind, as
  // `kept` does — never another kind because its product or colour is no longer offered (it turned DESCRIBED silently).
  const takenOutKind =
    line !== null &&
    named !== undefined &&
    others.length > 0 &&
    size === null &&
    pieces === null &&
    !madeToMeasure &&
    keep(asked.kind, line.kind) === line.kind &&
    styleId === line.styleId &&
    colourwayId === line.colourwayId &&
    description === blank(line.description) &&
    garmentType === blank(line.garmentType) &&
    colourText === blank(line.colourText)
      ? line.kind
      : null
  const decided: GridRowKind =
    takenOutKind !== null
      ? { ok: true, kind: takenOutKind }
      : gridRowKind({ asked: asked.kind, styleId, colourwayId, size, pieces, madeToMeasure, offered, words: description !== null || garmentType !== null || colourText !== null, byPerson, others: others.map((entry) => entry.size) })
  if (!decided.ok) return decided
  const kind = decided.kind
  const mtm = kind === 'MADE_TO_MEASURE'
  if (mtm && others.length > 0) return { ok: false, refusal: 'KIND_CHANGE' }

  const sizesNow: readonly GridLineSize[] =
    mtm || size === null || pieces === null ? others : named ? sizes.map((entry) => (entry === named ? { size, quantity: pieces, was: entry.was ?? entry.size } : entry)) : [...others, { size, quantity: pieces }]
  const inWords = kind !== 'CATALOGUE' // a catalogue line has no words of its own
  return {
    ok: true,
    kept: false,
    line: {
      kind,
      styleId,
      colourwayId,
      description: inWords ? description : null,
      garmentType: inWords ? garmentType : null,
      colourText: inWords ? colourText : null,
      // Made to measure; standard once it has a size (a catalogue line always); else as it was (null: not decided yet).
      sizing: kind === 'MADE_TO_MEASURE' ? 'MADE_TO_MEASURE' : kind === 'CATALOGUE' || sizesNow.length > 0 ? 'STANDARD' : line?.sizing === 'MADE_TO_MEASURE' ? null : (line?.sizing ?? null),
      // A described row's total is its pieces (its size's, or the sum of an old line's sizes); a line by person counts its people.
      quantity: kind !== 'DESCRIBED' || byPerson ? null : sizesNow.length > 0 ? sizesNow.reduce((sum, entry) => sum + entry.quantity, 0) : pieces,
      byPerson: kind === 'MADE_TO_MEASURE' || byPerson,
      sizes: sizesNow,
      note,
    },
    ...people,
  }
}

// ---- a row with no value -----------------------------------------------------------------------------------------------

/** What a line holds, read for "has it a value?" (N3: a value is any cell, a file, an own value or a person). */
export interface RowValueFacts {
  /** PR-3 (B10): the line's kind and sizing — "Made to measure" in the Size cell is a value (its people come later). */
  readonly kind: LineKind
  readonly sizing: 'STANDARD' | 'MADE_TO_MEASURE' | null
  readonly styleId: string | null
  readonly colourwayId: string | null
  readonly description: string | null
  readonly colourText: string | null
  readonly garmentType: string | null
  readonly quantity: number | null
  readonly sizes: number
  readonly note: string | null
  readonly choices: unknown
  readonly materialValueId: string | null
  readonly brandUnitPrice: unknown
  readonly handUnitPrice: unknown
  readonly shipTo: unknown
  readonly shipToAddressId: string | null
  readonly sourceOrderLineId: string | null
  readonly files: number
  readonly ownValues: number
  readonly people: number
}

const some = (value: unknown): boolean => value !== null && value !== undefined && !(typeof value === 'string' && value.trim() === '')

/**
 * Whether a line holds any value at all; a line with none is dropped at Send and at Confirm (never sent, never an order line). PR-3 (B10):
 * a row that says only "Made to measure" holds one (it was dropped as empty).
 */
export function rowHasValue(line: RowValueFacts): boolean {
  const cells = [line.styleId, line.colourwayId, line.description, line.colourText, line.garmentType, line.quantity, line.note, line.choices, line.materialValueId, line.brandUnitPrice, line.handUnitPrice, line.shipTo, line.shipToAddressId, line.sourceOrderLineId]
  const madeToMeasure = line.kind === 'MADE_TO_MEASURE' || line.sizing === 'MADE_TO_MEASURE'
  return madeToMeasure || cells.some(some) || line.sizes > 0 || line.files > 0 || line.ownValues > 0 || line.people > 0
}

// ---- the grid's layout -------------------------------------------------------------------------------------------------

/** A column of the grid: a built-in one by its key ("product", "size", …), an own column as `own:<column id>`. */
export const LAYOUT_KEY_PATTERN = /^([a-z][A-Za-z0-9]{0,39}|own:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/
export const LAYOUT_LIMITS = Object.freeze({ keys: 200, label: 40 })

export interface LineLayout {
  readonly hidden?: readonly string[]
  readonly order?: readonly string[]
  readonly labels?: Readonly<Record<string, string>>
}

/** The layout's problems in words (the database's rule, factory_line_layout_ok); none: it may be kept. */
export function lineLayoutProblems(layout: LineLayout): string[] {
  const out: string[] = []
  for (const part of ['hidden', 'order'] as const) {
    const list = layout[part]
    if (list === undefined) continue
    if (list.length > LAYOUT_LIMITS.keys) out.push(said(`At most ${LAYOUT_LIMITS.keys} columns in ${part}.`, `Al massimo ${LAYOUT_LIMITS.keys} colonne.`))
    if (list.some((key) => !LAYOUT_KEY_PATTERN.test(key))) out.push(said(`A column in ${part} is a column's key.`, 'Questa colonna non si riconosce.'))
    if (new Set(list).size !== list.length) out.push(said(`Name each column once in ${part}.`, 'Ogni colonna una volta sola.'))
  }
  if (layout.labels !== undefined) {
    const entries = Object.entries(layout.labels)
    if (entries.length > LAYOUT_LIMITS.keys) out.push(said(`At most ${LAYOUT_LIMITS.keys} labels.`, `Al massimo ${LAYOUT_LIMITS.keys} nomi di colonna.`))
    if (entries.some(([key]) => !LAYOUT_KEY_PATTERN.test(key))) out.push(said('A label is for a column key.', 'Il nome è per una colonna che c’è.'))
    if (entries.some(([, label]) => label.trim() !== label || label.length < 1 || label.length > LAYOUT_LIMITS.label)) out.push(said(`A label is 1 to ${LAYOUT_LIMITS.label} characters, no spaces at its ends.`, `Il nome di una colonna ha da 1 a ${LAYOUT_LIMITS.label} caratteri, senza spazi all’inizio e alla fine.`))
  }
  return out
}

/** The layout as kept: its parts in a fixed order, empty parts left out; null when nothing is left. */
export function lineLayoutOf(layout: LineLayout | null): LineLayout | null {
  if (layout === null) return null
  const kept: { hidden?: string[]; order?: string[]; labels?: Record<string, string> } = {}
  if (layout.hidden && layout.hidden.length > 0) kept.hidden = [...layout.hidden]
  if (layout.order && layout.order.length > 0) kept.order = [...layout.order]
  if (layout.labels && Object.keys(layout.labels).length > 0) kept.labels = Object.fromEntries(Object.entries(layout.labels).sort(([a], [b]) => a.localeCompare(b)))
  return Object.keys(kept).length === 0 ? null : kept
}

// ---- a line's own delivery address -------------------------------------------------------------------------------------

/** A line's own delivery address: the order's shipTo copy shape (quotes/send ShipToSnapshot). */
export type LineShipTo = ShipToSnapshot

const LINE_SHIP_TO_KEYS = ['name', 'line1', 'line2', 'postalCode', 'city', 'province', 'country', 'contactName', 'phone'] as const
export const LINE_SHIP_TO_MAX = 200

/** A typed address's problems in words (the database's rule, factory_line_ship_to_ok, after trimming); none: it may be kept. */
export function lineShipToProblems(address: Partial<Record<(typeof LINE_SHIP_TO_KEYS)[number], string | null | undefined>>): string[] {
  const out: string[] = []
  for (const key of ['line1', 'postalCode', 'city'] as const) if (!some(address[key])) out.push(said(`The address needs its ${key === 'line1' ? 'street' : key === 'postalCode' ? 'postal code' : 'city'}.`, `Nell’indirizzo manca ${key === 'line1' ? 'la via' : key === 'postalCode' ? 'il CAP' : 'la città'}.`))
  if (typeof address.country !== 'string' || !/^[A-Z]{2}$/.test(address.country)) out.push(said('The country is its two-letter code (IT, DE…).', 'Il paese è un codice di due lettere (IT, DE…).'))
  for (const key of LINE_SHIP_TO_KEYS) {
    const value = address[key]
    if (key !== 'country' && typeof value === 'string' && value.trim().length > LINE_SHIP_TO_MAX) out.push(said(`At most ${LINE_SHIP_TO_MAX} characters in an address part.`, `Al massimo ${LINE_SHIP_TO_MAX} caratteri in ogni parte dell’indirizzo.`))
  }
  return [...new Set(out)]
}

/** The line's copy of an address (typed, or of the address book): trimmed, empty parts left out — the order's shipTo shape. */
export function lineShipToOf(address: { readonly [K in 'name' | 'line2' | 'province' | 'contactName' | 'phone']?: string | null | undefined } & Pick<AddressFacts, 'line1' | 'postalCode' | 'city' | 'country'>): LineShipTo {
  return shipToSnapshot({ name: address.name ?? null, line1: address.line1, line2: address.line2 ?? null, postalCode: address.postalCode, city: address.city, province: address.province ?? null, country: address.country, contactName: address.contactName ?? null, phone: address.phone ?? null })
}

// ---- the verdict of a row ----------------------------------------------------------------------------------------------

/** Why a row was not saved (its words: gridRowWords). */
export const GRID_ROW_CODES = ['SIZE_NEEDS_PIECES', 'PIECES_NEED_SIZE', 'NOT_FROM_CATALOGUE', 'MTM_PIECES', 'NOT_MTM', 'NAME_THE_SIZE', 'LINE_NOT_FOUND', 'LINE_TAKEN_OUT', 'KEY_REPEATED', 'INVALID', 'MTM_CLOSED', 'LINES_FULL', 'ADDRESS_NOT_FOUND', 'COLUMN_NOT_FOUND', 'KIND_CHANGE', 'SIZE_TWICE', 'PEOPLE_NAMED', 'PEOPLE_NAMED_SENT', 'PEOPLE_FULL'] as const
export type GridRowCode = (typeof GRID_ROW_CODES)[number]

/** The words of a row the write did not save (the others were saved), said so that the customer (voi) and the office (tu) both read them right; `{size}`: the size asked; `{who}`: the people it names. */
const GRID_ROW_WORDS: Readonly<Record<GridRowCode, Words>> = Object.freeze({
  SIZE_NEEDS_PIECES: { it: 'Mancano i pezzi di questa taglia.', en: 'Type how many pieces of this size.' },
  PIECES_NEED_SIZE: { it: 'Una riga del catalogo ha la sua taglia: va scelta, o scritta a parole.', en: 'A catalogue row has its size: pick it, or type your own.' },
  NOT_FROM_CATALOGUE: { it: 'Non è un prodotto, un colore o una taglia di questo catalogo: qui va scritto a parole.', en: 'Not a product, colour or size of your catalogue: write it in your own words.' },
  MTM_PIECES: { it: 'Una riga su misura non ha una taglia: ogni persona ha le sue misure.', en: 'A made-to-measure row has no size: each person has their own measures.' },
  NOT_MTM: { it: 'Una riga è su misura esattamente quando la sua taglia dice "Su misura".', en: 'A row is made to measure exactly when its size says "Made to measure".' },
  NAME_THE_SIZE: { it: 'Questa riga ha più taglie: manca quale cambia.', en: 'This line has several sizes: say which size changes.' },
  LINE_NOT_FOUND: { it: 'Riga o linea non trovata.', en: 'Line not found.' },
  LINE_TAKEN_OUT: { it: 'Questa riga è stata tolta: va rimessa prima di cambiarla.', en: 'This line was taken out: put it back before changing it.' },
  KEY_REPEATED: { it: 'La stessa riga compare due volte in questo salvataggio.', en: 'The same row is twice in this save.' },
  INVALID: { it: 'Questa riga non è valida.', en: 'This row is not valid.' },
  MTM_CLOSED: { it: 'Il su misura non è aperto per voi: chiedete alla fabbrica.', en: 'Made to measure is not open for you: ask the factory.' },
  LINES_FULL: { it: 'L’ordine ha già il massimo di righe.', en: 'The order has the most lines it keeps.' },
  ADDRESS_NOT_FOUND: { it: 'Qui va un indirizzo di consegna attivo, o uno scritto per questa riga.', en: 'Choose one of your active delivery addresses, or type one for this line.' },
  COLUMN_NOT_FOUND: { it: 'Colonna non trovata in questo ordine.', en: 'Column not found on this order.' },
  KIND_CHANGE: { it: 'Questa riga non cambia così: va tolta, e ne va aggiunta una nuova.', en: 'This row does not change that way: take it out and add a new one.' },
  SIZE_TWICE: { it: 'Questa riga ha già la taglia {size}: i suoi pezzi si cambiano lì.', en: 'This line already has size {size}: change its pieces there.' },
  // Session 2 PR 4: the number typed on a made-to-measure row (./people rosterChange).
  PEOPLE_NAMED: { it: 'Queste persone sono già compilate: {who}. Quelle che non servono si tolgono nella finestra delle persone; poi si scrive il numero.', en: 'These people are already filled in: {who}. Take off the ones you do not need in the people window, then type the number.' },
  PEOPLE_NAMED_SENT: { it: 'Queste persone sono già compilate e restano su un ordine inviato: {who}. Il cliente può riprendere l’ordine e cambiarle.', en: 'These people are already filled in and stay on a sent order: {who}. The customer can take the order back and change them.' },
  PEOPLE_FULL: { it: `Al massimo ${PEOPLE_LIMITS.perLine} persone su una riga: per le altre serve un’altra riga.`, en: `At most ${PEOPLE_LIMITS.perLine} people on a row: add another row for the others.` },
})

/** Why a row was not saved, in words (SIZE_TWICE names its size, PEOPLE_NAMED the people: `who`). */
export function gridRowWords(code: GridRowCode, size = '', who: Words = { it: '', en: '' }): Words {
  const words = GRID_ROW_WORDS[code]
  return { it: words.it.replace('{size}', () => sizeShown(size, 'it')).replace('{who}', () => who.it), en: words.en.replace('{size}', () => sizeShown(size, 'en')).replace('{who}', () => who.en) }
}

/**
 * PR-25 (the honest-UI law: a refused row says WHY, never only "This row is not valid."): the words of an INVALID row from its first
 * issue. The product, its colour or its garment type, in both languages and in the door's voice (the portal: the customer, IT "voi"; the
 * office: "this customer", IT "tu"); any other issue as the server says it, after "This row is not valid:". No other customer is named.
 */
const INVALID_FIELD_WORDS: Readonly<Record<'styleId' | 'colourwayId' | 'garmentType', Readonly<Record<'portal' | 'office', Words>>>> = Object.freeze({
  styleId: {
    portal: { it: 'Questo prodotto non è nel vostro catalogo: sceglietene uno dall’elenco, o scrivetelo con parole vostre.', en: 'This product is not in your catalogue: pick one from the list, or write it in your own words.' },
    office: { it: 'Questo cliente non può ordinare questo prodotto: scegline uno dall’elenco, o scrivilo a parole.', en: 'This customer cannot order this product: pick one from the list, or write it in words.' },
  },
  colourwayId: {
    portal: { it: 'Questo colore non è disponibile per questo prodotto: sceglietene un altro, o scrivete il colore a parole.', en: 'This colour is not available for this product: pick another, or write the colour in words.' },
    office: { it: 'Questo colore non è disponibile per questo prodotto: scegline un altro, o scrivi il colore a parole.', en: 'This colour is not available for this product: pick another, or write the colour in words.' },
  },
  garmentType: {
    portal: { it: 'La fabbrica non fa questo tipo di capo: sceglietene uno dall’elenco.', en: 'The factory does not make this garment type: pick one from the list.' },
    office: { it: 'La fabbrica non fa questo tipo di capo: scegline uno dall’elenco.', en: 'The factory does not make this garment type: pick one from the list.' },
  },
})
export function invalidRowWords(issue: { readonly path: string; readonly message: string } | undefined, door: 'portal' | 'office'): Words {
  const field = issue?.path.split('/').pop()
  if (field === 'styleId' || field === 'colourwayId' || field === 'garmentType') return INVALID_FIELD_WORDS[field][door]
  const said = issue?.message.trim()
  return said ? { it: `Questa riga non è valida: ${said}`, en: `This row is not valid: ${said}` } : GRID_ROW_WORDS.INVALID
}

/** Whether a line of that kind is one of the custom kinds (described, made to measure). */
export const isCustomKind = (kind: LineKind): kind is CustomLineKind => kind === 'DESCRIBED' || kind === 'MADE_TO_MEASURE'
