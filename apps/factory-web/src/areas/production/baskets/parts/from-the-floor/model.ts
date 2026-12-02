import type { PromiseReasonCode } from '@nexus/factory-domain/sales/portal-orders/promise'
import type { SectionTone } from '../../../../../lib/record-sections/Kit'
import type { FloorPhoto, FromTheFloor, LateWarning } from '../../api'
// owr-s5-37 step 3: a department in the page's language — the board's ONE rule (lib/department departmentOfAnswer).
import { departmentOf } from '../../model'

/**
 * owb-fl9 step 4, owr-s5-29 step 2 — "From the floor" on the office order's Production tab as the design's card (P/fplus.js:183-197
 * floorSec, drawn with rec.js:11 `sec`; mounted rec.js:472 only once the order has started), without React or the network. Office only:
 * the customer never reaches this part (the slot is mounted in the office order page only).
 *
 *   count      the photos that wait for a decision + the open late warnings (n); the card is yellow while n > 0, else slate
 *   answer     n > 0 "n things wait for a decision." · something came, nothing waits "Nothing waits." · nothing at all "Nothing yet. A photo
 *              from the floor comes here. You share it with one tap." — then, where the design says it, the photos the customer has
 *   late       the open warnings (The date holds / Change the promise…), then the answered ones as quiet lines with their flag
 *   photos     each with what it shows (as stored; a step: its department's name in the reader's language, owr-s5-37), its basket and
 *              time: waits → Share with the customer / Keep inside (who may decide)
 *              or "Waits for sales"; shared → "The customer sees it"; kept → "Kept inside"
 *   order      as the floor sent them, oldest first (the design's lists keep their order of arrival)
 */

/**
 * owr-s5-32 step 4 (P fplus.js:184 `act = maySell()`) — Share with the customer and Keep inside: the SERVER says whether this person may
 * decide on the floor photos of THIS order (the read's `mayDecide`: files.upload + files.manage, or orders.manage on the order — its
 * commands' own rule). Never the session's permissions (the old `mayShare` guessed files.manage and hid both acts from sales).
 */
export const mayDecideOf = (read: FromTheFloor | null): boolean => read?.mayDecide === true

/** The answer to a late warning: the person who keeps the order's promise (orders.manage). */
export const mayAnswerLate = (permissions: readonly string[]): boolean => permissions.includes('orders.manage')

/** A warning still waits for the office's answer. */
export const lateOpen = (late: Pick<LateWarning, 'state'>): boolean => late.state === 'OPEN'

/** Oldest first, as the floor sent them (ties: by their key, the server's ids sort in time). */
export function oldestFirst<T extends { readonly at: string }>(rows: readonly T[], keyOf: (row: T) => string): T[] {
  return [...rows].sort((a, b) => a.at.localeCompare(b.at) || keyOf(a).localeCompare(keyOf(b)))
}

/** A photo waits for a decision (NEW), reached the customer (SHARED) or was kept inside (KEPT). Shared wins: the customer has it. */
export type PhotoState = 'NEW' | 'SHARED' | 'KEPT'
export const photoStateOf = (photo: Pick<FloorPhoto, 'shared' | 'kept'>): PhotoState => (photo.shared ? 'SHARED' : photo.kept ? 'KEPT' : 'NEW')

/** The card's photos, oldest first. */
export const photosOf = (read: FromTheFloor): FloorPhoto[] => oldestFirst(read.photos, (photo) => photo.fileId)
/** The photos that wait for a decision. */
export const waitingPhotos = (read: FromTheFloor): FloorPhoto[] => photosOf(read).filter((photo) => photoStateOf(photo) === 'NEW')
/** The open late warnings, then the answered ones (quiet lines). */
export const openLates = (read: FromTheFloor): LateWarning[] => oldestFirst(read.late.filter(lateOpen), (late) => late.id)
export const answeredLates = (read: FromTheFloor): LateWarning[] => oldestFirst(read.late.filter((late) => !lateOpen(late)), (late) => late.id)

/** n: what waits for a decision — the waiting photos and the open warnings (P: fresh.length + lates.length). */
export const waitingCount = (read: FromTheFloor): number => waitingPhotos(read).length + openLates(read).length

/** The card's tone (P: `tone: n ? 'yellow' : 'slate'`). */
export const toneOf = (read: FromTheFloor | null): SectionTone => (read && waitingCount(read) > 0 ? 'yellow' : 'slate')

/** The answer's bold start. */
export type FloorLead = { readonly kind: 'waits'; readonly count: number } | { readonly kind: 'nothingWaits' } | { readonly kind: 'nothingYet' }

/**
 * The photos the customer has, in words (P round 36 W3-26): with chat photos "x photos with the customer: a from the floor, b from the
 * chat.", else "a photo(s) shared with the customer.". `fromChat` null (the reader may not read the order's chat): the floor's only.
 */
