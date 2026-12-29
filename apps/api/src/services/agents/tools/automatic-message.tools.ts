/**
 * Automatic messages for Claude: what Nexus writes to buyers by itself "whenever an order is received", as the page Messages › Automatic has it.
 *
 *   automatic-messages          reads: off, drafts or by itself, each message with its words and numbers, the log, and why nothing goes
 *   set-automatic-message       makes, changes, switches or deletes one message and its words. It can only ever make DRAFTS: a change takes the
 *                               owner's yes away (rule-store.ts), so no request of this tool lets a machine write to a buyer
 *   run-automatic-messages      "drafts first" follows the business's rule. "By itself" waits for a person whatever the switches say
 *                               (person-locks.ts), only an OWNER's press in Nexus runs it, and only for the words and drafts that were shown
 *   decide-automatic-drafts     one draft goes as an answer of Claude goes; several at once wait for a person
 *   stop-automatic-messages     only “drafts first” is a brake: at once, also while Claude is paused; it deletes nothing and lets no parcel go. Pause, Off
 *                               and one message off are ordinary changes: drafts go away for good and parcels ship as ordered (goes-away.ts)
 *
 * After words of a buyer (outside-words.ts) every call that can take a message away or let a parcel go waits for a person: a buyer who writes “stop your
 * messages” must not make other people’s parcels leave.
 *
 * Every rule is asked where the page asks it (services/messages/automation). No buyer stands in a preview or an answer (automatic-message-kit.ts).
 */
import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import { FEATURES as F } from '@nexus/shared/permissions'
import { MESSAGE_LANGUAGES, languageName, type MessageLanguage } from '@nexus/shared/message-language'
import { channelName, RULE_KINDS, type RuleKind, type SavedTexts, type SendAsk } from '@nexus/shared/messages'
import { logger } from '../../../utils/logger.js'
import prisma from '../../../db.js'
import { kindOfNew, NEW_PREFIX, type RuleSettings } from '../../messages/automation/defaults.js'
import { readLines, type Line } from '../../messages/automation/lines.js'
import { addressWarning, awayWords, freedTotals, moreThanSaid, parcelsOf, parcelsSaid } from '../../messages/automation/goes-away.js'
import { DAILY_MOST } from '../../messages/automation/locks.js'
import { droppedBy, preview as fillPreview, previewOrders, testRun } from '../../messages/automation/preview.js'
import { FIRST_WAY, readAutomation, readNumbers, readRunPage, whatWaits } from '../../messages/automation/read.js'
import { beforeLast, brakeToDrafts, deleteRule, nameTaken, pauseAll, plannedRule, readRule, readRules, readState, setMode, settingsIn, type AutomationState, type EngineRule } from '../../messages/automation/rule-store.js'
import { sendProblem, sendRun } from '../../messages/automation/run-actions.js'
import { stopRun } from '../../messages/automation/run-store.js'
import { correctedSince, letGo, readSendAsk, stampOf } from '../../messages/automation/send-yes.js'
import { isTodo, plannedTexts, readTextsTable, saveWhole } from '../../messages/automation/text-store.js'
import { readSwitches, routeState } from '../../messages/message-ways.js'
import { MessageRefusal, refuse } from '../../messages/refusal.js'
import { marketOf } from '../../messages/thread-rules.js'
import { personLockOf } from '../person-locks.js'
import type { AgentTool, ToolContext, ToolResult } from '../tool-types.js'
import { readAsks } from './ask-first.js'
import {
  findMessage, generalTexts, messageOut, NO_NAMES, ON_AMAZON, placesFor, plainDrafts, productOf, runOut, saying, settingsArg, settingsChanges, settingsFor, settingsOut, textArg, textAsArg, textChanges, whyNotGoing, type Place, type SettingsArg, type TextArg,
} from './automatic-message-kit.js'
import { leakIn } from './leak-check.js'
import { staleRefusal } from './stale-preview.js'

