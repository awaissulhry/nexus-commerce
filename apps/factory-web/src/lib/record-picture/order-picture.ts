/**
 * owb-b4 w4.3 (design § 5zi E "The picture of an order", § 5zj A "ONE window, and the picture itself is the door to it"; owb-b23
 * "Shapes": POST …/picture `{ fileId, version }`) — the window "The picture of the order", its pure side: what the window holds, what
 * each choice says, why Save waits, and a refusal in words. The window's choices: "Use the design" (back to the default: the design of
 * the first line) and the order's files that may be its picture — an image or a PDF (its first page) the customer can open, never a
 * file for the office only, a priced file or a size sheet (the host's walled read lists only those; the server refuses any other with
 * a 400 `validation_failed` — the API has no 422; owb-po3.4: `saveRefusalOf` says it as NOT_ALLOWED). owr-s2-11: each act saves at once; the save sends the record’s version back (a 409 when someone changed it meanwhile).
 *
 * Who may open it is the host's: the customer decides, sales or the owner set it for the customer; the designer and the floor never
 * (design § 5zj A). Owner after the base: S1 (PL-split § 3); S2 mounts it. Pure: no React, no API.
 */

/** A word of the record-picture catalogue (`window.*`). */
export interface Phrase {
  readonly key: string
  readonly params?: Readonly<Record<string, string | number>>
}

/** What a file is, in its words: an image, a PDF (its first page), a mockup (front and back). */
export type PictureFileKind = 'image' | 'pdf' | 'mockup'

/** One file of the order that may be its picture (the host's walled read). */
export interface PictureChoice {
  readonly fileId: string
  readonly name: string
  readonly kind: PictureFileKind
  /** Its small preview's address (the read's own, about 60 s); null: none (a PDF's first page not drawn yet: its mark). */
  readonly small: { readonly url: string; readonly expiresAt: string } | null
}

/** Why a save or an upload was refused. */
export type PictureRefusal = 'STALE' | 'GONE' | 'NOT_ALLOWED' | 'UPLOAD_FAILED' | 'ASKS_PASSWORD' | 'FAILED'

/**
 * The window's state. owr-s2-11 (M-115, walks 108 / 109 / 113 / 114; prototype oplus.js `coverModal` — moved on purpose: it was radios +
 * Cancel · Save): "Use as the picture" on a file, "Back to the design of the first line" and a picture from the computer each ACT AT
 * ONCE; the foot says Close. `using` is the file being saved (null: the design), while `busy` is 'saving'.
 */
export interface OrderPictureState {
  /** The saved picture (null: the design) and the record's version the window opened with (the newest after a save). */
  readonly now: { readonly fileId: string | null; readonly version: number }
  readonly choices: readonly PictureChoice[]
  readonly busy: 'idle' | 'saving' | 'uploading'
  readonly using: string | null
  readonly refused: PictureRefusal | null
}

/** The files a picture may be (the upload field's `accept`): PNG, JPG, WebP, PDF. */
export const PICTURE_ACCEPT = 'image/png,image/jpeg,image/webp,application/pdf'

/** A file the upload may take: its type, else its name's ending (a browser that names no type). */
export function isPictureFile(file: { readonly type: string; readonly name: string }): boolean {
  if (file.type) return PICTURE_ACCEPT.split(',').includes(file.type)
  return /\.(png|jpe?g|webp|pdf)$/i.test(file.name)
}

/** What a picked file is, by its type or name. */
export const pictureKindOf = (file: { readonly type: string; readonly name: string }): PictureFileKind => (file.type === 'application/pdf' || /\.pdf$/i.test(file.name) ? 'pdf' : 'image')

/** The window as it opens: the saved picture, nothing busy, nothing refused. */
export function openPictureState(now: OrderPictureState['now'], choices: readonly PictureChoice[]): OrderPictureState {
  return { now, choices, busy: 'idle', using: null, refused: null }
}

// ---- moves (each a pure step; the container holds the state) ---------------------------------------------------------------------

/** An upload starts. A stale version stays: nothing can be saved. */
export const uploadStarted = (state: OrderPictureState): OrderPictureState => ({ ...state, busy: 'uploading', refused: state.refused === 'STALE' ? 'STALE' : null })

/** An upload answered: the file joins the choices (first); the container then uses it as the picture at once. */
export function uploadDone(state: OrderPictureState, choice: PictureChoice): OrderPictureState {
  return { ...state, choices: [choice, ...state.choices.filter((each) => each.fileId !== choice.fileId)], busy: 'idle' }
}

/** "Use as the picture" (a file id) or "Back to the design of the first line" (null): the save starts at once. */
export const useStarted = (state: OrderPictureState, fileId: string | null): OrderPictureState => ({ ...state, busy: 'saving', using: fileId, refused: null })

