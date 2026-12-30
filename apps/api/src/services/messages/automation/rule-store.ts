/**
 * Messages › Automatic — the rules, the big switch and "Pause all": reading them for the engine, changing them for a person.
 *
 * A rule nobody changed yet is not in the database; the page shows it from defaults.ts, and the first change writes it with
 * its general texts. Every change leaves the values before and after in the history, so "Go back" can put them back as a
 * new version. Switching something off is never only a flag: what is planned stops, the drafts nobody touched go, and the
 * parcels that waited for them ship as ordered (run-store.ts, stopRuns).
 *
 * "Sends by itself" needs an OWNER's yes for each message (send-yes.ts). Every change of a message takes its yes away, and "Pause all"
 * takes all of them away: after a pause Nexus makes drafts again, until an owner reads the last ones and says yes once more.
 */
import type { Prisma } from '@prisma/client'
import { RULE_CHANNELS, RULE_FORBIDS, RULE_KINDS, type MessageChannel, type RuleKind, type RuleScope, type SavedTexts } from '@nexus/shared/messages'
import prisma from '../../../db.js'
import { workspaceIdForQuery } from '../../../lib/workspace-context.js'
import { refuse } from '../refusal.js'
import type { RuleFacts } from './decide.js'
import { DEFAULT_RULES, DEFAULT_TEXTS, kindOfNew, NEW_PREFIX, type RuleSettings } from './defaults.js'
import { envEnabled } from '../../../utils/env-flag.js'
import { mustNotFreeMore } from './goes-away.js'
import { AUTOMATION_SWITCH, DAILY_MAX } from './locks.js'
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
export interface EngineRule extends RuleFacts { name: string; isOn: boolean; mode: string; dailyCap: number; onSilence: string; version: number; /** An owner said yes to this message going by itself; null = drafts. */ sendYesAt: Date | null }
/** The settings of a message that was read, without its texts, its version and the owner's yes. */
export function settingsIn(rule: EngineRule): RuleSettings {
  const { id: _id, version: _version, sendYesAt: _yes, texts: _texts, ...settings } = rule
  return settings as unknown as RuleSettings
}
const textRows = (texts: readonly { level: string; targetId: string; texts: unknown; never: boolean }[]) => texts.map((t) => ({ level: t.level, targetId: t.targetId, texts: (t.texts ?? {}) as SavedTexts, never: t.never }))
export const engineRule = (rule: StoredRule): EngineRule => ({ ...settingsOf(rule), id: rule.id, version: rule.version, sendYesAt: rule.sendYesAt, texts: textRows(rule.texts) })
/** The rule behind an id, also one that stands only in defaults.ts. */
export async function readRule(id: string): Promise<EngineRule | null> {
  const kind = kindOfNew(id)
  if (kind) return { ...DEFAULT_RULES[kind], id, version: 0, sendYesAt: null, texts: [{ level: 'ALL', targetId: '', texts: DEFAULT_TEXTS[kind], never: false }] }
  const rule = await prisma.messageRule.findFirst({ where: { id, deletedAt: null }, include: { texts: true } })
  return rule && engineRule(rule)
}
/** Stored rules, and a default one for each kind that has none. An address that is not complete is asked about first. */
export async function readRules(db: Tx | typeof prisma = prisma): Promise<EngineRule[]> {
  const stored = (await db.messageRule.findMany({ where: { deletedAt: null }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], include: { texts: true } })).map(engineRule)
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
    // One message can only be more careful than the page: "Drafts first" stays drafts. Going by itself is an owner's yes (send-yes.ts).
    out.mode = (['INHERIT', 'DRAFT'] as const).find((m) => m === input.mode) ?? refuse('BAD_INPUT', 'An owner lets a message go by itself: press “Sends by itself” on top of the page.')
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

/** What a save would make of this message; nothing is written. Refuses what the save would refuse. */
export function plannedRule(rule: EngineRule, input: Record<string, unknown>): RuleSettings {
  const after = { ...settingsIn(rule), ...readRuleInput(rule.kind, input), kind: rule.kind }
  const problem = problemOf(after)
  if (problem) refuse('CHECK', problem)
  return after
}

