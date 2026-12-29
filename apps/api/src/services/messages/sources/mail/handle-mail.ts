/**
 * Messages › mail — one received mail becomes a message in a chat. Runs under a claim of the inbound ledger, inline in the
 * receiver or from the retry job (cx/ingress/handlers.ts: MAIL / email.received). Safe to run twice: the mail's own id is
 * the message's id.
 *
 * NO MAIL IS LOST. Switched off, the mail service down, the key wrong: the row waits and no try is spent. A mail no rule
 * understands is shown whole. A mail Nexus cannot get at all ends as a dead letter, and the account turns red.
 *
 * A MAIL GIVES NO ORDERS. Its words are text in a chat and nothing else. The one thing a mail changes besides is a "Sent" of
 * ours that Amazon did not deliver, and only when Amazon is proven as the sender. Each such mail does that once.
 */
import { Prisma } from '@prisma/client'
import prisma from '../../../../db.js'
import { likeEscaped } from '../../../../lib/like-pattern.js'
import { logger } from '../../../../utils/logger.js'
import { InboundDeferred } from '../../../cx/ingress/ledger.js'
import { threadChanged } from '../../../message-events.service.js'
import { numberForBuyer } from '../../../orders/number-for-buyer.js'
import { refuseSentIn, settleThread } from '../../send-outcome.js'
import { NOTICE } from '../../thread-facts.js'
import { threadKeys } from '../../thread-rules.js'
import { upsertIncoming, type IncomingMessage } from '../../thread-store.js'
import { mailCame } from '../source-store.js'
import { amazonDomain, parseAmazon } from './amazon.js'
import { isEtsy, parseEtsy } from './etsy.js'
import { plainOf } from './mail-text.js'
import type { MailEventPayload } from './mail-event.js'
import { readsMails } from './own-box.js'
import type { MailInput, ParsedMail } from './parsed-mail.js'
import { MailReadError, readMail, type ReceivedMail } from './resend-read.js'
import { personOf, proofOf } from './sender-check.js'
import { parseShop } from './shop.js'

const MINUTE = 60_000
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR
/** So long a mail waits for a mail service that does not answer, before its tries count. */
const WAIT_FOR_SERVICE_MS = 3 * DAY
/** An answer without an order number goes into the newest chat of the same sender, when it is not older than this. */
const SAME_TALK_MS = 60 * DAY

const SOURCE = { id: true, kind: true, connectionId: true, sendingAddress: true } as const
type Source = Prisma.MessageSourceGetPayload<{ select: typeof SOURCE }>

/** Every address that is ours: a mail from one of them is no buyer. */
async function ownAddresses(): Promise<Set<string>> {
  const [rows, company] = await Promise.all([
    prisma.messageSource.findMany({ where: { OR: [{ address: { not: null } }, { sendingAddress: { not: null } }] }, select: { address: true, sendingAddress: true } }),
    // Buyers answer to this one, so our own people write from it too.
    prisma.brandSettings.findFirst({ orderBy: { createdAt: 'asc' }, select: { contactEmail: true } }),
  ])
  return new Set([...rows.flatMap((row) => [row.address, row.sendingAddress]), company?.contactEmail?.trim()].flatMap((address) => (address ? [address.toLowerCase()] : [])))
}

/** Google asks once whether mails may be forwarded here, and sends a number to type in: a person must see it. */
const isForwardQuestion = (input: MailInput) => input.from.address === 'forwarding-noreply@google.com' && input.proof !== 'failed'

/** The rules of a mail follow who sent it, not which address it came to: one mailbox may forward everything. */
export function parseMail(kind: string, input: MailInput): ParsedMail {
  if (isForwardQuestion(input)) return { channel: kind === 'AMAZON_MAIL' ? 'AMAZON' : kind === 'ETSY_MAIL' ? 'ETSY' : 'SHOPIFY', kind: 'SYSTEM', body: input.plain, sender: `notice:${input.from.address}`, buyerName: null, replyTo: null, orderNumber: null, marketplace: null, notes: [] }
  if (kind === 'AMAZON_MAIL' || (amazonDomain(input.from.domain) && input.proof === 'proven')) return parseAmazon(input)
  if (kind === 'ETSY_MAIL' || (isEtsy(input.from.domain) && input.proof === 'proven')) return parseEtsy(input)
  return parseShop(input)
}

/** The chat this mail belongs to. No order number: the newest talk with the same sender goes on. */
async function chatKey(source: Source, mail: ParsedMail): Promise<string> {
  const key = threadKeys.mail(source.id, mail.sender, mail.orderNumber)
  if (mail.kind !== 'BUYER') return key
  const open = threadKeys.mail(source.id, mail.sender)
  const known = await prisma.buyerThread.findMany({ where: { threadKey: { startsWith: open.slice(0, -1) }, kind: 'BUYER' }, orderBy: [{ lastAt: 'desc' }, { id: 'desc' }], take: 50, select: { threadKey: true, orderId: true, lastAt: true } })
  if (known.some((chat) => chat.threadKey === key) && mail.orderNumber) return key
  if (mail.orderNumber) return known.find((chat) => chat.threadKey === open && !chat.orderId)?.threadKey ?? key
  return known.find((chat) => chat.lastAt.getTime() > Date.now() - SAME_TALK_MS)?.threadKey ?? key
}

