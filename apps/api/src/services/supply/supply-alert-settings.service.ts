/**
 * FBA v3 FB-6 — low-stock (supply) alert settings, per-person SKU snoozes and the alert delivery log.
 * Boards: design/fba-v3/X15AlertSettings (the settings), X14AlertsBell + X17AlertsDeskStates (snooze, failed / bounced),
 * X16AlertDigest (digest + webhook). Plan: docs/fulfillment-redesign/fba-v3/plan-notes/P1-backend.md FB-6.
 *
 * Nothing here sends anything: FB-7 reads these settings, checks snoozes with `snoozeHolds`, claims each alert with
 * `claimDelivery` (the unique key is the dedupe) and writes the outcome on the delivery row.
 *
 * Settings: ONE row per business (SupplyAlertSetting); no row = DEFAULTS (the Owner's picks, 2026-12-14: Out + Critical →
 * in-app, e-mail, webhook; Low + Back to OK → in-app + webhook; Over off; quiet hours 20:00–07:30 with Out coming
 * through; digest 07:30 Mon–Sat, Europe/Rome; only SKUs that sold in 60 days). A PUT changes only the fields sent; a field
 * sent wrong is refused (400), never replaced by a default. Every save writes an audit row.
 *
 * Words on the boards → stored words:
 *   "Buyers" → the OPS_MANAGER role (there is no Buyer system role; a custom role key of a team member also works).
 *   "Where": Own → OWN, Amazon → AMAZON, "Own or Amazon" → EITHER.
 *   Snooze "1 day" / "3 days" → UNTIL (+ until), "Until it changes" → LEVEL_CHANGE, "Mute this SKU" → MUTE.
 */
import { Prisma } from '@prisma/client'
import { SYSTEM_ROLES } from '@nexus/shared/permissions'
import { isSupplyLevel, type SupplyLevel } from '@nexus/shared/supply-status'
import prisma from '../../db.js'
import { workspaceIdForQuery } from '../../lib/workspace-context.js'
import { auditLogService } from '../audit-log.service.js'
import { readLastSupplyStatuses } from './supply-change.service.js'

// ── Words ────────────────────────────────────────────────────────────────────────────────────────────────────────

/** The levels a person can hear about (X15 rows). BACK_TO_OK = was Out or Critical, now covered. */
export const ALERT_LEVELS = ['OUT', 'CRITICAL', 'LOW', 'BACK_TO_OK', 'OVER'] as const
export type AlertLevel = (typeof ALERT_LEVELS)[number]
export const ALERT_WHERE = ['OWN', 'AMAZON', 'EITHER'] as const
export type AlertWhere = (typeof ALERT_WHERE)[number]
export const ALERT_CHANNELS = ['IN_APP', 'EMAIL', 'WEBHOOK'] as const
export type AlertChannel = (typeof ALERT_CHANNELS)[number]
export const DELIVERY_KINDS = ['LEVEL_CHANGE', 'DIGEST', 'TEST'] as const
export type DeliveryKind = (typeof DELIVERY_KINDS)[number]
export const DELIVERY_STATUSES = ['PENDING', 'WAITING', 'SENT', 'FAILED', 'BOUNCED', 'SKIPPED'] as const
export type DeliveryStatus = (typeof DELIVERY_STATUSES)[number]
/** How often a SKU that stays at its level is told again (Owner, 2026-12-28). ONCE = only when the level changes: the born choice. */
export const REPEATS = ['ONCE', 'DAILY_OUT', 'WEEKLY'] as const
export type Repeat = (typeof REPEATS)[number]
export const WEEK_DAYS = ['MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT', 'SUN'] as const
export const SNOOZE_CHOICES = ['1d', '3d', 'level-change', 'mute'] as const
export type SnoozeChoice = (typeof SNOOZE_CHOICES)[number]
export type SnoozeMode = 'UNTIL' | 'LEVEL_CHANGE' | 'MUTE'

export interface AlertLevelRule {
  inApp: boolean
  email: boolean
  webhook: boolean
  where: AlertWhere
  /** Role keys (OWNER, OPS_MANAGER …) whose members hear it. */
  roles: string[]
  /** Team members (user ids) who hear it, on top of the roles. */
  userIds: string[]
}

