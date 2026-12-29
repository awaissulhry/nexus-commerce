/**
 * FBA automation (visual pass B5b) — the daily run of one rule, its "Run now" and its "Test on today's data".
 * Spec: visual/notes/P3-backend.md PR5b, P2-fba-spec.md §B1 / §B6.
 *
 *   1. Gate      kill switch (BrandSettings.fbaAutoKill) → no run. Level = lowest(rule, business switch 'fba-send' under
 *                the env NEXUS_ENABLE_FBA_AUTOMATION_CRON, what was asked); OFF → no run. OBSERVE stores snapshots and an
 *                OBSERVED card; PROPOSE leaves a PENDING card a person approves.
 *   2. Data      the FBA stock read older than fbaAutoStaleHours (26) or failed, yesterday's sales not in, or the Amazon
 *                account not ok → the whole run is SKIPPED with the reason. Per SKU: Amazon's inbound older than 48 h
 *                (the maths' INBOUND_STALE) or an inbound stuck longer than fbaAutoIgnoreStuckDays → that SKU skipped.
 *   3. Scope     the SKUs this rule owns in its market (rule-shape.ts: SKU › brand › business; a narrower OFF rule keeps
 *                its SKUs out, logged "rule off").
 *   4. Maths     `computeFbaSendQty` per From warehouse with the rule's overrides — the ONE calculator
 *                (@nexus/shared/fba-send-qty). The second From gets only what the first left short: its SKUs are
 *                worked out again by the same `fbaSendQty` with the first From's units counted as already planned.
 *   5. Caps      per SKU (rule ∧ business), per run (business, across today's cards; worst band first), smallest line
 *                (rule; never below for CRITICAL / HIGH), smallest card (rule ∨ business). Every cut is a stored step.
 *   6. Store     the run row first (RUNNING, dedupeKey `sched:<rule>:<day>` — a second tick the same day makes no second
 *                run), then ONE transaction: a snapshot per SKU (inputs, result, steps, decision), a card per From,
 *                the previous open card of the same rule + From + market EXPIRED (lines a person edited or skipped are
 *                carried over unchanged), the run DONE with its counts, the events.
 *   7. Limits    FB-11: at PROPOSE or AUTO, ONE FbaSendDecision per card (auto-limits.service `decisionRow`, the shared
 *                `checkFbaLimits`): every limit, the verdict (PASS | STOP | NEEDS_PERSON), the money. A record only: the card
 *                is PENDING for a person at AUTO too — booking is FB-17. A fact nobody has yet (quote, Amazon fee, boxes,
 *                pallets, capacity) is NEEDS_PERSON, never PASS. AUTO needs NEXUS_ENABLE_FBA_AUTO_LEVEL=1; with it off a
 *                rule or business at AUTO runs exactly as PROPOSE (`underAutoSwitch`). The Test computes the verdicts too.
 *   8. Exceptions FB-13: with the decision, the exception engine (@nexus/shared/fba-exceptions) turns the limit checks and
 *                the card facts (exception-facts.ts: FNSKU, dangerous goods, prep owner, case packs, weights, boxes, the
 *                market's readiness, the SKUs left off for a stuck inbound) into the card's exceptions, stored on the
 *                proposal (exceptionCode = the one the card shows). Those the limit checks do not carry go into the
 *                decision as well, so a send with an exception is never a PASS. A fact not known is NEEDS_PERSON.
 *   9. Snoozes  a SKU a person snoozed for this From → To (snooze.service.ts) is never proposed: it is logged as skipped, with who,
 *                until when and why, and that Amazon has none when that is so. `counts.snoozed` / `snoozedOut` say how many. Read
 *                once for the decisions and once more, under the snooze lock, when the cards are stored.
 * The run never calls Amazon and never writes an FBA quantity. The dry run computes the same and writes nothing.
 *
 * On low stock (FBA v3 FB-5, `runLowStock`): one SKU, run by the rule that owns it, only when the rule AND the business
 * are at PROPOSE (OBSERVE / OFF / kill switch: nothing). Kind LOW_STOCK, dedupeKey `low:<rule>:<product>:<Rome day>`
 * (one a day per SKU per rule), `settings.lowStock` says what set it off. Its line is ADDED to the rule's open PENDING
 * card (an unedited line of the same SKU is replaced; a line a person edited, skipped or put in a draft stays) — it never
 * expires the nightly card. A proposal only: nothing is booked, confirmed or sent.
 */
import { randomUUID } from 'node:crypto'
import { Prisma, type FbaAutomationRule } from '@prisma/client'
import {
  fbaPack, fbaRuleSettings, fbaSendQty, FBA_SEND_DEFAULTS,
  type FbaPack, type FbaSendQtyInput, type FbaSendQtyResult, type FbaSendSettings,
} from '@nexus/shared/fba-send-qty'
import { FBA_SEND_MAX_SKUS, FBA_SEND_MAX_UNITS_PER_SKU } from '@nexus/shared/fba-send'
import { fbaCapReason, type FbaLineCap } from '@nexus/shared/fba-cap-reason'
import { readRefills, type Refill } from './cap.service.js'
import prisma from '../../db.js'
import { logger } from '../../utils/logger.js'
import { engineEnv, engineMode } from '../automation/engine-switch.service.js'
import { accountStatusOf } from '../gateway/account.js'
import { amazonAccountIdFor } from '../listings/reported-sku.js'
import {
  computeFbaSendQty, readFbaSync,
  type FbaSendQtyAnswer, type FbaSendQtyQuery, type FbaSendQtyRow, type FbaSyncStatus,
} from '../replenishment/fba-send-qty.service.js'
import { checkFbaLimits, type FbaSendVerdict } from '@nexus/shared/fba-limits'
import { FBA_LIMIT_EXCEPTION_CODES, fbaExceptionsFor, primaryException, type FbaException, type FbaExceptionCode } from '@nexus/shared/fba-exceptions'
import { workspaceIdForQuery } from '@nexus/database/workspace-context'
import {
  activeLines, addDays, DAY_MS, dayDate, FBA_PROPOSAL_TTL_DAYS, FBA_RUN_KEEP_DAYS, FbaAutoError, fbaLevelOut, isFbaAutoLevel, isRunAt, linesOf,
  lockProposalKey, lowestLevel, publishProposalChanged, publishRunFinished, romeDay, romeTime, totalsOf, underAutoSwitch,
  type FbaAutoDecision, type FbaAutoLevel, type FbaProposalLine, type FbaProposalStatus, type Tx,
} from './common.js'
import { decisionRow, limitsForRule, monthToDateCents, sendOfLines, type FbaSendFacts } from './auto-limits.service.js'
import { FBA_AUTO_RUN_AT_DEFAULT } from './common.js'
import { inputOf, ownerOf, triggerMet, triggerOf, type ProductFacts, type ScopeRule } from './rule-shape.js'
import { cardFactsOf, marketFactsOf, readSkuFacts, type FbaCardFacts, type FbaSkuFacts } from './exception-facts.js'
import { marketReadiness } from './market-settings.service.js'
import { capacityForLines, linesLoad, readCapacityState, type FbaCapacityState } from './capacity.service.js'
import type { FbaCapacityLoad } from '@nexus/shared/fba-capacity'
import { DEFAULT_CHAIN_DEPS, fbaAutoChainTick, type ChainDeps } from './auto-chain.service.js'
import { activeSnoozes, lockSnoozeKey, snoozeKey, snoozeWords, type Snooze } from './snooze.service.js'

/* ── what a run reads, so a test can hand in fakes ────────────────────────────────────────────── */

