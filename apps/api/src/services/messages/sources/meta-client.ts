/**
 * Messages › Instagram, Messenger — the two reads at Meta: the list of the conversations of the chosen Page (or of the Instagram account
 * linked to it), and the newest messages of one. GET only, through the channel gateway: it takes the chosen Page's own key for each read,
 * refuses every other Page, and holds back when Meta asks to slow down (gateway/meta-page-reads.ts is the list of what may be asked).
 *
 * What Meta gives, and what it does not (messenger-platform/conversations and graph-api/reference/conversation; read by the ads team on
 * 25 October 2026, see marketing/meta-ads/live-messaging.ts; asked again through Meta's own search results on 29 December 2026):
 *   - conversations newest first, without a filter by time: { id, updated_time, participants }. `message_count` and `unread_count` stand
 *     only in Meta's own program library: when Meta refuses them, the list is read without them;
 *   - details of the 20 newest messages of a conversation, never of an older one;
 *   - chats in Instagram's "Requests" that were quiet for 30 days are never given;
 *   - until Meta has checked the app ("Advanced Access"), only chats of people who have a role in the app or the Page. An empty list may
 *     mean only that, and no answer of Meta says so.
 */
import { META_THREAD_ID } from '../../gateway/meta-page-reads.js'
import { MetaReadError, type MetaFailure } from '../../marketing/meta-ads/errors.js'
import { fieldRefused } from '../../marketing/meta-ads/paging.js'
import { metaReadOne } from '../../marketing/meta-ads/read-client.js'
import { META_NAME, META_SETTINGS, type MetaPlatform } from '../meta-window.js'
import type { MetaChatAccount } from './meta-accounts.js'

export type MetaProblem = 'sign_in' | 'right' | 'wait' | 'gone' | 'off' | 'fault'
/** Why a read did not work, in our own words for the Settings page; Meta's words stand in it only when Meta said no. */
export class MetaChatError extends Error {
  constructor(readonly problem: MetaProblem, words: string) { super(words); this.name = 'MetaChatError' }
}

const cut = (words: string) => (words.length > 200 ? `${words.slice(0, 199).trimEnd()}…` : words)
export function chatError(error: unknown, platform: MetaPlatform): MetaChatError {
  if (error instanceof MetaChatError) return error
  const name = META_NAME[platform]
  if (!(error instanceof MetaReadError)) return new MetaChatError('fault', `Nexus could not read ${name}.`)
  const f: MetaFailure = error.failure
  if (f.authLost) return new MetaChatError('sign_in', `The sign-in at Meta ended. Put a new key in ${META_SETTINGS}.`)
  if (f.throttled) return new MetaChatError('wait', 'Meta asked Nexus to wait. The next read goes on.')
  if (f.code === 'PUBLISH_GATED') return new MetaChatError('off', 'Meta is switched off on this server (NEXUS_META_ADS_WRITES). While it is off, no chat is read and no answer goes out.')
  // The gateway asks Meta for the key of the Page before each read; Meta gives it only to somebody with a task on the Page.
  if (f.code === 'META_PAGE_TOKEN_UNAVAILABLE') return new MetaChatError('right', 'Meta gives Nexus no key for your Facebook Page. In Meta: Business settings › System users › your system user › Assign assets › your Page: switch on “Messages”.')
  if (f.code === 'META_PAGE_NOT_CHOSEN') return new MetaChatError('right', `Choose your Facebook Page in ${META_SETTINGS}.`)
  if (f.notFound) return new MetaChatError('gone', 'This chat is not at Meta any more.')
  if (f.permissionDenied) return new MetaChatError('right', `Meta did not let Nexus read the ${name} chats${f.words ? `: “${cut(f.words)}”` : '.'}`)
  if (f.transient || f.origin === 'network') return new MetaChatError('fault', 'Meta did not answer.')
  return new MetaChatError('fault', f.origin === 'meta' ? `Meta had a fault${f.words ? `: “${cut(f.words)}”` : '.'}` : `Nexus could not read ${name}.`)
}

