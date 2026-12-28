/**
 * Outbound › FBA › Today (FBA v3 FW-20; boards F30 FbaToday, F31 FbaTodayStates, F42 FbaTodayPhone) — the pure part: the
 * one read (GET /api/fba/inbound/automation/today, FB-12), its words and what each control may do. Framework-free: the
 * tests import it in Node.
 *
 * Order on the page (F30 note): exceptions and the sends that wait for a person first ("Needs you"; easy send slice 7
 * lists the sends, whoever started them), then what ran by itself last night, then the FBA cover per
 * market, the capacity used this month and the next run.
 *
 * Honest about what the server does not know: a field it names in a section's `comingLater` (or a type's `unknown`: m³ at
 * Amazon when a SKU has no size) is drawn as "—" with the server's own reason, never as 0. The emergency stop, Start again, Book and Void now are FB-17's routes
 * (`stopVoidModel.ts`). Nothing here changes an Amazon FBA quantity.
 */
import { FBA_EXCEPTION_TITLES } from '@nexus/shared/fba-exceptions'
import { euros } from '@nexus/shared/fba-limits'
import { SUPPLY_LEVELS, type SupplyLevel } from '@nexus/shared/supply-status'

import { needPress } from '../../send/fromNeed'
import { crossLinkHref } from '../../../../_area/links'
import { stockHref } from '../../../../stock/_lib/stockRoutes'
import { FBA_HOME } from '../../../_lib/fbaLegacyRedirect'
import type { StatusTone } from '../../../../_ui/statusTone'
import { ageWords } from '../../fbaBoardModel'
import { withoutCodeNames } from '../../fbaShipments'
import type { StockRead } from '../../fbaHome'
import { FBA_RUN_AT_DEFAULT, fbaLevelOut, fbaLevelTone, fbaLevelWords } from '../fbaLevel'

export const TODAY_ROUTE = '/api/fba/inbound/automation/today'
/** One key slot per card and fix (`sendCommand`, TodayView: POST …/exceptions/:id/decide): a retry of the same pick reuses its key. */
export const decideSlot = (proposalId: string, fixId: string) => `fba-exception-decide:${proposalId}:${fixId}`

/* ── the answer (apps/api/src/services/fba-automation/today.service.ts `FbaToday`) ─────────────────────────────── */

export type TodayOverride = 'OWNER' | 'ROLE' | 'NEVER'
export interface TodayCheck { code: string; limit: number | null; value: number | null; pass: boolean | null; words: string; override: TodayOverride }
export interface TodayFix {
  id: string
  kind: 'SKIP_CARD' | 'SKIP_LINES' | 'SET_UNITS' | 'RAISE_LIMIT' | 'SET_PREP_OWNER' | 'ACCEPT' | 'OPEN' | 'LATER' | string
  words: string
  effect: string
  who: TodayOverride
  picked: boolean
  insideLimits: boolean | null
  comesWith: string | null
  page?: string
}
export interface TodayException {
  code: string | null
  title: string | null
  state: 'STOP' | 'NEEDS_PERSON' | null
  override: TodayOverride | null
  words: string | null
  fixes: TodayFix[]
  exceptions: Array<{ code: string; title: string; state: string; words: string }>
  version: string
  decision: { code: string; fixId: string; words: string; by: string; at: string } | null
  exceptionAt: string | null
}
export interface TodayCard {
  proposalId: string
  decisionId: string
  ruleId: string
  ruleName: string | null
  market: string
  from: { id: string; code: string | null }
  runDay: string
  skus: number
  units: number
  boxes: number | null
  carrier: string | null
  verdict: 'STOP' | 'NEEDS_PERSON'
  level: string
  failing: TodayCheck[]
  held: number
  total: number
  words: string
  estimateCents: number | null
  optionExpiresAt: string | null
  /** FB-17: the plan Auto started for this card (Amazon quoted it; Auto did not book it); null = not asked yet. */
  planId?: string | null
  /** FB-17: Amazon's void deadline of the pick; null = not quoted (never assumed). */
  voidableUntil?: string | null
  decidedAt: string
  exception: TodayException
}
/** Easy send slice 7: a send that waits for a person, whoever started it. One that is on a card is not here too. */
export interface TodaySend {
  planId: string
  status: 'DRAFT' | 'WAITING_FOR_CHOICE' | 'READY_TO_SHIP' | 'FAILED'
  /** Amazon's prices ended: they must be asked again before one can be chosen. */
  pricesEnded: boolean
  /** Amazon shows boxes of it on the way that Nexus has not marked shipped. */
  amazonShowsShipped: boolean
  market: string | null
  from: string | null
  skus: number
  units: number
  since: string | null
  /** Why it stopped or came back; null = nothing went wrong. */
  words: string | null
}
/** Easy send C1: the SKUs low at Amazon with nothing on a plan, a draft or a card yet; `skus` / `units` / `productIds` =
 *  the ones that can be sent now. */