export interface SupplyAlertSettings {
  levels: Record<AlertLevel, AlertLevelRule>
  soldWithinDays: number
  brands: string[]
  quietHoursOn: boolean
  quietFrom: string
  quietTo: string
  outIgnoresQuiet: boolean
  timeZone: string
  digestOn: boolean
  digestAt: string
  digestDays: string[]
  digestRoles: string[]
  digestUserIds: string[]
  digestEmails: string[]
  webhookId: string | null
  repeat: Repeat
}

const BUYERS = 'OPS_MANAGER'
const rule = (inApp: boolean, email: boolean, webhook: boolean, where: AlertWhere, roles: string[]): AlertLevelRule =>
  ({ inApp, email, webhook, where, roles, userIds: [] })

/** The Owner's picks (2026-12-14) — what a business without a row gets. */
export const SUPPLY_ALERT_DEFAULTS: Readonly<SupplyAlertSettings> = Object.freeze({
  levels: {
    OUT: rule(true, true, true, 'EITHER', ['OWNER', BUYERS]),
    CRITICAL: rule(true, true, true, 'EITHER', [BUYERS]),
    LOW: rule(true, false, true, 'EITHER', [BUYERS]),
    BACK_TO_OK: rule(true, false, true, 'EITHER', [BUYERS]),
    OVER: rule(false, false, false, 'OWN', ['OWNER']),
  },
  soldWithinDays: 60,
  brands: [],
  quietHoursOn: true,
  quietFrom: '20:00',
  quietTo: '07:30',
  outIgnoresQuiet: true,
  timeZone: 'Europe/Rome',
  digestOn: true,
  digestAt: '07:30',
  digestDays: ['MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'],
  digestRoles: ['OWNER', BUYERS],
  digestUserIds: [],
  digestEmails: [],
  webhookId: null,
  repeat: 'ONCE',
})

export class SupplyAlertError extends Error {
  constructor(public readonly status: number, public readonly code: string, message: string) {
    super(message)
  }
}
const refused = (message: string) => new SupplyAlertError(400, 'VALIDATION', message)

// ── Pure helpers (FB-7 uses them) ───────────────────────────────────────────────────────────────────────────────

const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/
export const isHhMm = (v: unknown): v is string => typeof v === 'string' && HHMM.test(v)

/** The alert a level change is (null = nothing to say): OK after Out or Critical is BACK_TO_OK; OK after Low is not. */
export function alertLevelFor(from: SupplyLevel | null, to: SupplyLevel): AlertLevel | null {
  if (from === to) return null
  if (to === 'OK') return from === 'OUT' || from === 'CRITICAL' ? 'BACK_TO_OK' : null
  return to
}

/**
 * Whether a person's snooze still silences this SKU at `level` (its supply level now). A mute always holds; Out breaks
 * a snooze (X17: "unless it becomes Out"); UNTIL holds until the time; LEVEL_CHANGE holds while the level is the one it
 * was snoozed at.
 */
export function snoozeHolds(s: { mode: string; until: Date | null; levelAtSnooze: string | null }, level: SupplyLevel, now: Date): boolean {
  if (s.mode === 'MUTE') return true
  if (level === 'OUT') return false
  if (s.mode === 'UNTIL') return !!s.until && s.until.getTime() > now.getTime()
  if (s.mode === 'LEVEL_CHANGE') return s.levelAtSnooze === level
  return false
}

/** The dedupe key of one alert: a level change per (product, its change event), a digest and a repeat per day, a test per press. */
export function deliveryDedupeKey(i: { kind: DeliveryKind; repeat?: boolean; productId?: string | null; level?: AlertLevel | null; eventId?: string | null; dayKey: string; pressId?: string | null }): string {
  if (i.kind === 'DIGEST') return `${i.repeat ? 'repeat' : 'digest'}:${i.dayKey}`
  if (i.kind === 'TEST') {
    if (!i.pressId) throw new Error('A test delivery needs its press id')
    return `test:${i.pressId}`
  }
  if (!i.productId || !i.level) throw new Error('A level-change delivery needs its product and level')
  return `level:${i.productId}:${i.level}:${i.eventId ?? i.dayKey}`
}

