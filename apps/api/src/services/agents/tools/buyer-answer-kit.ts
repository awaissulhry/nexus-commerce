/**
 * Claude writes to a buyer — what `answer-buyer`, `save-answer-draft` and `message-buyers` share: the chat as the page reads it, our words with
 * their English, the checks of the page, and how a send ended. The rules themselves are the services' own (messages/send.service.ts,
 * message-route.ts, @nexus/shared/message-check): here is only their answer in a sentence.
 *
 * No word, name or address of a buyer goes into a preview, an error or a result: ids, order numbers, OUR words and counts only.
 */
import type { CheckIssue } from '@nexus/shared/message-check'
import { languageName, MESSAGE_LANGUAGES, sentenceLanguage } from '@nexus/shared/message-language'
import { withoutPerson } from '@nexus/shared/message-privacy'
import { channelName, ROUTE_WORDS, type MessageRoute, type ThreadDetail } from '@nexus/shared/messages'
import { templateBox } from '@nexus/shared/saved-answer'
import { z } from 'zod'
import prisma from '../../../db.js'
import { MessageRefusal } from '../../messages/refusal.js'
import { deliver } from '../../messages/send.service.js'
import { readTemplates } from '../../messages/template-read.js'
import { readThreadRow, threadDetail } from '../../messages/thread-read.js'
import { faultPlace } from '../fault-place.js'

export const NOTHING = 'Nothing was queued.'
export const NOTHING_SENT = 'Nothing was sent.'
export const SWITCH_PLACE = 'Messages › Settings, “Answers from Nexus go out”'
/** One sentence, then what did (not) happen. */
export const say = (words: string, end = NOTHING): { ok: false; error: string } => ({ ok: false, error: `${/[.!?”"]$/.test(words.trim()) ? words.trim() : `${words.trim()}.`} ${end}` })
/** The words of a channel or a mail service can repeat who the message was for. */
export const channelSaid = (words: string | null | undefined): string => withoutPerson((words ?? '').trim()).slice(0, 300)
/** A press the service refuses, as an answer of a tool; anything else is a fault and goes on. */
export async function refused<T>(work: () => Promise<T>): Promise<{ done: T } | { refusal: string }> {
  try { return { done: await work() } } catch (error) {
    if (error instanceof MessageRefusal) return { refusal: error.message }
    throw error
  }
}

/** Any other fault keeps no word: a fault of the database can carry a whole row, and the run of a call and the reason of a request are kept. */
export async function quietly<T>(name: string, work: () => Promise<T>): Promise<T> {
  try { return await work() } catch (error) {
    const { name: kind, code } = (error ?? {}) as { name?: string; code?: string }
    throw Object.assign(new Error(`${name} could not finish (${kind ?? 'Error'}${code ? ` ${code}` : ''})`), { name: kind ?? 'Error', place: faultPlace(error), ...(code ? { code } : {}) })
  }
}

// ── The arguments ───────────────────────────────────────────────────

export const TEXT_MAX = 5000
export const chatIdArg = z.string().trim().min(1).max(64).describe('the chat, from buyer-chats or buyer-chat (chatId)')
export const textArg = z.string().trim().min(1).max(TEXT_MAX).optional().describe('your words to the buyer, in the language of the chat, ready to be read by them: no [gap] and no {part} left open. Leave it out when you name savedAnswerId')
export const savedAnswerArg = z.string().trim().min(1).max(64).optional().describe('a saved answer (from buyer-chat or saved-answers) in place of text: Nexus fills it with the facts of this chat')
export const englishArg = z.string().trim().min(1).max(TEXT_MAX).optional().describe('the same words in English, for the person who reads your request. Needed when the text is not English')
export const languageArg = z.enum(MESSAGE_LANGUAGES).optional().describe('only when the buyer asked for another language than the chat has: the language of text')

export interface WordArgs { chatId: string; text?: string; savedAnswerId?: string; english?: string; language?: string }

// ── The chat ────────────────────────────────────────────────────────

export type ChatRow = NonNullable<Awaited<ReturnType<typeof readThreadRow>>>
export interface Chat { id: string; row: ChatRow; detail: ThreadDetail; order: { id: string; channelOrderId: string; channel: string; marketplace: string | null; status: string } | null }
export async function readChat(chatId: string): Promise<Chat | { refusal: string }> {
  const row = await readThreadRow(chatId)
  const detail = row && await threadDetail(chatId, { viewer: null })
  if (!row || !detail) return { refusal: 'This chat is not here. It may be deleted, or it belongs to another business. buyer-chats lists the chats.' }
  if (row.deletedAt) return { refusal: 'This chat lies in “Deleted”. A person can bring it back in Messages.' }
  if (row.kind !== 'BUYER') return { refusal: 'This is a notice of the channel, not a chat with a buyer: nobody reads an answer there.' }
  const order = row.orderId ? await prisma.order.findUnique({ where: { id: row.orderId }, select: { id: true, channelOrderId: true, channel: true, marketplace: true, status: true } }) : null
  return { id: chatId, row, detail, order: order && { ...order, channel: String(order.channel), status: String(order.status) } }
}
/** "the eBay chat of order 12-…", "an Instagram chat without an order". */
export const chatWords = (chat: Chat): string => { const name = channelName(chat.row.channel); return chat.order ? `the ${name} chat of order ${chat.order.channelOrderId}` : `${/^[AEIO]/i.test(name) ? 'an' : 'a'} ${name} chat without an order` }

