/**
 * What a buyer answers to our mail "How was it?" (`/r/<token>`; the token is the key, there is no sign-in).
 *
 *   readAnswerPage   what both pages show: the shop, the goods, and the SAME link to a public review for a happy and an unhappy
 *                    buyer. READ ONLY: a page that is only opened records nothing (mail programs open links by themselves).
 *   answerHappy      the buyer pressed a button on the happy page.
 *   answerUnhappy    the buyer pressed Send: the reason, the wish, the words and the photos become a message in the chat of the
 *                    order, in the business of the order. Every answer is kept beside the one before; one press is one message.
 *
 * After an answer the shop's own review mail is not needed any more: the page has asked, everybody the same way.
 */
import { createHash, randomUUID } from 'node:crypto'
import prisma from '../../db.js'
import { workspaceIdForQuery } from '../../lib/workspace-context.js'
import { publicTokenBody } from '../../lib/workspace-public-links.js'
import { workspaceKey } from '@nexus/database/workspace-context'
import { envEnabled } from '../../utils/env-flag.js'
import { logger } from '../../utils/logger.js'
import { answerInbox, buyerContact } from '../business-identity.service.js'
import { sendEmail } from '../email/transport.js'
import { MESSAGE_AI_SWITCH } from '../messages/ai-state.js'
import { fileStoreProblem, putFile } from '../messages/file-store.js'
import { cleanPicture, fileKind, fileName, forgetFiles } from '../messages/message-files.js'
import { routeOf } from '../messages/message-route.js'
import { ensureThreadForOrder, upsertIncoming, usableEmail, type IncomingFile } from '../messages/thread-store.js'
import { readShopReviewPage, reviewLinkFor } from '../reviews/review-links.service.js'
import { ANSWERED_CODE, ANSWERED_WORDS } from '../reviews/review-queue-words.js'
import { ANSWER_WORDS, answerText, REASONS, TOPIC_OF, WISHES, type PressedAnswer, type Reason, type Wish } from './answer-words.js'
import { askedLanguage, buyerLanguageOf, type BuyerLanguage } from './buyer-language.js'
import { goodsOf, type PageGoods } from './page-goods.js'

export const PHOTOS_MAX = 3
export const PHOTO_MAX_BYTES = 10 * 1024 * 1024
const WORDS_MAX = 4000

/** The link in a preview or a test mail: it shows the page and writes nothing. */
export const isTestToken = (token: string): boolean => publicTokenBody(token) === '__test__'

export interface AnswerPage {
  language: BuyerLanguage
  seller: { name: string; email: string } | null
  goods: PageGoods[]
  /** The public review page of this business's own shop, the same for every buyer. Null: there is none for this order. */
  reviewUrl: string | null
  /** The channel asks its buyers for a review itself, and we send nothing more. */
  channelAsks: 'AMAZON' | 'EBAY' | null
  /** How many photos the page takes; 0 while this server has no private store for them. */
  photos: number
  test: boolean
}

const ORDER = { select: { id: true, channel: true, marketplace: true, channelOrderId: true, customerName: true, customerEmail: true, shippingAddress: true, shippingAddressOverride: true } } as const
const find = (token: string) => prisma.reviewSentimentCheck.findUnique({ where: { workspace_token: workspaceKey({ token }) }, include: { order: ORDER, reviewRequest: { select: { id: true, status: true } } } })

const photosTaken = () => (fileStoreProblem() ? 0 : PHOTOS_MAX)

export async function readAnswerPage(token: string): Promise<AnswerPage | null> {
  if (isTestToken(token)) return { language: 'it', seller: await buyerContact(), goods: [], reviewUrl: (await readShopReviewPage()).url, channelAsks: null, photos: 0, test: true }
  const check = await find(token)
  if (!check) return null
  const { order } = check
  const language = buyerLanguageOf(order)
  const [seller, shop, lines] = await Promise.all([buyerContact(), readShopReviewPage(), prisma.orderItem.findMany({ where: { orderId: order.id }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], select: { productId: true, quantity: true } })])
  return {
    language, seller, goods: await goodsOf(lines, language), reviewUrl: reviewLinkFor(String(order.channel), shop),
    channelAsks: order.channel === 'AMAZON' || order.channel === 'EBAY' ? order.channel : null, photos: photosTaken(), test: false,
  }
}