// ── Settings ────────────────────────────────────────────────────────────────────────────────────────────────────

const SELECT = {
  id: true, levels: true, soldWithinDays: true, brands: true, quietHoursOn: true, quietFrom: true, quietTo: true,
  outIgnoresQuiet: true, timeZone: true, digestOn: true, digestAt: true, digestDays: true, digestRoles: true,
  digestUserIds: true, digestEmails: true, webhookId: true, repeat: true, seededAt: true, updatedBy: true, updatedAt: true,
} satisfies Prisma.SupplyAlertSettingSelect

type Row = Prisma.SupplyAlertSettingGetPayload<{ select: typeof SELECT }>

function levelsOf(stored: unknown): Record<AlertLevel, AlertLevelRule> {
  const raw = stored && typeof stored === 'object' && !Array.isArray(stored) ? (stored as Record<string, Partial<AlertLevelRule>>) : {}
  const out = {} as Record<AlertLevel, AlertLevelRule>
  for (const level of ALERT_LEVELS) out[level] = { ...SUPPLY_ALERT_DEFAULTS.levels[level], ...(raw[level] ?? {}) }
  return out
}

function settingsOf(row: Row | null): SupplyAlertSettings {
  if (!row) return structuredClone(SUPPLY_ALERT_DEFAULTS) as SupplyAlertSettings
  return {
    levels: levelsOf(row.levels), soldWithinDays: row.soldWithinDays, brands: row.brands, quietHoursOn: row.quietHoursOn,
    quietFrom: row.quietFrom, quietTo: row.quietTo, outIgnoresQuiet: row.outIgnoresQuiet, timeZone: row.timeZone,
    digestOn: row.digestOn, digestAt: row.digestAt, digestDays: row.digestDays, digestRoles: row.digestRoles,
    digestUserIds: row.digestUserIds, digestEmails: row.digestEmails, webhookId: row.webhookId,
    repeat: (REPEATS as readonly unknown[]).includes(row.repeat) ? (row.repeat as Repeat) : 'ONCE',
  }
}

export interface SupplyAlertSettingsView {
  settings: SupplyAlertSettings
  /** BUSINESS = this business saved them; DEFAULTS = no row yet (the Owner's picks). */
  source: 'BUSINESS' | 'DEFAULTS'
  /** When the silent first seed ran (FB-7); null = the first evaluation will store levels without sending. */
  seededAt: string | null
  updatedAt: string | null
  updatedBy: string | null
  /** The webhook the alerts POST to (Settings › Webhooks); the secret is never answered, only its prefix. */
  webhook: { id: string; label: string; url: string; secretPrefix: string; isActive: boolean; lastFiredAt: string | null; lastStatus: number | null } | null
  /** The mail service's own webhook reaches this server, so it can tell Nexus about a mail that bounced (`email.bounced`). */
  bouncesHeard: boolean
  /** Phone push is drawn on F41 but not built: always false here. */
  phonePush: false
}

/** The business's settings, or the defaults. */
export async function readSupplyAlertSettings(): Promise<SupplyAlertSettingsView> {
  const row = await prisma.supplyAlertSetting.findFirst({ select: SELECT })
  const settings = settingsOf(row)
  const hook = settings.webhookId
    ? await prisma.notificationWebhook.findFirst({
      where: { id: settings.webhookId },
      select: { id: true, label: true, url: true, secretPrefix: true, isActive: true, lastFiredAt: true, lastStatus: true },
    })
    : null
  return {
    settings,
    source: row ? 'BUSINESS' : 'DEFAULTS',
    seededAt: row?.seededAt?.toISOString() ?? null,
    updatedAt: row?.updatedAt.toISOString() ?? null,
    updatedBy: row?.updatedBy ?? null,
    webhook: hook ? { ...hook, lastFiredAt: hook.lastFiredAt?.toISOString() ?? null } : null,
    bouncesHeard: !!process.env.RESEND_WEBHOOK_SECRET?.trim(),
    phonePush: false,
  }
}

