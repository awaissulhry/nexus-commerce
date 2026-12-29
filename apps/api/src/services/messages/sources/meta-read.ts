/**
 * Messages › Instagram, Messenger — brings the conversations of the Facebook Page and of the Instagram account that this business chose
 * into the chats. READ ONLY at Meta: nothing is sent, nothing is marked as read there. It works by itself as soon as the account and the
 * right are there; NEXUS_ENABLE_META_MESSAGES_READ=0 stops it.
 *
 *   syncAllMeta          every chosen account of this business, one after the other (jobs/messages-meta-read.job.ts, 5 minutes)
 *   syncMeta             one account: the conversations in which something happened since the last good read
 *   refreshMetaChatSoon  the chat a person just opened, in the background
 *
 * NOTHING GETS LOST, NOTHING COMES TWICE (the rules of ebay-read.ts)
 *   - The start of a read moves on only after a complete good read; the next one starts 10 minutes earlier than that. A sign-in that ended
 *     in the middle, a missing right or Meta's "wait" leave it where it was.
 *   - Meta has no filter by time: the list comes newest first and is read until it reaches older ones.
 *   - A conversation is written from its oldest message to its newest. The same message twice is one row (the unique key on Meta's id).
 *   - A conversation that the list shows just as it did when it was read is left alone.
 *   - Meta gives only the 20 newest messages. When older ones may be missing, the chat says so itself, once.
 *   - One conversation that cannot be read does not stop the others: the account shows it, and the next run tries again.
 *
 * Our own answers written in Meta's inbox or on the phone come in as ours. An answer Nexus sent is found again by Meta's number of it, else
 * by its words, and settles a send Nexus was not sure about.
 * The first read goes 30 days back. A chat nobody can answer any more (7 days) comes in as "nothing to do", not as work.
 */
import { createHash } from 'node:crypto'
import prisma from '../../../db.js'
import { workspaceIdForQuery } from '../../../lib/workspace-context.js'
import { flagValueEnabled } from '../../../utils/env-flag.js'
import { logger } from '../../../utils/logger.js'
import { BY_HAND_MS, mayRead, META_NAME, signInEnded } from '../meta-window.js'
import { threadKeys } from '../thread-rules.js'
import { setState, upsertIncoming, type IncomingMessage } from '../thread-store.js'
import { ensureMetaSources, type MetaChatAccount, type MetaSource } from './meta-accounts.js'
import { chatError, isOurs, listMetaConversations, MESSAGES_AT_META, readMetaConversation, type MetaChatError, type MetaConversation, type MetaMessage } from './meta-client.js'
import { metaFileRef } from './meta-file.js'
import { tidy } from './plain-text.js'

export const META_READ_SWITCH = 'NEXUS_ENABLE_META_MESSAGES_READ'
/** On without a line on the server; a line can only stop it. */
export function metaReadOn(): boolean {
  const line = process.env[META_READ_SWITCH]?.trim()
  return !line || flagValueEnabled(line, true)
}

const MINUTE = 60_000
const OVERLAP_MS = 10 * MINUTE
const FIRST_READ_MS = 30 * 24 * 60 * MINUTE
/** One run of one account stops here and goes on in the next one. Each read costs 2 of the calls Meta gives a Page (its key, then the read). */
const MAX_CONVERSATIONS_A_RUN = 40
const MAX_LIST_PAGES = 20

export type MetaReadState = 'read' | 'more' | 'connect_again' | 'off' | 'failed' | 'waits'
export interface MetaReadResult { state: MetaReadState; chats: number; messages: number; listed: number; words?: string }

const NOT_OURS = {
  INSTAGRAM: 'Meta shows the chats of another Instagram account than the one you chose. Choose the account that is linked to your Facebook Page in Settings › Channels › Meta.',
  MESSENGER: 'Meta shows chats in which your Facebook Page does not stand. Choose the Page again in Settings › Channels › Meta.',
} as const

// ── One message ─────────────────────────────────────────────────────

