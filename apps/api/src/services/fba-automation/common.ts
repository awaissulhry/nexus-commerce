/**
 * FBA automation (visual pass B5b–d) — the words, shapes and small helpers the run, the proposals, the rules and the
 * routes share. Spec: docs/fulfillment-redesign/outbound-v2/visual/notes/P3-backend.md PR5b–5d, P2-fba-spec.md §B.
 * Tables (20261214c): FbaAutomationRule, FbaAutomationRun, FbaAutomationSkuSnapshot, FbaAutomationProposal; business
 * numbers BrandSettings.fba* / fbaAuto*; business level AutomationSwitch 'fba-send' (catalog N18).
 *
 * Hard rules every file here keeps: the run never calls Amazon and never writes an FBA quantity; Approve only makes or
 * adds to a DRAFT (draft.service.ts `addToDraftIn`), it never sends.
 */
import type { Prisma } from '@prisma/client'
import type { CaseCount } from '@nexus/shared/stock-cases'
import type { FbaLineCap } from '@nexus/shared/fba-cap-reason'
import { FBA_EVENT_MAX_PRODUCTS } from '@nexus/shared/fba-send'
import { workspaceIdForQuery } from '@nexus/database/workspace-context'
import { publishEvent } from '../../lib/events/publish.js'

export type Tx = Prisma.TransactionClient

/**
 * The levels (FB-11, boards F32/F34): Off · Watch · Propose · Auto within limits. "Watch" is stored as OBSERVE (the
 * shared automation vocabulary, automation-levels.ts): both words are accepted, the FBA routes answer WATCH.
 * AUTO is born OFF and needs the server switch NEXUS_ENABLE_FBA_AUTO_LEVEL=1 AND the Owner to be set (O11). With the
 * switch off a stored AUTO acts exactly as PROPOSE. In this build AUTO acts as PROPOSE in every way (cards a person
 * approves) and in addition records one limits decision per send (FbaSendDecision); booking a send is FB-17.
 */
export const FBA_AUTO_LEVELS = ['OFF', 'OBSERVE', 'PROPOSE', 'AUTO'] as const
export type FbaAutoLevel = (typeof FBA_AUTO_LEVELS)[number]
/** The words on the page (F32 ladder). */
export const FBA_LEVEL_WORDS: Record<FbaAutoLevel, string> = { OFF: 'Off', OBSERVE: 'Watch', PROPOSE: 'Propose', AUTO: 'Auto within limits' }
/** The server switch for AUTO (default off). */
export const FBA_AUTO_LEVEL_FLAG = 'NEXUS_ENABLE_FBA_AUTO_LEVEL'
export const fbaAutoLevelEnabled = (): boolean => process.env[FBA_AUTO_LEVEL_FLAG] === '1'
export const FBA_AUTO_SCOPES = ['BUSINESS', 'BRAND', 'SKU'] as const
export type FbaAutoScope = (typeof FBA_AUTO_SCOPES)[number]
export const FBA_AUTO_DECISIONS = ['PROPOSE', 'OBSERVE', 'OK', 'SKIP', 'IN_DRAFT', 'CAPPED', 'BELOW_MIN'] as const
export type FbaAutoDecision = (typeof FBA_AUTO_DECISIONS)[number]
export const FBA_PROPOSAL_STATUSES = ['PENDING', 'OBSERVED', 'APPROVED', 'SKIPPED', 'EXPIRED'] as const
export type FbaProposalStatus = (typeof FBA_PROPOSAL_STATUSES)[number]
export type FbaRunStatus = 'RUNNING' | 'DONE' | 'SKIPPED' | 'FAILED'

/** The CronRun.jobName and the catalog's cron name (N18). */
export const FBA_AUTOMATION_JOB = 'fba-automation'
/** An undecided proposal expires after this many days (a rerun expires it sooner). */
export const FBA_PROPOSAL_TTL_DAYS = 3
/** Runs (and their snapshots) are kept this long; approved proposals outlive them. */
export const FBA_RUN_KEEP_DAYS = 90
export const DAY_MS = 24 * 60 * 60 * 1000