export interface RunDeps {
  compute: (query: FbaSendQtyQuery) => Promise<FbaSendQtyAnswer>
  readFbaSync: () => Promise<FbaSyncStatus>
  /** Yesterday's (Rome) sales are in DailySalesAggregate. */
  salesReady: (now: Date) => Promise<{ ok: boolean; salesDay: string; reason: string | null }>
  /** The business's Amazon account is connected and signed in. */
  amazonAccount: () => Promise<{ ok: boolean; reason: string | null }>
  /** The business level: its 'fba-send' switch under the env ceiling. */
  businessLevel: () => Promise<FbaAutoLevel>
  /**
   * FB-11: what other parts know of a card's send (FB-9 boxes/pallets, FB-17 quote + Amazon fee, FB-10 capacity, FB-13
   * exceptions). Absent (today) → those facts are not known → the decision is NEEDS_PERSON, never PASS.
   */
  sendFacts?: (card: { ruleId: string; market: string; fromLocationId: string; lines: readonly FbaProposalLine[] }) => Promise<FbaSendFacts>
  /**
   * FB-13: the card facts the exception engine reads (FNSKU, dangerous goods, prep owner, case packs, weights, boxes, the
   * market's readiness). Absent → read from Nexus once before the transaction (exception-facts.ts).
   */
  cardFacts?: (card: { ruleId: string; market: string; fromLocationId: string; lines: readonly FbaProposalLine[] }) => Promise<FbaCardFacts>
  /**
   * FB-17b: the capacity left in the rule's market this month, read once per run (capacity.service). Absent → capacity
   * not known → NEEDS_PERSON (a `sendFacts` capacity wins).
   */
  capacity?: (market: string, now: Date, productIds: readonly string[]) => Promise<FbaCapacityState>
  /** FB-13a: the earliest open PO / inbound per capped SKU (cap.service.ts `readRefills` when absent). */
  refills?: (products: ReadonlyArray<{ id: string; sku: string }>) => Promise<Map<string, Refill>>
}

const STOPPED_AUTH = ['needs_reauth', 'revoked', 'disconnected']

export const DEFAULT_RUN_DEPS: RunDeps = {
  compute: (query) => computeFbaSendQty(query),
  readFbaSync: () => readFbaSync(),
  async salesReady(now) {
    const salesDay = addDays(romeDay(now), -1)
    const row = await prisma.dailySalesAggregate.findFirst({ where: { day: dayDate(salesDay) }, select: { sku: true } })
    if (row) return { ok: true, salesDay, reason: null }
    // A day with no sale at all has no row: the nightly refresh having run today is enough.
    const refreshed = await prisma.cronRun.findFirst({ where: { jobName: 'sales-aggregate-refresh', status: 'SUCCESS', startedAt: { gte: dayDate(romeDay(now)) } }, select: { id: true } })
    return refreshed ? { ok: true, salesDay, reason: null } : { ok: false, salesDay, reason: `Sales for ${salesDay} are not in yet` }
  },
  async amazonAccount() {
    const id = await amazonAccountIdFor()
    if (!id) return { ok: false, reason: 'No Amazon account is connected' }
    const state = await accountStatusOf(id)
    if (!state || !state.isActive || STOPPED_AUTH.includes(state.authStatus)) {
      return { ok: false, reason: `The Amazon account needs to be reconnected (${state ? (state.isActive ? state.authStatus : 'inactive') : 'not found'})` }
    }
    return { ok: true, reason: null }
  },
  capacity: (market, now, productIds) => readCapacityState(market, now, { alsoProducts: productIds }),
  async businessLevel() {
    const env = await engineEnv('fba-send')
    const { mode } = await engineMode('fba-send', env.ceiling)
    return isFbaAutoLevel(mode) ? mode : 'OFF'
  },
}

/* ── shapes ───────────────────────────────────────────────────────────────────────────────────── */

export interface RunOptions {
  kind: 'SCHEDULED' | 'MANUAL' | 'LOW_STOCK'
  now?: Date
  /** "Test on today's data": the same maths and decisions, nothing written, any level. */
  dryRun?: boolean
  /** Who pressed Run now. */
  startedBy?: string | null
  /** Run now is watch only: never above OBSERVE. */
  watchOnly?: boolean
  /** LOW_STOCK: the one SKU, the Rome day of its event, and what set it off (stored in the run's settings). */
  lowStock?: LowStockTrigger
}

/** What set an on-low-stock run off (FbaAutomationRun.settings.lowStock; no column, no migration). */
export interface LowStockTrigger {
  productId: string
  sku: string
  /** The Rome day of the event (YYYY-MM-DD): one run per rule per SKU per day. */
  day: string
  level: string
  cause: string
  eventId: string | null
}

export interface SkuDecision {
  snapshotId: string
  productId: string
  sku: string
  fromLocationId: string
  fromCode: string
  inputs: FbaSendQtyInput & { amazonSays: FbaSendQtyRow['amazonSays']; name: string | null; thumbnailUrl: string | null }
  result: FbaSendQtyResult
  steps: string[]
  band: string | null
  cover: number | null
  need: number
  /** Units after every cap; null when skipped. */
  ours: number | null
  pack: FbaPack | null
  decision: FbaAutoDecision
  reason: string | null
  /** FB-13a: the limits that cut this SKU, for the line's cap reason. */
  skuLimit?: { max: number; left: number } | null
  sendLimited?: boolean
  dayCut?: { max: number; left: number } | null
  /** A person snoozed this SKU for this From → To. */
  snoozed?: boolean
}

export interface ProposalDraft {
  fromLocationId: string
  fromCode: string
  status: 'PENDING' | 'OBSERVED'
  lines: FbaProposalLine[]
  units: number
  skus: number
  /** FB-11: the limits verdict of this card's send (PROPOSE / AUTO and the Test); null at OBSERVE. */
  limits: { verdict: FbaSendVerdict; held: number; total: number; words: string } | null
  /** FB-13: every exception of the send (card order) and the card's one code; null at OBSERVE. */
  exceptions?: FbaException[] | null
  exceptionCode?: FbaExceptionCode | null
}

export interface RunCounts {
  looked: number; due: number; proposed: number; skipped: number; capped: number; inDraft: number; belowMin: number
  units: number; proposals: number
  /** SKUs a person snoozed (they are in `skipped` too), and how many of them Amazon has none of. */
  snoozed: number; snoozedOut: number
}

export interface RunOutcome {
  runId: string | null
  ruleId: string
  status: 'DONE' | 'SKIPPED' | 'FAILED' | 'OFF' | 'DUPLICATE'
  level: FbaAutoLevel
  runDay: string
  skipReason: string | null
  error: string | null
  counts: RunCounts
  settings: FbaSendSettings | null
  dataAges: Record<string, unknown>
  /** The decisions per SKU (every one; the dry run's answer). */
  decisions: SkuDecision[]
  proposals: ProposalDraft[]
}

const ZERO_COUNTS: RunCounts = { looked: 0, due: 0, proposed: 0, skipped: 0, capped: 0, inDraft: 0, belowMin: 0, units: 0, proposals: 0, snoozed: 0, snoozedOut: 0 }
const BAND_RANK: Record<string, number> = { CRITICAL: 0, HIGH: 1, REORDER: 2, OK: 3 }
const bandRank = (band: string | null) => (band === null ? 4 : BAND_RANK[band] ?? 4)
const URGENT = new Set(['CRITICAL', 'HIGH'])
const IN_PROPOSAL = new Set<FbaAutoDecision>(['PROPOSE', 'OBSERVE', 'CAPPED'])
const STUCK_STATUSES = ['SHIPPED', 'IN_TRANSIT', 'RECEIVING'] as const
const capOf = (...caps: Array<number | null | undefined>): number | null => {
  const set = caps.filter((c): c is number => typeof c === 'number' && c >= 0)
  return set.length ? Math.min(...set) : null
}
const minOf = (...mins: Array<number | null | undefined>): number | null => {
  const set = mins.filter((c): c is number => typeof c === 'number' && c > 0)
  return set.length ? Math.max(...set) : null
}

/** Amazon has none to sell; a number Amazon's read did not give is not a 0. */
const soldOutAtAmazon = (d: Pick<SkuDecision, 'result'>) => d.result.fbaAvailable === 0 && d.result.skip?.code !== 'AMAZON_NOT_READ'

/** Cut a pack to at most `max` units with the same packing rule (whole cases rounded down). */
function cutTo(max: number, input: FbaSendQtyInput): FbaPack {
  return fbaPack({ need: max, cap: max, freeSealed: input.freeSealed, packMode: input.settings.packMode, rounding: 'DOWN' })
}

/* ── the run ──────────────────────────────────────────────────────────────────────────────────── */

type RuleRow = FbaAutomationRule

async function businessNumbers() {
  return prisma.brandSettings.findFirst({
    select: {
      fbaDaysToAmazon: true, fbaSafetyDays: true, fbaTargetCoverDays: true, fbaKeepBackDays: true, fbaRounding: true, fbaPackMode: true,
      fbaAutoKill: true, fbaAutoRunAt: true, fbaAutoMaxUnitsPerRun: true, fbaAutoMaxUnitsPerSku: true, fbaAutoMinUnits: true,
      fbaAutoStaleHours: true, fbaAutoIgnoreStuckDays: true, fbaAutoFeedLocationIds: true,
    },
  })
}
type Business = Awaited<ReturnType<typeof businessNumbers>>