const bool = (v: unknown, field: string): boolean => {
  if (typeof v !== 'boolean') throw refused(`${field} is true or false`)
  return v
}
const strings = (v: unknown, field: string, max: number, maxLen = 120): string[] => {
  if (!Array.isArray(v) || v.length > max || v.some((x) => typeof x !== 'string' || !x.trim() || x.trim().length > maxLen)) {
    throw refused(`${field}: a list of at most ${max} names`)
  }
  return [...new Set((v as string[]).map((x) => x.trim()))]
}
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
const isTimeZone = (v: unknown): v is string => {
  if (typeof v !== 'string' || !v.includes('/')) return false
  try {
    new Intl.DateTimeFormat('en', { timeZone: v })
    return true
  } catch {
    return false
  }
}

/** The settings as the page shows them: with the team, to pick single people who hear a level or get the digest. */
export async function withPeople(view: SupplyAlertSettingsView): Promise<SupplyAlertSettingsView & { people: Array<{ id: string; name: string }> }> {
  const rows = await prisma.workspaceMembership.findMany({ where: { workspaceId: workspaceIdForQuery(), status: 'active', user: { status: 'active' } }, select: { userId: true, user: { select: { displayName: true, email: true } } } })
  return { ...view, people: rows.map((r) => ({ id: r.userId, name: r.user.displayName?.trim() || (r.user.email ?? '').split('@')[0] || 'A team member' })).sort((a, b) => a.name.localeCompare(b.name)) }
}

interface Team { userIds: Set<string>; roleKeys: Set<string> }

/** The business's active members and the role keys they hold (a role must be a system role or one a member has). */
async function readTeam(): Promise<Team> {
  const rows = await prisma.workspaceMembership.findMany({
    where: { workspaceId: workspaceIdForQuery(), status: 'active', user: { status: 'active' } },
    select: { userId: true, roles: { select: { role: { select: { key: true } } } } },
  })
  const roleKeys = new Set<string>(Object.keys(SYSTEM_ROLES))
  for (const m of rows) for (const r of m.roles) roleKeys.add(r.role.key)
  return { userIds: new Set(rows.map((m) => m.userId)), roleKeys }
}

function checkPeople(roles: string[], userIds: string[], team: Team, field: string): void {
  const badRoles = roles.filter((r) => !team.roleKeys.has(r))
  if (badRoles.length) throw refused(`${field}: unknown role ${badRoles.join(', ')}`)
  const strangers = userIds.filter((u) => !team.userIds.has(u))
  if (strangers.length) throw refused(`${field}: not a member of this business: ${strangers.join(', ')}`)
}

const SETTING_KEYS = new Set<keyof SupplyAlertSettings>([
  'levels', 'soldWithinDays', 'brands', 'quietHoursOn', 'quietFrom', 'quietTo', 'outIgnoresQuiet', 'timeZone', 'digestOn',
  'digestAt', 'digestDays', 'digestRoles', 'digestUserIds', 'digestEmails', 'webhookId', 'repeat',
])
const RULE_KEYS = new Set<keyof AlertLevelRule>(['inApp', 'email', 'webhook', 'where', 'roles', 'userIds'])

/**
 * The settings after applying `body` to `current` (only the fields sent), or a 400 in words. `team` checks people and
 * roles; `webhookOk` checks a webhook id.
 */
