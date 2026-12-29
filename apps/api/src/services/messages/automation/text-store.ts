/**
 * Messages › Automatic — "Texts per product": the table of states, the texts of one line at every level, saving them, and
 * filling the languages that are missing. The words themselves are chosen by rule-text.ts; here they are read and stored.
 *
 *   Saving is per language: only what the window sends changes, so two people in two languages do not undo each other. A
 *   text keeps the hash of the words it was translated from; when those change, the page says Old.
 */
import { MESSAGE_LANGUAGES, languageName, type MessageLanguage } from '@nexus/shared/message-language'
import type { Prisma } from '@prisma/client'
import { PARTS_OF_KIND, type RuleKind, type SavedText, type SavedTexts, type TextLevel, type TextsRow, type TextsView, type TextWindowView } from '@nexus/shared/messages'
import prisma from '../../../db.js'
import { lineProducts, productOf } from '../../supply/inbound-line-product.js'
import { ask, quoted, words } from '../message-ai.service.js'
import { readPeople } from '../people.js'
import { MessageRefusal, refuse } from '../refusal.js'
import { kindOfNew } from './defaults.js'
import { mustNotFreeMore } from './goes-away.js'
import { lineInScope, linesOfKind, readLines, typeName, wrongSizeReturns, type Line } from './lines.js'
import { previewOrders } from './preview.js'
import { cellState, hashOf, isOld, LEVELS, partsOf, rowsFor, textFor, type TextRow, type TextTarget } from './rule-text.js'
import { createRuleIn, readRule, readRules, saveRule, saveRuleIn, stopOff, type EngineRule } from './rule-store.js'
import { stampOf as wholeStampOf } from './send-yes.js'

const MAX_TEXT = 2_000
const ROW_LIMIT = 400
const DAY = 86_400_000
const isLanguage = (value: unknown): value is MessageLanguage => MESSAGE_LANGUAGES.includes(value as MessageLanguage)

async function mustRead(ruleId: string): Promise<EngineRule> {
  return (await readRule(ruleId)) ?? refuse('NOT_FOUND', 'This message is not here any more.')
}
const targetOf = (line: Pick<Line, 'id' | 'familyId' | 'type'>): TextTarget => ({ productId: null, lineId: line.id, familyId: line.familyId, type: line.type })

interface LineNumbers { sent: number; changed: number }
/** Sent in 30 days per line, and how many of those buyers took another size. */
async function numbersPerLine(ruleId: string, now: Date): Promise<Map<string, LineNumbers>> {
  const out = new Map<string, LineNumbers>()
  if (kindOfNew(ruleId)) return out
  const runs = await prisma.messageRuleRun.findMany({ where: { ruleId, orderItemId: { not: null }, messages: { some: { status: 'SENT', sentAt: { gte: new Date(now.getTime() - 30 * DAY) } } } }, select: { orderItemId: true, answer: true, confirmedBy: true } })
  const items = await prisma.orderItem.findMany({ where: { id: { in: runs.map((r) => r.orderItemId!) } }, select: { id: true, product: { select: { id: true, parentId: true } } } })
  const lineOf = new Map(items.flatMap((i) => (i.product ? [[i.id, i.product.parentId ?? i.product.id] as const] : [])))
  for (const run of runs) {
    const line = lineOf.get(run.orderItemId!)
    if (!line) continue
    const row = out.get(line) ?? { sent: 0, changed: 0 }
    row.sent++
    if (run.answer === 'OTHER' && run.confirmedBy) row.changed++
    out.set(line, row)
  }
  return out
}