/** Whole-run data checks: the first reason found, and how old each input was. */
async function dataChecks(business: Business, now: Date, deps: RunDeps): Promise<{ reason: string | null; ages: Record<string, unknown>; fbaSyncAt: Date | null }> {
  const staleHours = business?.fbaAutoStaleHours ?? 26
  const [sync, sales, account] = await Promise.all([deps.readFbaSync(), deps.salesReady(now), deps.amazonAccount()])
  const at = sync.lastRunAt ? new Date(sync.lastRunAt) : null
  const ageMs = at ? now.getTime() - at.getTime() : null
  const hours = ageMs === null ? null : Math.floor(ageMs / 3_600_000)
  const ages = {
    fbaStockAt: sync.lastRunAt, fbaStockHours: hours, fbaStockFailed: sync.failed, fbaStockNotWritten: sync.notWritten, staleHours,
    salesDay: sales.salesDay, salesOk: sales.ok, amazonAccountOk: account.ok,
  }
  let reason: string | null = null
  if (!at) reason = 'The Amazon FBA stock read has never run'
  else if (sync.failed) reason = `The last Amazon FBA stock read failed${sync.errorMessage ? `: ${sync.errorMessage}` : ''}`
  // A row the read names (sync.notRead) is skipped alone, in the maths. An error without a product could be any SKU's.
  else if (sync.unknownErrors > 0) reason = `The last Amazon FBA stock read has ${sync.unknownErrors} error${sync.unknownErrors === 1 ? '' : 's'}, and Nexus does not know for which SKU`
  else if (ageMs !== null && ageMs > staleHours * 3_600_000) reason = `The Amazon FBA stock read is ${hours} h old (limit ${staleHours} h)`
  else if (!sales.ok) reason = sales.reason
  else if (!account.ok) reason = account.reason
  return { reason, ages, fbaSyncAt: at }
}

/** SKUs whose inbound has been stuck (shipped, in transit or receiving) longer than `days`, with since when. */
async function stuckInbound(productIds: readonly string[], days: number, now: Date): Promise<Map<string, Date>> {
  const out = new Map<string, Date>()
  if (productIds.length === 0 || days <= 0) return out
  const before = new Date(now.getTime() - days * DAY_MS)
  const items = await prisma.fBAShipmentItem.findMany({
    where: {
      productId: { in: [...productIds] },
      shipment: { status: { in: [...STUCK_STATUSES] }, OR: [{ shippedAt: { lt: before } }, { shippedAt: null, createdAt: { lt: before } }] },
    },
    select: { productId: true, shipment: { select: { shippedAt: true, createdAt: true } } },
  })
  for (const item of items) {
    const since = item.shipment.shippedAt ?? item.shipment.createdAt
    const had = out.get(item.productId)
    if (!had || since < had) out.set(item.productId, since)
  }
  return out
}

/** The products a rule may look at before the maths: null = every FBA SKU (a business rule with no filter). */
async function scopeIds(rule: RuleRow): Promise<string[] | null> {
  if (rule.scope === 'BUSINESS' && rule.brands.length === 0 && rule.productTypes.length === 0 && rule.productIds.length === 0) return null
  // A rule for some products, or for a brand, that names none looks at nothing, never at everything.
  if ((rule.scope === 'SKU' && !rule.productIds.length) || (rule.scope === 'BRAND' && !rule.brands.length)) return []
  const and: Prisma.ProductWhereInput[] = []
  if (rule.productIds.length) and.push({ OR: [{ id: { in: rule.productIds } }, { parentId: { in: rule.productIds } }] })
  if (rule.scope !== 'SKU' && rule.brands.length) and.push({ OR: rule.brands.map((brand) => ({ brand: { equals: brand, mode: 'insensitive' as const } })) })
  if (rule.scope !== 'SKU' && rule.productTypes.length) and.push({ OR: rule.productTypes.map((type) => ({ productType: { equals: type, mode: 'insensitive' as const } })) })
  const rows = await prisma.product.findMany({ where: { deletedAt: null, isParent: false, AND: and }, select: { id: true }, orderBy: [{ sku: 'asc' }, { id: 'asc' }], take: 2001 })
  return rows.map((row) => row.id)
}

/**
 * Run one rule. SCHEDULED: the cron (dedupeKey per Rome day). MANUAL: a person's Run now (watch only by default).
 * `dryRun`: the Test — the same answer, nothing written.
 */
export async function runRule(ruleId: string, opts: RunOptions, deps: RunDeps = DEFAULT_RUN_DEPS): Promise<RunOutcome> {
  const now = opts.now ?? new Date()
  const runDay = romeDay(now)
  const rule = await prisma.fbaAutomationRule.findFirst({ where: { id: ruleId, deletedAt: null } })
  if (!rule) throw new FbaAutoError('NOT_FOUND', 'FBA automation rule not found')
  const business = await businessNumbers()
  const empty = (status: RunOutcome['status'], level: FbaAutoLevel, skipReason: string | null = null): RunOutcome => ({
    runId: null, ruleId, status, level, runDay, skipReason, error: null, counts: { ...ZERO_COUNTS }, settings: null, dataAges: {}, decisions: [], proposals: [],
  })

  // 1. Gate.
  let level: FbaAutoLevel = 'PROPOSE'
  if (!opts.dryRun) {
    if (business?.fbaAutoKill) {
      if (opts.kind === 'MANUAL') throw new FbaAutoError('KILL_SWITCH', 'The FBA automation is stopped by the kill switch')
      return empty('OFF', 'OFF', 'Stopped by kill switch')
    }
    const businessLevel = await deps.businessLevel()
    // AUTO only with the server switch on (else it is PROPOSE); Run now is watch only.
    level = underAutoSwitch(lowestLevel(isFbaAutoLevel(rule.level) ? rule.level : 'OFF', businessLevel, opts.watchOnly ? 'OBSERVE' : 'AUTO'))
    // On low stock proposes or does nothing: a Watch level stores no run and no card (FB-11: AUTO proposes too).
    if (opts.kind === 'LOW_STOCK' && level !== 'PROPOSE' && level !== 'AUTO') return empty('OFF', level, 'On low stock runs only at Propose')
    if (level === 'OFF') {
      const why = businessLevel === 'OFF' ? 'The FBA automation is OFF for this business' : `The rule "${rule.name}" is OFF`
      if (opts.kind === 'MANUAL') throw new FbaAutoError('WRONG_STATE', why)
      return empty('OFF', 'OFF', why)
    }
  }

  // The one place a rule's numbers are made (shared with the SKU window): the business's, the rule's own laid over.
  const settings = fbaRuleSettings(business ? {
    daysToAmazon: business.fbaDaysToAmazon, safetyDays: business.fbaSafetyDays, targetCoverDays: business.fbaTargetCoverDays,
    keepBackDays: business.fbaKeepBackDays, rounding: business.fbaRounding, packMode: business.fbaPackMode,
  } : FBA_SEND_DEFAULTS, rule.overrides)

  // The run row first: the dedupeKey makes a lost lease or a second tick harmless.
  let runId: string | null = null
  if (!opts.dryRun) {
    try {
      runId = (await prisma.fbaAutomationRun.create({
        data: {
          ruleId, kind: opts.kind, level, runDay: dayDate(runDay), status: 'RUNNING',
          dedupeKey: opts.kind === 'SCHEDULED' ? `sched:${ruleId}:${runDay}`
            : opts.kind === 'LOW_STOCK' && opts.lowStock ? `low:${ruleId}:${opts.lowStock.productId}:${opts.lowStock.day}` : `manual:${randomUUID()}`,
          settings: {
            ...settings, rule: { trigger: triggerOf(rule.trigger), maxUnitsPerSku: rule.maxUnitsPerSku, minLineUnits: rule.minLineUnits, minDraftUnits: rule.minDraftUnits },
            ...(opts.lowStock ? { lowStock: opts.lowStock } : {}),
          } as unknown as Prisma.InputJsonValue,
          startedBy: opts.startedBy ?? null, startedAt: now,
        },
        select: { id: true },
      })).id
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') return empty('DUPLICATE', level)
      // Without its row the run log of the page cannot show this run, so the server's log says it.
      logger.error('fba-automation: the run was refused by the database. Nothing was planned, and the run log does not show it', {
        ruleId, kind: opts.kind, runDay, sku: opts.lowStock?.sku ?? null, error: error instanceof Error ? error.message : String(error),
      })
      throw error
    }
  }

  try {
    return await work(rule, business, settings, level, runId, runDay, now, opts, deps)
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    if (!runId) throw error
    logger.error('fba-automation: run failed', { ruleId, runId, error: message })
    await prisma.$transaction(async (tx) => {
      await tx.fbaAutomationRun.update({ where: { id: runId! }, data: { status: 'FAILED', error: message.slice(0, 2000), finishedAt: new Date() } })
      await publishRunFinished(tx, { runId: runId!, ruleId, status: 'FAILED', proposals: 0, skipped: 0 })
    })
    return { ...empty('FAILED', level), runId, error: message, settings }
  }
}