export type WithCustomer = { readonly kind: 'split'; readonly total: number; readonly floor: number; readonly chat: number } | { readonly kind: 'shared'; readonly count: number }

export interface FloorAnswer {
  readonly lead: FloorLead
  /** The sentence of the photos the customer has, where the design says it; null: none. */
  readonly withCustomer: WithCustomer | null
}

/** The card's ONE answer line (P fplus.js:191). */
export function answerOf(read: FromTheFloor): FloorAnswer {
  const n = waitingCount(read)
  const floor = read.customerPhotos.fromFloor
  const chat = read.customerPhotos.fromChat ?? 0
  const total = floor + chat
  const sentence: WithCustomer = chat > 0 ? { kind: 'split', total, floor, chat } : { kind: 'shared', count: floor }
  if (n > 0) return { lead: { kind: 'waits', count: n }, withCustomer: total > 0 ? sentence : null }
  if (read.photos.length > 0 || answeredLates(read).length > 0) return { lead: { kind: 'nothingWaits' }, withCustomer: sentence }
  return { lead: { kind: 'nothingYet' }, withCustomer: total > 0 ? sentence : null }
}

/**
 * owr-s5-29 step 3 — "Share all n with the customer" (P fplus.js:192 + :214 fphShareAll): only for who may decide (owr-s5-32: the read's
 * `mayDecide`), and only while more than ONE photo waits; the waiting photos in the card's order. Null: no head button.
 */
export function shareAllOf(read: FromTheFloor | null, mayDecide: boolean): string[] | null {
  if (!read || !mayDecide) return null
  const ids = waitingPhotos(read).map((photo) => photo.fileId)
  return ids.length > 1 ? ids : null
}

/** What Share all did: how many went, and the refusal that stopped it (`stopped`), if one did. */
export interface ShareAllOutcome {
  readonly shared: number
  readonly stopped: boolean
  readonly error: unknown
}

/** Share all: ONE share per photo, in order; the first refusal stops the rest (nothing is shared after it). */
export async function shareInOrder(fileIds: readonly string[], share: (fileId: string) => Promise<unknown>): Promise<ShareAllOutcome> {
  let shared = 0
  for (const fileId of fileIds) {
    try {
      await share(fileId)
    } catch (error) {
      return { shared, stopped: true, error }
    }
    shared += 1
  }
  return { shared, stopped: false, error: null }
}

/**
 * A photo's title (P fplus.js:195): the quality step's photo "Quality check · <its step's words>" ("Quality check" without words), a floor
 * note's step; nothing stored (or a kind this web does not know): "Photo" — never a guess.
 * owr-s5-37 step 3 (the lead d3 12-02, "B — follow the design", pick A; P fplus.js:195 `STG(m.step).en`: the department's name): a floor
 * note's step is its DEPARTMENT's long name in the READER's language — the server's `department` drawn by the board's rule
 * (../../model departmentOf → lib/department departmentOfAnswer `.name`: nameI18n[locale], else its name): "Stitching" / "Cucitura",
 * "Quality check" / "Controllo qualità" — never the chip's short word, never the office's operation name. A STEP without `department`
 * (an older server): its `words`. The floor's step bar keeps its short word (not changed here).
 */
export type PhotoTitle = { readonly kind: 'quality'; readonly view: string | null } | { readonly kind: 'step'; readonly step: string } | { readonly kind: 'photo' }

export function photoTitleOf(what: FloorPhoto['what'], locale: string): PhotoTitle {
  const words = what?.words?.trim() || null
  if (what?.kind === 'QUALITY') return { kind: 'quality', view: words }
  if (what?.kind === 'STEP') {
    const step = what.department ? departmentOf(what.department, locale).name.trim() || words : words
    if (step) return { kind: 'step', step }
  }
  return { kind: 'photo' }
}

/** The promise's reason that the customer reads, from the floor's reason (the office may pick another in the window). */
export function promiseReasonFor(floorReason: string): PromiseReasonCode {
  switch (floorReason) {
    case 'MATERIAL':
      return 'MATERIAL_LATE'
    case 'REDO':
      return 'QUALITY'
    case 'MACHINE':
    case 'PEOPLE':
      return 'CAPACITY'
    default:
      return 'PLANNING'
  }
}

/** The new promise the window proposes: the promise moved by the warning's days (a day `YYYY-MM-DD`), or empty without a promise. */
export function proposedPromise(promiseDate: string | null, days: number): string {
  if (!promiseDate) return ''
  const day = new Date(`${promiseDate.slice(0, 10)}T12:00:00.000Z`)
  if (Number.isNaN(day.getTime())) return ''
  day.setUTCDate(day.getUTCDate() + days)
  return day.toISOString().slice(0, 10)
}
