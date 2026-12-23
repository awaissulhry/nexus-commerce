import { UNDO_NOTICE_WAIT_MS } from '../../portal/notifications/undo-wait'

/**
 * What the office writes for a customer waits ten seconds on the SERVER before it goes: its writer takes it back with one press, and nobody of the
 * customer has read it — also when the page is closed in the meantime (then it goes by itself). Never for the office's own notes and the floor.
 *
 *   WAITS    its ten seconds: only its writer sees it, with Undo
 *   GOING    taken up: too late to take back here (it can be deleted for everyone, as every own message)
 *   SENT     the message the customer reads, in its writer's name, with every wall asked again
 *   UNDONE   taken back: the words and the files are in the box again
 *   FAILED   it could not go; its writer reads why, and takes the words back into the box
 */

/** How long the server waits: as every act with an Undo, a little longer than the button stands, so a press in its last second still finds it. */
export const CHAT_WAIT_MS = UNDO_NOTICE_WAIT_MS
/** How long the page shows Undo. */
export const CHAT_UNDO_MS = 10_000
/** How long the page still shows Undo for one that waits until `goesAt` (0: no more). */
export const undoLeftMs = (goesAt: Date, now: Date): number => Math.max(0, goesAt.getTime() - (CHAT_WAIT_MS - CHAT_UNDO_MS) - now.getTime())
/** A GOING one nobody finished in this time is taken up again (the one who had it is gone). */
export const CHAT_WAIT_STUCK_MS = 60_000

/** One that still fails this long after its time will not go any more: its writer is told, and has the words back. (A database away for a while fails before it: nothing is given up while nobody can say so.) */
export const CHAT_WAIT_GIVE_UP_MS = 10 * 60_000

export const CHAT_WAIT_STATES = ['WAITS', 'GOING', 'SENT', 'UNDONE', 'FAILED'] as const
export type ChatWaitState = (typeof CHAT_WAIT_STATES)[number]

/** Why one could not go, as the screen says it. */
export const CHAT_WAIT_PROBLEMS = ['CLOSED', 'NO_PORTAL', 'NO_PARTY', 'NAMES_OTHER_CUSTOMER', 'NO_RIGHT', 'FILES', 'OTHER'] as const
export type ChatWaitProblem = (typeof CHAT_WAIT_PROBLEMS)[number]

const isProblem = (code: string): code is ChatWaitProblem => (CHAT_WAIT_PROBLEMS as readonly string[]).includes(code)

/** The problem a refusal is, from its code and the places it names (a file is `body/attachments/<n>`). */
export function chatWaitProblemOf(refusal: { readonly code: string; readonly paths: readonly string[] }): ChatWaitProblem {
  const said = refusal.paths.map((path) => /^refusal\/(.+)$/.exec(path)?.[1]).find((code): code is string => code !== undefined)
  if (said && isProblem(said)) return said
  if (refusal.paths.some((path) => path.startsWith('body/attachments'))) return 'FILES'
  return refusal.code === 'forbidden' || refusal.code === 'not_found' ? 'NO_RIGHT' : 'OTHER'
}

/** Its writer may still take it back: it waits, or it could not go. */
export const mayUndoWait = (state: ChatWaitState): boolean => state === 'WAITS' || state === 'FAILED'

/** Whether it may be taken up now: its time came, or the one who had taken it up never finished. */
export const waitIsDue = (wait: { readonly state: ChatWaitState; readonly goesAt: Date; readonly updatedAt: Date }, now: Date): boolean =>
  wait.state === 'WAITS' ? wait.goesAt.getTime() <= now.getTime() : wait.state === 'GOING' && wait.updatedAt.getTime() + CHAT_WAIT_STUCK_MS <= now.getTime()

/**
 * Who may write to the customer may also send, with that message, the file they put into the box themselves a moment ago, without the right to share every
 * file (isOwnNewFile says which; each one is written down by its writer's name). ONE place turns it off, for the server and for the box.
 */
export const CHAT_SWITCHES: { writerSendsOwnFiles: boolean } = { writerSendsOwnFiles: true }

/** How old a file "of a moment ago" may be: the time a person writes the words beside it. */
export const OWN_FILE_FOR_MS = 60 * 60_000

/** What is asked of a file that its writer puts into a message without the right to share files. */
export interface OwnFile {
  readonly createdById: string | null
  readonly createdAt: Date
  readonly kind: string
  /** What it was filed as (a measurement sheet, a proof, a check's report, …): never one of these. */
  readonly category: string | null
  readonly documentTypeCode: string | null
  /** It shows prices. */
  readonly priced: boolean
  /** A copy of another file, or a later version of one. */
  readonly sourceFileId: string | null
  readonly seriesId: string | null
  /** Another message carries it already: it is a file of the record now. */
  readonly onAMessage: boolean
}

const PUT_IN_THE_BOX = ['PHOTO', 'ATTACHMENT', 'DOCUMENT', 'AUDIO']

/** The writer's own, plain, new file: never another file of the record, never one with prices or a body's measures, never a paper that was filed. */
export const isOwnNewFile = (file: OwnFile, writerId: string, now: Date): boolean =>
  file.createdById === writerId &&
  now.getTime() - file.createdAt.getTime() <= OWN_FILE_FOR_MS &&
  PUT_IN_THE_BOX.includes(file.kind) &&
  file.category === null &&
  file.documentTypeCode === null &&
  !file.priced &&
  file.sourceFileId === null &&
  file.seriesId === null &&
  !file.onAMessage

/** A file with the same content that lies in the factory already. */
export interface TwinFile extends OwnFile {
  /** A body's measures or a photo of a person's body. */
  readonly measures: boolean
  /** One of our own people in the office put it here (never a customer, a mail or the floor). */
  readonly byOffice: boolean
  /** The same person put it into a chat or a note a moment after it came: it was that message's own photo or file. */
  readonly forAMessage: boolean
  /** It is the picture of an order. */
  readonly ordersPicture: boolean
  /** Its content is another customer's (platform/files/content-wall). */
  readonly walled: boolean
  readonly withThisCustomer: boolean
}

/** What our own people put into a chat, a note or the box as their own photo or file: it belongs to nobody, so it holds nothing back. */
const isOurOwnUpload = (twin: TwinFile, writerId: string): boolean =>
  twin.byOffice && !twin.measures && !twin.ordersPicture && isOwnNewFile({ ...twin, onAMessage: false }, twin.createdById ?? '', twin.createdAt) && (twin.forAMessage || (twin.createdById === writerId && !twin.onAMessage))

/**
 * Whether what lies here already holds a new file back, whatever its name is now: a priced paper, a body's measures, or what came from a customer or stands
 * on a customer's record as theirs, taken down, renamed and put into the box, is still that. It holds nothing when it is our own people's photo (a note
 * first, one notice to five customers), or when this customer has it already — but never a paper with prices or measures: everybody there reads the chat.
 */
export function contentIsHeld(twins: readonly TwinFile[], writerId: string): boolean {
  const counted = twins.filter((twin) => !isOurOwnUpload(twin, writerId))
  return counted.some((twin) => twin.priced || twin.measures || twin.walled) || (counted.length > 0 && !counted.some((twin) => twin.withThisCustomer))
}

/** The switch and the file together. */
export const mayOwnFileGo = (file: OwnFile, writerId: string, now: Date): boolean => CHAT_SWITCHES.writerSendsOwnFiles && isOwnNewFile(file, writerId, now)
