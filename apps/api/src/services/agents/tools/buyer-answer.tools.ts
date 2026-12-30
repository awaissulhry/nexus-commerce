/**
 * Claude answers a buyer (29 December 2026). Each tool goes the way of the Messages page: the same write box (`composerFor`), the same checks
 * (`checkText`), the same sender (messages/send.service.ts: one row, one claim, one call to the channel, never a second one).
 *
 *   answer-buyer        one answer in one chat. It cannot be taken back, so it always is a request; a person says yes, or the business's switch
 *                       "Claude's changes need no approval" does. A buyer who wrote again, an answer of ours in between, an order that moved, a
 *                       switch that went off: the request is old and nothing goes. Never the same words twice in a day.
 *   save-answer-draft   words in the write box for a person. Nobody gets anything; never over the words of a person; undone in full.
 *   message-buyers      one text to the buyers of up to 50 named orders: message-buyers.tools.ts.
 *
 * The switch "Answers from Nexus go out" counts for Claude on every way: off = refused in words, and nothing is kept to go later.
 */
import { createHash, randomUUID } from 'node:crypto'
import { FEATURES as F } from '@nexus/shared/permissions'
import { channelName } from '@nexus/shared/messages'
import { languageName } from '@nexus/shared/message-language'
import { z } from 'zod'
import prisma from '../../../db.js'
import { draftIn, dropClaudeDraft, NOT_OVER, saveClaudeDraft, type StandingDraft } from '../../messages/claude-draft.js'
import { metaWindow } from '../../messages/meta-window.js'
import { checkText, CLAUDE_KEY, ownMessages, queueSend, saidAlready, SAID_ALREADY, sendAgain } from '../../messages/send.service.js'
import type { AgentTool, ToolChange, ToolContext, ToolResult } from '../tool-types.js'
import { readAsks } from './ask-first.js'
import { chatIdArg, chatWords, channelSaid, englishArg, languageArg, NOTHING_SENT, quietly, readChat, readWords, refused, remarks, savedAnswerArg, say, sendNow, stoppedBy, SWITCH_PLACE, textArg, wayWords, type Chat, type WordArgs, type Words } from './buyer-answer-kit.js'
import { leakIn } from './leak-check.js'
import { MESSAGE_BUYERS_TOOLS } from './message-buyers.tools.js'
import { staleRefusal } from './stale-preview.js'

const DRAFT_INSTEAD = 'To leave the words for a person, call save-answer-draft with the same chatId and words.'
export const ANSWER_FIELDS = ['chatId', 'order', 'route', 'mode', 'language', 'text', 'answersMessage', 'ourMessages']
const shortHash = (text: string) => createHash('sha256').update(text).digest('hex').slice(0, 16)

type AnswerArgs = WordArgs & { seenMessageId?: string }
interface Ready { chat: Chat; words: Words; draft: StandingDraft | null; ours: number; seen: string | null; preview: Record<string, unknown> }

/** The message the answer is for: the buyer's newest one, and Claude must have read it. */
async function seenRefusal(args: AnswerArgs, chat: Chat): Promise<string | null> {
  const newest = chat.detail.composer.seenMessageId
  const given = args.seenMessageId ?? null
  if (newest === given) return null
  if (!newest) return 'The buyer did not write in this chat yet, so there is no message to answer. Leave seenMessageId out'
  if (!given) return 'Name the newest message of the buyer that you read (seenMessageId, from buyer-chat). Read the chat first'
  if (!(await prisma.buyerMessage.count({ where: { id: given, threadId: chat.id } }))) return 'seenMessageId is not a message of this chat. Is this the right chat? Read it with buyer-chat first'
  const at = chat.detail.messages.find((message) => message.id === newest)?.at
  return `The buyer wrote again${at ? ` (${at})` : ''}, message ${newest}. Read the chat again with buyer-chat, then answer`
}

