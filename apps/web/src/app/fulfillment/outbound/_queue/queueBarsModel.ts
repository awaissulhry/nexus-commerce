/**
 * Outbound › Ship queue — the Due bar and the Today bar (visual pass, P1 §3.1; boards O02 / O03 / O05, ruling V03).
 *
 *   dueSegments(answer)        the six ship-by parts of the tab on screen (counts.overdue … counts.unknown), the
 *                              StageBar share segments; a part with nothing is held with its reason
 *   dueSummary(answer, tab)    "12 ready · 2 late" (null before a read)
 *   dueEmptyWords(tab, filtered) "No orders to ship in this tab"; with a search or filter on, "No orders match …"
 *   todayFrom(body)            GET /fulfillment/outbound/today → the Today bar's numbers, or null (a read that fails
 *                              shows "—", never 0)
 *   todaySegments(t)           shipped / labelled / in progress / not started of the orders due today
 *   todayFullWords(t)          the sentence said (and the phone line's title)
 *   earnedAllClear(…)          the Ready tab is empty, nothing filters it, and parcels left today → the earned end
 *
 * Pure: no React, no fetch.
 */
import type { StageSegment } from '@/design-system/charts/stage-bar'
import type { ShipQueueTab, Urgency } from '../_lib/outboundParams'
import type { QueueAnswer, QueueCounts } from './queueModel'

/** The Due bar's parts, in ship-by order: the words on the chip, the tone, the count key. */
export const DUE_PARTS: readonly { id: Urgency; label: string; tone: StageSegment['tone']; key: keyof Omit<QueueCounts, 'byChannel' | 'tabs'>; none: string }[] = [
  { id: 'overdue', label: 'Overdue', tone: 'bad', key: 'overdue', none: 'No orders overdue' },
  { id: 'today', label: 'Today', tone: 'warn', key: 'today', none: 'No orders due today' },
  { id: 'tomorrow', label: 'Tomorrow', tone: 'seq-4', key: 'tomorrow', none: 'No orders due tomorrow' },
  { id: 'this-week', label: 'This week', tone: 'seq-3', key: 'thisWeek', none: 'No orders due this week' },
  { id: 'later', label: 'Later', tone: 'seq-2', key: 'later', none: 'No orders due later' },
  { id: 'unknown', label: 'No ship-by date', tone: 'neutral', key: 'unknown', none: 'No orders without a ship-by date' },
]

const TAB_NOUN: Record<ShipQueueTab, string> = { ready: 'ready', waiting: 'waiting', held: 'on hold', snoozed: 'snoozed', unpaid: 'not paid yet' }
const TAB_EMPTY: Record<ShipQueueTab, string> = { ready: 'to ship', waiting: 'waiting for stock', held: 'on hold', snoozed: 'snoozed', unpaid: 'waiting for their money' }

function countOf(counts: QueueCounts | undefined, key: keyof Omit<QueueCounts, 'byChannel' | 'tabs'>): number {
  const n = counts?.[key]
  return typeof n === 'number' && Number.isFinite(n) && n > 0 ? n : 0
}

/** The six parts of the tab on screen (the API counts within the tab, before the filters). */
export function dueSegments(answer: Pick<QueueAnswer, 'counts'> | null): StageSegment[] {
  return DUE_PARTS.map((p) => ({ id: p.id, label: p.label, tone: p.tone, value: countOf(answer?.counts, p.key), heldReason: p.none }))
}

/** The Due bar's head: the tab's orders and how many are late; null before a read. */
export function dueSummary(answer: Pick<QueueAnswer, 'counts'> | null, tab: ShipQueueTab): { total: number; noun: string; late: number } | null {
  if (!answer?.counts) return null
  const total = DUE_PARTS.reduce((sum, p) => sum + countOf(answer.counts, p.key), 0)
  return { total, noun: TAB_NOUN[tab], late: countOf(answer.counts, 'overdue') }
}

/** The Due bar with nothing in it. A search or filter that hides every order says so (fix batch V): never "no orders". */
export function dueEmptyWords(tab: ShipQueueTab, filtered = false): string {
  return filtered ? NO_MATCH : `No orders ${TAB_EMPTY[tab]} in this tab`
}

/** A search or filter hides every order of the tab. */
export const NO_MATCH = 'No orders match the search or filters'

// ── Today ──

export interface TodayView {
  shipped: number
  labelled: number
  inProgress: number
  notStarted: number
  /** Orders due today. */
  due: number
  /** Queue orders whose ship-by was before today. */
  lateBefore: number
  /** Parcels that left today (done.shipped): the earned end counts these. */
  shippedToday: number
}

const nat = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? Math.floor(v) : null)

/** GET /fulfillment/outbound/today → the bar's numbers; null when the answer is not the shape we know. */
export function todayFrom(body: unknown): TodayView | null {
  if (!body || typeof body !== 'object') return null
  const { due, done } = body as { due?: Record<string, unknown>; done?: Record<string, unknown> }
  if (!due || !done) return null
  const parts = [nat(due.shipped), nat(due.labelled), nat(due.inProgress), nat(due.noParcel), nat(due.total), nat(due.overdueOpen), nat(done.shipped)]
  if (parts.some((n) => n === null)) return null
  const [shipped, labelled, inProgress, notStarted, total, lateBefore, shippedToday] = parts as number[]
  return { shipped, labelled, inProgress, notStarted, due: Math.max(total, shipped + labelled + inProgress + notStarted), lateBefore, shippedToday }
}

export function todayToGo(t: TodayView): number {
  return t.inProgress + t.notStarted
}

export function todaySegments(t: TodayView): StageSegment[] {
  return [
    { id: 'shipped', label: 'Shipped', tone: 'good', value: t.shipped },
    { id: 'labelled', label: 'Labelled', tone: 'cat-1', value: t.labelled },
    { id: 'in-progress', label: 'In progress', tone: 'seq-2', value: t.inProgress },
    { id: 'not-started', label: 'Not started', tone: 'neutral', value: t.notStarted },
  ]
}

const lateWords = (n: number) => `${n} late from before`

/** The whole sentence: "Today: 2 shipped, 3 labelled, 7 to go of 12 due, 2 late from before" / "Nothing due today". */
export function todayFullWords(t: TodayView): string {
  const late = t.lateBefore > 0 ? `, ${lateWords(t.lateBefore)}` : ''
  if (t.due === 0) return `Nothing due today${late}`
  return `Today: ${t.shipped} shipped, ${t.labelled} labelled, ${todayToGo(t)} to go of ${t.due} due${late}`
}

export { lateWords as todayLateWords }

/** The earned end on the Ready tab (board O05): no rows, nothing filters them, and parcels left today. */
export function earnedAllClear(tab: ShipQueueTab, rows: number, filtered: boolean, today: TodayView | null): number | null {
  if (tab !== 'ready' || rows > 0 || filtered || !today || today.shippedToday <= 0) return null
  return today.shippedToday
}