export interface TodayLow {
  skus: number
  units: number
  productIds: string[]
  /** Low, and the own warehouse has nothing free to send. */
  noOwnStock: number
  /** Low, but a person snoozed their suggested sends: no run proposes them (not in `skus`). Missing: an older server. */
  snoozed?: number
  /** Low, but no units to send could be worked out. */
  notWorkedOut: number
  /** SKUs Amazon gave no number for: not known if they are low. */
  notRead: number
}
export interface TodayCoverMarket {
  market: string
  skus: number
  levels: Record<SupplyLevel, number>
  /** SKUs the last Amazon read gave no number to trust: in `skus`, in no level. */
  notKnown?: number
  medianCoverDays: number | null
  nextLanding: { units: number; fc: string; date: string | null } | null
}
export interface TodayCapacityMarket {
  market: string
  month: string
  typed: boolean
  enteredAt: string | null
  staleDays: number | null
  stale: boolean
  types: Array<{ type: string; limitM3: number; atAmazonM3: number | null; bookedLastNightM3: number | null; leftM3: number | null; /** Why it is not known: a SKU without a size, old limits, …. */ unknown?: string | null }>
}
export type Later = Record<string, string>
export interface TodayVoidWindow {
  planId: string
  carrier: string | null
  mode: string | null
  amountCents: number | null
  bookedBy: 'AUTO' | 'PERSON' | null
  voidableUntil: string | null
  msLeft: number | null
  urgent: boolean
}
export interface TodayLastNight {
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
  comingLater: Later
}
export interface TodayAnswer {
  generatedAt: string
  /** `count` = cards + sends. */
  needsYou: { count: number; cards: TodayCard[]; sends: TodaySend[]; comingLater: Later }
  /** null (or missing: an older server) = which SKUs are low could not be checked. */
  low?: TodayLow | null
  lastNight: TodayLastNight | null
  coverByMarket: { markets: TodayCoverMarket[]; warnings: string[]; disabled: string | null }
  capacity: { markets: TodayCapacityMarket[]; comingLater: Later }
  nextRun: {
    runAt: string
    nextRunAt: string | null
    kill: boolean
    onLowStock: { on: boolean; why: string | null }
    level: { business: string; autoSwitch: boolean; rules: Record<'OFF' | 'WATCH' | 'PROPOSE' | 'AUTO', number> }
    parcels: string
    pallets: string
    comingLater: Later
  }
  viewer: { mayEditLimits: boolean; mayDecide: boolean; mayStop: boolean; mayStart?: boolean }
  /** FB-17: the emergency stop (F37): who pressed it and when. */
  stop?: { stopped: boolean; at: string | null; by: string | null; words: string }
  /** FB-17: bookings whose void window is open now, soonest end first. */
  voidWindows?: TodayVoidWindow[]
  readAges: { fbaStockAt: string | null; fbaStockHours: number | null; restockAt: string | null; salesDay: string | null; runAt: string | null; comingLater: Later }
}

const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)

/** The answer when it has Today's shape (the parts the page reads), else null (drawn as "Could not read FBA today"). */
export function parseToday(body: unknown): TodayAnswer | null {
  const b = isRecord(body) && isRecord(body.data) ? body.data : body
  if (!isRecord(b) || typeof b.generatedAt !== 'string') return null
  if (!isRecord(b.needsYou) || !Array.isArray(b.needsYou.cards) || !isRecord(b.nextRun) || !isRecord(b.viewer)) return null
  if (!isRecord(b.coverByMarket) || !isRecord(b.capacity) || !isRecord(b.readAges)) return null
  const t = b as unknown as TodayAnswer
  return { ...t, needsYou: { ...t.needsYou, sends: Array.isArray(t.needsYou.sends) ? t.needsYou.sends : [] } }
}

/* ── what the server does not know ─────────────────────────────────────────────────────────────── */

/** A number the server does not have: said so, with the server's own reason beside it, never a 0. */
export const NOT_KNOWN = 'Not known'
/** Why the server does not know a field, from the section's `comingLater` (its own words), or null when it does. */
export const laterOf = (later: Later | null | undefined, key: string): string | null => (later && typeof later[key] === 'string' ? later[key] : null)
export const laterWords = (reason: string) => `${NOT_KNOWN}: ${reason}`

/* ── time words (Europe/Rome) ───────────────────────────────────────────────────────────────────── */

const dayKey = (at: number, timeZone?: string) => new Intl.DateTimeFormat('en-CA', { year: 'numeric', month: '2-digit', day: '2-digit', timeZone }).format(at)
export const clock = (at: number, timeZone?: string) => new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone }).format(at)
export const dayMonth = (at: number, timeZone?: string) => new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', timeZone }).format(at)
const DAY_MS = 86_400_000
/** "14 Dec" from a YYYY-MM-DD day. */
export const dayWords = (day: string): string => {
  const at = Date.parse(`${day}T12:00:00Z`)
  return Number.isFinite(at) ? dayMonth(at, 'UTC') : day
}

/** "08:31" today, else "14 Dec 08:31". */
export function atWords(iso: string | null, now: number, timeZone?: string): string | null {
  const at = iso ? Date.parse(iso) : NaN
  if (!Number.isFinite(at)) return null
  return dayKey(at, timeZone) === dayKey(now, timeZone) ? clock(at, timeZone) : `${dayMonth(at, timeZone)} ${clock(at, timeZone)}`
}

/** "Tonight 02:00" (early tomorrow), "Today 18:00", "Tomorrow 09:00", else "17 Dec 02:00". */
export function nextRunWhen(iso: string, now: number, timeZone?: string): string {
  const at = Date.parse(iso)
  if (!Number.isFinite(at)) return '—'
  const t = clock(at, timeZone)
  const today = dayKey(now, timeZone)
  const day = dayKey(at, timeZone)
  if (day === today) return `Today ${t}`
  if (day === dayKey(now + DAY_MS, timeZone)) return Number(t.slice(0, 2)) < 6 ? `Tonight ${t}` : `Tomorrow ${t}`
  return `${dayMonth(at, timeZone)} ${t}`
}

/** The header's read ages: "FBA stock read 01:40 · Restock report 04:00 · sales to 14 Dec"; null when none is known. */
export function readAgesWords(a: TodayAnswer['readAges'] | null | undefined, now: number, timeZone?: string, newest?: StockRead | null): string | null {
  if (!a) return null
  const parts = [
    // The run keeps the read it used; a newer one can have failed or be partial, and the header says so.
    newest?.failed ? 'FBA stock read failed'
      : newest?.at ? `FBA stock read ${atWords(newest.at, now, timeZone)}${newest.missed}`
        : a.fbaStockAt ? `FBA stock read ${atWords(a.fbaStockAt, now, timeZone)}` : null,
    a.restockAt ? `Restock report ${atWords(a.restockAt, now, timeZone)}` : null,
    a.salesDay ? `sales to ${dayWords(a.salesDay)}` : null,
  ].filter(Boolean)
  return parts.length ? parts.join(' · ') : null
}