export async function applySettingsInput(
  body: unknown,
  current: SupplyAlertSettings,
  team: Team,
  webhookOk: (id: string) => Promise<string | null>,
): Promise<SupplyAlertSettings> {
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw refused('Send the settings to change')
  const b = body as Record<string, unknown>
  const unknown = Object.keys(b).filter((k) => !SETTING_KEYS.has(k as keyof SupplyAlertSettings))
  if (unknown.length) throw refused(`Unknown setting: ${unknown.join(', ')}`)
  const next: SupplyAlertSettings = structuredClone(current)

  if (b.levels !== undefined) {
    if (!b.levels || typeof b.levels !== 'object' || Array.isArray(b.levels)) throw refused('levels: one entry per level')
    for (const [level, raw] of Object.entries(b.levels as Record<string, unknown>)) {
      if (!(ALERT_LEVELS as readonly string[]).includes(level)) throw refused(`levels: unknown level ${level} (${ALERT_LEVELS.join(', ')})`)
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw refused(`levels.${level}: the channels, where and who`)
      const r = raw as Record<string, unknown>
      const extra = Object.keys(r).filter((k) => !RULE_KEYS.has(k as keyof AlertLevelRule))
      if (extra.length) throw refused(`levels.${level}: unknown field ${extra.join(', ')}`)
      const target = next.levels[level as AlertLevel]
      if (r.inApp !== undefined) target.inApp = bool(r.inApp, `levels.${level}.inApp`)
      if (r.email !== undefined) target.email = bool(r.email, `levels.${level}.email`)
      if (r.webhook !== undefined) target.webhook = bool(r.webhook, `levels.${level}.webhook`)
      if (r.where !== undefined) {
        if (!(ALERT_WHERE as readonly unknown[]).includes(r.where)) throw refused(`levels.${level}.where: ${ALERT_WHERE.join(', ')}`)
        target.where = r.where as AlertWhere
      }
      if (r.roles !== undefined) target.roles = strings(r.roles, `levels.${level}.roles`, 20, 60)
      if (r.userIds !== undefined) target.userIds = strings(r.userIds, `levels.${level}.userIds`, 50, 60)
      checkPeople(target.roles, target.userIds, team, `levels.${level}`)
      if ((target.email || target.inApp) && target.roles.length === 0 && target.userIds.length === 0) {
        throw refused(`levels.${level}: in-app or e-mail needs at least one role or person`)
      }
    }
  }
  if (b.soldWithinDays !== undefined) {
    const v = b.soldWithinDays
    if (typeof v !== 'number' || !Number.isInteger(v) || v < 1 || v > 365) throw refused('soldWithinDays must be a whole number 1–365')
    next.soldWithinDays = v
  }
  if (b.brands !== undefined) next.brands = strings(b.brands, 'brands', 100)
  if (b.repeat !== undefined) {
    if (!(REPEATS as readonly unknown[]).includes(b.repeat)) throw refused(`repeat: ${REPEATS.join(', ')}`)
    next.repeat = b.repeat as Repeat
  }
  if (b.quietHoursOn !== undefined) next.quietHoursOn = bool(b.quietHoursOn, 'quietHoursOn')
  if (b.quietFrom !== undefined) {
    if (!isHhMm(b.quietFrom)) throw refused('quietFrom: HH:MM')
    next.quietFrom = b.quietFrom
  }
  if (b.quietTo !== undefined) {
    if (!isHhMm(b.quietTo)) throw refused('quietTo: HH:MM')
    next.quietTo = b.quietTo
  }
  if (next.quietHoursOn && next.quietFrom === next.quietTo) throw refused('Quiet hours: From and To must differ')
  if (b.outIgnoresQuiet !== undefined) next.outIgnoresQuiet = bool(b.outIgnoresQuiet, 'outIgnoresQuiet')
  if (b.timeZone !== undefined) {
    if (!isTimeZone(b.timeZone)) throw refused('timeZone: a time zone such as Europe/Rome')
    next.timeZone = b.timeZone
  }
  if (b.digestOn !== undefined) next.digestOn = bool(b.digestOn, 'digestOn')
  if (b.digestAt !== undefined) {
    if (!isHhMm(b.digestAt)) throw refused('digestAt: HH:MM')
    next.digestAt = b.digestAt
  }
  if (b.digestDays !== undefined) {
    const days = strings(b.digestDays, 'digestDays', 7, 3)
    const bad = days.filter((d) => !(WEEK_DAYS as readonly string[]).includes(d))
    if (bad.length) throw refused(`digestDays: ${WEEK_DAYS.join(', ')}`)
    next.digestDays = WEEK_DAYS.filter((d) => days.includes(d))
  }
  if (b.digestRoles !== undefined) next.digestRoles = strings(b.digestRoles, 'digestRoles', 20, 60)
  if (b.digestUserIds !== undefined) next.digestUserIds = strings(b.digestUserIds, 'digestUserIds', 50, 60)
  if (b.digestEmails !== undefined) {
    const emails = strings(b.digestEmails, 'digestEmails', 20, 254).map((e) => e.toLowerCase())
    const bad = emails.filter((e) => !EMAIL.test(e))
    if (bad.length) throw refused(`digestEmails: not an e-mail address: ${bad.join(', ')}`)
    next.digestEmails = [...new Set(emails)]
  }
  checkPeople(next.digestRoles, next.digestUserIds, team, 'digest')
  if (next.digestOn && next.digestDays.length === 0) throw refused('The digest needs at least one day')
  if (next.digestOn && !next.digestRoles.length && !next.digestUserIds.length && !next.digestEmails.length) {
    throw refused('The digest needs at least one recipient')
  }
  if (b.webhookId !== undefined) {
    if (b.webhookId === null) next.webhookId = null
    else {
      if (typeof b.webhookId !== 'string' || !b.webhookId.trim()) throw refused('webhookId: a webhook id or null')
      const problem = await webhookOk(b.webhookId.trim())
      if (problem) throw refused(problem)
      next.webhookId = b.webhookId.trim()
    }
  }
  return next
}

