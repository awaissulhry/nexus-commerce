/**
 * Messages › Automatic — the rules, the big switch and "Pause all": reading them for the engine, changing them for a person.
 *
 * A rule nobody changed yet is not in the database; the page shows it from defaults.ts, and the first change writes it with
 * its general texts. Every change leaves the values before and after in the history, so "Go back" can put them back as a
 * new version. Switching something off is never only a flag: what is planned stops, the drafts nobody touched go, and the
 * parcels that waited for them ship as ordered (run-store.ts, stopRuns).
 */
import type { Prisma } from '@prisma/client'
import { RULE_CHANNELS, RULE_FORBIDS, RULE_KINDS, type MessageChannel, type RuleKind, type RuleScope, type SavedTexts } from '@nexus/shared/messages'
import prisma from '../../../db.js'
import { workspaceIdForQuery } from '../../../lib/workspace-context.js'
import { refuse } from '../refusal.js'
import type { RuleFacts } from './decide.js'
import { DEFAULT_RULES, DEFAULT_TEXTS, kindOfNew, NEW_PREFIX, type RuleSettings } from './defaults.js'
import { SENDS_BY_ITSELF, sendHeld } from './locks.js'
import { stopRuns } from './run-store.js'

type Tx = Prisma.TransactionClient
const list = (value: unknown): string[] => (Array.isArray(value) ? [...new Set(value.filter((v): v is string => typeof v === 'string' && v.length > 0 && v.length < 200))] : [])
export function readScope(value: unknown): RuleScope {
  const s = (value && typeof value === 'object' ? value : {}) as Record<string, unknown>
  return { all: s.all === true, types: list(s.types), familyIds: list(s.familyIds), lineIds: list(s.lineIds), productIds: list(s.productIds), never: list(s.never) }
}

export type StoredRule = Prisma.MessageRuleGetPayload<{ include: { texts: true } }>
export const settingsOf = (rule: Omit<StoredRule, 'texts'>): RuleSettings => ({
  kind: rule.kind as RuleKind, name: rule.name, isOn: rule.isOn, mode: rule.mode as RuleSettings['mode'], channels: rule.channels, markets: rule.markets, startsAt: rule.startsAt as RuleSettings['startsAt'], delayMinutes: rule.delayMinutes, scope: readScope(rule.scope), twoSizes: rule.twoSizes,
  waitHours: rule.waitHours, onSilence: rule.onSilence as RuleSettings['onSilence'], skipWhen: rule.skipWhen, sendFrom: rule.sendFrom, sendTo: rule.sendTo, dailyCap: rule.dailyCap,
})
export interface EngineRule extends RuleFacts { name: string; isOn: boolean; mode: string; dailyCap: number; onSilence: string; version: number }
const textRows = (texts: readonly { level: string; targetId: string; texts: unknown; never: boolean }[]) => texts.map((t) => ({ level: t.level, targetId: t.targetId, texts: (t.texts ?? {}) as SavedTexts, never: t.never }))
export const engineRule = (rule: StoredRule): EngineRule => ({ ...settingsOf(rule), id: rule.id, version: rule.version, texts: textRows(rule.texts) })
/** The rule behind an id, also one that stands only in defaults.ts. */
export async function readRule(id: string): Promise<EngineRule | null> {
  const kind = kindOfNew(id)
  if (kind) return { ...DEFAULT_RULES[kind], id, version: 0, texts: [{ level: 'ALL', targetId: '', texts: DEFAULT_TEXTS[kind], never: false }] }
  const rule = await prisma.messageRule.findFirst({ where: { id, deletedAt: null }, include: { texts: true } })
  return rule && engineRule(rule)
}
/** Stored rules, and a default one for each kind that has none. An address that is not complete is asked about first. */
export async function readRules(): Promise<EngineRule[]> {
  const stored = (await prisma.messageRule.findMany({ where: { deletedAt: null }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], include: { texts: true } })).map(engineRule)
  const missing = RULE_KINDS.filter((kind) => !stored.some((rule) => rule.kind === kind))
  const all = [...stored, ...await Promise.all(missing.map(async (kind) => (await readRule(NEW_PREFIX + kind))!))]
  return all.sort((a, b) => RULE_KINDS.indexOf(a.kind) - RULE_KINDS.indexOf(b.kind))
}

