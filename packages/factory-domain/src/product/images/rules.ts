import { said, inWords, type Issue } from '../../core/errors'
import { sizeShown } from '../sizes/shown'

/**
 * A style's pictures and pattern files (B-W2b-236; PRD-016, PRD-218; design products.styles sec:styles.gallery,
 * rec:Style › Overview › "Sketches and pictures", › Files & patterns › "Pattern files per revision and size range"), pure.
 * B-W2b-206's tables hold them: `StyleImage` (a SKETCH, a PHOTO or an image PAGE with numbered callouts; the style's, one
 * revision's or one colourway's; one main picture per style) and `StyleRevisionFile` (a PATTERN, MARKER, CAD or OTHER file
 * of one revision, its format and the sizes it is for). The database checks every rule here once more; these say them in
 * words first, so a person never meets a database refusal.
 *
 *   pictures     JPEG, PNG or WebP files of the style (StoredFile recordType "Style"), at most PICTURES_MAX per style; a
 *                picture of a revision that is no longer a draft keeps its file, kind, caption and callouts (only its place
 *                and the main mark move); the first picture of a style is its main picture, and when the main one is
 *                removed the next in order takes its place (a style with pictures always has one main picture)
 *   side         owr-s4-32 (21A): FRONT, BACK or DETAIL, a mark like the main mark (it changes on a released picture too);
 *                one FRONT and one BACK per colour version and revision — a second takes the mark; never on a priced file
 *   callouts     at most 60, numbered 1 to 999 once each, placed by x and y as a share of the width and the height
 *                ("0" to "1", at most 4 decimals: decimal strings, never floats), each with a text of 1 to 500 characters
 *   pattern      a PATTERN or CAD file is the specification: added, changed or removed only on a DRAFT revision; a MARKER or
 *   files        OTHER file may be added to a released revision too (markers are made for production); the sizes are codes
 *                of the style's range, each once (none: every size); a new version of the file is a new file of the same
 *                series (the files platform's versions), named by the row while the row may change
 *   tech pack    its PDF draws the AVAILABLE JPEG and PNG pictures of at most 4 MiB, the first 12 (B-W2b-230): a picture
 *                that is not drawn says so beside it
 */

// ---- pictures -----------------------------------------------------------------------------------------------------------

export const PICTURE_KINDS = ['SKETCH', 'PHOTO', 'PAGE'] as const
export type PictureKind = (typeof PICTURE_KINDS)[number]

/** What a picture may be: a browser shows it and the files platform can strip it for outside eyes (no HEIC). */
export const PICTURE_TYPES: readonly string[] = Object.freeze(['image/jpeg', 'image/png', 'image/webp'])
export const isPictureType = (contentType: string): boolean => PICTURE_TYPES.includes(contentType.split(';')[0]!.trim().toLowerCase())

/** The most pictures a style keeps (a gallery, not a photo library). */
export const PICTURES_MAX = 60
export const CAPTION_MAX = 200
export const CALLOUTS_MAX = 60
export const CALLOUT_TEXT_MAX = 500
export const CALLOUT_NUMBER_MAX = 999

/** The tech pack's PDF (B-W2b-230, modules/product/techpack/documents.ts): JPEG or PNG, at most 4 MiB, the first 12. */
export const TECH_PACK_PICTURE_TYPES: readonly string[] = Object.freeze(['image/jpeg', 'image/png'])
export const TECH_PACK_PICTURE_MAX_BYTES = 4 * 1024 * 1024
export const TECH_PACK_PICTURES_MAX = 12

/** Whether the tech pack's PDF can draw this file (its order among the printable ones decides the first 12). */
export const printableInTechPack = (file: { readonly contentType: string; readonly sizeBytes: number; readonly status: string }): boolean =>
  file.status === 'AVAILABLE' && TECH_PACK_PICTURE_TYPES.includes(file.contentType) && file.sizeBytes <= TECH_PACK_PICTURE_MAX_BYTES

/**
 * One numbered callout on a picture: x and y as a share of the width and the height (decimal strings). owr-s4-7s (round 38 pins,
 * R72 a; BASE wave 2 owr-b-8's factory_style_callouts_problem): a pin TAKEN OUT is kept in the list, `out: true` with `outAt` (an
 * ISO time with its zone, as toISOString writes it); "Put back" drops both. A pin in place has neither.
 */