export interface Words { text: string; english: string | null; language: string; savedAnswer: { id: string; name: string } | null }
/** Our words for this chat: typed ones, or a saved answer filled as the write box fills it. */
export async function readWords(args: WordArgs, chat: Chat): Promise<Words | { refusal: string }> {
  const { composer } = chat.detail
  if (!!args.text === !!args.savedAnswerId) return { refusal: 'Give either text or savedAnswerId, not both and not none' }
  const language = args.language ?? composer.language
  let text = args.text?.replace(/\r\n?/g, '\n').trim() ?? '', english = args.english?.trim() || null, savedAnswer: Words['savedAnswer'] = null
  if (args.savedAnswerId) {
    const template = (await readTemplates()).find((one) => one.id === args.savedAnswerId)
    if (!template) return { refusal: 'This saved answer is not here any more. saved-answers lists them' }
    if (template.channels.length && !template.channels.includes(chat.row.channel)) return { refusal: `The saved answer “${template.name}” is not for ${channelName(chat.row.channel)}` }
    const box = templateBox(template, { ...chat.detail, composer: { ...composer, language, english: language === 'en' } })
    if (!box?.text) return { refusal: `The saved answer “${template.name}” has no words in ${languageName(language)}. Write the text yourself` }
    text = box.text
    english = box.textEn || english
    savedAnswer = { id: template.id, name: template.name }
  }
  if (language === 'en') english = null
  else if (!english) return { refusal: `The buyer reads ${languageName(language)}. Give the same words in English too (english): the person who reads your request needs them` }
  // By the whole sentence: two short words ("e", "a") must not refuse a good text.
  else if (['it', 'de', 'fr', 'es'].includes(sentenceLanguage(english) ?? '')) return { refusal: '“english” holds words of another language. Give the English of your text' }
  return { text, english, language, savedAnswer }
}
/** "[size]", "Fill in …": what stops the text, in one line; null = nothing. The wrong language stops Claude, it only warns a person. */
export function stoppedBy(issues: readonly CheckIssue[]): string | null {
  const stops = issues.filter((issue) => issue.level === 'block' || issue.code === 'LANGUAGE')
  return stops.length ? stops.map((issue) => `${issue.words}${issue.match ? ` (“${issue.match}”)` : ''}`).join(' ') : null
}
/** The page's remarks that do not stop it. */
export const remarks = (issues: readonly CheckIssue[]): { words: string; match?: string }[] => issues.filter((issue) => issue.level !== 'block' && issue.code !== 'LANGUAGE').map(({ words, match }) => ({ words, ...(match ? { match } : {}) }))
export const wayWords = (route: MessageRoute): string => ROUTE_WORDS[route]

// ── How a send ended ────────────────────────────────────────────────

export type End = { how: 'SENT' | 'NOT_SENT' | 'UNSURE' | 'DRAFT' | 'ON_ITS_WAY'; words: string }
const END_SELECT = { status: true, error: true, errorCode: true } as const
/** Sends one queued message now, or looks at who does it. Never twice: `deliver` claims the row. `patience` = how long to wait for somebody else's call. */
export async function sendNow(messageId: string, patience = 20_000): Promise<End> {
  await deliver(messageId)
  return endOf(messageId, patience)
}
export async function endOf(messageId: string, patience = 0): Promise<End> {
  const until = Date.now() + patience
  for (;;) {
    const row = await prisma.buyerMessage.findUnique({ where: { id: messageId }, select: END_SELECT })
    if (!row) return { how: 'NOT_SENT', words: 'The message is not here any more.' }
    if (['QUEUED', 'SENDING'].includes(row.status) && Date.now() < until) { await new Promise((done) => setTimeout(done, 400)); continue }
    const why = channelSaid(row.error)
    switch (row.status) {
      case 'SENT': return { how: 'SENT', words: 'It went to the buyer.' }
      case 'UNKNOWN': case 'PENDING': return { how: 'UNSURE', words: `Nexus is not sure whether it went out${why ? ` (${why})` : ''}. Do not send it again: a person looks at the chat in Messages first.` }
      case 'QUEUED': case 'SENDING': return { how: 'ON_ITS_WAY', words: 'It is on its way: Nexus sends it within the next minutes.' }
      case 'DRAFT': return { how: 'DRAFT', words: `${why || 'It did not go.'} The words stand as a draft in the chat.` }
      case 'DRY_RUN': return { how: 'NOT_SENT', words: `Answers from Nexus were switched off for this channel (${SWITCH_PLACE}).` }
      case 'SUPPRESSED': return { how: 'NOT_SENT', words: 'This buyer wants no mails.' }
      default: return { how: 'NOT_SENT', words: why || 'The channel did not take it.' }
    }
  }
}