/** One request for one chat at a time: Claude asks again when an answer to it got lost, and the buyer would read both. */
async function waitsAlready(chatId: string, ctx: ToolContext): Promise<string | null> {
  if (ctx.via !== 'claude' || ctx.approvalId) return null
  const open = await prisma.agentApproval.findFirst({ where: { toolName: 'answer-buyer', status: { in: ['pending', 'scheduled', 'executing'] }, args: { path: ['chatId'], equals: chatId } }, orderBy: { requestedAt: 'desc' }, select: { id: true } })
  return open ? `An answer for this chat waits already (approvalId ${open.id}). Read approval-status; a person can stop it on the Approvals page` : null
}

/** What would go to the buyer, or why not. Reads only. */
async function prepareAnswer(args: AnswerArgs, ctx: ToolContext): Promise<Ready | { refusal: string }> {
  const chat = await readChat(args.chatId)
  if ('refusal' in chat) return chat
  const { composer } = chat.detail
  const { route } = composer
  if (composer.heldCode === 'SENDING_OFF') return { refusal: `${composer.held!.replace('You can switch them on in Messages › Settings', `An owner can switch them on in ${SWITCH_PLACE}`)} ${DRAFT_INSTEAD}` }
  if (composer.held) return { refusal: composer.held }
  if ((route === 'INSTAGRAM' || route === 'MESSENGER') && metaWindow(chat.row.lastInAt, new Date()) === 'by-hand') return { refusal: `The buyer’s last message is more than 24 hours old. ${channelName(chat.row.channel)} takes only an answer that a person writes and sends now. ${DRAFT_INSTEAD}` }
  const old = await seenRefusal(args, chat) ?? await waitsAlready(chat.id, ctx)
  if (old) return { refusal: old }
  const words = await readWords(args, chat)
  if ('refusal' in words) return words
  const issues = checkText({ text: words.text, route, language: words.language, proactive: !chat.row.lastInAt, keep: composer.keep })
  const stop = stoppedBy(issues) ?? await leakIn([words.text, words.english], { threadId: chat.id, orderId: chat.order?.id }) ?? (await saidAlready(chat.id, words.text) ? SAID_ALREADY : null)
  if (stop) return { refusal: stop }
  const [draft, ours] = await Promise.all([draftIn(chat.id), ownMessages(chat.id)])
  if (composer.copyOnly && draft && draft.by !== 'CLAUDE') return { refusal: NOT_OVER[draft.by] }
  const asks = await readAsks([chat.order])
  if (chat.order) asks.goesOn(chat.order)
  const waits = chat.detail.thread.waits
  const name = channelName(chat.row.channel)
  const warnings = [
    ...(waits && !asks.fields().askFirst ? [`Still open in this chat: ${waits}. An answer alone does not change the order.`] : []),
    ...(!chat.row.lastInAt ? ['The buyer did not write in this chat yet: this is a first message.'] : []),
    ...(!composer.copyOnly && draft && draft.by !== 'CLAUDE' ? [`${draft.by === 'RULE' ? 'The draft of an automatic message' : 'A draft of a person'} stands in this chat. It stays there and does not go with this answer.`] : []),
  ]
  return {
    chat, words, draft, ours, seen: composer.seenMessageId,
    preview: {
      action: 'answer-buyer', chatId: chat.id, orderId: chat.order?.id ?? null,
      summary: composer.copyOnly
        ? `Puts the answer as a draft into ${chatWords(chat)}, in ${languageName(words.language)}. ${name} takes no answers from Nexus: a person copies it there.`
        : `Answers the buyer in ${chatWords(chat)}, in ${languageName(words.language)}. It cannot be taken back.`,
      order: chat.order, channel: chat.row.channel, marketplace: chat.row.marketplace, route, way: wayWords(route),
      mode: composer.copyOnly ? `draft: Nexus cannot send into ${name}, a person copies the words there` : 'live: it goes to the buyer',
      language: words.language, text: words.text, english: words.english, ...(words.savedAnswer ? { savedAnswer: words.savedAnswer } : {}),
      answersMessage: composer.seenMessageId, ourMessages: ours, checks: remarks(issues), ...asks.fields(), ...(warnings.length ? { warnings } : {}),
    },
  }
}