type Row = Record<string, unknown>
const obj = (v: unknown): Row | null => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Row) : null)
const text = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim() : null)
const idOf = (v: unknown): string | null => ((typeof v === 'string' || typeof v === 'number') && String(v).trim() ? String(v).trim() : null)
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : typeof v === 'string' && /^\d{1,9}$/.test(v) ? Number(v) : null)
const rowsOf = (v: unknown): Row[] => (Array.isArray(v) ? v : Array.isArray(obj(v)?.data) ? (obj(v)!.data as unknown[]) : []).flatMap((row) => obj(row) ?? [])
const dateOf = (v: unknown): Date | null => { const at = typeof v === 'string' ? new Date(v) : null; return at && !Number.isNaN(at.getTime()) ? at : null }

export interface MetaPerson { id: string; name: string | null; userName: string | null }
const personOf = (v: unknown): MetaPerson | null => { const row = obj(v); const id = idOf(row?.id); return row && id ? { id, name: text(row.name), userName: text(row.username) } : null }

export interface MetaConversation {
  id: string
  updatedAt: Date | null
  /** null = the chosen account is not in it: this conversation is not ours. */
  buyer: MetaPerson | null
  /** How many messages it has, when Meta says so. */
  count: number | null
  unread: number | null
}
/** Is this side of a chat ours? The Page, or the Instagram account by its number or its name. */
export const isOurs = (account: Pick<MetaChatAccount, 'ownId' | 'pageId' | 'ownUserName'>, person: MetaPerson): boolean =>
  person.id === account.ownId || person.id === account.pageId || (!!account.ownUserName && person.userName?.toLowerCase() === account.ownUserName.toLowerCase())

function conversationOf(account: MetaChatAccount, row: Row): MetaConversation | null {
  const id = text(row.id)
  if (!id || !META_THREAD_ID.test(id)) return null
  const people = rowsOf(row.participants).flatMap((p) => personOf(p) ?? [])
  return { id, updatedAt: dateOf(row.updated_time), buyer: people.some((p) => isOurs(account, p)) ? people.find((p) => !isOurs(account, p)) ?? null : null, count: num(row.message_count), unread: num(row.unread_count) }
}

const PLATFORM = { INSTAGRAM: 'instagram', MESSENGER: 'messenger' } as const
const THREAD = 'id,updated_time,participants'
const THREAD_MORE = ',message_count,unread_count'
const MESSAGE = 'id,created_time,from,to,message'
/** Each of these Meta may refuse; the words of the chat come in without them too. */
const MESSAGE_MORE = ['attachments{id,name,file_url,image_data,video_data}', 'shares{id,name,description,type,url}', 'story', 'is_unsupported']
/** Meta gives the details of the 20 newest messages of a conversation and no more. */
export const MESSAGES_AT_META = 20
const PAGE_OF_CHATS = 50

/**
 * What Meta refused once stays out for this process, by account: the same refusal is not asked for in every read. It is noted only when
 * the read without it worked: a right that is missing refuses everything, and must not cost the pictures after it was given.
 */
const refused = new Map<string, Set<string>>()
const refusedOf = (account: MetaChatAccount) => { const set = refused.get(account.sourceKey) ?? new Set<string>(); refused.set(account.sourceKey, set); return set }
/** For tests. */
export const forgetRefusedFields = (): void => refused.clear()

type Answer = { data?: unknown; paging?: { cursors?: { after?: unknown }; next?: unknown } }
async function ask(account: MetaChatAccount, operation: string, path: string, query: Record<string, string | number>): Promise<{ rows: Row[]; after: string | null }> {
  const { body } = await metaReadOne<Answer>({ connectionId: account.connectionId }, { operation, path, query, triggeredBy: 'cron' })
  const after = body.paging?.next ? text(body.paging.cursors?.after) : null
  return { rows: rowsOf(body.data), after }
}

