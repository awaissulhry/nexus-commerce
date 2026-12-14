/**
 * Outbound v2 visual pass — the FBA board card's facts (spec P2 §A2–A3, board O25FbaShipments), computed once from a plan
 * view so the plan LIST answers what every card shows (no read per plan). Numbers and flags only: the words, tones and
 * actions stay in the web model. Pure: no I/O, no clock — `now` is passed in.
 *
 * Lanes: a person's status, or any flag (Amazon ahead, a hold ending in ≤ 7 d, options ending in ≤ 24 h, an error at
 * Amazon) → Needs you; the job's statuses → Amazon working; SHIPPED → On the way; AT_AMAZON → Receiving; CLOSED /
 * CANCELLED → Done. A flagged plan keeps its own lane as `homeLane` (the "also: Receiving" chip).
 */
import { FBA_JOB_STATUSES, FBA_PERSON_STATUSES, type FbaPlanStatus, type FbaPlanView } from './fba-send.js'
import type { FbaAmazonAhead } from './fba-receiving.js'

const HOUR = 3_600_000
const DAY = 24 * HOUR

export const FBA_LANES = ['needs', 'working', 'way', 'receiving', 'done'] as const
export type FbaLane = (typeof FBA_LANES)[number]

/** The seven lifecycle phases (0–6) of the rail. */
export const FBA_PHASES = ['Draft', 'Amazon plans', 'Your pick', 'Pack & label', 'Shipped', 'Receiving', 'Closed'] as const

/** Phase SLAs (spec §A3): amber (`warn`) / red (`late`), in ms. The card flags use hold.warn and pick.warn. */
export const FBA_PHASE_SLA = {
  draft: { warn: 3 * DAY, late: 7 * DAY },
  amazonPlans: { warn: 30 * 60_000, late: 2 * HOUR },
  pick: { warn: 24 * HOUR, late: 4 * HOUR },
  hold: { warn: 7 * DAY, late: 2 * DAY },
  shipped: { warn: 7 * DAY, late: 14 * DAY },
  receiving: { warn: 10 * DAY, late: 25 * DAY },
} as const

/** `FbaPlanView.card` — what one board card shows, from the plan list. */
export interface FbaPlanCard {
  lane: FbaLane
  /** The lane without its flags (equal to `lane` when nothing pulled it into Needs you). */
  homeLane: FbaLane
  /** Lifecycle phase 0–6 (`FBA_PHASES`); a FAILED / HELD / CANCELLED plan sits where it stopped. */
  phase: number
  /** When the plan entered its current step (ISO); null when unknown. */
  stepSince: string | null
  /** now − stepSince in ms at the read; null when unknown. */
  stepAgeMs: number | null
  units: number
  skus: number
  /** Σ boxes of the plan's shipments. */
  boxes: number
  /** From warehouse code → Amazon market code. */
  from: string | null
  to: string | null
  /** The shipments' fulfilment centres, first-seen order, no repeats. */
  fcs: string[]
  holdEndsAt: string | null
  amazonAhead: FbaAmazonAhead | null
  /** The earliest shipment Amazon showed shipped while Nexus had not marked it (ISO). */
  amazonShippedSeenAt: string | null
  receiving: { sent: number; received: number; missing: number; final: boolean; closedShort: boolean } | null
  /** WAITING_FOR_CHOICE only: the cheapest option (or the lone one) in the plan's currency. */
  cheapest: { total: number | null; perUnit: number | null; currency: string | null; options: number; expiresAt: string | null } | null
  /** Boxes with a tracking number (a shipped shipment counts every box) of all boxes; null when no boxes. */
  trackedBoxes: { tracked: number; total: number } | null
  /** FAILED: the failure sentence (or Amazon's first problem); an open plan with an ERROR at Amazon: which shipment. */
  failure: string | null
  /** CANCELLED only: 'amazon' when Amazon cancelled every shipment and no person cancelled; else 'you'. */
  cancelledBy: 'you' | 'amazon' | null
  flags: { amazonAhead: boolean; holdEnding: boolean; holdEnded: boolean; optionsEnding: boolean; amazonError: boolean }
}

const PERSON = new Set<string>(FBA_PERSON_STATUSES)
const JOB = new Set<string>(FBA_JOB_STATUSES)
const AMAZON_CANCELLED = new Set(['CANCELLED', 'DELETED'])

const msOf = (iso: string | null | undefined): number | null => {
  if (!iso) return null
  const ms = Date.parse(iso)
  return Number.isFinite(ms) ? ms : null
}
const isoOf = (ms: number | null): string | null => (ms === null ? null : new Date(ms).toISOString())
const minOf = (values: Array<number | null>): number | null => {
  const ok = values.filter((v): v is number => v !== null)
  return ok.length ? Math.min(...ok) : null
}
const maxOf = (values: Array<number | null>): number | null => {
  const ok = values.filter((v): v is number => v !== null)
  return ok.length ? Math.max(...ok) : null
}

/** Where the plan would sit with no flag. */
export function fbaHomeLane(status: FbaPlanStatus | string): FbaLane {
  if (PERSON.has(status)) return 'needs'
  if (JOB.has(status)) return 'working'
  if (status === 'SHIPPED') return 'way'
  if (status === 'AT_AMAZON') return 'receiving'
  return 'done'
}

