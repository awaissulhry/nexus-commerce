import { GRID_LIMITS, LAYOUT_LIMITS, type GridRowCode } from '@nexus/factory-domain/sales/portal-ordering/grid'
import { CUSTOM_LINE_LIMITS, ORDERING_LIMITS } from '@nexus/factory-domain/sales/portal-ordering/rules'
import { CHOICE_LIMITS } from '@nexus/factory-domain/sales/portal-ordering/choices'
import { isHiddenAddress } from '@nexus/factory-domain/brand-privacy/rules' // N22 (session 6)
import { OWN_COLUMN_LIMITS } from '@nexus/factory-domain/sales/own-columns/rules'
import type { DraftChoice, DraftFile, GridRowInput, LineLayout, LineShipTo, LineShipToRead, RowVerdict, Sizing } from '../../order-draft/schema'
import { draftFilesOf, isOpenPerson, linesInOrder, type DraftViewRequest, type LineHold, type StillOpenField } from '../../order-draft/model'
import { materialChoiceOf, type LinePrices, type ModelStyle } from '../../order-lines/model'
import type { OwnColumn, OwnValue, RemovedLine } from '../../order-lines/schema'
import type { CellFile } from '../../files-cell/model'
import { PRODUCT_TYPES, type ProductFace, type ProductType } from '../../product-cell/model'
import type { Locale } from '../../i18n/locales'
import type { CellInput, CellMark, RowResult, RowWrite } from '../model'
import type { GridLayout } from '../labels'
import { sized } from '../../size'

/**
 * Session 2 PR 2 — the draft's lines in the ONE grid (both doors: the portal's New order window, the office's draft page). One grid row
 * is one product in ONE size (the Owner, O3): an old line with several sizes shows a row per size, a line by person a row per person
 * (made to measure and nobody named yet: one row with how many people it is for).
 * THE write seam `writeDraftRows` sends the grid's rows to the batch route (`PUT …/order-requests/:id/rows`) and gives each row's answer
 * back: saved, or not — with the words and the cell they are about.
 */

/** What a host says about a draft's (a sent order's) lines, beside the draft itself. No price but in `prices`. */
export interface DraftLinesModel {
  readonly mode: 'draft' | 'sent'
  /** The record's own columns, in their order. */
  readonly columns: readonly OwnColumn[]
  /** The products the list offers. */
  readonly styles: readonly ModelStyle[]
  /** Money: null = the reader has no price right — no price column, no price anywhere. */
  readonly prices: LinePrices | null
  /** Lines taken out (a draft only): each comes back with "Put it back". */
  readonly removed: readonly RemovedLine[]
  /** Why nothing can be written now (words: a preview, offline), or null. */
  readonly writeHeld: string | null
  readonly door: 'portal' | 'office'
  /** A sent order whose lines this reader still changes (the office); absent: a sent order reads. */
  readonly sentAdds?: boolean
}

export interface DraftLinesActions {
  /** The host opens the line's people and their sizes. */
  readonly onSizes?: (lineId: string) => void
  /** The name of one person of a made-to-measure line, typed on its card. */
  readonly onPersonName?: (lineId: string, personId: string, name: string) => void
  readonly onCopy?: (lineId: string) => void
  readonly onTakeOut?: (lineId: string) => void
  readonly onPutBack?: (lineId: string) => void
  /** "Add a column…": the host's window of the customer's own columns. */
  readonly onColumns?: () => void
}

/** One row of the grid: a line of the draft, or one size (one person) of it. */
export interface DraftGridLine {
  /** The grid's own key of the row: the key it was typed under, else the line's id; a size's or a person's row adds its place. */
  readonly id: string
  readonly lineId: string
  /** The line has several sizes and this row stands for this one (every write of its size or pieces names it); else null. */
  readonly lineSize: string | null
  /** How many rows the line has (its price is one price for all of them). */
  readonly rowsOfLine: number
  /** A line by person: whose row this is (`place`: its number in the list, the name of somebody nobody named yet). */
  readonly person: { readonly id: string; readonly name: string; readonly place: number; readonly number: string | null } | null
  /** By person, and this reader may not read who they are: how many (one row for all of them); else null. */
  readonly peopleHidden: number | null
  /** Made to measure, and nobody filled in yet: the people it waits for, in their places. */
  readonly unnamed: readonly string[]
  readonly seq: number
  readonly catalogue: boolean
  /** The line's values in the customer's own columns: column id → value. */
  readonly ownValues: Readonly<Record<string, OwnValue['value']>>
  readonly product: { readonly id: string; readonly name: string; readonly code: string; readonly own: boolean | null } | null
  /** The customer's own words for the product (a line in words), else null. */
  readonly words: string | null
  /** FR-7: the line's OWN words (its description; `words` may say its garment type's words instead), and its garment type's code — so a
   *  copy of the row names the garment type, never its words as a description. Null: none (a catalogue line has neither). */
  readonly description: string | null
  readonly garmentType: string | null
  readonly kind: ProductType | null
  /** The factory's own name of the kind ("Suit tag"), where the read gives it. */
  readonly kindName: string | null
  readonly colour: { readonly id: string; readonly name: string } | null
  readonly colourText: string | null
  readonly colours: readonly { readonly id: string; readonly name: string }[]
  /** The line's material: the pick of its material choice, else the leather the server reads. */
  readonly material: string | null
  readonly size: string | null
  readonly pieces: number | null
  /** The product's sizes (empty: not known, or no product). */
  readonly offered: readonly string[]
  /** By person (made to measure, a roster): the sizes live in the people window. */
  readonly byPerson: boolean
  /** Made to measure, and nobody is filled in yet: its pieces are typed in the row (so many people), and it may still get a size. */
  readonly peopleOpen: boolean
  readonly sizing: Sizing | null
  readonly note: string | null
  /** The line's own delivery address, or the marker that it is hidden from this reader (N22); null: as the order; undefined: the server
   *  sends none to this reader. */
  readonly shipTo: LineShipToRead | null | undefined
  readonly shipToAddressId: string | null
  readonly choices: readonly DraftChoice[]
  readonly files: readonly GridFile[]
  /** Its files taken out: in its window under "Removed", never counted. */
  readonly removedFiles: readonly RemovedGridFile[]
  readonly picture: string | null
}