/** The save answered: the saved picture and its version are the new "now" (the window stays; the host refreshes its rows). */
export const usedAs = (state: OrderPictureState, saved: { readonly fileId: string | null; readonly version: number }): OrderPictureState => ({ ...state, busy: 'idle', using: null, now: saved })

/** A save or an upload was refused. */
export const refusedWith = (state: OrderPictureState, refusal: PictureRefusal): OrderPictureState => ({ ...state, busy: 'idle', using: null, refused: refusal })

/**
 * The refusal of a failed save, by the API error's kind (lib/api/errors `ApiErrorKind`; anything else: it failed). owb-po3.4 checked: the
 * API refuses a file that may not be the picture with 400 `validation_failed` (never 422): `errorKindFor(400)` is `invalid` → NOT_ALLOWED.
 */
export function saveRefusalOf(kind: string | null | undefined): PictureRefusal {
  if (kind === 'conflict') return 'STALE'
  if (kind === 'not_found' || kind === 'forbidden') return 'GONE'
  if (kind === 'invalid') return 'NOT_ALLOWED'
  return 'FAILED'
}

// ---- the view model ---------------------------------------------------------------------------------------------------------------

/** One file of the order the window offers (the design's row: its picture, its name, its kind, "Use as the picture" or "The picture now"). */
export interface PictureRow {
  readonly choice: PictureChoice
  readonly hint: Phrase
  /** The saved picture: it says "The picture now" (no button). */
  readonly isNow: boolean
  /** This row's save is running. */
  readonly saving: boolean
}

export interface OrderPictureView {
  readonly rows: readonly PictureRow[]
  /**
   * gh-s1-walk2-order (E17, S5's walk 2): the saved picture's own key (its file id, or the design): the window draws its picture again
   * when it changes — a picture just saved showed the OLD one until the page was loaded again.
   */
  readonly pictureKey: string
  /** What the saved picture is, in words: "The design of the first line", its file's name, or "Your picture". */
  readonly now: Phrase
  /** A file is the picture now: "Back to the design of the first line" is offered. */
  readonly back: boolean
  /** Why "Use as the picture", "Back to the design…" and the computer's file wait (the DS held reason); null: they act. */
  readonly useHeld: Phrase | null
  /** Why the window cannot close now (a save is out); null: it closes. */
  readonly closeHeld: Phrase | null
  /** A refusal in words; null: none. */
  readonly refusal: Phrase | null
  readonly busy: OrderPictureState['busy']
  /** No file of the order may be its picture yet. */
  readonly noFiles: boolean
}

const KIND_WORDS: Readonly<Record<PictureFileKind, string>> = Object.freeze({ image: 'window.kind.image', pdf: 'window.kind.pdf', mockup: 'window.kind.mockup' })
const REFUSAL_WORDS: Readonly<Record<PictureRefusal, string>> = Object.freeze({ STALE: 'window.refused.stale', GONE: 'window.refused.gone', NOT_ALLOWED: 'window.refused.notAllowed', UPLOAD_FAILED: 'window.refused.upload', ASKS_PASSWORD: 'window.refused.password', FAILED: 'window.refused.failed' })

/** Why the acts wait, in order: a stale version (close and open again), out of reach, a save out, an upload out. */
export function useHeldOf(state: OrderPictureState): Phrase | null {
  if (state.refused === 'STALE') return { key: 'window.held.stale' }
  if (state.refused === 'GONE') return { key: 'window.held.gone' }
  if (state.busy === 'saving') return { key: 'window.held.saving' }
  if (state.busy === 'uploading') return { key: 'window.held.uploading' }
  return null
}

export function orderPictureViewOf(state: OrderPictureState): OrderPictureView {
  const rows = state.choices.map((choice): PictureRow => ({ choice, hint: { key: KIND_WORDS[choice.kind] }, isNow: state.now.fileId === choice.fileId, saving: state.busy === 'saving' && state.using === choice.fileId }))
  const saved = state.now.fileId === null ? null : state.choices.find((choice) => choice.fileId === state.now.fileId)
  const now: Phrase = state.now.fileId === null ? { key: 'window.now.design' } : saved ? { key: 'window.now.file', params: { name: saved.name } } : { key: 'window.now.other' }
  return {
    rows,
    pictureKey: state.now.fileId ?? 'design',
    now,
    back: state.now.fileId !== null,
    useHeld: useHeldOf(state),
    closeHeld: state.busy === 'saving' ? { key: 'window.held.closeSaving' } : null,
    refusal: state.refused ? { key: REFUSAL_WORDS[state.refused] } : null,
    busy: state.busy,
    noFiles: state.choices.length === 0,
  }
}
