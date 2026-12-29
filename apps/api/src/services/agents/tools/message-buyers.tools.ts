/**
 * `message-buyers`: one text to the buyers of up to 50 NAMED orders, each in their language ("the parcels leave a day later"). Many buyers in one
 * request always wait for a person, also while "Claude's changes need no approval" is on (`alwaysPerson`).
 *
 * The preview has one line for each order: it goes, or it stays out and why. At the run each line is asked again, alone: a buyer who wrote in
 * between, or whom somebody answered, stays out, the others go; so does an order that moved since (another status, money back). A closed order never
 * gets such a text (order-state.ts), and an order that stayed out in the preview never goes with this request.
 * Every message is a row in the order's chat (messages/send.service.ts `queueSend`, one key per request and order), so a run that dies in the middle
 * goes on by the minute tick and never writes to one buyer twice. The channel did not take three of them: the rest stays here as drafts (`deliver`).
 */
import { randomUUID } from 'node:crypto'
import { FEATURES as F } from '@nexus/shared/permissions'
import { languageName, MESSAGE_LANGUAGES, type MessageLanguage } from '@nexus/shared/message-language'
import { channelName, type SavedTexts, type ThreadDetail } from '@nexus/shared/messages'
import { fillText } from '@nexus/shared/saved-answer'
import { z } from 'zod'
import prisma from '../../../db.js'
import { asksOf } from '../../fulfillment/ask-first.js'
import { backToDraft } from '../../messages/automation/send-alone.js'
import { composerForOrder } from '../../messages/composer-read.js'
import { checkText, CLAUDE_KEY, ownMessages, queueSend, WENT } from '../../messages/send.service.js'
import { readTemplates } from '../../messages/template-read.js'
import { ebayBuyerOf, shownName } from '../../messages/thread-rules.js'
import { ensureThreadForOrder, usableEmail } from '../../messages/thread-store.js'
import { readNumberForBuyer } from '../../orders/number-for-buyer.js'
import type { AgentTool, ToolContext, ToolResult } from '../tool-types.js'
import { channelSaid, endOf, NOTHING_SENT, quietly, refused, say, sendNow, stoppedBy, SWITCH_PLACE, type End } from './buyer-answer-kit.js'
import { leakIn } from './leak-check.js'
import { orderStateOf, readOrderState, type OrderState } from './order-state.js'
import { staleRefusal } from './stale-preview.js'

export const BUYERS_MAX = 50
const TEXT_MAX = 2000
/** What a run may wait for by itself; the rest leaves with the minute tick. A person who pressed Approve must not wait for minutes. */
const RUN_MS = 25_000
/** The parts a text may have here; everything else about an order differs from buyer to buyer and does not belong in one text for many. */
const PARTS = ['first name', 'order number']

const textFor = (language: string) => z.string().trim().min(1).max(TEXT_MAX).optional().describe(`the text in ${language}`)
const input = z.object({
  orderIds: z.array(z.string().trim().min(1).max(64)).min(1).max(BUYERS_MAX).describe('the Nexus ids of the orders whose buyers get the message (from order-search), at most 50'),
  texts: z.object({ it: textFor('Italian'), de: textFor('German'), fr: textFor('French'), es: textFor('Spanish'), en: textFor('English') }).optional()
    .describe('the same message in each language of these buyers. {first name} and {order number} are filled in for each one. A buyer whose language is missing stays out'),
  savedAnswerId: z.string().trim().min(1).max(64).optional().describe('a saved answer in place of texts (from saved-answers); it may use only {first name} and {order number}'),
  english: z.string().trim().min(1).max(TEXT_MAX).optional().describe('the message in English, for the person who reads your request. Needed when no English text is given'),
})
type Args = z.infer<typeof input>
type Texts = Partial<Record<MessageLanguage, string>>