/** A file of the draft; `sheet`: a measurement sheet (body data: never a small picture by itself, its own ways in and out). */
export type GridFile = DraftFile & { readonly sheet?: boolean }
export type RemovedGridFile = NonNullable<DraftViewRequest['removedFiles']>[number]

/** The draft as the grid reads it: the price-free view (the money wall: prices come only from the host's `LinePrices`). */
export type DraftGridRequest = Pick<DraftViewRequest, 'lines' | 'customLines' | 'files' | 'removedFiles' | 'materials' | 'lineLayout' | 'ownColumns'>

/** The draft's live files, its sheets told apart. */
export function gridFilesOf(request: Pick<DraftGridRequest, 'files'>): GridFile[] {
  const files = draftFilesOf(request)
  return [...files.logos, ...files.references, ...files.sheets.map((file): GridFile => ({ ...file, sheet: true }))]
}
/** Its files taken out (a measurement sheet is never one: it goes for good). */
export const removedGridFilesOf = (request: Pick<DraftGridRequest, 'removedFiles'>): RemovedGridFile[] => (request.removedFiles ?? []).filter((file) => file.category !== 'MEASUREMENTS')

export function draftGridLinesOf(request: DraftGridRequest, styles: readonly ModelStyle[], locale: Locale): DraftGridLine[] {
  const all = gridFilesOf(request)
  const removed = removedGridFilesOf(request)
  const valuesOf = (lineId: string) => Object.fromEntries(Object.entries(request.ownColumns?.values[lineId] ?? {}).map(([columnId, value]) => [columnId, value.value]))
  const styleOf = new Map(styles.map((style) => [style.id, style]))
  type Base = Omit<DraftGridLine, 'id' | 'lineSize' | 'rowsOfLine' | 'person' | 'size' | 'pieces'>
  const out: DraftGridLine[] = []
  // FR-7 (R1 l.107 + found 4): the product's name as the page's list says it (the portal's list: in the reader's language), so a picked row
  // keeps the name it was picked by; the line's own (the API's base name) only when the list has none. The office's list says the same base
  // names as its lines: its rows do not change.
  const productOf = (style: { id: string; code: string; name: string } | null) => (style ? { id: style.id, name: styleOf.get(style.id)?.name.trim() || style.name.trim() || style.code, code: style.code, own: styleOf.get(style.id)?.ownLabel ?? null } : null)
  const typeOf = (word: string | null | undefined): ProductType | null => (word && (PRODUCT_TYPES as readonly string[]).includes(word) ? (word as ProductType) : null)
  /** A row per size; a line with one size, or none yet, is one row. */
  const perSize = (base: Base, key: string | null | undefined, sizes: readonly { size: string; quantity: number }[], pieces: number | null) => {
    if (sizes.length <= 1) out.push({ ...base, id: key ?? base.lineId, lineSize: null, rowsOfLine: 1, person: null, size: sizes[0]?.size ?? null, pieces: sizes[0]?.quantity ?? pieces })
    else sizes.forEach((entry, index) => out.push({ ...base, id: `${base.lineId}-${index}`, lineSize: entry.size, rowsOfLine: sizes.length, person: null, size: entry.size, pieces: entry.quantity }))
  }
  for (const line of linesInOrder(request.lines)) {
    const style = styleOf.get(line.style.id)
    const base: Base = {
      lineId: line.id,
      seq: line.seq,
      catalogue: true,
      ownValues: valuesOf(line.id),
      product: productOf(line.style),
      words: null,
      description: null,
      garmentType: null,
      kind: typeOf(style?.productType),
      kindName: style?.kindName ?? null,
      colour: line.colourway ? { id: line.colourway.id, name: line.colourway.name } : null,
      colourText: null,
      colours: line.colours.map((colour) => ({ id: colour.id, name: colour.name })),
      material: materialChoiceOf(line.choices)?.picked ?? line.leather?.name ?? null,
      offered: line.offered,
      byPerson: false,
      peopleOpen: false,
      sizing: line.sizing ?? null,
      note: line.note,
      shipTo: line.shipTo,
      shipToAddressId: line.shipToAddressId ?? null,
      choices: line.choices ?? [],
      files: all.filter((file) => file.lineId === line.id),
      removedFiles: removed.filter((file) => file.lineId === line.id),
      picture: line.picture?.small?.url ?? null,
      unnamed: [],
      peopleHidden: null,
    }
    perSize(base, line.key, line.sizes.filter((entry) => entry.quantity > 0), line.pieces > 0 ? line.pieces : null)
  }
  for (const line of linesInOrder(request.customLines ?? [])) {
    const garment = line.garmentType?.code ?? null
    const style = line.style ? styleOf.get(line.style.id) : undefined
    const base: Base = {
      lineId: line.id,
      seq: line.seq,
      catalogue: false,
      ownValues: valuesOf(line.id),
      product: productOf(line.style),
      words: line.description?.trim() || (line.garmentType?.words[locale] ?? null),
      description: line.description?.trim() || null,
      garmentType: garment,
      kind: typeOf(garment) ?? typeOf(style?.productType),
      kindName: style?.kindName ?? null,
      colour: line.colourway ? { id: line.colourway.id, name: line.colourway.name } : null,
      colourText: line.colourText,
      colours: (style?.colours ?? []).map((colour) => ({ id: colour.id, name: colour.name })),
      material: materialChoiceOf(line.choices)?.picked ?? line.leather?.name ?? null,
      offered: style?.sizes ?? [],
      byPerson: line.byPerson,
      peopleOpen: !line.peopleHidden && line.sizing === 'MADE_TO_MEASURE' && line.people.every(isOpenPerson),
      sizing: line.sizing ?? null,
      note: line.note,
      shipTo: line.shipTo,
      shipToAddressId: line.shipToAddressId ?? null,
      choices: line.choices ?? [],
      files: all.filter((file) => file.lineId === line.id),
      removedFiles: removed.filter((file) => file.lineId === line.id),
      picture: line.picture?.small?.url ?? null,
      unnamed: !line.peopleHidden && line.sizing === 'MADE_TO_MEASURE' && line.people.every(isOpenPerson) ? linesInOrder(line.people).map((person) => person.id) : [],
      peopleHidden: line.peopleHidden ? line.people.length : null,
    }
    if (base.peopleHidden !== null) perSize(base, line.key, [], line.pieces)
    else if (line.byPerson && line.people.length > 0 && !base.peopleOpen)
      linesInOrder(line.people).forEach((person, index) =>
        out.push({ ...base, id: line.people.length === 1 ? (line.key ?? line.id) : `${line.id}-${index}`, lineSize: null, rowsOfLine: line.people.length, person: { id: person.id, name: person.name, place: index + 1, number: person.number }, size: person.size, pieces: 1 }),
      )
    // "3" typed on a made-to-measure row: one row of 3, until somebody is filled in.
    else if (base.peopleOpen) perSize(base, line.key, [], line.people.length || line.pieces || null)
    else perSize(base, line.key, line.sizes, line.pieces > 0 ? line.pieces : line.quantity)
  }
  return out.sort((a, b) => a.seq - b.seq)
}

