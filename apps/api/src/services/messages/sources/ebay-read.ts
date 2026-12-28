/**
 * Messages › eBay — brings the conversations of every connected eBay account into the chats. READ ONLY at eBay: nothing is
 * sent, nothing is marked as read there. Off unless NEXUS_ENABLE_EBAY_MESSAGES_READ=1 (every process reads the same switch).
 *
 *   syncAllEbay            every account of this business, one after the other (jobs/messages-ebay-read.job.ts, 5 minutes)
 *   syncEbay               one account: conversations with people since the last good read, and eBay's own notices
 *   readEbayConversation   one conversation, read back from eBay (a push notice only says "look here")
 *   refreshEbayChatSoon    the chat a person just opened, in the background
 *
 * NOTHING GETS LOST, NOTHING COMES TWICE
 *   - The start of a read moves on only after a complete good read; the next one starts 10 minutes earlier than that.
 *   - A conversation is written from its oldest message to its newest. So a message that was READ from eBay proves that every
 *     message before it is here too. An answer Nexus sent itself proves nothing: the buyer may have written just before it.
 *   - The same message twice is one row (thread-store.ts, the unique key on eBay's message id).
 *   - Nothing is read again and again either: a conversation that the list shows just as it did when it was read is left alone, and a
 *     notice of eBay that is here stays as it is. (Live, 28 December 2026: the list of notices names no newest message, so the same 150
 *     were read every 5 minutes, and the start of the read never moved.)
 *   - Who wrote is asked twice: with `start_time`, and by the newest conversations without it. eBay's filter alone is not trusted.
 *   - One conversation that cannot be read does not stop the others: the account shows it, and the next run tries again.
 *
 * Our own answers written on eBay's page come in as ours, and settle a send Nexus was not sure about.
 */
import { createHash } from 'node:crypto'
import prisma from '../../../db.js'
import { workspaceIdForQuery } from '../../../lib/workspace-context.js'
import { logger } from '../../../utils/logger.js'
import { envEnabled } from '../../../utils/env-flag.js'
import {
  EbayMessageReadError, ebayMessageAccount, listConversations, readConversation,
  type EbayConversation, type EbayMessage, type EbayMessageAccount,
} from '../../cx/connectors/ebay/message-client.js'
import { threadKeys } from '../thread-rules.js'
import { upsertIncoming, type IncomingMessage } from '../thread-store.js'
import { htmlToPlain, looksLikeHtml, tidy } from './plain-text.js'
import { ensureEbaySources } from './source-store.js'

export const EBAY_READ_SWITCH = 'NEXUS_ENABLE_EBAY_MESSAGES_READ'
export const ebayReadOn = (): boolean => envEnabled(EBAY_READ_SWITCH)

const MINUTE = 60_000
const OVERLAP_MS = 10 * MINUTE
const FIRST_READ_DAYS = 30
/** One run of one account stops here and goes on in the next one: a first read can hold hundreds of conversations. */
const MAX_CONVERSATIONS_A_RUN = 150
const MAX_LIST_PAGES = 20
/** The newest conversations, listed without a start time: so many pages of 50 in each run. */
const MAX_NEWEST_PAGES = 4
const MAX_MESSAGE_PAGES = 40

export type EbayReadState = 'read' | 'more' | 'connect_again' | 'off' | 'failed'
/** How many conversations the lists named: with buyers since the last read, with buyers by the newest ones, and notices of eBay. */
export interface EbayListed { people: number; newest: number; notices: number }
export interface EbayReadResult { state: EbayReadState; chats: number; messages: number; listed: EbayListed; words?: string }
class EbayNameChanged extends Error {
  constructor() { super('eBay shows another name for this account than Nexus knows. Connect the account again.'); this.name = 'EbayNameChanged' }
}

type Conversation = Pick<EbayConversation, 'id' | 'type' | 'title' | 'itemId'>
/** `proof`: it came by a read of eBay, so everything before it is here. */
interface Known { proof: boolean; readByBuyer: boolean }
const same = (a: string | null, b: string | null): boolean => !!a && !!b && a.toLowerCase() === b.toLowerCase()

/** eBay's id, or one made of what the message says when eBay left it out (the same message gives the same id again). */
const messageId = (conversationId: string, message: EbayMessage): string =>
  message.id ?? `none-${createHash('sha256').update(JSON.stringify([conversationId, message.at?.toISOString() ?? null, message.sender, message.text])).digest('hex').slice(0, 40)}`