/** One order of the request. `status` = where the order stood (order-state.ts). `seen`, `ours` = the chat as it stood: the newest message of the buyer and how many of ours. */
interface Line { orderId: string; order: string | null; status: string | null; channel: string | null; market: string | null; chatId: string | null; language: string | null; goes: boolean; why?: string; seen: string | null; ours: number }
const ORDER = { id: true, channel: true, marketplace: true, channelOrderId: true, status: true, cancelledAt: true, customerEmail: true, customerId: true, ebayMetadata: true, customer: { select: { email: true } } } as const

async function textsOf(args: Args): Promise<{ texts: Texts; english: string; savedAnswer: { id: string; name: string } | null } | { refusal: string }> {
  if (!!args.texts === !!args.savedAnswerId) return { refusal: 'Give either texts or savedAnswerId, not both and not none' }
  let texts: Texts = Object.fromEntries(Object.entries(args.texts ?? {}).filter(([, text]) => !!text)), savedAnswer = null
  if (args.savedAnswerId) {
    const template = (await readTemplates()).find((one) => one.id === args.savedAnswerId)
    if (!template) return { refusal: 'This saved answer is not here any more. saved-answers lists them' }
    texts = Object.fromEntries(Object.entries(template.texts as SavedTexts).flatMap(([language, saved]) => (saved?.text.trim() ? [[language, saved.text.trim()]] : [])))
    savedAnswer = { id: template.id, name: template.name }
  }
  const english = texts.en ?? args.english
  if (!Object.keys(texts).length) return { refusal: 'Give the text in at least one language' }
  if (!english) return { refusal: 'Give the message in English too (english): the person who reads your request needs it' }
  for (const [language, text] of Object.entries(texts)) {
    const strange = [...text.matchAll(/\{([^{}\n]{1,40})\}/g)].map((match) => match[1].toLowerCase()).find((part) => !PARTS.includes(part))
    if (strange) return { refusal: `The ${languageName(language)} text has the part {${strange}}. A text for many buyers fills only {first name} and {order number}` }
    // A mail of the own shop may hold an offer when it answers one buyer; sent to many it is advertising, and nobody asked them.
    const advert = checkText({ text, route: 'EBAY', language: null, proactive: true }).find((issue) => issue.code === 'ADVERT')
    if (advert) return { refusal: `The ${languageName(language)} text looks like advertising (“${advert.match}”). This tool writes to buyers about their order only` }
  }
  return { texts, english, savedAnswer }
}
/** The text for one order. A buyer without a name: the part goes away with its space, as in the write box. */
const filled = (text: string, buyer: string | null, number: string, language: string) => fillText(text, { thread: { buyer: buyer ?? '', productName: null }, panel: { order: { lines: [], buyerNumber: number, number, tracking: null }, sizes: null } } as unknown as Pick<ThreadDetail, 'thread' | 'panel'>, language as MessageLanguage)

type Found = NonNullable<Awaited<ReturnType<typeof composerForOrder>>>
/** Why this order stays out now; null = its buyer can be written to. `text` = what they would read. */
async function outNow(found: Found, texts: Texts, state: OrderState, askWhy: string | undefined): Promise<{ why: string } | { text: string }> {
  const { composer, thread, order } = found
  if (state.closed) return { why: state.closed }
  if (askWhy) return { why: `${askWhy}: look at this order first` }
  if (thread.id && thread.state === 'TO_ANSWER' && (await prisma.buyerThread.findUnique({ where: { id: thread.id }, select: { answerSince: true } }))?.answerSince) return { why: 'the buyer wrote and waits for an answer: answer in this chat instead' }
  if (thread.id && await prisma.buyerMessage.count({ where: { threadId: thread.id, direction: 'OUT', status: { in: WENT }, deletedAt: null, OR: [{ createdAt: { gte: dayAgo() } }, { sentAt: { gte: dayAgo() } }] } })) return { why: 'we wrote to this buyer in the last 24 hours already' }
  if (composer.copyOnly) return { why: `${channelName(thread.channel)} takes no messages from Nexus` }
  if (composer.held) return { why: composer.heldCode === 'SENDING_OFF' ? `answers from Nexus are off for this channel (${SWITCH_PLACE})` : composer.held }
  const text = texts[composer.language as MessageLanguage]
  if (!text) return { why: `the buyer reads ${languageName(composer.language)}, and there is no text in it` }
  const words = filled(text, shownName(order.customerName), await readNumberForBuyer(order), composer.language)
  const stop = stoppedBy(checkText({ text: words, route: composer.route, language: composer.language, proactive: found.proactive, keep: [...(composer.keep ?? []), await readNumberForBuyer(order)] }))
  return stop ? { why: stop } : { text: words }
}
const dayAgo = () => new Date(Date.now() - 86_400_000)