const statesOf = (rows: readonly TextRow[], target: TextTarget) => Object.fromEntries(MESSAGE_LANGUAGES.map((l) => [l, cellState(rows, target, l)])) as TextsRow['states']
const generalRow = (texts: readonly TextRow[]): TextsRow => ({ level: 'ALL', targetId: '', name: 'General text', sub: 'Products without own text', type: null, familyId: null, image: null, states: generalStates(texts), sent: null, never: false })
/** The general text is its own: "Own", not "General". */
const generalStates = (texts: readonly TextRow[]) => Object.fromEntries(MESSAGE_LANGUAGES.map((l) => { const state = cellState(texts, { productId: null, lineId: null, familyId: null, type: null }, l); return [l, state === 'GENERAL' ? 'OWN' : state] })) as TextsRow['states']
export const isTodo = (row: Pick<TextsRow, 'states' | 'never'>) => !row.never && Object.values(row.states).some((state) => state === 'MISSING' || state === 'OLD')

export async function readTextsTable(ruleId: string, now = new Date()): Promise<TextsView> {
  const rule = await mustRead(ruleId)
  const [all, numbers] = await Promise.all([readLines(), numbersPerLine(ruleId, now)])
  const lines = linesOfKind(all, rule.kind)
  const own = new Set(rule.texts.filter((t) => t.level === 'LINE').map((t) => t.targetId))
  // The ones a rule is about first, then those with own words, then by name.
  const rank = (line: Line) => (lineInScope(rule.scope, line) || rule.scope.never.includes(line.id) ? 0 : own.has(line.id) ? 1 : 2)
  const shown = [...lines].sort((a, b) => rank(a) - rank(b)).slice(0, ROW_LIMIT)
  const images = await lineProducts(shown.map((line) => line.id))
  const rows: TextsRow[] = [generalRow(rule.texts), ...shown.map((line): TextsRow => {
    const states = statesOf(rule.texts, targetOf(line))
    return { level: 'LINE', targetId: line.id, name: line.name, sub: [line.sku, line.type && typeName(line.type)].filter(Boolean).join(' · '), type: line.type, familyId: line.familyId, image: productOf(images, line.id).thumbnailUrl, states, sent: numbers.get(line.id)?.sent ?? 0, never: rule.scope.never.includes(line.id) || Object.values(states).includes('NEVER') }
  })]
  return { ruleId, kind: rule.kind, rows, todo: rows.filter(isTodo).length, more: Math.max(0, lines.length - ROW_LIMIT) }
}

/** The stamp of a stored text row: another one now = somebody changed it since the window opened. */
const stampOf = (texts: SavedTexts | undefined, never = false) => hashOf(`${never}|${MESSAGE_LANGUAGES.map((l) => texts?.[l]?.text ?? '').join('|')}`)

export async function readTextWindow(ruleId: string, level: string, targetId: string, now = new Date()): Promise<TextWindowView> {
  const rule = await mustRead(ruleId)
  const line = level === 'LINE' ? (await readLines()).find((l) => l.id === targetId) : null
  if (level !== 'ALL' && !line) return refuse('NOT_FOUND', 'This product is not here any more.')
  const [stored, people, orders, image, numbers, returns] = await Promise.all([
    prisma.messageRuleText.findMany({ where: { ruleId }, select: { level: true, targetId: true, updatedAt: true, updatedBy: true } }), readPeople(), previewOrders(rule, line ?? null), line ? lineProducts([line.id]) : null,
    line ? numbersPerLine(ruleId, now) : null, line && rule.kind === 'SIZE_CHECK' ? wrongSizeReturns(kindOfNew(ruleId) ? null : ruleId, { all: false, types: [], familyIds: [], lineIds: [line.id], productIds: [], never: [] }, now) : { before: null, after: null },
  ])
  const mine = numbers?.get(line?.id ?? '') ?? { sent: 0, changed: 0 }
  const at = (of: TextLevel, id: string, name: string) => {
    const row = rule.texts.find((t) => t.level === of && t.targetId === id)
    const meta = stored.find((t) => t.level === of && t.targetId === id)
    return { level: of, targetId: id, name, texts: row?.texts ?? {}, never: row?.never ?? false, old: MESSAGE_LANGUAGES.filter((l) => !!row && isOld(row.texts, l)), changedAt: meta?.updatedAt.toISOString() ?? null, changedBy: people.people.find((p) => p.id === meta?.updatedBy)?.name ?? null, version: stampOf(row?.texts, row?.never) }
  }
  const general = generalRow(rule.texts)
  const states = line ? statesOf(rule.texts, targetOf(line)) : general.states
  return {
    row: line ? { level: 'LINE', targetId: line.id, name: line.name, sub: [line.sku, line.type && typeName(line.type)].filter(Boolean).join(' · '), type: line.type, familyId: line.familyId, image: productOf(image!, line.id).thumbnailUrl, states, sent: mine.sent, never: Object.values(states).includes('NEVER') } : general,
    levels: line ? [at('LINE', line.id, 'This product'), ...(line.familyId && line.family ? [at('FAMILY', line.familyId, `Family ${line.family}`)] : []), ...(line.type ? [at('TYPE', line.type, `All ${typeName(line.type).toLowerCase()}`)] : []), at('ALL', '', 'General text')] : [at('ALL', '', 'General text')],
    orders, numbers: { sent: mine.sent, changed: line && rule.kind === 'SIZE_CHECK' ? mine.changed : null, ...returns },
  }
}