export interface Callout {
  readonly n: number
  readonly x: string
  readonly y: string
  readonly text: string
  readonly out?: true | undefined
  readonly outAt?: string | undefined
}

/** An ISO 8601 time with its zone ("2026-11-30T09:15:00.000Z"), as BASE wave 2's guard asks of `outAt`. */
export const CALLOUT_OUT_AT = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])T([01]\d|2[0-3]):[0-5]\d:[0-5]\d(\.\d{1,6})?(Z|[+-]([01]\d|2[0-3]):[0-5]\d)$/

/** A pin is in place (not taken out). */
export const calloutIn = (callout: Pick<Callout, 'out'>): boolean => callout.out !== true

const SHARE = /^(0(\.[0-9]{1,4})?|1(\.0{1,4})?)$/
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u001f\u007f]/

/** A text the database takes (factory_styles_text_ok): not blank, at most `max` characters, no control character (no line break). */
export const textOk = (value: string, max: number): boolean => value.trim() !== '' && value.length <= max && !CONTROL.test(value)

/** A share from 0 to 1 as the database keeps it ("0.4213"): a number or a text in, at most 4 decimals out; null when it is none. */
export function shareOf(value: number | string): string | null {
  const number = typeof value === 'number' ? value : Number(value.trim())
  if (!Number.isFinite(number) || number < 0 || number > 1) return null
  const fixed = (Math.round(number * 10_000) / 10_000).toFixed(4).replace(/0+$/, '').replace(/\.$/, '')
  return SHARE.test(fixed) ? fixed : null
}

/** Why the callouts cannot be kept, at `body/callouts/<i>/<field>`, or nothing (the database's factory_style_callouts_problem). */
export function calloutProblems(callouts: readonly Callout[], path = 'body/callouts'): Issue[] {
  const problems: Issue[] = []
  if (callouts.length > CALLOUTS_MAX) problems.push({ path, ...inWords(`A picture has at most ${CALLOUTS_MAX} callouts.`, `Un’immagine ha al massimo ${CALLOUTS_MAX} richiami.`) })
  const seen = new Set<number>()
  callouts.forEach((callout, index) => {
    const at = `${path}/${index}`
    if (!Number.isInteger(callout.n) || callout.n < 1 || callout.n > CALLOUT_NUMBER_MAX) problems.push({ path: `${at}/n`, ...inWords(`A callout is numbered with a whole number from 1 to ${CALLOUT_NUMBER_MAX}.`, `Un richiamo ha un numero intero da 1 a ${CALLOUT_NUMBER_MAX}.`) })
    else if (seen.has(callout.n)) problems.push({ path: `${at}/n`, ...inWords(`Callout ${callout.n} is there twice: number each callout once.`, `Il richiamo ${callout.n} c’è due volte: ogni numero una volta sola.`) })
    seen.add(callout.n)
    if (!SHARE.test(callout.x)) problems.push({ path: `${at}/x`, ...inWords('Place the callout with x from "0" to "1" (at most 4 decimals).', 'Metti il richiamo dentro l’immagine.') })
    if (!SHARE.test(callout.y)) problems.push({ path: `${at}/y`, ...inWords('Place the callout with y from "0" to "1" (at most 4 decimals).', 'Metti il richiamo dentro l’immagine.') })
    if (!textOk(callout.text, CALLOUT_TEXT_MAX)) problems.push({ path: `${at}/text`, ...inWords(`Give callout ${callout.n} a text of 1 to ${CALLOUT_TEXT_MAX} characters on one line.`, `Scrivi il testo del richiamo ${callout.n} in una riga, da 1 a ${CALLOUT_TEXT_MAX} caratteri.`) })
    // owr-s4-7s: a taken-out pin says out: true with its time; a pin in place has neither.
    if (callout.out !== undefined && callout.out !== true) problems.push({ path: `${at}/out`, ...inWords(`Pin ${callout.n}: a pin taken out says out: true (a pin in place has no out).`, `Il segno ${callout.n} non è salvato bene: rileggi l’immagine.`) })
    if ((callout.out === true) !== (callout.outAt !== undefined)) problems.push({ path: `${at}/outAt`, ...inWords(`Pin ${callout.n}: a pin taken out has the time it was taken out, and only then.`, `Il segno ${callout.n} non è salvato bene: rileggi l’immagine.`) })
    else if (callout.outAt !== undefined && !CALLOUT_OUT_AT.test(callout.outAt)) problems.push({ path: `${at}/outAt`, ...inWords(`Pin ${callout.n}: the time it was taken out, as an ISO time with its zone (2026-11-30T09:15:00.000Z).`, `Il segno ${callout.n} non è salvato bene: rileggi l’immagine.`) })
  })
  return problems
}

