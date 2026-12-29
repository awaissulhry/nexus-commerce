/**
 * Automatic messages for Claude — what the tools of automatic-message.tools.ts share: the page's state in words, one message with its settings under
 * the names Claude uses, finding a message, a product, a type or a family by the word a person says, and drafts without the buyer.
 *
 * The rules themselves stand in services/messages/automation; nothing here decides anything. No name, address, e-mail or phone of a buyer leaves this
 * file: a preview is kept for ever, a chat is not. In a draft the name reads "[name]".
 */
import { z } from 'zod'
import { MESSAGE_LANGUAGES, languageName, type MessageLanguage } from '@nexus/shared/message-language'
import { withoutPerson } from '@nexus/shared/message-privacy'
import { channelName, RULE_CHANNELS, RULE_FORBIDS, RULE_KIND_WORDS, type AutomationView, type MessageChannel, type RuleKind, type RuleScope, type RuleView, type RunView, type SavedTexts, type TextLevel } from '@nexus/shared/messages'
import prisma from '../../../db.js'
import { choicesOf, typeName, type Line } from '../../messages/automation/lines.js'
import { DAY_FROM, DAY_TO } from '../../messages/automation/locks.js'
import { coversOf, type RuleNumbers } from '../../messages/automation/read.js'
import { readRules, settingsIn, type EngineRule } from '../../messages/automation/rule-store.js'
import type { PlaceChange } from '../../messages/automation/text-store.js'
import { MessageRefusal, refuse } from '../../messages/refusal.js'
import { personOf } from '../../messages/thread-read.js'
import type { ToolResult } from '../tool-types.js'

export const ON_AMAZON = 'On Amazon only the size check may go: a question about an order that you ship yourself. Amazon sends its own “order received” mail and forbids another one, it forbids “is all well?” after the delivery, and an order that Amazon ships (FBA) never gets a message.'
export const NO_NAMES = '[name] stands for the name of the buyer. Nexus does not keep names here.'
export const WHO_OPENS = 'An owner switches it on in Messages › Settings (“Answers from Nexus go out”).'

/** A refusal of the messages services as the answer of a tool: their words, and that nothing happened. Any other fault goes on. */
export async function saying(work: () => Promise<ToolResult>, nothing = 'Nothing was queued.'): Promise<ToolResult> {
  try {
    return await work()
  } catch (error) {
    if (!(error instanceof MessageRefusal)) throw error
    const words = error.message.trim()
    return { ok: false, error: /Nothing (?:was|is|changed)[^.]*\.$/.test(words) ? words : `${words} ${nothing}` }
  }
}

// ── Finding what a person means ─────────────────────────────────────

const plain = (words: string) => words.normalize('NFKC').trim().toLocaleLowerCase('en').replace(/[\s_-]+/g, ' ')

/** The message behind an id, its name or its kind ("ORDER_RECEIVED"). */
export async function findMessage(which: unknown): Promise<EngineRule> {
  const word = typeof which === 'string' ? which.trim() : ''
  if (!word) refuse('BAD_INPUT', 'Name the message: its id from automatic-messages.')
  const rules = await readRules()
  const hit = rules.find((rule) => rule.id === word)
  if (hit) return hit
  const named = rules.filter((rule) => plain(rule.name) === plain(word))
  const found = named.length ? named : rules.filter((rule) => plain(rule.kind) === plain(word) || plain(RULE_KIND_WORDS[rule.kind]) === plain(word))
  if (found.length === 1) return found[0]
  const names = (list: readonly EngineRule[]) => list.slice(0, 20).map((rule) => `${rule.id} (“${rule.name}”)`).join(', ')
  return refuse('NOT_FOUND', found.length ? `There are ${found.length} messages of this kind. Name one by its id: ${names(found)}.` : `There is no such message. There are: ${names(rules)}.`)
}

