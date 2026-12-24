/**
 * Messages — every read and write the area makes, on the API's address. An answer is `{ data }` or `{ error, code }`: the
 * error is always a sentence a person can act on, the code is what the page acts on (`REFUSAL_WORDS`). A write that must
 * not run twice carries an Idempotency-Key (lib/command-key.ts).
 */
import { getBackendUrl } from '@/lib/backend-url'
import { commandConflictMessage, sendCommand, type CommandKey } from '@/lib/command-key'
import { browserWorkspaceId } from '@/lib/workspaces/paths'

export interface Failure { data: null; error: string; code: string | null; status: number; body: Record<string, unknown> | null }
export type Answer<T> = { data: T; error: null; code: null; status: number; body: null } | Failure

export const UNREACHABLE = 'Nexus could not be reached. Check your connection and try again.'

const object = (value: unknown): Record<string, unknown> | null => (value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null)
const sentence = (value: unknown): string | null => (typeof value === 'string' && /\s/.test(value.trim()) ? value.trim() : null)

const GENERIC = 'Nexus could not do this. Try again.'
/** The part of an error that tells more than "it did not work"; '' = nothing more is known. */
export const moreWords = (error: string): string => (error === GENERIC ? '' : ` ${error}`)

/** What a failed answer means, in words: the server's own sentence when it wrote one, else words for the status. */
export function failureWords(status: number, body: unknown): string {
  const own = sentence(object(body)?.error) ?? sentence(object(body)?.message)
  if (status === 401) return 'Your sign-in has ended. Sign in again, then try again.'
  if (own) return own
  if (status === 403) return 'You do not have the right to do this. Ask an owner.'
  if (status === 404) return 'This chat is not here. It may be deleted, or it belongs to another business.'
  if (status === 409) return 'Somebody changed this in the meantime. It is read again now.'
  if (status === 429) return 'Too many requests at once. Wait a minute, then try again.'
  return GENERIC
}

export const failure = (status: number, body: unknown): Failure => {
  const code = object(body)?.code
  return { data: null, error: failureWords(status, body), code: typeof code === 'string' ? code : null, status, body: object(body) }
}
const nothing: Failure = { data: null, error: UNREACHABLE, code: 'UNREACHABLE', status: 0, body: null }
const ok = <T>(data: T, status: number): Answer<T> => ({ data, error: null, code: null, status, body: null })

const url = (path: string) => `${getBackendUrl()}/api${path}`
const isAbort = (error: unknown) => error instanceof DOMException && error.name === 'AbortError'

/** Read. An aborted read throws (the caller asked for it); everything else answers. */
export async function get<T>(path: string, signal?: AbortSignal): Promise<Answer<T>> {
  try {
    const response = await fetch(url(path), { cache: 'no-store', signal })
    const body: unknown = await response.json().catch(() => null)
    return response.ok && body !== null ? ok(body as T, response.status) : failure(response.status, body)
  } catch (error) {
    if (isAbort(error)) throw error
    return nothing
  }
}

export interface SendOptions {
  /** One slot per press that must not run twice. */
  key?: CommandKey
  /** The page is closing: let the browser finish it. */
  keepalive?: boolean
}
export async function send<T>(method: 'POST' | 'PUT' | 'DELETE' | 'PATCH', path: string, body?: unknown, options: SendOptions = {}): Promise<Answer<T>> {
  const init: RequestInit = { method, keepalive: options.keepalive, ...(body === undefined ? {} : { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }) }
  try {
    if (options.key) {
      const { response, body: answer, conflict } = await sendCommand<unknown>(options.key, url(path), init)
      if (response.ok) return ok(answer as T, response.status)
      return conflict ? { ...failure(response.status, answer), error: commandConflictMessage(conflict, 'message') } : failure(response.status, answer)
    }
    const response = await fetch(url(path), init)
    const answer: unknown = await response.json().catch(() => null)
    return response.ok ? ok(answer as T, response.status) : failure(response.status, answer)
  } catch {
    return nothing
  }
}

/** One file as a form. The browser writes the content type itself. */
export async function upload<T>(path: string, file: File): Promise<Answer<T>> {
  try {
    const form = new FormData()
    form.append('file', file)
    const response = await fetch(url(path), { method: 'POST', body: form })
    const answer: unknown = await response.json().catch(() => null)
    return response.ok ? ok(answer as T, response.status) : failure(response.status, answer)
  } catch {
    return nothing
  }
}
/**
 * The address of a photo or a file for `<img>` and links. They send no headers, so the business stands in the address: a
 * person with two businesses would get "Select a business profile" instead of the photo.
 */
export function fileUrl(href: string): string {
  if (!href.startsWith('/api')) return href
  const business = browserWorkspaceId()
  return `${getBackendUrl()}${href}${business ? `${href.includes('?') ? '&' : '?'}workspaceId=${encodeURIComponent(business)}` : ''}`
}

export const messagesPath = (path: string, query: Record<string, string | null | undefined> = {}): string => {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(query)) if (value) params.set(key, value)
  const text = params.toString()
  return `/messages${path}${text ? `?${text}` : ''}`
}
const id = encodeURIComponent
export const paths = {
  thread: (threadId: string, before?: string) => messagesPath(`/threads/${id(threadId)}`, { before }),
  sendTo: (threadId: string) => messagesPath(`/threads/${id(threadId)}/messages`),
  draft: (threadId: string, draftId?: string | null) => messagesPath(`/threads/${id(threadId)}/draft`, { draftId }),
  writing: (threadId: string) => messagesPath(`/threads/${id(threadId)}/writing`),
  file: (fileId: string) => messagesPath(`/files/${id(fileId)}`),
  addFile: (threadId: string, draftId: string | null) => messagesPath('/files', { threadId, draftId }),
  words: (threadId: string, what: 'draft-ai' | 'translate' | 'size' | 'keep-size') => messagesPath(`/threads/${id(threadId)}/${what}`),
  message: (messageId: string, what: 'undo' | 'again' | 'resolve') => messagesPath(`/messages/${id(messageId)}/${what}`),
  forOrder: (orderId: string) => messagesPath(`/for-order/${id(orderId)}`),
  state: messagesPath('/threads/state'),
}
