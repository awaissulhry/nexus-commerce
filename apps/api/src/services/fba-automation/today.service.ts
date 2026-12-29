/**
 * FBA v3 FB-12 — the Today tab in ONE read (boards F30 Today, F31 its states, F42 phone): what needs you, what ran last
 * night, the FBA cover per market, this month's capacity, the next run, what the viewer may do, and how old the data is.
 * Spec: docs/fulfillment-redesign/fba-v3/plan-notes/P1-backend.md FB-12.
 *
 * Read only: nothing is written, booked, sent or queued; never an Amazon call, never an FBA quantity. It REUSES, never
 * re-derives: the supply status ladder (supply-status.service `readSupplyStatuses`, FBA lane), the market readiness
 * (market-settings.service `marketReadiness`: capacity and its 35-day staleness), the month used (auto-limits
 * `monthToDateCents`), the business level (run.service `DEFAULT_RUN_DEPS.businessLevel`) and which rule owns a SKU
 * (rule-shape `ownerOf`), a send that waits for a person (read.service `planViews`). The queries are batched (one per
 * table), never one per row.
 *
 * Honest about what is not built: a fact the backend does not have yet (m³ at Amazon, the restock report age) is returned
 * as null with its reason in the section's `comingLater`, never invented. FB-17 fills booking (booked, € since the run,
 * open void windows with Amazon's deadlines, the carrier and option expiry of a send Auto did not book) and the stop.
 * The low SKUs (easy send C1) are read always, also with no rule and level Off, from the same ONE supply read as the cover;
 * a read that failed or is switched off answers `low: null`, never 0, and the rest of Today still answers.
 * Kill switches: the FBA automation kill switch (BrandSettings.fbaAutoKill) is shown (nextRunAt null); the supply status
 * switch NEXUS_DISABLE_SUPPLY_STATUS leaves the cover section empty with its words and `low` null.
 */
import { Prisma } from '@prisma/client'
import { fbaChecksOf, type FbaLimitCheck } from '@nexus/shared/fba-limits'
import { FBA_PERSON_STATUSES, type FbaShipmentTransport } from '@nexus/shared/fba-send'
import { SUPPLY_LEVELS, isAtRisk, type SupplyLevel } from '@nexus/shared/supply-status'
import { workspaceIdForQuery } from '@nexus/database/workspace-context'
import prisma from '../../db.js'
import { envEnabled } from '../../utils/env-flag.js'
import { logger } from '../../utils/logger.js'
import { amazonMarketplaceId } from '../categories/marketplace-ids.js'
import { SUPPLY_DISABLED_WORDS, readSupplyStatuses, supplyStatusDisabled, type SupplyStatusRead } from '../supply/supply-status.service.js'
import { businessLimits, monthToDateCents } from './auto-limits.service.js'
import {
  DAY_MS, FBA_AUTO_RUN_AT_DEFAULT, activeLines, fbaAutoLevelEnabled, fbaLevelOut, isFbaAutoLevel, isRunAt, linesOf, nextRunAt, romeDay, romeTime,
  type FbaAutoActor, type FbaAutoLevel,
} from './common.js'
import { marketReadiness, type FbaMarketReadiness } from './market-settings.service.js'
import { cardView, type FbaExceptionCardView } from './exceptions.service.js'
import { ownerOf, type ScopeRule } from './rule-shape.js'
import { romeInstant } from '@nexus/shared/fba-working-day'
import { bookingsSince, openBookings, type FbaBookingWindowState } from '../fba-inbound/booking.service.js'
import { PLAN_VIEW_SELECT, planViews } from '../fba-inbound/read.service.js'
import { readEngineSwitch } from '../automation/engine-switch.service.js'
import { FBA_AUTO_ACTOR } from './auto-chain.service.js'
import { stopRecordOf } from './emergency-stop.service.js'
import { activeSnoozes } from './snooze.service.js'
import { readCapacityState } from './capacity.service.js'
import type { FbaCapacityLeft } from '@nexus/shared/fba-capacity'

/** The reads Today reuses from other services; a test hands in fakes. */
export interface TodayDeps {
  readSupply: (now: Date) => Promise<SupplyStatusRead>
  readiness: (market: string, now: Date) => Promise<FbaMarketReadiness>
  businessLevel: () => Promise<FbaAutoLevel>
  /** FB-17b: m³ at Amazon, booked and left per typed storage type (capacity.service). Absent → null + comingLater. */
  capacityLeft?: (market: string, readiness: FbaMarketReadiness, now: Date) => Promise<FbaCapacityLeft>
}
export const DEFAULT_TODAY_DEPS: TodayDeps = {
  readSupply: (now) => readSupplyStatuses({ now }),
  readiness: (market, now) => marketReadiness(workspaceIdForQuery(), market, now),
  capacityLeft: async (market, readiness, now) => (await readCapacityState(market, now, { readiness })).left,
  async businessLevel() {
    const { DEFAULT_RUN_DEPS } = await import('./run.service.js')
    return DEFAULT_RUN_DEPS.businessLevel()
  },
}