export interface Who { ip: string; userAgent: string }
type Check = NonNullable<Awaited<ReturnType<typeof find>>>

/** The page asked for the review itself, so our own review mail is not sent any more — whatever the answer was. Amazon asks its buyers itself: nothing changes there. */
async function endReviewMail(check: Check): Promise<void> {
  if (!check.reviewRequest || check.order.channel === 'AMAZON') return
  await prisma.reviewRequest.updateMany({
    where: { id: check.reviewRequest.id, status: { in: ['ELIGIBLE', 'SCHEDULED', 'FAILED'] } },
    data: { status: 'SKIPPED', suppressedReason: ANSWERED_WORDS, providerResponseCode: ANSWERED_CODE, errorMessage: null, nextRetryAt: null },
  })
}

export async function answerHappy(token: string, who: Who): Promise<boolean> {
  const check = await find(token)
  if (!check) return false
  // A complaint stays one: the happy link may be opened later, by anybody.
  await prisma.reviewSentimentCheck.updateMany({ where: { id: check.id, response: 'NONE' }, data: { response: 'POSITIVE', respondedAt: new Date(), respondedFromIp: who.ip, respondedFromUserAgent: who.userAgent } })
  await endReviewMail(check)
  return true
}

export interface UnhappyInput { reason?: unknown; wish?: unknown; feedback?: unknown; language?: unknown; pressId?: unknown; photos?: ReadonlyArray<{ bytes: Buffer; name: string }> }

const oneOf = <T extends string>(value: unknown, list: readonly T[]): T | null => (list.includes(value as T) ? (value as T) : null)

/** The photos, cleaned like every picture of the chats (no place, no camera), in the private store. A file that is no picture is left out. */
async function keepPhotos(photos: UnhappyInput['photos']): Promise<IncomingFile[]> {
  if (!photos?.length || fileStoreProblem()) return []
  const kept: IncomingFile[] = []
  try {
    for (const photo of photos.slice(0, PHOTOS_MAX)) {
      const kind = photo.bytes.length <= PHOTO_MAX_BYTES ? fileKind(photo.bytes, photo.name) : null
      if (!kind?.picture) continue
      const bytes = await cleanPicture(photo.bytes, kind)
      const storageKey = `messages/${workspaceIdForQuery()}/${randomUUID()}.${kind.ext}`
      await putFile(storageKey, bytes, kind.mime)
      kept.push({ name: fileName(photo.name, kind), mime: kind.mime, bytes: bytes.length, storageKey })
    }
    return kept
  } catch (error) {
    await forgetFiles(kept.flatMap((file) => file.storageKey ?? []))
    throw error
  }
}

export async function answerUnhappy(token: string, input: UnhappyInput, who: Who): Promise<{ threadId: string | null } | null> {
  const check = await find(token)
  if (!check) return null
  const { order } = check
  const language = askedLanguage(input.language) ?? buyerLanguageOf(order)
  const answer: PressedAnswer = { reason: oneOf<Reason>(input.reason, REASONS), wish: oneOf<Wish>(input.wish, WISHES), words: (typeof input.feedback === 'string' ? input.feedback : '').trim().slice(0, WORDS_MAX) }
  const files = await keepPhotos(input.photos)
  const text = answerText(answer, language)
  // One press is one message, also when the phone sends it twice. A page without a press number: the same words are the same press.
  const press = typeof input.pressId === 'string' && input.pressId ? input.pressId : text
  const messageKey = `answer:${check.id}:${createHash('sha256').update(press).digest('hex').slice(0, 24)}`

  const told = text || files.length ? await intoTheChat({ order, language, text: text || ANSWER_WORDS[language].photo, answer, files, messageKey }) : null
  if (!told?.isNew) await forgetFiles(files.flatMap((file) => file.storageKey ?? []))

  await prisma.$transaction(async (tx) => {
    const [row] = await tx.$queryRaw<Array<{ feedback: string | null }>>`SELECT feedback FROM "ReviewSentimentCheck" WHERE id = ${check.id} FOR UPDATE`
    // The first answer stays, the next one stands under it. A repeated press adds nothing.
    const said = row?.feedback ? row.feedback.split('\n\n———\n\n') : []
    if (text && !said.includes(text)) said.push(text)
    await tx.reviewSentimentCheck.update({ where: { id: check.id }, data: { response: 'NEGATIVE', respondedAt: new Date(), respondedFromIp: who.ip, respondedFromUserAgent: who.userAgent, feedback: said.length ? said.join('\n\n———\n\n') : null } })
  })
  await endReviewMail(check)
  if (told?.isNew) await tellTheShop(order, answer, told.threadId)
  return { threadId: told?.threadId ?? null }
}