interface Plan { texts: Texts; english: string; lines: Line[]; words: Map<string, string>; templateId: string | null; preview: Record<string, unknown> }
async function prepare(args: Args): Promise<Plan | { refusal: string }> {
  const given = await textsOf(args)
  if ('refusal' in given) return given
  const { texts, english, savedAnswer } = given
  const leak = await leakIn([...Object.values(texts), english])
  if (leak) return { refusal: leak }
  const ids = [...new Set(args.orderIds)]
  const orders = new Map((await prisma.order.findMany({ where: { id: { in: ids }, deletedAt: null }, select: ORDER })).map((order) => [order.id, order]))
  const asks = await asksOf(ids)
  const lines: Line[] = [], words = new Map<string, string>(), buyers = new Map<string, string>()
  for (const orderId of ids) {
    const order = orders.get(orderId)
    const found = order ? await composerForOrder(orderId) : null
    if (!order || !found) { lines.push({ orderId, order: null, status: null, channel: null, market: null, chatId: null, language: null, goes: false, why: 'this order is not here', seen: null, ours: 0 }); continue }
    const chatId = found.thread.id
    const state = await orderStateOf(order)
    const line: Line = { orderId, order: order.channelOrderId, status: state.status, channel: String(order.channel), market: order.marketplace, chatId, language: found.composer.language, goes: false, seen: chatId ? await newestOf(chatId) : null, ours: chatId ? await ownMessages(chatId) : 0 }
    lines.push(line)
    const who = keysOf(order)
    const other = who.map((key) => buyers.get(key)).find(Boolean)
    const out = other ? { why: `the same buyer as order ${other}: one message is enough` } : await outNow(found, texts, state, asks.get(orderId))
    if ('why' in out) { line.why = out.why; continue }
    line.goes = true
    words.set(orderId, out.text)
    who.forEach((key) => buyers.set(key, order.channelOrderId))
  }
  const goes = lines.filter((line) => line.goes)
  if (!goes.length) return { refusal: `Nobody can get this message. ${lines.slice(0, 10).map((line) => `${line.order ?? line.orderId}: ${line.why}`).join('; ')}${lines.length > 10 ? `; and ${lines.length - 10} more` : ''}` }
  const out = lines.length - goes.length
  return {
    texts, english, lines, words, templateId: savedAnswer?.id ?? null,
    preview: {
      action: 'message-buyers', orderIds: ids,
      summary: `Writes one message to ${goes.length === 1 ? 'one buyer' : `${goes.length} buyers`}, each in their language.${out ? ` ${out === 1 ? 'One order stays' : `${out} orders stay`} out.` : ''} It cannot be taken back.`,
      mode: 'live: each message goes to its buyer, one after the other', totals: { orders: lines.length, goes: goes.length, staysOut: out },
      texts, english, ...(savedAnswer ? { savedAnswer } : {}), lines,
      note: 'Each order and chat is looked at once more right before its message goes. When a channel does not take three of them, the rest stays here as drafts.',
    },
  }
}
const newestOf = async (threadId: string) => (await prisma.buyerMessage.findFirst({ where: { threadId, direction: 'IN', via: { not: 'notice' }, deletedAt: null }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], select: { id: true } }))?.id ?? null
/** What says "the same buyer": an address or an eBay name. Amazon hides both, there each order stands alone. */
function keysOf(order: { channel: unknown; customerEmail: string | null; customerId: string | null; ebayMetadata: unknown; customer: { email: string } | null }): string[] {
  const mail = usableEmail(order.customerEmail), name = order.channel === 'EBAY' ? ebayBuyerOf(order) : null
  return [...(mail ? [`mail:${mail.toLowerCase()}`] : []), ...(name ? [`ebay:${name}`] : []), ...(order.customerId && usableEmail(order.customer?.email) ? [`customer:${order.customerId}`] : [])]
}

