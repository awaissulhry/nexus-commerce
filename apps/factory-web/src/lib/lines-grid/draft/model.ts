import type { CustomLineFields, DraftChoice, DraftFile, DraftRecord, Sizing } from '../../order-draft/schema'
import { draftFilesOf, linesInOrder, type DraftViewRequest } from '../../order-draft/model'
import type { LineRow, ModelStyle } from '../../order-lines/model'
import type { OwnColumn } from '../../order-lines/schema'
import type { CellFile } from '../../files-cell/model'
import { PRODUCT_TYPES, type ProductFace, type ProductType } from '../../product-cell/model'
import type { CellInput, RowResult, RowWrite } from '../model'

/**
 * Session 2 PR 2 — the draft's lines in the ONE grid (both doors: the portal's New order window, the office's draft page): one grid row
 * per line of the draft (a catalogue line or one in the customer's words), and THE write seam `writeRows` — today it runs the draft's
 * own single-row writes in order (`DraftGridDoor.writeRow`, the hosts' `writeRow`); PR 1's batch route (`PUT …/rows`) plugs in here and
 * answers one result per row the same way.
 */

/** One row of the grid: a line of the draft, as the old table's row (material, sizes, own values) and the request's own facts. */
export interface DraftGridLine {
  readonly id: string
  readonly seq: number
  /** A catalogue line (its product is fixed; its sizes are the product's). */
  readonly catalogue: boolean
  readonly row: LineRow
  readonly product: { readonly id: string; readonly name: string; readonly code: string; readonly own: boolean | null } | null
  /** The customer's own words for the product (a line in words), else null. */
  readonly words: string | null
  /** The kind (a new design's garment type) when the factory knows it. */
  readonly kind: ProductType | null
  readonly colourText: string | null
  readonly sizes: readonly { readonly size: string; readonly quantity: number }[]
  /** The product's sizes (a catalogue line). */
  readonly offered: readonly string[]
  readonly pieces: number | null
  /** By person (made to measure, a roster): the sizes live in the people window. */
  readonly byPerson: boolean
  readonly sizing: Sizing | null
  /** The line's open options ("Leather: Cowhide · Kangaroo"); a Material pick of the list is one of them. */
  readonly choices: readonly DraftChoice[]
  readonly files: readonly DraftFile[]
  readonly picture: string | null
}

/** The draft as the grid reads it: the price-free view (the money wall: prices come only from the host's `LinePrices`). */
export type DraftGridRequest = Pick<DraftViewRequest, 'lines' | 'customLines' | 'files'>

export function draftGridLinesOf(request: DraftGridRequest, rows: readonly LineRow[], styles: readonly ModelStyle[]): DraftGridLine[] {
  const files = draftFilesOf(request)
  const all = [...files.logos, ...files.references, ...files.sheets]
  const rowOf = new Map(rows.map((row) => [row.id, row]))
  const ownOf = (styleId: string): boolean | null => styles.find((style) => style.id === styleId)?.ownLabel ?? null
  const out: DraftGridLine[] = []
  for (const line of linesInOrder(request.lines)) {
    const row = rowOf.get(line.id)
    if (!row) continue
    const sizes = line.sizes.filter((entry) => entry.quantity > 0).map((entry) => ({ size: entry.size, quantity: entry.quantity }))
    out.push({ id: line.id, seq: line.seq, catalogue: true, row, product: { id: line.style.id, name: line.style.name.trim() || line.style.code, code: line.style.code, own: ownOf(line.style.id) }, words: null, kind: null, colourText: null, sizes, offered: line.offered, pieces: line.pieces > 0 ? line.pieces : null, byPerson: false, sizing: line.sizing ?? null, choices: line.choices ?? [], files: all.filter((file) => file.lineId === line.id), picture: row.picture?.url ?? null })
  }
  for (const line of linesInOrder(request.customLines ?? [])) {
    const row = rowOf.get(line.id)
    if (!row) continue
    const garment = line.garmentType?.code ?? null
    const kind = garment && (PRODUCT_TYPES as readonly string[]).includes(garment) ? (garment as ProductType) : null
    out.push({
      id: line.id,
      seq: line.seq,
      catalogue: false,
      row,
      product: line.style ? { id: line.style.id, name: line.style.name.trim() || line.style.code, code: line.style.code, own: ownOf(line.style.id) } : null,
      words: line.description?.trim() || (garment ? (row.model.words ?? null) : null),
      kind,
      colourText: line.colourText,
      sizes: line.sizes.map((entry) => ({ size: entry.size, quantity: entry.quantity })),
      offered: [],
      pieces: line.pieces > 0 ? line.pieces : line.quantity,
      byPerson: line.byPerson,
      sizing: line.sizing ?? null,
      choices: line.choices ?? [],
      files: all.filter((file) => file.lineId === line.id),
      picture: row.picture?.url ?? null,
    })
  }
  return out.sort((a, b) => a.seq - b.seq)
}

