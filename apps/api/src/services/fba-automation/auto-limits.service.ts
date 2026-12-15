/**
 * FBA v3 FB-11 — the limits "Auto within limits" keeps, and the decision record one per send (boards F32 F33 F34 F38).
 * Spec: docs/fulfillment-redesign/fba-v3/plan-notes/P1-backend.md FB-11 + §0; Owner rulings isr-v2/RULINGS.md O10, O11;
 * fba-v3/REVIEW-QUEUE.md FA picks 2 (defaults, editable), 4 (€ over-limit = the Owner, others the role), 5 (fee fixed).
 *
 *   limits     per business in BrandSettings.fbaAutoLimits (a key left out = the default, @nexus/shared/fba-limits). Any key
 *              may be lowered by whoever may change FBA settings (`inbound.manage`, the route's permission); RAISING a €
 *              limit is the Owner's alone (403). The Amazon fee stop (€0) is fixed: sending it is refused. Audit row per save.
 *   rule       a rule's own limits (FbaAutomationRule.limits) may only be LOWER: a value above the business is refused
 *              (400, with the words). The check keeps the lower of the two per key.
 *   decisions  the run writes one FbaSendDecision per card it leaves at PROPOSE or AUTO (`decisionRow`): every check, the
 *              verdict, the money. A record only — nothing here books, confirms or sends anything (FB-17 may spend only on a
 *              PASS). Read back for the run log (F38).
 *   month      what Auto has been allowed this Rome month = the estimates of the AUTO decisions that PASSED since the 1st
 *              (00:00 Rome). Until FB-17 books real sends this is the upper bound of what Auto could have spent.
 */
import { Prisma } from '@prisma/client'
import {
  FBA_AUTO_FEE_STOP_CENTS, FBA_AUTO_LIMIT_DEFAULTS, FBA_AUTO_LIMIT_KEYS, FBA_AUTO_LIMIT_RANGE, FBA_AUTO_LIMIT_WORDS,
  FBA_AUTO_MONEY_KEYS, FBA_SEND_VERDICTS, checkFbaLimits, effectiveFbaLimits, euros, fbaLimitsOf, fbaRuleLimitsOf, isFbaAutoLimitKey,
  limitWords, ruleLimitsAboveBusiness,
  type FbaAutoLimitKey, type FbaAutoLimits, type FbaLimitCheck, type FbaLimitFacts, type FbaLimitResult, type FbaLimitSend,
} from '@nexus/shared/fba-limits'
import { fbaReplaySendOf, replayFbaLimits, type FbaLimitsReplay, type FbaReplaySend } from '@nexus/shared/fba-limits-replay'
import prisma from '../../db.js'
import { auditLogService } from '../audit-log.service.js'
import {
  DAY_MS, FBA_STOP_KEY, FbaAutoError, activeLines, addDays, assertNotChanged, changedError, dayDate, expectedUpdatedAtOf, fbaAutoLevelEnabled,
  fbaLevelOut, romeDay, romeTime, withoutExpect,
  type FbaAutoActor, type FbaAutoLevel, type FbaProposalLine,
} from './common.js'
import { bookingWindowsFor, bookingsSince, sendBookingView, type FbaSendBookingView } from '../fba-inbound/booking.service.js'

const refused = (message: string) => new FbaAutoError('REFUSED', message)

/* ── business limits ──────────────────────────────────────────────────────────────────────────── */

/** The business limits now (defaults where nothing is stored). */
export async function businessLimits(): Promise<FbaAutoLimits> {
  const row = await prisma.brandSettings.findFirst({ select: { fbaAutoLimits: true } })
  return fbaLimitsOf(row?.fbaAutoLimits)
}

/** 00:00 Rome on the 1st of the Rome month of `now`, as an instant. */
export function romeMonthStart(now: Date): Date {
  const first = `${romeDay(now).slice(0, 7)}-01`
  for (const offsetHours of [1, 2]) {
    const at = new Date(dayDate(first).getTime() - offsetHours * 3_600_000)
    if (romeDay(at) === first && romeTime(at) === '00:00') return at
  }
  return dayDate(first)
}

