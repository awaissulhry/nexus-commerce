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
  /** Its content is another customer's: it stands on their record or in their chat (platform/files/content-wall). */
  readonly walled: boolean
  readonly withThisCustomer: boolean
  /** One of our own people in the office put it here (never a customer, a mail or the floor). */
  readonly byOffice: boolean
  /** The same person put it into a chat or a note a moment after it came: it was that message's own photo or file. */
  readonly forAMessage: boolean
  /** It is the picture of an order. */
  readonly ordersPicture: boolean
  /** A copy that went with a question, of a picture that is nobody's but ours. */
  readonly copyOfOurs: boolean
  /** It was put into a box by mistake and taken out again at once. */
  readonly slipped: boolean
  /** It came with a mail that one of us put into a chat by hand, and went with it when that mail was taken out again (platform/threads/brought-files). */
  readonly takenOut?: boolean
}

/** GOES: nothing to say. ASK: a person says once that it is right for this customer. STAYS: it does not go as a new file. */
export type ContentWord = 'GOES' | 'ASK' | 'STAYS'

const isPlain = (twin: TwinFile): boolean => !twin.measures && !twin.ordersPicture && twin.createdById !== null && isOwnNewFile({ ...twin, onAMessage: false }, twin.createdById, twin.createdAt)

/** The writer's own upload that went nowhere: put into this customer's box twice, or into another box by mistake and taken out again. */
const wentNowhere = (twin: TwinFile, writerId: string): boolean => isPlain(twin) && twin.createdById === writerId && !twin.onAMessage && (!twin.walled || twin.slipped)

/** Our own people's photo or file that another customer's chat holds (it can show their goods, or it is one notice for everybody), or our own colour card that another customer was asked about. Only a person knows. */
const isOurPhotoThere = (twin: TwinFile, writerId: string): boolean => (twin.copyOfOurs && !twin.measures && !twin.ordersPicture) || (twin.byOffice && isPlain(twin) && (twin.forAMessage || (twin.createdById === writerId && !twin.onAMessage)))

/**
 * What another customer's content says about a file that is to go to this one, at every door (a message, a question): what came from them, or stands on
 * their record as their design, picture, paper or file, stays theirs; our own people's photo in their chat is asked about. So is what stood there only with a
 * mail that was put to the wrong customer and taken out again: the person who puts it right says whose it is.
 */
export function anothersContent(twins: readonly TwinFile[], writerId: string): ContentWord {
  const theirs = twins.filter((twin) => twin.walled && !wentNowhere(twin, writerId))
  return theirs.length === 0 ? 'GOES' : theirs.every((twin) => twin.takenOut === true || isOurPhotoThere(twin, writerId)) ? 'ASK' : 'STAYS'
}

/**
 * What lies here already says about a writer's own new file, whatever its name is now. A paper with prices, a body's measures and a filed paper stay: taken
 * down, renamed and put into the box, they are still that. A colleague's file, one on an internal note and our own photo in another customer's chat are
 * asked about, once: what this customer has already goes.
 */
export function contentWord(twins: readonly TwinFile[], writerId: string): ContentWord {
  const counted = twins.filter((twin) => !wentNowhere(twin, writerId))
  if (counted.some((twin) => twin.priced || twin.measures) || anothersContent(counted, writerId) === 'STAYS') return 'STAYS'
  if (counted.length === 0 || counted.some((twin) => twin.withThisCustomer)) return 'GOES'
  return counted.some((twin) => twin.category !== null || twin.documentTypeCode !== null) ? 'STAYS' : 'ASK'
}

/** The switch and the file together. */
export const mayOwnFileGo = (file: OwnFile, writerId: string, now: Date): boolean => CHAT_SWITCHES.writerSendsOwnFiles && isOwnNewFile(file, writerId, now)