async function work(
  rule: RuleRow, business: Business, settings: FbaSendSettings, level: FbaAutoLevel, runId: string | null, runDay: string,
  now: Date, opts: RunOptions, deps: RunDeps,
): Promise<RunOutcome> {
  const base = { runId, ruleId: rule.id, level, runDay, error: null, settings }

  // 2. Data checks (the dry run still answers, with the reason).
  const checks = await dataChecks(business, now, deps)
  if (checks.reason && !opts.dryRun) {
    await prisma.$transaction(async (tx) => {
      await tx.fbaAutomationRun.update({
        where: { id: runId! },
        data: { status: 'SKIPPED', skipReason: checks.reason, dataAges: checks.ages as Prisma.InputJsonValue, fbaSyncAt: checks.fbaSyncAt, finishedAt: new Date() },
      })
      await publishRunFinished(tx, { runId: runId!, ruleId: rule.id, status: 'SKIPPED', proposals: 0, skipped: 0 })
    })
    return { ...base, status: 'SKIPPED', skipReason: checks.reason, counts: { ...ZERO_COUNTS }, dataAges: checks.ages, decisions: [], proposals: [] }
  }

  // From warehouses: the rule's, in order, narrowed by the business's feed list.
  const feed = business?.fbaAutoFeedLocationIds ?? []
  const wanted = rule.fromLocationIds.filter((id) => feed.length === 0 || feed.includes(id)).slice(0, 2)
  const found = wanted.length
    ? await prisma.stockLocation.findMany({ where: { id: { in: wanted }, type: 'WAREHOUSE', isActive: true }, select: { id: true, code: true } })
    : []
  const froms = wanted.map((id) => found.find((f) => f.id === id)).filter((f): f is { id: string; code: string } => !!f)
  if (froms.length === 0) {
    const reason = wanted.length === 0 && rule.fromLocationIds.length > 0
      ? 'None of the rule\'s From warehouses may feed FBA (business settings)'
      : 'The rule has no active From warehouse'
    if (opts.dryRun) return { ...base, status: 'SKIPPED', skipReason: reason, counts: { ...ZERO_COUNTS }, dataAges: checks.ages, decisions: [], proposals: [] }
    await prisma.$transaction(async (tx) => {
      await tx.fbaAutomationRun.update({ where: { id: runId! }, data: { status: 'SKIPPED', skipReason: reason, dataAges: checks.ages as Prisma.InputJsonValue, fbaSyncAt: checks.fbaSyncAt, finishedAt: new Date() } })
      await publishRunFinished(tx, { runId: runId!, ruleId: rule.id, status: 'SKIPPED', proposals: 0, skipped: 0 })
    })
    return { ...base, status: 'SKIPPED', skipReason: reason, counts: { ...ZERO_COUNTS }, dataAges: checks.ages, decisions: [], proposals: [] }
  }

  // 3. Scope.
  const marketRules: ScopeRule[] = await prisma.fbaAutomationRule.findMany({
    where: { deletedAt: null, market: rule.market },
    select: { id: true, name: true, level: true, scope: true, market: true, brands: true, productTypes: true, productIds: true, createdAt: true },
  })
  const scope = await scopeIds(rule)
  // On low stock: the one SKU, and only when it is in the rule's scope.
  const only = opts.lowStock?.productId
  const ids = only ? (scope === null || scope.includes(only) ? [only] : []) : scope
  const trigger = triggerOf(rule.trigger)

  // 4. Maths, From #1 over the scope.
  const first = await deps.compute({ from: froms[0].code, market: rule.market, productIds: ids, now, settings })
  const rowIds = first.rows.map((row) => row.productId)
  const facts = rowIds.length
    ? await prisma.product.findMany({ where: { id: { in: rowIds } }, select: { id: true, brand: true, productType: true, parentId: true } })
    : []
  const factOf = new Map<string, ProductFacts>(facts.map((f) => [f.id, f]))
  const [stuck, otherCards] = await Promise.all([
    stuckInbound(rowIds, business?.fbaAutoIgnoreStuckDays ?? 30, now),
    prisma.fbaAutomationProposal.findMany({ where: { status: 'PENDING', market: rule.market, ruleId: { not: rule.id } }, select: { lines: true } }),
  ])
  // The SKUs a person snoozed for these From → To: never proposed, always logged.
  const sleepers = await activeSnoozes(prisma, { market: rule.market, fromLocationIds: froms.map((f) => f.id) }, now)
  const sleepOf = new Map(sleepers.map((s) => [snoozeKey(s.fromLocationId, s.productId), s]))
  const sleepWords = await snoozeWords(sleepers)
  const asleep = (d: SkuDecision, s: Snooze, words: (s: Snooze) => string): SkuDecision => ({
    ...d, ours: null, pack: null, decision: 'SKIP', snoozed: true,
    reason: `${words(s)}${soldOutAtAmazon(d) ? '. Amazon has none left' : ''}`,
  })
  const inOtherCard = new Set(otherCards.flatMap((card) => linesOf(card.lines).filter((l) => !l.skipped && l.units > 0).map((l) => l.productId)))

  const perSkuCap = capOf(rule.maxUnitsPerSku, business?.fbaAutoMaxUnitsPerSku)
  const minLine = rule.minLineUnits && rule.minLineUnits > 0 ? rule.minLineUnits : null
  const decisions: SkuDecision[] = []

  const decide = (row: FbaSendQtyRow, from: { id: string; code: string }, input: FbaSendQtyInput, result: FbaSendQtyResult, firstFrom: FbaSendQtyRow | null, skuCap: number | null): SkuDecision => {
    const steps = [...result.steps]
    const d: SkuDecision = {
      snapshotId: randomUUID(), productId: row.productId, sku: row.sku, fromLocationId: from.id, fromCode: from.code,
      inputs: { ...input, amazonSays: row.amazonSays, name: row.name, thumbnailUrl: row.thumbnailUrl },
      result, steps, band: result.band, cover: result.fbaCover, need: result.need, ours: null, pack: null, decision: 'OK', reason: null,
    }
    const sleep = sleepOf.get(snoozeKey(from.id, row.productId))
    if (sleep) return asleep(d, sleep, sleepWords)
    const facts = factOf.get(row.productId) ?? { id: row.productId, brand: null, productType: null, parentId: null }
    const owner = ownerOf(marketRules, facts)
    if (owner && owner.id !== rule.id && owner.level === 'OFF') return { ...d, decision: 'SKIP', reason: `Rule off: "${owner.name}"` }
    const since = stuck.get(row.productId)
    if (since) return { ...d, decision: 'SKIP', reason: `Inbound stuck since ${since.toISOString().slice(0, 10)} (over ${business?.fbaAutoIgnoreStuckDays ?? 30} d)` }
    if (result.skip) return { ...d, decision: 'SKIP', reason: result.skip.words }
    const met = triggerMet(trigger, { band: result.band, fbaCover: result.fbaCover, fbaAvailable: result.fbaAvailable, fbaInTransit: result.fbaInTransit })
    if (!met.due) return { ...d, decision: 'OK', reason: met.why }
    if (result.need === 0) return { ...d, decision: 'OK', reason: 'Due, but nothing is needed: enough at, to and planned for Amazon' }
    const original = firstFrom ?? row
    if (original.inDrafts > 0) return { ...d, decision: 'IN_DRAFT', reason: `${original.inDrafts} units already in an open draft` }
    if (inOtherCard.has(row.productId)) return { ...d, decision: 'IN_DRAFT', reason: 'Already on another rule\'s open proposal' }
    let pack = result.ours
    if (!pack || pack.units === 0) {
      return { ...d, ours: 0, decision: 'CAPPED', reason: result.limitedBy === 'CASES' ? 'No whole case fits what may leave the warehouse' : `Warehouse free is ${result.warehouseFree}` }
    }
    let decision: FbaAutoDecision = level === 'OBSERVE' ? 'OBSERVE' : 'PROPOSE'
    let reason: string | null = met.why
    let skuLimit: SkuDecision['skuLimit'] = null
    if (skuCap !== null && pack.units > skuCap) {
      const cut = cutTo(skuCap, input)
      steps.push(`Capped: at most ${perSkuCap} units per SKU${skuCap !== perSkuCap ? ` (${skuCap} left after the first From)` : ''} → ${cut.units}`)
      pack = cut
      decision = 'CAPPED'
      reason = `Capped at ${perSkuCap} units per SKU`
      skuLimit = { max: perSkuCap ?? skuCap, left: skuCap }
      if (cut.units === 0) return { ...d, steps, ours: 0, pack: cut, decision, reason, skuLimit }
    }
    // FB-13a: one send carries at most FBA_SEND_MAX_UNITS_PER_SKU of a SKU (Edit refuses more too).
    const sendLimited = pack.units > FBA_SEND_MAX_UNITS_PER_SKU
    if (sendLimited) {
      pack = cutTo(FBA_SEND_MAX_UNITS_PER_SKU, input)
      steps.push(`Capped: a send takes at most ${FBA_SEND_MAX_UNITS_PER_SKU} units of one SKU → ${pack.units}`)
      decision = 'CAPPED'
      reason = `Capped at ${FBA_SEND_MAX_UNITS_PER_SKU} units in one send`
    }
    if (minLine !== null && pack.units < minLine && !URGENT.has(result.band ?? '')) {
      steps.push(`Below the smallest line (${pack.units} < ${minLine}): waits`)
      return { ...d, steps, ours: pack.units, pack, decision: 'BELOW_MIN', reason: `Too small (${pack.units} < ${minLine} units), waits`, skuLimit, sendLimited }
    }
    return { ...d, steps, ours: pack.units, pack, decision, reason, skuLimit, sendLimited }
  }

  const firstById = new Map<string, FbaSendQtyRow>()
  for (const row of first.rows) {
    const facts = factOf.get(row.productId) ?? { id: row.productId, brand: null, productType: null, parentId: null }
    const owner = ownerOf(marketRules, facts)
    // A SKU a narrower rule (switched on) owns is that rule's: not looked at here.
    if (owner && owner.id !== rule.id && owner.level !== 'OFF') continue
    // A business rule with no filter looks at every FBA SKU; one no rule matches is still its own.
    firstById.set(row.productId, row)
    const input = inputOf(row, first.settings)
    decisions.push(decide(row, froms[0], input, fbaSendQty(input), null, perSkuCap))
  }

  // From #2: only what From #1 left short, worked out by the same maths with From #1's units counted as planned.
  if (froms.length > 1) {
    // Short: proposed below its need by the warehouse or the cases, or nothing at all could leave From #1. A SKU the
    // per-SKU cap cut (its pack is set) is not short.
    const short = decisions.filter((d) => ((d.decision === 'PROPOSE' || d.decision === 'OBSERVE') || (d.decision === 'CAPPED' && d.pack === null))
      && d.need - (d.ours ?? 0) > 0)
    if (short.length) {
      const taken = new Map(short.map((d) => [d.productId, d.ours ?? 0]))
      const second = await deps.compute({ from: froms[1].code, market: rule.market, productIds: [...taken.keys()], now, settings })
      for (const row of second.rows) {
        const before = firstById.get(row.productId)
        if (!before) continue
        const input = { ...inputOf(row, second.settings), inDrafts: row.inDrafts + (taken.get(row.productId) ?? 0) }
        const result = fbaSendQty(input)
        result.steps.unshift(`From ${froms[0].code} already takes ${taken.get(row.productId) ?? 0}: counted as planned`)
        decisions.push(decide(row, froms[1], input, result, before, perSkuCap === null ? null : Math.max(0, perSkuCap - (taken.get(row.productId) ?? 0))))
      }
    }
  }

  // 5. The run cap (business), across today's cards: worst band first, then the biggest need.
  const runCap = business?.fbaAutoMaxUnitsPerRun ?? null
  if (runCap !== null && runCap >= 0) {
    // A rerun replaces this rule's open card (not counted); on low stock it adds to it (counted, less this SKU's line).
    const today = await prisma.fbaAutomationProposal.findMany({
      where: { runDay: dayDate(runDay), status: { in: ['PENDING', 'APPROVED'] }, ...(only ? {} : { NOT: { ruleId: rule.id, status: 'PENDING' } }) },
      select: { units: true, ruleId: true, status: true, lines: true },
    })
    const counted = (p: (typeof today)[number]) => (only && p.ruleId === rule.id && p.status === 'PENDING'
      ? p.units - activeLines(linesOf(p.lines)).filter((l) => l.productId === only).reduce((n, l) => n + l.units, 0)
      : p.units)
    let budget = Math.max(0, runCap - today.reduce((n, p) => n + counted(p), 0))
    const order = decisions.filter((d) => IN_PROPOSAL.has(d.decision) && (d.ours ?? 0) > 0)
      .sort((a, b) => bandRank(a.band) - bandRank(b.band) || b.need - a.need || a.sku.localeCompare(b.sku))
    for (const d of order) {
      if (d.ours! <= budget) { budget -= d.ours!; continue }
      d.dayCut = { max: runCap, left: budget }
      const cut = cutTo(budget, d.inputs)
      d.steps.push(`Capped: the business sends at most ${runCap} units a day → ${cut.units}`)
      d.pack = cut
      d.ours = cut.units
      d.decision = 'CAPPED'
      d.reason = `Cut by the daily cap (${runCap} units)`
      budget -= cut.units
    }
  }

  // FB-13a: why each line sends less than its need, and the PO that refills own stock when that is short.
  const caps = await capsOf(decisions.filter((d) => IN_PROPOSAL.has(d.decision)), deps)

  // Cards: one per From, the worst first, at most FBA_SEND_MAX_SKUS lines, dropped below the smallest card.
  const minCard = minOf(rule.minDraftUnits, business?.fbaAutoMinUnits)
  // PROPOSE and AUTO leave a card a person approves (AUTO books nothing in this build: FB-17); OBSERVE only watches.
  const status: 'PENDING' | 'OBSERVED' = level === 'OBSERVE' ? 'OBSERVED' : 'PENDING'
  const proposals: ProposalDraft[] = []
  for (const from of froms) {
    const mine = decisions.filter((d) => d.fromLocationId === from.id && IN_PROPOSAL.has(d.decision) && (d.ours ?? 0) > 0)
      .sort((a, b) => bandRank(a.band) - bandRank(b.band) || b.need - a.need || a.sku.localeCompare(b.sku))
    for (const d of mine.slice(FBA_SEND_MAX_SKUS)) { d.decision = 'CAPPED'; d.reason = `More than ${FBA_SEND_MAX_SKUS} SKUs on one card: waits` }
    const kept = mine.slice(0, FBA_SEND_MAX_SKUS)
    const units = kept.reduce((n, d) => n + (d.ours ?? 0), 0)
    if (kept.length === 0) continue
    if (minCard !== null && units < minCard) {
      for (const d of kept) { d.decision = 'BELOW_MIN'; d.reason = `The card is too small (${units} < ${minCard} units), waits` }
      continue
    }
    // FB-13a: a SKU own stock left at 0 (and no other From sends) is on the card as a waiting 0 line with its reason.
    const waiting = decisions.filter((d) => d.fromLocationId === from.id && d.decision === 'CAPPED' && d.ours === 0
      && caps.get(d.snapshotId)?.reasons.some((r) => r.code === 'OWN_STOCK' || r.code === 'OWN_FLOOR')
      && !decisions.some((o) => o.productId === d.productId && IN_PROPOSAL.has(o.decision) && (o.ours ?? 0) > 0))
    const lines: FbaProposalLine[] = [...kept, ...waiting.slice(0, FBA_SEND_MAX_SKUS - kept.length)].map((d) => ({
      productId: d.productId, sku: d.sku, cases: d.pack?.cases ?? [], looseUnits: d.pack?.looseUnits ?? 0, units: d.ours ?? 0,
      snapshotId: d.snapshotId, skipped: false, proposedUnits: d.ours ?? 0, cap: caps.get(d.snapshotId) ?? null,
    }))
    proposals.push({ fromLocationId: from.id, fromCode: from.code, status, lines, ...totalsOf(lines), limits: null, exceptions: null, exceptionCode: null })
  }

  // 7. Limits (FB-11): one decision per card at PROPOSE / AUTO — checked here, written with the card below.
  const deciding = level === 'PROPOSE' || level === 'AUTO'
  const limits = deciding && proposals.length ? await limitsForRule(rule.limits) : null
  let month = deciding && proposals.length ? await monthToDateCents(now) : 0
  const dataAgeHours = checks.fbaSyncAt ? Math.max(0, (now.getTime() - checks.fbaSyncAt.getTime()) / 3_600_000) : null
  const byLine = new Map(decisions.map((d) => [d.snapshotId, d]))
  const ownDaysAfter = (line: FbaProposalLine): number | null | undefined => {
    const d = line.snapshotId ? byLine.get(line.snapshotId) : undefined
    if (!d) return undefined
    const perDay = d.inputs.ownChannelsPerDay
    if (!(perDay > 0)) return null
    return Math.max(0, d.inputs.fromAvailable - d.inputs.inOpenDraftsFromHere - line.units) / perDay
  }
  // FB-13: the card facts, read once before the transaction (the cards' SKUs and those an open card may carry over).
  let skuFacts: Map<string, FbaSkuFacts> = new Map()
  let marketFacts: ReturnType<typeof marketFactsOf> | null = null
  const needsCardFacts = deciding && proposals.length > 0 && !deps.cardFacts
  const needsCapacity = deciding && proposals.length > 0 && !!deps.capacity
  let cardIds: string[] = []
  if (needsCardFacts || needsCapacity) {
    const carried = opts.dryRun ? [] : await prisma.fbaAutomationProposal.findMany({ where: { ruleId: rule.id, market: rule.market, status: 'PENDING' }, select: { lines: true } })
    cardIds = [...proposals.flatMap((p) => p.lines), ...carried.flatMap((c) => linesOf(c.lines))].map((line) => line.productId)
  }
  if (needsCardFacts) {
    ;[skuFacts, marketFacts] = await Promise.all([
      readSkuFacts(cardIds),
      marketReadiness(workspaceIdForQuery(), rule.market, now).then(marketFactsOf).catch(() => null),
    ])
  }
  // FB-17b: the capacity left in the market, read once before the transaction; each card is checked against it, and a
  // card this run lets through at AUTO counts as booked for the next one.
  let capacityState: FbaCapacityState | null = null
  let capacityError: string | null = null
  const passedLoads: FbaCapacityLoad[] = []
  if (needsCapacity) {
    capacityState = await deps.capacity!(rule.market, now, cardIds).catch((error) => {
      capacityError = `Capacity could not be read: ${error instanceof Error ? error.message : String(error)}`
      return null
    })
  }
  const stuckOf = (fromLocationId: string) => decisions
    .filter((d) => d.fromLocationId === fromLocationId && stuck.has(d.productId))
    .map((d) => ({ sku: d.sku, since: stuck.get(d.productId)!.toISOString() }))
  /** The most a line may send and keep the own floor (limits.ownFloorDays of own sales); null = no own sales / not known. */
  const keepFloor = (line: FbaProposalLine): number | null => {
    const d = line.snapshotId ? byLine.get(line.snapshotId) : undefined
    if (!d || !(d.inputs.ownChannelsPerDay > 0)) return null
    return Math.max(0, d.inputs.fromAvailable - d.inputs.inOpenDraftsFromHere - Math.ceil(d.inputs.ownChannelsPerDay * limits!.ownFloorDays))
  }
  const checkCard = async (p: ProposalDraft, lines: readonly FbaProposalLine[], proposalId: string | null) => {
    const key = { ruleId: rule.id, market: rule.market, fromLocationId: p.fromLocationId, lines }
    const given = deps.sendFacts ? await deps.sendFacts(key) : {}
    const { boxes: cardBoxes, ...card } = deps.cardFacts ? await deps.cardFacts(key) : cardFactsOf(lines, skuFacts, marketFacts)
    // FB-17b capacity from the run's read when nobody handed one in (the card's line units × unit m³).
    const capacity = given.capacity !== undefined ? given.capacity
      : capacityState ? capacityForLines(capacityState, activeLines(lines), passedLoads)
        : capacityError ? { fits: null, words: capacityError } : undefined
    // FB-9 boxes from the carton builder when nobody handed boxes in.
    const facts: FbaSendFacts = { ...given, ...(capacity !== undefined ? { capacity } : {}), boxes: given.boxes ?? cardBoxes ?? null }
    const send = sendOfLines(lines, ownDaysAfter, facts)
    // FB-13: the exceptions from the limit checks and the card facts; those the limit checks do not carry go into the
    // decision too, so a send with an exception is never a PASS.
    const pre = checkFbaLimits(send, limits!, month, { ...facts, dataAgeHours })
    const exceptions = fbaExceptionsFor({
      ...card, checks: pre.checks, stuckInbound: stuckOf(p.fromLocationId), now: now.toISOString(),
      lines: activeLines(lines).map((line) => ({ sku: line.sku, units: line.units, keepFloorUnits: keepFloor(line) })),
    })
    const held = (code: string) => pre.checks.find((c) => c.code === code)?.pass === true
    const extra = exceptions.filter((e) => !FBA_LIMIT_EXCEPTION_CODES.includes(e.code) || (e.code === 'CAPACITY' && held('CAPACITY')))
    const { result, data } = decisionRow({
      runId, proposalId, ruleId: rule.id, level: level as 'PROPOSE' | 'AUTO', send, limits: limits!,
      monthToDateCents: month, decidedBy: 'auto', now,
      facts: { ...facts, dataAgeHours, exceptions: [...(facts.exceptions ?? []), ...extra.map((e) => ({ code: e.code, words: e.words }))] },
    })
    // A later card of the same run counts what an earlier PASS at AUTO was allowed.
    if (level === 'AUTO' && result.verdict === 'PASS') {
      month += typeof facts.estimateCents === 'number' ? facts.estimateCents : 0
      passedLoads.push(linesLoad(`card ${proposalId ?? 'new'}`, activeLines(lines)))
    }
    p.limits = { verdict: result.verdict, held: result.held, total: result.total, words: result.words }
    p.exceptions = exceptions
    p.exceptionCode = primaryException(exceptions)?.code ?? null
    return data
  }

  const countNow = (): RunCounts => {
    const first1 = decisions.filter((d) => d.fromLocationId === froms[0].id)
    const sleeping = decisions.filter((d) => d.snoozed)
    return {
      looked: first1.length,
      due: first1.filter((d) => d.decision !== 'OK' && d.decision !== 'SKIP').length,
      proposed: proposals.reduce((n, p) => n + p.skus, 0),
      skipped: first1.filter((d) => d.decision === 'SKIP').length,
      capped: decisions.filter((d) => d.decision === 'CAPPED').length,
      inDraft: first1.filter((d) => d.decision === 'IN_DRAFT').length,
      belowMin: decisions.filter((d) => d.decision === 'BELOW_MIN').length,
      units: proposals.reduce((n, p) => n + p.units, 0),
      proposals: proposals.length,
      snoozed: new Set(sleeping.map((d) => d.productId)).size,
      snoozedOut: new Set(sleeping.filter(soldOutAtAmazon).map((d) => d.productId)).size,
    }
  }
  const outcome: RunOutcome = { ...base, status: 'DONE', skipReason: opts.dryRun ? checks.reason : null, counts: countNow(), dataAges: checks.ages, decisions, proposals }
  if (opts.dryRun) {
    // The Test answers the verdicts too; nothing is written.
    if (deciding) for (const p of proposals) await checkCard(p, p.lines, null)
    return outcome
  }

  // 6. Store, in one transaction.
  const expiresAt = new Date(now.getTime() + FBA_PROPOSAL_TTL_DAYS * DAY_MS)
  await prisma.$transaction(async (tx) => {
    // A person may have snoozed or woken a SKU while the run worked it out: from here on they wait for this run.
    for (const from of [...froms].sort((a, b) => a.id.localeCompare(b.id))) await lockSnoozeKey(tx, from.id, rule.market)
    const nowAsleep = await activeSnoozes(tx, { market: rule.market, fromLocationIds: froms.map((f) => f.id) }, now)
    const late = nowAsleep.filter((s) => !sleepOf.has(snoozeKey(s.fromLocationId, s.productId)))
    if (late.length) {
      const lateOf = new Map(late.map((s) => [snoozeKey(s.fromLocationId, s.productId), s]))
      for (const [i, d] of decisions.entries()) {
        const sleep = lateOf.get(snoozeKey(d.fromLocationId, d.productId))
        if (sleep) decisions[i] = asleep(d, sleep, (s) => `Snoozed by a person while this run worked: ${s.reason}`)
      }
      for (const p of proposals.splice(0)) {
        p.lines = p.lines.filter((line) => !lateOf.has(snoozeKey(p.fromLocationId, line.productId)))
        Object.assign(p, totalsOf(p.lines))
        if (p.skus > 0) proposals.push(p)
      }
    }
    const counts = countNow()
    outcome.counts = counts
    const sleepingFrom = (fromLocationId: string) => new Set(nowAsleep.filter((s) => s.fromLocationId === fromLocationId).map((s) => s.productId))
    if (decisions.length) {
      await tx.fbaAutomationSkuSnapshot.createMany({
        data: decisions.map((d) => {
          const { steps: _steps, ...result } = d.result
          return {
            id: d.snapshotId, runId: runId!, ruleId: rule.id, productId: d.productId, sku: d.sku, market: rule.market,
            fromLocationId: d.fromLocationId, runDay: dayDate(runDay),
            inputs: { ...d.inputs, from: d.fromCode } as unknown as Prisma.InputJsonValue,
            result: result as unknown as Prisma.InputJsonValue,
            steps: d.steps, band: d.band, cover: d.cover, need: d.need, ours: d.ours, decision: d.decision, reason: d.reason,
          }
        }),
      })
    }
    for (const p of proposals) {
      const card = await (only ? addToOpenCard : storeCard)(tx, rule, runId!, runDay, p, expiresAt, sleepingFrom(p.fromLocationId))
      if (deciding) {
        await tx.fbaSendDecision.create({ data: await checkCard(p, card.lines, card.id) })
        // FB-13: the card's exceptions as at this run; a fresh run clears an earlier pick (its facts are new).
        await tx.fbaAutomationProposal.update({
          where: { id: card.id },
          data: { exceptionCode: p.exceptionCode ?? null, exceptions: (p.exceptions ?? []) as unknown as Prisma.InputJsonValue, exceptionAt: now, exceptionDecision: Prisma.DbNull },
        })
      }
    }
    await tx.fbaAutomationRun.update({
      where: { id: runId! },
      data: { status: 'DONE', counts: counts as unknown as Prisma.InputJsonValue, dataAges: checks.ages as Prisma.InputJsonValue, fbaSyncAt: checks.fbaSyncAt, finishedAt: new Date() },
    })
    await publishRunFinished(tx, { runId: runId!, ruleId: rule.id, status: 'DONE', proposals: proposals.length, skipped: counts.skipped })
  }, { isolationLevel: 'ReadCommitted', maxWait: 10_000, timeout: 60_000 })
  return outcome
}

