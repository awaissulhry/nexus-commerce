import { isUuid } from '../core/ids'

/**
 * Quiet lines (owb- order workflow, S1 po2.3; design order-workflow § 5zi F, R61 a): ONE rule — a small line in the middle of an
 * order's chat, with the time and no bubble, only for the few changes the other side must know: the picture, a line added, changed
 * or taken out after Send, a new own column, the promised date, a file both sides can open. Silent for a draft, a cost, a rate, a
 * floor step, a team, an office-only file. Several of one side inside QUIET_GROUP_MINUTES are ONE line (grouped when the feed is
 * read: messages are append-only). Never counted as unread.
 *
 * A quiet line is a SYSTEM message shared with the customer (audience PARTNER) carrying `eventKey` (one of QUIET_LINE_KEYS) and
 * `eventArgs` (ids and short values only, never words: the web draws them in EN/IT; ONE JSON object — the database's guard G12).
 * `eventArgs.by` says which side caused it (CUSTOMER or FACTORY). owb-po-f1b: `eventArgs.actorId` keeps the person who caused it;
 * `feedEventOf` never answers it (no reader reads the id). The OFFICE feed names them (`who`). owr-s1-c2 (finish audit CHAT row 2, the
 * lead's word 12-03; prototype chat.js:47 sysLine, core.js:491): the PORTAL's feed names them too, as a face, ONLY when THE face rule
 * names that person for the portal reader — the reader ("You …"), the customer's own people, an office person the owner gave to the
 * customer; anyone else (an office person not given to it, a floor worker, the system) stays the side ("The factory"). The keys below
 * are the list the web may copy.
 */

// owr-s1-2 (S1 THE CHAT, S1-contract § 1 "Quiet lines"): + a person added to / taken out of a chat (an order's or a group's people);
// args `{ by, actorId (office feed only), whom }` — `whom` is answered as a face (`event.whom`), never as an argument on the portal.
// owr-s1-c6 (finish audit CHAT rows 3 + 4, agreed with S2 12-03): the lines say WHAT changed, as the prototype (rec.js:429,
// files.js:85, oplus.js:127, files.js:89) — the writers (S2) add short values the web draws: quiet.promiseSet { from?, to } (days
// YYYY-MM-DD: "changed the promised date: 12 Dec → 19 Dec"), quiet.fileShared { fileName }, quiet.ownColumnAdded { columnName }; a line
// written before has none and reads as before. + quiet.fileAskedAgain { by, actorId, what, why }: "asked again for the file “X”: why",
// only for an ask between the customer and the factory; `what` and `why` cut to 100 characters by the writer (quietArgsFit).
// s3-files (owner round 2026-12-17, Session 3 PR 1, N11/N31): + a file both sides open renamed { by, actorId, from?, to? }, replaced by a
// new version { by, actorId, fileName? }, removed { by, actorId, fileName? } or put back { by, actorId, fileName? } — written only when
// the file's visibility includes PARTNER; a priced file carries no name (the web says "a file").
export const QUIET_LINE_KEYS = ['quiet.pictureSet', 'quiet.lineAdded', 'quiet.lineChanged', 'quiet.lineTakenOut', 'quiet.ownColumnAdded', 'quiet.promiseSet', 'quiet.fileShared', 'quiet.personAdded', 'quiet.personTakenOut', 'quiet.fileAskedAgain', 'quiet.fileRenamed', 'quiet.fileReplaced', 'quiet.fileRemoved', 'quiet.filePutBack'] as const
export type QuietLineKey = (typeof QUIET_LINE_KEYS)[number]

export const QUIET_SIDES = ['CUSTOMER', 'FACTORY'] as const
export type QuietSide = (typeof QUIET_SIDES)[number]

export const QUIET_GROUP_MINUTES = 10

/** owb-po-f1b: the argument that keeps the person who caused the line (the office reads their name; never answered as an argument). */
export const QUIET_ACTOR_ARG = 'actorId'