const FILE_WORDS = { image: 'Photo', video: 'Video', audio: 'Voice message', file: 'File' } as const
const MIME = { image: 'image/jpeg', video: 'video/mp4', audio: null, file: null } as const
/** The words of a message; when it has none, what it is, in brackets: the page never shows an empty bubble. */
function wordsOf(message: MetaMessage, name: string): string {
  const story = message.story === 'mention' ? '(They named you in their story.)' : message.story === 'answer' ? '(An answer to your story.)' : null
  const shares = message.shares.map((share) => [share.name, share.url].filter(Boolean).join(' ')).filter(Boolean)
  const said = [story, tidy(message.text), ...shares].filter(Boolean).join('\n')
  if (said) return said
  if (message.files.length) return `(${message.files.map((file) => FILE_WORDS[file.kind]).join(', ')})`
  return message.unsupported ? `(Meta does not give this kind of message to Nexus. Open it in ${name}.)` : `(A message without words. Open it in ${name}.)`
}

/** One message as the store takes it. A message whose writer Meta does not name stands in the middle: nobody guesses who wrote it. */
export function incomingOf(input: { account: MetaChatAccount; sourceId: string | null; conversation: Pick<MetaConversation, 'id' | 'buyer'>; message: MetaMessage; now: Date }): IncomingMessage {
  const { account, conversation, message } = input
  const buyer = conversation.buyer
  const from = !message.from ? 'CHANNEL' as const : isOurs(account, message.from) ? 'US' as const : 'BUYER' as const
  const name = buyer?.name ?? buyer?.userName ?? null
  return {
    channel: account.platform, threadKey: threadKeys.meta(conversation.id), externalThreadId: conversation.id, externalMessageId: message.id, connectionId: account.connectionId, sourceId: input.sourceId, from, route: account.platform,
    body: wordsOf(message, META_NAME[account.platform]), at: message.at ?? input.now, buyerName: name, replyTo: buyer?.id ?? null,
    files: message.files.map((file, i) => ({ name: file.name ?? `${FILE_WORDS[file.kind]} ${i + 1}`, mime: MIME[file.kind], sourceRef: metaFileRef(message.id, i, file.url) })),
  }
}

// ── One conversation ────────────────────────────────────────────────

/** The chat may lack older messages: Meta gives 20, and none of them was here before. It is said once, one moment before the oldest one. */
const gapWords = (platform: MetaChatAccount['platform']) => `Meta gives Nexus only the ${MESSAGES_AT_META} newest messages of a chat. There are older ones: open ${META_NAME[platform]} to read them.`

async function bringIn(account: MetaChatAccount, sourceId: string | null, conversation: Pick<MetaConversation, 'id' | 'buyer' | 'count'>, now: Date): Promise<{ isNew: number; lastInAt: Date | null; threadId: string | null }> {
  const { messages, more } = await readMetaConversation(account, conversation.id)
  const time = (message: MetaMessage) => message.at?.getTime() ?? now.getTime()
  const rows = [...messages].sort((a, b) => time(a) - time(b)).map((message) => incomingOf({ account, sourceId, conversation, message, now }))
  // An answer Nexus sent carries Meta's number of it since then (adapters/meta.ts): the same message, whatever its words became there.
  for (const row of rows) if (row.from === 'US') await prisma.buyerMessage.updateMany({ where: { channel: row.channel, direction: 'OUT', providerRef: row.externalMessageId, externalMessageId: null }, data: { externalMessageId: row.externalMessageId, channelAt: row.at } })
  const known = new Map((await prisma.buyerMessage.findMany({ where: { channel: account.platform, externalMessageId: { in: rows.map((row) => row.externalMessageId) } }, select: { externalMessageId: true, threadId: true } })).map((row) => [row.externalMessageId!, row.threadId]))
  let isNew = 0
  let lastInAt: Date | null = null
  let threadId: string | null = [...known.values()].find(Boolean) ?? null
  for (const incoming of rows) {
    if (incoming.from === 'BUYER') lastInAt = incoming.at
    if (known.has(incoming.externalMessageId)) continue
    const stored = await upsertIncoming(incoming)
    threadId = stored.threadId
    if (stored.isNew) isNew++
  }
  if (threadId && !known.size && rows.length > 0 && (more || (conversation.count ?? 0) > rows.length)) {
    await upsertIncoming({ ...rows[0], from: 'CHANNEL', body: gapWords(account.platform), files: [], at: new Date(rows[0].at.getTime() - 1000), externalMessageId: `gap:${conversation.id}:${createHash('sha256').update(rows[0].externalMessageId).digest('hex').slice(0, 24)}` })
  }
  return { isNew, lastInAt, threadId }
}

