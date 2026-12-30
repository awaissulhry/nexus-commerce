import { businessDate } from '@nexus/factory-domain/core/time'
import { compareFingerprints, DRILL_KEYS, drillProblems, drillResultOf, parseFingerprint, type DrillCheck, type Fingerprint } from '@nexus/factory-domain/ops/drills'
import type { Drill, DrillStatus, FingerprintAnswer, SecurityFacts, StatusLine, TwoFactorChange, TwoFactorList, TwoFactorPreview, TwoFactorRole } from './api'
import type { PriceHolderRole, PriceHolders } from './api' // F-CP-145
import { formatNumber } from '../../../lib/i18n/format'
import type { Locale } from '../../../lib/i18n/locales'
import type { SecurityDepthModel } from './sessions/view/SecurityDepth'

/**
 * Admin › Access › Security & health (SCR-166; design admin.security; B-W2a-36, PLT-045, PLT-214): pure rules of the
 * page. It reads one answer (`GET /admin/security`) and, for a reader with roles.view, the roles' two-factor rules. Its
 * sections, in the design's order: Is everything working? (W0), Sign-in rules (W2a: passwords and lockout fixed and
 * shown, two-factor per role in the list frame), Backups and restore drills (W2a: the proof the data can come back),
 * Protection in place (W0: facts, not settings). B-W2b-413: Session lengths, Actions that ask for a fresh code and Security
 * events (`depth`). Jobs and SSO are later waves (one line says so).
 */

/** A read: still loading, done, failed (a message key), or not this person's to read (the section is absent). */
export type Read<T> = { state: 'loading' } | { state: 'ok'; value: T } | { state: 'failed'; problem: string } | { state: 'no-right' }
export const LOADING: Read<never> = { state: 'loading' }

export type Dialog =
  | { kind: 'none' }
  | { kind: 'drill'; form: DrillForm; source: Read<FingerprintAnswer>; busy: boolean; problem: string | null; tried: boolean }
  | { kind: 'twoFactor'; changes: TwoFactorChange[]; requireMfa: boolean; preview: Read<TwoFactorPreview>; busy: boolean; problem: string | null; reason: string }

export const NO_DIALOG: Dialog = { kind: 'none' }

export interface SecurityViewModel {
  prefix: string
  facts: Read<SecurityFacts>
  twoFactor: Read<TwoFactorList>
  /** THIS database's fingerprint as of a time (for a copy restored here); null until asked. */
  fingerprint: Read<FingerprintAnswer> | null
  dialog: Dialog
  notice: { key: string; tone: 'success' | 'warning' | 'danger'; params?: Record<string, string | number> } | null
  /** Rows ticked at first (design fixtures). */
  selected?: readonly string[]
  /** The live stream's state, in words. */
  live?: 'connecting' | 'live' | 'offline'
  /** B-W2b-413: the W2b sections (sessions/view/SecurityDepth). */
  depth?: SecurityDepthModel
  /**
   * F-CP-145 (the money wall, Owner O3): "Who sees prices" — read only for a person who sees prices and may see users; absent (or
   * no-right) for anyone else: no card, no call.
   */
  priceHolders?: Read<PriceHolders>
  /** F-CP-145: roles.manage — "Make a role that sees prices only ›" opens New role on Finance (else held in words). */
  canMakeRole?: boolean
}

// ---- Is everything working? ------------------------------------------------------------------------------------------

export const STATUS_TONE = { ok: 'success', warning: 'warning', failing: 'danger', needs: 'warning', unknown: 'neutral' } as const

/** The band's one line: never "all working" while a part is not watched; a failing part first. */
export function overallOf(status: readonly StatusLine[]): { key: string; params: Record<string, number> } {
  const failing = status.filter((line) => line.state === 'failing').length
  const attention = status.filter((line) => line.state === 'warning' || line.state === 'needs').length
  const unknown = status.filter((line) => line.state === 'unknown').length
  const ok = status.filter((line) => line.state === 'ok').length
  if (failing > 0) return { key: 'sec.overall.failing', params: { count: failing } }
  if (attention > 0) return { key: 'sec.overall.attention', params: { count: attention } }
  if (unknown > 0) return { key: 'sec.overall.partly', params: { ok, unknown } }
  return { key: 'sec.overall.all', params: { ok } }
}

/**
 * gh-b-6 (glitch hunt 12-07, B15): an own server (the API's `server: 'own'`) has no database or file provider. Its backups are
 * the copies made on its own machine, known by the note of its script (`backups.last`); its files are kept in a folder on its own disk (the files
 * account is FAKE in the data, the one real store in truth); its disk is safe at rest only by the machine's own encryption.
 */