/** One page of the conversations, newest first. Throws MetaChatError. */
export async function listMetaConversations(account: MetaChatAccount, after: string | null = null): Promise<{ rows: MetaConversation[]; /** Rows Meta gave, also those that are not ours. */ given: number; next: string | null }> {
  if (!account.pageId) throw new MetaChatError('right', `Meta gives Instagram chats only through the Facebook Page of the account. Choose that Page too in ${META_SETTINGS}.`)
  const without = refusedOf(account)
  const read = (fields: string) => ask(account, `messages.${PLATFORM[account.platform]}`, `${account.pageId}/conversations`, { platform: PLATFORM[account.platform], fields, limit: PAGE_OF_CHATS, ...(after ? { after } : {}) })
  try {
    const answer = await read(without.has(THREAD_MORE) ? THREAD : THREAD + THREAD_MORE).catch(async (error: unknown) => {
      if (without.has(THREAD_MORE) || !fieldRefused(error)) throw error
      const less = await read(THREAD)
      without.add(THREAD_MORE)
      return less
    })
    return { rows: answer.rows.flatMap((row) => conversationOf(account, row) ?? []), given: answer.rows.length, next: answer.after }
  } catch (error) { throw chatError(error, account.platform) }
}

export interface MetaFile { name: string | null; kind: 'image' | 'video' | 'audio' | 'file'; url: string }
export interface MetaMessage {
  id: string
  at: Date | null
  from: MetaPerson | null
  text: string
  files: MetaFile[]
  shares: { name: string | null; url: string | null }[]
  /** An answer to our story, or a story that names us. */
  story: 'answer' | 'mention' | null
  /** Meta says that it does not give this kind of message to a program. */
  unsupported: boolean
}
const httpsOf = (v: unknown): string | null => { const url = text(v); return url && /^https:\/\//i.test(url) ? url : null }
function fileOf(row: Row): MetaFile | null {
  const image = httpsOf(obj(row.image_data)?.url)
  const video = httpsOf(obj(row.video_data)?.url)
  const file = httpsOf(row.file_url)
  const url = image ?? video ?? file
  const name = text(row.name)
  return url ? { name, url, kind: image ? 'image' : video ? 'video' : /\.(?:mp3|m4a|aac|ogg|opus|wav|amr)$/i.test(name ?? '') ? 'audio' : 'file' } : null
}
function messageOf(row: Row): MetaMessage | null {
  const id = text(row.id)
  if (!id) return null
  const story = obj(row.story)
  return {
    id, at: dateOf(row.created_time), from: personOf(row.from), text: typeof row.message === 'string' ? row.message : '', files: rowsOf(row.attachments).flatMap((file) => fileOf(file) ?? []),
    shares: rowsOf(row.shares).map((share) => ({ name: text(share.name) ?? text(share.description), url: httpsOf(share.url) })), story: story ? (obj(story.mention) ? 'mention' : 'answer') : null, unsupported: row.is_unsupported === true,
  }
}

/** The newest messages of one conversation, at most 20. `more` = Meta has older ones that it does not give. Throws MetaChatError. */
export async function readMetaConversation(account: MetaChatAccount, conversationId: string): Promise<{ messages: MetaMessage[]; more: boolean }> {
  if (!META_THREAD_ID.test(conversationId)) throw new MetaChatError('gone', 'This chat is not at Meta any more.')
  const without = refusedOf(account)
  const now = new Set(without)
  try {
    for (;;) {
      const extra = MESSAGE_MORE.filter((field) => !now.has(field))
      try {
        const { rows, after } = await ask(account, `messages.${PLATFORM[account.platform]}.one`, `${conversationId}/messages`, { fields: [MESSAGE, ...extra].join(','), limit: MESSAGES_AT_META })
        for (const field of now) without.add(field)
        return { messages: rows.flatMap((row) => messageOf(row) ?? []), more: after !== null }
      } catch (error) {
        // Meta names the field it refuses ("nonexisting field (story)"); when it names none, all of them stay out.
        if (!extra.length || !fieldRefused(error)) throw error
        const named = extra.filter((field) => new RegExp(`\\b${field.split('{')[0]}\\b`).test(error.failure.words ?? error.failure.sentence))
        for (const field of named.length ? named : extra) now.add(field)
      }
    }
  } catch (error) { throw chatError(error, account.platform) }
}