/** The words for what comes later (each section's `comingLater` names the null fields). */
const LATER = {
  bookedM3: 'Nexus has no m³ per booked send yet',
  carrier: 'A card Amazon has not quoted yet has no carrier: it shows once its send has Amazon\'s options',
  atAmazonM3: 'Nexus has no source for the m³ at Amazon yet',
  leftM3: 'Needs the m³ at Amazon',
  restock: 'The run does not store the restock report age yet',
} as const

/** FB-17d: the bookings Today lists with their window state, beyond open (days back from now). */
export const FBA_TODAY_BOOKED_DAYS = 7
/** FB-17d: the cards a person decided (approved or skipped) counted for "Turn on Auto" (days back from now). */
export const FBA_TURN_ON_AUTO_DECIDED_DAYS = 14

export type FbaTodayCheck = Pick<FbaLimitCheck, 'code' | 'limit' | 'value' | 'pass' | 'words' | 'override'>

export interface FbaTodayNeedsYouCard {
  proposalId: string
  decisionId: string
  ruleId: string
  ruleName: string | null
  market: string
  from: { id: string; code: string | null }
  runDay: string
  skus: number
  units: number
  /** From the stored decision (FB-9 boxes); null = not counted. */
  boxes: number | null
  carrier: string | null
  verdict: 'STOP' | 'NEEDS_PERSON'
  level: string
  /** The checks that stopped (pass false) or wait for a person (pass null). */
  failing: FbaTodayCheck[]
  held: number
  total: number
  words: string
  estimateCents: number | null
  optionExpiresAt: string | null
  /** FB-17: the plan Auto started for this card (Amazon quoted it; Auto did not book it); null = not asked yet. */
  planId: string | null
  /** FB-17: Amazon's void deadline of the pick; null = not quoted (never assumed). */
  voidableUntil: string | null
  decidedAt: string
  /** FB-13: the card's one exception code, its words and fixes, every exception, the version a decide sends back, a pick. */
  exception: Pick<FbaExceptionCardView, 'code' | 'title' | 'state' | 'override' | 'words' | 'fixes' | 'exceptions' | 'version' | 'decision' | 'exceptionAt'>
}

/** Easy send slice 7: a send that waits for a person, whoever started it. One that is on a card is not here too. */
export interface FbaTodaySend {
  planId: string
  /** DRAFT: not sent yet · WAITING_FOR_CHOICE: choose a price · READY_TO_SHIP: print labels, mark shipped · FAILED: stopped. */
  status: (typeof FBA_PERSON_STATUSES)[number]
  /** WAITING_FOR_CHOICE: Amazon's prices ended, so they must be asked again before one can be chosen. */
  pricesEnded: boolean
  /** Amazon shows boxes of it on the way that Nexus has not marked shipped. */
  amazonShowsShipped: boolean
  market: string | null
  from: string | null
  skus: number
  units: number
  /** Since when it waits (ISO); null = not known. */
  since: string | null
  /** Why it stopped or came back; null = nothing went wrong. */
  words: string | null
}

/**
 * Easy send C1: the SKUs that are Out, Critical or Low at Amazon with nothing on a plan or a draft yet, and on no card of
 * `needsYou`. `skus` / `units` / `productIds` = the ones Nexus can send now (the "Send … units" button).
 */
export interface FbaTodayLow {
  skus: number
  units: number
  productIds: string[]
  /** Low, and the own warehouse has nothing free to send. */
  noOwnStock: number
  /** Low, with units to send, but a person snoozed the SKU's suggested sends: no run proposes it (not in `skus`). */
  snoozed: number
  /** Low, but no units to send could be worked out (old inbound numbers, no full case): the SKU's own row says why. */
  notWorkedOut: number
  /** SKUs the last Amazon read gave no number to trust: not known if they are low. */
  notRead: number
}

export interface FbaTodayCoverMarket {
  market: string
  skus: number
  levels: Record<SupplyLevel, number>
  /** SKUs the last Amazon read gave no number to trust: in `skus`, in no level. */
  notKnown: number
  medianCoverDays: number | null
  nextLanding: { units: number; fc: string; date: string | null } | null
}

export interface FbaTodayCapacityMarket {
  market: string
  month: string
  typed: boolean
  enteredAt: string | null
  staleDays: number | null
  stale: boolean
  /** atAmazonM3 / bookedLastNightM3 (every send booked and not received yet) / leftM3: m³, 2 decimals; null = not known
   *  (`unknown` names what is missing). */
  types: Array<{ type: string; limitM3: number; atAmazonM3: number | null; bookedLastNightM3: number | null; leftM3: number | null; unknown: string | null }>
}

