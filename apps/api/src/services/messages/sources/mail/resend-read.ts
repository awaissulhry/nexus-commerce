/**
 * Messages › mail — reads one received mail from the mail provider (Resend). Its webhook names only the mail; the words, the
 * headers and the files are asked for here, with the key of the business (Settings › Mail), else of the server (RESEND_API_KEY);
 * it needs full access, a key that may only send is refused. READ ONLY. Nothing of a mail is logged or put into an error.
 *
 * Not proven with a real mail yet: the field names of the answer and which headers it carries. So every field is read
 * with care, and a missing one is "not known", never a guess.
 */
import { readingKeys } from './own-box.js'

const API = 'https://api.resend.com/emails/receiving'
const TIMEOUT_MS = 15_000
const MAX_BYTES = 25 * 1024 * 1024

export interface MailFile { id: string; name: string; mime: string | null; bytes: number | null }
export interface ReceivedMail {
  id: string
  /** The mail's own id, "<…@…>"; null = it has none. */
  messageId: string | null
  from: string
  replyTo: string | null
  subject: string
  text: string | null
  html: string | null
  at: Date | null
  files: MailFile[]
  /** Every value of a header, in the order of the mail; the name in any case. */
  header(name: string): string[]
}

export type MailReadProblem = 'unavailable' | 'key' | 'gone' | 'invalid'
const WORDS: Record<MailReadProblem, string> = {
  unavailable: 'The mail service did not answer.',
  key: 'The key of the mail service may not read mails. Paste a key with “Full access” in Settings › Mail.',
  gone: 'The mail service does not have this mail any more.',
  invalid: 'The mail service answered in a form Nexus cannot read.',
}
export class MailReadError extends Error {
  constructor(readonly problem: MailReadProblem) { super(WORDS[problem]); this.name = 'MailReadError' }
}

const record = (value: unknown): Record<string, unknown> => (value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {})
const text = (value: unknown): string | null => (typeof value === 'string' && value.trim() ? value : null)
const first = (value: unknown): string | null => text(Array.isArray(value) ? value[0] : value)

/** Headers come as a map or as a list of { name, value }; a name may stand more than once. */
function headersOf(value: unknown): Map<string, string[]> {
  const entries: [string, unknown][] = Array.isArray(value) ? value.map(record).map((row) => [String(row.name ?? row.key ?? ''), row.value]) : Object.entries(record(value))
  const headers = new Map<string, string[]>()
  for (const [name, given] of entries) {
    const values = (Array.isArray(given) ? given : [given]).filter((v): v is string => typeof v === 'string')
    if (name && values.length) headers.set(name.toLowerCase(), [...(headers.get(name.toLowerCase()) ?? []), ...values])
  }
  return headers
}

export function mailOf(id: string, body: unknown): ReceivedMail {
  const row = record(body)
  const headers = headersOf(row.headers)
  const header = (name: string) => headers.get(name.toLowerCase()) ?? []
  const from = first(row.from) ?? header('from')[0]
  if (!from) throw new MailReadError('invalid')
  const at = new Date(String(row.created_at ?? ''))
  const own = (text(row.message_id) ?? header('message-id')[0] ?? '').trim()
  return {
    id, messageId: /^<[^<>\s]{1,900}>$/.test(own) ? own : /^[^<>\s]+@[^<>\s]+$/.test(own) ? `<${own}>` : null, from, replyTo: first(row.reply_to) ?? header('reply-to')[0] ?? null,
    subject: (text(row.subject) ?? '').replace(/\s+/g, ' ').trim().slice(0, 500), text: text(row.text), html: text(row.html), at: Number.isNaN(at.getTime()) ? null : at, header,
    files: (Array.isArray(row.attachments) ? row.attachments : []).map(record).flatMap((file) => (typeof file.id === 'string' ? [{ id: file.id, name: text(file.filename) ?? 'File', mime: text(file.content_type), bytes: typeof file.size === 'number' ? file.size : null }] : [])),
  }
}

/** `door` BUSINESS: the mail was named with the secret of this business alone, so a mail that only the server's account knows is none of it. */
export async function readMail(id: string, door?: 'BUSINESS'): Promise<ReceivedMail> {
  if (!/^[\w-]{6,100}$/.test(id)) throw new MailReadError('invalid')
  let no = new MailReadError('key')
  // A mail that came in by the mailbox of the server is not known to the account of the business: the next key is asked.
  for (const key of await readingKeys(door)) {
    try { return await readWith(key, id) } catch (error) {
      if (!(error instanceof MailReadError) || (error.problem !== 'key' && error.problem !== 'gone')) throw error
      no = error
    }
  }
  throw no
}
async function readWith(key: string, id: string): Promise<ReceivedMail> {
  let status = 0
  let answer = ''
  try {
    const response = await fetch(`${API}/${id}`, { headers: { Authorization: `Bearer ${key}`, Accept: 'application/json' }, signal: AbortSignal.timeout(TIMEOUT_MS) })
    status = response.status
    if (Number(response.headers.get('content-length') ?? 0) > MAX_BYTES) throw new MailReadError('invalid')
    answer = await response.text()
  } catch (error) {
    throw error instanceof MailReadError ? error : new MailReadError('unavailable')
  }
  if (status === 401 || status === 403) throw new MailReadError('key')
  if (status === 404 || status === 410) throw new MailReadError('gone')
  if (status !== 200) throw new MailReadError('unavailable')
  let body: unknown
  try { body = JSON.parse(answer) } catch { throw new MailReadError('invalid') }
  return mailOf(id, body)
}
