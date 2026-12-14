/**
 * Outbound › FBA › Shipments — the 5-lane board (visual pass, spec P2 §A2–A3; boards O25FbaShipments, O25FbaShipmentsPhone)
 * — the pure part: which lane a plan sits in, its seven-step lifecycle rail (with "your turn", time in the step and late
 * marks), each card in words (the lead, the flag, the lines, the hold / receiving / boxes meters, the one next action),
 * the StageBar's parts and the search / Market / From filters. Framework-free: the tests import it in Node.
 *
 * One card per plan. A plan with a flag (Amazon is ahead, a hold ending in ≤ 7 d, options ending in ≤ 24 h, an error at
 * Amazon) sits in Needs you only. Honest by construction: a fulfilment centre, a carrier, a box count, a receipt or a
 * money amount is shown only when the server sent it.
 */
import {
  FBA_JOB_STATUSES, FBA_PERSON_STATUSES, type FbaPlanStatus, type FbaPlanView, type FbaShipmentView,
} from '@nexus/shared/fba-send'
import type { MilestoneStep } from '@/design-system/components/MilestoneTracker'
import type { StageTone } from '@/design-system/charts/stage-bar'

import { moneyWords } from '../_lib/money'
import { planName } from '@/app/products/[id]/edit/_studio/matrix/fba/plansDrawer'