const some = (list: readonly { name: string }[]) => (list.length ? `${list.slice(0, 15).map((one) => one.name).join(', ')}${list.length > 15 ? ', …' : ''}` : 'none')
const typeOf = (word: string, lines: readonly Line[]): string => {
  const { types } = choicesOf(lines)
  return types.find((t) => t.id === word || plain(t.id) === plain(word) || plain(t.name) === plain(word))?.id ?? refuse('NOT_FOUND', `No product has the type “${word}”. The types are: ${some(types)}.`)
}
const familyOf = (word: string, lines: readonly Line[]): string => {
  const { families } = choicesOf(lines)
  return families.find((f) => f.id === word || plain(f.name) === plain(word))?.id ?? refuse('NOT_FOUND', `There is no product family “${word}”. The families are: ${some(families)}.`)
}
/** A SKU or a Nexus product id: a product that stands on top (with its sizes), or one variation of it. */
export async function productOf(word: string): Promise<{ id: string; level: 'LINE' | 'PRODUCT'; lineId: string; name: string }> {
  const row = await prisma.product.findFirst({ where: { deletedAt: null, OR: [{ id: word }, { sku: word }] }, select: { id: true, parentId: true, name: true, sku: true } })
  return row ? { id: row.id, level: row.parentId ? 'PRODUCT' : 'LINE', lineId: row.parentId ?? row.id, name: `${row.name} (${row.sku})` } : refuse('NOT_FOUND', `There is no product “${word}”. Say its SKU or its Nexus product id.`)
}

// ── What Claude writes ──────────────────────────────────────────────

const WORD = z.string().trim().min(1).max(120)
const WORDS = (what: string) => z.array(WORD).max(50).optional().describe(what)

export const settingsArg = z.object({
  on: z.boolean().optional().describe('is the message on? Switching it off takes its drafts away for good and lets the parcels that wait ship as ordered'),
  name: z.string().trim().min(1).max(80).optional().describe('its name in Nexus; no buyer sees it'),
  channels: z.array(z.enum(RULE_CHANNELS)).max(RULE_CHANNELS.length).optional().describe('AMAZON (size check only), EBAY, SHOPIFY (your own shop, by e-mail); Etsy takes none'),
  markets: z.array(z.string().trim().toUpperCase().regex(/^[A-Z]{2}$/)).max(30).optional().describe('only these countries of sale, e.g. DE, IT; an empty list = all'),
  products: z.object({
    all: z.boolean().optional().describe('true = every product'),
    types: WORDS('product types, by the name automatic-messages gives'),
    families: WORDS('product families, by name or id'),
    products: WORDS('single products: SKU or Nexus product id; a product with sizes counts with all its sizes'),
    never: WORDS('products this message is never about, also when a type or “all” names them: SKU or id'),
  }).strict().optional().describe('which products the message is about; takes the place of the old choice'),
  twoSizes: z.boolean().optional().describe('size check: also ask when one order holds two sizes of the same product, whatever the product'),
  delayMinutes: z.number().int().min(0).max(43_200).optional().describe('how long after the order was paid (for AFTER_DELIVERY: after the parcel arrived) it goes'),
  waitHours: z.number().int().min(2).max(12).nullable().optional().describe('size and address check: the parcel waits for the answer until 2, 6 or 12 hours before its ship-by time; null = it does not wait'),
  ifNoAnswer: z.enum(['ship', 'tell-me']).optional().describe('no answer in time: ship as ordered, or put the chat on top for a person'),
  skip: z.array(z.enum(['same-size-before', 'company'])).max(2).optional().describe('who is not asked: who bought this size before, a company'),
  hoursFrom: z.number().int().min(0).max(23).optional().describe('the first hour on the buyer’s clock'),
  hoursTo: z.number().int().min(1).max(24).optional().describe('the last hour on the buyer’s clock'),
  perDay: z.number().int().min(1).max(500).optional().describe('at most so many drafts of this message a day'),
  draftsFirst: z.boolean().optional().describe('true = this message always stays a draft, also when others go by themselves'),
}).strict()
export type SettingsArg = z.infer<typeof settingsArg>

const TEXT = (language: string) => z.string().trim().min(1).max(2_000).nullable().optional().describe(language)
export const textArg = z.object({
  place: z.enum(['all', 'type', 'family', 'product']).describe('whose words: all products (the general text), one type, one family, or one product (the SKU of one size = only that size). The nearest one wins'),
  target: WORD.optional().describe('the type, the family or the SKU; not for all'),
  it: TEXT('Italian; null takes these words away'), de: TEXT('German'), fr: TEXT('French'), es: TEXT('Spanish'), en: TEXT('English: must be there, the person who approves reads it'),
  never: z.boolean().optional().describe('true = never write about this type, family or product; false = write again'),
}).strict()
export type TextArg = z.infer<typeof textArg>