// ── Saving ──────────────────────────────────────────────────────────

/** Where a text of this level stands: the language the others were translated from. */
const sourceOf = (texts: SavedTexts, language: MessageLanguage): MessageLanguage | null => {
  const from = texts[language]?.from
  const others = MESSAGE_LANGUAGES.filter((l) => l !== language && texts[l]?.text)
  return others.find((l) => hashOf(texts[l]!.text) === from) ?? others[0] ?? null
}
/** The stored texts with the window's changes in them. PURE, so the rules of "Old" can be tested alone. */
export function changedTexts(before: SavedTexts, input: unknown, now: Date): SavedTexts {
  const changes = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>
  const after: SavedTexts = { ...before }
  const at = now.toISOString()
  const touched: { language: MessageLanguage; by: 'AI' | 'PERSON'; from: MessageLanguage | null }[] = []
  for (const language of MESSAGE_LANGUAGES) {
    if (!(language in changes)) continue
    const change = changes[language] as { text?: unknown; by?: unknown; fromLanguage?: unknown; seen?: unknown } | null
    const text = typeof change?.text === 'string' ? change.text.replace(/\r\n?/g, '\n').trim() : ''
    if (!text) { delete after[language]; continue }
    if (before[language]?.text === text && !change!.seen) continue
    touched.push({ language, by: change!.by === 'AI' ? 'AI' : 'PERSON', from: isLanguage(change!.fromLanguage) ? change!.fromLanguage : null })
    after[language] = { ...before[language], text, at }
  }
  // Second, when all new words stand: a text translated in this window takes the hash of the words beside it.
  for (const { language, by, from } of touched) {
    const source = from ?? (before[language]?.from ? sourceOf(before, language) : null)
    after[language] = { text: after[language]!.text, by, at, ...(source && after[source] ? { from: hashOf(after[source]!.text) } : {}) }
  }
  return after
}

function mustFit(kind: RuleKind, texts: SavedTexts): void {
  for (const [language, saved] of Object.entries(texts) as [MessageLanguage, SavedText][]) {
    if (saved.text.length > MAX_TEXT) refuse('CHECK', `The ${languageName(language)} text is too long: ${MAX_TEXT.toLocaleString('en-GB')} signs is the most.`)
    const wrong = partsOf(saved.text).find((part) => !(PARTS_OF_KIND[kind] as readonly string[]).includes(part))
    if (wrong) refuse('CHECK', `Nexus cannot fill {${wrong}} in this message. Take it out of the ${languageName(language)} text.`)
  }
}