/** FB-13a: the cap of each decision (by snapshot id), the refill read once for the SKUs own stock left short. */
async function capsOf(decisions: readonly SkuDecision[], deps: RunDeps): Promise<Map<string, FbaLineCap | null>> {
  const capOne = (d: SkuDecision, refill: Refill | null) => fbaCapReason({
    need: d.need,
    own: { from: d.fromCode, available: d.inputs.fromAvailable, inOpenDrafts: d.inputs.inOpenDraftsFromHere, floorUnits: d.result.keepBack, floorDays: d.inputs.settings.keepBackDays },
    skuLimit: d.skuLimit ?? null, sendLimit: d.sendLimited ? FBA_SEND_MAX_UNITS_PER_SKU : null, dayUnits: d.dayCut ?? null,
    sends: d.ours ?? 0, cases: d.pack?.cases ?? [], refill,
  })
  const caps = new Map(decisions.map((d) => [d.snapshotId, capOne(d, null)]))
  const short = decisions.filter((d) => caps.get(d.snapshotId)?.reasons.some((r) => r.code === 'OWN_STOCK' || r.code === 'OWN_FLOOR'))
  if (short.length === 0) return caps
  const products = [...new Map(short.map((d) => [d.productId, { id: d.productId, sku: d.sku }])).values()]
  const refills = await (deps.refills ?? readRefills)(products)
  for (const d of short) caps.set(d.snapshotId, capOne(d, refills.get(d.productId) ?? null))
  return caps
}

