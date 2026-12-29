/**
 * Messages for Claude — the saved answers (Messages › Templates): `saved-answers` reads them, `set-saved-answer` makes, changes, deletes one or brings
 * it back, in every language. Through the page's own store (messages/template-*.ts): the same names, short words, lengths and "old" languages.
 *
 * A saved answer goes to many buyers later, each time by a send of its own. So its words may hold nothing of one buyer (tools/leak-check.ts), and the
 * preview says which channel would refuse them. Saving one sends nothing.
 */
import { z } from 'zod'
import { FEATURES as F } from '@nexus/shared/permissions'
import { languageName, MESSAGE_LANGUAGES, type MessageLanguage } from '@nexus/shared/message-language'
import { channelName, MESSAGE_CHANNELS, MESSAGE_TOPICS, TOPIC_WORDS, type SavedTexts, type TemplateView } from '@nexus/shared/messages'
import { CHAT_PARTS } from '@nexus/shared/saved-answer'
import { cursorScope, decodeCursor, InvalidCursorError, MAX_CURSOR_LENGTH, pageOf } from '../../../lib/pagination/cursor.js'
import { workspaceIdForQuery } from '../../../lib/workspace-context.js'
import { isOld, partsOf } from '../../messages/automation/rule-text.js'
import { readTemplates, refusedBy } from '../../messages/template-read.js'
import { checkTemplate, createTemplate, deleteTemplate, saveTemplate, templateNow, type TemplateNow } from '../../messages/template-store.js'
import type { AgentTool, ToolChange, ToolResult, ToolUndo } from '../tool-types.js'
import { leakIn } from './leak-check.js'
import { inWords } from './message-refusal.js'
import { staleRefusal } from './stale-preview.js'

const PAGE = 25
const PAGE_MOST = 50
/** Signs of a text in the list; one answer by its id comes whole. */
const LIST_TEXT = 700
/** The channels an answer can be kept for (template-store.ts); an own order and WooCommerce read the general ones. */
const CHANNELS = MESSAGE_CHANNELS.filter((channel) => !['WOOCOMMERCE', 'MANUAL'].includes(channel)) as [string, ...string[]]
const cut = (text: string, max: number) => (text.length > max ? `${text.slice(0, max)}… (cut: read it whole with answerId)` : text)
const list = (words: readonly string[]) => (words.length < 2 ? words.join('') : `${words.slice(0, -1).join(', ')} and ${words.at(-1)}`)
const languagesOf = (texts: SavedTexts) => MESSAGE_LANGUAGES.filter((language) => texts[language]?.text)
const channelWords = (channels: readonly string[]) => (channels.length ? list(channels.map(channelName)) : 'Every channel')
/** "{delivery days}": a part that no chat fills. It must be filled in before the answer can go. */
const byHand = (texts: SavedTexts) => [...new Set(Object.values(texts).flatMap((one) => partsOf(one?.text ?? '')))].filter((part) => !(CHAT_PARTS as readonly string[]).includes(part))

// ── saved-answers ───────────────────────────────────────────────────

const READ = z.object({
  answerId: z.string().trim().min(1).max(64).optional().describe('one answer, whole, in every language it has'),
  search: z.string().trim().min(1).max(100).optional().describe('words of its name, its short word or its text, in any language'),
  topic: z.enum(MESSAGE_TOPICS).optional().describe('only answers for this topic'),
  channel: z.enum(MESSAGE_CHANNELS).optional().describe('only answers that may be used on this channel'),
  language: z.enum(MESSAGE_LANGUAGES).optional().describe('show the words in this language (and in English); without it: English, or the first language there is'),
  limit: z.coerce.number().int().min(1).max(PAGE_MOST).optional().describe(`answers per page (default ${PAGE}, at most ${PAGE_MOST})`),
  cursor: z.string().min(1).max(MAX_CURSOR_LENGTH).optional().describe('nextCursor of the page before, with the same filters'),
})

function headOf(row: TemplateView) {
  const missing = MESSAGE_LANGUAGES.filter((language) => !row.texts[language]?.text)
  const parts = byHand(row.texts)
  return {
    answerId: row.id, name: row.name, topic: row.topic, shortWord: row.shortcut && `/${row.shortcut}`, channels: channelWords(row.channels), languages: languagesOf(row.texts),
    ...(missing.length ? { missingLanguages: missing } : {}), ...(row.old?.length ? { oldLanguages: row.old } : {}),
    ...(row.refusedBy.length ? { refusedOn: row.refusedBy.map((one) => ({ channel: channelName(one.channel), why: one.words })) } : {}),
    ...(parts.length ? { fillInByHand: parts } : {}), usedInThe30Days: row.used30,
  }
}