/** What Auto has been allowed this Rome month, euro cents: the estimates of the AUTO decisions that passed. */
export async function monthToDateCents(now: Date = new Date()): Promise<number> {
  const rows = await prisma.fbaSendDecision.findMany({
    where: { level: 'AUTO', verdict: 'PASS', decidedAt: { gte: romeMonthStart(now) } },
    select: { money: true },
  })
  return rows.reduce((sum, row) => {
    const cents = (row.money as { estimateCents?: unknown } | null)?.estimateCents
    return sum + (typeof cents === 'number' && Number.isFinite(cents) ? cents : 0)
  }, 0)
}

/**
 * FB-17d: who saved the limits last and when, kept in the same row (BrandSettings.fbaAutoLimits.saved — no migration, the
 * way the emergency stop keeps its record). BrandSettings.updatedAt is not it: any FBA setting moves that.
 */
export const FBA_LIMITS_SAVED_KEY = 'saved'

const LIMITS_WORDS = {
  neverSaved: 'Nothing saved yet: these are the defaults',
  noRecord: 'Saved before Nexus kept who and when: the next save records it',
} as const

/** The limits' own stamp: the saved record, else the latest limits audit row (saves before FB-17d), else none. */
async function limitsStamp(stored: unknown): Promise<{ at: Date | null; by: string | null }> {
  const raw = stored && typeof stored === 'object' && !Array.isArray(stored) ? (stored as Record<string, unknown>)[FBA_LIMITS_SAVED_KEY] : null
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    const r = raw as Record<string, unknown>
    const at = typeof r.at === 'string' ? new Date(r.at) : null
    if (at && !Number.isNaN(at.getTime())) return { at, by: typeof r.by === 'string' ? r.by : null }
  }
  const audit = await prisma.auditLog.findFirst({
    where: { entityType: 'BrandSettings', action: 'set_fba_auto_limits' }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    select: { createdAt: true, userId: true, metadata: true },
  })
  if (!audit) return { at: null, by: null }
  const actor = (audit.metadata as Record<string, unknown> | null)?.actor
  return { at: audit.createdAt, by: typeof actor === 'string' && actor ? actor : audit.userId }
}

/**
 * FB-17d: the sends booked this Rome month (Amazon accepted the carriers — FB-17's booking facts), by Auto and by a person.
 * A send voided with Void now is not counted (Amazon refunds it); one cancelled after its window is (Amazon kept the €).
 */
export async function sendsThisMonth(now: Date = new Date()): Promise<{ count: number; byAuto: number; byPerson: number; voided: number }> {
  const all = await bookingsSince(romeMonthStart(now), now)
  const kept = all.filter((b) => b.window !== 'VOIDED')
  return { count: kept.length, byAuto: kept.filter((b) => b.bookedBy === 'AUTO').length, byPerson: kept.filter((b) => b.bookedBy === 'PERSON').length, voided: all.length - kept.length }
}

export interface FbaLimitsView {
  limits: FbaAutoLimits
  defaults: FbaAutoLimits
  /** The keys this business set itself (the rest are the defaults). */
  set: FbaAutoLimitKey[]
  source: 'BUSINESS' | 'DEFAULTS'
  words: Record<FbaAutoLimitKey, string>
  /** Fixed, never a setting: any Amazon fee above this stops Auto; pallets always go to a person. */
  fixed: { amazonFeeStopCents: number; palletsToAPerson: true }
  /** Who may change what (FA pick 4). */
  who: { raiseMoney: 'OWNER'; other: 'inbound.manage' }
  month: { from: string; usedCents: number; leftCents: number }
  /** The server switch for Auto within limits (NEXUS_ENABLE_FBA_AUTO_LEVEL); off → Auto acts as Propose. */
  autoSwitch: boolean
  /** FB-17d: when and by whom the limits were last saved; null = not known (`comingLater` says why). Send it back as
   *  `expectUpdatedAt` on the PUT to refuse a save over a newer one (409 CHANGED). */
  updatedAt: string | null
  updatedBy: string | null
  /** FB-17d: the sends booked this Rome month (Auto and a person; voided ones not counted). */
  sendsThisMonth: number
  sendsThisMonthBy: { auto: number; person: number; voided: number }
  comingLater: Record<string, string>
}