/* ── the header: the level pill and its menu ─────────────────────────────────────────────────────── */

/** "Automation: Auto within limits" in the level's one tone; the emergency stop is "Automation: stopped" (danger). */
export function levelPill(level: string | null | undefined, kill: boolean): { words: string; tone: StatusTone } {
  if (kill) return { words: 'Automation: stopped', tone: 'danger' }
  return { words: `Automation: ${fbaLevelWords(level ?? null)}`, tone: fbaLevelTone(level ?? null) }
}

const RANK = { OFF: 0, WATCH: 1, PROPOSE: 2, AUTO: 3 } as const
export type BusinessLevel = keyof typeof RANK
export const BUSINESS_LEVELS: readonly BusinessLevel[] = ['OFF', 'WATCH', 'PROPOSE', 'AUTO']

export interface LevelChoice { level: BusinessLevel; words: string; current: boolean; heldReason: string | null; needsConfirm: boolean }

/**
 * The level menu (Off · Watch · Propose · Auto within limits). Held, with why: the level now; above the server switch;
 * Auto when the server's Auto switch is off; anything for a viewer who is not the Owner (F31 "the level and the limits
 * are Owner only"); no FBA permission. Up asks first (the route wants `confirm: true`); down goes straight.
 */
export function levelChoices(o: { level: string | null; ceiling: string | null | undefined; autoSwitch: boolean; isOwner: boolean; heldReason: string | null }): LevelChoice[] {
  const now = fbaLevelOut(o.level)
  const top = fbaLevelOut(o.ceiling ?? null)
  return BUSINESS_LEVELS.map((level) => {
    const words = fbaLevelWords(level)
    const current = level === now
    let heldReason: string | null = null
    if (current) heldReason = 'The level now'
    else if (o.heldReason) heldReason = o.heldReason
    else if (!o.isOwner) heldReason = 'The level is the Owner’s'
    else if (top && RANK[level] > RANK[top]) heldReason = `This server lets it go no higher than ${fbaLevelWords(top)}`
    else if (level === 'AUTO' && !o.autoSwitch) heldReason = 'Auto within limits is switched off on this server'
    return { level, words, current, heldReason, needsConfirm: now !== null && RANK[level] > RANK[now] }
  })
}

export const LEVEL_UP = {
  title: (to: BusinessLevel) => `Turn the FBA automation up to ${fbaLevelWords(to)}?`,
  text: (to: BusinessLevel) => to === 'AUTO'
    ? 'From the next run Auto may book a parcel send that stays inside every limit, only when a working day starts inside its 24 h void window. Pallets always go to a person. Anything over a limit stops for you.'
    : to === 'PROPOSE'
      ? 'Each rule switched on may then make proposal cards from the next run. Approve still only makes a draft; nothing is booked by itself.'
      : 'Each rule switched on may then run and log what it would send. Nothing is proposed, booked or sent.',
  yes: (to: BusinessLevel) => `Turn up to ${fbaLevelWords(to)}`,
} as const

/* ── Needs you ───────────────────────────────────────────────────────────────────────────────────── */

/** The limit checks a card lists, in the boards' words (F30 chips). */
export const CHECK_LABEL: Readonly<Record<string, string>> = {
  EUR_PER_SEND: '€ per send', EUR_PER_MONTH: '€ this month', UNITS_PER_SEND: 'Units', UNITS_PER_SKU: 'Units a SKU',
  BOXES_PER_SEND: 'Boxes', PALLETS_PER_SEND: 'Pallets', AMAZON_FEE: 'Fee €0', CAPACITY: 'Capacity', OWN_FLOOR: 'Own floor',
  DATA_FRESH: 'Data fresh',
}
/** Codes that are a limit Auto keeps (the card is drawn in the danger tone, as F30's "€ per send"). */
const LIMIT_CODES = new Set(['EUR_PER_SEND', 'EUR_PER_MONTH', 'UNITS_PER_SEND', 'UNITS_PER_SKU', 'BOXES_PER_SEND', 'PALLETS_PER_SEND'])
const LIMIT_SUFFIX: Readonly<Record<string, string>> = {
  EUR_PER_SEND: 'a send', EUR_PER_MONTH: 'a month', UNITS_PER_SEND: 'a send', UNITS_PER_SKU: 'a SKU', BOXES_PER_SEND: 'a send', PALLETS_PER_SEND: 'a send',
}

/** A check's number in its unit: €312.40 · 216 u · 11 boxes · 2 pallets. */
export function checkValue(code: string, v: number): string {
  if (code === 'EUR_PER_SEND' || code === 'EUR_PER_MONTH' || code === 'AMAZON_FEE') return euros(v)
  if (code === 'UNITS_PER_SEND' || code === 'UNITS_PER_SKU') return `${v.toLocaleString('en-GB')} u`
  if (code === 'BOXES_PER_SEND') return `${v} ${v === 1 ? 'box' : 'boxes'}`
  if (code === 'PALLETS_PER_SEND') return `${v} ${v === 1 ? 'pallet' : 'pallets'}`
  return v.toLocaleString('en-GB')
}

export interface CardMeter { code: string; value: number; limit: number; max: number; limitLabel: string; words: string; over: string }
export interface CardChip { code: string; label: string; state: 'fail' | 'open' }
export type FixAction =
  | { kind: 'decide' }
  /** A BOOK fix: asks once in a dialog naming the € (GET …/plans/:planId/book), then decides with `expectCents`. */
  | { kind: 'book'; planId: string }
  | { kind: 'link'; href: string }
  | { kind: 'held'; reason: string }