/** The product cell's face of a line (picture + name + kind, else Other + the words). */
export function productFaceOfLine(line: DraftGridLine | null): ProductFace {
  if (!line) return { kind: 'none' }
  if (line.product) return { kind: 'product', name: line.product.name, type: line.kind, kindName: line.kindName, own: line.product.own, picture: line.picture }
  if (line.words) return { kind: 'other', words: line.words, type: line.kind, picture: line.picture }
  return { kind: 'none' }
}

/**
 * The draft's files of a line as the files cell and its window read them: the live ones, then the ones taken out (Put back where the
 * server says so). What may be done with each is the server's word, `canChange`. A measurement sheet, and a file whose read says
 * nothing (an older answer), go by the draft's own route only: `own`, whether this reader may take such a one out now.
 */
export function cellFilesOf(line: Pick<DraftGridLine, 'files' | 'removedFiles'> | null, own: boolean): CellFile[] {
  return [
    ...(line?.files ?? []).map((file): CellFile => ({
      id: file.id,
      name: file.locked ? null : file.originalName,
      contentType: file.contentType,
      sizeBytes: file.sizeBytes,
      status: file.status,
      personal: file.sheet === true,
      canChange: byOwnRoute(file) ? { rename: false, replace: false, remove: own } : (file.canChange ?? null),
    })),
    ...(line?.removedFiles ?? []).map((file): CellFile => ({ id: file.id, name: file.name, contentType: file.contentType, sizeBytes: file.sizeBytes, status: file.status, removed: true, canChange: { remove: file.canPutBack === true } })),
  ]
}
/** A file only the draft's own route takes out: a measurement sheet, or one whose read says nothing of what may be done. */
const byOwnRoute = (file: GridFile): boolean => file.sheet === true || !file.canChange
/** Which route takes a file out: on a draft always its own (who saved it last moves with it); on a sent one the file's. */
export const takenOutBy = (file: GridFile, status: string): 'draft' | 'file' => (status === 'DRAFT' || byOwnRoute(file) ? 'draft' : 'file')