/**
 * Session 6 (Owner round 2026-12-17, N22): the quiet lines about ONE file: each keeps the file's id (`fileId`), and most its name. A reader
 * reads such a line only when they may open that file (the API's platform/threads/file-sight). `quiet.fileAskedAgain` is about an ask, not
 * a file: its words are the ask's.
 */
export const QUIET_FILE_KEYS = ['quiet.pictureSet', 'quiet.fileShared', 'quiet.fileRenamed', 'quiet.fileReplaced', 'quiet.fileRemoved', 'quiet.filePutBack'] as const satisfies readonly QuietLineKey[]

/** Session 6 (N22): the file id a quiet line keeps. */
export const QUIET_FILE_ARG = 'fileId'

/** A quiet line's arguments: ids and short values only (≤ 10 keys, a string ≤ 100 characters). */
export type QuietArgs = Readonly<Record<string, string | number>>

export const isQuietLineKey = (value: unknown): value is QuietLineKey => typeof value === 'string' && (QUIET_LINE_KEYS as readonly string[]).includes(value)

/** Whether the arguments are as a quiet line may carry them (never words, never more than a few short values). */
export function quietArgsFit(args: Readonly<Record<string, unknown>>): boolean {
  const entries = Object.entries(args)
  return entries.length <= 10 && entries.every(([key, value]) => /^[a-z][A-Za-z0-9]{0,39}$/.test(key) && ((typeof value === 'string' && value.length <= 100) || (typeof value === 'number' && Number.isFinite(value))))
}

/** The longest text value a quiet line's argument may carry (quietArgsFit). */
export const QUIET_TEXT_MAX = 100

/**
 * owr-s2-c6 (S2's writers of S1's args): a short text value as a quiet line may carry it — trimmed, one line, cut to 100 characters
 * with "…" (a file's or a column's name, the words of a file ask and the customer's why). Pure.
 */
export function quietText(value: string): string {
  const flat = value.replace(/\s+/g, ' ').trim()
  return flat.length <= QUIET_TEXT_MAX ? flat : `${flat.slice(0, QUIET_TEXT_MAX - 1).trimEnd()}…`
}

/** The stored body of a quiet line: plain English words for a reader that draws no event (the web draws its own EN/IT words). */
export const QUIET_LINE_BODY: Readonly<Record<QuietLineKey, string>> = Object.freeze({
  'quiet.pictureSet': 'The picture of the order changed.',
  'quiet.lineAdded': 'A line was added.',
  'quiet.lineChanged': 'A line was changed.',
  'quiet.lineTakenOut': 'A line was taken out.',
  'quiet.ownColumnAdded': 'A column of your own was added.',
  'quiet.promiseSet': 'The promised date was set.',
  'quiet.fileShared': 'A file was shared.',
  'quiet.personAdded': 'A person was added to the chat.',
  'quiet.personTakenOut': 'A person was taken out of the chat.',
  'quiet.fileAskedAgain': 'A file was asked for again.',
  'quiet.fileRenamed': 'A file was renamed.',
  'quiet.fileReplaced': 'A file was replaced by a new version.',
  'quiet.fileRemoved': 'A file was removed.',
  'quiet.filePutBack': 'A file was put back.',
})

/** owr-s1-2: the argument that names the person a quiet line is about (added, taken out): a face in every feed, never an argument on the portal. */
export const QUIET_WHOM_ARG = 'whom'

/** owr-s1-2: the person a quiet line is about (its `whom`); null: none, or not a quiet line. */
export function quietWhomOf(row: Pick<FeedRow, 'eventKey' | 'eventArgs'>): string | null {
  if (!isQuietLineKey(row.eventKey) || row.eventArgs === null || typeof row.eventArgs !== 'object') return null
  const whom = (row.eventArgs as Record<string, unknown>)[QUIET_WHOM_ARG]
  return typeof whom === 'string' && whom !== '' ? whom : null
}

/**
 * Session 6 (N22): the file a quiet line is about. null: the line is about no file (another key, an ordinary message, or a picture taken
 * off: an empty id). `fileId` null: the line is about a file but keeps no id to check it by.
 */