/**
 * One card: under the rule + From + market lock, the open card of the same status is EXPIRED and this one made. A
 * PENDING card takes over every line a person edited or skipped on the one it replaces, unchanged. `asleep` = the SKUs snoozed
 * for this From → To now: a line that was skipped with a snooze goes on only while the SKU sleeps, and no other line of a
 * sleeping SKU goes on.
 */
async function storeCard(tx: Tx, rule: RuleRow, runId: string, runDay: string, p: ProposalDraft, expiresAt: Date, asleep: ReadonlySet<string>): Promise<{ id: string; lines: FbaProposalLine[] }> {
  await lockProposalKey(tx, rule.id, p.fromLocationId, rule.market)
  const open = await tx.fbaAutomationProposal.findMany({
    where: { ruleId: rule.id, fromLocationId: p.fromLocationId, market: rule.market, status: p.status },
    select: { id: true, lines: true, planId: true },
  })
  let lines = p.lines
  if (p.status === 'PENDING') {
    const kept = open.flatMap((card) => linesOf(card.lines)).filter((line) => (line.skipped
      ? !line.snoozed || asleep.has(line.productId)
      : !!line.editedBy && !asleep.has(line.productId)))
    if (kept.length) {
      const byId = new Map(kept.map((line) => [line.productId, line]))
      lines = [...lines.map((line) => byId.get(line.productId) ?? line), ...kept.filter((line) => !lines.some((l) => l.productId === line.productId))]
    }
  }
  for (const card of open) {
    await tx.fbaAutomationProposal.update({ where: { id: card.id }, data: { status: 'EXPIRED' } })
    await publishProposalChanged(tx, { id: card.id, ruleId: rule.id, status: 'EXPIRED', planId: card.planId, lines: linesOf(card.lines) })
  }
  const totals = totalsOf(lines)
  const created = await tx.fbaAutomationProposal.create({
    data: {
      runId, ruleId: rule.id, market: rule.market, fromLocationId: p.fromLocationId, runDay: dayDate(runDay), status: p.status,
      lines: lines as unknown as Prisma.InputJsonValue, units: totals.units, skus: totals.skus, expiresAt,
    },
    select: { id: true },
  })
  await publishProposalChanged(tx, { id: created.id, ruleId: rule.id, status: p.status as FbaProposalStatus, planId: null, lines })
  return { id: created.id, lines }
}