const answerBuyer: AgentTool = {
  name: 'answer-buyer',
  title: 'Answer a buyer in a chat',
  input: z.object({
    chatId: chatIdArg,
    seenMessageId: z.string().trim().min(1).max(64).optional().describe('the newest message of the buyer that you read (seenMessageId of buyer-chat). When the buyer wrote again since, nothing goes. Leave it out only when the buyer never wrote in this chat'),
    text: textArg, savedAnswerId: savedAnswerArg, english: englishArg, language: languageArg,
  }),
  requires: [F.messagesView, F.messagesSend],
  category: 'comms',
  surfaces: ['mcp'],
  riskTier: 'high',
  readOnly: false,
  alwaysAsk: true,
  openWorld: true,
  // A sent message cannot be recalled: never more than a person's own yes.
  reversibility: 'none',
  maxClaudeTrust: 'ask',
  description:
    'Answer one buyer in one chat of this business, in the language of the chat, with your own words or a saved answer. Read the chat with buyer-chat first and give '
    + 'its seenMessageId: when the buyer wrote again, or one of us answered, nothing goes. Works on Amazon (by mail, once the buyer wrote), eBay, the own shop, '
    + 'Instagram and Messenger; Etsy and WhatsApp take no answers from Nexus, so there the words become a draft that a person copies. When “Answers from Nexus go '
    + 'out” is off for the channel it is refused and nothing goes later: use save-answer-draft. An answer changes no order: askFirst in the preview says what the '
    + 'buyer still wants, and then a person always decides. Requires approval; a sent answer cannot be taken back. For a new message about an order use '
    + 'send-customer-message, for many orders message-buyers.',
  handler: (args, ctx) => quietly('answer-buyer', async () => {
    const ready = await prepareAnswer(args as unknown as AnswerArgs, ctx)
    return 'refusal' in ready ? say(ready.refusal) : { ok: true, preview: ready.preview }
  }),
  execute: (args, ctx) => quietly('answer-buyer', async () => {
    const ready = await prepareAnswer(args as unknown as AnswerArgs, ctx)
    if ('refusal' in ready) return say(ready.refusal, NOTHING_SENT)
    const stale = staleRefusal(ctx.approvedPreview, ready.preview, ANSWER_FIELDS, 'the chat')
    if (stale) return { ok: false, error: stale }
    return ready.chat.detail.composer.copyOnly ? leaveDraft(ready, ctx) : sendAnswer(ready, ctx)
  }),
}

async function leaveDraft({ chat, words }: Ready, ctx: ToolContext): Promise<ToolResult> {
  const saved = await refused(() => saveClaudeDraft(chat.id, draftOf(words), ctx.userId ?? null))
  if ('refusal' in saved) return say(saved.refusal, NOTHING_SENT)
  const name = channelName(chat.row.channel)
  return { ok: true, data: { chatId: chat.id, messageId: saved.done.messageId, outcome: 'DRAFT', words: `The words stand as a draft in the chat. A person copies them into ${name} and then says there that they sent them.` }, change: { before: null, after: { chatId: chat.id, messageId: saved.done.messageId, outcome: 'DRAFT' } } }
}