/** Saves the texts of one place. The first save of a message nobody changed stores the message itself (still off). */
export async function saveTexts(ruleId: string, input: Record<string, unknown>, actor: string, now = new Date()): Promise<{ ruleId: string }> {
  const level = LEVELS.find((l) => l === input.level) ?? refuse('BAD_INPUT')
  const targetId = level === 'ALL' ? '' : typeof input.targetId === 'string' && input.targetId && input.targetId.length < 200 ? input.targetId : refuse('BAD_INPUT')
  const id = kindOfNew(ruleId) ? await saveRule(ruleId, {}, actor) : ruleId
  const { kind } = await mustRead(id)
  if (level === 'LINE' && !(await prisma.product.findFirst({ where: { id: targetId, deletedAt: null }, select: { id: true } }))) refuse('NOT_FOUND', 'This product is not here any more.')
  await prisma.$transaction((tx) => saveTextsIn(tx, { id, kind }, { ...input, level, targetId }, actor, now))
  return { ruleId: id }
}

export interface PlaceChange { level: TextLevel; targetId: string; /** Language → new words; null = take them away. A language that is not named stays. */ texts?: unknown; never?: unknown; version?: unknown }
/** The words of one place after a change; refuses what the save would refuse. PURE. */
export function plannedTexts(kind: RuleKind, stored: { texts: SavedTexts; never: boolean } | null, change: PlaceChange, now: Date): { texts: SavedTexts; never: boolean } {
  const texts = changedTexts(stored?.texts ?? {}, change.texts, now)
  mustFit(kind, texts)
  const never = typeof change.never === 'boolean' ? change.never : stored?.never ?? false
  if (change.level === 'ALL' && never) refuse('BAD_INPUT', 'Switch the message off instead.')
  if (change.level === 'ALL' && !Object.keys(texts).length) refuse('CHECK', 'The general text needs at least one language.')
  return { texts, never }
}
/** One place in the transaction of the caller. */
async function saveTextsIn(tx: Prisma.TransactionClient, rule: { id: string; kind: RuleKind }, change: PlaceChange, actor: string, now: Date): Promise<void> {
  const { id } = rule
  const { level, targetId } = change
  // The rule's row: two windows that save the same place stand in line.
  await tx.$queryRaw`SELECT id FROM "MessageRule" WHERE id = ${id} FOR NO KEY UPDATE`
  const row = await tx.messageRuleText.findFirst({ where: { ruleId: id, level, targetId } })
  const before = (row?.texts ?? {}) as SavedTexts
  if (typeof change.version === 'string' && change.version !== stampOf(before, row?.never)) refuse('VERSION')
  const { texts, never } = plannedTexts(rule.kind, row && { texts: before, never: row.never }, change, now)
  if (!Object.keys(texts).length && !never) { if (row) await tx.messageRuleText.delete({ where: { id: row.id } }) }
  else if (row) await tx.messageRuleText.update({ where: { id: row.id }, data: { texts: texts as never, never, updatedBy: actor } })
  else await tx.messageRuleText.create({ data: { ruleId: id, level, targetId, texts: texts as never, never, updatedBy: actor } })
  // An owner said yes to other words: with new ones it makes drafts until the next yes.
  if (stampOf(texts, never) !== stampOf(before, row?.never)) await tx.messageRule.updateMany({ where: { id, sendYesAt: { not: null } }, data: { sendYesAt: null } })
  await tx.auditLog.create({ data: { userId: actor, entityType: 'MessageRule', entityId: id, action: 'message-rule.text', before: { level, targetId, texts: before, never: row?.never ?? false } as never, after: { level, targetId, texts, never } as never } })
}

/**
 * The settings and the texts of one message in ONE transaction: all of it, or nothing. `which.stamp` is the message as it was read
 * (send-yes.ts, `stampOf`): another one now = somebody changed it since. `which.kind` makes a new message.
 */