export interface FbaToday {
  generatedAt: string
  /** `count` = cards + sends. */
  needsYou: { count: number; cards: FbaTodayNeedsYouCard[]; sends: FbaTodaySend[]; comingLater: Record<string, string> }
  /** null = which SKUs are low could not be checked (the read failed or is switched off), never "0 are low". */
  low: FbaTodayLow | null
  lastNight: null | {
    night: string
    runs: { count: number; done: number; skipped: number; failed: number; skipReasons: string[] }
    looked: number
    cards: { pending: number; observed: number }
    verdicts: { PASS: number; STOP: number; NEEDS_PERSON: number }
    booked: { count: number | null; byAuto: number | null; byPerson: number | null }
    spentSinceRunCents: number | null
    monthUsedCents: number
    monthLimitCents: number
    voidWindowsOpen: number | null
    watchedOnly: { rules: number; sends: Array<{ ruleId: string; ruleName: string | null; market: string; units: number; skus: number }> }
    comingLater: Record<string, string>
  }
  coverByMarket: { markets: FbaTodayCoverMarket[]; warnings: string[]; disabled: string | null }
  capacity: { markets: FbaTodayCapacityMarket[]; comingLater: Record<string, string> }
  nextRun: {
    runAt: string
    nextRunAt: string | null
    kill: boolean
    onLowStock: { on: boolean; why: string | null }
    level: { business: string; autoSwitch: boolean; rules: Record<'OFF' | 'WATCH' | 'PROPOSE' | 'AUTO', number> }
    parcels: string
    pallets: string
    comingLater: Record<string, string>
  }
  /** FB-17d businessName: the business (profile) this Today is for, by its own name; null = not read. */
  viewer: { mayEditLimits: boolean; mayDecide: boolean; mayStop: boolean; mayStart: boolean; businessName: string | null }
  /**
   * FB-17d: the facts "Turn on Auto within limits" shows. daysOnPropose = whole days since the business switch was set to
   * Propose (AutomationSwitch 'fba-send' setAt); 0 when the business is not at Propose; null when not known (Auto on
   * already, or the server caps the level — `comingLater` says why). decidedCards = cards a person approved or skipped in
   * the last `decidedDays` days (Auto's own approvals not counted).
   */
  turnOnAuto: {
    daysOnPropose: number | null
    proposeSince: string | null
    decidedCards: number
    decidedDays: number
    decided: { approved: number; skipped: number }
    words: string
    comingLater: Record<string, string>
  }
  /** FB-17: the emergency stop (F37): who pressed it and when; the bookings still void-free. */
  stop: { stopped: boolean; at: string | null; by: string | null; words: string }
  /** FB-17: bookings whose void window is open now, soonest end first. */
  voidWindows: Array<{ planId: string; carrier: string | null; mode: string | null; amountCents: number | null; bookedBy: string | null; voidableUntil: string | null; msLeft: number | null; urgent: boolean; state: 'OPEN' }>
  /**
   * FB-17d: every send booked in the last `days` days, newest first, with where its void window stands — OPEN, FINAL (ended
   * or shipped: Amazon keeps the €), VOIDED (Void now pressed), CANCELLED (cancelled after booking), UNKNOWN (own carrier
   * or no deadline named). `voidWindows` stays the open ones only.
   */
  bookedWindows: {
    days: number
    windows: Array<{
      planId: string; carrier: string | null; mode: string | null; amountCents: number | null; bookedBy: string | null; bookedAt: string | null
      marketplaceId: string | null; units: number; voidableUntil: string | null; msLeft: number | null; urgent: boolean
      state: FbaBookingWindowState; words: string; voidedAt: string | null
    }>
    comingLater: Record<string, string>
  }
  readAges: { fbaStockAt: string | null; fbaStockHours: number | null; restockAt: string | null; salesDay: string | null; runAt: string | null; comingLater: Record<string, string> }
}

const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null)
const str = (v: unknown): string | null => (typeof v === 'string' && v ? v : null)
const median = (values: number[]): number | null => {
  if (values.length === 0) return null
  const sorted = [...values].sort((a, b) => a - b)
  const mid = Math.floor(sorted.length / 2)
  const m = sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2
  return Math.round(m * 10) / 10
}
const IN_TRANSIT = ['SHIPPED', 'IN_TRANSIT', 'RECEIVING'] as const
/** A read only when there is something to read (no query for an empty list). */
const when = async <T>(yes: boolean, read: () => PromiseLike<T[]>): Promise<T[]> => (yes ? read() : [])