interface ChatInput { order: Check['order']; language: BuyerLanguage; text: string; answer: PressedAnswer; files: IncomingFile[]; messageKey: string }

async function intoTheChat({ order, text, answer, files, messageKey }: ChatInput): Promise<{ threadId: string; isNew: boolean } | null> {
  const id = await ensureThreadForOrder(order.id)
  const chat = id ? await prisma.buyerThread.findUnique({ where: { id }, select: { threadKey: true, channel: true, replyTo: true, lastInAt: true, connectionId: true } }) : null
  if (!chat) return null
  // On a marketplace the address of the chat is the channel's own name for the buyer: ours never replaces it.
  const replyTo = chat.replyTo ?? (['AMAZON', 'EBAY'].includes(chat.channel) ? null : usableEmail(order.customerEmail))
  const kept = await upsertIncoming({
    channel: chat.channel, threadKey: chat.threadKey, externalMessageId: messageKey, connectionId: chat.connectionId, marketplace: order.marketplace, from: 'BUYER', route: routeOf({ channel: chat.channel, replyTo, lastInAt: chat.lastInAt }),
    body: text, at: new Date(), buyerName: order.customerName, replyTo, files, topic: answer.reason ? TOPIC_OF[answer.reason] : null,
  })
  // What was pressed has its English line already. The buyer's own words wait for the translator, or stand as they are.
  const english = answerText(answer, 'en')
  if (kept.isNew && english !== text && (!answer.words || !envEnabled(MESSAGE_AI_SWITCH))) {
    await prisma.buyerMessage.updateMany({ where: { id: kept.messageId, bodyEn: null }, data: { bodyEn: english } })
  }
  return kept
}

const escape = (value: string) => value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
/** A mail to the shop's own address, beside the chat. Without an address: no mail to anybody (Reviews › Settings › Emails says so). */
async function tellTheShop(order: Check['order'], answer: PressedAnswer, threadId: string): Promise<void> {
  try {
    const to = await answerInbox()
    if (!to) return
    const web = (process.env.NEXUS_WEB_URL ?? '').replace(/\/$/, '')
    const chat = web ? `${web}/w/${workspaceIdForQuery()}/messages?chat=${encodeURIComponent(threadId)}` : null
    const english = answerText(answer, 'en')
    const number = order.channelOrderId ?? order.id
    await sendEmail({
      to, subject: `A buyer is not happy: order ${number}`, tag: 'buyer-answer',
      html: `<p><b>${escape(order.customerName ?? 'A buyer')}</b> answered our mail about order <b>${escape(number)}</b> (${escape(String(order.channel))}${order.marketplace ? ` · ${escape(order.marketplace)}` : ''}).</p>
<blockquote style="border-left:3px solid #ccc;padding-left:12px;color:#444;white-space:pre-line">${escape(english) || '<i>No words, only the button.</i>'}</blockquote>
<p>${chat ? `<a href="${escape(chat)}">Answer in Messages</a>` : 'Answer in Messages.'}</p>`,
      text: `${order.customerName ?? 'A buyer'} answered our mail about order ${number}.\n\n${english || 'No words, only the button.'}\n\n${chat ? `Answer: ${chat}` : 'Answer in Messages.'}`,
    })
  } catch (error) {
    // The words stand in the chat already. Never log them.
    logger.warn('[buyer-answer] the mail to the shop did not go out', { orderId: order.id, kind: error instanceof Error ? error.name : typeof error })
  }
}