const RANK: Record<FbaAutoLevel, number> = { OFF: 0, OBSERVE: 1, PROPOSE: 2, AUTO: 3 }
export const isFbaAutoLevel = (v: unknown): v is FbaAutoLevel => typeof v === 'string' && (FBA_AUTO_LEVELS as readonly string[]).includes(v)
/** The lowest of the levels: a rule never does more than its business, its server, or what was asked. */
export function lowestLevel(...levels: FbaAutoLevel[]): FbaAutoLevel {
  return levels.reduce((low, level) => (RANK[level] < RANK[low] ? level : low), 'AUTO' as FbaAutoLevel)
}
/** A level as sent: WATCH (the new word) or OBSERVE → OBSERVE; null when it is no level. */
export function fbaLevelIn(v: unknown): FbaAutoLevel | null {
  if (v === 'WATCH') return 'OBSERVE'
  return isFbaAutoLevel(v) ? v : null
}
/** A level as the FBA routes answer it: OBSERVE → WATCH (no stored row is rewritten). */
export function fbaLevelOut(level: string): string {
  return level === 'OBSERVE' ? 'WATCH' : level
}
/** With the server switch off, AUTO acts exactly as PROPOSE. */
export const underAutoSwitch = (level: FbaAutoLevel): FbaAutoLevel => (level === 'AUTO' && !fbaAutoLevelEnabled() ? 'PROPOSE' : level)
/**
 * Turning on Auto within limits (a rule or the business): the server switch must be on AND the actor the Owner.
 * Throws REFUSED (switch off) or FORBIDDEN (not the Owner).
 */
export function assertMayTurnOnAuto(who: { isOwner?: boolean }): void {
  if (!fbaAutoLevelEnabled()) throw new FbaAutoError('REFUSED', 'Auto within limits is off on this server: it acts as Propose until the Owner turns the server switch on')
  if (!who.isOwner) throw new FbaAutoError('FORBIDDEN', 'Only the Owner turns on Auto within limits')
}

/** One line of a proposal (FbaAutomationProposal.lines). */
export interface FbaProposalLine {
  productId: string
  sku: string
  cases: CaseCount[]
  looseUnits: number
  units: number
  /** The snapshot that explains it (FbaAutomationSkuSnapshot.id); null for a line carried from an earlier proposal. */
  snapshotId: string | null
  /** A person took this line out (Skip on one row); never added to the draft. */
  skipped: boolean
  skipReason?: string | null
  /** The skip snoozed this SKU too (snooze.service.ts). When the snooze is over, no run carries the skipped line on. */
  snoozed?: boolean
  /** What the run proposed, kept when a person edits the line. */
  proposedUnits: number
  editedBy?: string | null
  editedAt?: string | null
  editReason?: string | null
  /** Set by Approve: added to the draft, or refused (the SKU was already in the open draft). */
  inDraft?: boolean
  refused?: string | null
  /** FB-13a: why the run sent less than Amazon needs, as it was at the run (and which PO refills it); null = not capped. */
  cap?: FbaLineCap | null
}

export function linesOf(value: unknown): FbaProposalLine[] {
  return Array.isArray(value) ? (value as FbaProposalLine[]) : []
}

export const activeLines = (lines: readonly FbaProposalLine[]) => lines.filter((line) => !line.skipped && line.units > 0)
export const totalsOf = (lines: readonly FbaProposalLine[]) => {
  const active = activeLines(lines)
  return { units: active.reduce((n, line) => n + line.units, 0), skus: active.length }
}

/** An answer the routes map to a status: `{ ok: false, code, error }`. */
/** COMES_LATER (FB-13): a fix that books or calls Amazon — it comes with FB-17 and changes nothing now. */
/** CHANGED (FB-17d): the save named the updatedAt it read (`expectUpdatedAt`) and the row is newer — nothing was saved. */
export type FbaAutoErrorCode = 'NOT_FOUND' | 'REFUSED' | 'WRONG_STATE' | 'KILL_SWITCH' | 'FORBIDDEN' | 'CONFLICT' | 'ALREADY_IN_DRAFT' | 'COMES_LATER' | 'CHANGED'
const HTTP: Record<FbaAutoErrorCode, number> = {
  NOT_FOUND: 404, REFUSED: 400, WRONG_STATE: 409, KILL_SWITCH: 409, FORBIDDEN: 403, CONFLICT: 409, ALREADY_IN_DRAFT: 409, COMES_LATER: 409, CHANGED: 409,
}
export class FbaAutoError extends Error {
  constructor(readonly code: FbaAutoErrorCode, message: string) {
    super(message)
    this.name = 'FbaAutoError'
  }
  get httpStatus(): number { return HTTP[this.code] }
}

/* ── stale writes (FB-17d) ─────────────────────────────────────────────────────────────────────── */

/**
 * The `expectUpdatedAt` a save sent: undefined = not sent (no check, as before); null = "I read it never saved"; else the
 * ISO instant the screen read. Anything else is refused in words (400).
 */
export function expectedUpdatedAtOf(body: unknown): Date | null | undefined {
  if (!body || typeof body !== 'object' || Array.isArray(body) || !('expectUpdatedAt' in body)) return undefined
  const v = (body as Record<string, unknown>).expectUpdatedAt
  if (v === undefined) return undefined
  if (v === null) return null
  const at = typeof v === 'string' ? new Date(v) : null
  if (!at || Number.isNaN(at.getTime())) throw new FbaAutoError('REFUSED', 'expectUpdatedAt: the updatedAt you read (an ISO date-time), or null when it was never saved')
  return at
}

