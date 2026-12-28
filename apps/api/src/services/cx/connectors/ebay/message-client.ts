/**
 * eBay Message API (REST, `commerce/message/v1`) — the READS: the conversations of one seller account and the messages of
 * one conversation. Nothing here changes anything at eBay, not even "read"; the one write (an answer) is
 * services/messages/adapters/ebay.ts.
 *
 * Every call goes through the channel gateway with the token of exactly this account. The operations are named `message.*`:
 * of those the call ledger keeps no body (gateway/redact.ts), and the gateway drops the query string, so no word and no name
 * of a buyer is written anywhere by a read.
 *
 * What eBay's contract says (its OpenAPI file): `conversation_type` is required (FROM_MEMBERS = people, FROM_EBAY = notices
 * of eBay); at most 50 entries a page; `start_time` works only for FROM_MEMBERS; a conversation names the listing it is
 * about, never the order; the order of the entries is not promised, so no caller may rely on it.
 * What eBay really does (live, 28 December 2026): the list of FROM_EBAY named no `latestMessage`, so no caller may count on it.
 */
import prisma from '../../../../db.js'
import { workspaceIdForQuery } from '../../../../lib/workspace-context.js'
import { ebayGatewayFetch } from '../../../gateway/ebay.js'
import { GatewayRefusal } from '../../../gateway/gateway.js'
import { EBAY_MESSAGE_SCOPE } from './scopes.js'

export const EBAY_MESSAGE_PAGE = 50
export type EbayConversationType = 'FROM_MEMBERS' | 'FROM_EBAY'

export interface EbayMessageMedia { name: string; type: string | null; url: string | null }
export interface EbayMessage {
  /** Null when eBay left it out (the reader then makes a stable one). */
  id: string | null
  text: string
  at: Date | null
  sender: string | null
  recipient: string | null
  /** Has the recipient opened it? Null = eBay did not say. */
  read: boolean | null
  subject: string | null
  media: EbayMessageMedia[]
}
export interface EbayConversation {
  id: string
  type: EbayConversationType
  title: string | null
  /** The eBay item number the conversation is about; null = none named. */
  itemId: string | null
  latest: EbayMessage | null
  /** When it began. Null = eBay did not say. */
  createdAt: Date | null
  /** How many messages in it are not opened yet. Null = eBay did not say. */
  unread: number | null
}
export interface EbayPage<T> { rows: T[]; more: boolean }

export type EbayMessageReadProblem = 'auth_required' | 'scope_missing' | 'rate_limited' | 'not_found' | 'remote_error' | 'transport' | 'invalid_response'
/** Plain words for the Settings page and the ledger: never eBay's body, never a buyer's word. */
const PROBLEM_WORDS: Record<EbayMessageReadProblem, string> = {
  auth_required: 'The eBay sign-in ended.',
  scope_missing: 'eBay did not give Nexus the right to messages.',
  rate_limited: 'eBay asked Nexus to wait before the next read.',
  not_found: 'eBay does not know this conversation.',
  remote_error: 'eBay had a fault.',
  transport: 'eBay did not answer.',
  invalid_response: 'eBay answered in a form Nexus cannot read.',
}
export class EbayMessageReadError extends Error {
  constructor(readonly problem: EbayMessageReadProblem, readonly retryAfterMs?: number) {
    super(PROBLEM_WORDS[problem])
    this.name = 'EbayMessageReadError'
  }
}

export interface EbayMessageAccount { id: string; host: string; signInName: string | null; hasRight: boolean; signedIn: boolean }
/** One eBay account of THIS business; null = not here. Never one another business only shares with it. */
export async function ebayMessageAccount(connectionId: string): Promise<EbayMessageAccount | null> {
  const row = await prisma.channelConnection.findFirst({
    where: { id: connectionId, workspaceId: workspaceIdForQuery(), channelType: 'EBAY' },
    select: { id: true, ebaySignInName: true, grantedScopes: true, connectionMetadata: true, isActive: true, authStatus: true },
  })
  if (!row) return null
  const sandbox = (row.connectionMetadata as { environment?: unknown } | null)?.environment === 'sandbox'
  return {
    id: row.id, host: sandbox ? 'https://api.sandbox.ebay.com' : 'https://api.ebay.com', signInName: row.ebaySignInName?.trim() || null,
    hasRight: row.grantedScopes.includes(EBAY_MESSAGE_SCOPE), signedIn: row.isActive && !['needs_reauth', 'revoked', 'disconnected'].includes(row.authStatus),
  }
}