/** The materials a row may pick: its own choice's options, the ones the customer may have, the ones this order's other rows name. */
export function materialOptionsOf(line: DraftGridLine | null, offered: readonly string[], lines: readonly DraftGridLine[]): string[] {
  const out: string[] = []
  for (const word of [...(materialChoiceOf(line?.choices)?.options ?? []), ...offered, ...lines.flatMap((entry) => (entry.material ? [entry.material] : []))]) {
    const name = word.trim()
    if (name !== '' && !out.some((entry) => entry.toLowerCase() === name.toLowerCase())) out.push(name)
  }
  return out
}

/** What the Deliver-to cell says of a line's own address: its name, else its street. */
export const shipToWords = (address: LineShipTo): string => address.name?.trim() || address.line1

/** N22 (session 6): the line has its own address, hidden from this reader by the brand: its Deliver-to cell says "Hidden by …". */
export const isHiddenShipTo = (shipTo: LineShipToRead | null | undefined): boolean => isHiddenAddress(shipTo)
/** The line's own address as this reader may use it: a hidden one is none here (never copied, never sent back). */
export const shownShipTo = (shipTo: LineShipToRead | null | undefined): LineShipTo | null | undefined => (isHiddenAddress(shipTo) ? undefined : shipTo)
/** A line's own address in words for a window (Confirm: "goes to"); null: as the order, or hidden from this reader. */
export const shipToWordsOf = (shipTo: LineShipToRead | null | undefined): string | null => {
  const shown = shownShipTo(shipTo)
  return shown ? shipToWords(shown) : null
}

// ---- the Size list's and the Deliver-to list's own values -------------------------------------------------------------------------
/** "Made to measure" in the Size list. */
export const MTM_VALUE = 'MTM'
/** What "made to measure" is called in an Excel file, in either language. */
export const MTM_WORDS = 'made to measure·to measure·su misura·mtm'
/** "As the order" in the Deliver-to list. */
export const AS_ORDER = 'ORDER'
/** An address typed for this line only (the pick carries it). */
export const TYPED_ADDRESS = 'TYPED'
/** The topic a new Material choice gets (both doors read a material by it: `materialChoiceOf`). */
export const MATERIAL_TOPIC = 'Material'

/**
 * Taking rows out (the ticked ones, or one): one size of a line that keeps others leaves by the batch route (all of them in one write);
 * a line goes as a whole when all its sizes are taken, or when it is by person (its people are the line's): it is kept, "Put it back".
 * `rows`: how many rows of the grid go.
 */
export function takeOutOf(picked: readonly DraftGridLine[]): { readonly sizes: GridRowInput[]; readonly lines: string[]; readonly rows: number } {
  const byLine = new Map<string, DraftGridLine[]>()
  for (const line of picked) byLine.set(line.lineId, [...(byLine.get(line.lineId) ?? []), line])
  const sizes: GridRowInput[] = []
  const lines: string[] = []
  let rows = 0
  for (const [lineId, taken] of byLine) {
    const whole = taken[0]!.lineSize === null || taken.length === taken[0]!.rowsOfLine
    rows += whole ? taken[0]!.rowsOfLine : taken.length
    if (whole) lines.push(lineId)
    else for (const line of taken) sizes.push({ key: line.id, lineId, lineSize: line.lineSize!, size: null, pieces: null })
  }
  return { sizes, lines, rows }
}

/** What a row act's answer says where it was refused (the first refused row's words; `failed`: the call itself failed); null: it is done. */
export const refusedWordsOf = (verdicts: readonly RowVerdict[] | null, locale: Locale, failed: string): string | null => (verdicts === null ? failed : (verdicts.flatMap((verdict) => (verdict.ok ? [] : [verdict.words[locale]]))[0] ?? null))

// ---- one row's write -------------------------------------------------------------------------------------------------------------------
/** Why a row is not sent: the cell it is about and the words (a key of the grid's catalogue). */
export interface LocalRefusal {
  readonly cell: string
  readonly key: string
  readonly params?: Readonly<Record<string, string | number>>
}

export interface RowInputContext {
  readonly door: 'portal' | 'office'
  readonly own: readonly OwnColumn[]
  /** The materials the customer may have (names): the other options of a new Material choice. */
  readonly materials: readonly string[]
  /** The word for "another material" (a choice needs two options). */
  readonly otherMaterial: string
}

const wordsOf = (input: CellInput): string | null => (input.kind === 'words' ? input.text.trim() || null : input.kind === 'pick' ? input.value : input.kind === 'number' ? (input.value === null ? null : String(input.value)) : null)
/** An amount as the routes take it. */
const PRICE_TEXT = /^\d{1,12}(\.\d{1,6})?$/
const tooLong = (cell: string, words: string | null, max: number): LocalRefusal | null => (words !== null && words.length > max ? { cell, key: 'draft.tooLong', params: { max } } : null)