/**
 * On low stock: the line(s) go onto the rule's open PENDING card of this From + market; with none open, a new card. An
 * unedited line of the same SKU is replaced by the fresh one; a line a person edited, skipped, or that went into a draft
 * stays as it is — but for a line that was skipped with a snooze that is over: its fresh one takes its place. The open card is
 * never expired here (the nightly card keeps its other SKUs).
 */
async function addToOpenCard(tx: Tx, rule: RuleRow, runId: string, runDay: string, p: ProposalDraft, expiresAt: Date, asleep: ReadonlySet<string>): Promise<{ id: string; lines: FbaProposalLine[] }> {
  await lockProposalKey(tx, rule.id, p.fromLocationId, rule.market)
  const open = await tx.fbaAutomationProposal.findFirst({
    where: { ruleId: rule.id, fromLocationId: p.fromLocationId, market: rule.market, status: 'PENDING' },
    orderBy: { createdAt: 'desc' }, select: { id: true, lines: true },
  })
  if (!open) return storeCard(tx, rule, runId, runDay, p, expiresAt, asleep)
  const lines = [...linesOf(open.lines)]
  for (const line of p.lines) {
    const at = lines.findIndex((l) => l.productId === line.productId)
    if (at === -1) lines.push(line)
    else if (lines[at].skipped ? lines[at].snoozed && !asleep.has(line.productId) : !lines[at].editedBy && !lines[at].inDraft) lines[at] = line
  }
  const totals = totalsOf(lines)
  await tx.fbaAutomationProposal.update({ where: { id: open.id }, data: { lines: lines as unknown as Prisma.InputJsonValue, units: totals.units, skus: totals.skus } })
  await publishProposalChanged(tx, { id: open.id, ruleId: rule.id, status: 'PENDING', planId: null, lines })
  return { id: open.id, lines }
}