export async function saveWhole(which: { id: string; stamp: string } | { kind: RuleKind }, input: { settings: Record<string, unknown>; places: readonly PlaceChange[]; /** So many parcels may ship when it is switched off (goes-away.ts). */ atMost?: number }, actor: string, now = new Date()): Promise<string> {
  const saved = await prisma.$transaction(async (tx) => {
    let id: string, off = false
    let kind: RuleKind
    if ('kind' in which) { kind = which.kind; id = await createRuleIn(tx, { ...input.settings, kind }, actor) }
    else {
      await tx.$queryRaw`SELECT id FROM "MessageRule" WHERE id = ${which.id} FOR UPDATE`
      const rule = (await readRules(tx)).find((r) => r.id === which.id) ?? refuse('VERSION')
      if (wholeStampOf(rule) !== which.stamp) refuse('VERSION')
      kind = rule.kind
      // Only texts: the settings and their version stay, unless Nexus has to write its own message first.
      if (Object.keys(input.settings).length || kindOfNew(which.id)) ({ id, off } = await saveRuleIn(tx, which.id, { ...input.settings, version: rule.version }, actor))
      else id = which.id
    }
    for (const place of input.places) await saveTextsIn(tx, { id, kind }, place, actor, now)
    if (off) await mustNotFreeMore(tx, id, input.atMost)
    return { id, off }
  })
  if (saved.off) await stopOff(saved.id, actor)
  return saved.id
}

// ── Written by a model, read by a person ────────────────────────────

/** A part must come back as it went: "{size}" goes as "[size]", which the prompt keeps. */
const away = (text: string) => text.replace(/\{([a-z][a-z ]{1,30})\}/gi, '[$1]')
const back = (text: string) => text.replace(/\[([a-z][a-z ]{1,30})\]/gi, '{$1}')
const sameParts = (a: string, b: string) => partsOf(a).sort().join() === partsOf(b).sort().join()

/** One pattern text into another language; `entityId` = the message or the saved answer it belongs to (for the use log). */
export async function translateText(entityId: string, text: string, from: MessageLanguage, to: MessageLanguage, entityType = 'MessageRule'): Promise<string> {
  if (!text.trim() || text.length > MAX_TEXT) refuse('BAD_INPUT', 'Write the text first.')
  const prompt = [
    `Translate this message of a shop to its buyer from ${languageName(from)} into ${languageName(to)}. It is a pattern: the words in square brackets, for example [size], are filled in later.`,
    'Keep every word in square brackets exactly as it is, in English, and put it where it belongs in the sentence. Use the polite form of the language, short sentences and simple words. Keep the meaning and the line breaks. Add nothing: no link, no phone number, no offer.',
    'Answer with JSON: {"text": "the translation"}', quoted(away(text)),
  ].join('\n\n')
  return (await ask('message-translate', entityId, prompt, Math.min(4096, 1024 + text.length), (answer) => { const made = words(answer.text, text.length * 4 + 400); const whole = made && back(made); return whole && sameParts(whole, text) ? whole : null }, entityType)).value
}