/** The line's choices with this material picked: its own Material choice, else a new one (2 to 6 options, the pick first). */
export function choicesWithMaterial(line: Pick<DraftGridLine, 'choices'> | null, material: string | null, others: readonly string[], otherWord: string): DraftChoice[] | null {
  const now = [...(line?.choices ?? [])]
  const choice = materialChoiceOf(now)
  if (material === null) return choice ? now.map((entry) => (entry === choice ? { ...entry, picked: null } : entry)) : now.length > 0 ? now : null
  const same = (word: string) => word.trim().toLowerCase() === material.toLowerCase()
  const known = choice?.options.find(same)
  if (choice && known !== undefined) return now.map((entry) => (entry === choice ? { ...entry, picked: known } : entry))
  const options = [material]
  for (const word of [...(choice?.options ?? []), ...others, otherWord]) if (options.length < CHOICE_LIMITS.optionsMax && word.trim() !== '' && !options.some((entry) => entry.toLowerCase() === word.trim().toLowerCase())) options.push(word.trim())
  const next: DraftChoice = { topic: choice?.topic ?? MATERIAL_TOPIC, options, picked: material }
  return choice ? now.map((entry) => (entry === choice ? next : entry)) : [...now, next]
}

/**
 * One row's write as the batch route's row (pure): only the cells that were typed. What the route's own shape would refuse for the WHOLE
 * call (pieces that are no number, words too long) is said here, in that row's cell; every other rule is the server's answer per row.
 */
export function inputOfWrite(write: RowWrite, line: (Pick<DraftGridLine, 'lineId' | 'lineSize' | 'choices'> & Partial<Pick<DraftGridLine, 'pieces'>>) | null, context: RowInputContext): { readonly row: GridRowInput } | { readonly refusal: LocalRefusal } {
  const cells = write.cells
  const row: GridRowInput = { key: write.key, ...(line ? { lineId: line.lineId } : {}) }

  const product = cells.product
  if (product?.kind === 'pick') Object.assign(row, { styleId: product.value, description: null, garmentType: null })
  else if (product) {
    const words = wordsOf(product)
    const long = tooLong('product', words, CUSTOM_LINE_LIMITS.description)
    if (long) return { refusal: long }
    Object.assign(row, { description: words, styleId: null, colourwayId: null, garmentType: null })
  }

  const colour = cells.colour
  if (colour?.kind === 'pick') Object.assign(row, { colourwayId: colour.value, colourText: null })
  else if (colour) {
    const words = wordsOf(colour)
    const long = tooLong('colour', words, CUSTOM_LINE_LIMITS.colourText)
    if (long) return { refusal: long }
    Object.assign(row, { colourText: words, colourwayId: null })
  }

  if (cells.material) {
    const words = wordsOf(cells.material)
    const long = tooLong('material', words, CHOICE_LIMITS.option)
    if (long) return { refusal: long }
    row.choices = choicesWithMaterial(line, words, context.materials, context.otherMaterial)
  }

  // Size and pieces: one size per row; a row of an old line with several sizes always names its own (`lineSize`).
  const size = cells.size
  const pieces = cells.pieces
  if ((size || pieces) && line?.lineSize != null) row.lineSize = line.lineSize
  if (size) {
    const words = wordsOf(size)
    if (size.kind === 'pick' && size.value === MTM_VALUE) Object.assign(row, { madeToMeasure: true, size: null, ...(!pieces && !line?.pieces ? { pieces: 1 } : {}) }) // one garment for one person; its pieces count its people, who stay
    else {
      const long = tooLong('size', words, ORDERING_LIMITS.size)
      if (long) return { refusal: long }
      row.size = words
    }
  }
  if (pieces) {
    const count = pieces.kind === 'number' ? pieces.value : pieces.kind === 'clear' ? null : Number.NaN
    if (count !== null && (!Number.isInteger(count) || count < 1 || count > CUSTOM_LINE_LIMITS.total)) return { refusal: { cell: 'pieces', key: 'draft.pieces', params: { max: CUSTOM_LINE_LIMITS.total } } }
    row.pieces = count
  }

  if (cells.note) {
    const words = wordsOf(cells.note)
    const long = tooLong('note', words, ORDERING_LIMITS.lineNote)
    if (long) return { refusal: long }
    row.note = words
  }

  const deliver = cells.deliver
  if (deliver?.kind === 'pick' && deliver.value === TYPED_ADDRESS) row.shipTo = deliver.data as LineShipTo
  else if (deliver?.kind === 'pick' && deliver.value !== AS_ORDER) row.shipToAddressId = deliver.value
  else if (deliver?.kind === 'words') return { refusal: { cell: 'deliver', key: 'draft.addressFromList' } }
  else if (deliver) Object.assign(row, { shipTo: null, shipToAddressId: null })

  const ownValues: { columnId: string; value: string | number | boolean | null }[] = []
  for (const column of context.own) {
    const cell = `own:${column.id}`
    const input = cells[cell]
    if (!input) continue
    if (input.kind === 'number' && input.value !== null && !Number.isFinite(input.value)) return { refusal: { cell, key: 'draft.number' } }
    if (input.kind === 'words' && (column.kind === 'YES_NO' || column.kind === 'CHOICE')) return { refusal: { cell, key: 'draft.fromList' } }
    const long = tooLong(cell, input.kind === 'words' ? input.text : null, OWN_COLUMN_LIMITS.text)
    if (long) return { refusal: long }
    ownValues.push({ columnId: column.id, value: input.kind === 'clear' ? null : input.kind === 'number' ? input.value : input.kind === 'pick' ? (column.kind === 'YES_NO' ? input.value === 'yes' : input.value) : input.text })
  }
  if (ownValues.length > 0) row.ownValues = ownValues

  // The customer's own price: the portal's door only (the office's route refuses it; its cell is read only).
  const price = cells['price:brand']
  if (price && context.door === 'portal') {
    const text = wordsOf(price)
    if (text !== null && !PRICE_TEXT.test(text)) return { refusal: { cell: 'price:brand', key: 'draft.price' } }
    row.brandUnitPrice = text
  }
  return { row }
}