export async function fbaToday(who: FbaAutoActor, now: Date = new Date(), deps: TodayDeps = DEFAULT_TODAY_DEPS): Promise<FbaToday> {
  // One read per table, side by side.
  const [rules, settings, pendingRead, latestRun, monthUsed, limits, level, voidOpen, booked, autoFacts, business, waitingSends, supply] = await Promise.all([
    prisma.fbaAutomationRule.findMany({
      select: { id: true, name: true, level: true, scope: true, market: true, brands: true, productTypes: true, productIds: true, createdAt: true, deletedAt: true },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    }),
    prisma.brandSettings.findFirst({ select: { fbaAutoKill: true, fbaAutoRunAt: true, fbaAutoLimits: true } }),
    // PENDING cards, and (FB-17) the cards Auto started whose send it did not book (a person decides at Amazon's options).
    prisma.fbaAutomationProposal.findMany({
      where: { OR: [{ status: 'PENDING' }, { status: 'APPROVED', decidedBy: FBA_AUTO_ACTOR, planId: { not: null } }] },
      select: {
        id: true, ruleId: true, market: true, fromLocationId: true, runDay: true, units: true, skus: true, status: true, updatedAt: true,
        exceptionCode: true, exceptions: true, exceptionAt: true, exceptionDecision: true, planId: true, lines: true,
      },
    }).then(async (rows) => {
      const started = rows.filter((r) => r.status === 'APPROVED')
      if (!started.length) return { rows, plans: new Map<string, { status: string; options: unknown }>() }
      const plans = await prisma.fbaInboundPlanV2.findMany({ where: { id: { in: started.map((r) => r.planId!) } }, select: { id: true, status: true, options: true } })
      const waiting = new Map(plans.filter((p) => p.status === 'WAITING_FOR_CHOICE').map((p) => [p.id, p]))
      return { rows: rows.filter((r) => r.status === 'PENDING' || waiting.has(r.planId!)), plans: waiting }
    }),
    prisma.fbaAutomationRun.findFirst({ orderBy: [{ runDay: 'desc' }, { startedAt: 'desc' }], select: { runDay: true } }),
    monthToDateCents(now),
    businessLimits(),
    deps.businessLevel(),
    openBookings(now),
    bookingsSince(new Date(now.getTime() - FBA_TODAY_BOOKED_DAYS * DAY_MS), now),
    turnOnAutoFacts(now),
    prisma.workspace.findUnique({ where: { id: workspaceIdForQuery() }, select: { name: true } }).catch(() => null),
    sendsWaiting(now),
    readSupplyOrNull(deps, now),
  ])
  const { rows: pending, plans: waitingPlans } = pendingRead
  const live = rules.filter((r) => r.deletedAt === null)
  const nameOf = new Map(rules.map((r) => [r.id, r.name]))
  const activeMarkets = [...new Set(live.filter((r) => r.level !== 'OFF').map((r) => r.market))].sort()

  const night = latestRun?.runDay ?? null
  const [decisions, locations, nightRuns, latestWithAges] = await Promise.all([
    when(pending.length > 0, () => prisma.fbaSendDecision.findMany({
      where: { proposalId: { in: pending.map((p) => p.id) } },
      orderBy: [{ decidedAt: 'desc' }, { id: 'desc' }],
      select: { id: true, proposalId: true, level: true, verdict: true, checks: true, money: true, decidedAt: true },
    })),
    when(pending.length > 0, () => prisma.stockLocation.findMany({ where: { id: { in: [...new Set(pending.map((p) => p.fromLocationId))] } }, select: { id: true, code: true } })),
    when(night !== null, () => prisma.fbaAutomationRun.findMany({ where: { runDay: night! }, select: { id: true, ruleId: true, level: true, status: true, counts: true, skipReason: true } })),
    prisma.fbaAutomationRun.findFirst({ where: { dataAges: { not: Prisma.DbNull } }, orderBy: [{ startedAt: 'desc' }], select: { startedAt: true, dataAges: true } }),
  ])

  /* needs you ─────────────────────────────────────────────────────────────────────────────────── */
  const latestDecision = new Map<string, (typeof decisions)[number]>()
  for (const d of decisions) if (d.proposalId && !latestDecision.has(d.proposalId)) latestDecision.set(d.proposalId, d)
  const codeOf = new Map(locations.map((l) => [l.id, l.code]))
  const cards: FbaTodayNeedsYouCard[] = pending.flatMap((p): FbaTodayNeedsYouCard[] => {
    const d = latestDecision.get(p.id)
    if (!d || (d.verdict !== 'STOP' && d.verdict !== 'NEEDS_PERSON')) return []
    const checks = fbaChecksOf(d.checks)
    const stop = checks.find((c) => c.pass === false)
    const open = checks.find((c) => c.pass === null)
    const money = (d.money ?? {}) as Record<string, unknown>
    const ex = cardView(p, nameOf.get(p.ruleId) ?? null, codeOf.get(p.fromLocationId) ?? null)
    const plan = p.planId ? waitingPlans.get(p.planId) : undefined
    const planExpiry = plan ? str((plan.options as Record<string, unknown> | null)?.expiresAt) : null
    return [{
      proposalId: p.id, decisionId: d.id, ruleId: p.ruleId, ruleName: nameOf.get(p.ruleId) ?? null, market: p.market,
      from: { id: p.fromLocationId, code: codeOf.get(p.fromLocationId) ?? null }, runDay: p.runDay.toISOString().slice(0, 10),
      skus: p.skus, units: p.units, boxes: num(checks.find((c) => c.code === 'BOXES_PER_SEND')?.value), carrier: plan ? str(money.carrier) : null,
      verdict: d.verdict as FbaTodayNeedsYouCard['verdict'], level: fbaLevelOut(d.level),
      failing: checks.filter((c) => c.pass !== true).map(({ code, limit, value, pass, words, override }) => ({ code, limit, value, pass, words, override })),
      held: checks.filter((c) => c.pass === true).length, total: checks.length, words: stop?.words ?? open?.words ?? 'Inside every limit',
      estimateCents: num(money.estimateCents), optionExpiresAt: planExpiry ?? ex.optionExpiresAt, decidedAt: d.decidedAt.toISOString(),
      planId: plan ? p.planId : null, voidableUntil: plan ? str(money.voidableUntil) : null,
      exception: {
        code: ex.code, title: ex.title, state: ex.state, override: ex.override, words: ex.words, fixes: ex.fixes, exceptions: ex.exceptions,
        version: ex.version, decision: ex.decision, exceptionAt: ex.exceptionAt,
      },
    }]
  }).sort((a, b) => b.decidedAt.localeCompare(a.decidedAt) || b.proposalId.localeCompare(a.proposalId))
  const onCard = new Set(cards.map((c) => c.planId))
  const sends = waitingSends.filter((send) => !onCard.has(send.planId))
  const shown = new Set(cards.map((c) => c.proposalId))
  const low = supply && !supply.fbaFailed
    ? lowOf(supply, new Set(pending.filter((p) => shown.has(p.id)).flatMap((p) => activeLines(linesOf(p.lines)).map((line) => line.productId))),
      new Set((await activeSnoozes(prisma, {}, now)).map((s) => s.productId)))
    : null

  /* last night ────────────────────────────────────────────────────────────────────────────────── */
  let lastNight: FbaToday['lastNight'] = null
  if (night) {
    const runIds = nightRuns.map((r) => r.id)
    const since = romeInstant(night.toISOString().slice(0, 10), '00:00')
    const bookings = await prisma.fbaSendDecision.findMany({ where: { planRowId: { not: null }, verdict: 'PASS', decidedAt: { gte: since } }, select: { level: true, money: true } })
    const byPerson = bookings.filter((b) => (b.money as Record<string, unknown> | null)?.byPerson === true)
    const [nightCards, nightDecisions] = await Promise.all([
      when(runIds.length > 0, () => prisma.fbaAutomationProposal.findMany({ where: { runId: { in: runIds } }, select: { id: true, runId: true, ruleId: true, market: true, status: true, units: true, skus: true } })),
      when(runIds.length > 0, async () => (await prisma.fbaSendDecision.groupBy({ by: ['verdict'], where: { runId: { in: runIds } }, _count: { _all: true } }))
        .map((g) => ({ verdict: g.verdict, count: g._count._all }))),
    ])
    const watchRuns = new Set(nightRuns.filter((r) => r.level === 'OBSERVE').map((r) => r.id))
    const watched = nightCards.filter((c) => c.runId && watchRuns.has(c.runId))
    const verdict = (v: string) => nightDecisions.find((g) => g.verdict === v)?.count ?? 0
    lastNight = {
      night: night.toISOString().slice(0, 10),
      runs: {
        count: nightRuns.length, done: nightRuns.filter((r) => r.status === 'DONE').length,
        skipped: nightRuns.filter((r) => r.status === 'SKIPPED').length, failed: nightRuns.filter((r) => r.status === 'FAILED').length,
        skipReasons: [...new Set(nightRuns.map((r) => r.skipReason).filter((s): s is string => !!s))],
      },
      looked: nightRuns.reduce((n, r) => n + (num((r.counts as Record<string, unknown> | null)?.looked) ?? 0), 0),
      cards: { pending: nightCards.filter((c) => c.status === 'PENDING').length, observed: watched.length },
      verdicts: { PASS: verdict('PASS'), STOP: verdict('STOP'), NEEDS_PERSON: verdict('NEEDS_PERSON') },
      booked: { count: bookings.length, byAuto: bookings.filter((b) => b.level === 'AUTO').length, byPerson: byPerson.length },
      spentSinceRunCents: bookings.reduce((n, b) => n + (num((b.money as Record<string, unknown> | null)?.estimateCents) ?? 0), 0),
      monthUsedCents: monthUsed, monthLimitCents: limits.monthEurCents,
      voidWindowsOpen: voidOpen.length,
      watchedOnly: {
        rules: new Set(nightRuns.filter((r) => r.level === 'OBSERVE').map((r) => r.ruleId)).size,
        sends: watched.map((c) => ({ ruleId: c.ruleId, ruleName: nameOf.get(c.ruleId) ?? null, market: c.market, units: c.units, skus: c.skus })),
      },
      comingLater: {},
    }
  }

  /* cover per market (FBA lane of the one supply status) ─────────────────────────────────────── */
  const coverByMarket: FbaToday['coverByMarket'] = { markets: [], warnings: [], disabled: null }
  if (supplyStatusDisabled()) coverByMarket.disabled = SUPPLY_DISABLED_WORDS
  else if (activeMarkets.length && !supply) coverByMarket.disabled = 'The days of cover could not be read.'
  else if (activeMarkets.length && supply) {
    coverByMarket.warnings = supply.warnings.map((w) => w.message)
    const fba = supply.statuses.filter((s) => s.where.fba || s.where.fbaNotRead)
    const [products, landings] = await Promise.all([
      when(fba.length > 0, () => prisma.product.findMany({ where: { id: { in: fba.map((s) => s.productId) } }, select: { id: true, brand: true, productType: true, parentId: true } })),
      nextLandings(activeMarkets),
    ])
    const factsOf = new Map(products.map((p) => [p.id, p]))
    const scopeRules: ScopeRule[] = live
    for (const market of activeMarkets) {
      const inMarket = scopeRules.filter((r) => r.market === market)
      const mine = fba.filter((s) => {
        const facts = factsOf.get(s.productId)
        const owner = facts ? ownerOf(inMarket, facts) : null
        return owner !== null && owner.level !== 'OFF'
      })
      const levels = Object.fromEntries(SUPPLY_LEVELS.map((l) => [l, 0])) as Record<SupplyLevel, number>
      for (const s of mine) if (s.where.fba) levels[s.where.fba.level] += 1
      coverByMarket.markets.push({
        market, skus: mine.length, levels, notKnown: mine.filter((s) => !s.where.fba).length,
        medianCoverDays: median(mine.map((s) => s.where.fba?.coverDays).filter((c): c is number => typeof c === 'number')),
        nextLanding: landings.get(market) ?? null,
      })
    }
  }

  /* capacity this Rome month (market readiness) ──────────────────────────────────────────────── */
  // FB-17b: at Amazon, booked and left per type from capacity.service; a market it could not read says why per type.
  const capacity: FbaToday['capacity'] = {
    markets: [],
    comingLater: deps.capacityLeft ? {} : { atAmazonM3: LATER.atAmazonM3, bookedLastNightM3: LATER.bookedM3, leftM3: LATER.leftM3 },
  }
  for (const r of await Promise.all(activeMarkets.map((m) => deps.readiness(m, now)))) {
    const c = r.capacity
    const left = c && deps.capacityLeft
      ? await deps.capacityLeft(r.marketplace, r, now).catch((error) => `Capacity could not be read: ${error instanceof Error ? error.message : String(error)}`)
      : null
    capacity.markets.push({
      market: r.marketplace, month: c?.month ?? romeDay(now).slice(0, 7), typed: c !== null, enteredAt: c?.enteredAt ?? null,
      staleDays: c?.staleDays ?? null, stale: c?.stale ?? false,
      types: Object.entries(c?.m3ByType ?? {}).map(([type, m3]) => {
        const row = left && typeof left === 'object' ? left.types.find((t) => t.type === type) : undefined
        const unknown = typeof left === 'string' ? left : row ? (row.unknown ?? (row.leftM3 === null ? left?.words ?? null : null)) : null
        return { type, limitM3: m3 as number, atAmazonM3: row?.atAmazonM3 ?? null, bookedLastNightM3: row?.bookedM3 ?? null, leftM3: row?.leftM3 ?? null, unknown }
      }),
    })
  }

  /* next run ──────────────────────────────────────────────────────────────────────────────────── */
  const kill = settings?.fbaAutoKill ?? false
  const runAt = isRunAt(settings?.fbaAutoRunAt) ? settings!.fbaAutoRunAt : FBA_AUTO_RUN_AT_DEFAULT
  const ruleLevels = { OFF: 0, WATCH: 0, PROPOSE: 0, AUTO: 0 }
  for (const r of live) {
    const out = fbaLevelOut(isFbaAutoLevel(r.level) ? r.level : 'OFF') as keyof typeof ruleLevels
    ruleLevels[out] += 1
  }
  const lowEnv = envEnabled('NEXUS_ENABLE_FBA_LOW_STOCK_RUN')
  const onLowStock = !lowEnv ? { on: false, why: 'Switched off on this server (NEXUS_ENABLE_FBA_LOW_STOCK_RUN)' }
    : kill ? { on: false, why: 'Stopped by kill switch' }
      : level === 'PROPOSE' || level === 'AUTO' ? { on: true, why: null } : { on: false, why: `The business level is ${fbaLevelOut(level)}` }

  /* data ages (the latest run's) ──────────────────────────────────────────────────────────────── */
  const ages = (latestWithAges?.dataAges ?? {}) as Record<string, unknown>
  const restockAt = str(ages.restockAt)

  return {
    generatedAt: now.toISOString(),
    needsYou: { count: cards.length + sends.length, cards, sends, comingLater: { carrier: LATER.carrier } },
    low,
    lastNight,
    coverByMarket,
    capacity,
    nextRun: {
      runAt, nextRunAt: level === 'OFF' || kill ? null : nextRunAt(now, runAt), kill, onLowStock,
      level: { business: fbaLevelOut(level), autoSwitch: fbaAutoLevelEnabled(), rules: ruleLevels },
      parcels: 'Parcels: Auto books only when a working day starts inside Amazon\'s void window.',
      pallets: 'Pallets: always a person (Propose) until the first live pallet plan.',
      comingLater: {},
    },
    // F31: anyone may press Emergency stop; Start again, Auto, limits and capacity are the Owner's.
    viewer: { mayEditLimits: who.isOwner === true, mayDecide: true, mayStop: true, mayStart: who.isOwner === true, businessName: business?.name ?? null },
    turnOnAuto: turnOnAutoOf(level, autoFacts, now),
    stop: (() => {
      const record = kill ? stopRecordOf(settings?.fbaAutoLimits) : null
      return {
        stopped: kill, at: record?.at ?? null, by: record?.by ?? null,
        words: kill ? `Emergency stop · pressed by ${record?.by ?? 'someone'}${record ? ` at ${romeTime(new Date(record.at))}` : ''}. Only the Owner can start again.` : 'FBA automation runs. Anyone may stop it.',
      }
    })(),
    voidWindows: voidOpen.map((b) => ({ planId: b.planId, carrier: b.carrier, mode: b.mode, amountCents: b.amountCents, bookedBy: b.bookedBy, voidableUntil: b.void.voidableUntil, msLeft: b.void.msLeft, urgent: b.void.urgent, state: 'OPEN' as const })),
    bookedWindows: {
      days: FBA_TODAY_BOOKED_DAYS,
      windows: booked.map((b) => ({
        planId: b.planId, carrier: b.carrier, mode: b.mode, amountCents: b.amountCents, bookedBy: b.bookedBy, bookedAt: b.bookedAt,
        marketplaceId: b.marketplaceId, units: b.units, voidableUntil: b.void.voidableUntil, msLeft: b.window === 'OPEN' ? b.void.msLeft : null,
        urgent: b.window === 'OPEN' && b.void.urgent, state: b.window, words: b.windowWords, voidedAt: b.voidedAt,
      })),
      comingLater: {},
    },
    readAges: {
      fbaStockAt: str(ages.fbaStockAt), fbaStockHours: num(ages.fbaStockHours), restockAt, salesDay: str(ages.salesDay),
      runAt: latestWithAges?.startedAt.toISOString() ?? null,
      comingLater: restockAt ? {} : { restockAt: LATER.restock },
    },
  }
}