/** How the list showed a conversation when it was read well, in this process. Empty after a start: one read more. */
const readAs = new Map<string, string>()
const READ_AS_MOST = 20_000
const keyOf = (account: MetaChatAccount, c: Pick<MetaConversation, 'id'>) => `${account.sourceKey}:${c.id}`
const looksOf = (c: MetaConversation) => `${c.updatedAt?.toISOString() ?? ''}|${c.count ?? ''}`
/** For tests: a new process. */
export const forgetReadChats = (): void => readAs.clear()

/** Every conversation in which something happened since then, newest first. Throws MetaChatError. */
async function happenedSince(account: MetaChatAccount, since: Date): Promise<{ rows: MetaConversation[]; more: boolean }> {
  const found: MetaConversation[] = []
  let ours = 0
  let given = 0
  let next: string | null = null
  for (let page = 0; page < MAX_LIST_PAGES; page++) {
    const answer = await listMetaConversations(account, next)
    given += answer.given
    ours += answer.rows.filter((c) => c.buyer).length
    found.push(...answer.rows.filter((c) => c.buyer && (!c.updatedAt || c.updatedAt >= since)))
    next = answer.next
    const times = answer.rows.map((c) => c.updatedAt?.getTime() ?? Infinity)
    const newestFirst = times.every((time, i) => i === 0 || time <= times[i - 1])
    if (!next || (newestFirst && times.length > 0 && times[times.length - 1] < since.getTime())) {
      if (given > 0 && ours === 0) throw new NotOurs(account.platform)
      return { rows: [...new Map(found.map((c) => [c.id, c])).values()], more: false }
    }
  }
  return { rows: [...new Map(found.map((c) => [c.id, c])).values()], more: true }
}
class NotOurs extends Error { constructor(platform: MetaChatAccount['platform']) { super(NOT_OURS[platform]); this.name = 'NotOurs' } }

const wordsOfError = (error: unknown, account: MetaChatAccount): MetaChatError | NotOurs => (error instanceof NotOurs ? error : chatError(error, account.platform))

/** One account. Never throws: the outcome stands on its row (MessageSource) and in the result. */
export async function syncMeta(source: MetaSource, now = new Date()): Promise<MetaReadResult> {
  const { account } = source
  const result: MetaReadResult = { state: 'read', chats: 0, messages: 0, listed: 0 }
  if (signInEnded(account.authStatus) || !mayRead(account.platform, account.granted)) return { ...result, state: 'connect_again' }
  const first = source.cursorAt === null
  const since = new Date((source.cursorAt?.getTime() ?? now.getTime() - FIRST_READ_MS) - OVERLAP_MS)
  let lastInAt: Date | null = null
  let failed: MetaChatError | NotOurs | null = null
  try {
    const { rows, more } = await happenedSince(account, since)
    result.listed = rows.length
    if (more) result.state = 'more'
    for (const conversation of rows) {
      if (readAs.get(keyOf(account, conversation)) === looksOf(conversation)) continue
      if (result.chats >= MAX_CONVERSATIONS_A_RUN) { result.state = 'more'; break }
      result.chats++
      try {
        const got = await bringIn(account, source.id, conversation, now)
        result.messages += got.isNew
        if (readAs.size >= READ_AS_MOST) readAs.clear()
        readAs.set(keyOf(account, conversation), looksOf(conversation))
        if (got.lastInAt && (!lastInAt || got.lastInAt > lastInAt)) lastInAt = got.lastInAt
        if (first && got.threadId && got.lastInAt && now.getTime() - got.lastInAt.getTime() >= BY_HAND_MS) await closeOld(got.threadId, now)
      } catch (error) {
        const problem = wordsOfError(error, account)
        // Gone at Meta between the list and the read: nothing is there to bring in.
        if ('problem' in problem && problem.problem === 'gone') continue
        if ('problem' in problem && problem.problem !== 'fault') throw problem
        failed ??= problem
        logger.warn('messages: a chat at Meta could not be read', { connectionId: account.connectionId, platform: account.platform, reason: 'problem' in problem ? problem.problem : problem.name })
      }
    }
  } catch (error) {
    failed = wordsOfError(error, account)
  }
  const complete = !failed && result.state === 'read'
  // Meta's "wait" is no fault: the account shows how old its last read is, and the next run goes on.
  const waits = !!failed && 'problem' in failed && failed.problem === 'wait'
  await prisma.messageSource.updateMany({
    where: { id: source.id },
    data: { ...(complete ? { cursorAt: now } : {}), ...(failed ? {} : { lastReadAt: now }), ...(waits ? {} : { lastReadError: failed ? failed.message : null }) },
  })
  if (lastInAt) await prisma.messageSource.updateMany({ where: { id: source.id, OR: [{ lastInAt: null }, { lastInAt: { lt: lastInAt } }] }, data: { lastInAt } })
  return failed ? { ...result, state: waits ? 'waits' : 'failed', words: failed.message } : result
}