const HOUR = 3_600_000
const DAY = 24 * HOUR
const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString('en-GB')} ${n === 1 ? one : many}`
const msOf = (iso: string | null | undefined): number | null => {
  if (!iso) return null
  const ms = Date.parse(iso)
  return Number.isFinite(ms) ? ms : null
}

/* ── lanes ────────────────────────────────────────────────────────────────────────────────────── */

export const LANES = ['needs', 'working', 'way', 'receiving', 'done'] as const
export type Lane = (typeof LANES)[number]
export const isLane = (v: unknown): v is Lane => (LANES as readonly unknown[]).includes(v)

/** Lane words: the board's column heads, the StageBar chips (wide and phone) and their tones. */
export const LANE_COPY: Record<Lane, { head: string; chip: string; phone: string; tone: StageTone; empty: string }> = {
  needs: { head: 'Needs you', chip: 'Needs you', phone: 'You', tone: 'warn', empty: 'Nothing waits for you.' },
  working: { head: 'Amazon working', chip: 'Amazon working', phone: 'Amazon', tone: 'seq-3', empty: 'Amazon is working on nothing.' },
  way: { head: 'On the way', chip: 'On the way', phone: 'Shipped', tone: 'cat-1', empty: 'Nothing is on the way.' },
  receiving: { head: 'Receiving', chip: 'Receiving', phone: 'Receiving', tone: 'cat-3', empty: 'Amazon is receiving nothing.' },
  done: { head: 'Done · 30 d', chip: 'Done · 30 d', phone: 'Done', tone: 'neutral', empty: 'Nothing closed in the last 30 days.' },
}

/** Days the Done lane looks back. */
export const DONE_DAYS = 30
/** Phase SLAs (spec §A3): amber / red, in ms. */
export const FBA_PHASE_SLA = {
  draft: { warn: 3 * DAY, late: 7 * DAY },
  amazonPlans: { warn: 30 * 60_000, late: 2 * HOUR },
  pick: { warn: 24 * HOUR, late: 4 * HOUR },
  hold: { warn: 7 * DAY, late: 2 * DAY },
  shipped: { warn: 7 * DAY, late: 14 * DAY },
  receiving: { warn: 10 * DAY, late: 25 * DAY },
} as const

const PERSON = new Set<string>(FBA_PERSON_STATUSES)
const JOB = new Set<string>(FBA_JOB_STATUSES)
const AMAZON_ERROR = new Set(['ERROR'])
const AMAZON_CANCELLED = new Set(['CANCELLED', 'DELETED'])

/** When the plan last moved to where it is: the newest step time, else the plan's own times. */
function movedAt(plan: FbaPlanView): number | null {
  let best: number | null = null
  for (const s of plan.steps) {
    for (const at of [msOf(s.finishedAt), msOf(s.startedAt)]) if (at !== null && (best === null || at > best)) best = at
  }
  for (const at of [msOf(plan.confirmedAt), msOf(plan.cancelledAt), msOf(plan.createdAt)]) if (at !== null && (best === null || at > best)) best = at
  return best
}

/** When a closed plan closed (for the 30-day Done window). */
export function doneAt(plan: FbaPlanView): number | null {
  return msOf(plan.cancelledAt) ?? msOf(plan.receiving?.syncedAt) ?? movedAt(plan)
}

/** The flags that pull a plan into Needs you, in the order the card says them. */
export interface PlanFlags {
  amazonAhead: boolean
  holdEndsInMs: number | null
  holdEnding: boolean
  holdEnded: boolean
  optionsEndInMs: number | null
  optionsEnding: boolean
  amazonError: FbaShipmentView | null
}

export function planFlags(plan: FbaPlanView, now: number): PlanFlags {
  const open = plan.status !== 'CLOSED' && plan.status !== 'CANCELLED'
  const hold = msOf(plan.holdEndsAt)
  const holdEndsInMs = open && hold !== null ? hold - now : null
  const exp = plan.status === 'WAITING_FOR_CHOICE' ? msOf(plan.options?.expiresAt) : null
  const optionsEndInMs = exp === null ? null : exp - now
  return {
    amazonAhead: open && !!plan.amazonAhead,
    holdEndsInMs,
    holdEnding: holdEndsInMs !== null && holdEndsInMs <= FBA_PHASE_SLA.hold.warn,
    holdEnded: holdEndsInMs !== null && holdEndsInMs <= 0,
    optionsEndInMs,
    optionsEnding: optionsEndInMs !== null && optionsEndInMs <= FBA_PHASE_SLA.pick.warn,
    amazonError: open ? plan.shipments.find((s) => AMAZON_ERROR.has((s.amazonStatus ?? '').toUpperCase())) ?? null : null,
  }
}

/** The plan's lane: a person's status or any flag → Needs you; else where Amazon / the job has it. */
export function laneOf(plan: FbaPlanView, now: number): Lane {
  const f = planFlags(plan, now)
  if (PERSON.has(plan.status) || f.amazonAhead || f.holdEnding || f.optionsEnding || f.amazonError) return 'needs'
  if (JOB.has(plan.status)) return 'working'
  if (plan.status === 'SHIPPED') return 'way'
  if (plan.status === 'AT_AMAZON') return 'receiving'
  return 'done'
}

/** The lane a flagged plan would sit in without its flag (the ghost chip "also: Receiving"). */
function homeLane(plan: FbaPlanView): Lane {
  if (PERSON.has(plan.status)) return 'needs'
  if (JOB.has(plan.status)) return 'working'
  if (plan.status === 'SHIPPED') return 'way'
  if (plan.status === 'AT_AMAZON') return 'receiving'
  return 'done'
}

/* ── the lifecycle rail (seven phases) ────────────────────────────────────────────────────────── */

export const PHASES = ['Draft', 'Amazon plans', 'Your pick', 'Pack & label', 'Shipped', 'Receiving', 'Closed'] as const
const PERSON_PHASE = new Set([0, 2, 3])

/** Which phase (0–6) a plan is in. A FAILED / CANCELLED plan sits where it stopped. */
export function phaseOf(plan: FbaPlanView): number {
  switch (plan.status) {
    case 'DRAFT': return 0
    case 'WAITING_FOR_CHOICE': return 2
    case 'CONFIRMING': case 'LABELS': case 'READY_TO_SHIP': return 3
    case 'SHIPPED': return 4
    case 'AT_AMAZON': return 5
    case 'CLOSED': return 6
    case 'FAILED': case 'HELD': case 'CANCELLING':
      return plan.step === 'CONFIRM' || plan.step === 'LABELS' || plan.step === 'TRACKING' || plan.confirmedAt ? 3 : 1
    case 'CANCELLED':
      if (plan.confirmedAt) return 3
      return plan.steps.length > 0 ? 1 : 0
    default: return 1
  }
}

/** "1 min" · "18 h" · "2 d". */
export function ageWords(ms: number): string {
  const m = Math.max(0, ms)
  if (m < HOUR) return `${Math.max(1, Math.round(m / 60_000))} min`
  if (m < 48 * HOUR) return `${Math.round(m / HOUR)} h`
  return `${Math.floor(m / DAY)} d`
}

/** Time LEFT to a deadline, rounded up so it never promises less than there is: "21 h", "4 d" (the hold bar says the same). */
export function leftWords(ms: number): string {
  const m = Math.max(0, ms)
  if (m < HOUR) return `${Math.max(1, Math.ceil(m / 60_000))} min`
  if (m < 48 * HOUR) return `${Math.ceil(m / HOUR)} h`
  return `${Math.ceil(m / DAY)} d`
}

/** "11 Dec" (+ year when not this year), in the zone given. */
export function shortDay(ms: number, now: number, timeZone?: string): string {
  const f = (at: number, o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat('en-GB', { ...o, timeZone }).format(at)
  const sameYear = f(ms, { year: 'numeric' }) === f(now, { year: 'numeric' })
  return f(ms, sameYear ? { day: 'numeric', month: 'short' } : { day: 'numeric', month: 'short', year: 'numeric' })
}

/** When the plan entered its current phase. */
function phaseSince(plan: FbaPlanView): number | null {
  const steps = plan.steps
  const first = (pred: (s: (typeof steps)[number]) => boolean) => {
    let at: number | null = null
    for (const s of steps) if (pred(s)) { const t = msOf(s.startedAt); if (t !== null && (at === null || t < at)) at = t }
    return at
  }
  const lastFinished = (pred: (s: (typeof steps)[number]) => boolean) => {
    let at: number | null = null
    for (const s of steps) if (pred(s)) { const t = msOf(s.finishedAt); if (t !== null && (at === null || t > at)) at = t }
    return at
  }
  const shipped = plan.shipments.map((s) => msOf(s.shippedAt)).filter((t): t is number => t !== null)
  switch (plan.status) {
    case 'DRAFT': return msOf(plan.createdAt)
    case 'WAITING_FOR_CHOICE': return lastFinished((s) => s.step === 'QUOTE' || s.step === 'PLACE') ?? movedAt(plan)
    case 'READY_TO_SHIP': return lastFinished((s) => s.step === 'LABELS') ?? msOf(plan.confirmedAt) ?? movedAt(plan)
    case 'SHIPPED': return shipped.length ? Math.min(...shipped) : movedAt(plan)
    case 'AT_AMAZON': {
      const at = plan.shipments.map((s) => (/RECEIV|CHECKED/i.test(s.amazonStatus ?? '') ? msOf(s.amazonStatusAt) : null)).filter((t): t is number => t !== null)
      return at.length ? Math.min(...at) : movedAt(plan)
    }
    case 'FAILED': case 'HELD': {
      const failed = steps.filter((s) => s.result === 'FAILED' || s.result === 'IN_PROGRESS' || s.result === null)
      const t = failed.map((s) => msOf(s.finishedAt) ?? msOf(s.startedAt)).filter((x): x is number => x !== null)
      return t.length ? Math.max(...t) : movedAt(plan)
    }
    default:
      if (JOB.has(plan.status)) return first((s) => s.finishedAt === null) ?? movedAt(plan)
      return movedAt(plan)
  }
}

export interface RailOptions { now: number; timeZone?: string }

/** The phase's late words, or null: amber and red alike say it in words (the DS draws the icon and the tone). */
function lateWords(plan: FbaPlanView, phase: number, sinceMs: number | null, f: PlanFlags): string | null {
  if (plan.status === 'FAILED') return sinceMs === null ? 'Failed' : `Failed ${ageWords(sinceMs)} ago`
  if (plan.status === 'HELD') return sinceMs !== null && sinceMs > FBA_PHASE_SLA.amazonPlans.late ? `Held ${ageWords(sinceMs)} (over 2 h)` : null
  if (phase === 3 && f.holdEnded) return 'Hold ended'
  if (phase === 3 && f.holdEnding && f.holdEndsInMs !== null) return `Hold ends in ${leftWords(f.holdEndsInMs)}`
  if (phase === 2 && f.optionsEndInMs !== null && f.optionsEndInMs <= 0) return 'Options ended'
  if (sinceMs === null) return null
  if (phase === 0 && sinceMs > FBA_PHASE_SLA.draft.late) return `${ageWords(sinceMs)} in draft`
  if (phase === 1 && JOB.has(plan.status) && sinceMs > FBA_PHASE_SLA.amazonPlans.late) return `${ageWords(sinceMs)} (over 2 h)`
  if (phase === 4 && sinceMs > FBA_PHASE_SLA.shipped.warn) return `${ageWords(sinceMs)}, no check-in`
  if (phase === 5 && sinceMs > FBA_PHASE_SLA.receiving.warn) return `${ageWords(sinceMs)} receiving`
  return null
}

/** The seven steps for the DS MilestoneTracker (compact on a card, wide in the plan window). */
export function railSteps(plan: FbaPlanView, opts: RailOptions): MilestoneStep[] {
  const phase = phaseOf(plan)
  const closed = plan.status === 'CLOSED'
  const since = phaseSince(plan)
  const sinceMs = since === null ? null : opts.now - since
  const f = planFlags(plan, opts.now)
  const late = closed || plan.status === 'CANCELLED' ? null : lateWords(plan, phase, sinceMs, f)
  return PHASES.map((label, i) => {
    const state = closed || i < phase ? 'done' : i === phase ? 'current' : 'todo'
    const isNow = !closed && i === phase
    const step: MilestoneStep = {
      id: `phase-${i}`,
      label: isNow && plan.status === 'CANCELLED' ? 'Cancelled' : closed && i === 6 ? 'Closed' : label,
      state: closed && i === 6 ? 'current' : state,
      current: closed ? i === 6 : isNow,
    }
    if (isNow && plan.status !== 'CANCELLED' && sinceMs !== null && !late) step.since = ageWords(sinceMs)
    if (isNow && late) step.late = late
    if (isNow && PERSON_PHASE.has(i) && PERSON.has(plan.status)) step.yourTurn = true
    return step
  })
}

/* ── the cards ────────────────────────────────────────────────────────────────────────────────── */

export type CardActionId = 'open' | 'pick' | 'newOptions' | 'confirmShipped' | 'send' | 'delete' | 'pack' | 'retry'
export interface CardAction { id: CardActionId; label: string; primary: boolean }
export type CardPill = { kind: 'pill'; tone: 'warning' | 'danger' | 'info' | 'neutral' | 'success'; words: string } | { kind: 'tag'; tone: 'neutral'; words: string }
export interface CardLine { text: string; strong?: string; tone?: 'muted' | 'warn' | 'bad'; /** A carrier line (board O25: a truck before it). */ carrier?: boolean }
export interface CardMeter { used: number; rest: number; tone: StageTone; label: string; words: string; bold?: string; after?: string }

export interface BoardCard {
  id: string
  name: string
  lane: Lane
  /** The lead line in Needs you (the one action in words) and "Waiting" on a held plan. */
  lead: string | null
  pill: CardPill | null
  /** "IT-MAIN → Amazon IT · 4 SKUs · 214 units · 9 boxes". */
  sub: string
  /** Done lane: "Closed 30 Nov · MXP5" under the name. */
  closedLine: string | null
  rail: MilestoneStep[]
  /** The warning line under the rail ("Amazon shows MXP5 in transit since 13 Dec. …"). */
  flag: { tone: 'warn' | 'bad'; text: string } | null
  /** A thin "working" line under a job step. */
  working: boolean
  hold: CardMeter | null
  received: CardMeter | null
  /** Done lane: the outcome pill + its words. */
  outcome: { tone: 'warning' | 'info' | 'neutral'; pill: string; strong?: string; words: string } | null
  /** Boxes with a tracking number of the plan's boxes. */
  boxes: { tracked: number; total: number } | null
  lines: CardLine[]
  /** Amazon's Reconcile link (closed short). */
  reconcile: boolean
  /** A flagged plan's own lane ("also: Receiving"). */
  alsoIn: Lane | null
  actions: CardAction[]
  /** Words searched by the board's search box: the name and every SKU. */
  searchText: string
}

const SOURCE_WORDS: Record<string, string> = { matrix: 'made by hand', claude: 'made by Claude', automation: 'from a proposal' }
const STEP_WORKING: Partial<Record<FbaPlanStatus, string>> = {
  QUEUED: 'Waiting to start…', CREATING: 'Creating the plan at Amazon…', PACKING: 'Reading packing options…',
  BOXES: 'Sending the boxes…', PLACING: 'Reading placement options…', QUOTING: 'Quoting carriers…',
  CONFIRMING: 'Confirming with Amazon…', LABELS: 'Getting the labels…', CANCELLING: 'Cancelling at Amazon…',
}

const boxCount = (plan: FbaPlanView) => plan.shipments.reduce((n, s) => n + s.boxes.length, 0)
const marketWords = (plan: FbaPlanView) => (plan.market ? `Amazon ${plan.market}` : 'Amazon')
const fcList = (plan: FbaPlanView) => [...new Set(plan.shipments.map((s) => s.destinationFc).filter(Boolean))].join(', ')

function trackedBoxes(plan: FbaPlanView): { tracked: number; total: number } | null {
  const total = boxCount(plan)
  if (total === 0) return null
  const tracked = plan.shipments.reduce((n, s) => n + (s.shippedAt ? s.boxes.length : Math.min(s.boxes.length, s.tracking?.boxes.length ?? 0)), 0)
  return { tracked, total }
}

function holdMeter(plan: FbaPlanView, f: PlanFlags, opts: RailOptions): CardMeter | null {
  if (f.holdEndsInMs === null) return null
  const total = 45
  const left = Math.max(0, Math.ceil(f.holdEndsInMs / DAY))
  const used = Math.max(0, total - left)
  const ends = shortDay(msOf(plan.holdEndsAt)!, opts.now, opts.timeZone)
  const units = plan.units - plan.shippedUnits
  if (f.holdEnded) {
    return { used: total, rest: 0, tone: 'bad', label: `Hold ended on ${ends}`, words: `Hold ended ${ends}: ${plural(units, 'unit')} are free again` }
  }
  const tone: StageTone = f.holdEndsInMs <= FBA_PHASE_SLA.hold.late ? 'bad' : f.holdEnding ? 'bad' : 'seq-3'
  const label = `Hold: ${used} of ${total} days used, ${plural(left, 'day')} left`
  return f.holdEnding
    ? { used, rest: total - used, tone, label, words: '', bold: `${left} d`, after: ` left on the hold of ${plural(units, 'unit')} (ends ${ends})` }
    : { used, rest: total - used, tone, label, words: `Hold on ${plural(units, 'unit')} · `, bold: `${left} d`, after: ` left (ends ${ends})` }
}

function receivedMeter(plan: FbaPlanView): CardMeter | null {
  const r = plan.receiving
  if (!r || r.sent <= 0) return null
  const pct = Math.round((r.received / r.sent) * 100)
  const got = Math.min(r.received, r.sent)
  return {
    used: got, rest: Math.max(0, r.sent - got), tone: 'good',
    label: `Received ${r.received} of ${r.sent} units, ${pct} %`,
    words: '', bold: r.received.toLocaleString('en-GB'), after: ` of ${r.sent.toLocaleString('en-GB')} received · ${pct} %`,
  }
}

/** One plan as its board card. */
export function boardCard(plan: FbaPlanView, opts: RailOptions): BoardCard {
  const now = opts.now
  const lane = laneOf(plan, now)
  const f = planFlags(plan, now)
  const name = planName(plan)
  const from = plan.from?.code ?? '—'
  const boxes = boxCount(plan)
  const fcs = fcList(plan)
  const shippedLane = lane === 'way' || lane === 'receiving'
  const sizeParts = [plural(plan.skus, 'SKU'), plural(plan.units, 'unit')]
  if (boxes > 0 && !shippedLane) sizeParts.push(plural(boxes, 'box', 'boxes'))
  const head = `${from} → ${marketWords(plan)}`
  let sub = shippedLane && fcs ? `${head} · ${fcs} · ${shippedLane && lane === 'way' ? plural(plan.units, 'unit') : plural(plan.skus, 'SKU')}` : `${head} · ${sizeParts.join(' · ')}`
  if (plan.status === 'DRAFT' && plan.source && SOURCE_WORDS[plan.source]) sub += ` · ${SOURCE_WORDS[plan.source]}`

  const card: BoardCard = {
    id: plan.id, name, lane, lead: null, pill: null, sub, closedLine: null, rail: railSteps(plan, opts), flag: null, working: false,
    hold: null, received: null, outcome: null, boxes: null, lines: [], reconcile: false, alsoIn: null, actions: [],
    searchText: [name, ...plan.lines.map((l) => l.sku), ...plan.lines.map((l) => l.msku ?? ''), ...plan.shipments.map((s) => s.shipmentConfirmationId)].join(' ').toLowerCase(),
  }
  const open: CardAction = { id: 'open', label: 'Open', primary: false }
  const home = homeLane(plan)
  if (lane === 'needs' && home !== 'needs') card.alsoIn = home

  if (lane === 'needs') {
    if (f.amazonAhead && plan.amazonAhead) {
      const a = plan.amazonAhead
      const s = plan.shipments.find((x) => x.id === a.shipmentId)
      const where = s?.destinationFc || a.shipmentConfirmationId
      const word = (a.amazonStatus ?? 'shipped').toLowerCase().replace(/_+/g, ' ')
      card.lead = 'Confirm shipped'
      card.pill = { kind: 'pill', tone: 'danger', words: 'Amazon is ahead' }
      card.flag = { tone: 'warn', text: `Amazon shows ${where} ${word === 'in transit' ? 'in transit' : `as ${word}`} since ${shortDay(msOf(a.since) ?? now, now, opts.timeZone)}. Nobody marked it shipped here.` }
      card.hold = holdMeter(plan, f, opts)
      card.actions = [open, { id: 'confirmShipped', label: 'Confirm shipped', primary: true }]
      return card
    }
    if (f.amazonError) {
      card.lead = 'Check at Amazon'
      card.pill = { kind: 'pill', tone: 'danger', words: 'Error at Amazon' }
      card.flag = { tone: 'bad', text: `Amazon reports an error on ${f.amazonError.destinationFc || f.amazonError.shipmentConfirmationId}.` }
      card.actions = [{ ...open, primary: true }]
      return card
    }
    switch (plan.status) {
      case 'WAITING_FOR_CHOICE': {
        const ended = f.optionsEndInMs !== null && f.optionsEndInMs <= 0
        card.lead = ended ? 'Get new options' : 'Pick placement'
        card.pill = ended
          ? { kind: 'pill', tone: 'danger', words: 'Options ended' }
          : f.optionsEndInMs !== null ? { kind: 'pill', tone: f.optionsEndInMs <= FBA_PHASE_SLA.pick.late ? 'danger' : 'warning', words: `Options end in ${leftWords(f.optionsEndInMs)}` } : null
        const opts2 = plan.costs?.options ?? []
        const cheapest = opts2.find((o) => o.cheapest) ?? (opts2.length === 1 ? opts2[0] : null)
        if (cheapest && cheapest.total !== null && plan.costs?.currency) {
          const perUnit = cheapest.perUnit !== null ? ` · ${moneyWords(cheapest.perUnit, plan.costs.currency, { decimals: 'always' })} a unit` : ''
          card.lines.push({ strong: `Cheapest ${moneyWords(cheapest.total, plan.costs.currency, { decimals: 'always' })}`, text: `${perUnit} · ${plural(opts2.length, 'option')}` })
        } else if (opts2.length) card.lines.push({ text: plural(opts2.length, 'option') })
        card.actions = [{ id: ended ? 'newOptions' : 'pick', label: ended ? 'Get new options' : 'Pick placement', primary: true }]
        return card
      }
      case 'DRAFT':
        card.lead = 'Send to Amazon'
        card.pill = { kind: 'tag', tone: 'neutral', words: 'Draft' }
        card.actions = [{ id: 'delete', label: 'Delete draft', primary: false }, { id: 'send', label: 'Send to Amazon', primary: true }]
        return card
      case 'READY_TO_SHIP':
        card.lead = 'Pack & mark shipped'
        if (f.holdEnded) card.pill = { kind: 'pill', tone: 'danger', words: 'Hold ended' }
        else if (f.holdEnding) card.pill = { kind: 'pill', tone: 'danger', words: 'Hold ending' }
        card.hold = holdMeter(plan, f, opts)
        card.boxes = trackedBoxes(plan)
        card.actions = [{ id: 'pack', label: 'Pack & mark shipped', primary: true }]
        return card
      case 'FAILED':
        card.lead = 'Try again'
        card.pill = { kind: 'pill', tone: 'danger', words: 'Failed' }
        if (plan.message) card.lines.push({ text: plan.message, tone: 'muted' })
        card.actions = plan.can.retry ? [{ id: 'retry', label: 'Try again', primary: true }] : [{ ...open, primary: true }]
        return card
      default:
        // A job / Amazon status pulled in by a hold or options flag.
        card.lead = f.holdEnding ? 'Hold ending' : 'Open the plan'
        card.pill = f.holdEnding ? { kind: 'pill', tone: 'danger', words: 'Hold ending' } : null
        card.hold = holdMeter(plan, f, opts)
        card.actions = [{ ...open, primary: true }]
        return card
    }
  }

  if (lane === 'working') {
    if (plan.status === 'HELD') {
      card.lead = 'Waiting'
      card.pill = { kind: 'pill', tone: 'warning', words: 'Held' }
      if (plan.message) card.lines.push({ text: `Waiting: ${plan.message}`, tone: 'muted' })
    } else {
      const words = STEP_WORKING[plan.status]
      if (words) card.lines.push({ text: words, tone: 'muted' })
      card.working = true
    }
    return card
  }

  if (lane === 'way') {
    const s = plan.shipments.find((x) => x.shippedAt) ?? plan.shipments[0]
    const carrier = s?.transport?.carrierName ?? s?.transport?.carrierCode ?? null
    const shippedAt = plan.shipments.map((x) => msOf(x.shippedAt)).filter((t): t is number => t !== null)
    const parts = [carrier, boxes ? plural(boxes, 'box', 'boxes') : null, shippedAt.length ? `shipped ${shortDay(Math.min(...shippedAt), now, opts.timeZone)}` : null].filter(Boolean) as string[]
    const late = card.rail.find((st) => st.current)?.late
    const said = parts.join(' · ')
    if (late) card.lines.push({ text: said ? `${said}. Amber after 7 d, red after 14 d.` : 'Amber after 7 d, red after 14 d.', tone: 'muted', carrier: !!said })
    else {
      if (said) card.lines.push({ text: said, tone: 'muted', carrier: true })
      card.boxes = trackedBoxes(plan)
    }
    return card
  }

  if (lane === 'receiving') {
    card.received = receivedMeter(plan)
    // The rule shows from 7 d, before the step turns amber at 10 d (board O25: the 9 d card says it, the 4 d card not).
    const since = phaseSince(plan)
    const inStep = since === null ? 0 : now - since
    if (inStep >= 7 * DAY) card.lines.push({ text: 'Amber at 10 d in receiving.', tone: 'muted' })
    return card
  }

  // Done
  const at = doneAt(plan)
  const r = plan.receiving
  if (plan.status === 'CANCELLED') {
    const byAmazon = plan.shipments.length > 0 && plan.shipments.every((s) => AMAZON_CANCELLED.has((s.amazonStatus ?? s.status ?? '').toUpperCase())) && !plan.cancelledAt
    card.closedLine = at !== null ? `Cancelled ${shortDay(at, now, opts.timeZone)}` : 'Cancelled'
    card.outcome = byAmazon
      ? { tone: 'neutral', pill: 'Cancelled by Amazon', words: `Amazon cancelled every shipment.${plan.units ? ` The hold on ${plural(plan.units, 'unit')} was released.` : ''}` }
      : { tone: 'neutral', pill: 'Cancelled by you', words: plan.confirmedAt ? 'after it was confirmed.' : 'before it was confirmed. Nothing was charged.' }
  } else {
    card.closedLine = [at !== null ? `Closed ${shortDay(at, now, opts.timeZone)}` : 'Closed', fcs || null].filter(Boolean).join(' · ')
    if (r && r.closedShort) {
      card.outcome = { tone: 'warning', pill: 'Closed short', strong: r.received.toLocaleString('en-GB'), words: ` of ${r.sent.toLocaleString('en-GB')} received · ${r.missing} short` }
      card.reconcile = true
    } else if (r) {
      card.outcome = { tone: 'info', pill: 'Closed', strong: r.received.toLocaleString('en-GB'), words: ` of ${r.sent.toLocaleString('en-GB')} received` }
    }
  }
  return card
}

/* ── what the list does not carry ── */

/**
 * The plan list (GET /fba/inbound/plans) carries no costs, hold end, Amazon-ahead or receiving: only the plan read does.
 * The board reads the plans whose card needs them (a placement to pick, a hold, Amazon ahead, receiving, a close) one by
 * one, at most READ_CAP of them, so the flags that move a card to Needs you are there.
 */
const READ_FOR_CARD = new Set(['WAITING_FOR_CHOICE', 'READY_TO_SHIP', 'SHIPPED', 'AT_AMAZON', 'CLOSED'])
export const READ_CAP = 60
export function plansToRead(plans: readonly FbaPlanView[]): string[] {
  return plans.filter((p) => READ_FOR_CARD.has(p.status)).map((p) => p.id).slice(0, READ_CAP)
}

/* ── the board ────────────────────────────────────────────────────────────────────────────────── */

export interface BoardFilters { q: string; market: string[]; from: string[] }

/**
 * The order inside a lane. Needs you as board O25 draws it: options that end within 24 h (lost for good), Amazon ahead /
 * hold ended, a placement to pick, drafts, packing (hold ending first), failed; inside a rank the oldest step first.
 * Other lanes: the newest step first.
 */
function laneOrder(lane: Lane, plan: FbaPlanView, now: number): number {
  const f = planFlags(plan, now)
  if (lane === 'needs') {
    const rank = f.optionsEnding ? 0 : f.amazonAhead || f.holdEnded ? 1 : plan.status === 'WAITING_FOR_CHOICE' ? 2 : plan.status === 'DRAFT' ? 3 : f.holdEnding ? 4 : plan.status === 'FAILED' ? 6 : 5
    return rank * 1e15 + (movedAt(plan) ?? 0)
  }
  return -(movedAt(plan) ?? 0)
}

export interface Board {
  lanes: Record<Lane, BoardCard[]>
  /** Every lane's count before the search / filters (the StageBar). */
  counts: Record<Lane, number>
  total: number
  /** Cards after the filters. */
  shown: number
  markets: Array<{ value: string; count: number }>
  froms: Array<{ value: string; count: number }>
}

/** The board from the plans read (drafts + active + done). Done keeps the last 30 days. */
export function buildBoard(plans: readonly FbaPlanView[], filters: BoardFilters, opts: RailOptions): Board {
  const now = opts.now
  const seen = new Set<string>()
  const inWindow = plans.filter((p) => {
    if (seen.has(p.id)) return false
    seen.add(p.id)
    if (p.status !== 'CLOSED' && p.status !== 'CANCELLED') return true
    const at = doneAt(p)
    return at === null || now - at <= DONE_DAYS * DAY
  })
  const counts = Object.fromEntries(LANES.map((l) => [l, 0])) as Record<Lane, number>
  const lanes = Object.fromEntries(LANES.map((l) => [l, [] as Array<{ card: BoardCard; order: number }>])) as Record<Lane, Array<{ card: BoardCard; order: number }>>
  const markets = new Map<string, number>()
  const froms = new Map<string, number>()
  const q = filters.q.trim().toLowerCase()
  let shown = 0
  for (const plan of inWindow) {
    const card = boardCard(plan, opts)
    counts[card.lane] += 1
    if (plan.market) markets.set(plan.market, (markets.get(plan.market) ?? 0) + 1)
    if (plan.from?.code) froms.set(plan.from.code, (froms.get(plan.from.code) ?? 0) + 1)
    if (q && !card.searchText.includes(q)) continue
    if (filters.market.length && !filters.market.includes(plan.market ?? '')) continue
    if (filters.from.length && !filters.from.includes(plan.from?.code ?? '')) continue
    lanes[card.lane].push({ card, order: laneOrder(card.lane, plan, now) })
    shown += 1
  }
  const sorted = Object.fromEntries(LANES.map((l) => [l, lanes[l].sort((a, b) => a.order - b.order).map((x) => x.card)])) as Record<Lane, BoardCard[]>
  const list = (m: Map<string, number>) => [...m.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([value, count]) => ({ value, count }))
  return { lanes: sorted, counts, total: inWindow.length, shown, markets: list(markets), froms: list(froms) }
}

/** The StageBar's summary words: "23 plans · 5 need you". */
export function boardSummary(board: Pick<Board, 'counts' | 'total'>): { total: string; needs: string | null } {
  const n = board.counts.needs
  return { total: plural(board.total, 'plan'), needs: n > 0 ? `${n} need${n === 1 ? 's' : ''} you` : null }
}

/** The line at the right of the search row: "23 plans · Done shows the last 30 days". */
export const boardCountLine = (board: Pick<Board, 'total' | 'shown'>, filtered: boolean): string =>
  `${filtered ? `${board.shown} of ${plural(board.total, 'plan')}` : plural(board.total, 'plan')} · Done shows the last ${DONE_DAYS} days`

/** The earned all-clear of an empty Needs you lane ("Nothing waits for you · 7 on their way"). */
export function allClear(counts: Record<Lane, number>): string {
  const moving = counts.working + counts.way + counts.receiving
  return moving > 0 ? `Nothing waits for you · ${moving} on ${moving === 1 ? 'its' : 'their'} way` : 'Nothing waits for you'
}

/** The phone shows one lane at a time: the pressed one, else Needs you, else the first lane with cards. */
export function phoneLane(selected: Lane | null, counts: Record<Lane, number>): Lane {
  if (selected) return selected
  if (counts.needs > 0) return 'needs'
  return LANES.find((l) => counts[l] > 0) ?? 'needs'
}

/** The plan ids in board order (J / K walk them; the plan window's ‹ › too). */
export const boardOrder = (board: Pick<Board, 'lanes'>, only: Lane | null = null): string[] =>
  (only ? [only] : LANES).flatMap((l) => board.lanes[l].map((c) => c.id))