export async function readLimits(now: Date = new Date()): Promise<FbaLimitsView> {
  const row = await prisma.brandSettings.findFirst({ select: { fbaAutoLimits: true } })
  const limits = fbaLimitsOf(row?.fbaAutoLimits)
  const stored = row?.fbaAutoLimits && typeof row.fbaAutoLimits === 'object' && !Array.isArray(row.fbaAutoLimits) ? (row.fbaAutoLimits as Record<string, unknown>) : {}
  const set = FBA_AUTO_LIMIT_KEYS.filter((key) => key in stored && limits[key] === stored[key])
  const [used, stamp, sends] = await Promise.all([monthToDateCents(now), limitsStamp(row?.fbaAutoLimits), sendsThisMonth(now)])
  const unknownWhy = set.length || stamp.at ? LIMITS_WORDS.noRecord : LIMITS_WORDS.neverSaved
  return {
    limits, defaults: { ...FBA_AUTO_LIMIT_DEFAULTS }, set, source: set.length ? 'BUSINESS' : 'DEFAULTS',
    words: { ...FBA_AUTO_LIMIT_WORDS },
    fixed: { amazonFeeStopCents: FBA_AUTO_FEE_STOP_CENTS, palletsToAPerson: true },
    who: { raiseMoney: 'OWNER', other: 'inbound.manage' },
    month: { from: romeMonthStart(now).toISOString(), usedCents: used, leftCents: Math.max(0, limits.monthEurCents - used) },
    autoSwitch: fbaAutoLevelEnabled(),
    updatedAt: stamp.at?.toISOString() ?? null, updatedBy: stamp.by,
    sendsThisMonth: sends.count, sendsThisMonthBy: { auto: sends.byAuto, person: sends.byPerson, voided: sends.voided },
    comingLater: {
      ...(stamp.at ? {} : { updatedAt: unknownWhy }),
      ...(stamp.by ? {} : { updatedBy: stamp.at ? LIMITS_WORDS.noRecord : unknownWhy }),
    },
  }
}

const FEE_WORDS = /fee/i

/** One limit as sent: a whole number in its range, else refused in words. */
function limitValue(key: FbaAutoLimitKey, v: unknown): number {
  const { min, max } = FBA_AUTO_LIMIT_RANGE[key]
  if (typeof v !== 'number' || !Number.isInteger(v) || v < min || v > max) {
    throw refused(`${key} (${FBA_AUTO_LIMIT_WORDS[key]}) must be a whole number ${min}–${max}${FBA_AUTO_MONEY_KEYS.includes(key) ? ' (euro cents)' : ''}`)
  }
  return v
}

/**
 * The limits sent (each optional), checked as a save checks them: the fee stop is not a setting, an unknown key is
 * refused, each value whole and in its range — all refused in words (400). Used by the save and the replay (FB-12).
 */
export function checkedLimitChanges(body: unknown): Partial<FbaAutoLimits> {
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw refused('Send the limits to change')
  const b = body as Record<string, unknown>
  const fee = Object.keys(b).find((k) => FEE_WORDS.test(k))
  if (fee) throw refused('The Amazon fee stop is fixed at €0: any fee above €0 stops Auto. It is not a setting and is never raised.')
  const unknown = Object.keys(b).filter((k) => !isFbaAutoLimitKey(k))
  if (unknown.length) throw refused(`Unknown limit: ${unknown.join(', ')} (limits: ${FBA_AUTO_LIMIT_KEYS.join(', ')})`)
  const changes: Partial<FbaAutoLimits> = {}
  for (const key of FBA_AUTO_LIMIT_KEYS) if (b[key] !== undefined) changes[key] = limitValue(key, b[key])
  return changes
}