/** Shop: a number the buyer typed is their order only when the order has their e-mail address. */
async function shopOrder(mail: ParsedMail, subject: string): Promise<{ number: string | null; note: string | null }> {
  if (mail.channel !== 'SHOPIFY' || mail.kind !== 'BUYER' || !mail.replyTo) return { number: mail.orderNumber, note: null }
  const names = mail.namedOrders ?? []
  // An `equals` without case is an ILIKE: "_" and "%" of an address must stand for themselves.
  const theirs = await prisma.order.findMany({ where: { channel: 'SHOPIFY', deletedAt: null, customerEmail: { equals: likeEscaped(mail.replyTo), mode: 'insensitive' } }, orderBy: { purchaseDate: 'desc' }, take: 50, select: { channelOrderId: true, shopifyMetadata: true } })
  const nameOf = (order: { channelOrderId: string; shopifyMetadata: unknown }) => numberForBuyer({ channel: 'SHOPIFY', ...order }).replace(/^#/, '')
  // The subject first: an answer to a mail of ours carries the number WE wrote there ("Re: Our shop: #1499"), whatever it looks like.
  const inSubject = (number: string) => number.length > 2 && new RegExp(`(?<![\\p{L}\\d])${number.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')}(?![\\p{L}\\d])`, 'iu').test(subject)
  const hit = theirs.find((order) => inSubject(nameOf(order)) || inSubject(order.channelOrderId)) ?? theirs.find((order) => names.includes(nameOf(order)) || names.includes(order.channelOrderId))
  if (hit) return { number: hit.channelOrderId, note: null }
  if (!names.length) return { number: null, note: null }
  const other = await prisma.order.findFirst({ where: { channel: 'SHOPIFY', deletedAt: null, OR: [{ channelOrderId: { in: names } }, ...names.map((name) => ({ shopifyMetadata: { path: ['name'], equals: `#${name}` } }))] }, select: { id: true } })
  return { number: null, note: other ? `This mail names an order of another e-mail address. Ask who writes before you say anything about that order.` : null }
}

const WHICH = 'Amazon did not deliver one of your last answers about this order, and does not say which one. Look on Amazon what the buyer got, and write the missing one again.'
/**
 * Amazon did not deliver an answer of ours: find it by the order, and say so on it. The notice names the order, never the answer: when
 * two of ours fit, nobody guesses (the wrong text would leave a second time), and the chat says it on top. One notice counts once, also
 * when its mail is read again: a later read must not refuse the next answer (`actionState` of the notice, in the same transaction).
 */
async function markRefused(source: Source, mail: ParsedMail, at: Date, noticeId: string): Promise<void> {
  const chats = await prisma.$transaction(async (tx) => {
    const { count } = await tx.buyerMessage.updateMany({ where: { id: noticeId, actionState: { equals: Prisma.DbNull } }, data: { actionState: { refusal: 'noted' } } })
    if (!count) return []
    const since = { gte: new Date(at.getTime() - 7 * DAY), lte: at }
    const fits = mail.orderNumber ? await tx.buyerMessage.findMany({
      where: { direction: 'OUT', channel: 'AMAZON', status: { in: ['SENT', 'UNKNOWN'] }, deletedAt: null, thread: { order: { channel: 'AMAZON', channelOrderId: mail.orderNumber } }, OR: [{ sentAt: since }, { sentAt: null, sendingAt: since }] },
      orderBy: [{ sentAt: 'desc' }, { id: 'desc' }], take: 20, select: { id: true, threadId: true, orderId: true, connectionId: true },
    }) : []
    const refused = fits.length === 1 ? await refuseSentIn(tx, fits[0].id, mail.refused!) : null
    if (refused) return [refused.threadId]
    // None fits, or more than one: the account shows that Amazon refused one.
    await tx.messageSource.update({ where: { id: source.id }, data: { lastFailureAt: at, lastFailureWords: mail.refused!.slice(0, 500) } })
    const open = [...new Map(fits.map((ours) => [ours.threadId, ours])).values()].filter((ours) => ours.threadId)
    for (const { threadId, orderId, connectionId } of open) {
      await tx.buyerMessage.create({ data: { threadId, orderId, connectionId, direction: 'IN', channel: 'AMAZON', route: 'AMAZON_MAIL', externalMessageId: `refused:${noticeId}:${threadId}`, language: 'en', body: WHICH, status: 'RECEIVED', channelAt: at, via: NOTICE } })
      await settleThread(tx, threadId, 'FAILED', mail.refused!, at)
    }
    return open.map((ours) => ours.threadId)
  })
  for (const id of chats) if (id) threadChanged(id)
}

async function store(source: Source, received: ReceivedMail, mail: ParsedMail, now: Date): Promise<void> {
  const at = received.at ?? now
  const order = await shopOrder(mail, received.subject)
  const placed = { ...mail, orderNumber: order.number }
  const threadKey = await chatKey(source, placed)
  const message: IncomingMessage = {
    channel: mail.channel, threadKey, externalThreadId: mail.externalThreadId ?? null, connectionId: source.connectionId, sourceId: source.id, marketplace: mail.marketplace,
    // A forged mail may carry the id of a real one: it never gets that place.
    externalMessageId: mail.kind === 'SPAM' || !received.messageId ? `mail:${received.id}` : received.messageId,
    from: mail.kind === 'SYSTEM' ? 'CHANNEL' : 'BUYER', kind: mail.kind, route: mail.channel === 'AMAZON' ? 'AMAZON_MAIL' : mail.channel === 'ETSY' ? 'ETSY' : 'EMAIL',
    body: mail.body, subject: received.subject || null, at, buyerName: mail.buyerName, replyTo: mail.replyTo, buyer: mail.sender, orderNumber: order.number,
    files: mail.kind === 'SPAM' ? [] : received.files.map((file) => ({ name: file.name, mime: file.mime, bytes: file.bytes, sourceRef: `resend:${received.id}:${file.id}` })),
  }
  let stored = await upsertIncoming(message)
  if (!stored.isNew && message.externalMessageId === received.messageId) {
    // The same id: the same mail that came twice, or another one that took its id. Another one gets a place of its own.
    const first = await prisma.buyerMessage.findFirst({ where: { id: stored.messageId }, select: { body: true, thread: { select: { threadKey: true } } } })
    if (first && (first.body !== message.body || first.thread?.threadKey !== threadKey)) stored = await upsertIncoming({ ...message, externalMessageId: `mail:${received.id}` })
  }
  const notes = [...mail.notes, ...(order.note ? [order.note] : [])]
  // Beside the words, one moment earlier: the last words of the chat stay the buyer's.
  if (stored.isNew) for (const [i, note] of notes.entries()) await upsertIncoming({ ...message, from: 'CHANNEL', body: note, subject: null, files: [], buyerName: null, replyTo: null, orderNumber: null, at: new Date(at.getTime() - 1000), externalMessageId: `mail:${received.id}#${i + 1}` })
  // Also when the mail is known: the read before may have stopped between the two.
  if (mail.refused) await markRefused(source, placed, at, stored.messageId)
  if (mail.kind !== 'SPAM') await mailCame(source.id, at, now)
}

const eventOf = (payload: unknown): MailEventPayload => {
  const row = (payload ?? {}) as Record<string, unknown>
  if (typeof row.emailId !== 'string' || typeof row.sourceId !== 'string') throw new Error('This row does not name a mail and an account.')
  return { emailId: row.emailId, sourceId: row.sourceId, receivedAt: typeof row.receivedAt === 'string' ? row.receivedAt : new Date(0).toISOString(), ...(row.door === 'BUSINESS' ? { door: 'BUSINESS' as const } : {}) }
}

export async function handleInboundMail(payload: unknown): Promise<void> {
  if (!(await readsMails())) throw new InboundDeferred('Reading mails is switched off. This mail waits.', HOUR)
  const event = eventOf(payload)
  const source = await prisma.messageSource.findFirst({ where: { id: event.sourceId }, select: SOURCE })
  if (!source) throw new Error('The account of this mail is not here any more.')
  let received: ReceivedMail
  try {
    received = await readMail(event.emailId, event.door)
  } catch (error) {
    if (!(error instanceof MailReadError)) throw error
    await prisma.messageSource.update({ where: { id: source.id }, data: { lastReadError: error.message } })
    const young = Date.now() - new Date(event.receivedAt).getTime() < WAIT_FOR_SERVICE_MS
    if (young && (error.problem === 'unavailable' || error.problem === 'key')) throw new InboundDeferred(error.message, error.problem === 'key' ? HOUR : 10 * MINUTE)
    throw error
  }
  const from = personOf(received.from)
  const input: MailInput = { mail: received, from: from ?? { name: null, address: 'unknown', local: 'unknown', domain: 'unknown.invalid' }, proof: from ? proofOf(received.header('authentication-results'), from.domain) : 'failed', plain: plainOf(received) || '(This mail has no words.)', own: await ownAddresses() }
  const mail = parseMail(source.kind, input)
  await store(source, received, mail, new Date())
  logger.info('messages: a mail was read', { sourceId: source.id, emailId: received.id, kind: mail.kind, channel: mail.channel, proof: input.proof, understood: mail.notes.length === 0 })
}