const data = (rule: RuleSettings) => ({ ...rule, scope: rule.scope as unknown as Prisma.InputJsonValue })
async function nameIsFree(tx: Tx, name: string, id: string | null): Promise<void> {
  const other = await tx.messageRule.findFirst({ where: { name, ...(id ? { id: { not: id } } : {}) }, select: { id: true, deletedAt: true } })
  if (!other) return
  if (!other.deletedAt) refuse('NAME')
  // The name of a deleted rule is free again; the row stays for the log.
  await tx.messageRule.update({ where: { id: other.id }, data: { name: `${name} (deleted ${other.id.slice(-6)})` } })
}
/** Has another message this name? (The save asks once more, in its transaction.) */
export const nameTaken = async (name: string, id: string | null): Promise<boolean> => (await prisma.messageRule.count({ where: { name, deletedAt: null, ...(id ? { id: { not: id } } : {}) } })) > 0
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
  return prisma.$transaction((tx) => createRuleIn(tx, input, actor))
}

/** A new message in the transaction of the caller. */
export function createRuleIn(tx: Tx, input: Record<string, unknown>, actor: string): Promise<string> {
  const kind = RULE_KINDS.find((k) => k === input.kind) ?? refuse('BAD_INPUT', 'Choose what the message is about.')
  return create(tx, { ...DEFAULT_RULES[kind], ...readRuleInput(kind, input), kind }, actor)
}
/** The save in the transaction of the caller. `off` = it was switched off by this save: the caller stops its runs afterwards (`stopOff`). */
export async function saveRuleIn(tx: Tx, id: string, input: Record<string, unknown>, actor: string): Promise<{ id: string; off: boolean }> {
  const kind = kindOfNew(id)
  if (kind) {
    // Two people change the same default at once: the second finds the stored one, and its version is an old one.
    if (await tx.messageRule.findFirst({ where: { kind, deletedAt: null }, select: { id: true } })) refuse('VERSION')
    return { id: await create(tx, { ...DEFAULT_RULES[kind], ...readRuleInput(kind, input), kind }, actor), off: false }
  }
  const row = await tx.messageRule.findFirst({ where: { id, deletedAt: null } })
  if (!row) return refuse('NOT_FOUND', 'This message is not here any more.')
  if (row.version !== input.version) refuse('VERSION')
  const before = settingsOf(row)
  const after = { ...before, ...readRuleInput(before.kind, input) }
  const problem = problemOf(after)
  if (problem) refuse('CHECK', problem)
  if (after.name !== before.name) await nameIsFree(tx, after.name, id)
  // What an owner said yes to is not what stands there any more: it makes drafts until the next yes.
  const same = JSON.stringify({ ...before, name: '' }) === JSON.stringify({ ...after, name: '' })
  const { count } = await tx.messageRule.updateMany({ where: { id, version: row.version }, data: { ...data(after), ...(same ? {} : { sendYesAt: null }), version: row.version + 1, updatedBy: actor } as never })
  if (count === 0) refuse('VERSION')
  await history(tx, actor, id, 'message-rule.save', before, after)
  return { id, off: before.isOn && !after.isOn }
}
/** What a message that was switched off leaves behind: planned ones stop, untouched drafts go. */
export const stopOff = (id: string, actor: string): Promise<number> => stopRuns({ ruleId: id }, { reason: 'RULE_OFF', words: 'This message was switched off. It ships as ordered.', actor })

/** Changes a rule; `version` is the one the page read. The first change of a default rule writes it. Answers its id. */
export async function saveRule(id: string, input: Record<string, unknown>, actor: string): Promise<string> {
  const saved = await prisma.$transaction((tx) => saveRuleIn(tx, id, input, actor))
  if (saved.off) await stopOff(id, actor)
  return saved.id
}

/** Puts the values before the last change back, as a new version. */
export async function goBack(id: string, input: Record<string, unknown>, actor: string): Promise<string> {
  return saveRule(id, { ...await beforeLast(id), version: input.version }, actor)
}
/** The values before the last change, as "Go back" writes them. */
export async function beforeLast(id: string): Promise<Record<string, unknown>> {
  const last = await prisma.auditLog.findFirst({ where: { entityType: 'MessageRule', entityId: id, action: 'message-rule.save' }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], select: { before: true } })
  return (last?.before as Record<string, unknown> | null) ?? refuse('NOT_FOUND', 'There is no older version.')
}