/**
 * Save the business limits sent (each optional; absent = keep). Lowering is anyone's who reached this route
 * (`inbound.manage`); raising a € limit is the Owner's (403). The fee stop is not a setting.
 */
export async function saveLimits(body: Record<string, unknown>, who: FbaAutoActor, now: Date = new Date()): Promise<FbaLimitsView> {
  // FB-17d: `expectUpdatedAt` (the updatedAt the screen read) refuses a save over a newer one — 409 CHANGED.
  const expected = expectedUpdatedAtOf(body)
  const changes = checkedLimitChanges(withoutExpect(body))

  const existing = await prisma.brandSettings.findFirst({ select: { id: true, fbaAutoLimits: true, updatedAt: true } })
  if (expected !== undefined) {
    const stamp = await limitsStamp(existing?.fbaAutoLimits)
    assertNotChanged(expected, stamp.at, 'the limits', stamp.by)
  }
  const before = fbaLimitsOf(existing?.fbaAutoLimits)
  const changed = (Object.keys(changes) as FbaAutoLimitKey[]).filter((key) => changes[key] !== before[key])
  const raised = changed.filter((key) => FBA_AUTO_MONEY_KEYS.includes(key) && changes[key]! > before[key])
  if (raised.length && !who.isOwner) {
    throw new FbaAutoError('FORBIDDEN', `Only the Owner raises a € limit (${raised.map((k) => `${FBA_AUTO_LIMIT_WORDS[k]} ${euros(before[k])} → ${euros(changes[k]!)}`).join(', ')})`)
  }
  if (changed.length === 0) return readLimits(now)

  // Keep only valid stored keys, then lay the changes over.
  const stored = fbaRuleLimitsOf(existing?.fbaAutoLimits)
  // FB-17: the emergency stop's record lives in the same row (who pressed it, when): a limits save keeps it.
  const raw = existing?.fbaAutoLimits && typeof existing.fbaAutoLimits === 'object' && !Array.isArray(existing.fbaAutoLimits) ? existing.fbaAutoLimits as Record<string, unknown> : {}
  const stop = raw[FBA_STOP_KEY] !== undefined ? { [FBA_STOP_KEY]: raw[FBA_STOP_KEY] } : {}
  const saved = { [FBA_LIMITS_SAVED_KEY]: { at: now.toISOString(), by: who.actor } }
  const next = { ...stored, ...stop, ...saved, ...Object.fromEntries(changed.map((k) => [k, changes[k]])) } as Prisma.InputJsonValue
  if (existing && expected !== undefined) {
    // The row as read, or nothing: a save in between (this one's check passed on the old row) loses here.
    const { count } = await prisma.brandSettings.updateMany({ where: { id: existing.id, updatedAt: existing.updatedAt }, data: { fbaAutoLimits: next } })
    if (count === 0) throw changedError('the limits', null)
  } else if (existing) await prisma.brandSettings.update({ where: { id: existing.id }, data: { fbaAutoLimits: next } })
  else await prisma.brandSettings.create({ data: { fbaAutoLimits: next } as Prisma.BrandSettingsCreateInput })
  await auditLogService.write({
    userId: who.userId, entityType: 'BrandSettings', entityId: existing?.id ?? 'fba-auto-limits', action: 'set_fba_auto_limits',
    before: Object.fromEntries(changed.map((k) => [k, before[k]])), after: Object.fromEntries(changed.map((k) => [k, changes[k]])),
    metadata: { actor: who.actor },
  }).catch(() => undefined)
  return readLimits(now)
}

/* ── a rule's limits ──────────────────────────────────────────────────────────────────────────── */