// ---- a refused row: which cell it is about ---------------------------------------------------------------------------------------------
/** Every code of the route (the domain's GRID_ROW_CODES) on its cell; INVALID is read from its first issue. */
export const CELL_OF_CODE: Readonly<Record<Exclude<GridRowCode, 'INVALID' | 'COLUMN_NOT_FOUND'>, string>> = Object.freeze({
  SIZE_NEEDS_PIECES: 'pieces',
  MTM_PIECES: 'size',
  PIECES_NEED_SIZE: 'size',
  NOT_MTM: 'size',
  NAME_THE_SIZE: 'size',
  MTM_CLOSED: 'size',
  KIND_CHANGE: 'size',
  SIZE_TWICE: 'size',
  ADDRESS_NOT_FOUND: 'deliver',
  NOT_FROM_CATALOGUE: 'product',
  LINE_NOT_FOUND: 'product',
  LINE_TAKEN_OUT: 'product',
  KEY_REPEATED: 'product',
  LINES_FULL: 'product',
  // The number of people typed on a made-to-measure row (session 2 PR 4).
  PEOPLE_NAMED: 'pieces',
  PEOPLE_NAMED_SENT: 'pieces',
  PEOPLE_FULL: 'pieces',
})

/** The part of the row an issue's path names (`body/rows/3/ownValues/0/value`) as the grid's cell; null: none of them. */
export function cellOfIssue(path: string, row: Pick<GridRowInput, 'ownValues'>): string | null {
  const parts = path.split('/').slice(path.startsWith('body/rows/') ? 3 : 1)
  const name = parts[0]
  if (name === 'ownValues') {
    const value = row.ownValues?.[Number(parts[1])]
    return value ? `own:${value.columnId}` : null
  }
  const cells: Readonly<Record<string, string>> = { size: 'size', sizes: 'size', lineSize: 'size', pieces: 'pieces', quantity: 'pieces', note: 'note', shipTo: 'deliver', shipToAddressId: 'deliver', choices: 'material', colourwayId: 'colour', colourText: 'colour', styleId: 'product', description: 'product', garmentType: 'product', brandUnitPrice: 'price:brand' }
  return (name && cells[name]) ?? null
}

/** Where a row of "Still open" and the foot's "Show me" take you: the field's cell. */
export const CELL_OF_FIELD: Readonly<Record<StillOpenField, string>> = Object.freeze({ model: 'product', material: 'material', sizes: 'size', pieces: 'pieces', colour: 'colour', price: 'price:factory' })

/**
 * What holds Send, on the cells of its lines (every row of a line with several sizes). MONEY WALL: a price's hold has no cell for a person
 * without the price right (no word of it in another cell either).
 */
export const marksOf = (holds: readonly LineHold[], lines: readonly DraftGridLine[], prices: boolean): CellMark[] =>
  holds.flatMap((hold) => (hold.field === 'price' && !prices ? [] : lines.filter((line) => line.lineId === hold.lineId).map((line) => ({ key: line.id, cell: CELL_OF_FIELD[hold.field], words: hold.words }))))

/** The refusals that only wait for the row's next cell: a size for its pieces, pieces for their size. */
const WAITS_FOR_NEXT: ReadonlySet<string> = new Set<GridRowCode>(['SIZE_NEEDS_PIECES', 'PIECES_NEED_SIZE'])

/** The cell a refused row's words stand in: the one it is about, else Product. */
export function cellOfVerdict(verdict: Extract<RowVerdict, { ok: false }>, row: Pick<GridRowInput, 'ownValues'>): string {
  for (const issue of verdict.issues) {
    const cell = cellOfIssue(issue.path, row)
    if (cell) return cell
  }
  return (CELL_OF_CODE as Readonly<Record<string, string>>)[verdict.code] ?? 'product'
}

/** A grid that only shows a draft (a design case, a reader): nothing is written. */
export const shownGridOf = (request: DraftGridRequest | null) => ({ request, saveRows: () => Promise.resolve(null), addresses: [], customer: null })

// ---- THE seam ------------------------------------------------------------------------------------------------------------------------------
/** The host's door to the batch route: the rows of one call, each one's answer (null: the call itself failed, the host says why). */
export type SaveGridRows = (rows: readonly GridRowInput[], lineLayout?: LineLayout | null) => Promise<readonly RowVerdict[] | null>