/** `atMost` = so many parcels may ship because of it (goes-away.ts); not said = the page's own press. */
export async function deleteRule(id: string, actor: string, atMost?: number): Promise<void> {
  if (kindOfNew(id)) return refuse('NOT_FOUND', 'This message belongs to Nexus: switch it off instead.')
  await prisma.$transaction(async (tx) => {
    const { count } = await tx.messageRule.updateMany({ where: { id, deletedAt: null }, data: { deletedAt: new Date(), isOn: false, sendYesAt: null, updatedBy: actor } })
    if (!count) refuse('NOT_FOUND', 'This message is not here any more.')
    await mustNotFreeMore(tx, id, atMost)
    await history(tx, actor, id, 'message-rule.delete', null, null)
  })
  await stopRuns({ ruleId: id }, { reason: 'RULE_OFF', words: 'This message was deleted. It ships as ordered.', actor })
}

// ── The big switch and Pause all ────────────────────────────────────

export type Mode = 'OFF' | 'DRAFT' | 'SEND'
export interface AutomationState {
  automation: Mode
  pausedAt: Date | null; pausedBy: string | null; /** Why Nexus paused itself; null = a person did, or it is not paused. */ pausedWhy: string | null
  sendYesAt: Date | null; sendYesBy: string | null
  /** How many messages may go by themselves in one day. */
  dailyMax: number
  /**
   * Chosen before the page alone decided, while the server's line was off: it never ran. A release must not start it, so it counts as Off until
   * somebody chooses again.
   */
  asleep: Mode | null
}
const STATE = { automation: true, pausedAt: true, pausedBy: true, pausedWhy: true, sendYesAt: true, sendYesBy: true, automationSetAt: true, sendDailyMax: true } as const
const BORN: AutomationState = { automation: 'OFF', pausedAt: null, pausedBy: null, pausedWhy: null, sendYesAt: null, sendYesBy: null, dailyMax: DAILY_MAX, asleep: null }
export async function readState(db: Tx | typeof prisma = prisma): Promise<AutomationState> {
  const row = await db.messageSettings.findFirst({ select: STATE })
  if (!row) return BORN
  const { automation, automationSetAt, sendDailyMax, ...rest } = row
  const mode = (['DRAFT', 'SEND'] as const).find((m) => m === automation) ?? 'OFF'
  const sleeps = mode !== 'OFF' && !automationSetAt && !envEnabled(AUTOMATION_SWITCH)
  // A yes from before this moment is no yes: nobody saw the window then.
  return { ...rest, ...(automationSetAt ? {} : { sendYesAt: null }), dailyMax: sendDailyMax ?? DAILY_MAX, automation: sleeps ? 'OFF' : mode, asleep: sleeps ? mode : null }
}

export interface StateChange { automation?: Mode; pausedAt?: Date | null; pausedBy?: string | null; pausedWhy?: string | null; sendYesAt?: Date | null; sendYesBy?: string | null; sendDailyMax?: number; automationSetAt?: Date }
/** The one row of the business, made when there is none, and held: two people who press at once stand in line. */
export async function holdSettings(tx: Tx, actor: string): Promise<{ id: string; automation: string; pausedAt: Date | null; ways: unknown }> {
  await tx.messageSettings.createMany({ data: [{ updatedBy: actor }], skipDuplicates: true })
  const [row] = await tx.$queryRaw<{ id: string; automation: string; pausedAt: Date | null; ways: unknown }[]>`SELECT id, automation, "pausedAt", ways FROM "MessageSettings" FOR UPDATE`
  return row
}
/** Writes the big switch in the transaction of the caller. */
export async function writeStateIn(tx: Tx, change: StateChange, action: string, actor: string, about: Record<string, unknown> = {}): Promise<void> {
  const before = await holdSettings(tx, actor)
  await tx.messageSettings.update({ where: { id: before.id }, data: { ...change, updatedBy: actor } })
  const written = Object.fromEntries(Object.entries(change).map(([key, value]) => [key, value instanceof Date ? value.toISOString() : value]))
  await tx.auditLog.create({ data: { userId: actor, entityType: 'MessageSettings', entityId: workspaceIdForQuery(), action, before: { automation: before.automation, paused: !!before.pausedAt }, after: { ...about, ...written } as never } })
}
const NO_PAUSE = { pausedAt: null, pausedBy: null, pausedWhy: null } as const
/** Every yes of an owner goes: what went by itself makes drafts again. */
const NO_YES = { sendYesAt: null, sendYesBy: null } as const
const takeYesAway = (tx: Tx) => tx.messageRule.updateMany({ where: { sendYesAt: { not: null } }, data: { sendYesAt: null } })