export const isOwnServer = (facts: Pick<SecurityFacts, 'server'>): boolean => facts.server === 'own'

/**
 * gh-b-24 (S2's look V01-P20): the oldest waiting event's age readable — minutes under 2 hours, hours under 2 days, then days
 * ("the oldest for 39 days", never "for 57324 minutes"); whole units, rounded down.
 */
export function lateJobsWords(count: number, minutes: number): { key: string; params: Record<string, number> } {
  if (minutes < 120) return { key: 'sec.status.jobs.late', params: { count, minutes } }
  if (minutes < 2 * 24 * 60) return { key: 'sec.status.jobs.lateHours', params: { count, hours: Math.floor(minutes / 60) } }
  return { key: 'sec.status.jobs.lateDays', params: { count, days: Math.floor(minutes / (24 * 60)) } }
}

export type LastBackup = SecurityFacts['backups']['last']
const BACKUP_KEY = { ok: 'ownOk', here_only: 'ownHereOnly', copy_late: 'ownCopyLate', late: 'ownLate', damaged: 'ownDamaged' } as const

/** An own server's last nightly copy in words: as the note of its script says; without a note, that there is none. */
export function backupWords(last: LastBackup): { key: string; params: Record<string, string>; at?: string } {
  if (!last) return { key: 'sec.status.backups.own', params: {} }
  if (!last.finishedAt) return { key: 'sec.status.backups.ownNever', params: {} }
  return { key: `sec.status.backups.${BACKUP_KEY[last.state]}`, params: {}, at: last.finishedAt }
}

/** The build that runs, since when, and what stopped the next one. */
export function versionWords(update: SecurityFacts['update']): { key: string; params: Record<string, string | number>; at?: string } {
  if (!update) return { key: 'sec.status.version.off', params: {} }
  const params = { build: update.build ?? '?', wanted: update.wanted ?? '?', free: update.free ?? 0, need: update.need ?? 0 }
  return { key: `sec.status.version.${update.state}`, params, ...(update.runsSince ? { at: update.runsSince } : {}) }
}

/** A size in the reader's numbers: "2.4 GB", "310 MB". */
export function sizeWords(bytes: number, locale: Locale): string {
  const big = bytes >= 1_000_000_000
  return `${formatNumber(bytes / (big ? 1_000_000_000 : 1_000_000), locale, { maximumFractionDigits: big ? 1 : 0 })} ${big ? 'GB' : 'MB'}`
}

/** Each part's line in words: a message key with its values (the drill's from the drill's own state); `own`: an own server's. */
export function statusWords(line: StatusLine, drill: DrillStatus, own = false, last: LastBackup = null, update: SecurityFacts['update'] = null): { key: string; params: Record<string, string | number>; /** A time the line names. */ at?: string } {
  switch (line.part) {
    case 'jobs':
      if (line.state === 'failing') return { key: 'sec.status.jobs.failing', params: { count: line.count ?? 0 } }
      if (line.state === 'warning') return lateJobsWords(line.count ?? 0, line.minutes ?? 0)
      return { key: 'sec.status.jobs.ok', params: { count: line.count ?? 0 } }
    case 'files': {
      if (line.state === 'needs') return { key: 'sec.status.files.none', params: {} }
      if (line.state === 'failing') return { key: 'sec.status.files.paused', params: {} }
      // gh-b-6 (B14): the own server's FAKE store is its own folder, not a test.
      const kind = line.mode === 'LIVE' ? 'live' : own && line.mode === 'FAKE' ? 'server' : 'test'
      if (!line.count) return { key: `sec.status.files.${kind}Clean`, params: {} }
      return { key: `sec.status.files.${kind}`, params: { count: line.count } }
    }
    case 'space':
      return { key: `sec.status.space.${line.state === 'ok' ? 'ok' : line.state === 'warning' ? 'filling' : 'full'}`, params: { free: line.count ?? 0, total: line.of ?? 0 } }
    case 'version':
      return versionWords(update)
    case 'backups':
      return own ? backupWords(last) : { key: `sec.status.backups.${line.state}`, params: {} }
    case 'drill':
      return drillWords(drill)
    // B-W2b-415: every cron writes its run; failing, missed or stuck jobs are counted (Jobs and integrations, #jobs).
    case 'scheduled':
      if (line.state === 'failing') return { key: 'sec.status.scheduled.failing', params: { count: line.count ?? 0 } }
      if (line.state === 'warning') return { key: 'sec.status.scheduled.late', params: { count: line.count ?? 0 } }
      return { key: `sec.status.scheduled.${line.state === 'ok' ? 'ok' : 'unknown'}`, params: {} }
    default:
      return { key: `sec.status.${line.part}.${line.state}`, params: {} }
  }
}