async function knownMessages(ids: string[]): Promise<Map<string, Known>> {
  const rows = ids.length ? await prisma.buyerMessage.findMany({ where: { channel: 'EBAY', externalMessageId: { in: ids } }, select: { externalMessageId: true, direction: true, via: true, readByBuyerAt: true } }) : []
  return new Map(rows.map((row) => [row.externalMessageId!, { proof: row.direction === 'IN' || row.via === 'channel', readByBuyer: row.readByBuyerAt !== null }]))
}

/** Every message of a conversation Nexus may not have yet: page by page, until a page proves that the older ones are here. */
async function missingMessages(account: EbayMessageAccount, conversation: Conversation): Promise<{ messages: EbayMessage[]; known: Map<string, Known> }> {
  const messages: EbayMessage[] = []
  const known = new Map<string, Known>()
  for (let page = 0; page < MAX_MESSAGE_PAGES; page++) {
    const { rows, more } = await readConversation(account, conversation, messages.length)
    messages.push(...rows)
    const here = await knownMessages(rows.map((row) => messageId(conversation.id, row)))
    for (const [id, row] of here) known.set(id, row)
    const newestFirst = rows.length > 1 && !!rows[0].at && !!rows[rows.length - 1].at && rows[0].at > rows[rows.length - 1].at!
    if (!more || (newestFirst && [...here.values()].some((row) => row.proof))) return { messages, known }
  }
  throw new EbayMessageReadError('invalid_response')
}

const MIME: Record<string, string> = { PDF: 'application/pdf', DOC: 'application/msword', TXT: 'text/plain' }
const PICTURE: Record<string, string> = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif', webp: 'image/webp' }
const mimeOf = (type: string | null, name: string): string | null => MIME[type ?? ''] ?? PICTURE[name.split('.').pop()?.toLowerCase() ?? ''] ?? (type === 'IMAGE' ? 'image/jpeg' : null)

/** One message as the store takes it; null = neither side of it is this account, so Nexus cannot say who wrote it. */
export function incomingOf(input: { account: EbayMessageAccount; sourceId: string | null; conversation: Conversation; message: EbayMessage; now: Date }): IncomingMessage | null {
  const { account, conversation, message } = input
  const notice = conversation.type === 'FROM_EBAY'
  const ours = !notice && same(message.sender, account.signInName)
  if (!notice && !ours && !same(message.recipient, account.signInName)) return null
  const buyer = notice ? null : ours ? message.recipient : message.sender
  return {
    channel: 'EBAY', threadKey: threadKeys.ebay(account.id, conversation.id), externalThreadId: conversation.id, externalMessageId: messageId(conversation.id, message), connectionId: account.id, sourceId: input.sourceId,
    from: notice ? 'CHANNEL' : ours ? 'US' : 'BUYER', route: 'EBAY', kind: notice ? 'SYSTEM' : 'BUYER',
    // A buyer's words stay as typed; eBay's own notices are HTML letters.
    body: notice && looksLikeHtml(message.text) ? htmlToPlain(message.text) : tidy(message.text),
    subject: message.subject ?? conversation.title, at: message.at ?? input.now, buyerName: buyer, replyTo: buyer, itemId: conversation.itemId,
    readByBuyerAt: ours && message.read ? input.now : null,
    files: message.media.flatMap((file) => (file.url ? [{ name: file.name, mime: mimeOf(file.type, file.name), sourceRef: file.url }] : [])),
  }
}