const SKIPS = { 'same-size-before': 'SIZE_BEFORE', company: 'COMPANY' } as const

/** The settings as the messages services take them; names became ids. */
export async function settingsFor(kind: RuleKind, input: SettingsArg | undefined, lines: readonly Line[]): Promise<Record<string, unknown>> {
  if (!input) return {}
  const forbidden = (input.channels ?? []).flatMap((channel) => RULE_FORBIDS[kind][channel as MessageChannel] ?? [])
  if (forbidden.length) refuse('CHECK', `${forbidden[0]}${input.channels!.includes('AMAZON') && RULE_FORBIDS[kind].AMAZON ? ` ${ON_AMAZON}` : ''}`)
  let scope: RuleScope | undefined
  if (input.products) {
    const [products, never] = await Promise.all([input.products.products ?? [], input.products.never ?? []].map((words) => Promise.all(words.map(productOf))))
    const inner = never.find((one) => one.level === 'PRODUCT')
    if (inner) refuse('BAD_INPUT', `${inner.name} is one size of a product. “never” takes whole products: name the product that holds the sizes.`)
    scope = {
      all: input.products.all === true, types: (input.products.types ?? []).map((word) => typeOf(word, lines)), familyIds: (input.products.families ?? []).map((word) => familyOf(word, lines)),
      lineIds: products.filter((one) => one.level === 'LINE').map((one) => one.id), productIds: products.filter((one) => one.level === 'PRODUCT').map((one) => one.id), never: never.map((one) => one.id),
    }
  }
  const { on, ifNoAnswer, skip, hoursFrom, hoursTo, perDay, draftsFirst, products: _products, ...same } = input
  return {
    ...same, ...(scope ? { scope } : {}), ...(on === undefined ? {} : { isOn: on }), ...(ifNoAnswer ? { onSilence: ifNoAnswer === 'ship' ? 'SHIP' : 'TELL_ME' } : {}), ...(skip ? { skipWhen: skip.map((one) => SKIPS[one]) } : {}),
    ...(hoursFrom === undefined ? {} : { sendFrom: hoursFrom }), ...(hoursTo === undefined ? {} : { sendTo: hoursTo }), ...(perDay === undefined ? {} : { dailyCap: perDay }), ...(draftsFirst === undefined ? {} : { mode: draftsFirst ? 'DRAFT' : 'INHERIT' }),
  }
}

type Settings = Pick<RuleView, 'isOn' | 'name' | 'channels' | 'markets' | 'scope' | 'twoSizes' | 'delayMinutes' | 'waitHours' | 'onSilence' | 'skipWhen' | 'sendFrom' | 'sendTo' | 'dailyCap' | 'mode'>
/** The settings of a message under the names of `settingsArg`: what comes out can go in again. */
export function settingsOut(rule: Settings): SettingsArg {
  const { scope } = rule
  return {
    on: rule.isOn, name: rule.name, channels: rule.channels as SettingsArg['channels'], markets: rule.markets,
    products: { all: scope.all, types: scope.types, families: scope.familyIds, products: [...scope.lineIds, ...scope.productIds], never: scope.never },
    twoSizes: rule.twoSizes, delayMinutes: rule.delayMinutes, waitHours: rule.waitHours, ifNoAnswer: rule.onSilence === 'SHIP' ? 'ship' : 'tell-me',
    skip: (Object.keys(SKIPS) as (keyof typeof SKIPS)[]).filter((key) => rule.skipWhen.includes(SKIPS[key])), hoursFrom: rule.sendFrom, hoursTo: rule.sendTo, perDay: rule.dailyCap, draftsFirst: rule.mode === 'DRAFT',
  }
}