/** The one supply status read of this answer; null = switched off, or it failed (the rest of Today still answers). */
async function readSupplyOrNull(deps: TodayDeps, now: Date): Promise<SupplyStatusRead | null> {
  if (supplyStatusDisabled()) return null
  try {
    return await deps.readSupply(now)
  } catch (error) {
    logger.warn('[fba-today] the supply status could not be read', { error: error instanceof Error ? error.message : String(error) })
    return null
  }
}

function lowOf(read: SupplyStatusRead, onCards: ReadonlySet<string>, asleep: ReadonlySet<string>): FbaTodayLow {
  const low: FbaTodayLow = { skus: 0, units: 0, productIds: [], noOwnStock: 0, snoozed: 0, notWorkedOut: 0, notRead: 0 }
  for (const s of read.statuses) {
    if (s.where.fbaNotRead) { low.notRead += 1; continue }
    const lane = s.where.fba
    const send = s.pipeline.fba
    if (!lane || !isAtRisk(lane.level) || send.inPlans > 0 || send.inDrafts > 0 || onCards.has(s.productId)) continue
    if (send.sendQty && asleep.has(s.productId)) low.snoozed += 1
    else if (send.sendQty) {
      low.skus += 1
      low.units += send.sendQty
      low.productIds.push(s.productId)
    } else if (send.capReason === 'OWN_STOCK') low.noOwnStock += 1
    // Nothing sells there, or Amazon has 0 now and enough on its way: nothing to send, so not low for this list.
    else if (lane.speed > 0 && !(send.sendQty === 0 && lane.level === 'OUT' && send.inTransit > 0)) low.notWorkedOut += 1
  }
  return low
}