/**
 * THE seam: the grid's rows through the batch route — one call for a typed cell, one for a paste (a bigger paste in calls of 200 rows) —
 * and one result per row, in the grid's order. A row the grid itself refuses never stops the others.
 */
export async function writeDraftRows(writes: readonly RowWrite[], context: RowInputContext & { readonly lines: readonly DraftGridLine[]; readonly save: SaveGridRows; readonly locale: Locale; readonly words: (key: string, params?: Record<string, string | number>) => string }): Promise<RowResult[]> {
  const results = new Map<string, RowResult>()
  const asked: GridRowInput[] = []
  for (const write of writes) {
    const made = inputOfWrite(write, context.lines.find((line) => line.id === write.key) ?? null, context)
    if ('refusal' in made) results.set(write.key, { key: write.key, ok: false, cell: made.refusal.cell, words: context.words(made.refusal.key, made.refusal.params as Record<string, string | number> | undefined) })
    else asked.push(made.row)
  }
  for (let at = 0; at < asked.length; at += GRID_LIMITS.rowsPerWrite) {
    const rows = asked.slice(at, at + GRID_LIMITS.rowsPerWrite)
    const verdicts = await context.save(rows)
    rows.forEach((row) => {
      const verdict = verdicts?.find((entry) => entry.key === row.key)
      if (!verdict) results.set(row.key, { key: row.key, ok: false, cell: null, words: context.words('draft.notSaved') })
      else if (verdict.ok) results.set(row.key, { key: row.key, ok: true })
      else results.set(row.key, { key: row.key, ok: false, cell: cellOfVerdict(verdict, row), words: verdict.words[context.locale], ...(WAITS_FOR_NEXT.has(verdict.code) ? { waits: true } : {}) })
    })
  }
  return writes.map((write) => results.get(write.key)!)
}

/**
 * How ⌘D (Copy row) copies a row:
 *   line    the draft's own route copies the whole line at the end — its kind, product, words, garment type, colours, sizes, choices,
 *           note, the price it was shown, by person, its own values; never its people (personal data), its files or its address;
 *   row     the row as a new one through the batch route (`copyOfRow`): one size of a line with several, any row of a sent order (the
 *           sent order has no copy route);
 *   people  refused in words: a sent order's line by person keeps its people with them.
 * FR-7 (fix round 2026-12-21, R2 #18; the hard review P2 § 5 R2-18): a person's row of a roster (by person, not made to measure) shows
 * that person's size, and the line's copy has no people, so the copy lost the size. It is copied as the ROW: its size and its piece, the
 * rest as the line's copy says it (`copyOfRow`), never the person. A line by person holds no size rows of its own (its people are its
 * sizes; the accept reads size rows first), so the domain's own row rule makes the copy a line in that size, not by person. A made-to-
 * measure row keeps the line's copy, still made to measure: made to measure has no size of its own (MTM_PIECES), its people's base sizes
 * stay with them.
 */
export function copyWayOf(line: Pick<DraftGridLine, 'lineSize' | 'byPerson' | 'peopleOpen' | 'person' | 'size' | 'sizing'>, sent: boolean): 'line' | 'row' | 'people' {
  if (sent && line.byPerson && !line.peopleOpen) return 'people'
  if (line.lineSize !== null || sent) return 'row'
  if (line.byPerson && line.person !== null && line.size !== null && line.sizing !== 'MADE_TO_MEASURE') return 'row'
  return 'line'
}

/**
 * A row copied as a new one (⌘D: "the next size"): one size of a line with several, a person's row of a roster, a sent order's row — with
 * everything the row says. FR-7: its garment type as itself (its words are never sent back as a description); never a person.
 */
export function copyOfRow(line: DraftGridLine, key: string, context: { readonly door: 'portal' | 'office'; readonly price: string | null }): GridRowInput {
  const own = Object.entries(line.ownValues).flatMap(([columnId, value]) => (value === null ? [] : [{ columnId, value }]))
  return {
    key,
    ...(line.product ? { styleId: line.product.id } : {}),
    ...(line.colour ? { colourwayId: line.colour.id } : line.colourText ? { colourText: line.colourText } : {}),
    ...(line.catalogue || !line.description ? {} : { description: line.description }),
    ...(line.catalogue || !line.garmentType ? {} : { garmentType: line.garmentType }),
    ...(line.sizing === 'MADE_TO_MEASURE' ? { madeToMeasure: true } : line.size !== null ? { size: line.size } : {}),
    ...(line.pieces !== null ? { pieces: line.pieces } : {}),
    ...(line.note ? { note: line.note } : {}),
    ...(line.choices.length > 0 ? { choices: [...line.choices] } : {}),
    ...(line.shipTo && !isHiddenAddress(line.shipTo) ? { shipTo: line.shipTo } : {}), // N22: a hidden address is never sent back
    ...(own.length > 0 ? { ownValues: own } : {}),
    ...(context.door === 'portal' && context.price !== null ? { brandUnitPrice: context.price } : {}),
  }
}