/** The product cell's face of a line (picture + name + kind, else Other + the words). */
export function productFaceOfLine(line: DraftGridLine | null): ProductFace {
  if (!line) return { kind: 'none' }
  if (line.product) return { kind: 'product', name: line.product.name, type: line.kind, own: line.product.own, picture: line.picture }
  if (line.words) return { kind: 'other', words: line.words, type: line.kind, picture: line.picture }
  return { kind: 'none' }
}

/** The line's one size ("48", "54 long"); null: none, or several (then the sizes window holds them — `sizeRunOf`). */
export const sizeOf = (line: DraftGridLine | null): string | null => (line && line.sizes.length === 1 ? line.sizes[0]!.size : null)
export const severalSizes = (line: DraftGridLine | null): boolean => !!line && (line.sizes.length > 1 || line.byPerson)

/** The draft's files of a line as the files cell reads them (the draft's own route takes a file out; nothing else changes yet). */
export function cellFilesOf(line: DraftGridLine | null, mayRemove: boolean): CellFile[] {
  return (line?.files ?? []).map((file) => ({ id: file.id, name: file.locked ? null : file.originalName, contentType: file.contentType, sizeBytes: file.sizeBytes, status: file.status, canChange: { rename: false, replace: false, remove: mayRemove } }))
}

/** "Made to measure" in the Size list (the line's sizing). */
export const MTM_VALUE = 'MTM'
export const PIECES_MAX = 100_000

export interface DraftGridDoor {
  /** Today's single-row write (null: a new line in the customer's words) — the draft as written, else null (the host said why). */
  readonly writeRow: (rowId: string | null, fields: CustomLineFields) => Promise<DraftRecord | null>
  readonly onOwnValue?: (rowId: string, columnId: string, value: string | number | boolean | null, version: number | null) => void
  readonly onPrice?: (rowId: string, text: string) => void
}

/** What one row's write does: the line's fields (one write) and what follows once the line exists (own values, price, a material pick). */
export interface RowPlan {
  readonly fields: CustomLineFields | null
  readonly after: readonly ((lineId: string) => void)[]
  /** Why nothing is written (a message key and its values), else null. */
  readonly refusal: { readonly key: string; readonly params?: Record<string, string | number> } | null
}

const textOf = (input: CellInput): string | null => (input.kind === 'words' ? input.text.trim() || null : input.kind === 'pick' ? input.value : input.kind === 'number' ? (input.value === null ? null : String(input.value)) : null)