const whole = (value: unknown, from: number, to: number, words: string): number => (typeof value === 'number' && Number.isInteger(value) && value >= from && value <= to ? value : refuse('BAD_INPUT', words))
/** The page's fields, checked; only what came in. */
export function readRuleInput(kind: RuleKind, input: Record<string, unknown>): Partial<RuleSettings> {
  const out: Partial<RuleSettings> = {}
  if ('name' in input) { const name = typeof input.name === 'string' ? input.name.trim() : ''; out.name = name && name.length <= 80 ? name : refuse('BAD_INPUT', 'Give the message a name of at most 80 signs.') }
  if ('isOn' in input) out.isOn = input.isOn === true
  if ('mode' in input) {
    out.mode = (['INHERIT', 'DRAFT', 'SEND'] as const).find((m) => m === input.mode) ?? refuse('BAD_INPUT')
    if (out.mode === 'SEND' && sendHeld()) refuse('SWITCH_OFF', sendHeld()!)
  }
  if ('channels' in input) {
    out.channels = RULE_CHANNELS.filter((c) => list(input.channels).includes(c))
    const no = out.channels.find((c) => RULE_FORBIDS[kind][c as MessageChannel])
    if (no) refuse('CHECK', RULE_FORBIDS[kind][no as MessageChannel]!)
  }
  if ('markets' in input) out.markets = list(input.markets).filter((m) => /^[A-Z]{2}$/.test(m))
  if ('scope' in input) out.scope = readScope(input.scope)
  if ('twoSizes' in input) out.twoSizes = input.twoSizes === true && kind === 'SIZE_CHECK'
  if ('delayMinutes' in input) out.delayMinutes = whole(input.delayMinutes, 0, 30 * 24 * 60, 'The message goes at most 30 days later.')
  if ('waitHours' in input) out.waitHours = input.waitHours === null || !['SIZE_CHECK', 'ADDRESS_CHECK'].includes(kind) ? null : [2, 6, 12].find((h) => h === input.waitHours) ?? refuse('BAD_INPUT', 'The parcel waits until 2, 6 or 12 hours before the ship-by time.')
  if ('onSilence' in input) out.onSilence = (['SHIP', 'TELL_ME'] as const).find((o) => o === input.onSilence) ?? refuse('BAD_INPUT')
  if ('skipWhen' in input) out.skipWhen = ['SIZE_BEFORE', 'COMPANY'].filter((s) => list(input.skipWhen).includes(s))
  if ('sendFrom' in input) out.sendFrom = whole(input.sendFrom, 0, 23, 'The first hour is 0 to 23.')
  if ('sendTo' in input) out.sendTo = whole(input.sendTo, 1, 24, 'The last hour is 1 to 24.')
  if ('dailyCap' in input) out.dailyCap = whole(input.dailyCap, 1, 500, 'The daily limit is 1 to 500 messages.')
  return out
}
const problemOf = (rule: RuleSettings): string | null =>
  rule.sendFrom >= rule.sendTo ? 'The first hour must be before the last hour.'
    : rule.isOn && !rule.channels.length ? 'Tick at least one channel first.'
      : rule.isOn && !rule.scope.all && !rule.scope.types.length && !rule.scope.familyIds.length && !rule.scope.lineIds.length && !rule.scope.productIds.length && !rule.twoSizes ? 'Choose the products first.' : null

const data = (rule: RuleSettings) => ({ ...rule, scope: rule.scope as unknown as Prisma.InputJsonValue })
async function nameIsFree(tx: Tx, name: string, id: string | null): Promise<void> {
  const other = await tx.messageRule.findFirst({ where: { name, ...(id ? { id: { not: id } } : {}) }, select: { id: true, deletedAt: true } })
  if (!other) return
  if (!other.deletedAt) refuse('NAME')
  // The name of a deleted rule is free again; the row stays for the log.
  await tx.messageRule.update({ where: { id: other.id }, data: { name: `${name} (deleted ${other.id.slice(-6)})` } })
}
const history = (tx: Tx, actor: string, entityId: string, action: string, before: unknown, after: unknown) => tx.auditLog.create({ data: { userId: actor, entityType: 'MessageRule', entityId, action, before: before as never, after: after as never } })