const MOVED = 'the order changed since you approved it'
const movedWords = (then: string | null, now: string | null) => `${MOVED} (${then ?? 'not known'}, now ${now ?? 'not here'})`
export const MESSAGE_BUYERS_FIELDS = ['orderIds', 'texts', 'english', 'mode']
type Ended = { orderId: string; order: string | null; chatId: string | null; messageId: string | null; outcome: End['how'] | 'STAYED_OUT'; why?: string }

async function run(plan: Plan, ctx: ToolContext): Promise<ToolResult> {
  const approved = new Map(((ctx.approvedPreview as { lines?: Line[] } | null | undefined)?.lines ?? plan.lines).filter((line) => line.goes).map((line) => [line.orderId, line]))
  const request = ctx.approvalId ?? randomUUID()
  const ends: Ended[] = []
  const waiting: { end: Ended; messageId: string; /** Where the order stood when the person said yes. */ was: string | null }[] = []
  // First every message gets its row: from then on nothing is forgotten and nothing goes twice, whatever happens to this process.
  for (const line of plan.lines) {
    const then = approved.get(line.orderId)
    if (!then) continue
    const end: Ended = { orderId: line.orderId, order: line.order, chatId: line.chatId, messageId: null, outcome: 'STAYED_OUT' }
    ends.push(end)
    const sendKey = `${CLAUDE_KEY}${request}:${line.orderId}`
    // The same request once more (its first run died): the row says how it ended.
    const before = await prisma.buyerMessage.findFirst({ where: { sendKey }, select: { id: true, threadId: true } })
    if (before) { end.messageId = before.id; end.chatId = before.threadId; waiting.push({ end, messageId: before.id, was: then.status === undefined ? line.status : then.status }); continue }
    if (then.status !== undefined && line.status !== then.status) { end.why = movedWords(then.status, line.status); continue }
    if (!line.goes) { end.why = line.why; continue }
    if (line.seen !== then.seen || line.ours !== then.ours) { end.why = 'somebody wrote in this chat since you approved it'; continue }
    const made = await refused(async () => {
      const chatId = await ensureThreadForOrder(line.orderId)
      if (!chatId) return null
      return { chatId, ...(await queueSend(chatId, { text: plan.words.get(line.orderId)!, textEn: plan.english, language: line.language, seenMessageId: line.seen, templateId: plan.templateId }, { actor: ctx.userId ?? null, sendKey, via: 'claude', approvalId: ctx.approvalId ?? null, atOnce: true, ownSeen: line.ours })) }
    })
    if ('refusal' in made) { end.why = channelSaid(made.refusal); continue }
    if (!made.done) { end.why = 'this order is not here'; continue }
    end.chatId = made.done.chatId
    end.messageId = made.done.messageId
    waiting.push({ end, messageId: made.done.messageId, was: line.status })
  }
  const until = Date.now() + RUN_MS
  for (const { end, messageId, was } of waiting) {
    // The messages before this one took their seconds, or an earlier run died: did the order move? Then the words wait as a draft for a person. Asked for
    // each one, also when the seconds of this run are used up: what stays in the queue goes with the minute tick. Only a row that waits can go back.
    const now = (await readOrderState(end.orderId))?.status ?? null
    if (now !== was && await backToDraft(messageId, { code: 'ORDER_MOVED', words: `Not sent: ${movedWords(was, now)}.` })) { end.outcome = 'DRAFT'; end.why = `${movedWords(was, now)}. The words stand as a draft in the chat`; continue }
    const ended = Date.now() < until ? await sendNow(messageId, 5_000) : await endOf(messageId)
    end.outcome = ended.how
    if (ended.how !== 'SENT') end.why = ended.words
  }
  const count = (...how: Ended['outcome'][]) => ends.filter((end) => how.includes(end.outcome)).length
  const totals = { sent: count('SENT'), onTheirWay: count('ON_ITS_WAY'), notSure: count('UNSURE'), notSent: count('NOT_SENT', 'DRAFT', 'STAYED_OUT') }
  const bad = ends.filter((end) => !['SENT', 'ON_ITS_WAY'].includes(end.outcome))
  const data = { totals, orders: ends }
  // The record of the run holds ids and codes only.
  const change = { before: null, after: { totals, messages: ends.map(({ orderId, chatId, messageId, outcome }) => ({ orderId, chatId, messageId, outcome })) } }
  if (!bad.length) return { ok: true, data, change }
  const words = `${totals.sent || 'None'} went to ${totals.sent === 1 ? 'its buyer' : 'their buyers'}${totals.onTheirWay ? `, ${totals.onTheirWay} are on their way` : ''}. Not these: ${bad.slice(0, 10).map((end) => `${end.order}: ${end.why}`).join('; ')}${bad.length > 10 ? `; and ${bad.length - 10} more` : ''}`
  // One message has its row: it ran, partly, and never runs a second time ("Send again" stands in each chat). No row at all: a person may approve it again.
  return ends.some((end) => end.messageId) ? { ok: false, error: words, data, change } : { ok: false, error: words }
}