/** One row's write as the draft's fields (pure): product, colour, size and pieces together, then the own values and the price. */
export function planOfWrite(write: RowWrite, line: DraftGridLine | null, door: Pick<DraftGridDoor, 'onOwnValue' | 'onPrice'>, own: readonly OwnColumn[]): RowPlan {
  const fields: CustomLineFields = {}
  const after: ((lineId: string) => void)[] = []
  const cells = write.cells
  const catalogue = line?.catalogue === true

  const product = cells.product
  if (product && !catalogue) {
    if (product.kind === 'pick') Object.assign(fields, { styleId: product.value, garmentType: null })
    else if (product.kind === 'words') Object.assign(fields, { description: product.text, styleId: null, colourwayId: null, garmentType: null })
    else if (product.kind === 'clear') Object.assign(fields, { description: null, styleId: null, colourwayId: null, garmentType: null })
  }

  const colour = cells.colour
  if (colour) {
    const how = line?.row.material.how ?? 'NONE'
    const topic = line?.row.material.topic ?? null
    const picked = (value: string | null): DraftChoice[] => (line?.choices ?? []).map((choice) => (choice.topic === topic ? { ...choice, picked: value } : choice))
    if (colour.kind === 'pick' && how === 'CHOICE') fields.choices = picked(colour.value)
    else if (colour.kind === 'pick') fields.colourwayId = colour.value
    else if (colour.kind === 'words' && catalogue) return { fields: null, after: [], refusal: { key: 'draft.catalogueColour' } }
    else if (colour.kind === 'words') Object.assign(fields, { colourText: colour.text, colourwayId: null })
    else if (colour.kind === 'clear' && !catalogue) Object.assign(fields, { colourText: null, colourwayId: null })
    else if (colour.kind === 'clear' && how === 'CHOICE') fields.choices = picked(null)
  }

  // Size and pieces go together: one size per row, its pieces beside it.
  const sizeCell = cells.size
  const piecesCell = cells.pieces
  if (sizeCell || piecesCell) {
    if (line && severalSizes(line)) return { fields: null, after: [], refusal: { key: 'draft.severalSizes' } }
    let size = sizeOf(line)
    let pieces = line?.pieces ?? null
    if (sizeCell) {
      const typed = textOf(sizeCell)
      if (typed === MTM_VALUE && !catalogue) fields.sizing = 'MADE_TO_MEASURE'
      else size = typed
    }
    if (piecesCell) {
      const count = piecesCell.kind === 'number' ? piecesCell.value : piecesCell.kind === 'clear' ? null : Number.NaN
      if (count !== null && (!Number.isInteger(count) || count < 1 || count > PIECES_MAX)) return { fields: null, after: [], refusal: { key: 'draft.pieces', params: { max: PIECES_MAX } } }
      pieces = count
    }
    if (fields.sizing !== 'MADE_TO_MEASURE') {
      if (catalogue) {
        const only = size ?? (line && line.offered.length === 1 ? line.offered[0]! : null)
        if (only === null) {
          if (piecesCell) return { fields: null, after: [], refusal: { key: 'draft.sizeFirst' } }
        } else if (line && !line.offered.includes(only)) return { fields: null, after: [], refusal: { key: 'draft.notOffered', params: { size: only, sizes: line.offered.join(' · ') } } }
        else fields.sizes = pieces === null ? [] : [{ size: only, quantity: pieces }]
      } else {
        if (line?.sizing === 'MADE_TO_MEASURE' && sizeCell) fields.sizing = 'STANDARD'
        Object.assign(fields, { byPerson: false, quantity: pieces, sizes: size ? [{ size, quantity: pieces ?? 1 }] : [] })
      }
    }
  }

  for (const column of own) {
    const input = cells[`own:${column.id}`]
    if (!input) continue
    const value = input.kind === 'clear' ? null : input.kind === 'number' ? input.value : input.kind === 'pick' ? (column.kind === 'YES_NO' ? input.value === 'yes' : input.value) : input.text
    const version = line?.row.ownVersions[column.id] ?? null
    after.push((lineId) => door.onOwnValue?.(lineId, column.id, value, version))
  }
  const price = cells['price:brand']
  if (price?.kind === 'number' && price.value !== null && (!Number.isFinite(price.value) || price.value < 0)) return { fields: null, after: [], refusal: { key: 'draft.price' } }
  if (price) {
    const text = price.kind === 'number' ? (price.value === null ? '' : String(price.value)) : price.kind === 'words' ? price.text : ''
    after.push((lineId) => door.onPrice?.(lineId, text))
  }
  return { fields: Object.keys(fields).length > 0 ? fields : null, after, refusal: null }
}

/** The line a write made: the custom line that was not there before (the newest one). */
export function newLineOf(before: ReadonlySet<string>, record: DraftRecord): string | null {
  const fresh = (record.request.customLines ?? []).filter((line) => !before.has(line.id)).sort((a, b) => b.seq - a.seq)
  return fresh[0]?.id ?? null
}

/**
 * THE seam: the grid's rows written in order, one result per row. Today: the draft's single-row writes (a new row first makes its line,
 * then its own values and price follow on it). PR 1's batch route replaces the loop with ONE `PUT …/rows` call answering the same
 * `RowResult[]` (client row key → ok + line id, or the refusal's words).
 */
export async function writeDraftRows(writes: readonly RowWrite[], context: { readonly lines: readonly DraftGridLine[]; readonly customIds: () => ReadonlySet<string>; readonly door: DraftGridDoor; readonly own: readonly OwnColumn[]; readonly words: (key: string, params?: Record<string, string | number>) => string; readonly onRow?: (result: RowResult) => void }): Promise<RowResult[]> {
  const results: RowResult[] = []
  const answer = (result: RowResult) => {
    results.push(result)
    context.onRow?.(result)
  }
  // The custom lines known before each new row's write (the host's read may lag behind this loop: the lines made here count too).
  const seen = new Set(context.customIds())
  for (const write of writes) {
    const line = write.lineId ? (context.lines.find((entry) => entry.id === write.lineId) ?? null) : null
    const plan = planOfWrite(write, line, context.door, context.own)
    if (plan.refusal) {
      answer({ key: write.key, ok: false, words: context.words(plan.refusal.key, plan.refusal.params) })
      continue
    }
    let lineId = write.lineId
    if (lineId === null) {
      const record = await context.door.writeRow(null, plan.fields ?? {})
      lineId = record ? newLineOf(seen, record) : null
      for (const line of record?.request.customLines ?? []) seen.add(line.id)
      if (lineId === null) {
        answer({ key: write.key, ok: false, words: context.words('draft.notSaved') })
        continue
      }
    } else if (plan.fields) {
      const record = await context.door.writeRow(lineId, plan.fields)
      if (!record) {
        answer({ key: write.key, ok: false, words: context.words('draft.notSaved') })
        continue
      }
    }
    answer({ key: write.key, ok: true, lineId })
    for (const next of plan.after) next(lineId)
  }
  return results
}
