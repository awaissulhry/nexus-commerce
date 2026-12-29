import { inBoth, type CheckResult } from '../../core/overrides'

/**
 * A comment or a photo from the floor (B-W2b-47; MES-101, COL-017; design floor.operation "Photo or comment": "Photo or a
 * 15-second clip, mark the spot, a comment from short tiles; posted to the work order's thread. 'Keep faces out of the
 * picture' with an outline guide (GDPR minimisation)"). Pure rules; apps/factory-api modules/production/floornotes applies
 * them. The note is an internal message of the work order's thread, so the office reads it where it reads the rest.
 *
 * Marking the spot happens on the tablet: the arrows and circles are drawn into the picture before its upload, so what
 * is stored is what was seen. A clip's length is the tablet's word (the API does not open a video); its size is held to
 * the PHOTO kind's limit. Nothing here looks for faces: finding a face in a picture of a worker is the very processing the
 * rule keeps out (GDPR arts. 5(1)(c), 9). The guard is the reminder at the moment of the picture; a picture that shows a
 * face is deleted by the office (files.delete).
 */

// B-OF-034 (order files tab): + ASKED_FILE, the photo an office ask for a file asked for ("Photo for an ask"; the note names the ask).
// owr-s5-f4 (FLOOR finish plan row 8; P fplus.js:212 fphoto `text: 'Photo: ' + STG(b.stage)`): + PHOTO, the basket's Photo button's OWN
// tile — never offered among the note tiles (FLOOR_NOTE_TILES leaves it out); its note says "Photo: ‹the department's short name›".
export const FLOOR_NOTE_TILE_CODES = ['MATERIAL_DIFFERS', 'MEASURE_DIFFERS', 'COLOUR_DIFFERS', 'STITCHING_DIFFERS', 'DAMAGED', 'PART_MISSING', 'OTHER', 'ASKED_FILE', 'PHOTO'] as const
export type FloorNoteTileCode = (typeof FLOOR_NOTE_TILE_CODES)[number]

export interface FloorNoteTile {
  readonly code: FloorNoteTileCode
  readonly label: { readonly it: string; readonly en: string }
  /** "Other" says what in a few words, or shows it in a picture. */
  readonly needsDetail: boolean
}

/** The short tiles of what differs from the plan, fixed for now: the reason lists have no list for them. */
export const FLOOR_NOTE_TILES: readonly FloorNoteTile[] = Object.freeze([
  { code: 'MATERIAL_DIFFERS', label: { it: 'Materiale diverso', en: 'Material differs' }, needsDetail: false },
  { code: 'MEASURE_DIFFERS', label: { it: 'Misura diversa', en: 'Measurement differs' }, needsDetail: false },
  { code: 'COLOUR_DIFFERS', label: { it: 'Colore diverso', en: 'Colour differs' }, needsDetail: false },
  { code: 'STITCHING_DIFFERS', label: { it: 'Cucitura diversa', en: 'Stitching differs' }, needsDetail: false },
  { code: 'DAMAGED', label: { it: 'Danneggiato', en: 'Damaged' }, needsDetail: false },
  { code: 'PART_MISSING', label: { it: 'Manca un pezzo', en: 'A part is missing' }, needsDetail: false },
  { code: 'OTHER', label: { it: 'Altro', en: 'Other' }, needsDetail: true },
  // B-OF-034: no detail — the ask says what; the photo is required (noteProblem).
  { code: 'ASKED_FILE', label: { it: 'Foto per una richiesta', en: 'Photo for an ask' }, needsDetail: false },
])

/**
 * owr-s5-f4 (row 8): the basket's Photo button — a tile of its own, not one of the note tiles above (a note window never offers it). No
 * words: the photo is the note (required, noteProblem); the step it was taken at names it (noteText).
 */
export const PHOTO_NOTE_TILE: FloorNoteTile = Object.freeze({ code: 'PHOTO', label: { it: 'Foto', en: 'Photo' }, needsDetail: false })

/** A tile by its code: the note tiles, and the Photo button's own. */
const tileOf = (code: FloorNoteTileCode): FloorNoteTile => (code === 'PHOTO' ? PHOTO_NOTE_TILE : FLOOR_NOTE_TILES.find((entry) => entry.code === code)!)

/** The reminder at the moment of the picture (design: "Keep faces out of the picture"; PLAN: photos never show faces). */
export const NO_FACES_REMINDER = Object.freeze({ code: 'NO_FACES', it: "Tieni i volti fuori dall'inquadratura.", en: 'Keep faces out of the picture.' })

export const FLOOR_NOTE_LIMITS = Object.freeze({ noteMax: 500, filesPerNote: 4, clipSeconds: 15 })

/** A clip, by its content type (platform/files keeps which types are taken). */
export const isClip = (contentType: string): boolean => contentType.trim().toLowerCase().startsWith('video/')

/**
 * The note's text on the thread: what differs, where, and the worker's words. owr-s5-f4 (row 8; P fplus.js:212 fphoto): the Photo button's
 * note says the photo and the step it was taken at — "Photo: Patch & print", the department's ONE short name (`department`, as every chip
 * says it); no step known: "Photo". The basket is not in its words (the note's audit row names it: the photo count and From the floor
 * read it there).
 */
export function noteText(input: { readonly tileCode: FloorNoteTileCode; readonly note: string | null; readonly bundleCode: string | null; readonly operation: { readonly seq: number; readonly name: string } | null; readonly department?: string | null }): string {
  const tile = tileOf(input.tileCode)
  if (input.tileCode === 'PHOTO') return `${tile.label.en}${input.department ? `: ${input.department}` : ''}${input.note ? ` (${input.note})` : ''}`
  const place = [input.bundleCode, input.operation ? `Op ${input.operation.seq} ${input.operation.name}` : null].filter((part) => part !== null).join(' at ')
  return `${tile.label.en}${place ? ` (${place})` : ''}${input.note ? `: ${input.note}` : ''}`
}

/** Why the note cannot be posted as it is, in words (null: it can). */
export function noteProblem(input: { readonly tileCode: FloorNoteTileCode; readonly note: string | null; readonly files: number }): string | null {
  const tile = tileOf(input.tileCode)
  // B-OF-034: a photo for an ask is the photo.
  if (input.tileCode === 'ASKED_FILE' && input.files === 0) return 'A photo for an ask needs the photo.'
  // owr-s5-f4 (row 8): the Photo button's note is its photo.
  if (input.tileCode === 'PHOTO' && input.files === 0) return 'A photo note needs the photo.'
  return tile.needsDetail && !input.note && input.files === 0 ? 'With "Other" say what differs in a few words, or add a photo.' : null
}

/**
 * owr-ov-c5 (BLOCKS.md C64; the Owner's override rule of 12-03/04): the work order's thread is closed in the office. A person who works on
 * the floor (floor.work: the act's own) posts anyway with a reason: the note reopens the thread and the office is told (apps/factory-api
 * floornotes/notes.ts; event production.floor_thread_reopened). Without floor.work it stays a stop (`check/THREAD_CLOSED`).
 */
export const threadClosedCheck = (mayPass: boolean): CheckResult => ({ code: 'THREAD_CLOSED', ...inBoth("This work order's thread is closed in the office. Post anyway: the note opens it again and the office is told.", 'La chat di questo ordine di lavoro è chiusa in ufficio. Se scrivi lo stesso, la nota la riapre e l’ufficio lo sa.'), overridable: mayPass })