/** The callouts in number order, their text trimmed (what is stored). */
export const orderedCallouts = (callouts: readonly Callout[]): Callout[] =>
  [...callouts].map((callout) => ({ n: callout.n, x: callout.x, y: callout.y, text: callout.text.trim(), ...(callout.out === true ? { out: true as const, outAt: callout.outAt } : {}) })).sort((a, b) => a.n - b.n)

/** The number a new callout takes: one after the highest (1 for the first). */
export const nextCalloutNumber = (callouts: readonly Pick<Callout, 'n'>[]): number => Math.min(CALLOUT_NUMBER_MAX, callouts.reduce((top, callout) => Math.max(top, callout.n), 0) + 1)

/** Callouts as the database row holds them (JSON), read loosely: a row that does not have the shape is left out. */
export function calloutsOf(value: unknown): Callout[] {
  if (!Array.isArray(value)) return []
  return value.flatMap((entry) => {
    if (!entry || typeof entry !== 'object') return []
    const row = entry as Record<string, unknown>
    if (typeof row['n'] !== 'number' || typeof row['x'] !== 'string' || typeof row['y'] !== 'string' || typeof row['text'] !== 'string') return []
    return [{ n: row['n'], x: row['x'], y: row['y'], text: row['text'], ...(row['out'] === true && typeof row['outAt'] === 'string' ? { out: true as const, outAt: row['outAt'] } : {}) }]
  })
}

/** A revision as the pictures and pattern files see it. */
export interface RevisionFacts {
  readonly id: string
  readonly revision: number
  readonly status: 'DRAFT' | 'RELEASED' | 'OBSOLETE'
}

/** Whether a picture keeps its file, kind, caption and callouts: it shows a revision that is no longer a draft. */
export const pictureFrozen = (revision: Pick<RevisionFacts, 'status'> | null): boolean => revision !== null && revision.status !== 'DRAFT'

/**
 * The style's edit rule a picture write asks (B-W2b-221 EDIT_KINDS): a picture of a draft revision is a write to the draft
 * (DRAFT); the style's own or a colourway's picture, its order and the main mark are the style's details (DETAILS: pictures
 * show what is made, they do not define it).
 */
export const pictureEditKind = (revision: Pick<RevisionFacts, 'status'> | null): 'DETAILS' | 'DRAFT' => (revision !== null && revision.status === 'DRAFT' ? 'DRAFT' : 'DETAILS')

/** Why a picture's file, kind, caption, callouts, revision or colourway cannot change, in words, or null. */
export function pictureChangeRefusal(revision: RevisionFacts | null): string | null {
  if (!pictureFrozen(revision)) return null
  return said(`This picture shows version ${revision!.revision}, which is ${revision!.status === 'RELEASED' ? 'released' : 'obsolete'}: it keeps what it shows. Move it or make it the main picture; for a change, add the picture to the draft version.`, `Questa immagine mostra la versione ${revision!.revision}, che è ${revision!.status === 'RELEASED' ? 'rilasciata' : 'superata'}: tiene ciò che mostra. Spostala o falla diventare la principale; per una modifica, aggiungi l’immagine alla bozza.`)
}

/** A picture in the gallery's order (its place, then the oldest first). */
export interface PictureOrderFacts {
  readonly id: string
  readonly seq: number
  readonly isMain: boolean
  readonly createdAt: string
}

export const inGalleryOrder = <P extends PictureOrderFacts>(pictures: readonly P[]): P[] =>
  [...pictures].sort((a, b) => a.seq - b.seq || (a.createdAt < b.createdAt ? -1 : a.createdAt > b.createdAt ? 1 : a.id < b.id ? -1 : a.id > b.id ? 1 : 0))

/** The main picture: the one marked, else none. */
export const mainOf = <P extends PictureOrderFacts>(pictures: readonly P[]): P | null => pictures.find((picture) => picture.isMain) ?? null