/**
 * A rule's own limits as sent: an object of limit keys (null / {} = none). Each value in range and at or below the
 * business limit — a rule may set lower limits, never higher (400 with the words).
 */
export async function checkedRuleLimits(v: unknown): Promise<Prisma.InputJsonValue> {
  if (v === null || v === undefined) return {}
  if (typeof v !== 'object' || Array.isArray(v)) throw refused('limits must be an object of limits, e.g. { "skuUnits": 60 }')
  const o = v as Record<string, unknown>
  if (Object.keys(o).some((k) => FEE_WORDS.test(k))) throw refused('The Amazon fee stop is fixed at €0 for every rule; it is not a rule setting.')
  const unknown = Object.keys(o).filter((k) => !isFbaAutoLimitKey(k))
  if (unknown.length) throw refused(`limits: unknown ${unknown.join(', ')}`)
  const out: Partial<FbaAutoLimits> = {}
  for (const key of FBA_AUTO_LIMIT_KEYS) if (o[key] !== undefined && o[key] !== null) out[key] = limitValue(key, o[key])
  const above = ruleLimitsAboveBusiness(out, await businessLimits())
  if (above.length) throw refused(above.map((a) => a.words).join(' '))
  return out as Prisma.InputJsonValue
}

/** A rule's per-SKU cap may not exceed the business's units per SKU (F34 "Max a SKU — business limit 120"). */
export async function checkedRuleSkuCap(maxUnitsPerSku: number | null): Promise<void> {
  if (maxUnitsPerSku === null) return
  const business = await businessLimits()
  if (maxUnitsPerSku > business.skuUnits) {
    throw refused(`maxUnitsPerSku: ${limitWords('skuUnits', maxUnitsPerSku)} is above the business limit ${limitWords('skuUnits', business.skuUnits)}. A rule may set lower limits, never higher.`)
  }
}

/* ── one decision per send ────────────────────────────────────────────────────────────────────── */

/** What the run knows of a card's send beyond its lines (FB-9 boxes/pallets, FB-17 quote, FB-10 capacity, FB-13 codes). */
export type FbaSendFacts = Pick<FbaLimitSend, 'estimateCents' | 'boxes' | 'pallets'> & FbaLimitFacts

/** The send of a card: its active lines, each with the own stock left after it (days of own sales; undefined = not known). */
export function sendOfLines(lines: readonly FbaProposalLine[], ownDaysAfter: (line: FbaProposalLine) => number | null | undefined, facts: FbaSendFacts = {}): FbaLimitSend {
  const active = activeLines(lines)
  return {
    units: active.reduce((n, line) => n + line.units, 0),
    skus: active.map((line) => ({ sku: line.sku, units: line.units, ownDaysAfter: ownDaysAfter(line) })),
    estimateCents: facts.estimateCents, boxes: facts.boxes, pallets: facts.pallets,
  }
}

export interface DecisionInput {
  runId: string | null
  proposalId: string | null
  planRowId?: string | null
  ruleId: string
  level: Extract<FbaAutoLevel, 'PROPOSE' | 'AUTO'>
  send: FbaLimitSend
  limits: FbaAutoLimits
  monthToDateCents: number
  facts: FbaLimitFacts
  decidedBy: string
  notes?: string | null
  now: Date
}

/** Check one send and shape its FbaSendDecision row (written by the caller, inside its transaction). */
export function decisionRow(input: DecisionInput): { result: FbaLimitResult; data: Prisma.FbaSendDecisionCreateManyInput } {
  const result = checkFbaLimits(input.send, input.limits, input.monthToDateCents, input.facts)
  return {
    result,
    data: {
      runId: input.runId, proposalId: input.proposalId, planRowId: input.planRowId ?? null, ruleId: input.ruleId,
      level: input.level, verdict: result.verdict, checks: result.checks as unknown as Prisma.InputJsonValue,
      money: {
        estimateCents: input.send.estimateCents ?? null, monthToDateCents: input.monthToDateCents, feeCents: input.facts.amazonFeeCents ?? null,
        limits: { sendEurCents: input.limits.sendEurCents, monthEurCents: input.limits.monthEurCents },
      },
      decidedAt: input.now, decidedBy: input.decidedBy, notes: input.notes ?? result.words,
    },
  }
}

