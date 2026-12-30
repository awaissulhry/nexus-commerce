import { saidAlways, inWords, type Issue } from '../../core/errors'

/**
 * owr-s4-7s step 2 (round 38, design order-workflow-2026-11-25 techpack.js TECH_HOW, TECH_PLACES, the logo rows and their gaps):
 * the tech pack's "Logos and artwork", pure. A row is the PRODUCT's (StyleArtwork, BASE wave 1): what it is, where on the garment,
 * its size in millimetres, how it is put on, its colour reference. Rows change at any time, also on a released revision (R72 a);
 * a row is taken out and kept, never deleted; at most 12 rows are in. The letters A, B … follow the order of the rows in (a row
 * taken out takes no letter). A row with no name, no place or no size is a GAP the tab and the PDF say ("Logo B (Number plate)
 * has no place and no size"), never refused.
 */

export const ARTWORK_METHODS = ['PRINT', 'PATCH', 'EMBROIDERY'] as const
export type ArtworkMethod = (typeof ARTWORK_METHODS)[number]
export const ARTWORK_VIEWS = ['FRONT', 'BACK'] as const
export type ArtworkView = (typeof ARTWORK_VIEWS)[number]

export const ARTWORK_LIMITS = Object.freeze({ rows: 12, name: 60, colour: 40, mmMin: 1, mmMax: 2000 })

/** How a logo is put on, in the design's words (TECH_HOW). */
export const METHOD_WORDS: Readonly<Record<ArtworkMethod, string>> = Object.freeze({ PRINT: 'Print', PATCH: 'Patch', EMBROIDERY: 'Embroidery' })

export interface ArtworkPlace {
  readonly key: string
  readonly words: string
  readonly view: ArtworkView
  /** Across and down the picture, in percent (one decimal). */
  readonly x: number
  readonly y: number
}

/** The design's P(): the drawing's 120 × 160 grid as percent of the picture, one decimal. */
const P = (key: string, words: string, view: 'front' | 'back', x: number, y: number): ArtworkPlace => ({
  key,
  words,
  view: view === 'front' ? 'FRONT' : 'BACK',
  x: Math.round((x / 1.2) * 10) / 10,
  y: Math.round((y / 1.6) * 10) / 10,
})
const body = (cy: number, sy: number, sx: number, by: number): ArtworkPlace[] => [
  P('chestL', 'Left chest', 'front', 74, cy),
  P('chestR', 'Right chest', 'front', 46, cy),
  P('chestC', 'Chest, centre', 'front', 60, cy + 8),
  P('sleeveL', 'Left sleeve', 'front', 120 - sx, sy),
  P('sleeveR', 'Right sleeve', 'front', sx, sy),
  P('backT', 'Back, top', 'back', 60, by),
  P('backC', 'Back, centre', 'back', 60, by + 46),
]

/** The places of a logo per kind of garment (TECH_PLACES); left and right are the wearer's. */
export const ARTWORK_PLACES: Readonly<Record<'suit' | 'jacket' | 'gloves' | 'hoodie' | 'tee' | 'part', readonly ArtworkPlace[]>> = Object.freeze({
  suit: [
    P('chestL', 'Left chest', 'front', 73, 36),
    P('chestR', 'Right chest', 'front', 47, 36),
    P('chestC', 'Chest, centre', 'front', 60, 62),
    P('collar', 'Collar', 'front', 60, 13),
    P('sleeveL', 'Left sleeve', 'front', 97, 56),
    P('sleeveR', 'Right sleeve', 'front', 23, 56),
    P('legL', 'Left leg', 'front', 75, 106),
    P('legR', 'Right leg', 'front', 45, 106),
    P('backT', 'Back, top', 'back', 60, 30),
    P('backC', 'Back, centre', 'back', 60, 66),
    P('seat', 'Seat', 'back', 60, 92),
  ],
  jacket: [...body(56, 78, 20, 48), P('collar', 'Collar', 'front', 60, 27)],
  hoodie: body(56, 78, 20, 48),
  tee: body(56, 52, 17, 50),
  gloves: [P('handL', 'Back of the left hand', 'front', 89, 86), P('handR', 'Back of the right hand', 'front', 31, 86), P('cuffL', 'Left cuff', 'front', 92, 113), P('cuffR', 'Right cuff', 'front', 28, 113)],
  part: [P('face', 'Wear face', 'front', 60, 100), P('under', 'Back face', 'back', 60, 81)],
})

/** The places of a product's type: SUIT, JACKET, GLOVES their own; every other type the design's fallback, the jacket list (S4 lead Q4). */
export function placesOf(productType: string): readonly ArtworkPlace[] {
  if (productType === 'SUIT') return ARTWORK_PLACES.suit
  if (productType === 'GLOVES') return ARTWORK_PLACES.gloves
  return ARTWORK_PLACES.jacket
}

export const placeOf = (productType: string, key: string | null): ArtworkPlace | null => (key === null ? null : (placesOf(productType).find((place) => place.key === key) ?? null))

/** A row as the rules read it. */
export interface ArtworkFacts {
  readonly id: string
  readonly seq: number
  readonly createdAt: string
  readonly name: string | null
  readonly place: string | null
  readonly widthMm: number | null
  readonly heightMm: number | null
  readonly method: ArtworkMethod
  readonly colourReference: string | null
  readonly takenOutAt: string | null
}

/** The letter of the n-th row in (0 → A). */
export const letterOf = (index: number): string => String.fromCharCode(65 + index)