export interface Place extends PlaceChange { words: string }
const LEVEL_OF: Record<Exclude<TextArg['place'], 'product'>, TextLevel> = { all: 'ALL', type: 'TYPE', family: 'FAMILY' }
const PLACE_OF: Record<TextLevel, TextArg['place']> = { ALL: 'all', TYPE: 'type', FAMILY: 'family', LINE: 'product', PRODUCT: 'product' }
/** The places whose words change, with their name for a person. */
export async function placesFor(texts: readonly TextArg[], lines: readonly Line[]): Promise<Place[]> {
  const out: Place[] = []
  for (const text of texts) {
    if (text.place !== 'all' && !text.target) refuse('BAD_INPUT', `Say which ${text.place === 'product' ? 'product (its SKU)' : text.place} the words are for (target).`)
    const product = text.place === 'product' ? await productOf(text.target!) : null
    const targetId = product ? product.id : text.place === 'type' ? typeOf(text.target!, lines) : text.place === 'family' ? familyOf(text.target!, lines) : ''
    const words = product ? product.name : text.place === 'type' ? `the type ${typeName(targetId)}` : text.place === 'family' ? `the family ${lines.find((line) => line.familyId === targetId)?.family ?? text.target}` : 'all products'
    const level = text.place === 'product' ? product!.level : LEVEL_OF[text.place]
    if (out.some((place) => place.level === level && place.targetId === targetId)) refuse('BAD_INPUT', `The words for ${words} stand twice in this request.`)
    const said = MESSAGE_LANGUAGES.filter((language) => text[language] !== undefined)
    if (!said.length && text.never === undefined) refuse('BAD_INPUT', `Write at least one language for ${words}.`)
    out.push({ level, targetId, words, texts: Object.fromEntries(said.map((language) => [language, text[language] === null ? null : { text: text[language], by: 'AI', ...(language === 'en' ? {} : { fromLanguage: 'en' }) }])), ...(text.never === undefined ? {} : { never: text.never }) })
  }
  return out
}
/** Stored words as an argument again: exactly these languages of this place, null where there are none. */
export const textAsArg = (place: Pick<PlaceChange, 'level' | 'targetId'>, stored: { texts: SavedTexts; never: boolean } | null, languages: readonly MessageLanguage[]): TextArg => ({
  place: PLACE_OF[place.level], ...(place.targetId ? { target: place.targetId } : {}), ...Object.fromEntries(languages.map((language) => [language, stored?.texts[language]?.text ?? null])), ...(place.level === 'ALL' ? {} : { never: stored?.never ?? false }),
})

// ── The page in words ───────────────────────────────────────────────

const span = (n: number) => (n % 1440 === 0 ? `${n / 1440} ${n === 1440 ? 'day' : 'days'}` : n % 60 === 0 ? `${n / 60} ${n === 60 ? 'hour' : 'hours'}` : `${n} minutes`)
const START: Record<RuleKind, string> = { SIZE_CHECK: 'the order was paid', ORDER_RECEIVED: 'the order was paid', ADDRESS_CHECK: 'an order was paid whose address misses the house number or the phone', AFTER_DELIVERY: 'the parcel arrived' }
/** "15 minutes after the order was paid, between 8:00 and 21:00 on the buyer's clock, at most 20 drafts a day". */
export const whenWords = (rule: Pick<RuleView, 'kind' | 'delayMinutes' | 'sendFrom' | 'sendTo' | 'dailyCap'>): string =>
  `${rule.delayMinutes ? `${span(rule.delayMinutes)} after` : 'as soon as'} ${START[rule.kind]}, between ${rule.sendFrom}:00 and ${rule.sendTo}:00 on the buyer’s clock (by itself only between ${DAY_FROM}:00 and ${DAY_TO}:00), at most ${rule.dailyCap} drafts a day`
export const waitWords = (rule: Pick<RuleView, 'waitHours' | 'onSilence'>): string | null =>
  rule.waitHours === null ? null : `The parcel waits for the answer until ${rule.waitHours} hours before its ship-by time. No answer: ${rule.onSilence === 'SHIP' ? 'it ships as ordered' : 'the chat comes to the top for a person'}.`

