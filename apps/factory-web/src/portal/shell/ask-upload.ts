import type { ApiClient } from '../../lib/api/client'
import { isApiError } from '../../lib/api/errors'
import type { PortalTask } from './api'
import { sendPortalFiles } from './thread/chat-media'

/**
 * PR-16 (video look CUS-02) — "Upload" on a document we asked for by hand. The office asks a partner for a document on a record of theirs
 * (POST /partners/:partyId/tasks: an UPLOAD_DOCUMENT request with no answer of its own, the partner marks it done — platform/portal/tasks
 * sources/office.ts). Its verb said "Upload" and only marked it done: nothing went up. Now the verb opens a window: the file (and a note,
 * if any) goes up on THAT record through the portal's own door for files on a record — the thread's files route, then ONE message of the
 * partner carrying it in the record's conversation (thread/chat-media sendPortalFiles: the file is the record's, shared with the office
 * and this party; the office reads it where it asked) — and only then the request is marked done (with Undo, as before). A request that
 * opens its record (`canMarkDone` false: an expiring document, a refused one, a declaration) keeps its link.
 */

/** A request whose "Upload" opens the window here: a document asked for by hand, which the partner closes itself. */
export const uploadsHere = (task: Pick<PortalTask, 'kind' | 'canMarkDone'>): boolean => task.kind === 'UPLOAD_DOCUMENT' && task.canMarkDone

/** The window: its request, the file picked, the note, and where the send stands. */
export interface AskUploadState {
  readonly taskId: string
  readonly file: File | null
  readonly note: string
  readonly busy: boolean
  /** The file went up and its message too: a retry only marks the request done (the file is never sent twice). */
  readonly sent: boolean
  /** A key of `portal` (`tasks.upload.<…>`), or the API's own words (`words`). */
  readonly problem: { readonly key: string } | { readonly words: string } | null
}

export const askUploadOpen = (taskId: string): AskUploadState => ({ taskId, file: null, note: '', busy: false, sent: false, problem: null })

/** At most this many characters of a note (the conversation's own box takes more; a note is a line or two). */
export const ASK_UPLOAD_NOTE_MAX = 1000

/** The file (and the note) to the request's record: ONE message of the partner carrying it in the record's conversation. Throws the API's refusal. */
export async function uploadAskedDocument(api: ApiClient, task: Pick<PortalTask, 'record'>, state: Pick<AskUploadState, 'file' | 'note'>): Promise<void> {
  if (!state.file) throw new Error('no file')
  await sendPortalFiles(api, task.record.type, task.record.id, [{ blob: state.file, name: state.file.name, contentType: state.file.type || 'application/octet-stream' }], state.note.trim())
}

/** Why the send failed, in words: the API's refusal in the person's language (no right to add files, too many, uploads closed), else ours. */
export function askUploadProblem(error: unknown, sent: boolean): AskUploadState['problem'] {
  if (sent) return { key: 'tasks.upload.notDone' }
  if (isApiError(error) && (error.kind === 'forbidden' || error.kind === 'conflict' || error.kind === 'unavailable') && error.message.trim() !== '') return { words: error.message }
  return { key: 'tasks.upload.failed' }
}