/** Off · Drafts first. ("Sends by itself" is an owner's yes: send-yes.ts.) Going back takes the yes away: it is asked again every time. */
export async function setMode(input: Record<string, unknown>, actor: string, atMost?: number): Promise<AutomationState> {
  const mode = (['OFF', 'DRAFT'] as const).find((m) => m === input.mode) ?? refuse('BAD_INPUT')
  await prisma.$transaction(async (tx) => {
    await writeStateIn(tx, { automation: mode, automationSetAt: new Date(), ...NO_YES, ...NO_PAUSE }, 'message-automation.mode', actor)
    await takeYesAway(tx)
    if (mode === 'OFF') await mustNotFreeMore(tx, undefined, atMost)
  })
  if (mode === 'OFF') await stopRuns({}, { reason: 'PAUSED', words: 'Automatic messages were switched off. It ships as ordered.', actor })
  else await takeBack(actor)
  return readState()
}

/**
 * The brake "drafts first": from "Sends by itself" to drafts, and nothing else. It deletes nothing and lets no parcel go: a message on its way
 * is a draft again. It can never START anything: when nothing goes by itself now (Off, paused, drafts already), it changes nothing. False = there
 * was nothing to brake.
 */
export async function brakeToDrafts(actor: string): Promise<boolean> {
  const braked = await prisma.$transaction(async (tx) => {
    await holdSettings(tx, actor)
    const now = await readState(tx)
    if (now.automation !== 'SEND' || now.pausedAt) return false
    await writeStateIn(tx, { automation: 'DRAFT', automationSetAt: new Date(), ...NO_YES, ...NO_PAUSE }, 'message-automation.mode', actor)
    await takeYesAway(tx)
    return true
  })
  if (braked) await takeBack(actor)
  return braked
}

/** From "Sends by itself" to drafts: a message in its 10 seconds is a draft again. One that has left cannot be called back. */
async function takeBack(actor: string): Promise<void> {
  const { takeBackAlone } = await import('./send-alone.js')
  await takeBackAlone(actor)
}

/** Stops everything at once: nothing is planned or written, drafts nobody touched go, and waiting parcels ship as ordered. */
export async function pauseAll(actor: string, atMost?: number): Promise<AutomationState & { stopped: number }> {
  // The word first, then the messages: what is being sent at this moment reads the word right before the wire (gate.ts).
  await prisma.$transaction(async (tx) => {
    await writeStateIn(tx, { pausedAt: new Date(), pausedBy: actor, pausedWhy: null }, 'message-automation.pause', actor)
    await mustNotFreeMore(tx, undefined, atMost)
  })
  const stopped = await stopRuns({}, { reason: 'PAUSED', words: 'You paused all messages. It ships as ordered.', actor })
  return { ...await readState(), stopped }
}
/** Goes on, always with drafts first: "Sends by itself" needs an owner who reads the last drafts and says yes again. */
export async function resumeAll(actor: string): Promise<AutomationState> {
  await prisma.$transaction(async (tx) => {
    const now = await readState(tx)
    await writeStateIn(tx, { ...NO_PAUSE, ...(now.automation === 'SEND' ? { automation: 'DRAFT' as const, automationSetAt: new Date(), ...NO_YES } : {}) }, 'message-automation.resume', actor)
    if (now.automation === 'SEND') await takeYesAway(tx)
  })
  return readState()
}