/** The picture that becomes the main one when `removedId` (the main one) goes: the first of the others in order, or none. */
export function mainAfterRemoval<P extends PictureOrderFacts>(pictures: readonly P[], removedId: string): P | null {
  const removed = pictures.find((picture) => picture.id === removedId)
  if (!removed?.isMain) return null
  return inGalleryOrder(pictures.filter((picture) => picture.id !== removedId))[0] ?? null
}

// ---- owr-s4-32 (21A, LF2/OWNER-YES.md addendum 2026-12-02 10:32): the side a picture shows (StyleImage.view, owr-b-1) ---------------

/** The side a picture shows: FRONT, BACK or a DETAIL; null: not marked. */
export const PICTURE_VIEWS = ['FRONT', 'BACK', 'DETAIL'] as const
export type PictureSide = (typeof PICTURE_VIEWS)[number]

/**
 * The sides held once per slot — one FRONT and one BACK per colour version (or none) and revision (or the product's own): the floor's
 * basket, its printed card and the order's pictures read them (production/baskets/design-sheet designImageOf). A DETAIL is never read
 * as a side: any number.
 */
export const ONE_PER_SLOT: readonly PictureSide[] = ['FRONT', 'BACK']

/** Where a picture is, for its side: its colour version and its revision (null: none in particular, the product's own). */
export interface PictureSlot {
  readonly id: string
  readonly colourwayId: string | null
  readonly revisionId: string | null
  readonly view: PictureSide | null
}

/**
 * The OTHER pictures that hold `next.view` in the slot `next` is in — the ones that lose the mark when it is saved (a second FRONT or
 * BACK moves the mark, as the main mark moves). None for DETAIL or no side.
 */
export function sideHolders<P extends PictureSlot>(pictures: readonly P[], next: PictureSlot): P[] {
  if (next.view === null || !ONE_PER_SLOT.includes(next.view)) return []
  return pictures.filter((picture) => picture.id !== next.id && picture.view === next.view && picture.colourwayId === next.colourwayId && picture.revisionId === next.revisionId)
}

/** A FRONT or BACK is never a priced file (the floor reads those two: the Owner's rule of 2026-11-30 22:30), in words, or null. */
export const sideProblem = (view: PictureSide | null | undefined, file: { readonly priced: boolean; readonly originalName: string }): string | null =>
  view !== null && view !== undefined && ONE_PER_SLOT.includes(view) && file.priced
    ? said(`The file ${file.originalName} carries prices: it is never the front or the back (the floor reads those). Mark it a detail, or pick another picture.`, `Il file ${file.originalName} ha dei prezzi: non è mai il davanti o il dietro (li legge il reparto). Segnalo come dettaglio, o scegli un’altra immagine.`)
    : null

/** Why a new order cannot be kept (it must name every picture of the style once), or nothing. */
export function orderProblems(current: readonly string[], asked: readonly string[]): Issue[] {
  if (new Set(asked).size !== asked.length) return [{ path: 'body/ids', ...inWords('Name each picture once.', 'Ogni immagine una volta sola.') }]
  const have = new Set(current)
  const missing = current.filter((id) => !asked.includes(id))
  const unknown = asked.filter((id) => !have.has(id))
  if (unknown.length > 0) return [{ path: 'body/ids', ...inWords(`${unknown.length} picture(s) are not this style's: read the gallery again.`, `${unknown.length} immagini non sono di questo modello: rileggi le immagini.`) }]
  if (missing.length > 0) return [{ path: 'body/ids', ...inWords(`${missing.length} picture(s) of the style are missing from the order: read the gallery again.`, `Nel nuovo ordine mancano ${missing.length} immagini del modello: rileggi le immagini.`) }]
  return []
}

/** Why a caption cannot be kept, or null (null clears it). */
export const captionProblem = (caption: string | null | undefined): string | null =>
  caption === null || caption === undefined || textOk(caption, CAPTION_MAX) ? null : said(`A caption has 1 to ${CAPTION_MAX} characters on one line.`, `Una didascalia ha da 1 a ${CAPTION_MAX} caratteri in una riga.`)

// ---- pattern files ------------------------------------------------------------------------------------------------------