/** Why a webhook cannot carry supply alerts (null = it can): it must exist here and listen to SUPPLY_STATUS (or all). */
async function webhookProblem(id: string): Promise<string | null> {
  const hook = await prisma.notificationWebhook.findFirst({ where: { id }, select: { events: true } })
  if (!hook) return 'webhookId: no such webhook in this business (Settings › Webhooks)'
  if (hook.events.length > 0 && !hook.events.includes('SUPPLY_STATUS')) {
    return 'This webhook does not listen to Supply status. Tick "Supply status" on it in Settings › Webhooks first.'
  }
  return null
}

const isUniqueViolation = (err: unknown) => !!err && typeof err === 'object' && (err as { code?: unknown }).code === 'P2002'

/** PUT — save the fields sent. → the settings as stored. */
export async function saveSupplyAlertSettings(body: unknown, actor: string | null): Promise<SupplyAlertSettingsView> {
  const before = await readSupplyAlertSettings()
  const next = await applySettingsInput(body, before.settings, await readTeam(), webhookProblem)
  const data = { ...next, levels: next.levels as unknown as Prisma.InputJsonValue, updatedBy: actor }
  const write = async () => {
    const existing = await prisma.supplyAlertSetting.findFirst({ select: { id: true } })
    if (existing) await prisma.supplyAlertSetting.update({ where: { id: existing.id }, data })
    else await prisma.supplyAlertSetting.create({ data })
    return existing?.id ?? null
  }
  let id: string | null
  try {
    id = await write()
  } catch (err) {
    // Two first saves at once: the other one made the row; this one updates it.
    if (!isUniqueViolation(err)) throw err
    id = await write()
  }
  const after = await readSupplyAlertSettings()
  const changed = (Object.keys(next) as Array<keyof SupplyAlertSettings>)
    .filter((k) => JSON.stringify(before.settings[k]) !== JSON.stringify(after.settings[k]))
  await auditLogService.write({
    userId: actor, entityType: 'SupplyAlertSetting', entityId: id ?? 'supply-alert-settings', action: 'set_supply_alert_settings',
    before: Object.fromEntries(changed.map((k) => [k, before.settings[k]])),
    after: Object.fromEntries(changed.map((k) => [k, after.settings[k]])),
  }).catch(() => undefined)
  return after
}

// ── Snoozes (per person + SKU) ──────────────────────────────────────────────────────────────────────────────────

export interface SnoozeView { productId: string; sku: string | null; mode: SnoozeMode; until: string | null; levelAtSnooze: string | null; createdAt: string }

const DAY_MS = 86_400_000