/** Every Send-to-FBA plan that waits for a person, newest first, from the plan's own view (what the FBA shipments show). */
async function sendsWaiting(now: Date): Promise<FbaTodaySend[]> {
  const rows = await prisma.fbaInboundPlanV2.findMany({
    where: { source: { not: null }, status: { in: [...FBA_PERSON_STATUSES] }, lines: { some: {} } },
    select: PLAN_VIEW_SELECT, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
  })
  if (!rows.length) return []
  return (await planViews(prisma, rows, now)).map((p) => ({
    planId: p.id, status: p.status as FbaTodaySend['status'], pricesEnded: p.can.newOptions, amazonShowsShipped: !!p.amazonAhead,
    market: p.market, from: p.from?.code ?? null, skus: p.skus, units: p.units, since: p.card?.stepSince ?? null,
    words: p.status === 'FAILED' ? p.card?.failure ?? null : p.message,
  }))
}

/** FB-17d: the business switch's own record and the cards a person decided lately (two reads). */
async function turnOnAutoFacts(now: Date): Promise<{ switchMode: string | null; setAt: string | null; approved: number; skipped: number }> {
  const since = new Date(now.getTime() - FBA_TURN_ON_AUTO_DECIDED_DAYS * DAY_MS)
  const [row, decided] = await Promise.all([
    readEngineSwitch('fba-send'),
    prisma.fbaAutomationProposal.groupBy({
      by: ['status'], where: { status: { in: ['APPROVED', 'SKIPPED'] }, decidedAt: { gte: since }, decidedBy: { not: FBA_AUTO_ACTOR } }, _count: { _all: true },
    }),
  ])
  const count = (status: string) => decided.find((g) => g.status === status)?._count._all ?? 0
  return { switchMode: row?.mode ?? null, setAt: row?.setAt ?? null, approved: count('APPROVED'), skipped: count('SKIPPED') }
}