const savedAnswers: AgentTool = {
  name: 'saved-answers',
  title: 'Read the saved answers',
  category: 'comms',
  description:
    'The saved answers of Messages, most used first: name, topic, short word, channels, the words in the language you ask for and in English, which languages are missing or old '
    + '(the words they were translated from have changed), and which channel would refuse them. Filter by topic, channel or words, or read one whole with answerId. '
    + 'Parts such as {first name}, {product} or {tracking} are filled from the order when the answer is used. Change one with set-saved-answer. Paged: follow nextCursor.',
  input: READ,
  requires: [F.messagesView],
  riskTier: 'low',
  readOnly: true,
  handler: (args) => inWords(async () => {
    const a = args as z.infer<typeof READ>
    const all = await readTemplates()
    if (a.answerId) {
      const row = all.find((one) => one.id === a.answerId)
      if (!row) return { ok: false, error: 'This answer is not here any more.' }
      return { ok: true, data: { ...headOf(row), texts: Object.fromEntries(languagesOf(row.texts).map((language) => [language, { language: languageName(language), words: row.texts[language]!.text, writtenBy: row.texts[language]!.by === 'AI' ? 'an AI' : 'a person' }])) } }
    }
    const { limit, cursor, ...filters } = a
    const words = a.search?.toLowerCase().replace(/^\//, '')
    const found = all
      .filter((row) => !a.topic || row.topic === a.topic)
      .filter((row) => !a.channel || ((!row.channels.length || row.channels.includes(a.channel)) && !row.refusedBy.some((one) => one.channel === a.channel)))
      .filter((row) => !words || [row.name, row.shortcut ?? '', ...Object.values(row.texts).map((one) => one?.text ?? '')].join('\n').toLowerCase().includes(words))
    const scope = cursorScope('saved-answers', { business: workspaceIdForQuery(), ...filters })
    let from = 0
    try {
      const at = decodeCursor(scope, cursor)
      if (at) from = found.findIndex((row) => row.id === at.id) + 1
      if (at && !from) throw new InvalidCursorError()
    } catch (error) {
      if (error instanceof InvalidCursorError) return { ok: false, error: `saved-answers was called wrongly — cursor: ${error.message}` }
      throw error
    }
    const size = limit ?? PAGE
    const page = pageOf(found.slice(from, from + size + 1), size, scope, (row) => ({ values: [], id: row.id }))
    return {
      ok: true,
      data: {
        total: found.length, count: page.items.length, nextCursor: page.nextCursor,
        answers: page.items.map((row) => {
          const own = a.language ?? (row.texts.en ? 'en' : languagesOf(row.texts)[0])
          const text = row.texts[own]?.text
          const english = own !== 'en' ? row.texts.en?.text : undefined
          return { ...headOf(row), text: text ? { language: own, words: cut(text, LIST_TEXT) } : { language: own, words: null }, ...(english ? { english: cut(english, LIST_TEXT) } : {}) }
        }),
        ...(found.length ? {} : { words: all.length ? 'No saved answer fits. Look without the filters.' : 'There is no saved answer yet. set-saved-answer makes one.' }),
      },
    }
  }),
}

// ── set-saved-answer ────────────────────────────────────────────────

const TEXT = (language: MessageLanguage) => z.string().max(5_000).nullable().optional().describe(`the words in ${languageName(language)}; null takes this language away`)
const WRITE = z.object({
  action: z.enum(['create', 'change', 'delete', 'bring-back']).describe('create a new one · change what you name (the rest stays) · delete · bring-back a deleted one'),
  answerId: z.string().trim().min(1).max(64).optional().describe('which answer (saved-answers); not for create'),
  name: z.string().trim().min(1).max(80).optional().describe('its name, for the team only; create needs one'),
  topic: z.enum(MESSAGE_TOPICS).nullable().optional().describe('the topic it helps with; null = none'),
  shortWord: z.string().trim().max(21).nullable().optional().describe('the short word a person types after "/": small letters, numbers and "-", at most 20; null = none'),
  channels: z.array(z.enum(CHANNELS)).max(CHANNELS.length).optional().describe('only for these channels; an empty list = every channel'),
  texts: z.object(Object.fromEntries(MESSAGE_LANGUAGES.map((language) => [language, TEXT(language)])) as Record<MessageLanguage, ReturnType<typeof TEXT>>).optional()
    .describe('the words per language. Write all five when you can: a buyer is answered in their own. Parts that a chat fills: {first name}, {product}, {colour}, {size}, {new size}, {size help}, {order number}, {tracking}; every other {part} a person fills in'),
  translatedFrom: z.enum(MESSAGE_LANGUAGES).optional().describe('the language the other texts were translated from: when its words change later, Nexus calls the others old'),
  stillRight: z.array(z.enum(MESSAGE_LANGUAGES)).max(MESSAGE_LANGUAGES.length).optional().describe('languages Nexus calls old whose words are still right as they are'),
})
type Write = z.infer<typeof WRITE>

/** What the answer holds, for the record and the undo: no counts, no versions. */
interface Kept { answerId: string; deleted: boolean; name: string; topic: string | null; shortWord: string | null; channels: string[]; texts: Record<string, string> }
const keptOf = (row: Omit<TemplateNow, 'version'>): Kept => ({ answerId: row.id, deleted: row.deleted, name: row.name, topic: row.topic, shortWord: row.shortcut, channels: row.channels, texts: Object.fromEntries(languagesOf(row.texts).map((language) => [language, row.texts[language]!.text])) })

/** The call in the page's own words (the body of its PATCH and POST). */
function bodyOf(a: Write, before: TemplateNow | null): Record<string, unknown> {
  const texts: Record<string, unknown> = {}
  for (const language of MESSAGE_LANGUAGES) {
    const words = a.texts?.[language]
    if (words === null || (typeof words === 'string' && !words.trim())) texts[language] = null
    else if (typeof words === 'string') texts[language] = { text: words, by: 'AI', fromLanguage: a.translatedFrom && a.translatedFrom !== language ? a.translatedFrom : null }
    else if (a.stillRight?.includes(language) && before?.texts[language]) texts[language] = { text: before.texts[language]!.text, by: before.texts[language]!.by ?? 'PERSON', seen: true }
  }
  return {
    ...(a.name !== undefined ? { name: a.name } : {}), ...(a.topic !== undefined ? { topic: a.topic } : {}), ...(a.shortWord !== undefined ? { shortcut: a.shortWord } : {}),
    ...(a.channels !== undefined ? { channels: a.channels } : {}), ...(Object.keys(texts).length ? { texts } : {}),
  }
}
const topicWords = (topic: string | null) => MESSAGE_TOPICS.flatMap((one) => (one === topic ? [TOPIC_WORDS[one].words] : []))[0] ?? 'None'

interface Planned { row: TemplateNow | null; body: Record<string, unknown>; preview: Record<string, unknown> }
async function planOf(a: Write): Promise<Planned | { error: string }> {
  const no = (words: string) => ({ error: `${words.replace(/[.\s]+$/, '')}. Nothing was queued.` })
  const row = a.answerId ? await templateNow(a.answerId) : null
  if (a.action === 'create' && a.answerId) return no('create makes a new answer: leave answerId out, or use change')
  if (a.action !== 'create' && !a.answerId) return no(`${a.action} needs the answerId (saved-answers)`)
  if (a.action !== 'create' && (!row || (row.deleted && a.action !== 'bring-back'))) return no('This answer is not here any more')
  const answer = row ? { answer: { id: row.id, name: row.name, version: row.version } } : {}

  if (a.action === 'delete' || a.action === 'bring-back') {
    if (a.action === 'bring-back' && !row!.deleted) return no('This answer is not deleted')
    const back = a.action === 'bring-back'
    return { row, body: {}, preview: { action: 'set-saved-answer', does: a.action, ...answer, summary: `The saved answer "${row!.name}" ${back ? 'is in the list again' : 'is deleted. Messages that were sent with it stay, and it can be brought back'}.`, changes: { 'saved answer': { from: back ? 'Deleted' : 'In the list', to: back ? 'In the list' : 'Deleted' } } } }
  }

  const body = bodyOf(a, row)
  if (!Object.keys(body).length) return no('Say what changes: name, topic, shortWord, channels or texts')
  const after = await checkTemplate(body, row)
  const texts = after.texts
  const changes: Record<string, { from: unknown; to: unknown }> = {}
  const put = (label: string, from: string | null, to: string | null) => { if (from !== to) changes[label] = { from, to } }
  put('name', row?.name ?? null, after.name)
  put('topic', row ? topicWords(row.topic) : null, topicWords(after.topic))
  put('short word', row?.shortcut ? `/${row.shortcut}` : null, after.shortcut ? `/${after.shortcut}` : null)
  put('channels', row ? channelWords(row.channels) : null, channelWords(after.channels))
  for (const language of MESSAGE_LANGUAGES) put(`text in ${languageName(language)}`, row?.texts[language]?.text ?? null, texts[language]?.text ?? null)
  const said = Object.keys(changes)
  if (!said.length && !a.stillRight?.length) return no('Nothing is changed: it says so already')
  const leak = await leakIn(MESSAGE_LANGUAGES.map((language) => (texts[language]?.text !== row?.texts[language]?.text ? texts[language]?.text : null)))
  if (leak) return { error: leak }

  const missing = MESSAGE_LANGUAGES.filter((language) => !texts[language]?.text), old = MESSAGE_LANGUAGES.filter((language) => isOld(texts, language)), parts = byHand(texts)
  const warnings = [
    ...refusedBy(texts).map((one) => `${channelName(one.channel)} would refuse this answer: ${one.words}`),
    ...(missing.length ? [`No words in ${list(missing.map(languageName))}: buyers who read ${missing.length === 1 ? 'it' : 'them'} cannot be answered with it.`] : []),
    ...(old.length ? [`${list(old.map(languageName))}: the words ${old.length === 1 ? 'it was' : 'they were'} translated from have changed. Write ${old.length === 1 ? 'it' : 'them'} new, or name ${old.length === 1 ? 'it' : 'them'} in stillRight.`] : []),
    ...(parts.length ? [`Nexus cannot fill ${list(parts.map((part) => `{${part}}`))} from an order: it has to be filled in each time.`] : []),
  ]
  return {
    row, body,
    preview: {
      action: 'set-saved-answer', does: a.action, ...answer,
      summary: `${row ? `The saved answer "${row.name}" changes: ${list(said.length ? said : ['its old languages are still right'])}` : `A new saved answer "${after.name}" in ${list(languagesOf(texts).map(languageName))}`}. Nothing is sent by this.`,
      changes, ...(warnings.length ? { warnings } : {}),
    },
  }
}

const UNDO: ToolUndo = {
  async current(change: ToolChange) {
    const row = await templateNow((change.after as Kept).answerId)
    return row && keptOf(row)
  },
  request(change: ToolChange) {
    const [before, after] = [change.before as Kept & { created?: boolean }, change.after as Kept]
    if (before.created) return { tool: 'set-saved-answer', args: { action: 'delete', answerId: after.answerId } }
    if (before.deleted !== after.deleted) return { tool: 'set-saved-answer', args: { action: before.deleted ? 'delete' : 'bring-back', answerId: after.answerId } }
    const texts = Object.fromEntries(MESSAGE_LANGUAGES.flatMap((language) => (before.texts[language] !== after.texts[language] ? [[language, before.texts[language] ?? null]] : [])))
    return {
      tool: 'set-saved-answer',
      args: {
        action: 'change', answerId: after.answerId, name: before.name, topic: MESSAGE_TOPICS.find((topic) => topic === before.topic) ?? null, shortWord: before.shortWord, channels: before.channels,
        ...(Object.keys(texts).length ? { texts } : {}),
      },
    }
  },
}

const setSavedAnswer: AgentTool = {
  name: 'set-saved-answer',
  title: 'Change a saved answer',
  category: 'comms',
  description:
    'Make a saved answer of Messages, change it, delete it or bring a deleted one back: name, topic, short word, channels and the words in Italian, German, French, Spanish and English. '
    + 'What you leave out stays as it is. Its words go to many buyers, so they may not hold an order number, an address or a phone number of a buyer. '
    + 'The preview shows every text old and new, which channel would refuse it, and which languages are missing or old. A person approves it before it is saved, unless the business '
    + 'said that Claude’s changes need no approval. Nothing is sent by this: use it with answer-buyer. undo-change puts the old words back.',
  input: WRITE,
  requires: [F.messagesManage],
  riskTier: 'medium',
  readOnly: false,
  requiresApprovalDefault: true,
  openWorld: false,
  reversibility: 'full',
  maxClaudeTrust: 'ask',
  undo: UNDO,
  handler: (args) => inWords(async (): Promise<ToolResult> => { const planned = await planOf(args as Write); return 'error' in planned ? { ok: false, error: planned.error } : { ok: true, preview: planned.preview } }),
  execute: (args, ctx) => inWords(async (): Promise<ToolResult> => {
    const a = args as Write
    const planned = await planOf(a)
    if ('error' in planned) return { ok: false, error: planned.error.replace('Nothing was queued.', 'Nothing changed.') }
    const stale = staleRefusal(ctx.approvedPreview, planned.preview, ['does', 'answer', 'changes'], 'the saved answer')
    if (stale) return { ok: false, error: stale }
    const actor = ctx.userId ?? 'claude'
    const { row, body } = planned
    let id = row?.id ?? ''
    if (a.action === 'create') id = await createTemplate(body, actor)
    else if (a.action === 'change') await saveTemplate(id, { ...body, version: row!.version }, actor)
    else await deleteTemplate(id, actor, a.action === 'bring-back')
    const after = keptOf((await templateNow(id))!)
    return {
      ok: true,
      data: { answerId: id, name: after.name, languages: Object.keys(after.texts), words: a.action === 'delete' ? 'It is deleted.' : a.action === 'bring-back' ? 'It is in the list again.' : 'It is saved. Nothing was sent.' },
      // A new one: `before` says that there was none (a change without a before cannot be undone).
      change: { before: row ? keptOf(row) : { ...after, created: true }, after },
    }
  }),
}

export const SAVED_ANSWER_TOOLS: AgentTool[] = [savedAnswers, setSavedAnswer]