/** Writes a rule that stands only in defaults.ts, or a new one, with the general texts of its kind. */
async function create(tx: Tx, rule: RuleSettings, actor: string): Promise<string> {
  const problem = problemOf(rule)
  if (problem) refuse('CHECK', problem)
  await nameIsFree(tx, rule.name, null)
  const now = new Date().toISOString()
  const texts = Object.fromEntries(Object.entries(DEFAULT_TEXTS[rule.kind]).map(([language, t]) => [language, { ...t, at: now }]))
  const { id } = await tx.messageRule.create({ data: { ...data(rule), createdBy: actor, updatedBy: actor, texts: { create: [{ level: 'ALL', targetId: '', texts, updatedBy: actor }] } } as never, select: { id: true } })
  await history(tx, actor, id, 'message-rule.create', null, rule)
  return id
}

export async function createRule(input: Record<string, unknown>, actor: string): Promise<string> {
  const kind = RULE_KINDS.find((k) => k === input.kind) ?? refuse('BAD_INPUT', 'Choose what the message is about.')
  const rule = { ...DEFAULT_RULES[kind], ...readRuleInput(kind, input), kind }
  return prisma.$transaction((tx) => create(tx, rule, actor))
}

/** Changes a rule; `version` is the one the page read. The first change of a default rule writes it. Answers its id. */
export async function saveRule(id: string, input: Record<string, unknown>, actor: string): Promise<string> {
  const kind = kindOfNew(id)
  if (kind) {
    // Two people change the same default at once: the second finds the stored one, and its version is an old one.
    if (await prisma.messageRule.findFirst({ where: { kind, deletedAt: null }, select: { id: true } })) refuse('VERSION')
    return prisma.$transaction((tx) => create(tx, { ...DEFAULT_RULES[kind], ...readRuleInput(kind, input), kind }, actor))
  }
  const off = await prisma.$transaction(async (tx) => {
    const row = await tx.messageRule.findFirst({ where: { id, deletedAt: null } })
    if (!row) return refuse('NOT_FOUND', 'This message is not here any more.')
    if (row.version !== input.version) refuse('VERSION')
    const before = settingsOf(row)
    const after = { ...before, ...readRuleInput(before.kind, input) }
    const problem = problemOf(after)
    if (problem) refuse('CHECK', problem)
    if (after.name !== before.name) await nameIsFree(tx, after.name, id)
    const { count } = await tx.messageRule.updateMany({ where: { id, version: row.version }, data: { ...data(after), version: row.version + 1, updatedBy: actor } as never })
    if (count === 0) refuse('VERSION')
    await history(tx, actor, id, 'message-rule.save', before, after)
    return before.isOn && !after.isOn
  })
  if (off) await stopRuns({ ruleId: id }, { reason: 'RULE_OFF', words: 'This message was switched off. It ships as ordered.', actor })
  return id
}

/** Puts the values before the last change back, as a new version. */
export async function goBack(id: string, input: Record<string, unknown>, actor: string): Promise<string> {
  const last = await prisma.auditLog.findFirst({ where: { entityType: 'MessageRule', entityId: id, action: 'message-rule.save' }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], select: { before: true } })
  if (!last?.before) return refuse('NOT_FOUND', 'There is no older version.')
  return saveRule(id, { ...(last.before as Record<string, unknown>), version: input.version }, actor)
}

export async function deleteRule(id: string, actor: string): Promise<void> {
  if (kindOfNew(id)) return refuse('NOT_FOUND', 'This message belongs to Nexus: switch it off instead.')
  const { count } = await prisma.messageRule.updateMany({ where: { id, deletedAt: null }, data: { deletedAt: new Date(), isOn: false, updatedBy: actor } })
  if (!count) refuse('NOT_FOUND', 'This message is not here any more.')
  await prisma.$transaction((tx) => history(tx, actor, id, 'message-rule.delete', null, null))
  await stopRuns({ ruleId: id }, { reason: 'RULE_OFF', words: 'This message was deleted. It ships as ordered.', actor })
}