/** A choice from the X17 dialog → what is stored. */
export function snoozeFor(choice: unknown, now: Date): { mode: SnoozeMode; until: Date | null } {
  if (choice === '1d') return { mode: 'UNTIL', until: new Date(now.getTime() + DAY_MS) }
  if (choice === '3d') return { mode: 'UNTIL', until: new Date(now.getTime() + 3 * DAY_MS) }
  if (choice === 'level-change') return { mode: 'LEVEL_CHANGE', until: null }
  if (choice === 'mute') return { mode: 'MUTE', until: null }
  throw refused(`for: ${SNOOZE_CHOICES.join(', ')}`)
}

/** This person's snoozes and mutes still in force (an UNTIL past its time is left out). */
export async function listMySnoozes(userId: string, now = new Date()): Promise<{ snoozes: SnoozeView[] }> {
  const rows = await prisma.supplyAlertSnooze.findMany({
    where: { userId, OR: [{ mode: { not: 'UNTIL' } }, { until: { gt: now } }] },
    orderBy: { createdAt: 'desc' },
    take: 500,
  })
  const skus = new Map((await prisma.product.findMany({ where: { id: { in: rows.map((r) => r.productId) } }, select: { id: true, sku: true } }))
    .map((p) => [p.id, p.sku]))
  return {
    snoozes: rows.map((r) => ({
      productId: r.productId, sku: skus.get(r.productId) ?? null, mode: r.mode as SnoozeMode, until: r.until?.toISOString() ?? null,
      levelAtSnooze: r.levelAtSnooze, createdAt: r.createdAt.toISOString(),
    })),
  }
}

/** Snooze or mute one SKU for this person (a second snooze of the same SKU replaces the first). */
export async function snoozeSku(userId: string, productId: string, body: unknown, now = new Date()): Promise<{ snooze: SnoozeView }> {
  const b = (body && typeof body === 'object' && !Array.isArray(body) ? body : {}) as Record<string, unknown>
  const { mode, until } = snoozeFor(b.for, now)
  const product = await prisma.product.findFirst({ where: { id: productId }, select: { id: true, sku: true } })
  if (!product) throw new SupplyAlertError(404, 'NOT_FOUND', 'No such SKU in this business')
  const last = (await readLastSupplyStatuses(prisma, [productId])).get(productId)
  const levelAtSnooze = last && isSupplyLevel(last.level) ? last.level : null
  if (mode === 'LEVEL_CHANGE' && !levelAtSnooze) {
    throw new SupplyAlertError(409, 'NO_LEVEL', 'This SKU has no supply level yet, so "Until it changes" has nothing to wait for. Pick 1 or 3 days.')
  }
  const data = { mode, until, levelAtSnooze }
  const row = await prisma.supplyAlertSnooze.upsert({
    where: { userId_productId: { workspaceId: workspaceIdForQuery(), userId, productId } },
    create: { userId, productId, ...data },
    update: data,
  })
  return {
    snooze: { productId, sku: product.sku, mode, until: row.until?.toISOString() ?? null, levelAtSnooze: row.levelAtSnooze, createdAt: row.createdAt.toISOString() },
  }
}

/** Undo (the toast) or unmute: this person hears about the SKU again. A JSON answer, so a replay never reads 404. */
export async function unsnoozeSku(userId: string, productId: string): Promise<{ ok: true; removed: number }> {
  const { count } = await prisma.supplyAlertSnooze.deleteMany({ where: { userId, productId } })
  return { ok: true, removed: count }
}

/**
 * A mail that left came back: the mail service said so at Nexus's mail door (`messages/sources/mail/receive-mail.ts`), in the business
 * in context. Only a row that counted as sent becomes BOUNCED. → how many (0 = no alert of this business has this id).
 */
export async function markMailBounced(providerMessageId: string): Promise<number> {
  const { count } = await prisma.supplyAlertDelivery.updateMany({ where: { providerMessageId, channel: 'EMAIL', status: 'SENT' }, data: { status: 'BOUNCED', error: 'The mail came back: this address takes no mail from us.' } })
  return count
}

// ── Deliveries (the dedupe + the log) ───────────────────────────────────────────────────────────────────────────