/** Why nothing (or not everything) goes to buyers now, the biggest reason first. Empty = every message that is on goes by itself on every channel it is for. */
export function whyNotGoing(view: AutomationView): string[] {
  const { state, rules } = view
  const on = rules.filter((rule) => rule.isOn)
  const running = state.mode !== 'OFF' && !state.pausedAt && !state.engineHeld
  return [
    ...(state.engineHeld ? [state.engineHeld] : []),
    ...(state.asleep ? [`The page was set to “${state.asleep === 'SEND' ? 'Sends by itself' : 'Drafts first'}” before, but it never ran. It counts as off until somebody chooses again.`] : state.mode === 'OFF' ? ['Automatic messages are off: no order is looked at.'] : []),
    ...(state.pausedAt ? [state.pausedWhy ?? 'A person paused all automatic messages.'] : []),
    ...(!on.length ? ['No message is switched on.'] : []),
    ...(running && state.mode === 'DRAFT' && on.length ? ['Nexus writes drafts only: a person sends each one.'] : []),
    ...(running && state.mode === 'SEND' ? on.filter((rule) => rule.alone && !rule.alone.yes).map((rule) => `“${rule.name}” makes drafts: ${rule.mode === 'DRAFT' ? 'it is set to “Drafts first”.' : 'no owner said yes to it as it stands now.'}`) : []),
    ...(state.shut?.length ? [`Answers from Nexus are off for ${state.shut.join(', ')}: there every message stays a draft, and none can be sent. ${WHO_OPENS}`] : []),
    ...(state.mode === 'SEND' && state.today && state.today.sent >= state.today.most ? [`${state.today.most} messages went by themselves today: that is the limit of the day.`] : []),
    ...on.filter((rule) => !rule.products && !rule.twoSizes).map((rule) => `“${rule.name}” is about no product now.`),
  ]
}

/** One line of the log without the buyer: the chat and the order say who it is. */
export const runOut = (run: RunView) => ({
  id: run.id, message: run.rule, state: run.words, order: run.orderNumber, orderId: run.orderId, chatId: run.threadId, channel: run.channel, market: run.marketplace, product: run.product, at: run.at,
  ...(run.lastMoment && (run.state === 'PLANNED' || run.state === 'DRAFT') ? { sendBefore: run.lastMoment } : {}), ...(run.reason ? { why: run.reason } : {}), ...(run.alone ? { byItself: true } : {}),
  ...(run.answer ? { answer: run.answer === 'RIGHT' ? 'the size is right' : run.answer === 'OTHER' ? `wants ${run.answerSize ?? 'another size'}` : 'not clear: read the chat (buyer-chat)' } : {}),
})

export const generalTexts = (rule: Pick<EngineRule, 'texts'>): Partial<Record<MessageLanguage, string>> => {
  const texts = rule.texts.find((row) => row.level === 'ALL')?.texts ?? {}
  return Object.fromEntries(MESSAGE_LANGUAGES.flatMap((language) => (texts[language]?.text ? [[language, texts[language]!.text]] : [])))
}
/** One message for the answer of automatic-messages. */
export function messageOut(rule: RuleView, stored: EngineRule, numbers: RuleNumbers, state: AutomationView['state'], goesOut: (channel: string) => boolean) {
  const resting = state.mode === 'OFF' || !!state.pausedAt
  return {
    id: rule.id, kind: rule.kind, name: rule.name, on: rule.isOn,
    now: !rule.isOn ? 'off' : resting ? 'on, but all automatic messages are off or paused' : rule.alone?.yes ? `goes to buyers by itself since ${rule.alone.at}` : 'writes drafts, a person sends them',
    channels: rule.channels.map((channel) => ({ channel, answersGoOut: goesOut(channel) })), notAllowedOn: RULE_CHANNELS.flatMap((channel) => (RULE_FORBIDS[rule.kind][channel] ? [{ channel, why: RULE_FORBIDS[rule.kind][channel]! }] : [])),
    about: rule.covers ?? [], productLines: rule.products ?? 0, when: whenWords(rule), ...(waitWords(rule) ? { parcel: waitWords(rule) } : {}),
    last30days: { ...numbers, ...(rule.numbers.changed === null ? {} : { tookAnotherSize: rule.numbers.changed }) }, ...(rule.returns ? { wrongSizeReturnsPercent: rule.returns } : {}),
    generalText: generalTexts(stored), ...(rule.missing ? { missingTexts: `${rule.missing} (products × languages without words: those buyers get nothing)` } : {}), settings: settingsOut(settingsIn(stored)),
  }
}

// ── Before → after, for a person ────────────────────────────────────

