/**
 * Session 2 PR 2 (N7) — THE files cell, pure: a row's files as small pictures (a file sign for a PDF, a sheet, a drawing) and a
 * count; its window's honest words (what may go up, how big, how many) and which buttons a file shows. Rename · Replace · Remove ·
 * Put back are session 3's per-file routes (`POST …/files/:fileId/rename | versions | remove | put-back`): each button shows ONLY
 * where the file's `canChange` flag says yes; no flag, no button. The count is of the live files the reader may see.
 */

export const FILES_CELL_NS = 'files-cell'

/** One file of a row, as the host's walled read gives it. */
export interface CellFile {
  readonly id: string
  /** null: the reader may not see its name (a measurement sheet without the measurements right) — not shown, not counted. */
  readonly name: string | null
  readonly contentType: string
  readonly sizeBytes: number
  /** AVAILABLE: ready; anything else: still held (the virus scan). */
  readonly status: string
  /** Taken out (session 3's remove; read with `?removed=true`): shown only under "Removed", with Put back where allowed. */
  readonly removed?: boolean
  /** The server's word per act (session 3); absent: none of the buttons. */
  readonly canChange?: { readonly rename?: boolean; readonly replace?: boolean; readonly remove?: boolean } | null
  /** Where the bytes are read (the big view, the download); null: not offered here. */
  readonly url?: string | null
  /** A small picture (pictures only); null: the file's sign. */
  readonly thumbUrl?: string | null
  /** Personal data (a measurement sheet): no small picture of it is ever drawn by itself; it opens by a press. */
  readonly personal?: boolean
  /** The host's line about the file, under its name (who removed it, why it stays as it is). */
  readonly say?: string | null
}

export type FileSign = 'picture' | 'pdf' | 'sheet' | 'doc' | 'archive' | 'art' | 'text' | 'other'

const SIGNS: readonly (readonly [FileSign, RegExp, RegExp])[] = [
  ['picture', /\.(png|jpe?g|webp|heic|gif)$/i, /^image\//],
  ['pdf', /\.pdf$/i, /^application\/pdf$/],
  ['sheet', /\.(xlsx|ods|csv)$/i, /(spreadsheet|excel|csv)/],
  ['doc', /\.(docx|odt)$/i, /(wordprocessing|msword|opendocument\.text)/],
  ['archive', /\.zip$/i, /zip/],
  ['art', /\.(ai|eps|ps|psd)$/i, /(postscript|illustrator|photoshop)/],
  ['text', /\.txt$/i, /^text\/plain$/],
]
/** What the file is, for its sign and its big view (a picture or a PDF opens big; the rest download). */
export function fileSignOf(file: Pick<CellFile, 'name' | 'contentType'>): FileSign {
  for (const [sign, byName, byType] of SIGNS) if (byName.test(file.name ?? '') || byType.test(file.contentType)) return sign
  return 'other'
}

/** The files the reader sees and counts: not taken out, the name readable. */
export const liveFiles = (files: readonly CellFile[]): CellFile[] => files.filter((file) => !file.removed && file.name !== null)
export const removedFiles = (files: readonly CellFile[]): CellFile[] => files.filter((file) => file.removed === true && file.name !== null)
/** The cell: up to `room` small pictures and the count ("+2" past them). */
export function cellFacesOf(files: readonly CellFile[], room = 2): { readonly shown: CellFile[]; readonly count: number; readonly more: number } {
  const live = liveFiles(files)
  const pictures = [...live.filter((file) => fileSignOf(file) === 'picture'), ...live.filter((file) => fileSignOf(file) !== 'picture')]
  const shown = pictures.slice(0, room)
  return { shown, count: live.length, more: Math.max(0, live.length - shown.length) }
}

export type FileAct = 'view' | 'download' | 'rename' | 'replace' | 'remove' | 'putBack'
/**
 * The buttons a file shows: View (a picture or a PDF) and Download where its bytes can be read (its address, or the host's own door), and the four changes only where the
 * server's flag is true — Put back is Remove's flag on a file taken out. A held file (the scan) offers nothing to open yet.
 */
export function fileActsOf(file: CellFile, door: { /** The host opens it, or saves it, itself: no address needed. */ readonly view?: boolean; readonly download?: boolean; readonly rename?: boolean; readonly replace?: boolean; readonly remove?: boolean; readonly putBack?: boolean } = {}): FileAct[] {
  const acts: FileAct[] = []
  const ready = file.status === 'AVAILABLE'
  const sign = fileSignOf(file)
  if (ready && (file.url || door.view) && !file.removed && (sign === 'picture' || sign === 'pdf')) acts.push('view')
  if (ready && (file.url || (door.download && !file.removed))) acts.push('download')
  const may = file.canChange ?? null
  if (!may) return acts
  if (file.removed) {
    if (may.remove === true && door.putBack) acts.push('putBack')
    return acts
  }
  if (may.rename === true && door.rename) acts.push('rename')
  if (may.replace === true && door.replace) acts.push('replace')
  if (may.remove === true && door.remove) acts.push('remove')
  return acts
}

/**
 * Which address the files window may let go of when its big view closes: only one it made itself (a file read through the host's
 * `onView`). A host's own address (a draft's preview, a `blob:` the host keeps for its cells) is never on that list.
 */
export const madeByWindow = (made: ReadonlySet<string>, url: string | null | undefined): url is string => !!url && made.has(url)

// ---- the honest words: what may go up (the server's KIND_RULES; it checks again) -------------------------------------------------
export const PICTURE_MAX_BYTES = 15 * 1024 * 1024
export const FILE_MAX_BYTES = 25 * 1024 * 1024
export const FILES_PER_ORDER = 50
export const FILES_ACCEPT = '.png,.jpg,.jpeg,.webp,.heic,.pdf,.docx,.xlsx,.odt,.ods,.csv,.txt,.ai,.eps,.ps,.psd,.zip'
const PICTURE = /\.(png|jpe?g|webp|heic)$/i
const ALLOWED = /\.(png|jpe?g|webp|heic|pdf|docx|xlsx|odt|ods|csv|txt|ai|eps|ps|psd|zip)$/i
const OLD_OFFICE = /\.(xls|doc)$/i

/** Why a picked file cannot go up (a key and its words' values), else null — before it is sent; the server checks again. */
export function fileRefusalOf(file: { readonly name: string; readonly size: number }, filesNow: number): { readonly key: string; readonly params?: Record<string, string | number> } | null {
  if (filesNow >= FILES_PER_ORDER) return { key: 'refused.full', params: { count: FILES_PER_ORDER } }
  if (OLD_OFFICE.test(file.name)) return { key: 'refused.oldOffice' }
  if (!ALLOWED.test(file.name)) return { key: 'refused.kind' }
  const max = PICTURE.test(file.name) ? PICTURE_MAX_BYTES : FILE_MAX_BYTES
  if (file.size > max) return { key: PICTURE.test(file.name) ? 'refused.bigPicture' : 'refused.bigFile' }
  return null
}

/** A rename keeps the file's ending ("logo.pdf" → "Logo front.pdf"); blank or the same name: no rename. */
export function renamedOf(name: string, typed: string): string | null {
  const ending = /\.[a-z0-9]{1,5}$/i.exec(name)?.[0] ?? ''
  const base = typed.trim().replace(/[\\/]/g, '-')
  if (base === '') return null
  const whole = ending && !base.toLowerCase().endsWith(ending.toLowerCase()) ? `${base}${ending}` : base
  return whole === name ? null : whole.slice(0, 200)
}
