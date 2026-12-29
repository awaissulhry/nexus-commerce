/**
 * Messages › Automatic — the words of the page: the state on top, the cells of the rules, one line of the log, and which
 * words a product window shows. Pure; the numbers and states come from the server.
 */
import { languageName, MESSAGE_LANGUAGES, type MessageLanguage } from '@nexus/shared/message-language'
import { RULE_CHANNELS, RULE_FORBIDS, channelName, type AutomationMode, type AutomationView, type MessageChannel, type RuleInput, type RuleKind, type RuleView, type RunView, type SavedTexts, type SendAsk, type TextLevel, type TextsRow, type TextWindowView } from '@nexus/shared/messages'
import { clockAt, momentWords, rowTime } from '../../_lib/timeWords'

export const LANGUAGES = MESSAGE_LANGUAGES
export const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString('en-GB')} ${n === 1 ? one : many}`

// ── The state on top ────────────────────────────────────────────────

export function stateWords(state: AutomationView['state']): { title: string; words: string; look: 'off' | 'paused' | 'on' } {
  if (state.mode === 'OFF') return { title: 'Off', words: 'Nothing goes to buyers. No parcel waits.', look: 'off' }
  if (state.pausedAt && state.pausedWhy) return { title: 'Nexus paused itself', words: `${state.pausedWhy} Look at the red lines below.`, look: 'paused' }
  if (state.pausedAt) return { title: 'Paused', words: `Nothing is written. Waiting parcels ship as ordered.${state.pausedBy ? ` By ${state.pausedBy}.` : ''}`, look: 'paused' }
  if (state.mode === 'DRAFT') return { title: 'On · writes drafts first', words: 'A message goes out only after your yes.', look: 'on' }
  return { title: 'On · sends by itself', words: state.today ? `Today ${state.today.sent} of at most ${state.today.most}. You see each one in the list below.` : 'You see every message in the list below.', look: 'on' }
}
/** What stands under the bar when something keeps the messages here; null = nothing does. */
export function holdWords(state: AutomationView['state']): { title: string; words: string; settings: boolean } | null {
  if (state.mode === 'OFF') return state.asleep ? { title: 'Automatic messages are off.', words: `Somebody chose “${MODE_WORDS[state.asleep]}” before, but it never ran. Choose it again to start.`, settings: false } : null
  if (state.pausedAt) return null
  if (state.engineHeld) return { title: 'Nothing is planned now.', words: state.engineHeld, settings: false }
  const shut = state.shut ?? []
  if (!shut.length) return null
  const names = shut.length === 1 ? shut[0] : `${shut.slice(0, -1).join(', ')} and ${shut[shut.length - 1]}`
  return { title: `Answers from Nexus are off for ${names}.`, words: `Nexus writes drafts there, but they cannot go to the buyer. Switch ${shut.length === 1 ? 'it' : 'them'} on first.`, settings: true }
}
/** Why this person cannot choose "Sends by itself"; null = the window opens. */
export const ownerHeld = (state: AutomationView['state']): string | null => state.sendHeld ?? (state.isOwner === false ? 'Only an owner can let messages go by themselves.' : null)
export const MODE_WORDS: Record<AutomationMode, string> = { OFF: 'Off', DRAFT: 'Drafts first', SEND: 'Sends by itself' }

// ── Before "Sends by itself" ────────────────────────────────────────

/** Ticked when the window opens: only what goes by itself already. A new one is a person's own tick. */
export const startTicks = (ask: SendAsk): Set<string> => new Set(ask.kinds.filter((kind) => kind.yes && !kind.held).map((kind) => kind.id))
/** Why the yes cannot be pressed; null = it can. */
export function yesHeld(ask: SendAsk | null, ticked: ReadonlySet<string>): string | null {
  if (!ask) return 'The messages are being read.'
  if (ask.held) return ask.held
  return ask.kinds.some((kind) => ticked.has(kind.id) && !kind.held) ? null : 'Tick at least one message first.'
}
export const mostChoices = (now: number, mostEver: number): { value: string; label: string }[] => [...new Set([1, 5, 10, 20, 50, 100, mostEver, now])].filter((n) => n <= mostEver).sort((a, b) => a - b).map((n) => ({ value: String(n), label: String(n) }))
/** What Nexus keeps to, whatever is ticked. Each line stands in the code of the server (services/messages/automation: locks, send-alone, gate). */
export const promises = (ask: Pick<SendAsk, 'waiting' | 'refusals'>): string[] => [
  `Only for orders that come in after your yes.${ask.waiting ? ` The ${ask.waiting === 1 ? 'draft of today stays a draft' : `${ask.waiting} drafts of today stay drafts`}: you send ${ask.waiting === 1 ? 'it' : 'them'}.` : ''}`,
  'One order gets one message by itself, never two.',
  'Never at night: nothing goes between 22:00 and 7:00 on the buyer’s clock.',
  'Nothing goes to a buyer who wrote to you, or who wants no messages. There you answer.',
  'An Amazon order that Amazon ships never gets a question.',
  'Each message waits 10 seconds. “Pause all” stops at once what has not left yet.',
  `When ${ask.refusals} messages of one day do not go, Nexus stops by itself and rings the bell.`,
  'When somebody changes a message or its words, it writes drafts again, until an owner says yes once more.',
]

const percent = (part: number, whole: number): string | null => (whole > 0 ? `${Math.round((part / whole) * 100)} %` : null)
export interface PageNumber { label: string; value: string; more: string | null; before?: string | null }
/** Four numbers; one that says nothing yet is "Not known yet", never 0. */
export function pageNumbers(rules: readonly RuleView[]): PageNumber[] {
  const sent = rules.reduce((n, r) => n + r.numbers.sent, 0)
  const answered = rules.reduce((n, r) => n + r.numbers.answered, 0)
  const size = rules.filter((r) => r.kind === 'SIZE_CHECK')
  const asked = size.reduce((n, r) => n + r.numbers.sent, 0)
  const changed = size.reduce((n, r) => n + (r.numbers.changed ?? 0), 0)
  const returns = size[0]?.returns
  return [
    { label: 'Asked, 30 days', value: sent.toLocaleString('en-GB'), more: null },
    { label: 'Answered', value: answered.toLocaleString('en-GB'), more: percent(answered, sent) },
    { label: 'Size changed', value: changed.toLocaleString('en-GB'), more: percent(changed, asked) },
    { label: 'Wrong-size returns', value: returns?.after != null ? `${returns.after} %` : 'Not known yet', more: null, before: returns?.before != null ? `${returns.before} %` : null },
  ]
}

// ── The rules ───────────────────────────────────────────────────────

const ABOUT: Record<RuleKind, string> = { SIZE_CHECK: 'Asks: is this the right size?', ADDRESS_CHECK: 'Asks for what is missing', ORDER_RECEIVED: 'Says that the order came in', AFTER_DELIVERY: 'Finds a problem early' }
export const ASK_WORDS: Record<RuleKind, string> = { SIZE_CHECK: 'Is the size right?', ADDRESS_CHECK: 'What is missing in the address?', ORDER_RECEIVED: 'We have your order', AFTER_DELIVERY: 'Is all well?' }
export const WHEN_WORDS: Record<RuleKind, string> = { SIZE_CHECK: 'an order is paid', ADDRESS_CHECK: 'an address is not complete', ORDER_RECEIVED: 'an order is paid', AFTER_DELIVERY: 'a parcel is delivered' }
export const waits = (kind: RuleKind) => kind === 'SIZE_CHECK' || kind === 'ADDRESS_CHECK'

/** "15 min", "3 days". */
export function delayWords(minutes: number): string {
  if (minutes === 0) return 'at once'
  if (minutes < 60) return `${minutes} min later`
  if (minutes < 24 * 60) return `${plural(Math.round(minutes / 60), 'hour')} later`
  return `${plural(Math.round(minutes / 1440), 'day')} later`
}
export interface TwoLine { a: string; b: string }
export interface ChannelState { channel: string; name: string; state: 'yes' | 'off' | 'no'; why: string | null }
export interface RuleCells { what: string; when: TwoLine; products: TwoLine; channels: ChannelState[]; channelNote: string; wait: TwoLine; result: TwoLine | null; returns: { before: string; after: string } | null }
export function channelsOf(rule: Pick<RuleView, 'kind' | 'channels'>): ChannelState[] {
  return RULE_CHANNELS.map((channel) => {
    const why = RULE_FORBIDS[rule.kind][channel as MessageChannel] ?? null
    return { channel, name: channelName(channel), state: why ? 'no' : rule.channels.includes(channel) ? 'yes' : 'off', why }
  })
}
export function ruleCells(rule: RuleView): RuleCells {
  const two = rule.kind === 'SIZE_CHECK' && rule.twoSizes
  const covers = rule.covers ?? []
  const count = rule.products ?? 0
  const delivered = rule.kind === 'AFTER_DELIVERY'
  const { sent, answered, changed } = rule.numbers
  const before = rule.returns?.before
  const after = rule.returns?.after
  return {
    what: rule.alone ? (rule.alone.yes ? 'Goes by itself' : rule.alone.words) : ABOUT[rule.kind],
    when: rule.kind === 'ADDRESS_CHECK' ? { a: 'Address not complete', b: 'house number or phone' } : delivered ? { a: rule.delayMinutes ? `${delayWords(rule.delayMinutes).replace(' later', '')} after delivery` : 'Parcel is delivered', b: 'not if a problem is open' } : { a: 'Order is paid', b: two ? 'also 2 sizes of 1 product' : delayWords(rule.delayMinutes) },
    products: covers.length ? { a: covers.join(', '), b: plural(count, 'product') } : two ? { a: 'Only orders with 2 sizes', b: 'No product is picked' } : { a: 'No product is picked', b: 'Press Edit to pick some' },
    channels: channelsOf(rule),
    channelNote: rule.kind === 'SIZE_CHECK' ? 'Only orders we ship' : rule.kind === 'ADDRESS_CHECK' ? 'Only orders we ship' : 'Amazon forbids it',
    wait: rule.waitHours !== null && waits(rule.kind) ? { a: `${Math.max(2, rule.waitHours)} h before ship-by`, b: rule.onSilence === 'TELL_ME' ? 'then it tells you' : 'then ships as ordered' } : { a: 'It does not wait', b: delivered ? 'the parcel is there' : 'the parcel goes on' },
    result: sent === 0 ? null : rule.kind === 'SIZE_CHECK' ? { a: `${changed ?? 0} took another size`, b: `${answered} of ${sent} answered` } : { a: `${answered} answered`, b: `of ${sent} sent` },
    returns: rule.kind === 'SIZE_CHECK' && before != null && after != null ? { before: `${before} %`, after: `${after} %` } : null,
  }
}

// ── The log ─────────────────────────────────────────────────────────

/** The time beside the buyer: when it comes, until when it still makes sense, or when it went. */
export function runTime(run: RunView, now: Date): string {
  if (run.state === 'PLANNED') return run.at ? `Comes ${momentWords(run.at, now)}` : 'Comes soon'
  if (run.state === 'DRAFT') return run.lastMoment ? `until ${momentWords(run.lastMoment, now)}` : 'After your yes'
  if (!run.at) return ''
  const day = rowTime(run.at, now)
  return /^\d\d:\d\d$/.test(day) ? day : `${day} ${clockAt(run.at)}`
}
export type RunPress = 'send' | 'again' | 'stop' | 'open' | null
/** What the button of the line does. A message that is on its way has none: it cannot be taken back here. */
export function runPress(run: RunView): RunPress {
  if (run.state === 'PLANNED') return 'stop'
  // One that goes by itself can be stopped in its 10 seconds.
  if (run.state === 'DRAFT' && run.words === 'Goes out now' && run.alone) return 'stop'
  if (run.state === 'DRAFT') return run.words === 'Waits for you' ? 'send' : run.words === 'Goes out now' || run.words === 'Not sure it went out' ? 'open' : 'again'
  return run.threadId ? 'open' : null
}
export const runLine = (run: RunView): string => (run.state === 'SKIPPED' || run.state === 'REFUSED' ? run.reason ?? run.rule : `${[run.rule, run.product, run.alone ? 'by itself' : null].filter(Boolean).join(' · ')}${run.state === 'DRAFT' && run.reason ? `. ${run.reason}` : ''}`)

// ── The rule window ─────────────────────────────────────────────────

const KEYS: readonly (keyof RuleInput)[] = ['name', 'mode', 'channels', 'delayMinutes', 'scope', 'twoSizes', 'waitHours', 'onSilence', 'skipWhen', 'sendFrom', 'sendTo', 'dailyCap']
/** Only what the window changed: another person's change of another field is not undone. */
export function ruleChanges(before: RuleView, after: RuleView): RuleInput {
  return Object.fromEntries(KEYS.filter((key) => JSON.stringify(before[key]) !== JSON.stringify(after[key])).map((key) => [key, after[key]])) as RuleInput
}
/** The whole rule as it stands in the window, for the test run. */
export const testInput = (rule: RuleView): RuleInput => Object.fromEntries(KEYS.filter((key) => key !== 'name' && key !== 'mode').map((key) => [key, rule[key]])) as RuleInput
/** Why the rule cannot be saved like this; null = it can. */
export function ruleProblem(rule: RuleView): string | null {
  const { scope } = rule
  if (!rule.name.trim()) return 'Give the message a name.'
  if (rule.sendFrom >= rule.sendTo) return 'The first hour must be before the last hour.'
  if (!rule.channels.length) return 'Tick at least one channel.'
  if (!scope.all && !scope.types.length && !scope.familyIds.length && !scope.lineIds.length && !scope.productIds.length && !(rule.kind === 'SIZE_CHECK' && rule.twoSizes)) return 'Pick the products first.'
  return null
}

// ── The text window ─────────────────────────────────────────────────

/** What a person changed and did not save: level → language → the new words; null = the own words go. */
export interface Draft { text: string; by: 'AI' | 'PERSON'; fromLanguage: MessageLanguage | null; seen?: boolean }
export type Drafts = Partial<Record<TextLevel, Partial<Record<MessageLanguage, Draft | null>>>>
type Levels = TextWindowView['levels']

const ownText = (levels: Levels, drafts: Drafts, level: TextLevel, language: MessageLanguage): string | null => {
  const draft = drafts[level]?.[language]
  if (draft !== undefined) return draft?.text.trim() ? draft.text : null
  return levels.find((l) => l.level === level)?.texts[language]?.text ?? null
}
export interface Shown { text: string; level: TextLevel | null; own: boolean; old: boolean }
/** The words the box shows at a level: its own, else those it takes over from the next level up. */
export function shownText(levels: Levels, drafts: Drafts, level: TextLevel, language: MessageLanguage): Shown {
  const from = levels.findIndex((l) => l.level === level)
  for (const at of levels.slice(from)) {
    const text = ownText(levels, drafts, at.level, language)
    if (text) return { text, level: at.level, own: at.level === level, old: at.old.includes(language) && drafts[at.level]?.[language] === undefined }
  }
  return { text: '', level: null, own: false, old: false }
}
/** The level a language opens at: where its words stand now. */
export const startLevel = (levels: Levels, language: MessageLanguage): TextLevel => shownText(levels, {}, levels[0].level, language).level ?? levels[0].level
/** The language to translate from: Italian when it is there, else the first with words. */
export function sourceLanguage(levels: Levels, drafts: Drafts, level: TextLevel, but?: MessageLanguage): MessageLanguage | null {
  return LANGUAGES.find((l) => l !== but && shownText(levels, drafts, level, l).text) ?? null
}
export const hasDrafts = (drafts: Drafts): boolean => Object.values(drafts).some((languages) => languages && Object.keys(languages).length > 0)
/** One save per level that changed, with the version the window read. */
export function savesOf(levels: Levels, drafts: Drafts): { level: TextLevel; targetId: string; version: string; texts: Partial<Record<MessageLanguage, Draft | null>> }[] {
  return levels.flatMap((l) => { const texts = drafts[l.level]; return texts && Object.keys(texts).length ? [{ level: l.level, targetId: l.targetId, version: l.version, texts }] : [] })
}

export const isTodo = (row: Pick<TextsRow, 'states' | 'never'>): boolean => !row.never && Object.values(row.states).some((state) => state === 'MISSING' || state === 'OLD')
/** "2 languages are missing" for the row on a phone. */
export function missingWords(row: Pick<TextsRow, 'states'>): string {
  const missing = LANGUAGES.filter((l) => row.states[l] === 'MISSING').map(languageName)
  const old = LANGUAGES.filter((l) => row.states[l] === 'OLD').map(languageName)
  return [missing.length ? `Missing: ${missing.join(', ')}` : null, old.length ? `Old: ${old.join(', ')}` : null].filter(Boolean).join('. ') || 'All languages are there'
}
/** The languages of a saved answer that need a hand. */
export const gapsOfTexts = (texts: SavedTexts, old: readonly MessageLanguage[] = []): MessageLanguage[] => LANGUAGES.filter((l) => !texts[l]?.text || old.includes(l))
/** Puts "{size}" where the cursor stands, with a space when a word stands before it. */
export function putPart(text: string, at: number, part: string): { text: string; cursor: number } {
  const before = text.slice(0, at)
  const piece = `${before && !/[\s(]$/.test(before) ? ' ' : ''}{${part}}`
  return { text: before + piece + text.slice(at), cursor: at + piece.length }
}