/** The restore drill's state in words ("82 days ago — due in 8 days"). */
export function drillWords(drill: DrillStatus): { key: string; params: Record<string, string | number> } {
  const days = { ago: drill.daysAgo ?? 0, left: Math.abs(drill.daysLeft ?? 0) }
  switch (drill.state) {
    case 'none':
      return { key: 'sec.drill.state.none', params: {} }
    case 'failed':
      return { key: 'sec.drill.state.failed', params: days }
    case 'overdue':
      return { key: 'sec.drill.state.overdue', params: days }
    case 'due_soon':
      return { key: 'sec.drill.state.dueSoon', params: days }
    default:
      return { key: 'sec.drill.state.ok', params: days }
  }
}

/**
 * Where each status line's detail lives: a section of this page (`#…`), or an Admin page by its path INSIDE Admin (the view
 * builds the address with adminHref, which adds `/admin`; B-W2b-F56: `/admin/connections` here made `/admin/admin/connections`).
 */
export const STATUS_LINKS: Readonly<Partial<Record<StatusLine['part'], string>>> = { files: '/connections', drill: '#backups', backups: '#backups', scheduled: '#jobs' }

// ---- Sign-in rules: two-factor per role ------------------------------------------------------------------------------

/** Why a row's box is held (a message key), or null when it may be ticked. */
export function rowHeld(role: TwoFactorRole, canChange: boolean): string | null {
  if (!canChange) return 'sec.tf.held.right'
  if (role.heldByMe) return 'sec.tf.held.mine'
  return null
}

/** Whether this role can take the change by its own content (the server weighs the rest: versions, the lock-out rule). */
export const canTake = (role: TwoFactorRole, requireMfa: boolean): boolean =>
  !role.heldByMe && (requireMfa ? !role.requireMfa : role.requireMfa && role.lock === null)

/** The changes of a bulk action over the ticked rows: only the rows that can take it. */
export function changesFor(roles: readonly TwoFactorRole[], selected: readonly string[], requireMfa: boolean): TwoFactorChange[] {
  const ticked = new Set(selected)
  return roles.filter((role) => ticked.has(role.id) && canTake(role, requireMfa)).map((role) => ({ roleId: role.id, version: role.version, requireMfa }))
}

/** A bulk action's held reason over the ticked rows (none of them can take it), or null. */
export function bulkHeld(roles: readonly TwoFactorRole[], selected: readonly string[], requireMfa: boolean): string | null {
  return changesFor(roles, selected, requireMfa).length > 0 ? null : requireMfa ? 'sec.tf.bulk.held.ask' : 'sec.tf.bulk.held.stop'
}

/** Holders without two-factor (asked at their next sign-in while the role asks for it). */
export const withoutTwoFactor = (role: TwoFactorRole) => role.holders.filter((holder) => !holder.twoFactor)

/** A refusal of a change in words: its code's message key, and the role it is about (by the change's index). */
export function refusalWords(preview: TwoFactorPreview, changes: readonly TwoFactorChange[], roles: readonly TwoFactorRole[]): Array<{ key: string; role: string | null }> {
  return preview.refusals.map((refusal) => {
    const index = /^changes\/(\d+)$/.exec(refusal.path)?.[1]
    const change = index === undefined ? undefined : changes[Number(index)]
    return { key: `sec.tf.refusal.${refusal.code}`, role: change ? (roles.find((role) => role.id === change.roleId)?.name ?? null) : null }
  })
}

// ---- Backups and restore drills --------------------------------------------------------------------------------------

export interface DrillForm {
  drilledOn: string
  environment: string
  /** ISO instant of the backup restored. */
  backupAt: string
  /** The restored copy's fingerprint line, pasted. */
  restored: string
  durationMinutes: string
  notes: string
  evidence: { name: string; size: number } | null
}

export const emptyDrillForm = (now: Date): DrillForm => ({ drilledOn: businessDate(now), environment: '', backupAt: '', restored: '', durationMinutes: '', notes: '', evidence: null })