/** The rows in, in their order (seq, then the oldest first, then the id). */
export function rowsIn<Row extends Pick<ArtworkFacts, 'id' | 'seq' | 'createdAt' | 'takenOutAt'>>(rows: readonly Row[]): Row[] {
  return rows.filter((row) => row.takenOutAt === null).sort((a, b) => a.seq - b.seq || (a.createdAt < b.createdAt ? -1 : a.createdAt > b.createdAt ? 1 : a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
}

/** What a row lacks, in the design's words: "Logo B (Number plate) has no place and no size"; empty: nothing. */
export function artworkGaps(letter: string, row: Pick<ArtworkFacts, 'name' | 'widthMm' | 'heightMm'>, place: ArtworkPlace | null): string[] {
  const lacks = [row.name === null || row.name.trim() === '' ? 'no name' : '', place === null ? 'no place' : '', row.widthMm !== null && row.heightMm !== null ? '' : 'no size'].filter((word) => word !== '')
  return lacks.length === 0 ? [] : [`Logo ${letter}${row.name ? ` (${row.name})` : ''} has ${lacks.join(' and ')}`]
}

/** One row in, as every reader gets it (contracts.ts artworkRow). */
export interface ArtworkRowFacts {
  readonly letter: string
  readonly name: string | null
  readonly place: ArtworkPlace | null
  readonly widthMm: number | null
  readonly heightMm: number | null
  readonly method: ArtworkMethod
  readonly colourRef: string | null
  readonly gaps: readonly string[]
}

/** The rows in, lettered, with their place and gaps. */
export function artworkRowsOf<Row extends ArtworkFacts>(rows: readonly Row[], productType: string): (ArtworkRowFacts & { readonly row: Row })[] {
  return rowsIn(rows).map((row, index) => {
    const letter = letterOf(index)
    const place = placeOf(productType, row.place)
    return { row, letter, name: row.name, place, widthMm: row.widthMm, heightMm: row.heightMm, method: row.method, colourRef: row.colourReference, gaps: artworkGaps(letter, row, place) }
  })
}

// ---- refusals, in the design's words ------------------------------------------------------------------------------------------

export const ARTWORK_WORDS = Object.freeze({
  FULL: saidAlways('A product has 12 logo rows at most. Take one out first.', 'Un prodotto ha al massimo 12 loghi: prima togline uno.'),
  ARCHIVED: saidAlways('This product is archived. Its logos stay as they are. Take the product back first.', 'Questo prodotto è archiviato: i suoi loghi restano così. Prima riattivalo.'),
  NO_RIGHT: saidAlways('You may read the logos: placing them is for the designer, the production manager and the owner.', 'Puoi leggere i loghi: li mettono il designer, il responsabile della produzione e il titolare.'),
  ALREADY_OUT: saidAlways('This logo is taken out already.', 'Questo logo è già tolto.'),
  ALREADY_IN: saidAlways('This logo is in already.', 'Questo logo c’è già.'),
  OUT: saidAlways('This logo is taken out: put it back before changing it.', 'Questo logo è tolto: prima rimettilo, poi cambialo.'),
})

const size = (letter: string, which: 'width' | 'height') => `Logo ${letter}, the ${which}: type a number from ${ARTWORK_LIMITS.mmMin} to ${ARTWORK_LIMITS.mmMax}, in millimetres. The old value stays.`

/** What a change of one row may not be, in words at its place (the database's rules said first). */
export function artworkChangeProblems(
  letter: string,
  change: { readonly name?: string | null | undefined; readonly place?: string | null | undefined; readonly widthMm?: number | null | undefined; readonly heightMm?: number | null | undefined; readonly colourRef?: string | null | undefined },
  productType: string,
): Issue[] {
  const issues: Issue[] = []
  const name = change.name === undefined || change.name === null ? null : change.name.trim()
  if (name !== null && name.length > ARTWORK_LIMITS.name) issues.push({ path: 'body/name', ...inWords(`Logo ${letter}: what it is, in ${ARTWORK_LIMITS.name} characters at most. The old value stays.`, `Logo ${letter}: scrivi che cos’è, in al massimo ${ARTWORK_LIMITS.name} caratteri. Resta il valore di prima.`) })
  if (change.place !== undefined && change.place !== null && placeOf(productType, change.place) === null) issues.push({ path: 'body/place', ...inWords(`Logo ${letter}: choose one of the places of this product. The old value stays.`, `Logo ${letter}: scegli uno dei posti di questo prodotto. Resta il valore di prima.`) })
  for (const which of ['widthMm', 'heightMm'] as const) {
    const value = change[which]
    if (value !== undefined && value !== null && (!Number.isInteger(value) || value < ARTWORK_LIMITS.mmMin || value > ARTWORK_LIMITS.mmMax)) issues.push({ path: `body/${which}`, message: size(letter, which === 'widthMm' ? 'width' : 'height') })
  }
  const colour = change.colourRef === undefined || change.colourRef === null ? null : change.colourRef.trim()
  if (colour !== null && colour.length > ARTWORK_LIMITS.colour) issues.push({ path: 'body/colourRef', ...inWords(`Logo ${letter}: the colour reference, in ${ARTWORK_LIMITS.colour} characters at most. The old value stays.`, `Logo ${letter}: scrivi il riferimento del colore, in al massimo ${ARTWORK_LIMITS.colour} caratteri. Resta il valore di prima.`) })
  return issues
}

/** A typed text as the database keeps it: trimmed; empty is none. */
export const keptText = (value: string | null | undefined): string | null => {
  if (value === undefined || value === null) return null
  const trimmed = value.trim()
  return trimmed === '' ? null : trimmed
}