/** Which phase (0–6) a plan is in. */
export function fbaPhaseOf(plan: Pick<FbaPlanView, 'status' | 'step' | 'confirmedAt' | 'steps'>): number {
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

/** When the plan last moved: the newest step time, else the plan's own times. */
function movedAt(plan: FbaPlanView): number | null {
  return maxOf([
    ...plan.steps.flatMap((s) => [msOf(s.finishedAt), msOf(s.startedAt)]),
    msOf(plan.confirmedAt), msOf(plan.cancelledAt), msOf(plan.createdAt),
  ])
}

/** When the plan entered its current step (ms). */
export function fbaStepSince(plan: FbaPlanView): number | null {
  const steps = plan.steps
  const lastFinished = (steps_: typeof steps) => maxOf(steps_.map((s) => msOf(s.finishedAt)))
  switch (plan.status) {
    case 'DRAFT': return msOf(plan.createdAt)
    case 'WAITING_FOR_CHOICE': return lastFinished(steps.filter((s) => s.step === 'QUOTE' || s.step === 'PLACE')) ?? movedAt(plan)
    case 'READY_TO_SHIP': return lastFinished(steps.filter((s) => s.step === 'LABELS')) ?? msOf(plan.confirmedAt) ?? movedAt(plan)
    case 'SHIPPED': return minOf(plan.shipments.map((s) => msOf(s.shippedAt))) ?? movedAt(plan)
    case 'AT_AMAZON':
      // The first receipt Amazon counted (`receivingSince`), never `amazonStatusAt`: the poll rewrites that on every read.
      return minOf(plan.shipments.map((s) => msOf(s.receivingSince))) ?? movedAt(plan)
    case 'FAILED': case 'HELD':
      return maxOf(steps.filter((s) => s.result === 'FAILED' || s.result === 'IN_PROGRESS' || s.result === null)
        .map((s) => msOf(s.finishedAt) ?? msOf(s.startedAt))) ?? movedAt(plan)
    default:
      if (JOB.has(plan.status)) return minOf(steps.filter((s) => s.finishedAt === null).map((s) => msOf(s.startedAt))) ?? movedAt(plan)
      return movedAt(plan)
  }
}

/** The board card of one plan view at `now` (ms). */
export function fbaPlanCard(plan: FbaPlanView, now: number): FbaPlanCard {
  const open = plan.status !== 'CLOSED' && plan.status !== 'CANCELLED'
  const hold = open ? msOf(plan.holdEndsAt) : null
  const holdLeft = hold === null ? null : hold - now
  const expires = plan.status === 'WAITING_FOR_CHOICE' ? msOf(plan.options?.expiresAt) : null
  const errorShipment = open ? plan.shipments.find((s) => (s.amazonStatus ?? '').toUpperCase() === 'ERROR') ?? null : null
  const flags = {
    amazonAhead: open && !!plan.amazonAhead,
    holdEnding: holdLeft !== null && holdLeft <= FBA_PHASE_SLA.hold.warn,
    holdEnded: holdLeft !== null && holdLeft <= 0,
    optionsEnding: expires !== null && expires - now <= FBA_PHASE_SLA.pick.warn,
    amazonError: errorShipment !== null,
  }
  const homeLane = fbaHomeLane(plan.status)
  const lane: FbaLane = flags.amazonAhead || flags.holdEnding || flags.optionsEnding || flags.amazonError ? 'needs' : homeLane
  const since = fbaStepSince(plan)

  const boxes = plan.shipments.reduce((n, s) => n + s.boxes.length, 0)
  const tracked = plan.shipments.reduce((n, s) => n + (s.shippedAt ? s.boxes.length : Math.min(s.boxes.length, s.tracking?.boxes.length ?? 0)), 0)

  let cheapest: FbaPlanCard['cheapest'] = null
  if (plan.status === 'WAITING_FOR_CHOICE' && plan.costs) {
    const options = plan.costs.options
    const pick = options.find((o) => o.cheapest) ?? (options.length === 1 ? options[0] : null)
    cheapest = {
      total: pick?.total ?? null, perUnit: pick?.perUnit ?? null, currency: plan.costs.currency, options: options.length,
      expiresAt: pick?.expiresAt ?? plan.options?.expiresAt ?? null,
    }
  }

  let failure: string | null = null
  if (plan.status === 'FAILED') failure = plan.message ?? plan.problems[0]?.message ?? null
  else if (errorShipment) failure = `Amazon reports an error on ${errorShipment.destinationFc || errorShipment.shipmentConfirmationId}.`

  let cancelledBy: FbaPlanCard['cancelledBy'] = null
  if (plan.status === 'CANCELLED') {
    const byAmazon = !plan.cancelledAt && plan.shipments.length > 0
      && plan.shipments.every((s) => AMAZON_CANCELLED.has((s.amazonStatus ?? s.status ?? '').toUpperCase()))
    cancelledBy = byAmazon ? 'amazon' : 'you'
  }

  const r = plan.receiving ?? null
  return {
    lane,
    homeLane,
    phase: fbaPhaseOf(plan),
    stepSince: isoOf(since),
    stepAgeMs: since === null ? null : Math.max(0, now - since),
    units: plan.units,
    skus: plan.skus,
    boxes,
    from: plan.from?.code ?? null,
    to: plan.market,
    fcs: [...new Set(plan.shipments.map((s) => s.destinationFc).filter(Boolean))],
    holdEndsAt: plan.holdEndsAt ?? null,
    amazonAhead: plan.amazonAhead ?? null,
    amazonShippedSeenAt: isoOf(minOf(plan.shipments.map((s) => msOf(s.amazonShippedSeenAt)))),
    receiving: r ? { sent: r.sent, received: r.received, missing: r.missing, final: r.final, closedShort: r.closedShort } : null,
    cheapest,
    trackedBoxes: boxes > 0 ? { tracked, total: boxes } : null,
    failure,
    cancelledBy,
    flags,
  }
}