const record = (value: unknown): Record<string, unknown> => (value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {})
const text = (value: unknown): string | null => (typeof value === 'string' && value.trim() ? value.trim() : null)
const date = (value: unknown): Date | null => { const at = typeof value === 'string' ? new Date(value) : null; return at && !Number.isNaN(at.getTime()) ? at : null }
/** Only an https address is kept: nothing else may ever be opened for a file. */
const httpsUrl = (value: unknown): string | null => { try { return new URL(String(value)).protocol === 'https:' ? String(value) : null } catch { return null } }

function messageOf(value: unknown): EbayMessage {
  const row = record(value)
  return {
    id: text(row.messageId), text: typeof row.messageBody === 'string' ? row.messageBody : '', at: date(row.createdDate), sender: text(row.senderUsername), recipient: text(row.recipientUsername),
    read: typeof row.readStatus === 'boolean' ? row.readStatus : null, subject: text(row.subject),
    media: (Array.isArray(row.messageMedia) ? row.messageMedia : []).map(record).map((file) => ({ name: text(file.mediaName) ?? 'File', type: text(file.mediaType), url: httpsUrl(file.mediaUrl) })),
  }
}

async function read(account: Pick<EbayMessageAccount, 'id' | 'host'>, operation: string, path: string, query: Record<string, string>): Promise<Record<string, unknown>> {
  let answer: Response
  try {
    answer = await ebayGatewayFetch({ connectionId: account.id, url: `${account.host}/commerce/message/v1${path}?${new URLSearchParams(query)}`, operation, kind: 'read', headers: { Accept: 'application/json' }, timeoutMs: 30_000, max429Retries: 0 })
  } catch (error) {
    if (error instanceof GatewayRefusal) throw new EbayMessageReadError(error.code === 'RATE_LIMITED_LOCAL' ? 'rate_limited' : error.outcome === 'held' ? 'auth_required' : 'remote_error', error.retryAfterMs ?? undefined)
    throw new EbayMessageReadError('transport')
  }
  if (answer.status !== 200) {
    await answer.body?.cancel().catch(() => {})
    const wait = Number(answer.headers.get('retry-after'))
    throw new EbayMessageReadError(
      answer.status === 429 ? 'rate_limited' : answer.status === 401 ? 'auth_required' : answer.status === 403 ? 'scope_missing' : answer.status === 404 ? 'not_found' : 'remote_error',
      Number.isFinite(wait) && wait > 0 ? wait * 1000 : undefined)
  }
  const body = await answer.json().catch(() => null)
  if (!body || typeof body !== 'object') throw new EbayMessageReadError('invalid_response')
  return body as Record<string, unknown>
}

/** Is there another page? eBay's `next` or its `total` says so; a page that is not full is the last. */
const hasMore = (body: Record<string, unknown>, offset: number, got: number): boolean =>
  got > 0 && (Boolean(text(body.next)) || (typeof body.total === 'number' ? offset + got < body.total : got === EBAY_MESSAGE_PAGE))

/** One page of conversations. `since` only filters conversations with people (eBay's rule). */
export async function listConversations(account: EbayMessageAccount, input: { type: EbayConversationType; since?: Date | null; offset?: number }): Promise<EbayPage<EbayConversation>> {
  const offset = input.offset ?? 0
  const body = await read(account, 'message.getConversations', '/conversation', {
    conversation_type: input.type, limit: String(EBAY_MESSAGE_PAGE), offset: String(offset),
    ...(input.since && input.type === 'FROM_MEMBERS' ? { start_time: input.since.toISOString() } : {}),
  })
  const list = body.conversations ?? (body.total === 0 ? [] : null)
  if (!Array.isArray(list)) throw new EbayMessageReadError('invalid_response')
  const rows = list.map(record).map((row): EbayConversation => {
    const id = text(row.conversationId)
    if (!id) throw new EbayMessageReadError('invalid_response')
    return { id, type: input.type, title: text(row.conversationTitle), itemId: row.referenceType === 'LISTING' ? text(row.referenceId) : null, latest: row.latestMessage ? messageOf(row.latestMessage) : null, createdAt: date(row.createdDate), unread: typeof row.unreadCount === 'number' ? row.unreadCount : null }
  })
  return { rows, more: hasMore(body, offset, list.length) }
}

/** One page of the messages of a conversation, in eBay's order. */
export async function readConversation(account: EbayMessageAccount, conversation: { id: string; type: EbayConversationType }, offset = 0): Promise<EbayPage<EbayMessage>> {
  const body = await read(account, 'message.getConversation', `/conversation/${encodeURIComponent(conversation.id)}`, { conversation_type: conversation.type, limit: String(EBAY_MESSAGE_PAGE), offset: String(offset) })
  const list = body.messages ?? (body.total === 0 ? [] : null)
  if (!Array.isArray(list)) throw new EbayMessageReadError('invalid_response')
  return { rows: list.map(messageOf), more: hasMore(body, offset, list.length) }
}