/** A new version of one pattern text. It only comes back to the box; Save stays with the person. */
export async function rewriteText(entityId: string, input: { text: string; language: MessageLanguage; about: string; more?: string }, entityType = 'MessageRule'): Promise<{ text: string; by: string }> {
  if (!input.text.trim() || input.text.length > MAX_TEXT) refuse('BAD_INPUT', 'Write a few words first, in any language.')
  const parts = partsOf(input.text)
  const prompt = [
    `Write one short message of a shop to its buyer in ${languageName(input.language)}. ${input.about} Below stands how it reads now. Make it warmer and clearer, at most 80 words, polite form, short sentences. Keep every fact and add none.`,
    `${parts.length ? `Use these words in square brackets, each once, exactly as they are, where they belong: ${parts.map((part) => `[${part}]`).join(' ')}. ` : ''}Use no other brackets. ${input.more ?? ''}No link, no phone number, no e-mail, no offer, nothing about reviews. No signature.`,
    'Answer with JSON: {"text": "the message"}', quoted(away(input.text)),
  ].join('\n\n')
  const { value, by } = await ask('message-draft', entityId, prompt, 2048, (answer) => { const made = words(answer.text, MAX_TEXT); const whole = made && back(made); return whole && sameParts(whole, input.text) ? whole : null }, entityType)
  return { text: value, by }
}
/** "Write with Claude" in the window of an automatic message. */
export async function writeText(ruleId: string, input: Record<string, unknown>): Promise<{ text: string; by: string }> {
  const rule = await mustRead(ruleId)
  const language = isLanguage(input.language) ? input.language : refuse('BAD_INPUT')
  const general = (l: MessageLanguage) => { const found = textFor(rule.texts, { productId: null, lineId: null, familyId: null, type: null }, l); return found && found !== 'NEVER' ? found.text : '' }
  const text = (typeof input.text === 'string' ? input.text.trim() : '') || general(language) || general('en')
  const about = { SIZE_CHECK: 'It asks if the ordered size is right before the parcel leaves.', ADDRESS_CHECK: 'It asks for the part that is missing in the address.', ORDER_RECEIVED: 'It says that the order came in.', AFTER_DELIVERY: 'It asks if all is well after the parcel arrived.' }[rule.kind]
  const product = typeof input.product === 'string' ? input.product.replace(/[<>[\]{}]/g, '').slice(0, 200) : ''
  return rewriteText(ruleId, { text, language, about: product ? `${about} The product is: ${product}.` : about, more: rule.kind === 'SIZE_CHECK' ? 'Say that no answer is needed when the size is right. ' : '' })
}

const A_PRESS = 20
/** The places whose words are missing or old, each once: a general text fills many rows. PURE. */
export function gapsOf(texts: readonly TextRow[], lines: readonly Pick<Line, 'id' | 'familyId' | 'type'>[]): { level: string; targetId: string; from: MessageLanguage; to: MessageLanguage }[] {
  const out = new Map<string, { level: string; targetId: string; from: MessageLanguage; to: MessageLanguage }>()
  for (const target of [{ productId: null, lineId: null, familyId: null, type: null }, ...lines.map(targetOf)]) {
    for (const to of MESSAGE_LANGUAGES) {
      const state = cellState(texts, target, to)
      if (state !== 'MISSING' && state !== 'OLD') continue
      const row = rowsFor(texts, target).find((r) => (state === 'OLD' ? isOld(r.texts, to) : MESSAGE_LANGUAGES.some((l) => r.texts[l]?.text)))
      if (!row) continue
      const from = sourceOf(row.texts, to)
      if (from) out.set(`${row.level}|${row.targetId}|${to}`, { level: row.level, targetId: row.targetId, from, to })
    }
  }
  return [...out.values()]
}
/** Fills missing and old languages, at most 20 at a press. Each one is saved as "written by the AI"; nothing is sent. */
export async function translateGaps(ruleId: string, actor: string): Promise<{ ruleId: string; done: number; left: number }> {
  let id = ruleId
  const rule = await mustRead(ruleId)
  const gaps = gapsOf(rule.texts, linesOfKind(await readLines(), rule.kind).filter((line) => !rule.scope.never.includes(line.id)))
  let done = 0
  for (const gap of gaps.slice(0, A_PRESS)) {
    const source = rule.texts.find((t) => t.level === gap.level && t.targetId === gap.targetId)?.texts[gap.from]
    if (!source) continue
    try {
      const text = await translateText(id, source.text, gap.from, gap.to)
      id = (await saveTexts(id, { level: gap.level, targetId: gap.targetId, texts: { [gap.to]: { text, by: 'AI', fromLanguage: gap.from, seen: true } } }, actor)).ruleId
      done++
    } catch (error) {
      // The first one says why (switched off, budget); later ones keep what is done.
      if (!done || !(error instanceof MessageRefusal)) throw error
      break
    }
  }
  return { ruleId: id, done, left: gaps.length - done }
}