async function sendAnswer({ chat, words, draft, ours, seen }: Ready, ctx: ToolContext): Promise<ToolResult> {
  const key = `${CLAUDE_KEY}${ctx.approvalId ?? randomUUID()}:${chat.id}:${shortHash(words.text)}`
  const by = { actor: ctx.userId ?? null, via: 'claude', approvalId: ctx.approvalId ?? null, atOnce: true, ownSeen: ours } as const
  // The same request once more, after the channel said no: the same message leaves again, as the page's “Send again”.
  const before = ctx.approvalId ? await prisma.buyerMessage.findFirst({ where: { approvalId: ctx.approvalId, threadId: chat.id, sendKey: { startsWith: key }, status: { in: ['FAILED', 'DRY_RUN'] } }, orderBy: { updatedAt: 'desc' }, select: { id: true, attempt: true } }) : null
  const queued = await refused(() => before
    ? sendAgain(before.id, { seenMessageId: seen }, { ...by, sendKey: `${key}:${before.attempt + 1}` })
    : queueSend(chat.id, { text: words.text, textEn: words.english, language: words.language, seenMessageId: seen, templateId: words.savedAnswer?.id ?? null, draftId: draft?.by === 'CLAUDE' ? draft.id : null }, { ...by, sendKey: key }))
  if ('refusal' in queued) return say(queued.refusal, NOTHING_SENT)
  const { messageId } = queued.done
  const end = await sendNow(messageId)
  const change: ToolChange = { before: null, after: { chatId: chat.id, orderId: chat.order?.id ?? null, messageId, outcome: end.how } }
  if (end.how === 'SENT' || end.how === 'ON_ITS_WAY') return { ok: true, data: { chatId: chat.id, messageId, outcome: end.how, words: end.words }, change }
  // Not sure = it may have gone. It counts as a run, so that nobody approves it a second time.
  return { ok: false, error: channelSaid(end.words), ...(end.how === 'UNSURE' ? { change } : {}) }
}

// ── save-answer-draft ───────────────────────────────────────────────

const draftOf = (words: Words) => ({ text: words.text, textEn: words.english, language: words.language, templateId: words.savedAnswer?.id ?? null })
type DraftArgs = WordArgs & { takeOut?: boolean }
interface BoxState { chatId: string; draft: { text: string; english: string | null; language: string } | null }
const boxOf = (chatId: string, draft: StandingDraft | null): BoxState => ({ chatId, draft: draft && { text: draft.words.text, english: draft.words.textEn, language: draft.words.language } })
/** One draft of Claude in the box, at most this long, may be saved without a person when the business lets it. */
export const DRAFT_LIMITS = z.object({ maxSigns: z.number().int().min(100).max(5000).default(2000).describe('the most signs a draft may have that Claude puts into a chat without a person') })

async function prepareDraft(args: DraftArgs): Promise<{ chat: Chat; words: Words | null; old: StandingDraft | null; preview: Record<string, unknown> } | { refusal: string }> {
  const chat = await readChat(args.chatId)
  if ('refusal' in chat) return chat
  const old = await draftIn(chat.id)
  if (old && old.by !== 'CLAUDE') return { refusal: NOT_OVER[old.by] }
  const head = { action: 'save-answer-draft', chatId: chat.id, orderId: chat.order?.id ?? null, order: chat.order, channel: chat.row.channel, marketplace: chat.row.marketplace }
  const before = old ? { text: old.words.text, english: old.words.textEn } : null
  if (args.takeOut) {
    if (args.text || args.savedAnswerId) return { refusal: 'takeOut takes the draft out: give no text and no savedAnswerId with it' }
    if (!old) return { refusal: 'There is no draft of Claude in this chat' }
    return { chat, words: null, old, preview: { ...head, summary: `Takes Claude’s own draft out of ${chatWords(chat)}. Nobody gets anything.`, before, text: null } }
  }
  const words = await readWords(args, chat)
  if ('refusal' in words) return words
  const { composer } = chat.detail
  const leak = await leakIn([words.text, words.english], { threadId: chat.id, orderId: chat.order?.id })
  if (leak) return { refusal: leak }
  const issues = checkText({ text: words.text, route: composer.route, language: words.language, proactive: !chat.row.lastInAt, keep: composer.keep })
  const stop = stoppedBy(issues)
  return {
    chat, words, old,
    preview: {
      ...head, language: words.language, before, text: words.text, english: words.english, ...(words.savedAnswer ? { savedAnswer: words.savedAnswer } : {}),
      summary: `Puts words into the write box of ${chatWords(chat)}${old ? ', in place of Claude’s older draft' : ''}. Nobody gets them until a person sends them.`,
      checks: remarks(issues), ...(stop ? { warnings: [`It cannot go out like this: ${stop}`] } : composer.held && composer.heldCode !== 'SENDING_OFF' ? { warnings: [composer.held] } : {}),
    },
  }
}