export function quietFileOf(row: Pick<FeedRow, 'eventKey' | 'eventArgs'>): { readonly fileId: string | null } | null {
  if (row.eventKey === null || !(QUIET_FILE_KEYS as readonly string[]).includes(row.eventKey)) return null
  const value = row.eventArgs !== null && typeof row.eventArgs === 'object' ? (row.eventArgs as Record<string, unknown>)[QUIET_FILE_ARG] : undefined
  if (row.eventKey === 'quiet.pictureSet' && value === '') return null
  return { fileId: typeof value === 'string' && isUuid(value) ? value : null }
}

/**
 * owr-s1-2: a quiet line's arguments as the PORTAL reads them — without `whom` (a person's id never reaches the portal). `line`: the line's key; a file
 * the FACTORY renamed says no name, neither the one before (often the reason it was renamed) nor the new one: the list of files says what it is called.
 */
export function portalQuietArgs(args: Readonly<Record<string, string | number>>, line: string | null = null): Record<string, string | number> {
  const renamed = line === 'quiet.fileRenamed' && args.by !== 'CUSTOMER'
  const out: Record<string, string | number> = {}
  for (const [key, value] of Object.entries(args)) if (key !== QUIET_WHOM_ARG && !(renamed && (key === 'from' || key === 'to'))) out[key] = value
  return out
}

export interface FeedRow {
  readonly id: string
  readonly at: Date
  readonly eventKey: string | null
  readonly eventArgs: unknown
}

const sideOf = (args: unknown): unknown => (args !== null && typeof args === 'object' ? (args as Record<string, unknown>).by : undefined)

/**
 * The grouping at read time, over a page of the feed NEWEST FIRST: a quiet line of the same key and side as the quiet line kept just
 * before it (no ordinary message between them) and within QUIET_GROUP_MINUTES of it is dropped, and the kept one counts it. Answers
 * the dropped ids and, per kept quiet line, how many lines it stands for (1 or more).
 */
export function groupQuietLines(rows: readonly FeedRow[]): { readonly dropped: ReadonlySet<string>; readonly counts: ReadonlyMap<string, number> } {
  const dropped = new Set<string>()
  const counts = new Map<string, number>()
  let kept: FeedRow | null = null
  for (const row of rows) {
    if (row.eventKey === null) {
      kept = null
      continue
    }
    if (kept !== null && kept.eventKey === row.eventKey && sideOf(kept.eventArgs) === sideOf(row.eventArgs) && Math.abs(kept.at.getTime() - row.at.getTime()) <= QUIET_GROUP_MINUTES * 60_000) {
      dropped.add(row.id)
      counts.set(kept.id, (counts.get(kept.id) ?? 1) + 1)
      continue
    }
    kept = row
    counts.set(row.id, 1)
  }
  return { dropped, counts }
}

/** A message's event as the feed shows it (null: an ordinary message). */
export function feedEventOf(row: Pick<FeedRow, 'id' | 'eventKey' | 'eventArgs'>, counts: ReadonlyMap<string, number>): { key: QuietLineKey; args: Record<string, string | number>; count: number } | null {
  if (!isQuietLineKey(row.eventKey)) return null
  const raw = row.eventArgs !== null && typeof row.eventArgs === 'object' ? (row.eventArgs as Record<string, unknown>) : {}
  const args: Record<string, string | number> = {}
  for (const [key, value] of Object.entries(raw)) if (key !== QUIET_ACTOR_ARG && (typeof value === 'string' || typeof value === 'number')) args[key] = value
  return { key: row.eventKey, args, count: counts.get(row.id) ?? 1 }
}

/** owb-po-f1b: the person who caused a quiet line (its `actorId`), for the office feed's `who`; null: none kept, or not a quiet line. */
export function quietActorOf(row: Pick<FeedRow, 'eventKey' | 'eventArgs'>): string | null {
  if (!isQuietLineKey(row.eventKey) || row.eventArgs === null || typeof row.eventArgs !== 'object') return null
  const actor = (row.eventArgs as Record<string, unknown>)[QUIET_ACTOR_ARG]
  return typeof actor === 'string' && actor !== '' ? actor : null
}