/** First read only: nobody can answer this chat any more, so it is no work. A person can open it again; the next words of the buyer do too. */
async function closeOld(threadId: string, now: Date): Promise<void> {
  const open = await prisma.buyerThread.findFirst({ where: { id: threadId, state: 'TO_ANSWER' }, select: { id: true } })
  if (open) await setState([threadId], { change: 'nothing' }, 'system', now)
}

const running = new Set<string>()
export interface MetaRunSummary { accounts: number; read: number; more: number; connectAgain: number; off: number; failed: number; waits: number; chats: number; messages: number; skipped?: boolean }
/** Every chosen account of this business. A run that is still busy (a first read) is not started a second time beside itself. */
export async function syncAllMeta(now = new Date()): Promise<MetaRunSummary> {
  const summary: MetaRunSummary = { accounts: 0, read: 0, more: 0, connectAgain: 0, off: 0, failed: 0, waits: 0, chats: 0, messages: 0 }
  const business = workspaceIdForQuery()
  if (running.has(business)) return { ...summary, skipped: true }
  running.add(business)
  try {
    for (const source of await ensureMetaSources()) {
      summary.accounts++
      const result: MetaReadResult = source.isOn ? await syncMeta(source, now) : { state: 'off', chats: 0, messages: 0, listed: 0 }
      summary.chats += result.chats
      summary.messages += result.messages
      summary[({ read: 'read', more: 'more', connect_again: 'connectAgain', off: 'off', failed: 'failed', waits: 'waits' } as const)[result.state]]++
    }
    return summary
  } finally {
    running.delete(business)
  }
}

/** One known chat, read back from Meta. False = this business has no such account or chat any more. Throws MetaChatError. */
export async function readMetaChat(threadId: string, now = new Date()): Promise<boolean> {
  const thread = await prisma.buyerThread.findFirst({ where: { id: threadId, channel: { in: ['INSTAGRAM', 'MESSENGER'] }, externalThreadId: { not: null }, deletedAt: null, purgedAt: null }, select: { channel: true, externalThreadId: true, buyerName: true, replyTo: true, connectionId: true } })
  if (!thread?.replyTo) return false
  const source = (await ensureMetaSources()).find((row) => row.isOn && row.account.platform === thread.channel && row.account.connectionId === thread.connectionId)
  if (!source || signInEnded(source.account.authStatus) || !mayRead(source.account.platform, source.account.granted)) return false
  await bringIn(source.account, source.id, { id: thread.externalThreadId!, buyer: { id: thread.replyTo, name: thread.buyerName, userName: null }, count: null }, now)
  return true
}

const REFRESH_EVERY_MS = 30_000
const refreshed = new Map<string, number>()
/** A person opened this chat: read it at Meta now, in the background. Never waits, never throws; a hint tells the page. */
export function refreshMetaChatSoon(threadId: string): void {
  if (!metaReadOn()) return
  const now = Date.now()
  for (const [id, at] of refreshed) if (now - at > REFRESH_EVERY_MS) refreshed.delete(id)
  if (refreshed.has(threadId)) return
  refreshed.set(threadId, now)
  void readMetaChat(threadId).catch((error: unknown) => logger.info('messages: an opened chat at Meta was not read again', { threadId, reason: error instanceof Error && 'problem' in error ? error.problem : error instanceof Error ? error.name : 'unknown' }))
}