/** The body without `expectUpdatedAt` (it is never a field to save). */
export function withoutExpect<T>(body: T): T {
  if (!body || typeof body !== 'object' || Array.isArray(body) || !('expectUpdatedAt' in body)) return body
  const { expectUpdatedAt: _drop, ...rest } = body as Record<string, unknown>
  return rest as T
}

/** "Changed by someone else: <what> was saved at … by …. Read it again." — the words of the other F routes (claims, boxes). */
export function changedError(what: string, at: Date | null, by: string | null = null): FbaAutoError {
  return new FbaAutoError('CHANGED', `Changed by someone else: ${what} ${at ? `was saved at ${at.toISOString()}${by ? ` by ${by}` : ''}` : 'is no longer as you read it'}. Nothing was saved. Read it again.`)
}

/** Refuse (409 CHANGED) when a save named an updatedAt and the row's is another one. Not sent → no check. */
export function assertNotChanged(expected: Date | null | undefined, current: Date | null, what: string, by: string | null = null): void {
  if (expected === undefined) return
  if ((expected?.getTime() ?? null) !== (current?.getTime() ?? null)) throw changedError(what, current, by)
}

/** FB-17: the emergency stop's record in BrandSettings.fbaAutoLimits (who pressed it, when) — never a limit key. */
export const FBA_STOP_KEY = 'emergencyStop'

/** Who acts: a person's e-mail (or id), or the cron. */
export interface FbaAutoActor { actor: string; userId: string | null; isOwner?: boolean }

/* ── Rome time ────────────────────────────────────────────────────────────────────────────────── */

const romeParts = (now: Date) => {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Europe/Rome', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(now)
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? '00'
  return { day: `${get('year')}-${get('month')}-${get('day')}`, time: `${get('hour')}:${get('minute')}` }
}
/** The Rome day of an instant, YYYY-MM-DD. */
export const romeDay = (now: Date): string => romeParts(now).day
/** The Rome wall-clock time of an instant, HH:MM (24 h). */
export const romeTime = (now: Date): string => romeParts(now).time
/** A YYYY-MM-DD day as the Date a `@db.Date` column stores. */
export const dayDate = (day: string): Date => new Date(`${day}T00:00:00.000Z`)
export const addDays = (day: string, n: number): string => new Date(dayDate(day).getTime() + n * DAY_MS).toISOString().slice(0, 10)

/**
 * The daily run time (Rome) when a business has stored none: 02:00 since FBA v3 FB-10 (lead pick "02:00 everywhere";
 * the BrandSettings column default moved with it in 20261214g). A business whose row holds a time keeps it.
 */
export const FBA_AUTO_RUN_AT_DEFAULT = '02:00'

/** "HH:MM", 00:00–23:59. */
export const isRunAt = (v: unknown): v is string => typeof v === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(v)

/**
 * The next time the daily run is due, as an instant: today's Rome `runAt` when it is still ahead, else tomorrow's.
 * Works across summer time: it searches the UTC hour that shows `runAt` in Rome on that day.
 */
export function nextRunAt(now: Date, runAt: string): string {
  const today = romeDay(now)
  for (const day of [today, addDays(today, 1), addDays(today, 2)]) {
    for (const offsetHours of [1, 2]) {
      const [h, m] = runAt.split(':').map(Number)
      const at = new Date(Date.UTC(Number(day.slice(0, 4)), Number(day.slice(5, 7)) - 1, Number(day.slice(8, 10)), h - offsetHours, m))
      if (romeDay(at) === day && romeTime(at) === runAt && at.getTime() > now.getTime()) return at.toISOString()
    }
  }
  return new Date(now.getTime() + DAY_MS).toISOString()
}

/* ── events ───────────────────────────────────────────────────────────────────────────────────── */

export async function publishRunFinished(tx: Tx, run: { runId: string; ruleId: string; status: 'DONE' | 'SKIPPED' | 'FAILED'; proposals: number; skipped: number }): Promise<void> {
  await publishEvent(tx, 'fba.automation_run', run)
}

export async function publishProposalChanged(tx: Tx, p: { id: string; ruleId: string; status: FbaProposalStatus; planId: string | null; lines: readonly FbaProposalLine[] }): Promise<void> {
  await publishEvent(tx, 'fba.proposal_changed', {
    proposalId: p.id, ruleId: p.ruleId, status: p.status, planId: p.planId,
    productIds: [...new Set(p.lines.map((line) => line.productId))].slice(0, FBA_EVENT_MAX_PRODUCTS),
  })
}

/** One PENDING per rule + From + market: every writer of a proposal for that key waits for the others here. */
export async function lockProposalKey(tx: Tx, ruleId: string, fromLocationId: string, market: string): Promise<void> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${JSON.stringify(['nexus-fba-auto-proposal', workspaceIdForQuery(), ruleId, fromLocationId, market])}, 0))`
}