const saveAnswerDraft: AgentTool = {
  name: 'save-answer-draft',
  title: 'Leave an answer as a draft',
  input: z.object({
    chatId: chatIdArg, text: textArg, savedAnswerId: savedAnswerArg, english: englishArg, language: languageArg,
    takeOut: z.boolean().optional().describe('true = take your own draft out of the box again (then no text)'),
  }),
  requires: [F.messagesView, F.messagesSend],
  category: 'comms',
  surfaces: ['mcp'],
  riskTier: 'low',
  readOnly: false,
  openWorld: false,
  requiresApprovalDefault: true,
  reversibility: 'full',
  maxClaudeTrust: 'auto',
  limits: DRAFT_LIMITS,
  withinLimits(preview, limits) {
    const text = (preview as { text?: unknown } | null)?.text
    if (text === null) return null
    if (typeof text !== 'string') return 'the preview shows no text'
    return text.length <= Number(limits.maxSigns) ? null : `the draft has ${text.length} signs, more than the ${limits.maxSigns} allowed without a person`
  },
  description:
    'Put an answer into the write box of a chat, for a person who reads it, changes it and sends it. The buyer gets nothing. Use it when “Answers from Nexus go out” is off, '
    + 'when you are not sure, or when the channel takes no answers from Nexus (Etsy, WhatsApp: a person copies the words there). It is never written over words that a person '
    + 'typed or over the draft of an automatic message; your own older draft is replaced. It shows what would still stop the text from going out. A person approves it in Nexus, '
    + 'or it runs by the business’s rule or switch; undo-change puts back what stood in the box. To send the words yourself use answer-buyer.',
  handler: (args) => quietly('save-answer-draft', async () => {
    const ready = await prepareDraft(args as unknown as DraftArgs)
    return 'refusal' in ready ? say(ready.refusal) : { ok: true, preview: ready.preview }
  }),
  execute: (args, ctx) => quietly('save-answer-draft', async () => {
    const ready = await prepareDraft(args as unknown as DraftArgs)
    if ('refusal' in ready) return say(ready.refusal, 'Nothing was changed.')
    const stale = staleRefusal(ctx.approvedPreview, ready.preview, DRAFT_FIELDS, 'the chat')
    if (stale) return { ok: false, error: stale }
    const { chat, words, old } = ready
    const done = await refused(async () => { if (words) await saveClaudeDraft(chat.id, draftOf(words), ctx.userId ?? null); else await dropClaudeDraft(chat.id, ctx.userId ?? null) })
    if ('refusal' in done) return say(done.refusal, 'Nothing was changed.')
    return {
      ok: true, data: { chatId: chat.id, saved: !!words, words: words ? 'The words stand in the write box of the chat. A person sends them.' : 'The draft is out of the box.' },
      change: { before: boxOf(chat.id, old), after: boxOf(chat.id, await draftIn(chat.id)) },
    }
  }),
  undo: {
    async current(change) {
      const { chatId } = change.after as BoxState
      const now = await draftIn(chatId)
      // A person who only touched it owns it now: then it is not what Claude wrote any more, also with the same words.
      return now && now.by !== 'CLAUDE' ? { ...boxOf(chatId, now), by: now.by } : boxOf(chatId, now)
    },
    request(change) {
      const { chatId, draft } = change.before as BoxState
      if (!draft) return (change.after as BoxState).draft ? { tool: 'save-answer-draft', args: { chatId, takeOut: true } } : { refusal: 'There was no draft before and there is none now.' }
      return { tool: 'save-answer-draft', args: { chatId, text: draft.text, ...(draft.english ? { english: draft.english } : {}), ...(isKnown(draft.language) ? { language: draft.language } : {}) } }
    },
  },
}
export const DRAFT_FIELDS = ['chatId', 'order', 'before', 'text', 'language']
const isKnown = (language: string) => ['it', 'de', 'fr', 'es', 'en'].includes(language)

export const BUYER_ANSWER_TOOLS: AgentTool[] = [answerBuyer, saveAnswerDraft, ...MESSAGE_BUYERS_TOOLS]