function turnOnAutoOf(level: FbaAutoLevel, f: Awaited<ReturnType<typeof turnOnAutoFacts>>, now: Date): FbaToday['turnOnAuto'] {
  const decidedCards = f.approved + f.skipped
  const base = { decidedCards, decidedDays: FBA_TURN_ON_AUTO_DECIDED_DAYS, decided: { approved: f.approved, skipped: f.skipped } }
  const decidedWords = `${decidedCards} ${decidedCards === 1 ? 'card' : 'cards'} decided by a person in the last ${FBA_TURN_ON_AUTO_DECIDED_DAYS} days`
  if (level === 'PROPOSE' && f.switchMode === 'PROPOSE' && f.setAt) {
    const days = Math.max(0, Math.floor((now.getTime() - Date.parse(f.setAt)) / DAY_MS))
    return { ...base, daysOnPropose: days, proposeSince: f.setAt, words: `${days} ${days === 1 ? 'day' : 'days'} on Propose · ${decidedWords}`, comingLater: {} }
  }
  if (level === 'AUTO') {
    return {
      ...base, daysOnPropose: null, proposeSince: null, words: `Auto is on already · ${decidedWords}`,
      comingLater: { daysOnPropose: 'Auto is on already: the days on Propose before it are not counted (the switch keeps only its latest setting)' },
    }
  }
  if (level === 'PROPOSE') {
    return {
      ...base, daysOnPropose: null, proposeSince: null, words: `Propose · ${decidedWords}`,
      comingLater: { daysOnPropose: 'The server caps this business at Propose: the switch holds a higher setting, so the day it went to Propose is not kept' },
    }
  }
  return { ...base, daysOnPropose: 0, proposeSince: null, words: `The business is at ${fbaLevelOut(level)}, not Propose · ${decidedWords}`, comingLater: {} }
}