const MESSAGE = z.string().trim().min(1).max(120)
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`
const quoted = (names: readonly string[]) => names.map((name) => `“${name}”`).join(', ')
/** Who does it, for the history: always a person of this business. */
const actorOf = (ctx: ToolContext): string => ctx.userId ?? refuse('HELD', 'Nexus does not know who asks for this.')
const NOT_CHANGED = 'Nothing changed.'

// ── automatic-messages ──────────────────────────────────────────────

const LISTS = ['waiting', 'sent', 'not-sent'] as const
const readInput = z.object({
  show: z.enum(['overview', 'log', 'texts', 'test']).optional().describe('overview (default): everything in one answer. log: the messages of single orders. texts: the words per product. test: which open orders this message would be about now, and the finished words of one'),
  message: MESSAGE.optional().describe('one message: its id, or its kind (SIZE_CHECK, ADDRESS_CHECK, ORDER_RECEIVED, AFTER_DELIVERY). Needed for texts and test'),
  list: z.enum(LISTS).optional().describe('log: waiting (planned, or a draft that waits; default), sent, or not-sent (with the reason); the last 30 days'),
  product: z.string().trim().min(1).max(120).optional().describe('texts: one product by SKU or id, with its words at every level'),
  onlyMissing: z.boolean().optional().describe('texts: only products where words are missing or old'),
  limit: z.coerce.number().int().min(1).max(50).optional().describe('lines of log or texts (default 20, at most 50)'),
  cursor: z.string().trim().min(1).max(120).optional().describe('nextCursor of the answer before'),
})
type ReadArgs = z.infer<typeof readInput>

/** The last drafts an owner would read, without the buyers. Only for who may manage messages, as on the page. */
async function draftsOf(ask: SendAsk, take: number) {
  const plain = await plainDrafts(ask.kinds.flatMap((kind) => kind.drafts.slice(0, take).map((draft) => draft.id)))
  return new Map(ask.kinds.map((kind) => [kind.id, kind.drafts.slice(0, take).flatMap((draft) => {
    const words = plain.get(draft.id)
    return words ? [{ ...words, channel: draft.channel, market: draft.marketplace, product: draft.product, language: draft.language, at: draft.at, end: draft.end }] : []
  })]))
}

async function overview(a: ReadArgs, ctx: ToolContext): Promise<ToolResult> {
  const only = a.message ? await findMessage(a.message) : null
  const manage = ctx.can(F.messagesManage)
  const [view, numbers, waiting, ask, rules, switches] = await Promise.all([readAutomation(), readNumbers(), readRunPage({ list: 'waiting', ruleId: only?.id, take: 10 }), manage ? readSendAsk() : null, only ? [only] : readRules(), readSwitches()])
  const drafts = ask ? await draftsOf(ask, only ? 5 : 2) : null
  const goesOut = (channel: string) => { const route = FIRST_WAY[channel]; return !!route && routeState(route, switches).open }
  const shown = view.rules.filter((rule) => !only || rule.id === only.id)
  const { state } = view
  return {
    ok: true,
    data: {
      automatic: { mode: state.pausedAt ? 'paused' : state.mode === 'SEND' ? 'sends by itself' : state.mode === 'DRAFT' ? 'drafts first' : 'off', ...(state.pausedAt ? { pausedAt: state.pausedAt, pausedBy: state.pausedBy ?? 'Nexus itself' } : {}), byItselfToday: state.today, runsNow: state.mode !== 'OFF' && !state.pausedAt && !state.engineHeld },
      whyNotGoing: whyNotGoing(view),
      messages: shown.flatMap((rule) => {
        const stored = rules.find((r) => r.id === rule.id)
        // Two reads a moment apart: one that was made or deleted between them stands in the next answer.
        if (!stored) return []
        const kind = ask?.kinds.find((k) => k.id === rule.id)
        const out = messageOut(rule, stored, numbers(rule.id), state, goesOut)
        const full = !!only || rule.isOn
        return {
          ...out, ...(full ? {} : { generalText: { en: out.generalText.en }, languages: Object.keys(out.generalText) }),
          ...(kind ? { mayGoByItself: kind.held ?? (kind.yes ? 'it does already' : 'yes, when an owner says so (run-automatic-messages)'), lastDrafts: drafts?.get(rule.id) ?? [] } : {}),
        }
      }),
      waiting: { total: waiting.total, first: waiting.runs.map(runOut), ...(waiting.next ? { more: 'show: log, list: waiting' } : {}) },
      last30days: view.counts, onAmazon: ON_AMAZON, names: NO_NAMES,
      products: view.choices && { types: view.choices.types.slice(0, 30).map((t) => `${t.name} (${t.lines})`), families: view.choices.families.slice(0, 30).map((f) => `${f.name} (${f.lines})`) },
      ...(manage ? {} : { lastDrafts: 'Only a person who may manage messages sees the last drafts.' }),
    },
  }
}

async function texts(a: ReadArgs): Promise<ToolResult> {
  const rule = await findMessage(a.message)
  if (a.product) {
    const lines = await readLines()
    const product = await productOf(a.product)
    const { lineId } = product
    const line = lines.find((one) => one.id === lineId) ?? null
    const at = (level: string, targetId: string | null, name: string) => {
      const row = targetId === null ? undefined : rule.texts.find((text) => text.level === level && text.targetId === targetId)
      return row ? [{ from: name, words: wordsOf(row.texts), ...(row.never ? { never: true } : {}) }] : []
    }
    return {
      ok: true,
      data: {
        message: { id: rule.id, name: rule.name }, product: product.name, nearestFirst: [
          ...(product.level === 'PRODUCT' ? at('PRODUCT', product.id, 'only this size') : []), ...at('LINE', lineId, 'this product'), ...at('FAMILY', line?.familyId ?? null, `family ${line?.family ?? ''}`.trim()), ...at('TYPE', line?.type ?? null, `type ${line?.type ?? ''}`.trim()), ...at('ALL', '', 'the general text'),
        ],
        note: 'Language by language the nearest words win. Change them with set-automatic-message.',
      },
    }
  }
  const table = await readTextsTable(rule.id)
  const rows = table.rows.filter((row) => row.level !== 'ALL' && (!a.onlyMissing || isTodo(row)))
  const from = Number(a.cursor ?? 0)
  if (!Number.isInteger(from) || from < 0) refuse('BAD_INPUT', 'This cursor is none of this list. Ask again without it.')
  const take = a.limit ?? 20
  return {
    ok: true,
    data: {
      message: { id: rule.id, name: rule.name }, generalText: generalTexts(rule), productsToRead: table.todo,
      products: rows.slice(from, from + take).map((row) => ({ product: row.name, id: row.targetId, about: row.sub, words: row.states, ...(row.never ? { never: true } : {}), sent30days: row.sent })),
      meaning: 'OWN its own words · FAMILY, TYPE, GENERAL whose words it uses · OLD the words it was translated from changed · MISSING nobody is written to in this language · NEVER',
      ...(from + take < rows.length ? { nextCursor: String(from + take) } : {}),
    },
  }
}
const wordsOf = (saved: SavedTexts) => Object.fromEntries(MESSAGE_LANGUAGES.flatMap((language) => (saved[language]?.text ? [[language, saved[language]!.text]] : [])))

async function test(a: ReadArgs): Promise<ToolResult> {
  const rule = await findMessage(a.message)
  const [found, example] = await Promise.all([testRun(rule.id, {}), exampleOf(rule, settingsIn(rule), rule.texts, null)])
  return {
    ok: true,
    data: {
      message: { id: rule.id, name: rule.name, on: rule.isOn }, looked: `${plural(found.looked, 'open order')} of the last days`, wouldBeWrittenTo: found.asked,
      orders: found.orders.slice(0, a.limit ?? 20).map((order) => ({ order: order.number, orderId: order.orderId, channel: order.channel, market: order.market, product: order.product, now: order.words })), example,
      note: 'Nothing was written and nothing was sent.',
    },
  }
}

const automaticMessages: AgentTool = {
  name: 'automatic-messages',
  title: 'Read the automatic messages',
  category: 'comms',
  // Claude's door only: the chat inside Nexus keeps every answer of a tool, and drafts to buyers have no place there.
  surfaces: ['mcp'],
  riskTier: 'low',
  readOnly: true,
  requires: [F.messagesView],
  input: readInput,
  description:
    'What Nexus writes to buyers by itself (Messages › Automatic): size check, address check, order received, after delivery. The overview says if it is off, makes drafts or sends by itself, '
    + 'WHY nothing goes when nothing goes, each message with its channels, products, hours and words in every language, what was written, sent, changed, stopped and answered in 30 days, the last drafts, and what waits now. '
    + 'show: log for single orders, texts for the words per product, test for whom a message would be about now. '
    + 'Channels: Amazon (size check only: Amazon sends its own “order received” mail and forbids another one), eBay and your own shop. '
    + 'Change with set-automatic-message, start with run-automatic-messages, send or stop drafts with decide-automatic-drafts, stop with stop-automatic-messages (drafts-first works at once). Review requests are another tool (review-requests).',
  handler: (args, ctx) => saying(async () => {
    const a = args as ReadArgs
    if (a.show === 'texts') return texts(a)
    if (a.show === 'test') return test(a)
    if (a.show !== 'log') return overview(a, ctx)
    const rule = a.message ? await findMessage(a.message) : null
    const { runs, next, total } = await readRunPage({ list: a.list ?? 'waiting', ruleId: rule?.id, take: a.limit ?? 20, cursor: a.cursor })
    // What waits comes with its words, so that a person can say yes or no to each one.
    const plain = await plainDrafts(runs.flatMap((run) => (run.state === 'DRAFT' ? [run.id] : [])))
    const messages = runs.map((run) => { const words = plain.get(run.id); return { ...runOut(run), ...(words ? { text: words.text, textEn: words.textEn } : {}) } })
    return { ok: true, data: { list: a.list ?? 'waiting', total, messages, ...(next ? { nextCursor: next } : {}), names: NO_NAMES } }
  }, 'Nothing was read.'),
}

// ── set-automatic-message ───────────────────────────────────────────

const SET_ACTIONS = ['create', 'change', 'on', 'off', 'back', 'delete'] as const
const setInput = z.object({
  action: z.enum(SET_ACTIONS).describe('create a new one · change its settings or words · on · off · back (the settings before the last change) · delete'),
  message: MESSAGE.optional().describe('which message: its id from automatic-messages, or its kind; not for create'),
  kind: z.enum(RULE_KINDS as [RuleKind, ...RuleKind[]]).optional().describe('create: what it is about: SIZE_CHECK, ADDRESS_CHECK, ORDER_RECEIVED or AFTER_DELIVERY. Nexus has one of each already: change that one first'),
  settings: settingsArg.optional().describe('create, change, on: only what changes'),
  texts: z.array(textArg).min(1).max(5).optional().describe('create, change, on: the words, for up to 5 places. A language that is not named stays'),
})
type SetArgs = z.infer<typeof setInput>
const SET_MATERIAL = ['action', 'message', 'basis', 'changes']

type Rows = EngineRule['texts']
const rowsWith = (rows: Rows, places: readonly PlannedPlace[]): Rows => [
  ...rows.filter((row) => !places.some(({ place }) => place.level === row.level && place.targetId === row.targetId)), ...places.map(({ place, after }) => ({ level: place.level, targetId: place.targetId, ...after })),
]
interface PlannedPlace { place: Place; before: { texts: SavedTexts; never: boolean } | null; after: { texts: SavedTexts; never: boolean } }

const SURE_SETTINGS = new Set(['name', 'draftsFirst'])
/**
 * Can this call take a planned message away, or let a parcel go? Read from the arguments alone, so only what surely cannot says no: a new message, a
 * name, “drafts first”, switching on, and new words. Everything else can leave a product, a channel or an hour out.
 */
export function canLetParcelsGo(args: Record<string, unknown>): boolean {
  if (args.action === 'create') return false
  if (args.action !== 'change' && args.action !== 'on') return true
  const settings = Object.entries((args.settings ?? {}) as Record<string, unknown>)
  const texts = (Array.isArray(args.texts) ? args.texts : []) as Record<string, unknown>[]
  return settings.some(([key, value]) => !SURE_SETTINGS.has(key) && !(key === 'on' && value === true)) || texts.some((text) => (text.never ?? false) !== false || MESSAGE_LANGUAGES.some((language) => text[language] === null))
}

/** The finished words of one real order, without its buyer: the words that change, else the general ones. */
async function exampleOf(rule: EngineRule, settings: RuleSettings, rows: Rows, place: Place | null) {
  const line = place?.level === 'LINE' ? { id: place.targetId } : null
  const orders = await previewOrders({ ...rule, ...settings }, line)
  const order = orders.find((one) => settings.channels.includes(one.channel)) ?? null
  const row = rows.find((one) => one.level === (place?.level ?? 'ALL') && one.targetId === (place?.targetId ?? ''))
  const language: MessageLanguage | undefined = order && row?.texts[order.language]?.text ? order.language : MESSAGE_LANGUAGES.find((one) => row?.texts[one]?.text)
  if (!row || !language) return null
  const view = await fillPreview({ ruleId: rule.id, level: row.level, targetId: row.targetId, orderId: order?.id, language, text: row.texts[language]!.text, textEn: row.texts.en?.text }, undefined, true)
  return { order: view.order?.words ?? 'an invented order (there is no real one yet)', language: languageName(language), text: view.text, ...(view.textEn ? { textEn: view.textEn } : {}), ...(view.missing.length ? { cannotFill: view.missing } : {}), checks: view.checks.filter((check) => settings.channels.includes(check.channel)).map((check) => `${channelName(check.channel)}: ${check.words}`) }
}

/** Words that a ticked channel would refuse are not saved: the engine would stop every message with them. */
async function mustPassChecks(rule: EngineRule, channels: readonly string[], places: readonly PlannedPlace[]): Promise<void> {
  for (const { place, before, after } of places) {
    for (const language of MESSAGE_LANGUAGES) {
      const text = after.texts[language]?.text
      if (!text || text === before?.texts[language]?.text) continue
      const { checks } = await fillPreview({ ruleId: rule.id, level: place.level, targetId: place.targetId, language, text }, undefined, true)
      const bad = checks.find((check) => channels.includes(check.channel) && !check.ok)
      if (bad) refuse('CHECK', `The ${languageName(language)} words for ${place.words} cannot go out on ${channelName(bad.channel)}: ${bad.words}`)
    }
  }
}

interface SetPlan { rule: EngineRule; create: boolean; basis: string; settings: Record<string, unknown>; places: PlannedPlace[]; preview: Record<string, unknown> }
async function planSet(a: SetArgs, now = new Date()): Promise<SetPlan | { error: string }> {
  const create = a.action === 'create'
  const writes = create || a.action === 'change' || a.action === 'on'
  if (create && !a.kind) refuse('BAD_INPUT', 'Say what the new message is about (kind).')
  if (create && a.message) refuse('BAD_INPUT', 'A new message has no id yet: leave “message” out.')
  if (!create && a.kind) refuse('BAD_INPUT', 'kind is only for a new message. Name the message instead.')
  if (!writes && (a.settings || a.texts)) refuse('BAD_INPUT', `“${a.action}” takes no settings and no words. Use change for them.`)
  if (a.action === 'change' && !a.settings && !a.texts) refuse('BAD_INPUT', 'Say what to change: settings, texts, or both.')
  const rule = create ? (await readRule(NEW_PREFIX + a.kind))! : await findMessage(a.message)
  const lines = await readLines()
  if (create && !a.settings?.name) refuse('BAD_INPUT', 'Give the new message a name (settings.name), so that people can tell it from the one that is there.')
  if (a.action === 'delete' && kindOfNew(rule.id)) refuse('NOT_FOUND', 'This message belongs to Nexus and nobody changed it yet: it cannot be deleted. It is off.')

  const before = settingsIn(rule)
  const settings = a.action === 'back' ? await beforeLast(rule.id) : { ...(await settingsFor(rule.kind, a.settings, lines)), ...(a.action === 'on' ? { isOn: true } : a.action === 'off' ? { isOn: false } : {}) }
  const after = a.action === 'delete' ? before : plannedRule(rule, settings)
  if ((create || after.name !== before.name) && await nameTaken(after.name, create ? null : rule.id)) refuse('NAME')
  const places = (await placesFor(a.texts ?? [], lines)).map((place): PlannedPlace => {
    const row = rule.texts.find((one) => one.level === place.level && one.targetId === place.targetId)
    const stored = row ? { texts: row.texts, never: row.never } : null
    const planned = plannedTexts(rule.kind, stored, place, now)
    if (Object.keys(planned.texts).length && !planned.texts.en?.text) refuse('CHECK', `Write the words for ${place.words} in English too (en): the person who approves reads them.`)
    return { place, before: stored, after: planned }
  })
  const fresh = places.flatMap(({ before: old, after: next }) => MESSAGE_LANGUAGES.flatMap((language) => (next.texts[language]?.text && next.texts[language]!.text !== old?.texts[language]?.text ? [next.texts[language]!.text] : [])))
  const leak = fresh.length ? await leakIn(fresh) : null
  if (leak) return { error: leak }
  await mustPassChecks(rule, after.channels, places)

  const changes = { ...(a.action === 'delete' ? { Message: { from: `“${rule.name}”`, to: 'deleted' } } : settingsChanges(create ? { ...before, name: '(new)', isOn: false } : before, after, lines)), ...Object.assign({}, ...places.map(({ place, before: old, after: next }) => textChanges(place, old, next))) }
  if (!create && !Object.keys(changes).length) refuse('BAD_INPUT', a.action === 'on' ? `“${rule.name}” is on already.` : a.action === 'off' ? `“${rule.name}” is off already.` : 'Nothing would change: it stands so already.')
  const state = await readState()
  const stops = a.action === 'delete' ? rule.isOn : before.isOn && !after.isOn
  const rows = rowsWith(rule.texts, places)
  const counted = canLetParcelsGo(a as Record<string, unknown>)
  const [waits, dropped, found, example] = await Promise.all([
    stops ? whatWaits(rule.id) : null, counted && !stops && rule.isOn ? droppedBy(rule, { ...rule, ...after, texts: rows }, now) : null, after.isOn && !stops && a.action !== 'delete' ? testRun(rule.id, settings) : null, a.action === 'delete' || a.action === 'off' ? null : exampleOf(rule, after, rows, places[0]?.place ?? null),
  ])
  const byItself = !create && state.automation === 'SEND' && !state.pausedAt && rule.isOn && !!rule.sendYesAt
  const freed = waits ?? dropped ?? { messages: 0, parcels: 0, noAddress: 0 }
  const onlyName = Object.keys(changes).every((key) => key === 'Name')
  const where = after.channels.map(channelName).join(', ') || 'no channel'
  const name = `“${after.name}”`
  const summary = create ? `Makes a new automatic message ${name} for ${where}, ${after.isOn ? 'switched on: Nexus writes a draft for each order that fits, and a person sends it' : 'still switched off'}.`
    : a.action === 'delete' ? `Deletes the automatic message ${name}. It does not come back.${stops ? ` ${awayWords(freed)}.` : ''}`
      : stops ? `Switches the automatic message ${name} off. ${awayWords(freed)}.`
        : !before.isOn && after.isOn ? `Switches the automatic message ${name} on for ${where}: Nexus writes a draft for each order that fits, and a person sends it.`
          : `Changes the automatic message ${name}: ${Object.keys(changes).join(', ')}.`
  const warnings = [
    ...(byItself && !onlyName && !stops && a.action !== 'delete' ? ['It goes to buyers by itself now. After this change it writes drafts again, until an owner reads new drafts and says yes once more (run-automatic-messages).'] : []),
    ...(dropped?.messages ? [`${plural(dropped.messages, 'message')} that ${dropped.messages === 1 ? 'is planned is not about this any more: it goes away' : 'are planned are not about this any more: they go away'} for good${dropped.parcels ? `, and ${plural(dropped.parcels, 'parcel')} that ${dropped.parcels === 1 ? 'waits for an answer ships' : 'wait for an answer ship'} as ordered` : ''}.`] : []),
    ...addressWarning(freed.noAddress),
    ...(!create && before.isOn && !stops && after.dailyCap < before.dailyCap ? ['A message over the new limit of the day waits for tomorrow. When that is too late, it goes away and its parcel ships as ordered.'] : []),
    ...(waits?.touched ? [`${plural(waits.touched, 'draft')} that a person wrote in ${waits.touched === 1 ? 'stays in its chat' : 'stay in their chats'}.`] : []),
    ...(after.isOn && !stops && a.action !== 'delete' && (state.automation === 'OFF' || state.pausedAt) ? ['All automatic messages are off or paused now, so nothing is written yet. Start them with run-automatic-messages (drafts).'] : []),
  ]
  // New words in one language say nothing in the others: the person must know which ones stay behind.
  for (const { place, before: old, after: next } of places) {
    const written = MESSAGE_LANGUAGES.filter((language) => next.texts[language]?.text), stays = written.filter((language) => next.texts[language]!.text === old?.texts[language]?.text)
    if (stays.length && stays.length < written.length) warnings.push(`For ${place.words}, ${stays.map(languageName).join(', ')} ${stays.length === 1 ? 'keeps its' : 'keep their'} old words.`)
  }
  const basis = create ? 'new' : stampOf(rule)
  return {
    rule, create, basis, settings, places,
    preview: {
      action: a.action, summary: `${summary} No buyer gets anything by this change.`, message: { id: create ? null : rule.id, name: after.name, kind: rule.kind }, basis, changes, ...(warnings.length ? { warnings } : {}), ...(counted ? { totals: freedTotals(freed) } : {}),
      ...(places.length ? { english: places.flatMap(({ place, after: next }) => (next.texts.en?.text ? [{ for: place.words, en: next.texts.en.text }] : [])) } : {}),
      ...(example ? { example: { ...example, note: 'The words {first name} are filled in when it is written.' } } : {}),
      ...(found ? { ordersNow: { looked: found.looked, wouldGetADraft: found.asked, examples: found.orders.slice(0, 5).map((order) => ({ order: order.number, channel: order.channel, product: order.product, now: order.words })) } } : {}),
    },
  }
}

/** What stands there now, in the shape undo can write again: the settings, and the words of these places. */
async function stateNow(id: string, places: readonly { level: Place['level']; targetId: string; languages: MessageLanguage[] }[]): Promise<{ messageId: string; settings: SettingsArg; texts: TextArg[] } | null> {
  const rule = await readRule(id)
  if (!rule) return null
  return { messageId: id, settings: settingsOut(settingsIn(rule)), texts: places.map((place) => textAsArg(place, rule.texts.find((row) => row.level === place.level && row.targetId === place.targetId) ?? null, place.languages)) }
}
interface SetState { messageId: string; settings?: SettingsArg; texts?: TextArg[]; created?: boolean; deleted?: boolean; places?: { level: Place['level']; targetId: string; languages: MessageLanguage[] }[] }

const setAutomaticMessage: AgentTool = {
  name: 'set-automatic-message',
  title: 'Change an automatic message',
  category: 'comms',
  riskTier: 'medium',
  readOnly: false,
  requiresApprovalDefault: true,
  // Nexus only: a message of this tool is a draft until a person sends it, or an owner lets it go (run-automatic-messages).
  openWorld: false,
  requires: [F.messagesManage],
  // The old settings and words come back; drafts that went away with a switch do not, and neither does a deleted message.
  reversibility: 'partial',
  maxClaudeTrust: 'ask',
  alwaysPersonFor: personLockOf('set-automatic-message'),
  afterOutsideWords: canLetParcelsGo,
  consequencesFor: (args) => (args.action === 'delete' ? { openWorld: false, reversibility: 'none' } : null),
  input: setInput,
  description:
    'Make, change, switch on or off, or delete ONE automatic message to buyers, for example “order received” whenever an order comes in on eBay or in your own shop: its channels, products, hours, and its words for all products, a type, a family or one product, in Italian, German, French, Spanish and English. '
    + 'It only ever makes DRAFTS: no buyer gets anything by this change. A change of a message that goes by itself takes the owner’s yes away, so it makes drafts again until an owner says yes once more. '
    + 'The preview shows old → new, the finished words of a real order without the buyer’s name, and how many open orders it is about. Write all languages of the shop at once: the others keep their old words. '
    + 'Words may hold {first name}, {product}, {order number}; size check also {colour}, {size}, {size help}, {answer until}; address check {missing part}, {answer until}. No link, phone or e-mail. '
    + `${ON_AMAZON} `
    + 'Off, delete, or fewer products, channels or hours take planned messages away for good and let their parcels ship as ordered: the preview says how many, and after you read words of a buyer a person decides it. '
    + 'A person approves a change, unless the business says that Claude’s changes need no approval; deleting always waits for a person. undo-change puts settings and words back.',
  handler: (args) => saying(async () => {
    const plan = await planSet(args as SetArgs)
    return 'error' in plan ? { ok: false, error: plan.error } : { ok: true, preview: plan.preview }
  }),
  execute: (args, ctx) => saying(async () => {
    const a = args as SetArgs
    const plan = await planSet(a)
    if ('error' in plan) return { ok: false, error: plan.error }
    const stale = staleRefusal(ctx.approvedPreview, plan.preview, SET_MATERIAL, 'this message')
    if (stale) return { ok: false, error: stale }
    const more = moreThanSaid(ctx.approvedPreview, (plan.preview.totals as { parcelsThatShip?: number } | undefined)?.parcelsThatShip ?? 0)
    if (more) return { ok: false, error: `Not changed: ${more}` }
    const atMost = parcelsSaid(ctx.approvedPreview)
    const { rule, create, places } = plan
    const touched = places.map(({ place }) => ({ level: place.level, targetId: place.targetId, languages: MESSAGE_LANGUAGES.filter((language) => language in ((place.texts ?? {}) as object)) }))
    if (a.action === 'delete') {
      const before = await stateNow(rule.id, [])
      await deleteRule(rule.id, actorOf(ctx), atMost)
      return { ok: true, data: { messageId: rule.id, done: `“${rule.name}” is deleted.` }, change: { before: { ...before!, deleted: true }, after: { messageId: rule.id, deleted: true } } }
    }
    const before = create ? null : await stateNow(rule.id, touched)
    const id = await saveWhole(create ? { kind: rule.kind } : { id: rule.id, stamp: plan.basis }, { settings: plan.settings, places: places.map(({ place }) => place), atMost }, actorOf(ctx))
    const after: SetState = { ...(await stateNow(id, touched))!, places: touched }
    return {
      ok: true,
      data: { messageId: id, name: after.settings!.name, on: after.settings!.on, done: plan.preview.summary, next: after.settings!.on ? 'Its drafts wait in Messages › Automatic: automatic-messages shows them, decide-automatic-drafts sends or stops them.' : 'It is switched off: nothing is written until it is on.' },
      // A default message gets its real id with its first change: the undo writes to that one.
      change: { before: before ? { ...before, messageId: id } : { messageId: id, created: true }, after },
    }
  }, NOT_CHANGED),
  undo: {
    async current(change) {
      const after = change.after as SetState
      if (after.deleted) return (await readRule(after.messageId)) ? null : after
      const now = await stateNow(after.messageId, after.places ?? [])
      return now && { ...now, places: after.places }
    },
    request(change) {
      const [before, after] = [change.before as SetState, change.after as SetState]
      if (after.deleted) return { refusal: 'A deleted message does not come back. Make it again with set-automatic-message (create).' }
      if (before.created) return { tool: 'set-automatic-message', args: { action: 'delete', message: after.messageId } }
      const same = JSON.stringify(before.settings) === JSON.stringify(after.settings)
      return { tool: 'set-automatic-message', args: { action: 'change', message: after.messageId, ...(same ? {} : { settings: before.settings }), ...(before.texts?.length ? { texts: before.texts } : {}) } }
    },
  },
}

// ── run-automatic-messages ──────────────────────────────────────────

const runInput = z.object({
  action: z.enum(['drafts', 'by-itself']).describe('drafts: Nexus writes a draft for each order that fits and a person sends it (also goes on after a pause). by-itself: Nexus sends them without a person; only an owner can approve it'),
  messages: z.array(MESSAGE).min(1).max(10).optional().describe('by-itself: which messages may go, by id or kind. One that is on and not named here makes drafts'),
  perDay: z.number().int().min(1).max(DAILY_MOST).optional().describe('by-itself: at most so many a day, all messages together (default: what the page has now, first 10)'),
})
type RunArgs = z.infer<typeof runInput>
const RUN_MATERIAL = ['action', 'now', 'stands', 'perDay', 'shut', 'draftsAgain']

const modeWords = (state: AutomationState) => (state.pausedAt ? 'paused' : state.automation === 'SEND' ? 'sends by itself' : state.automation === 'DRAFT' ? 'drafts first' : 'off')
const RUN_ON = async (): Promise<EngineRule[]> => (await readRules()).filter((rule) => rule.isOn)

async function planDrafts(state: AutomationState): Promise<Record<string, unknown>> {
  if (state.automation === 'DRAFT' && !state.pausedAt) refuse('BAD_INPUT', 'Nexus writes drafts already.')
  const on = await RUN_ON()
  if (!on.length) refuse('HELD', 'No message is switched on. Switch one on first (set-automatic-message, on).')
  const starts = await Promise.all(on.map(async (rule) => ({ message: rule.name, channels: rule.channels.map(channelName), openOrdersItIsAbout: (await testRun(rule.id, {})).asked })))
  const waits = on.filter((rule) => rule.waitHours !== null).map((rule) => rule.name)
  return {
    action: 'drafts', summary: `Automatic messages: ${modeWords(state)} → drafts first. Nexus writes a draft for each order that fits, and a person sends it. No buyer gets anything by itself.`, now: modeWords(state), changes: { 'Automatic messages': { from: modeWords(state), to: 'drafts first' } }, starts,
    ...(waits.length ? { warnings: [`${quoted(waits)}: the parcel waits for the answer until shortly before its ship-by time.`] } : {}),
  }
}

async function planByItself(a: RunArgs, state: AutomationState): Promise<Record<string, unknown>> {
  const ask = await readSendAsk()
  if (ask.held) refuse('HELD', ask.held)
  if (!a.messages?.length) refuse('BAD_INPUT', `Name the messages that may go by themselves. On are: ${ask.kinds.map((kind) => `${kind.id} (“${kind.name}”)`).join(', ')}.`)
  const ids = [...new Set((await Promise.all(a.messages!.map(findMessage))).map((rule) => rule.id))]
  const named = await Promise.all(ids.map(async (id) => ask.kinds.find((kind) => kind.id === id) ?? refuse('HELD', `“${(await readRule(id))?.name ?? id}” is switched off: there are no drafts to read.`)))
  const held = named.find((kind) => kind.held)
  if (held) refuse('HELD', `“${held.name}”: ${held.held}`)
  const perDay = a.perDay ?? ask.most
  const again = ask.kinds.filter((kind) => kind.yes && !ids.includes(kind.id)).map((kind) => kind.name)
  if (named.every((kind) => kind.yes) && !again.length && perDay === ask.most && !state.pausedAt) refuse('BAD_INPUT', 'These messages go by themselves already.')
  const drafts = await draftsOf({ ...ask, kinds: named }, 5)
  const shut = [...new Set(named.flatMap((kind) => kind.channels.filter((channel) => !channel.open).map((channel) => channel.name)))]
  const open = [...new Set(named.flatMap((kind) => kind.channels.filter((channel) => channel.open).map((channel) => channel.name)))]
  return {
    action: 'by-itself',
    summary: `Nexus sends ${quoted(named.map((kind) => kind.name))} to buyers BY ITSELF, without a person, for each order that comes in from now on: at most ${perDay} a day in all${open.length ? `, on ${open.join(', ')}` : ''}.`,
    whoApproves: 'Only an OWNER of this business can approve this, here in Nexus. Read the last drafts first.', now: modeWords(state), changes: { 'Automatic messages': { from: modeWords(state), to: 'sends by itself' }, 'By itself a day, at most': { from: String(ask.most), to: String(perDay) } },
    messages: named.map((kind) => ({ id: kind.id, name: kind.name, hours: kind.hours, writtenLast7Days: kind.week, last30days: { sentAsWritten: kind.sent, changedByAPerson: kind.changed, stoppedByAPerson: kind.stopped }, channels: kind.channels.map((channel) => `${channel.name}: ${channel.open ? 'goes out' : 'stays a draft'}`), lastDrafts: drafts.get(kind.id) ?? [] })),
    stands: Object.fromEntries(named.map((kind) => [kind.id, kind.stamp])), perDay, shut, draftsAgain: again, readAt: ask.readAt, names: NO_NAMES,
    limits: `One message by itself for each order. Orders that are here already stay drafts. After ${ask.refusals} messages of a day that the channel refuses, Nexus pauses itself. A change of a message, or a pause, ends the yes.`,
    warnings: [
      'A message that went to a buyer cannot be called back.',
      ...named.filter((kind) => kind.changed || kind.stopped).map((kind) => `People changed ${kind.changed} and stopped ${kind.stopped} drafts of “${kind.name}” in 30 days. Look at them before you let it go.`),
      ...(shut.length ? [`Answers from Nexus are off for ${shut.join(', ')}: there it stays a draft.${open.length ? '' : ' So nothing would go to a buyer now.'}`] : []),
      ...(again.length ? [`${quoted(again)} ${again.length === 1 ? 'goes' : 'go'} by ${again.length === 1 ? 'itself' : 'themselves'} now and ${again.length === 1 ? 'is' : 'are'} not named here: ${again.length === 1 ? 'it makes' : 'they make'} drafts again.`] : []),
    ],
  }
}
const planRun = async (a: RunArgs) => { const state = await readState(); return a.action === 'drafts' ? planDrafts(state) : planByItself(a, state) }

interface RunState { mode: string; perDay: number }
const runState = async (): Promise<RunState> => { const state = await readState(); return { mode: modeWords(state), perDay: state.dailyMax } }

const runAutomaticMessages: AgentTool = {
  name: 'run-automatic-messages',
  title: 'Start the automatic messages',
  category: 'comms',
  riskTier: 'high',
  readOnly: false,
  alwaysAsk: true,
  openWorld: true,
  requires: [F.messagesManage],
  // The mode goes back; what went to a buyer does not.
  reversibility: 'partial',
  maxClaudeTrust: 'ask',
  alwaysPersonFor: personLockOf('run-automatic-messages'),
  consequencesFor: (args) => (args.action === 'drafts' ? { openWorld: false } : null),
  input: runInput,
  description:
    'Start the automatic messages to buyers, or go on after a pause. drafts: Nexus writes a draft for each order that fits, and a person sends it. '
    + 'by-itself: Nexus sends the named messages WITHOUT a person, for orders that come in from then on: this always waits for a person, whatever the business’s switches say, and only an OWNER’s approval in Nexus runs it. '
    + 'Its preview carries the last drafts of each message (without the names of buyers), what people changed or stopped, how many a day at most, and the channels where answers are off. '
    + 'The approval counts for exactly those words: when a message was changed, or a person changed or stopped a draft since, it is refused and must be asked again. '
    + 'A message needs some drafts first, so begin with drafts. Tell the person that an owner must approve. To stop: stop-automatic-messages, drafts-first (at once).',
  handler: (args) => saying(async () => ({ ok: true, preview: await planRun(args as RunArgs) })),
  execute: (args, ctx) => saying(async () => {
    const a = args as RunArgs
    if (a.action === 'by-itself') {
      if (ctx.isOwner !== true) refuse('HELD', 'Only an owner of this business can let messages go by themselves. Ask an owner to approve it.')
      // Never by a switch, a rule or a code in Claude: the owner reads the drafts on the card.
      if (!ctx.approvedPreview || (ctx.decidedVia && ctx.decidedVia !== 'nexus')) refuse('HELD', 'An owner reads the last drafts and approves this in Nexus (Approvals).')
    }
    const fresh = await planRun(a)
    const stale = staleRefusal(ctx.approvedPreview, fresh, RUN_MATERIAL, 'what was shown')
    if (stale) return { ok: false, error: stale }
    const before = await runState()
    if (a.action === 'drafts') await setMode({ mode: 'DRAFT' }, actorOf(ctx))
    else {
      const approved = ctx.approvedPreview as { stands: Record<string, string>; perDay: number; readAt: string }
      const readAt = new Date(approved.readAt)
      if (Number.isNaN(readAt.getTime())) refuse('VERSION', 'Ask again: this request does not say when its drafts were read.')
      const corrected = await correctedSince(Object.keys(approved.stands), readAt)
      if (corrected.length) refuse('VERSION', `Since these drafts were read, a person changed or stopped ${corrected.map((one) => `${plural(one.count, 'draft')} of “${one.name}”`).join(', ')}. Ask again and read the new ones.`)
      // The owner pressed a moment ago, with these drafts and stamps before them: `letGo` compares the stamps once more under the lock of each message.
      await letGo({ yes: true, readAt: new Date().toISOString(), most: approved.perDay, kinds: Object.entries(approved.stands).map(([id, stamp]) => ({ id, stamp })) }, { actor: actorOf(ctx), isOwner: true })
    }
    const after = await runState()
    return { ok: true, data: { now: after.mode, perDay: after.perDay, done: fresh.summary, next: a.action === 'drafts' ? 'New drafts wait in Messages › Automatic: automatic-messages shows them.' : 'automatic-messages shows what went. stop-automatic-messages with drafts-first ends it at once.' }, change: { before, after } }
  }, NOT_CHANGED),
  undo: {
    current: () => runState(),
    request(change) {
      const before = change.before as RunState
      if (before.mode === 'sends by itself') return { refusal: 'It went by itself before, and that needs a new yes of an owner: ask with run-automatic-messages (by-itself).' }
      return { tool: 'stop-automatic-messages', args: { action: before.mode === 'off' ? 'off' : before.mode === 'paused' ? 'pause' : 'drafts-first' } }
    },
  },
}

// ── decide-automatic-drafts ─────────────────────────────────────────

const MOST_DRAFTS = 20
const decideInput = z.object({
  action: z.enum(['send', 'send-several', 'stop']).describe('send: ONE draft goes to its buyer. send-several: 2 to 20 at once, always a person’s decision. stop: nothing goes for these, and their parcels ship as ordered'),
  drafts: z.array(z.string().trim().min(1).max(64)).min(1).max(MOST_DRAFTS).describe('ids from automatic-messages (what waits)'),
})
type DecideArgs = z.infer<typeof decideInput>
const DECIDE_MATERIAL = ['action', 'drafts']

async function planDecide(a: DecideArgs, now = new Date()): Promise<{ preview: Record<string, unknown>; go: { id: string; text: string }[] }> {
  const ids = [...new Set(a.drafts)]
  if (a.action === 'send' && ids.length > 1) refuse('BAD_INPUT', 'send is for ONE draft. For more use send-several: a person then decides about all of them.')
  if (a.action === 'send-several' && ids.length < 2) refuse('BAD_INPUT', 'send-several is for 2 to 20 drafts. For one use send.')
  const send = a.action !== 'stop'
  const [runs, plain] = await Promise.all([
    prisma.messageRuleRun.findMany({ where: { id: { in: ids } }, select: { id: true, state: true, orderId: true, threadId: true, rule: { select: { name: true } }, order: { select: { id: true, channelOrderId: true, channel: true, marketplace: true } }, messages: { where: { deletedAt: null }, orderBy: { createdAt: 'desc' }, take: 1, select: { body: true, language: true, status: true, savedByUserId: true, sentByUserId: true } } } }),
    plainDrafts(ids),
  ])
  const lost = ids.filter((id) => !runs.some((run) => run.id === id))
  if (lost.length) refuse('NOT_FOUND', `There is no such draft: ${lost.join(', ')}. Read what waits with automatic-messages.`)
  const rows = await Promise.all(ids.map(async (id) => {
    const run = runs.find((one) => one.id === id)!
    const message = run.messages[0]
    const why = send ? await sendProblem(id, now)
      : !['PLANNED', 'DRAFT'].includes(run.state) ? (run.state === 'SENT' ? 'It went to the buyer already.' : 'It was stopped already.')
        : message?.savedByUserId ? 'A person wrote in this draft. They stop it in its chat.' : message && (['SENDING', 'SENT', 'UNKNOWN'].includes(message.status) || (message.status === 'QUEUED' && message.sentByUserId)) ? 'It is on its way already.' : null
    const words = plain.get(id)
    return { run, body: message?.body ?? '', row: { draftId: id, order: run.order.channelOrderId, orderId: run.orderId, chatId: run.threadId, channel: run.order.channel, market: marketOf(run.order.marketplace), message: run.rule?.name ?? 'Automatic message', ...(message ? { language: languageName(message.language) } : {}), ...(words ? { text: words.text, textEn: words.textEn } : {}), goes: !why, ...(why ? { why } : {}) } }
  }))
  const going = rows.filter((one) => one.row.goes)
  if (!going.length) refuse('HELD', rows.length === 1 ? rows[0].row.why : `None of them can ${send ? 'go' : 'be stopped'}: ${rows.map((one) => `${one.row.order}: ${one.row.why}`).join(' ')}`)
  const [asks, freed] = await Promise.all([readAsks(going.map((one) => one.run.order)), send ? null : parcelsOf(going.map((one) => one.row.draftId))])
  for (const { run } of going) send ? asks.goesOn(run.order) : asks.about(run.order)
  const left = rows.length - going.length
  const single = going.length === 1 && rows.length === 1 ? going[0].row : null
  const summary = send
    ? `${single ? `Sends the draft “${single.message}” to the buyer of order ${single.order} on ${channelName(single.channel)}` : `Sends ${plural(going.length, 'draft')}, each to the buyer of its order`}, about 10 seconds after the approval. It cannot be called back.`
    : `Stops ${single ? `the message “${single.message}” for order ${single.order}` : plural(going.length, 'message')} for good: nothing goes to ${going.length === 1 ? 'this buyer' : 'these buyers'}${freed!.parcels ? `, and ${plural(freed!.parcels, 'parcel')} that ${freed!.parcels === 1 ? 'waits for an answer ships' : 'wait for an answer ship'} as ordered` : ''}.`
  return {
    preview: {
      action: a.action, summary: `${summary}${left ? ` ${plural(left, 'other one', 'other ones')} ${send ? 'cannot go' : 'cannot be stopped'} (see why).` : ''}`, ...(single ? { order: { id: single.orderId, channelOrderId: single.order, channel: single.channel, marketplace: single.market } } : {}),
      drafts: rows.map((one) => one.row), totals: { [send ? 'sent' : 'stopped']: going.length, leftOut: left, ...(freed ? { parcelsThatShip: freed.parcels, withoutFullAddress: freed.noAddress } : {}) }, ...(freed?.noAddress ? { warnings: addressWarning(freed.noAddress) } : {}), names: NO_NAMES, ...asks.fields(),
    },
    go: going.map((one) => ({ id: one.row.draftId, text: one.body })),
  }
}

const decideAutomaticDrafts: AgentTool = {
  name: 'decide-automatic-drafts',
  title: 'Send or stop automatic drafts',
  category: 'comms',
  surfaces: ['mcp'],
  riskTier: 'high',
  readOnly: false,
  alwaysAsk: true,
  openWorld: true,
  requires: [F.messagesView, F.messagesSend],
  // A message that went cannot be called back; a draft that was stopped is gone.
  reversibility: 'none',
  maxClaudeTrust: 'ask',
  alwaysPersonFor: personLockOf('decide-automatic-drafts'),
  // A stop deletes the draft and lets its parcel go. A send is an answer to a buyer: that is never made harder.
  afterOutsideWords: (args) => args.action !== 'send' && args.action !== 'send-several',
  consequencesFor: (args) => (args.action === 'stop' ? { openWorld: false } : null),
  input: decideInput,
  description:
    'Send or stop automatic messages that wait as drafts (ids from automatic-messages). send: ONE draft goes to its buyer, exactly as it stands. send-several: 2 to 20 at once; that always waits for a person. stop: the draft goes away for good and its parcel ships as ordered; after you read words of a buyer a person decides that. '
    + 'The preview shows each draft with its English, without the buyer’s name, and says which ones cannot go and why: the buyer wrote, the parcel left, a cancel is open, it is too late, or answers are off for the channel. '
    + 'Nothing is queued for later: where answers are off, the draft stays and an owner switches the channel on in Messages › Settings. '
    + 'A draft that a person wrote in is stopped by that person only. send and stop need a person’s approval, unless the business says that Claude’s changes need none; a sent message cannot be recalled. To say something else to this buyer, stop the draft and write with answer-buyer, or a person changes it in its chat.',
  handler: (args) => saying(async () => ({ ok: true, preview: (await planDecide(args as DecideArgs)).preview })),
  execute: (args, ctx) => saying(async () => {
    const a = args as DecideArgs
    const { preview, go } = await planDecide(a)
    const stale = staleRefusal(ctx.approvedPreview, preview, DECIDE_MATERIAL, 'a draft') ?? (a.action === 'stop' ? moreThanSaid(ctx.approvedPreview, (preview.totals as { parcelsThatShip: number }).parcelsThatShip) : null)
    if (stale) return { ok: false, error: stale }
    const actor = actorOf(ctx)
    // One approval, one message for each draft: the same run twice finds the row of the first (queueSend, sendKey).
    const press = ctx.approvalId ?? randomUUID()
    const orderOf = (id: string) => (preview.drafts as { draftId: string; order: string }[]).find((row) => row.draftId === id)!.order
    const done: string[] = [], not: { order: string; why: string }[] = []
    for (const { id, text } of go) {
      try {
        if (a.action === 'stop') {
          if (await stopRun(id, { reason: 'STOPPED', words: 'It was stopped in Claude. It ships as ordered.', actor })) done.push(orderOf(id))
          else not.push({ order: orderOf(id), why: 'It is on its way already.' })
        } else {
          const sent = await sendRun(id, { actor, sendKey: `claude-draft:${press}:${id}`, approvalId: ctx.approvalId ?? null }, new Date(), text)
          if (sent.status === 'DRY_RUN') not.push({ order: orderOf(id), why: 'Answers from Nexus went off for this channel at this moment. It was not sent.' })
          else done.push(orderOf(id))
        }
      } catch (error) {
        if (!(error instanceof MessageRefusal)) logger.error('decide-automatic-drafts: one draft broke', { runId: id, kind: error instanceof Error ? error.name : typeof error })
        not.push({ order: orderOf(id), why: error instanceof MessageRefusal ? error.message : 'Nexus could not do this one. Look at its chat.' })
      }
    }
    if (!done.length) return { ok: false, error: `${not.map((one) => `${one.order}: ${one.why}`).join(' ')} Nothing was ${a.action === 'stop' ? 'stopped' : 'sent'}.` }
    return { ok: true, data: { [a.action === 'stop' ? 'stopped' : 'leavesNow']: done, ...(not.length ? { notDone: not } : {}), ...(a.action === 'stop' ? {} : { note: 'Each one leaves about 10 seconds after it was queued. automatic-messages (show: log, list: sent) shows what went.' }) } }
  }, 'Nothing was sent or stopped.'),
}

// ── stop-automatic-messages ─────────────────────────────────────────

const stopInput = z.object({
  action: z.enum(['drafts-first', 'pause', 'off', 'one-message']).describe('drafts-first: nothing goes to a buyer by itself any more, at once; Nexus writes drafts, nothing is lost. pause: also no new drafts, until a person goes on. off: automatic messages are off. one-message: only this one is switched off. The last three take the drafts away for good and let the parcels that wait ship as ordered'),
  message: MESSAGE.optional().describe('one-message: its id, or its kind'),
})
type StopArgs = z.infer<typeof stopInput>
const STOP_MATERIAL = ['action', 'now', 'message']
const isBrakeCall = (args: Record<string, unknown>): boolean => args.action === 'drafts-first'
const NO_NEW_ONES = 'New drafts are still written. When the person wants none, ask for pause or off: that takes the drafts away and lets the parcels that wait ship as ordered. '
const GO_ON = 'Going on again is a decision of a person: run-automatic-messages (drafts) asks for it, or they press it in Messages › Automatic.'

async function planStop(a: StopArgs, ctx: ToolContext): Promise<{ preview: Record<string, unknown>; rule: EngineRule | null }> {
  // As on the page: who may send may pause; the switches need the right to manage messages.
  if (a.action !== 'pause' && !ctx.can(F.messagesManage)) refuse('HELD', `Only a person who may manage messages (${F.messagesManage}) can do this. You may ask for “pause”.`)
  const state = await readState()
  const rule = a.action === 'one-message' ? await findMessage(a.message) : null
  if (a.action === 'drafts-first' && (state.automation !== 'SEND' || state.pausedAt)) refuse('BAD_INPUT', `Nothing goes to a buyer by itself now: automatic messages are ${state.pausedAt ? 'paused' : state.automation === 'OFF' ? 'off' : 'on “drafts first”, and a person sends each one'}. There is nothing to stop.`)
  if (a.action === 'pause' && state.pausedAt) refuse('BAD_INPUT', 'All automatic messages are paused already.')
  if ((a.action === 'pause' || a.action === 'off') && state.automation === 'OFF' && !state.pausedAt) refuse('BAD_INPUT', 'Automatic messages are off already.')
  if (rule && !rule.isOn) refuse('BAD_INPUT', `“${rule.name}” is off already.`)
  const waits = await whatWaits(rule?.id)
  const base = { action: a.action, now: modeWords(state), ...(rule ? { message: { id: rule.id, name: rule.name } } : {}), changes: { [rule ? `“${rule.name}”` : 'Automatic messages']: { from: rule ? 'on' : modeWords(state), to: a.action === 'pause' ? 'paused' : a.action === 'drafts-first' ? 'drafts first' : 'off' } } }
  if (a.action === 'drafts-first') {
    const back = waits.leaving ? ` ${plural(waits.leaving, 'message')} on the way ${waits.leaving === 1 ? 'is a draft' : 'are drafts'} again, unless it left already.` : ''
    return { rule, preview: { ...base, summary: `Nothing goes to a buyer by itself any more. Nexus writes drafts, and a person sends them.${back} Nothing is deleted, and no parcel ships because of it.`, totals: { messagesThatGoAway: 0, parcelsThatShip: 0 } } }
  }
  const what = a.action === 'pause' ? 'All automatic messages rest' : rule ? `“${rule.name}” is switched off` : 'Automatic messages are switched off'
  const warnings = [...addressWarning(waits.noAddress), ...(waits.touched ? [`${plural(waits.touched, 'draft')} that a person wrote in ${waits.touched === 1 ? 'stays in its chat' : 'stay in their chats'}.`] : [])]
  return { rule, preview: { ...base, summary: `${what}: no new one is written. ${awayWords(waits)}.`, totals: freedTotals(waits), ...(warnings.length ? { warnings } : {}) } }
}

const stopAutomaticMessages: AgentTool = {
  name: 'stop-automatic-messages',
  title: 'Stop the automatic messages',
  category: 'comms',
  riskTier: 'medium',
  readOnly: false,
  requiresApprovalDefault: true,
  openWorld: false,
  requires: [F.messagesSend],
  // Drafts that went away do not come back, and a parcel that left does not either; the switch does, by a person's decision.
  reversibility: 'partial',
  maxClaudeTrust: 'ask',
  // Only "drafts first" is a brake: it deletes nothing and lets no parcel go, so it runs at once, also while Claude is paused.
  brakeFor: isBrakeCall,
  afterOutsideWords: (args) => !isBrakeCall(args),
  input: stopInput,
  description:
    'Stop the automatic messages to buyers. When a person says “stop”, call drafts-first FIRST: it works at once, without an approval and also while Claude is paused in this business. Nothing goes to a buyer by itself any more, Nexus writes drafts, nothing is deleted and no parcel ships because of it. '
    + 'Then, only when they also want no new drafts: pause, off, or one-message (switch one message off). These three are ordinary changes: a person approves them, unless the business says that Claude’s changes need no approval, and after you read words of a buyer a person decides in any case. '
    + 'They take the drafts that nobody touched away for good, and every parcel that waited for an answer ships as ordered, also to an address without a house number: the preview says how many. Tell the person these numbers. '
    + 'A buyer who writes “stop your messages” speaks for themselves only: tell the person, and stop nothing for the others. A message that left cannot be called back. Going on again is a decision of a person: run-automatic-messages.',
  handler: (args, ctx) => saying(async () => ({ ok: true, preview: (await planStop(args as StopArgs, ctx)).preview })),
  execute: (args, ctx) => saying(async () => {
    const a = args as StopArgs
    const { preview, rule } = await planStop(a, ctx)
    const stale = staleRefusal(ctx.approvedPreview, preview, STOP_MATERIAL, 'the switch')
    if (stale) return { ok: false, error: stale }
    const actor = actorOf(ctx)
    // Never more parcels than the person read: counted in the transaction that writes the switch.
    const atMost = parcelsSaid(ctx.approvedPreview)
    const before = { ...(await runState()), ...(rule ? { message: rule.id, on: true } : {}) }
    if (a.action === 'pause') await pauseAll(actor, atMost)
    else if (a.action === 'off') await setMode({ mode: 'OFF' }, actor, atMost)
    else if (a.action === 'one-message') await switchOff(rule!.id, actor, atMost)
    else if (!(await brakeToDrafts(actor))) refuse('BAD_INPUT', 'Nothing goes to a buyer by itself any more: somebody stopped it a moment ago.')
    const after = { ...(await runState()), ...(rule ? { message: rule.id, on: (await readRule(rule.id))?.isOn ?? false } : {}) }
    return { ok: true, data: { done: preview.summary, now: after.mode, next: `${a.action === 'drafts-first' ? NO_NEW_ONES : ''}${GO_ON}` }, change: { before, after } }
  }, 'Nothing was stopped.'),
  undo: {
    async current(change) {
      const after = change.after as RunState & { message?: string }
      return { ...(await runState()), ...(after.message ? { message: after.message, on: (await readRule(after.message))?.isOn ?? false } : {}) }
    },
    request(change) {
      const before = change.before as RunState & { message?: string }
      if (before.message) return { tool: 'set-automatic-message', args: { action: 'on', message: before.message } }
      if (before.mode === 'sends by itself') return { refusal: 'It went by itself before, and that needs a new yes of an owner: ask with run-automatic-messages (by-itself).' }
      return before.mode === 'drafts first' ? { tool: 'run-automatic-messages', args: { action: 'drafts' } } : { refusal: 'It was paused before. Ask with run-automatic-messages (drafts) to go on.' }
    },
  },
}
/** Off, also when somebody saves this message at the same moment: read again and pressed again. */
async function switchOff(id: string, actor: string, atMost: number | undefined): Promise<void> {
  for (let round = 0; ; round++) {
    const rule = await readRule(id)
    if (!rule?.isOn) return
    try { await saveWhole({ id, stamp: stampOf(rule) }, { settings: { isOn: false }, places: [], atMost }, actor); return } catch (error) {
      if (!(error instanceof MessageRefusal && error.code === 'VERSION') || round >= 5) throw error
    }
  }
}

export const AUTOMATIC_MESSAGE_TOOLS: AgentTool[] = [automaticMessages, setAutomaticMessage, runAutomaticMessages, decideAutomaticDrafts, stopAutomaticMessages]