/** The limits a rule keeps: the business's, its own laid lower. */
export async function limitsForRule(ruleLimits: unknown): Promise<FbaAutoLimits> {
  return effectiveFbaLimits(await businessLimits(), fbaRuleLimitsOf(ruleLimits))
}

/* ── the run log's read ───────────────────────────────────────────────────────────────────────── */

export interface DecisionView {
  id: string; runId: string | null; proposalId: string | null; planRowId: string | null; ruleId: string; ruleName: string | null
  level: string; verdict: string; checks: FbaLimitCheck[]; held: number; total: number; words: string
  money: unknown; decidedAt: string; decidedBy: string; notes: string | null
  /** FB-17d: the send's boxes and pallets as the check counted them (BOXES_PER_SEND / PALLETS_PER_SEND); null = not counted. */
  boxes: number | null
  pallets: number | null
  /** FB-17d: the booking of the send's plan (planRowId) — who, mode, €, void window (open or closed), voided + refund;
   *  null when the decision has no plan yet. */
  booking: FbaSendBookingView | null
}

const countOf = (checks: readonly FbaLimitCheck[], code: string): number | null => {
  const v = checks.find((c) => c.code === code)?.value
  return typeof v === 'number' && Number.isFinite(v) ? v : null
}

export async function listDecisions(q: {
  runId?: string | null; proposalId?: string | null; ruleId?: string | null; verdict?: string | null; cursor?: string | null; limit?: number | null; days?: number | null
}): Promise<{ decisions: DecisionView[]; next: string | null }> {
  if (q.verdict && !(FBA_SEND_VERDICTS as readonly string[]).includes(q.verdict)) throw refused(`verdict: ${FBA_SEND_VERDICTS.join(', ')}`)
  const limit = Math.min(200, Math.max(1, Number.isInteger(q.limit) ? q.limit! : 50))
  const where: Prisma.FbaSendDecisionWhereInput = {
    ...(q.runId ? { runId: q.runId } : {}),
    ...(q.proposalId ? { proposalId: q.proposalId } : {}),
    ...(q.ruleId ? { ruleId: q.ruleId } : {}),
    ...(q.verdict ? { verdict: q.verdict } : {}),
    ...(q.days ? { decidedAt: { gte: new Date(Date.now() - Math.min(90, Math.max(1, q.days)) * DAY_MS) } } : {}),
  }
  const rows = await prisma.fbaSendDecision.findMany({
    where, orderBy: [{ decidedAt: 'desc' }, { id: 'desc' }], take: limit + 1, ...(q.cursor ? { cursor: { id: q.cursor }, skip: 1 } : {}),
  })
  const page = rows.slice(0, limit)
  const rules = page.length
    ? await prisma.fbaAutomationRule.findMany({ where: { id: { in: [...new Set(page.map((r) => r.ruleId))] } }, select: { id: true, name: true } })
    : []
  const names = new Map(rules.map((r) => [r.id, r.name]))
  const bookings = await bookingWindowsFor(page.map((r) => r.planRowId).filter((id): id is string => !!id))
  return {
    decisions: page.map((row) => {
      const checks = (Array.isArray(row.checks) ? row.checks : []) as unknown as FbaLimitCheck[]
      const stop = checks.find((c) => c.pass === false)
      const open = checks.find((c) => c.pass === null)
      return {
        id: row.id, runId: row.runId, proposalId: row.proposalId, planRowId: row.planRowId, ruleId: row.ruleId, ruleName: names.get(row.ruleId) ?? null,
        level: fbaLevelOut(row.level), verdict: row.verdict, checks, held: checks.filter((c) => c.pass === true).length, total: checks.length,
        words: stop?.words ?? open?.words ?? 'Inside every limit', money: row.money, decidedAt: row.decidedAt.toISOString(), decidedBy: row.decidedBy, notes: row.notes,
        boxes: countOf(checks, 'BOXES_PER_SEND'), pallets: countOf(checks, 'PALLETS_PER_SEND'),
        booking: row.planRowId ? sendBookingView(row.planRowId, bookings.get(row.planRowId)) : null,
      }
    }),
    next: rows.length > limit ? page[page.length - 1].id : null,
  }
}