export interface DeliveryClaim {
  kind: DeliveryKind
  channel: AlertChannel
  recipient?: string
  productId?: string | null
  sku?: string | null
  fromLevel?: SupplyLevel | null
  level?: AlertLevel | null
  eventId?: string | null
  dayKey: string
  pressId?: string | null
  /** A DIGEST row that tells again of SKUs that stayed at their level (`sendSupplyRepeats`). */
  repeat?: boolean
  status?: Extract<DeliveryStatus, 'PENDING' | 'WAITING' | 'SKIPPED'>
  skipReason?: string | null
}

/**
 * Claim one alert on one channel for one recipient (FB-7, before it sends). → the new row, or null when the same alert
 * was claimed already (the database's unique key decides, so two workers never both send).
 */
export async function claimDelivery(c: DeliveryClaim) {
  try {
    return await prisma.supplyAlertDelivery.create({
      data: {
        kind: c.kind, channel: c.channel, recipient: c.recipient ?? '', productId: c.productId ?? null, sku: c.sku ?? null,
        fromLevel: c.fromLevel ?? null, level: c.level ?? null, eventId: c.eventId ?? null, dayKey: c.dayKey,
        dedupeKey: deliveryDedupeKey(c), status: c.status ?? 'PENDING', skipReason: c.skipReason ?? null,
      },
    })
  } catch (err) {
    if (isUniqueViolation(err)) return null
    throw err
  }
}

export interface DeliveryView {
  id: string; kind: string; channel: string; recipient: string; productId: string | null; sku: string | null
  fromLevel: string | null; level: string | null; status: string; attempts: number; answerStatus: number | null
  answerMs: number | null; error: string | null; skipReason: string | null; dayKey: string; sentAt: string | null; createdAt: string
}

const PAGE_MAX = 200

/** GET deliveries, newest first (X15 "Sent", X17 failed / bounced). Filters: status, channel, kind; cursor = a row id. */
export async function listDeliveries(q: Record<string, unknown>): Promise<{ deliveries: DeliveryView[]; nextCursor: string | null }> {
  const pick = <T extends string>(v: unknown, allowed: readonly T[], field: string): T[] | undefined => {
    if (v === undefined || v === '') return undefined
    const list = String(v).split(',').map((x) => x.trim()).filter(Boolean)
    const bad = list.filter((x) => !(allowed as readonly string[]).includes(x))
    if (bad.length) throw refused(`${field}: ${allowed.join(', ')}`)
    return list as T[]
  }
  const status = pick(q.status, DELIVERY_STATUSES, 'status')
  const channel = pick(q.channel, ALERT_CHANNELS, 'channel')
  const kind = pick(q.kind, DELIVERY_KINDS, 'kind')
  const limitRaw = q.limit === undefined || q.limit === '' ? 50 : Number(q.limit)
  if (!Number.isInteger(limitRaw) || limitRaw < 1 || limitRaw > PAGE_MAX) throw refused(`limit: 1–${PAGE_MAX}`)
  const cursor = typeof q.cursor === 'string' && q.cursor.trim() ? q.cursor.trim() : null
  const rows = await prisma.supplyAlertDelivery.findMany({
    where: { ...(status ? { status: { in: status } } : {}), ...(channel ? { channel: { in: channel } } : {}), ...(kind ? { kind: { in: kind } } : {}) },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    take: limitRaw + 1,
    ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
  })
  const page = rows.slice(0, limitRaw)
  return {
    deliveries: page.map((r) => ({
      id: r.id, kind: r.kind, channel: r.channel, recipient: r.recipient, productId: r.productId, sku: r.sku,
      fromLevel: r.fromLevel, level: r.level, status: r.status, attempts: r.attempts, answerStatus: r.answerStatus,
      answerMs: r.answerMs, error: r.error, skipReason: r.skipReason, dayKey: r.dayKey,
      sentAt: r.sentAt?.toISOString() ?? null, createdAt: r.createdAt.toISOString(),
    })),
    nextCursor: rows.length > limitRaw ? page[page.length - 1]!.id : null,
  }
}