// ---- the factory's price (O2): the office types it, through its own route -----------------------------------------------------------------
export const FACTORY_PRICE = 'price:factory'
/** The host's door to that route: our price of one line (null: none of ours, back to the agreed one). Why it was not saved, in words; null: it was. */
export type SaveFactoryPrice = (lineId: string, price: string | null) => Promise<string | null>

/**
 * A write with our price in it: the rows first (a new one is a line then), then each line's price. A price has no line of its own to go on:
 * typed in an empty row it waits for the row's product. `save`: the rows' own write; `lineOf`: the line a row is now.
 */
export async function writeWithFactoryPrices(
  writes: readonly RowWrite[],
  door: { readonly save: (rows: readonly RowWrite[]) => Promise<readonly RowResult[]>; readonly lineOf: (key: string) => string | null; readonly price: SaveFactoryPrice; readonly words: (key: string) => string },
): Promise<RowResult[]> {
  const rows = writes.flatMap(({ key, cells }) => {
    const { [FACTORY_PRICE]: _price, ...others } = cells
    return Object.keys(others).length > 0 ? [{ key, cells: others }] : []
  })
  const results = new Map((rows.length > 0 ? await door.save(rows) : []).map((result) => [result.key, result]))
  for (const { key, cells } of writes) {
    const input = cells[FACTORY_PRICE]
    if (!input || results.get(key)?.ok === false) continue
    const refused = (words: string, waits = false): RowResult => ({ key, ok: false, cell: FACTORY_PRICE, words, ...(waits ? { waits: true } : {}) })
    const price = input.kind === 'number' && input.value !== null ? String(input.value) : null
    if (price !== null && !PRICE_TEXT.test(price)) results.set(key, refused(door.words('draft.price')))
    else {
      const lineId = door.lineOf(key)
      const why = lineId ? await door.price(lineId, price) : null
      results.set(key, !lineId ? refused(door.words('draft.priceNeedsLine'), true) : why !== null ? refused(why) : { key, ok: true })
    }
  }
  return writes.flatMap((write) => results.get(write.key) ?? [])
}

/**
 * One size of a line with several, taken out: no line goes, so the server lists nothing to put back. The page keeps what the row said; "Put
 * it back" makes it a row of its own (one size per row). `saved`: the rows the server took out.
 */
export interface SizeOut {
  readonly lineId: string
  readonly words: string
  readonly row: GridRowInput
}
export const sizesOutOf = (picked: readonly DraftGridLine[], saved: readonly string[], mint: () => string, context: { readonly door: 'portal' | 'office'; readonly priceOf: (line: DraftGridLine) => string | null }): SizeOut[] =>
  picked.flatMap((line) => (saved.includes(line.id) ? [{ lineId: line.lineId, words: [line.product?.name ?? line.words, sized(line.size)].filter(Boolean).join(' · '), row: copyOfRow(line, mint(), { door: context.door, price: context.priceOf(line) }) }] : []))

// ---- the columns' layout, kept on the draft (D4) ------------------------------------------------------------------------------------------
/** The server's column keys are plain words: the four price columns' ids there. */
const SERVER_KEY: Readonly<Record<string, string>> = Object.freeze({ 'price:brand': 'priceBrand', 'price:same': 'priceSame', 'price:factory': 'priceFactory', 'price:total': 'priceTotal' })
const GRID_KEY = Object.fromEntries(Object.entries(SERVER_KEY).map(([id, key]) => [key, id]))
const toServer = (id: string): string => SERVER_KEY[id] ?? id
const toGrid = (key: string): string => GRID_KEY[key] ?? key

/** The draft's layout as the grid's. The server leaves out an empty part: a layout without `hidden` hides nothing; none: as they start. */
export function layoutOfDraft(layout: LineLayout | null | undefined): GridLayout {
  if (!layout) return { hidden: null, order: [], labels: {} }
  return { hidden: (layout.hidden ?? []).map(toGrid), order: (layout.order ?? []).map(toGrid), labels: Object.fromEntries(Object.entries(layout.labels ?? {}).map(([key, label]) => [toGrid(key), label])) }
}

/** The grid's layout as the route takes it; as the columns start: null (cleared). */
export function layoutForDraft(layout: GridLayout): LineLayout | null {
  const labels = Object.entries(layout.labels).map(([id, label]) => [toServer(id), label.trim().slice(0, LAYOUT_LIMITS.label).trim()] as const)
  const named = Object.fromEntries(labels.filter(([, label]) => label !== ''))
  if (layout.hidden === null && layout.order.length === 0 && Object.keys(named).length === 0) return null
  const keys = (ids: readonly string[]) => [...new Set(ids.map(toServer))].slice(0, LAYOUT_LIMITS.keys)
  return { hidden: keys(layout.hidden ?? []), order: keys(layout.order), labels: named }
}

/** Where our price of a line comes from, in words: agreed, typed for this order, or the price list by its name; null: no price, or it is not told. */
export function priceFromWords(price: LinePrices['byLine'][string] | undefined, t: (key: string) => string): string | null {
  if (!price?.list) return null
  if (price.source === 'AGREED') return t('price.agreed')
  if (price.source === 'HAND') return t('price.hand')
  if (price.source === 'LIST') return price.listName ?? t('price.fromList')
  return null
}