/* ── the replay (FB-12, board F33) ────────────────────────────────────────────────────────────── */

/** The nights the replay looks back over (F33 "the last 30 nights"). */
export const FBA_REPLAY_NIGHTS = 30

export interface FbaLimitsReplayView extends FbaLimitsReplay {
  /** The limits replayed: the business limits now with the ones sent laid over. */
  limits: FbaAutoLimits
  /** Only the keys sent. */
  proposed: Partial<FbaAutoLimits>
}

/**
 * Replay proposed limits over the stored sends of the last 30 Rome nights (to = today, Rome). READ ONLY: nothing is
 * written (no decision, no audit, no event). The body is checked as a save checks it (400 in words). Each stored card
 * counts once, as its latest decision says (an on-low-stock run may decide the same card again); the sends of the first
 * night's Rome month before the window warm the month carry up. Three reads: decisions, their runs' nights, their rules.
 */
export async function replayLimits(body: unknown, now: Date = new Date()): Promise<FbaLimitsReplayView> {
  const proposed = checkedLimitChanges(body)
  const limits = { ...(await businessLimits()), ...proposed }
  const to = romeDay(now)
  const from = addDays(to, -(FBA_REPLAY_NIGHTS - 1))
  const since = romeMonthStart(new Date(`${from}T12:00:00.000Z`))
  const rows = await prisma.fbaSendDecision.findMany({
    where: { decidedAt: { gte: since } },
    orderBy: [{ decidedAt: 'asc' }, { id: 'asc' }],
    select: { id: true, runId: true, proposalId: true, ruleId: true, checks: true, money: true, decidedAt: true },
  })
  const latest = new Map<string, (typeof rows)[number]>()
  for (const row of rows) latest.set(row.proposalId ?? `decision:${row.id}`, row)
  const kept = [...latest.values()].sort((a, b) => a.decidedAt.getTime() - b.decidedAt.getTime() || a.id.localeCompare(b.id))
  const runIds = [...new Set(kept.map((r) => r.runId).filter((id): id is string => !!id))]
  const ruleIds = [...new Set(kept.map((r) => r.ruleId))]
  const [runs, rules] = await Promise.all([
    runIds.length ? prisma.fbaAutomationRun.findMany({ where: { id: { in: runIds } }, select: { id: true, runDay: true } }) : Promise.resolve([] as Array<{ id: string; runDay: Date }>),
    ruleIds.length ? prisma.fbaAutomationRule.findMany({ where: { id: { in: ruleIds } }, select: { id: true, limits: true } }) : Promise.resolve([] as Array<{ id: string; limits: Prisma.JsonValue }>),
  ])
  const nightOf = new Map(runs.map((r) => [r.id, r.runDay.toISOString().slice(0, 10)]))
  const ruleLimitsOf = new Map(rules.map((r) => [r.id, fbaRuleLimitsOf(r.limits)]))
  const sends: FbaReplaySend[] = kept.map((row) => ({
    decisionId: row.id, proposalId: row.proposalId, ruleId: row.ruleId,
    day: (row.runId ? nightOf.get(row.runId) : undefined) ?? romeDay(row.decidedAt),
    ...fbaReplaySendOf({ checks: row.checks, money: row.money }),
    ruleLimits: ruleLimitsOf.get(row.ruleId) ?? {},
  }))
  return { ...replayFbaLimits(sends, limits, { from, to }), limits, proposed }
}