// ── The big switch and Pause all ────────────────────────────────────

export interface AutomationState { automation: 'OFF' | 'DRAFT' | 'SEND'; pausedAt: Date | null; pausedBy: string | null; sendYesAt: Date | null }
export async function readState(): Promise<AutomationState> {
  const row = await prisma.messageSettings.findFirst({ select: { automation: true, pausedAt: true, pausedBy: true, sendYesAt: true } })
  return row ? { ...row, automation: (['DRAFT', 'SEND'] as const).find((m) => m === row.automation) ?? 'OFF' } : { automation: 'OFF', pausedAt: null, pausedBy: null, sendYesAt: null }
}
async function writeState(change: Partial<AutomationState> & { sendYesBy?: string | null }, action: string, actor: string): Promise<AutomationState> {
  await prisma.$transaction(async (tx) => {
    const before = await tx.messageSettings.findFirst({ select: { id: true, automation: true, pausedAt: true } })
    if (before) await tx.messageSettings.update({ where: { id: before.id }, data: { ...change, updatedBy: actor } })
    else await tx.messageSettings.create({ data: { ...change, updatedBy: actor } })
    await tx.auditLog.create({ data: { userId: actor, entityType: 'MessageSettings', entityId: workspaceIdForQuery(), action, before: { automation: before?.automation ?? 'OFF', paused: !!before?.pausedAt }, after: { ...change, pausedAt: change.pausedAt?.toISOString() ?? null, sendYesAt: change.sendYesAt?.toISOString() ?? null } as never } })
  })
  return readState()
}

/** Off · Drafts first · Sends by itself. The last one asks a second time, and stays shut today (locks.ts). */
export async function setMode(input: Record<string, unknown>, actor: string): Promise<AutomationState> {
  const mode = (['OFF', 'DRAFT', 'SEND'] as const).find((m) => m === input.mode) ?? refuse('BAD_INPUT')
  if (mode === 'SEND') {
    const [on, drafts] = await Promise.all([prisma.messageRule.count({ where: { isOn: true, deletedAt: null, mode: { not: 'DRAFT' } } }), prisma.messageRuleRun.count({ where: { state: 'DRAFT' } })])
    if (input.yes !== true) refuse('HELD', 'Send without your yes?', { ask: [`${on} ${on === 1 ? 'kind of message goes' : 'kinds of message go'} to buyers by ${on === 1 ? 'itself' : 'themselves'}.`, drafts === 1 ? 'The draft of today stays a draft. You send it.' : `The ${drafts} drafts of today stay drafts. You send them.`, 'A product without a text gets no message.', '“Pause all” stops everything at once.'] })
    if (sendHeld()) refuse('SWITCH_OFF', sendHeld()!)
    if (!SENDS_BY_ITSELF) refuse('NOT_READY')
    return writeState({ automation: 'SEND', sendYesAt: new Date(), sendYesBy: actor }, 'message-automation.mode', actor)
  }
  // Going back takes the yes away: "Sends by itself" asks again every time.
  const state = await writeState({ automation: mode, sendYesAt: null, sendYesBy: null, ...(mode === 'OFF' ? { pausedAt: null, pausedBy: null } : {}) }, 'message-automation.mode', actor)
  if (mode === 'OFF') await stopRuns({}, { reason: 'PAUSED', words: 'Automatic messages were switched off. It ships as ordered.', actor })
  return state
}

/** Stops everything at once: nothing is planned or written, drafts nobody touched go, and waiting parcels ship as ordered. */
export async function pauseAll(actor: string): Promise<AutomationState & { stopped: number }> {
  const state = await writeState({ pausedAt: new Date(), pausedBy: actor }, 'message-automation.pause', actor)
  return { ...state, stopped: await stopRuns({}, { reason: 'PAUSED', words: 'You paused all messages. It ships as ordered.', actor }) }
}
export const resumeAll = (actor: string): Promise<AutomationState> => writeState({ pausedAt: null, pausedBy: null }, 'message-automation.resume', actor)