const yesNo = (value: boolean) => (value ? 'yes' : 'no')
const listed = (values: readonly string[], none: string) => (values.length ? values.join(', ') : none)
/** "Outerwear, 3 products": what a message is about. */
export const aboutWords = (settings: Pick<Settings, 'scope' | 'twoSizes'>, lines: readonly Line[]): string =>
  listed([...coversOf(settings, lines), ...(settings.twoSizes ? ['orders with two sizes of one product'] : []), ...(settings.scope.never.length ? [`never ${settings.scope.never.length} ${settings.scope.never.length === 1 ? 'product' : 'products'}`] : [])], 'no product')

/** The lines of a change of settings, in the words of the page; only what differs. */
export function settingsChanges(before: Settings, after: Settings, lines: readonly Line[]): Record<string, { from: string; to: string }> {
  const row = (rule: Settings): Record<string, string> => ({
    'Switched on': yesNo(rule.isOn), Name: rule.name, Channels: listed(rule.channels.map(channelName), 'none'), Countries: listed(rule.markets, 'all'), Products: aboutWords(rule, lines), 'Goes after': rule.delayMinutes ? span(rule.delayMinutes) : 'at once',
    'Parcel waits until': rule.waitHours === null ? 'it does not wait' : `${rule.waitHours} hours before ship-by`, 'No answer': rule.onSilence === 'SHIP' ? 'ships as ordered' : 'a person looks', 'Not asked': listed(rule.skipWhen.map((one) => (one === 'COMPANY' ? 'companies' : 'who bought this size before')), 'nobody'),
    Hours: `${rule.sendFrom}:00 to ${rule.sendTo}:00`, 'Drafts a day': String(rule.dailyCap), 'Always drafts first': yesNo(rule.mode === 'DRAFT'),
  })
  const [from, to] = [row(before), row(after)]
  const changes = Object.fromEntries(Object.keys(to).filter((key) => from[key] !== to[key]).map((key) => [key, { from: from[key], to: to[key] }]))
  // The words of the products can be the same while the list is another one ("3 products").
  if (!changes.Products && JSON.stringify(before.scope) !== JSON.stringify(after.scope)) changes.Products = { from: from.Products, to: `${to.Products} (other ones)` }
  return changes
}
type Stored = { texts: SavedTexts; never: boolean }
export const textChanges = (place: Pick<Place, 'words'>, before: Stored | null, after: Stored): Record<string, { from: string; to: string }> => Object.fromEntries([
  ...MESSAGE_LANGUAGES.filter((language) => (before?.texts[language]?.text ?? '') !== (after.texts[language]?.text ?? '')).map((language) => [`Text for ${place.words}, ${languageName(language)}`, { from: before?.texts[language]?.text ?? '(none)', to: after.texts[language]?.text ?? '(none)' }]),
  ...((before?.never ?? false) !== after.never ? [[`Never about ${place.words}`, { from: yesNo(before?.never ?? false), to: yesNo(after.never) }]] : []),
])

// ── Drafts without the buyer ────────────────────────────────────────

export interface PlainDraft { draftId: string; order: string; orderId: string; chatId: string | null; text: string; textEn: string | null }
/** The words of these drafts without the person they are for. Keyed by the line of the log. */
export async function plainDrafts(runIds: readonly string[]): Promise<Map<string, PlainDraft>> {
  const runs = await prisma.messageRuleRun.findMany({
    where: { id: { in: [...runIds] } },
    select: {
      id: true, orderId: true, threadId: true, order: { select: { channelOrderId: true, customerName: true, shippingAddress: true, shippingAddressOverride: true } }, thread: { select: { buyerName: true, replyTo: true } },
      messages: { where: { deletedAt: null }, orderBy: { createdAt: 'desc' }, take: 1, select: { body: true, bodyEn: true } },
    },
  })
  return new Map(runs.flatMap((run) => {
    const message = run.messages[0]
    if (!message) return []
    const person = personOf(run.thread ?? { buyerName: null, replyTo: null }, run.order)
    const clean = (text: string) => withoutPerson(text, person)
    return [[run.id, { draftId: run.id, order: run.order.channelOrderId, orderId: run.orderId, chatId: run.threadId, text: clean(message.body), textEn: message.bodyEn === null ? null : clean(message.bodyEn) }] as const]
  }))
}