/** Reads one conversation and writes what is new, oldest first. */
async function bringIn(account: EbayMessageAccount, sourceId: string | null, conversation: Conversation, now: Date): Promise<{ isNew: number; lastInAt: Date | null }> {
  const { messages, known } = await missingMessages(account, conversation)
  const time = (message: EbayMessage) => message.at?.getTime() ?? now.getTime()
  const rows = [...messages].sort((a, b) => time(a) - time(b)).map((message) => incomingOf({ account, sourceId, conversation, message, now }))
  if (rows.some((row) => row === null)) throw new EbayNameChanged()
  // No chat has this conversation yet, but a message of ours may be here already: eBay's answer to a first message names no
  // conversation. Then every message goes to the store, which finds the chat we started.
  const chat = await prisma.buyerThread.findFirst({ where: { threadKey: threadKeys.ebay(account.id, conversation.id) }, select: { id: true } })
  let isNew = 0
  let lastInAt: Date | null = null
  for (const incoming of rows as IncomingMessage[]) {
    if (incoming.from === 'BUYER') lastInAt = incoming.at
    const before = known.get(incoming.externalMessageId)
    // Known already, and nothing to add: no write and no hint, or an open page would read itself again and again.
    if (chat && before && (before.readByBuyer || !incoming.readByBuyerAt)) continue
    if ((await upsertIncoming(incoming)).isNew) isNew++
  }
  return { isNew, lastInAt }
}
/** When something last happened in it, as the list says: its newest message, else the day it began. Null = the list names no time. */
const momentOf = (c: EbayConversation): Date | null => c.latest?.at ?? c.createdAt

/** How the list showed a conversation when it was read well: by account and conversation, in this process. Empty after a start: one read more. */
const readAs = new Map<string, string>()
const READ_AS_MOST = 20_000
const keyOf = (account: EbayMessageAccount, c: Conversation) => `${account.id}:${c.id}`
/** What changes in the list when a message comes: the newest message; where the list does not name it, only how many are not opened yet. */
const looksOf = (c: EbayConversation): string => createHash('sha256').update(JSON.stringify([c.latest && [c.latest.id, c.latest.at?.toISOString() ?? null, c.latest.sender, c.latest.text, c.latest.read], c.unread])).digest('hex')
const noteRead = (account: EbayMessageAccount, c: EbayConversation): void => {
  if (readAs.size >= READ_AS_MOST) readAs.clear()
  readAs.set(keyOf(account, c), looksOf(c))
}

/**
 * The conversations that may hold something Nexus does not have: all but those whose newest message was read already, those the list shows
 * as it did at the last read, and notices of eBay that are here (one letter each; the list names no newest message for them).
 * `since`: eBay says that something came in these since the last read. Without a newest message in the list that word counts.
 */
async function toRead(account: EbayMessageAccount, conversations: EbayConversation[], since: ReadonlySet<string>): Promise<EbayConversation[]> {
  const known = await knownMessages(conversations.flatMap((c) => (c.latest ? [messageId(c.id, c.latest)] : [])))
  const silent = conversations.filter((c) => c.type === 'FROM_EBAY' && !c.latest).map((c) => threadKeys.ebay(account.id, c.id))
  const here = new Set(silent.length ? (await prisma.buyerThread.findMany({ where: { threadKey: { in: silent } }, select: { threadKey: true } })).map((t) => t.threadKey) : [])
  return conversations.filter((c) => {
    if (here.has(threadKeys.ebay(account.id, c.id))) return false
    if ((c.latest || !since.has(c.id)) && readAs.get(keyOf(account, c)) === looksOf(c)) return false
    const row = c.latest ? known.get(messageId(c.id, c.latest)) : undefined
    const readSince = !!row && !row.readByBuyer && !!c.latest!.read && same(c.latest!.sender, account.signInName)
    return !row?.proof || readSince
  })
}

/** What the Settings page may say about a failed read: our own words, never a body or an unknown error's text. */
const wordsOf = (error: unknown): string => (error instanceof EbayMessageReadError || error instanceof EbayNameChanged ? error.message : 'Nexus could not store what eBay sent.')