const messageBuyers: AgentTool = {
  name: 'message-buyers',
  title: 'Write one message to many buyers',
  input,
  requires: [F.messagesView, F.messagesSend],
  category: 'comms',
  surfaces: ['mcp'],
  riskTier: 'high',
  readOnly: false,
  alwaysAsk: true,
  alwaysPerson: true,
  openWorld: true,
  reversibility: 'none',
  maxClaudeTrust: 'ask',
  description:
    'Write one message to the buyers of up to 50 named orders of this business, each in their language: Amazon (only a question, before the parcel leaves), eBay and the own shop. '
    + 'You give the text in each language; {first name} and {order number} are filled in. The preview has one line for each order: it goes, or it stays out and why (the order is cancelled, paid back or came back, the buyer wants no '
    + 'mails, there is no way to them, they wait for an answer or want another size, we wrote to them today, the text is missing in their language, the channel is switched off). It stops when a '
    + 'channel does not take three. Always waits for a person to approve it in Nexus, whatever the switches say; a sent message cannot be taken back. Never use it for advertising or to ask '
    + 'for reviews (request-reviews does that). To answer one buyer use answer-buyer.',
  handler: (args) => quietly('message-buyers', async () => {
    const plan = await prepare(args as unknown as Args)
    return 'refusal' in plan ? say(plan.refusal) : { ok: true, preview: plan.preview }
  }),
  execute: (args, ctx) => quietly('message-buyers', async () => {
    const plan = await prepare(args as unknown as Args)
    if ('refusal' in plan) return say(plan.refusal, NOTHING_SENT)
    const stale = staleRefusal(ctx.approvedPreview, plan.preview, MESSAGE_BUYERS_FIELDS, 'the request')
    return stale ? { ok: false, error: stale } : run(plan, ctx)
  }),
}

export const MESSAGE_BUYERS_TOOLS: AgentTool[] = [messageBuyers]