export const PATTERN_FILE_KINDS = ['PATTERN', 'MARKER', 'CAD', 'OTHER'] as const
export type PatternFileKind = (typeof PATTERN_FILE_KINDS)[number]
export const PATTERN_FILE_FORMATS = ['DXF_AAMA', 'LECTRA', 'GERBER', 'PDF'] as const
export type PatternFileFormat = (typeof PATTERN_FILE_FORMATS)[number]
export const PATTERN_NOTE_MAX = 500

/** The specification kinds: frozen with their revision (B-W2b-206's StyleRevisionFile_guard). */
export const SPEC_PATTERN_KINDS: readonly PatternFileKind[] = Object.freeze(['PATTERN', 'CAD'])

/** Whether a row of this kind on this revision can no longer be added, changed or removed. */
export const patternFrozen = (kind: PatternFileKind, revision: Pick<RevisionFacts, 'status'>): boolean => SPEC_PATTERN_KINDS.includes(kind) && revision.status !== 'DRAFT'

/** The style's edit rule a pattern-file write asks: a write to the draft (DRAFT), else (a marker on a released revision) DETAILS. */
export const patternEditKind = (revision: Pick<RevisionFacts, 'status'>): 'DETAILS' | 'DRAFT' => (revision.status === 'DRAFT' ? 'DRAFT' : 'DETAILS')

/** Why a pattern file of `kind` cannot be added, changed or removed on this revision, in words, or null. */
export function patternRefusal(kind: PatternFileKind, revision: RevisionFacts): string | null {
  if (!patternFrozen(kind, revision)) return null
  const what = kind === 'PATTERN' ? 'pattern' : 'CAD drawing'
  return said(`Version ${revision.revision} is ${revision.status === 'RELEASED' ? 'released' : 'obsolete'}: its ${what} files are its specification and do not change. Start a new version for a new ${what}; a marker can still be added.`, `La versione ${revision.revision} è ${revision.status === 'RELEASED' ? 'rilasciata' : 'superata'}: questi file non cambiano più. Inizia una versione nuova; un piazzamento si può ancora aggiungere.`)
}

/** Why the sizes cannot be kept (codes of the style's range, each once; none: every size), or nothing. */
export function patternSizeProblems(sizes: readonly string[], range: readonly string[], path = 'body/sizes'): Issue[] {
  if (new Set(sizes).size !== sizes.length) return [{ path, ...inWords('Name each size once.', 'Ogni taglia una volta sola.') }]
  const outside = sizes.filter((size) => !range.includes(size))
  return outside.length > 0 ? [{ path, ...inWords(`Size(s) ${sizeShown(outside.join(', '))} are not in the style's range (${sizeShown(range.join(', ')) || 'none'}).`, `Le taglie ${sizeShown(outside.join(', '))} non sono tra quelle del modello (${sizeShown(range.join(', ')) || 'nessuna'}).`) }] : []
}

/** The sizes in the range's order. */
export const inRangeOrder = (sizes: readonly string[], range: readonly string[]): string[] => [...sizes].sort((a, b) => range.indexOf(a) - range.indexOf(b))

/** Why a note cannot be kept, or null (null clears it). */
export const noteProblem = (note: string | null | undefined): string | null =>
  note === null || note === undefined || textOk(note, PATTERN_NOTE_MAX) ? null : said(`A note has 1 to ${PATTERN_NOTE_MAX} characters on one line.`, `Una nota ha da 1 a ${PATTERN_NOTE_MAX} caratteri in una riga.`)

/**
 * The type a pattern file is sent with (the files platform takes a CAD pattern only sent in parts: DXF and HP-GL; PDF and
 * pictures as documents), from its name first (a browser rarely knows a DXF), else what the browser said; null: the files
 * platform does not take it (a native Lectra or Gerber file: export it as DXF-AAMA or a PDF plot first).
 */