/** One account. Never throws: the outcome stands on its row (MessageSource) and in the result. */
export async function syncEbay(source: { id: string; connectionId: string; cursorAt: Date | null }, now = new Date()): Promise<EbayReadResult> {
  const result: EbayReadResult = { state: 'read', chats: 0, messages: 0, listed: { people: 0, newest: 0, notices: 0 } }
  const account = await ebayMessageAccount(source.connectionId)
  if (!account || !account.signedIn || !account.hasRight) return { ...result, state: 'connect_again' }
  let lastInAt: Date | null = null
  let failed: unknown = null
  const since = new Date((source.cursorAt?.getTime() ?? now.getTime() - FIRST_READ_DAYS * 24 * 60 * MINUTE) - OVERLAP_MS)

  const readAll = async (conversations: EbayConversation[], came: ReadonlySet<string> = new Set()): Promise<void> => {
    for (const conversation of await toRead(account, conversations, came)) {
      if (result.chats >= MAX_CONVERSATIONS_A_RUN) { result.state = 'more'; return }
      result.chats++
      try {
        const got = await bringIn(account, source.id, conversation, now)
        result.messages += got.isNew
        noteRead(account, conversation)
        if (got.lastInAt && (!lastInAt || got.lastInAt > lastInAt)) lastInAt = got.lastInAt
      } catch (error) {
        // Gone at eBay between the list and the read: nothing is there to bring in.
        if (error instanceof EbayMessageReadError && error.problem === 'not_found') continue
        if (error instanceof EbayMessageReadError && ['auth_required', 'scope_missing', 'rate_limited'].includes(error.problem)) throw error
        failed ??= error
        logger.warn('messages: an eBay conversation could not be read', { connectionId: account.id, conversationId: conversation.id, reason: error instanceof EbayMessageReadError ? error.problem : error instanceof Error ? error.name : 'unknown' })
      }
    }
  }
  try {
    if (!account.signInName) throw new EbayNameChanged()
    // The whole list first: a conversation that gets a message while we page moves in the list, and another would be skipped.
    const people: EbayConversation[] = []
    for (let page = 0; ; page++) {
      if (page === MAX_LIST_PAGES) { result.state = 'more'; break }
      const { rows, more } = await listConversations(account, { type: 'FROM_MEMBERS', since, offset: page * 50 })
      people.push(...rows)
      if (!more) break
    }
    const newest = await newestOf(account, 'FROM_MEMBERS', since, source.cursorAt ? MAX_NEWEST_PAGES : MAX_LIST_PAGES)
    const buyers = new Map([...newest, ...people].map((c) => [c.id, c]))
    const notices = await newestOf(account, 'FROM_EBAY', since, MAX_NEWEST_PAGES)
    const came = new Set(people.map((c) => c.id))
    result.listed = { people: came.size, newest: newest.length, notices: notices.length }
    // Buyers first: a run stops after 150, and a notice may wait.
    await readAll([...buyers.values()], came)
    await readAll(notices)
  } catch (error) {
    failed = error
  }
  const complete = !failed && result.state === 'read'
  // eBay's "wait" is no fault: the account shows how old its last read is, and the next run goes on.
  const waits = failed instanceof EbayMessageReadError && failed.problem === 'rate_limited'
  await prisma.messageSource.updateMany({
    where: { id: source.id },
    data: { ...(complete ? { cursorAt: now } : {}), ...(failed ? {} : { lastReadAt: now }), ...(waits ? {} : { lastReadError: failed ? wordsOf(failed) : null }), ...(lastInAt ? { lastInAt } : {}) },
  })
  return failed ? { ...result, state: 'failed', words: wordsOf(failed) } : result
}

/**
 * The conversations of a kind in which something happened since then, listed without a start time (the notices of eBay take none). The pages
 * end when a page, newest first, reaches older ones. One without any time is kept: `toRead` leaves it alone once it is here.
 */
async function newestOf(account: EbayMessageAccount, type: EbayConversation['type'], since: Date, pages: number): Promise<EbayConversation[]> {
  const found: EbayConversation[] = []
  for (let page = 0; page < pages; page++) {
    const { rows, more } = await listConversations(account, { type, offset: page * 50 })
    // One that began long ago can hold a new message: when the list does not name its newest one, what is not opened yet counts too.
    found.push(...rows.filter((c) => { const at = momentOf(c); return !at || at >= since || (type === 'FROM_MEMBERS' && !c.latest?.at && (c.unread ?? 0) > 0) }))
    const times = rows.map((c) => momentOf(c)?.getTime() ?? Infinity)
    const newestFirst = times.every((time, i) => i === 0 || time <= times[i - 1])
    if (!more || (newestFirst && times[times.length - 1] < since.getTime())) break
  }
  return [...new Map(found.map((c) => [c.id, c])).values()]
}