export interface FixView { id: string; words: string; effect: string; primary: boolean; action: FixAction }
export interface CardView {
  id: string
  /** The exception window (FW-22): `?exception=<proposalId>`. */
  href: string
  title: string
  sub: string
  tone: 'danger' | 'warning'
  pill: string
  flag: string
  meter: CardMeter | null
  chips: CardChip[]
  /** "7 of 8 checks held" (the checks that passed are counted, not listed, by the read). */
  heldWords: string | null
  fixes: FixView[]
  /** When Amazon's options end; else why it is not known. */
  expiry: { at: string | null; later: string | null }
  decided: string | null
}

const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString('en-GB')} ${n === 1 ? one : many}`

/** Where an OPEN fix goes (`FbaFixPage`): the FBA view or the page that acts. */
export function openFixHref(page: string | undefined, card: Pick<TodayCard, 'proposalId' | 'ruleId'>): string {
  switch (page) {
    case 'FBA_SETTINGS': return `${FBA_HOME}?view=rules&rule=settings`
    case 'RULE': return `${FBA_HOME}?view=rules&rule=${encodeURIComponent(card.ruleId)}`
    case 'RUN_LOG': return `${FBA_HOME}?view=runs`
    case 'REPLENISHMENT': return crossLinkHref('replenishFba')
    case 'INBOUND': return crossLinkHref('inbound')
    // "Ask Amazon now": the read line of Stock › Amazon FBA.
    case 'FBA_STOCK': return stockHref('amazonFba')
    // A SKU's listing, case pack or weight: the FBA SKUs view (each SKU's window holds them).
    default: return `${FBA_HOME}?view=skus`
  }
}

export interface DecideContext {
  /** Why this person may change nothing on the page (no "Manage FBA inbound"), else null. */
  heldReason: string | null
  viewer: TodayAnswer['viewer']
}

/** What a fix button does: decide on the card, open a page, or held with why. */
export function fixAction(fix: TodayFix, card: TodayCard, ctx: DecideContext): FixAction {
  if (fix.kind === 'LATER') {
    // The server's own sentence why not now (e.g. "Pallets are off for this market: …").
    return { kind: 'held', reason: `${(fix.comesWith ?? `"${fix.words}" is not possible here`).replace(/\.$/, '')}. Nothing is booked from here.` }
  }
  if (fix.kind === 'OPEN') return { kind: 'link', href: openFixHref(fix.page, card) }
  if (fix.who === 'NEVER') return { kind: 'held', reason: 'Nobody may let this through: it is fixed for every send.' }
  if (ctx.heldReason) return { kind: 'held', reason: ctx.heldReason }
  if (!ctx.viewer.mayDecide) return { kind: 'held', reason: 'You may see this exception, not decide it.' }
  // The route's Owner check is the Owner role; the read says it as mayEditLimits (the Owner's).
  if (fix.who === 'OWNER' && !ctx.viewer.mayEditLimits) return { kind: 'held', reason: 'Only the Owner picks this (a € limit).' }
  if (!card.exception.code) return { kind: 'held', reason: 'This card has no exception to decide.' }
  if (card.exception.decision) return { kind: 'held', reason: `Decided: ${card.exception.decision.words}` }
  if (fix.kind === 'BOOK') return card.planId ? { kind: 'book', planId: card.planId } : { kind: 'held', reason: 'Amazon has not quoted this send yet: pick "Get the carrier quote" first.' }
  return { kind: 'decide' }
}

/** A check's or an exception's chip word: the limit's ("€ per send", "Fee €0"), else the exception's title ("Hazmat"). */
export const checkLabel = (code: string): string => CHECK_LABEL[code] ?? (FBA_EXCEPTION_TITLES as Readonly<Record<string, string>>)[code] ?? code

/**
 * One card as drawn on Today, in All exceptions and in the exception window (FW-22: the same card, the same fixes, the same
 * call). A fix nobody may pick (`who: NEVER`) is not offered; an Owner fix is held with why for anyone else.
 */
export function cardView(card: TodayCard, ctx: DecideContext, later: Later): CardView {
  const ex = card.exception
  const code = ex.code ?? card.failing[0]?.code ?? ''
  const stop = card.failing.find((c) => c.pass === false && typeof c.value === 'number' && typeof c.limit === 'number' && c.value > c.limit)
  let meter: CardMeter | null = null
  if (stop && stop.value !== null && stop.limit !== null) {
    const suffix = LIMIT_SUFFIX[stop.code] ? ` ${LIMIT_SUFFIX[stop.code]}` : ''
    meter = {
      code: stop.code, value: stop.value, limit: stop.limit, max: Math.max(stop.value, stop.limit) * 1.15,
      limitLabel: `Limit ${checkValue(stop.code, stop.limit)}`,
      words: `${checkValue(stop.code, stop.value)} · limit ${checkValue(stop.code, stop.limit)}${suffix}`,
      over: `${checkValue(stop.code, stop.value - stop.limit)} over`,
    }
  }
  const sub = [
    card.ruleName ? `Rule "${card.ruleName}"` : null, plural(card.skus, 'SKU'), `${card.units.toLocaleString('en-GB')} u`,
    card.boxes !== null ? plural(card.boxes, 'box', 'boxes') : null, card.carrier,
  ].filter(Boolean).join(' · ')
  const chips: CardChip[] = card.failing.map((c) => ({ code: c.code, label: checkLabel(c.code), state: c.pass === false ? 'fail' : 'open' }))
  const decision = ex.decision
  return {
    id: card.proposalId,
    href: `${FBA_HOME}?exception=${encodeURIComponent(card.proposalId)}`,
    title: `${card.from.code ?? 'Own stock'} → Amazon ${card.market}`,
    sub,
    tone: LIMIT_CODES.has(code) ? 'danger' : 'warning',
    pill: ex.title ?? CHECK_LABEL[code] ?? 'Needs you',
    flag: ex.words ?? card.words,
    meter,
    chips,
    heldWords: card.total > 0 ? `${card.held} of ${plural(card.total, 'check')} held` : null,
    fixes: ex.fixes.filter((f) => f.who !== 'NEVER').map((f) => ({ id: f.id, words: f.words, effect: f.effect, primary: f.picked, action: fixAction(f, card, ctx) })),
    expiry: { at: card.optionExpiresAt, later: card.optionExpiresAt ? null : laterOf(later, 'optionExpiresAt') },
    decided: decision ? `Decided by ${decision.by}: ${decision.words}` : null,
  }
}

/** A send's window over the Shipments board. */
export const planHref = (planId: string) => `${FBA_HOME}?view=shipments&plan=${encodeURIComponent(planId)}`

export interface SendView { id: string; href: string; title: string; sub: string; tone: 'danger' | 'warning'; pill: string; flag: string; action: string }

/** One send that waits for a person: what it is and the next act, which its window holds. */
export function sendView(send: TodaySend, now: number): SendView {
  const since = send.since ? Date.parse(send.since) : NaN
  const say = (pill: string, flag: string, action = 'Open the send') => ({ pill, flag, action })
  const next = send.status === 'DRAFT' ? say('Not sent yet', 'A draft: nothing was sent to Amazon yet.', `Continue · ${plural(send.units, 'unit')}`)
    : send.status === 'FAILED' ? say('Stopped', send.words ?? 'Open it to see why it stopped.')
      : send.status === 'READY_TO_SHIP'
        ? send.amazonShowsShipped
          ? say('Not marked shipped', 'Amazon shows the boxes on the way. Mark the send shipped, so the units leave your stock.')
          : say('Labels ready', 'Print the labels. Mark the send shipped when the boxes leave.', 'Print labels')
        : send.pricesEnded ? say('Price ended', 'Amazon\'s prices ended. Ask Amazon again.')
          : send.words ? say('Not booked', send.words, 'See the price')
            : say('Price ready', 'Amazon\'s price is ready. Nothing is booked yet.', 'See the price')
  return {
    id: send.planId, href: planHref(send.planId), title: `${send.from ?? 'Own stock'} → Amazon ${send.market ?? ''}`.trim(),
    sub: [plural(send.skus, 'SKU'), `${send.units.toLocaleString('en-GB')} u`, Number.isFinite(since) ? `waits ${ageWords(now - since)}` : null].filter(Boolean).join(' · '),
    tone: send.status === 'FAILED' ? 'danger' : 'warning', ...next,
  }
}

/** "stopped by a limit last night · nothing was booked for these" (and the mix when some wait for a fact); with sends, how
 *  many of each (a send may be booked already). */
export function needsYouWords(cards: readonly TodayCard[], sends: readonly TodaySend[] = []): string {
  if (sends.length) {
    const both = [cards.length ? plural(cards.length, 'proposal') : null, plural(sends.length, 'send')].filter(Boolean).join(' and ')
    return `${both} ${cards.length + sends.length === 1 ? 'waits' : 'wait'} for you`
  }
  const stopped = cards.filter((c) => c.verdict === 'STOP').length
  const open = cards.length - stopped
  const why = open === 0 ? 'stopped by a limit last night' : stopped === 0 ? 'wait for a person' : `${stopped} stopped by a limit · ${open} wait for a person`
  return `${why} · nothing was booked for these`
}

/** The body of a decide (POST …/exceptions/:id/decide): the code, the fix and the version as read; a BOOK fix adds the €
 *  its dialog named (`expectCents`: another € on the server → 409, nothing booked). */
export const decideBody = (card: TodayCard, fixId: string, expectCents?: number) => ({
  code: card.exception.code, fixId, version: card.exception.version, ...(expectCents !== undefined ? { expectCents } : {}),
})

/* ── last night ───────────────────────────────────────────────────────────────────────────────────── */

export interface Tile { id: string; label: string; value: string; hint: string; later: string | null }
export interface LastNightView {
  summary: string
  link: { href: string; label: string }
  tiles: Tile[]
  /** Booked sends whose void window is open (F37 rows: €, who booked, the deadline, Void now), soonest end first. */
  voidRows: TodayVoidWindow[]
  /** Why the server does not know the booked sends and their void windows; null = it does. */
  bookedLater: string | null
  skipped: { title: string; words: string } | null
}

export function lastNightView(t: TodayAnswer): LastNightView | null {
  const n = t.lastNight
  if (!n) return null
  const runAt = t.nextRun.runAt || FBA_RUN_AT_DEFAULT
  const stopped = n.verdicts.STOP + n.verdicts.NEEDS_PERSON
  const summary = [
    stopped === 0 ? 'every limit held' : `${plural(stopped, 'send')} stopped for you`,
    `${plural(n.looked, 'SKU')} looked at`,
    n.runs.failed > 0 ? `${plural(n.runs.failed, 'run')} failed` : null,
  ].filter(Boolean).join(' · ')
  const later = n.comingLater
  const bookedLater = laterOf(later, 'booked')
  const spentLater = laterOf(later, 'spentSinceRunCents')
  const voidLater = laterOf(later, 'voidWindowsOpen')
  const month = `month ${euros(n.monthUsedCents)} of ${euros(n.monthLimitCents)}`
  const first = n.watchedOnly.sends[0]
  const tiles: Tile[] = [
    {
      id: 'booked', label: 'Sends booked', value: n.booked.count === null ? '—' : String(n.booked.count), later: bookedLater,
      hint: n.booked.count === null ? NOT_KNOWN.toLowerCase() : `${n.booked.byAuto ?? 0} by Auto · ${n.booked.byPerson ?? 0} by a person`,
    },
    {
      id: 'spent', label: `Spent since ${runAt}`, value: n.spentSinceRunCents === null ? '—' : euros(n.spentSinceRunCents), later: spentLater,
      hint: month,
    },
    {
      id: 'void', label: 'Void windows open', value: n.voidWindowsOpen === null ? '—' : String(n.voidWindowsOpen), later: voidLater,
      hint: n.voidWindowsOpen === null ? NOT_KNOWN.toLowerCase() : n.voidWindowsOpen === 0 ? 'none open' : 'Void now on each send below',
    },
    {
      id: 'watched', label: 'Watched only', value: String(n.watchedOnly.sends.length), later: null,
      hint: first
        ? `${first.ruleName ? `${first.ruleName} rule` : `${first.market} rule`} would send ${first.units.toLocaleString('en-GB')} u${n.watchedOnly.sends.length > 1 ? ` · +${n.watchedOnly.sends.length - 1} more` : ''}`
        : n.watchedOnly.rules > 0 ? 'a Watch rule ran; nothing to send' : 'no rule is on Watch',
    },
  ]
  const skipped = n.runs.skipped > 0
    ? {
      title: `Run ${dayWords(n.night)} ${runAt}`,
      words: `${plural(n.runs.skipped, 'rule')} skipped · nothing booked${n.runs.skipReasons.length ? `. ${n.runs.skipReasons.join(' ')}` : ''}`,
    }
    : null
  return {
    summary,
    link: { href: `${FBA_HOME}?view=runs&day=${encodeURIComponent(n.night)}`, label: `Night of ${dayWords(n.night)} in the run log` },
    tiles,
    voidRows: t.voidWindows ?? [],
    bookedLater: n.booked.count === null ? (bookedLater ?? voidLater) : null,
    skipped,
  }
}

/* ── FBA cover per market ─────────────────────────────────────────────────────────────────────────── */

export interface CoverView {
  market: string
  title: string
  counts: Record<SupplyLevel, number>
  skus: number
  median: string | null
  atRisk: string | null
  notKnown: string | null
  lands: string | null
  waits: string | null
}

export function coverViews(t: TodayAnswer): CoverView[] {
  return t.coverByMarket.markets.map((m) => {
    const counts = Object.fromEntries(SUPPLY_LEVELS.map((l) => [l, m.levels?.[l] ?? 0])) as Record<SupplyLevel, number>
    const atRisk = counts.OUT + counts.CRITICAL
    const waiting = t.needsYou.cards.filter((c) => c.market === m.market)
    const cents = waiting.reduce((s, c) => s + (c.estimateCents ?? 0), 0)
    return {
      market: m.market,
      title: `Amazon ${m.market}`,
      counts,
      skus: m.skus,
      median: m.medianCoverDays === null ? null : `median ${Math.round(m.medianCoverDays)} d`,
      atRisk: atRisk > 0 ? `${atRisk} out or critical` : null,
      notKnown: m.notKnown ? `${m.notKnown} not known` : null,
      lands: m.nextLanding ? `lands: ${m.nextLanding.units.toLocaleString('en-GB')} u ${m.nextLanding.fc}${m.nextLanding.date ? ` ${dayWords(m.nextLanding.date)}` : ''}` : null,
      waits: waiting.length === 0 ? null : cents > 0 ? `waits for you: ${euros(cents)} send` : `waits for you: ${plural(waiting.length, 'send')}`,
    }
  })
}

/* ── capacity this month ──────────────────────────────────────────────────────────────────────────── */

export const STORAGE_WORDS: Readonly<Record<string, string>> = { STANDARD: 'Standard-size', OVERSIZE: 'Oversize', APPAREL: 'Apparel', FOOTWEAR: 'Footwear', EXTRA_LARGE: 'Extra-large' }
const m3 = (v: number) => `${Math.round(v * 10) / 10} m³`

export interface CapacityRow {
  type: string
  label: string
  limit: number
  limitLabel: string
  /** At Amazon and booked last night; null = not known (`later` says why). */
  atAmazon: number | null
  booked: number | null
  words: string
  later: string | null
}
export interface CapacityView { market: string; title: string; month: string; rows: CapacityRow[]; note: string; stale: string | null }

export function monthWords(month: string): string {
  const at = Date.parse(`${month}-15T12:00:00Z`)
  return Number.isFinite(at) ? new Intl.DateTimeFormat('en-GB', { month: 'long', timeZone: 'UTC' }).format(at) : month
}

export function capacityViews(t: TodayAnswer): CapacityView[] {
  const later = t.capacity.comingLater
  return t.capacity.markets.map((m) => {
    const rows = m.types.map((ty): CapacityRow => {
      const known = ty.atAmazonM3 !== null && ty.leftM3 !== null
      const reason = known ? null : ty.unknown ?? laterOf(later, 'atAmazonM3') ?? laterOf(later, 'leftM3') ?? 'Nexus could not work out what is at Amazon'
      const words = known
        ? `${m3(ty.atAmazonM3!)} at Amazon + ${m3(ty.bookedLastNightM3 ?? 0)} booked last night · ${m3(ty.leftM3!)} left`
        : `limit ${m3(ty.limitM3)} · what is left is not known`
      return {
        type: ty.type, label: STORAGE_WORDS[ty.type] ?? ty.type, limit: ty.limitM3, limitLabel: `Limit ${m3(ty.limitM3)}`,
        atAmazon: ty.atAmazonM3, booked: ty.bookedLastNightM3, words, later: reason,
      }
    })
    const entered = m.enteredAt ? Date.parse(m.enteredAt) : NaN
    const note = m.typed
      ? `Limits typed from Seller Central${Number.isFinite(entered) ? ` on ${dayMonth(entered, 'Europe/Rome')}` : ''} (Amazon has no API for them). A send that does not fit stops for you.`
      : `No limits typed for ${monthWords(m.month)}: every send stops for you until they are typed from Seller Central.`
    return {
      market: m.market, title: `Amazon ${m.market}`, month: monthWords(m.month), rows, note,
      stale: m.stale ? `Typed ${m.staleDays ?? 'over 35'} days ago: check them in Seller Central.` : null,
    }
  })
}

/* ── the next run ─────────────────────────────────────────────────────────────────────────────────── */

export function rulesLevelWords(rules: Record<string, number>): string {
  const parts = (['AUTO', 'PROPOSE', 'WATCH'] as const).filter((l) => (rules[l] ?? 0) > 0)
    .map((l) => `${plural(rules[l], 'rule')} ${l === 'AUTO' ? 'Auto' : fbaLevelWords(l)}`)
  return parts.length ? parts.join(', ') : 'no rule on'
}

const without = (prefix: string, words: string) => (words.startsWith(prefix) ? words.slice(prefix.length) : words).replace(/\.$/, '')

export function nextRunItems(t: TodayAnswer, now: number, timeZone?: string): Array<{ id: string; label: string; value: string }> {
  const r = t.nextRun
  const when = r.kill ? 'No run: the emergency stop is on'
    : r.nextRunAt ? `${nextRunWhen(r.nextRunAt, now, timeZone)} · nightly`
      : `No run: the level is ${fbaLevelWords(r.level.business)}`
  return [
    { id: 'next', label: 'Next run', value: when },
    { id: 'low', label: 'On low stock', value: r.onLowStock.on ? 'On · a SKU that turns Low or Critical runs within 15 min' : `Off · ${withoutCodeNames(r.onLowStock.why) ?? 'not on'}` },
    { id: 'level', label: 'Level', value: `${fbaLevelWords(r.level.business)} · ${rulesLevelWords(r.level.rules)}` },
    { id: 'parcels', label: 'Parcels', value: without('Parcels: ', r.parcels) },
    { id: 'pallets', label: 'Pallets', value: without('Pallets: ', r.pallets) },
  ]
}

/* ── the states (F31) ─────────────────────────────────────────────────────────────────────────────── */

export interface TodayStates {
  calm: { title: string; words: string } | null
  watch: { title: string; words: string } | null
  stop: { title: string; words: string } | null
  noPermission: { title: string; words: string } | null
}

/** What automatic sending does now: 'off' also when no rule is on, 'watch' when nothing may do more than watch. */
function autoState(r: TodayAnswer['nextRun']): 'stopped' | 'off' | 'watch' | 'on' {
  const { WATCH = 0, PROPOSE = 0, AUTO = 0 } = r.level.rules
  const level = fbaLevelOut(r.level.business)
  if (r.kill) return 'stopped'
  if (level === 'OFF' || WATCH + PROPOSE + AUTO === 0) return 'off'
  return level === 'WATCH' || PROPOSE + AUTO === 0 ? 'watch' : 'on'
}

/** "Ran by itself last night" before the first run. */
export function noRunWords(t: TodayAnswer): string {
  const auto = autoState(t.nextRun)
  return auto === 'off' || auto === 'stopped' ? `Automatic sending is ${auto}, so there is no nightly check.` : 'No run yet. The first nightly run fills this.'
}

export interface LowLine {
  id: 'send' | 'snoozed' | 'noStock' | 'waits' | 'notWorkedOut' | 'notRead' | 'failed'
  words: string
  /** What the send button takes (`LowStockSend`); null = no send from this line. */
  send: Pick<TodayLow, 'skus' | 'units' | 'productIds'> | null
  link: { label: string; href: string } | null
}

/** The SKUs low at Amazon, one line per thing to know (easy send C1). Any line here and Today is not calm. */
export function lowLines(t: TodayAnswer, now: number, timeZone?: string): LowLine[] {
  const toSkus = { label: 'Show the SKUs', href: `${FBA_HOME}?view=skus` }
  const low = t.low
  if (!low) return [{ id: 'failed', words: 'Could not check which SKUs are low.', send: null, link: toSkus }]
  const are = (n: number) => `${plural(n, 'SKU')} ${n === 1 ? 'is' : 'are'} low`
  const auto = autoState(t.nextRun)
  const lines: LowLine[] = []
  if (low.skus > 0 && auto === 'on') {
    const next = t.nextRun.nextRunAt ? ` Next check ${nextRunWhen(t.nextRun.nextRunAt, now, timeZone).replace(/^T/, 't')}.` : ''
    lines.push({ id: 'waits', words: `${plural(low.skus, 'low SKU')} ${low.skus === 1 ? 'is' : 'are'} not on a send yet.${next}`, send: null, link: toSkus })
  } else if (low.skus > 0) {
    lines.push({
      id: 'send', words: `${are(low.skus)} at Amazon. Automatic sending ${auto === 'watch' ? 'only watches: it sends nothing' : `is ${auto}`}.`,
      send: { skus: low.skus, units: low.units, productIds: low.productIds }, link: null,
    })
  }
  if (low.snoozed) lines.push({
    id: 'snoozed', words: `${are(low.snoozed)} at Amazon and snoozed: Nexus does not suggest a send for ${low.snoozed === 1 ? 'it' : 'them'}.`,
    send: null, link: { label: `Show the snoozed ${low.snoozed === 1 ? 'SKU' : 'SKUs'}`, href: `${FBA_HOME}?view=proposals` },
  })
  if (low.noOwnStock > 0) lines.push({ id: 'noStock', words: `${are(low.noOwnStock)} and you have no stock to send.`, send: null, link: { label: 'Open Replenishment', href: crossLinkHref('replenishFba') } })
  if (low.notWorkedOut > 0) lines.push({ id: 'notWorkedOut', words: `${are(low.notWorkedOut)}, but Nexus could not work out how many to send.`, send: null, link: toSkus })
  if (low.notRead > 0) lines.push({ id: 'notRead', words: `Could not check ${plural(low.notRead, 'SKU')}: Amazon gave no stock number for ${low.notRead === 1 ? 'it' : 'them'}.`, send: null, link: toSkus })
  return lines
}

/** The market the server sends to when the press names none. */
const LOW_MARKET = 'IT'
/** The low SKUs' button: they are on no draft, so the open draft of the market the press sends to takes them all in — the
 *  newest one when there are more (the server lists them newest first, and fills that one). */
export function lowPress(t: TodayAnswer, low: NonNullable<LowLine['send']>): { label: string; shown: number | null; joins: string | null } {
  const drafts = t.needsYou.sends.filter((x) => x.status === 'DRAFT' && x.market === LOW_MARKET)
  return {
    ...needPress(low, drafts.map((d) => ({ units: d.units, lines: [] }))),
    joins: drafts.length === 0 ? null : `They join the ${drafts.length === 1 ? 'open draft' : `newest of the ${drafts.length} open drafts`} (${plural(drafts[0].units, 'unit')}).`,
  }
}

/** How many things need a person: cards, sends and the low lines with an act. null = none, but Today is not calm either
 *  (low SKUs wait for the next check, or the check failed), so no page may show 0. */
export function needsCount(t: TodayAnswer): number | null {
  const lines = lowLines(t, 0)
  const n = t.needsYou.count + lines.filter((l) => l.id === 'send' || l.id === 'noStock' || l.id === 'notWorkedOut').length
  return n === 0 && lines.length > 0 ? null : n
}

export function todayStates(t: TodayAnswer, now: number, timeZone?: string): TodayStates {
  const n = t.lastNight
  const r = t.nextRun
  const level = fbaLevelOut(r.level.business)
  const rules = r.level.rules
  const next = r.kill ? 'No run while the emergency stop is on.' : r.nextRunAt ? `Next run ${nextRunWhen(r.nextRunAt, now, timeZone).replace(/^T/, 't')}.` : `No run: the level is ${fbaLevelWords(r.level.business)}.`
  const auto = autoState(r)
  const calm = needsCount(t) === 0
    ? {
      title: 'Nothing needs you',
      words: n ? `Last night checked ${plural(n.looked, 'SKU')}: ${plural(n.verdicts.PASS, 'send')} inside every limit. ${next}` : `No SKU needs a send now. ${auto === 'off' || auto === 'stopped' ? noRunWords(t) : next}`,
    }
    : null
  const watchOnly = level === 'WATCH' || ((rules.WATCH ?? 0) > 0 && (rules.PROPOSE ?? 0) === 0 && (rules.AUTO ?? 0) === 0)
  const sends = n?.watchedOnly.sends ?? []
  const units = sends.reduce((s, x) => s + x.units, 0)
  const watch = watchOnly && !r.kill
    ? {
      title: 'Watch only: nothing was booked or proposed',
      words: `${sends.length ? `Last night the run would have sent ${plural(sends.length, 'send')} (${units.toLocaleString('en-GB')} u). ` : ''}Switch a rule to Propose or Auto in Rules to act.`,
    }
    : null
  const open = t.voidWindows?.length ?? 0
  const pressed = t.stop?.stopped && t.stop.by ? ` · pressed by ${t.stop.by}${t.stop.at ? ` at ${atWords(t.stop.at, now, timeZone)}` : ''}` : ''
  const stop = r.kill
    ? {
      title: `Emergency stop is on${pressed}`,
      words: `No new plan, no booking, no proposal. ${open === 0 ? 'Sends booked before the stop keep their void windows.' : `The ${open === 1 ? 'send' : `${open} sends`} booked before the stop stay void-free until their deadlines.`} ${t.viewer.mayStart ? 'You can start it again.' : 'Only the Owner can start again.'}`,
    }
    : null
  const noPermission = t.viewer.mayEditLimits
    ? null
    : { title: 'You can see and decide exceptions; the level and the limits are Owner only', words: 'Anyone may press Emergency stop. Start again, Auto, limits and capacity need the Owner.' }
  return { calm, watch, stop, noPermission }
}

/** The phone's line under the tabs: "2 need you" (· "2 booked by Auto" once booking is built); '' = nothing to say here. */
export function phoneLine(t: TodayAnswer): string {
  const count = needsCount(t)
  const parts = count === null ? [] : [`${count} need${count === 1 ? 's' : ''} you`]
  const byAuto = t.lastNight?.booked.byAuto
  if (typeof byAuto === 'number') parts.push(`${byAuto} booked by Auto`)
  return parts.join(' · ')
}

/** The decide answer in words: a 409 sentence (someone else decided / it changed), a refusal, or done. */
export function decideOutcome(status: number | null, body: unknown): { kind: 'ok' | 'conflict' | 'refused' | 'unknown'; words: string } {
  const said = isRecord(body) && typeof body.error === 'string' && body.error.trim() ? body.error.trim() : null
  if (status === null || status >= 500) return { kind: 'unknown', words: 'No clear answer from the server: the outcome is unknown. Load the new numbers before you press again — a retry cannot run it twice.' }
  if (status >= 200 && status < 300) return { kind: 'ok', words: 'Decided. The card leaves Today once the server has it.' }
  const code = isRecord(body) && typeof body.code === 'string' ? body.code : null
  if (status === 409 && code !== 'COMES_LATER') return { kind: 'conflict', words: `${said ?? 'Someone decided this exception meanwhile.'} Your fix was not applied. Nothing else changed.` }
  return { kind: 'refused', words: `${said ?? `The server answered ${status}.`} Nothing was changed.` }
}