export function patternContentTypeOf(fileName: string, browserType: string): string | null {
  const extension = /\.([a-z0-9]+)$/i.exec(fileName.trim())?.[1]?.toLowerCase() ?? ''
  const byName: Record<string, string> = { dxf: 'application/dxf', plt: 'application/vnd.hp-hpgl', hpgl: 'application/vnd.hp-hpgl', hpg: 'application/vnd.hp-hpgl', pdf: 'application/pdf', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg' }
  const named = byName[extension]
  if (named) return named
  const type = browserType.split(';')[0]!.trim().toLowerCase()
  return ['application/dxf', 'application/vnd.hp-hpgl', 'application/pdf', 'image/png', 'image/jpeg'].includes(type) ? type : null
}

/** The format a file's name suggests (a DXF is most likely the AAMA exchange; a plot or a PDF a PDF plot), or null. */
export function formatOfName(fileName: string): PatternFileFormat | null {
  const extension = /\.([a-z0-9]+)$/i.exec(fileName.trim())?.[1]?.toLowerCase() ?? ''
  if (extension === 'dxf') return 'DXF_AAMA'
  if (extension === 'pdf') return 'PDF'
  return null
}

// ---- Duplicate a style: its pictures (B-W2a-09's PICTURES part) -----------------------------------------------------------

/** A picture of the source as the copy reads it. */
export interface SourcePicture extends PictureOrderFacts {
  readonly kind: PictureKind
  readonly revisionId: string | null
  readonly colourwayId: string | null
  readonly fileId: string
  readonly caption: string | null
  readonly callouts: readonly Callout[]
  /** owr-s4-32: its side (FRONT, BACK, DETAIL); left out or null: not marked. */
  readonly view?: PictureSide | null
}

/** A picture the copy gets: the source picture and where it lands. */
export interface CopiedPicture {
  readonly source: SourcePicture
  readonly revisionId: string | null
  readonly colourwayId: string | null
  readonly seq: number
  readonly isMain: boolean
}

/**
 * Which of the source's pictures a copy takes, in the gallery's order (B-W2b-236, SY3:01): the style's own; a copied
 * colourway's (on the copy's colourway); the source revision's (on the copy's revision 1 when the copy has one, else as the
 * copy's own picture). Pictures of an archived colourway (not copied) and of other revisions stay behind (`left`). The
 * source's main picture stays the main one when it is copied, else the first copied picture is.
 */
export function picturesToCopy(
  pictures: readonly SourcePicture[],
  colourwayMap: ReadonlyMap<string, string>,
  sourceRevisionId: string | null,
  copyRevisionId: string | null,
): { copied: CopiedPicture[]; left: number } {
  const kept: { source: SourcePicture; revisionId: string | null; colourwayId: string | null }[] = []
  let left = 0
  for (const picture of inGalleryOrder(pictures)) {
    if (picture.revisionId !== null && picture.revisionId !== sourceRevisionId) {
      left++
      continue
    }
    if (picture.colourwayId !== null && !colourwayMap.has(picture.colourwayId)) {
      left++
      continue
    }
    kept.push({ source: picture, revisionId: picture.revisionId === null ? null : copyRevisionId, colourwayId: picture.colourwayId === null ? null : colourwayMap.get(picture.colourwayId)! })
  }
  const main = kept.findIndex((entry) => entry.source.isMain)
  return { copied: kept.map((entry, seq) => ({ ...entry, seq, isMain: seq === (main >= 0 ? main : 0) })), left }
}

/**
 * owr-s4-32 (21A): the side each copied picture keeps, in the copy's order — the copy holds one FRONT and one BACK per slot too: two
 * slots of the source can land in one (a revision's picture on a copy without a revision lands beside the product's own), and then the
 * revision's picture keeps the side (the floor's read ranked it first), else the first in order. A priced copy is never a FRONT or BACK
 * (sideProblem); a DETAIL is always kept.
 */
export function copiedSides(copies: readonly { readonly view: PictureSide | null | undefined; readonly fromRevision: boolean; readonly revisionId: string | null; readonly colourwayId: string | null; readonly priced: boolean }[]): (PictureSide | null)[] {
  const out: (PictureSide | null)[] = copies.map((copy) => (copy.view && !(copy.priced && ONE_PER_SLOT.includes(copy.view)) ? copy.view : null))
  const order = copies.map((_, index) => index).sort((a, b) => Number(copies[b]!.fromRevision) - Number(copies[a]!.fromRevision) || a - b)
  const taken = new Set<string>()
  for (const index of order) {
    const view = out[index]
    if (!view || !ONE_PER_SLOT.includes(view)) continue
    const slot = `${view}|${copies[index]!.colourwayId ?? ''}|${copies[index]!.revisionId ?? ''}`
    if (taken.has(slot)) out[index] = null
    else taken.add(slot)
  }
  return out
}