const running = new Set<string>()
export interface EbayRunSummary { accounts: number; read: number; more: number; connectAgain: number; off: number; failed: number; chats: number; messages: number; listed: EbayListed; skipped?: boolean }
/** Every eBay account of this business. A run that is still busy (a first read) is not started a second time beside itself. */
export async function syncAllEbay(now = new Date()): Promise<EbayRunSummary> {
  const summary: EbayRunSummary = { accounts: 0, read: 0, more: 0, connectAgain: 0, off: 0, failed: 0, chats: 0, messages: 0, listed: { people: 0, newest: 0, notices: 0 } }
  const business = workspaceIdForQuery()
  if (running.has(business)) return { ...summary, skipped: true }
  running.add(business)
  try {
    for (const source of await ensureEbaySources()) {
      summary.accounts++
      const result: EbayReadResult = source.isOn ? await syncEbay(source, now) : { state: 'off', chats: 0, messages: 0, listed: { people: 0, newest: 0, notices: 0 } }
      summary.chats += result.chats
      summary.messages += result.messages
      for (const kind of ['people', 'newest', 'notices'] as const) summary.listed[kind] += result.listed[kind]
      summary[({ read: 'read', more: 'more', connect_again: 'connectAgain', off: 'off', failed: 'failed' } as const)[result.state]]++
    }
    return summary
  } finally {
    running.delete(business)
  }
}

/** One conversation by its number, for a push notice: only eBay's own answer is believed. False = this account has none. */
export async function readEbayConversation(connectionId: string, conversationId: string, type: Conversation['type'] = 'FROM_MEMBERS', now = new Date()): Promise<boolean> {
  const account = await ebayMessageAccount(connectionId)
  if (!account || !account.signedIn) throw new EbayMessageReadError('auth_required')
  if (!account.hasRight) throw new EbayMessageReadError('scope_missing')
  const [source, thread] = await Promise.all([
    prisma.messageSource.findFirst({ where: { kind: 'EBAY_API', connectionId }, select: { id: true, isOn: true } }),
    prisma.buyerThread.findFirst({ where: { threadKey: threadKeys.ebay(connectionId, conversationId) }, select: { subject: true, externalListingId: true } }),
  ])
  if (source && !source.isOn) return false
  // The messages of a conversation do not say which item it is about; the list does.
  const listed = thread ? null : (await listConversations(account, { type, since: new Date(now.getTime() - 24 * 60 * MINUTE) })).rows.find((c) => c.id === conversationId)
  try {
    const { lastInAt } = await bringIn(account, source?.id ?? null, { id: conversationId, type, title: thread?.subject ?? listed?.title ?? null, itemId: thread?.externalListingId ?? listed?.itemId ?? null }, now)
    if (source && lastInAt) await prisma.messageSource.updateMany({ where: { id: source.id, OR: [{ lastInAt: null }, { lastInAt: { lt: lastInAt } }] }, data: { lastInAt } })
    return true
  } catch (error) {
    if (error instanceof EbayMessageReadError && error.problem === 'not_found') return false
    throw error
  }
}

/** One whole account, for a push notice that names no conversation. Throws what stopped it. */
export async function readEbayAccountNow(connectionId: string, now = new Date()): Promise<void> {
  const source = (await ensureEbaySources()).find((row) => row.connectionId === connectionId)
  if (!source?.isOn) return
  const result = await syncEbay(source, now)
  if (result.state === 'failed') throw new EbayMessageReadError('remote_error')
}

const REFRESH_EVERY_MS = 30_000
const refreshed = new Map<string, number>()
/** A person opened this chat: read it at eBay now, in the background. Never waits, never throws; a hint tells the page. */
export function refreshEbayChatSoon(threadId: string): void {
  if (!ebayReadOn()) return
  const now = Date.now()
  for (const [id, at] of refreshed) if (now - at > REFRESH_EVERY_MS) refreshed.delete(id)
  if (refreshed.has(threadId)) return
  refreshed.set(threadId, now)
  void (async () => {
    const thread = await prisma.buyerThread.findFirst({ where: { id: threadId, channel: 'EBAY', externalThreadId: { not: null }, connectionId: { not: null }, deletedAt: null }, select: { connectionId: true, externalThreadId: true, kind: true } })
    if (thread) await readEbayConversation(thread.connectionId!, thread.externalThreadId!, thread.kind === 'SYSTEM' ? 'FROM_EBAY' : 'FROM_MEMBERS')
  })().catch((error: unknown) => logger.info('messages: an opened eBay chat was not read again', { threadId, reason: error instanceof EbayMessageReadError ? error.problem : error instanceof Error ? error.name : 'unknown' }))
}