/** What is wrong with the form (field → message key), from factory-domain's own rules. */
export function drillFormErrors(form: DrillForm, now: Date): Partial<Record<keyof DrillForm, string>> {
  const errors: Partial<Record<keyof DrillForm, string>> = {}
  if (form.environment.trim() === '') errors.environment = 'sec.drill.error.environment'
  if (form.backupAt === '') errors.backupAt = 'sec.drill.error.backupAt'
  if (form.restored.trim() === '') errors.restored = 'sec.drill.error.restoredEmpty'
  else if (parseFingerprint(form.restored).issues.length > 0) errors.restored = 'sec.drill.error.restored'
  if (form.durationMinutes !== '' && !/^\d{1,5}$/.test(form.durationMinutes)) errors.durationMinutes = 'sec.drill.error.duration'
  if (form.backupAt !== '' && form.environment.trim() !== '') {
    const duration = form.durationMinutes === '' || !/^\d{1,5}$/.test(form.durationMinutes) ? null : Number(form.durationMinutes)
    for (const issue of drillProblems({ drilledOn: form.drilledOn, environment: form.environment, backupAt: new Date(form.backupAt), durationMinutes: duration, notes: form.notes }, now)) {
      const field = issue.path as keyof DrillForm
      if (errors[field]) continue
      errors[field] =
        field === 'environment' ? 'sec.drill.error.production' : field === 'drilledOn' ? 'sec.drill.error.future' : field === 'backupAt' ? 'sec.drill.error.backupLater' : field === 'notes' ? 'sec.drill.error.notes' : 'sec.drill.error.duration'
    }
  }
  return errors
}

/** The comparison the dialog shows before saving: this database's fingerprint at the backup's time beside the pasted one. */
export function drillPreview(form: DrillForm, source: FingerprintAnswer | null): { checks: DrillCheck[]; result: 'PASSED' | 'FAILED' } | null {
  const restored = parseFingerprint(form.restored).fingerprint
  if (!restored || !source) return null
  const checks = compareFingerprints(source.fingerprint as Fingerprint, restored)
  return { checks, result: drillResultOf(checks) }
}

/** A drill's checks matched out of how many ("5 of 5 matched"). */
export const matchedOf = (drill: Pick<Drill, 'checks'>) => ({ matched: drill.checks.filter((check) => check.match).length, of: drill.checks.length })

/** The words of a key a drill compared (older drills may name keys of their own: drawn as they are). */
export const keyWord = (key: string): string => ((DRILL_KEYS as readonly string[]).includes(key) ? `sec.drill.key.${key}` : key)

/** A checksum in groups of four, easier to compare by eye. */
export const grouped = (checksum: string | null): string => (checksum ? (checksum.match(/.{1,4}/g) ?? [checksum]).join(' ') : '—')

// ---- the page's abilities ------------------------------------------------------------------------------------------

export function securityCan(held: ReadonlySet<string>) {
  return {
    view: held.has('security.view'),
    record: held.has('security.drills.record'),
    roles: held.has('roles.view'),
    changeRoles: held.has('roles.manage'),
    // F-CP-145: "Who sees prices" is itself behind the money wall (users.view and the price grain; the API answers 403 otherwise).
    prices: held.has('users.view') && held.has('money.price'),
  }
}

// ---- F-CP-145 (customer page plan O3; design 11-money §4.4): "Who sees prices" ---------------------------------------------------

/** Where "Make a role that sees prices only ›" goes: Admin › Roles with New role started on Finance (the Owner keeps only the price). */
export const MAKE_PRICE_ROLE = '/roles?new=finance'

/** The money a role sees, in the catalogue's order (an unknown grain is left out): keys of `admin` `grains.short.*`. */
export const GRAIN_ORDER = ['price', 'cost', 'margin', 'wages', 'pay'] as const
export const grainsShown = (role: Pick<PriceHolderRole, 'grains'>): string[] => GRAIN_ORDER.filter((grain) => role.grains.includes(grain))

/** A role's reach in words: all customers, or how many (and the companies when not all). Keys of `admin-security`. */
export function reachWords(role: Pick<PriceHolderRole, 'allCustomers' | 'customers' | 'allCompanies' | 'companies'>): { key: string; params?: Record<string, number> }[] {
  const words: { key: string; params?: Record<string, number> }[] = [role.allCustomers ? { key: 'sec.priceHolders.reach.all' } : { key: 'sec.priceHolders.reach.some', params: { count: role.customers } }]
  if (!role.allCompanies) words.push({ key: 'sec.priceHolders.reach.companies', params: { count: role.companies } })
  return words
}

/** How many people see our prices: the office people listed and the outside accountants. */
export const priceHolderCount = (answer: Pick<PriceHolders, 'people' | 'guests'>): number => answer.people.length + answer.guests.length

/** The people without two-factor set up (their role asks it at their next sign-in). */
export const withoutTwoFactorOf = (answer: Pick<PriceHolders, 'people'>) => answer.people.filter((person) => !person.twoFactor)
// ---- end F-CP-145