/* ── on low stock (FBA v3 FB-5) ───────────────────────────────────────────────────────────────── */

/** The business may run on low stock: no kill switch, and its level (the 'fba-send' switch under its env) is PROPOSE. */
export async function lowStockAllowed(deps: Pick<RunDeps, 'businessLevel'> = DEFAULT_RUN_DEPS): Promise<{ ok: boolean; why: string | null }> {
  const settings = await prisma.brandSettings.findFirst({ select: { fbaAutoKill: true } })
  if (settings?.fbaAutoKill) return { ok: false, why: 'Stopped by kill switch' }
  const level = await deps.businessLevel()
  return level === 'PROPOSE' || level === 'AUTO' ? { ok: true, why: null } : { ok: false, why: `The business level is ${level}` }
}

/**
 * One SKU's run on low stock: in each market, the rule that owns the SKU runs for it alone — only a rule at PROPOSE
 * (runRule checks the business level and the kill switch again). Returns each rule's outcome.
 */
export async function runLowStock(trigger: LowStockTrigger, deps: RunDeps = DEFAULT_RUN_DEPS, now: Date = new Date()): Promise<RunOutcome[]> {
  if (!(await lowStockAllowed(deps)).ok) return []
  const product = await prisma.product.findFirst({
    where: { id: trigger.productId, deletedAt: null, isParent: false },
    select: { id: true, brand: true, productType: true, parentId: true },
  })
  if (!product) return []
  const rules: ScopeRule[] = await prisma.fbaAutomationRule.findMany({
    where: { deletedAt: null },
    select: { id: true, name: true, level: true, scope: true, market: true, brands: true, productTypes: true, productIds: true, createdAt: true },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
  })
  const outcomes: RunOutcome[] = []
  for (const market of [...new Set(rules.map((r) => r.market))]) {
    const owner = ownerOf(rules.filter((r) => r.market === market), product)
    if (!owner || (owner.level !== 'PROPOSE' && owner.level !== 'AUTO')) continue
    outcomes.push(await runRule(owner.id, { kind: 'LOW_STOCK', now, lowStock: trigger }, deps))
  }
  return outcomes
}

/* ── the tick (every 15 minutes, per business) ────────────────────────────────────────────────── */

/** Undecided cards past their day expire; runs older than 90 days go (their snapshots with them; approved cards stay). */
export async function housekeeping(now: Date): Promise<{ expired: number; pruned: number }> {
  const due = await prisma.fbaAutomationProposal.findMany({ where: { status: { in: ['PENDING', 'OBSERVED'] }, expiresAt: { lt: now } }, select: { id: true, ruleId: true, lines: true } })
  if (due.length) {
    await prisma.$transaction(async (tx) => {
      for (const card of due) {
        const moved = await tx.fbaAutomationProposal.updateMany({ where: { id: card.id, status: { in: ['PENDING', 'OBSERVED'] } }, data: { status: 'EXPIRED' } })
        if (moved.count) await publishProposalChanged(tx, { id: card.id, ruleId: card.ruleId, status: 'EXPIRED', planId: null, lines: linesOf(card.lines) })
      }
    })
  }
  const before = new Date(now.getTime() - FBA_RUN_KEEP_DAYS * DAY_MS)
  const old = await prisma.fbaAutomationRun.findMany({ where: { startedAt: { lt: before } }, select: { id: true }, take: 500 })
  if (old.length) {
    const runIds = old.map((r) => r.id)
    await prisma.fbaAutomationProposal.deleteMany({ where: { runId: { in: runIds }, status: { not: 'APPROVED' } } })
    await prisma.fbaAutomationRun.deleteMany({ where: { id: { in: runIds } } })
  }
  return { expired: due.length, pruned: old.length }
}

/**
 * One tick in one business: kill switch and level first, then — once Rome time is at or past the run time — each rule
 * switched on that has no scheduled run today runs once.
 */
export async function fbaAutomationTick(now: Date = new Date(), deps: RunDeps = DEFAULT_RUN_DEPS, chainDeps?: Partial<ChainDeps>): Promise<string> {
  const settings = await prisma.brandSettings.findFirst({ select: { fbaAutoKill: true, fbaAutoRunAt: true } })
  const kept = await housekeeping(now)
  const tidy = kept.expired || kept.pruned ? ` (expired ${kept.expired}, pruned ${kept.pruned})` : ''
  if (settings?.fbaAutoKill) return `stopped by kill switch${tidy}`
  if ((await deps.businessLevel()) === 'OFF') return `business level OFF${tidy}`
  const runAt = isRunAt(settings?.fbaAutoRunAt) ? settings!.fbaAutoRunAt : FBA_AUTO_RUN_AT_DEFAULT
  if (romeTime(now) < runAt) return `waits for ${runAt} Rome${tidy}`
  const day = romeDay(now)
  const rules = await prisma.fbaAutomationRule.findMany({ where: { deletedAt: null, level: { not: 'OFF' } }, select: { id: true }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] })
  if (rules.length === 0) return `no rule switched on${tidy}`
  const ran = await prisma.fbaAutomationRun.findMany({ where: { dedupeKey: { in: rules.map((r) => `sched:${r.id}:${day}`) } }, select: { dedupeKey: true } })
  const done = new Set(ran.map((r) => r.dedupeKey))
  const tally: Record<string, number> = {}
  for (const rule of rules) {
    if (done.has(`sched:${rule.id}:${day}`)) continue
    const outcome = await runRule(rule.id, { kind: 'SCHEDULED', now }, deps)
    tally[outcome.status] = (tally[outcome.status] ?? 0) + 1
    if (outcome.counts.snoozed) tally.SNOOZED = (tally.SNOOZED ?? 0) + outcome.counts.snoozed
  }
  const words = Object.entries(tally).map(([k, v]) => `${k.toLowerCase()}=${v}`).join(' ')
  // FB-17: the Auto chain (parcels only), behind its own gate (server switch, kill switch, levels); else it says why.
  const chain = await fbaAutoChainTick(now, { ...DEFAULT_CHAIN_DEPS, businessLevel: deps.businessLevel, ...(chainDeps ?? {}) })
  return `${words || 'all rules ran today'}${tidy}${chain ? ` · ${chain}` : ''}`
}

/* ── a person's doors ─────────────────────────────────────────────────────────────────────────── */

const decisionView = (d: SkuDecision) => ({
  productId: d.productId, sku: d.sku, from: d.fromCode, band: d.band, cover: d.cover, need: d.need, ours: d.ours, pack: d.pack,
  decision: d.decision, reason: d.reason, steps: d.steps, amazonSays: d.inputs.amazonSays, basis: d.result.basis ?? null,
})
const outcomeView = (o: RunOutcome) => ({
  runId: o.runId, ruleId: o.ruleId, status: o.status, level: fbaLevelOut(o.level), runDay: o.runDay, skipReason: o.skipReason, error: o.error,
  counts: o.counts, settings: o.settings, dataAges: o.dataAges, proposals: o.proposals, skus: o.decisions.map(decisionView),
})

/** "Test on today's data": the whole run, nothing saved, whatever the levels. */
export async function testRule(ruleId: string, deps: RunDeps = DEFAULT_RUN_DEPS, now?: Date) {
  return outcomeView(await runRule(ruleId, { kind: 'MANUAL', dryRun: true, now }, deps))
}

/** "Run now": a MANUAL run, watch only (OBSERVE at most) — it stores the log and an OBSERVED card, never a PENDING one. */
export async function runNow(ruleId: string, who: { actor: string }, deps: RunDeps = DEFAULT_RUN_DEPS, now?: Date) {
  return outcomeView(await runRule(ruleId, { kind: 'MANUAL', watchOnly: true, startedBy: who.actor, now }, deps))
}
