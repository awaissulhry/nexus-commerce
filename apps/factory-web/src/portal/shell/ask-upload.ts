import { newIdempotencyKey, type ApiClient } from '../../lib/api/client'
import { isApiError } from '../../lib/api/errors'
import { postMessage, type PortalTask } from './api'
import { sendPortalFiles } from './thread/chat-media'

/**
 * PR-16 (video look CUS-02) — "Upload" on a document we asked for by hand. The office asks a partner for a document on a record of theirs
 * (POST /partners/:partyId/tasks: an UPLOAD_DOCUMENT request with no answer of its own, the partner marks it done — platform/portal/tasks
 * sources/office.ts). Its verb said "Upload" and only marked it done: nothing went up. Now the verb opens a window: the file (and a note,
 * if any) goes up on THAT record through the portal's own door for files on a record — the thread's files route, then ONE message of the
 * partner carrying it in the record's conversation (thread/chat-media sendPortalFiles: the file is the record's, shared with the office
 * and this party; the office reads it where it asked) — and only then the request is marked done (with Undo, as before). A request that
 * opens its record (`canMarkDone` false: an expiring document, a refused one, a declaration) keeps its link.
 *
 * PR-20 (video build): the office asks by hand for three more things (ASKABLE_KINDS: an answer, measurements, progress) and each verb only
 * marked the request done too. The same window and the same flow now do each one, on the asked record, before the request is done:
 *   Upload             UPLOAD_DOCUMENT    the file (+ a note) — as PR-16
 *   Send measurements  SEND_MEASUREMENTS  the measurement sheet (+ a note): the same files route with "This is a measurement sheet" ticked
 *                                         (filed MEASUREMENTS: body data, opened in the office only with sales.measurements.view). The
 *                                         portal has no other door for measurements: per-point values come only through the office's
 *                                         measure link (POST /sales/measure-links, office-only), so the sheet is the portal's shape.
 *   Answer             ANSWER_MESSAGE     the answer, ONE message in the record's conversation (POST …/messages, its own key: a retry
 *                                         after a lost answer posts once)
 *   Report progress    REPORT_PROGRESS    a short note, and a photo if you want: the note alone as one message, or with the photo as
 *                                         ONE message carrying it
 * Only the office's own hand asks (`canMarkDone`: the `Ask:` source, the one that the partner closes) open the window; a request another
 * command closes (a workshop's progress on a job, a floor question) keeps its link.
 */

/** What the window does for a request asked for by hand: by its kind. */
export type AskAct = 'UPLOAD' | 'MEASUREMENTS' | 'ANSWER' | 'PROGRESS'

const ACT_OF_KIND: Readonly<Record<string, AskAct>> = Object.freeze({ UPLOAD_DOCUMENT: 'UPLOAD', SEND_MEASUREMENTS: 'MEASUREMENTS', ANSWER_MESSAGE: 'ANSWER', REPORT_PROGRESS: 'PROGRESS' })

/** The window's act for a request the partner closes itself (a request asked for by hand); null: its verb keeps its link. */
export const askActOf = (task: Pick<PortalTask, 'kind' | 'canMarkDone'>): AskAct | null => (task.canMarkDone && Object.hasOwn(ACT_OF_KIND, task.kind) ? ACT_OF_KIND[task.kind]! : null)

/** The group of `portal` words (`tasks.<group>.*`) of each act. */
export const ASK_WORDS: Readonly<Record<AskAct, 'upload' | 'measurements' | 'answer' | 'progress'>> = Object.freeze({ UPLOAD: 'upload', MEASUREMENTS: 'measurements', ANSWER: 'answer', PROGRESS: 'progress' })

/** The window: its request and act, the file picked, the words, and where the send stands. */
export interface AskUploadState {
  readonly taskId: string
  readonly act: AskAct
  readonly file: File | null
  /** The note (Upload, Send measurements: optional) or the words (Answer, Report progress: required). */
  readonly note: string
  readonly busy: boolean
  /** The thing went (the file and its message, or the words): a retry only marks the request done (nothing is sent twice). */
  readonly sent: boolean
  /** The message's Idempotency-Key, one per window: a retry after a lost answer posts the words once. */
  readonly key: string
  /** A key of `portal` (`tasks.<group>.<…>`), or the API's own words (`words`). */
  readonly problem: { readonly key: string } | { readonly words: string } | null
}

export const askUploadOpen = (taskId: string, act: AskAct = 'UPLOAD', key: string = newIdempotencyKey()): AskUploadState => ({ taskId, act, file: null, note: '', busy: false, sent: false, key, problem: null })

/** At most this many characters of a note (the conversation's own box takes more; a note is a line or two). */
export const ASK_UPLOAD_NOTE_MAX = 1000
/** At most this many characters of an answer or a progress note (a message holds 20 000; this is a window, not the conversation). */
export const ASK_WORDS_MAX = 4000

/** The act needs a file (Upload, Send measurements); a progress report takes a photo if one is picked; an answer takes none. */
export const askFileOf = (act: AskAct): 'needed' | 'photo' | null => (act === 'UPLOAD' || act === 'MEASUREMENTS' ? 'needed' : act === 'PROGRESS' ? 'photo' : null)
/** The act needs words (Answer, Report progress); the others take a note if one is written. */
export const askNeedsWords = (act: AskAct): boolean => act === 'ANSWER' || act === 'PROGRESS'

/** What is still missing before the send (a key of `tasks.<group>.*`), or null: it may go. */
export function askMissing(state: Pick<AskUploadState, 'act' | 'file' | 'note' | 'sent'>): 'needFile' | 'needWords' | null {
  if (state.sent) return null
  if (askFileOf(state.act) === 'needed' && !state.file) return 'needFile'
  if (askNeedsWords(state.act) && state.note.trim() === '') return 'needWords'
  return null
}

/**
 * The asked thing to the request's record, as ONE message of the partner in the record's conversation: the file (a measurement sheet for
 * measurements, a photo with a progress note) with the words, or the words alone. Throws the API's refusal.
 */
export async function sendAsked(api: ApiClient, task: Pick<PortalTask, 'record'>, state: Pick<AskUploadState, 'act' | 'file' | 'note' | 'key'>): Promise<void> {
  const { type, id } = task.record
  const words = state.note.trim().slice(0, askNeedsWords(state.act) ? ASK_WORDS_MAX : ASK_UPLOAD_NOTE_MAX)
  if (askFileOf(state.act) === 'needed' && !state.file) throw new Error('no file')
  if (askNeedsWords(state.act) && words === '') throw new Error('no words')
  const file = askFileOf(state.act) === null ? null : state.file
  if (file) {
    await sendPortalFiles(api, type, id, [{ blob: file, name: file.name, contentType: file.type || 'application/octet-stream', ...(state.act === 'MEASUREMENTS' ? { measurementSheet: true } : {}) }], words)
    return
  }
  await postMessage(api, type, id, words, state.key)
}

/** Why the send failed, in words: the API's refusal in the person's language (no right to write or add files, too many, closed), else ours. */
export function askUploadProblem(error: unknown, sent: boolean, act: AskAct = 'UPLOAD'): AskUploadState['problem'] {
  if (sent) return { key: `tasks.${ASK_WORDS[act]}.notDone` }
  // A lost connection has no words of the API (its message is this web's English for the logs): ours.
  if (isApiError(error) && (error.kind === 'forbidden' || error.kind === 'conflict' || error.kind === 'unavailable') && error.code !== 'network' && error.message.trim() !== '') return { words: error.message }
  return { key: `tasks.${ASK_WORDS[act]}.failed` }
}