/**
 * Per market, the next shipment on its way to Amazon (shipped, in transit or receiving): its units, FC and the
 * delivery window start when the transport holds one. Two reads: the shipments with their lines, their plans' market.
 */
async function nextLandings(markets: readonly string[]): Promise<Map<string, { units: number; fc: string; date: string | null }>> {
  const out = new Map<string, { units: number; fc: string; date: string | null }>()
  const shipments = await prisma.fBAShipment.findMany({
    where: { status: { in: [...IN_TRANSIT] }, planRowId: { not: null } },
    select: { id: true, destinationFC: true, transport: true, planRowId: true, items: { select: { quantitySent: true, quantityReceived: true } } },
  })
  if (shipments.length === 0) return out
  const plans = await prisma.fbaInboundPlanV2.findMany({
    where: { id: { in: [...new Set(shipments.map((s) => s.planRowId!))] } },
    select: { id: true, marketplaceId: true },
  })
  const marketOfId = new Map(markets.map((m) => [amazonMarketplaceId(m), m]))
  const marketOfPlan = new Map(plans.map((p) => [p.id, p.marketplaceId ? marketOfId.get(p.marketplaceId) ?? null : null]))
  const candidates = shipments.flatMap((s) => {
    const market = marketOfPlan.get(s.planRowId!)
    if (!market) return []
    const window = (s.transport as unknown as FbaShipmentTransport | null)?.deliveryWindow ?? null
    const units = s.items.reduce((n, i) => n + Math.max(0, i.quantitySent - i.quantityReceived), 0)
    return units > 0 ? [{ market, units, fc: s.destinationFC, date: window?.start ? window.start.slice(0, 10) : null }] : []
  }).sort((a, b) => (a.date ?? '9999').localeCompare(b.date ?? '9999'))
  for (const c of candidates) if (!out.has(c.market)) out.set(c.market, { units: c.units, fc: c.fc, date: c.date })
  return out
}
