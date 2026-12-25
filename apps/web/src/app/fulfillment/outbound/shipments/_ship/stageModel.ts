/**
 * Outbound › Shipments, visual pass (P1 §3.5; boards O18–O21) — the pure words and parts of a row. No React.
 *
 *   stageSteps    the row's stage line (MilestoneTracker `compact`): Created · Packed · Label · Shipped · First scan ·
 *                 Delivered. The dot after the last done one carries the words: where the parcel is NOW ("To pick", "Packed",
 *                 "Label printed", "On the way"), never the name of the next step, and for how long ("3 h"); a stalled one is late with its age (no
 *                 pickup past 48 h since the label, no scan past 72 h since shipped), the same limits as the tab.
 *   problemView   the Exceptions Problem cell: a reason Pill and, for the two timed reasons, the age bar (full at 72 h).
 *   uploadPill    To channel: a dot Pill (Sent / Pending / Failed / On ship), the word in its name.
 *   costView      Label cost: "€9.85" and an "est." tag when the carrier has not sent the real cost.
 *   reasonSegments the Exceptions reason bar (pipeline `exceptions.byReason`); a part filters the tab (`reason=`).
 */
import type { MilestoneStep } from '@/design-system/components/MilestoneTracker'
import { durationWords, lateWords } from '../../../_lib/ageWords'
import { moneyWords } from '../../../_lib/money'
import { STATE_NAMES } from '../../_lib/outboundWords'
import type { ExceptionReason, ShipRow } from './shipmentsModel'

const HOUR = 3_600_000
export const NO_PICKUP_HOURS = 48
export const NO_SCAN_HOURS = 72

const STEPS = ['Created', 'Packed', 'Label', 'Shipped', 'First scan', 'Delivered'] as const

/** How many steps a status has reached (index of the last one done). */
const REACHED: Readonly<Record<string, number>> = {
  DRAFT: 0, READY_TO_PICK: 0, PICKED: 0, ON_HOLD: 0, PACKED: 1, LABEL_PRINTED: 2, SHIPPED: 3, IN_TRANSIT: 4, RETURNED: 4, DELIVERED: 5, CANCELLED: 2,
}
/** Where a parcel is, in the words of the strip above the list. */
const NOW_WORDS: Readonly<Record<string, string>> = {
  DRAFT: 'To pick', READY_TO_PICK: 'To pick', PICKED: 'To pack', ON_HOLD: 'On hold', PACKED: 'Packed, no label', LABEL_PRINTED: 'Label printed', SHIPPED: 'Shipped', IN_TRANSIT: 'On the way', RETURNED: 'Returned', CANCELLED: 'Cancelled',
}

const hoursBetween = (from: string | null | undefined, now: Date): number | null =>
  from ? Math.max(0, Math.floor((now.getTime() - new Date(from).getTime()) / HOUR)) : null

/** R-V2: "20 h" under 48 h, "3 d" from 48 h — the one Outbound age unit (_lib/ageWords). */
const hours = (h: number) => durationWords(h)

/** When the row reached its last done step (the current step's start). */
function stepStart(row: ShipRow, reached: number): string | null | undefined {
  switch (reached) {
    case 0: return row.createdAt
    case 1: return row.packedAt ?? row.createdAt
    case 2: return row.labelPrintedAt ?? row.packedAt
    case 3: return row.shippedAt ?? row.labelPrintedAt
    case 4: return row.lastTrackingAt ?? row.shippedAt
    default: return row.deliveredAt
  }
}

/** The row's stage line for MilestoneTracker `compact`. */
export function stageSteps(row: ShipRow, now: Date): MilestoneStep[] {
  const reached = REACHED[row.status] ?? 0
  const allDone = reached >= 5
  const cur = allDone ? -1 : reached + 1
  const h = hoursBetween(stepStart(row, reached), now)
  let late: string | null = null
  let since: string | null = h === null ? null : hours(h)
  if (row.status === 'RETURNED' || row.exceptionReason === 'RETURNED_TO_SENDER') late = 'Returned to sender'
  // The buyer was asked, or somebody holds it: that is why it stands still, not its age. Nothing is late.
  else if (row.wait && cur >= 0 && cur <= 3) since = row.wait.until ? `waits ${durationWords(Math.max(0, (new Date(row.wait.until).getTime() - now.getTime()) / HOUR))} more` : 'stands still'
  else if (cur === 3 && h !== null && h > NO_PICKUP_HOURS) late = lateWords(h)
  else if (cur === 4 && h !== null && h > NO_SCAN_HOURS) late = lateWords(h)
  if (allDone) {
    const trip = row.shippedAt && row.deliveredAt ? Math.max(0, (new Date(row.deliveredAt).getTime() - new Date(row.shippedAt).getTime()) / HOUR) : null
    since = trip === null ? null : durationWords(trip)
  }
  return STEPS.map((label, i) => ({
    id: label,
    // A state that Nexus does not know (api sendcloud-status.ts): it moves, and the timeline has the carrier's own words.
    label: i !== cur ? label : row.status === 'SHIPPED' && row.lastTrackingCode === 'MOVED_UNKNOWN' ? 'It moves' : NOW_WORDS[row.status] ?? label,
    state: allDone || i < cur ? 'done' : 'todo',
    current: i === cur || undefined,
    since: i === cur || (allDone && i === STEPS.length - 1) ? since : undefined,
    late: i === cur ? late : undefined,
  }))
}

/** The phone card's line ("Step 3 of 6 · label 51 h"): the stage line's words in one line, for the compact card. */
export function stageWords(steps: readonly MilestoneStep[]): string {
  const at = steps.findIndex((s) => s.current)
  if (at < 0) {
    const last = steps[steps.length - 1]
    return [last?.label, last?.since].filter(Boolean).join(' · ')
  }
  const s = steps[at]
  return [`Step ${at + 1} of ${steps.length}`, [s.label.toLowerCase(), typeof s.late === 'string' ? s.late : s.since].filter(Boolean).join(' ')].join(' · ')
}

export type PillTone = 'neutral' | 'info' | 'success' | 'warning' | 'danger'

const PROBLEM: Readonly<Record<ExceptionReason, { text: string; tone: PillTone }>> = {
  NO_PICKUP_48H: { text: 'No pickup', tone: 'warning' },
  NO_SCAN_72H: { text: 'No carrier scan', tone: 'warning' },
  DELIVERY_ATTEMPTED: { text: 'Delivery attempted', tone: 'warning' },
  RETURNED_TO_SENDER: { text: 'Returned to sender', tone: 'danger' },
  RETURNED: { text: 'Returned', tone: 'danger' },
  LABEL_STILL_PAID: { text: 'Cancelled, label paid', tone: 'danger' },
  LABEL_OUTDATED: { text: 'New address', tone: 'danger' },
  UPLOAD_FAILED: { text: 'Upload failed', tone: 'danger' },
  EXCEPTION: { text: 'Carrier exception', tone: 'danger' },
}

export interface ProblemView {
  text: string
  tone: PillTone
  /** The whole reason, in the Pill's title ("No pickup for 51 h · Label bought, not shipped"). */
  title: string
  /** The two timed reasons: since when (the age bar's start), the limit and its words; else null. */
  age: { since: string; hours: number; limit: number; title: string } | null
  /** Upload failed: the Tracking detail link's upload id. */
  uploadId: string | null
}

/** The Problem cell. `words` is the reason's whole sentence (exceptionWords: "No pickup for 51 h" + its sub). */
export function problemView(row: ShipRow, now: Date, words: { text: string; sub: string }): ProblemView {
  const reason = row.exceptionReason ?? 'EXCEPTION'
  const p = PROBLEM[reason]
  const title = [words.text, words.sub].filter(Boolean).join(' · ')
  const since = reason === 'NO_PICKUP_48H' ? row.labelPrintedAt ?? row.createdAt : reason === 'NO_SCAN_72H' ? row.lastTrackingAt ?? row.shippedAt : null
  const h = since ? hoursBetween(since, now) : null
  const limit = reason === 'NO_PICKUP_48H' ? NO_PICKUP_HOURS : NO_SCAN_HOURS
  return {
    text: p.text,
    tone: p.tone,
    title,
    age: since && h !== null ? { since, hours: h, limit, title: `${words.text} (limit ${limit} h)` } : null,
    uploadId: reason === 'UPLOAD_FAILED' ? row.trackingUpload?.id ?? null : null,
  }
}

/** To channel's Pill tone for the upload word (uploadWords). */
export function uploadPillTone(text: string): PillTone {
  return text === 'Sent' ? 'info' : text === 'Waiting' || text === 'Not sent' ? 'warning' : text === 'Failed' ? 'danger' : 'neutral'
}

/** Label cost: the amount, an "est." tag when estimated, the title ("Estimated" / "From the carrier" / "No cost stored"). */
export function costView(row: Pick<ShipRow, 'costCents' | 'currencyCode' | 'costSource'>): { money: string; est: boolean; title: string } {
  const cost = row.costCents != null && row.costCents > 0 ? row.costCents / 100 : null
  if (cost == null) return { money: '—', est: false, title: 'No cost stored' }
  const est = row.costSource === 'SENDCLOUD_ESTIMATE'
  return { money: moneyWords(cost, row.currencyCode ?? 'EUR'), est, title: est ? 'Estimated: the carrier has not sent the real cost yet' : 'From the carrier' }
}

/** The Exceptions reason bar's parts, in `exceptionReasonOf`'s order of interest; `reason=` words each part filters on. */
export const SHIP_REASONS = [
  { id: 'no_pickup', label: 'No pickup', tone: 'warn', api: ['NO_PICKUP_48H'] },
  { id: 'no_scan', label: STATE_NAMES.noCarrierScan, tone: 'seq-4', api: ['NO_SCAN_72H'] },
  { id: 'upload', label: 'Upload failed', tone: 'bad', api: ['UPLOAD_FAILED'] },
  { id: 'returned', label: 'Returned', tone: 'neutral', api: ['RETURNED', 'RETURNED_TO_SENDER'] },
  { id: 'attempted', label: 'Attempted', tone: 'seq-3', api: ['DELIVERY_ATTEMPTED'] },
  { id: 'label_paid', label: 'Cancelled, label paid', tone: 'bad', api: ['LABEL_STILL_PAID'] },
  { id: 'address', label: 'New address after the label', tone: 'warn', api: ['LABEL_OUTDATED'] },
  { id: 'carrier', label: 'Carrier exception', tone: 'seq-2', api: ['EXCEPTION'] },
] as const satisfies ReadonlyArray<{ id: string; label: string; tone: string; api: readonly ExceptionReason[] }>

export type ShipReason = (typeof SHIP_REASONS)[number]['id']

export const isShipReason = (v: string): v is ShipReason => SHIP_REASONS.some((r) => r.id === v)

/** The `reason=` words of a part ("RETURNED,RETURNED_TO_SENDER"). */
export function reasonApi(id: ShipReason): string {
  return SHIP_REASONS.find((r) => r.id === id)!.api.join(',')
}

/** The reason bar's parts from the pipeline read; null when the read has no split (an older API, or past its row cap). */
export function reasonSegments(byReason: Partial<Record<string, number>> | null | undefined) {
  if (!byReason) return null
  // The board's five parts; a carrier exception, a label of a cancelled order and a new address show only when there is one (Σ of the parts = the tab, always).
  return SHIP_REASONS.filter((r) => !['carrier', 'label_paid', 'address'].includes(r.id) || r.api.some((k) => (byReason[k] ?? 0) > 0)).map((r) => ({
    id: r.id,
    label: r.label,
    tone: r.tone,
    value: r.api.reduce((n, k) => n + (byReason[k] ?? 0), 0),
    heldReason: `No parcel with ${r.label.toLowerCase()}`,
  }))
}

/** The bar's words: "1 parcel · no pickup after 48 h, no scan after 72 h". */
export function reasonSummary(total: number): string {
  return `${total} ${total === 1 ? 'parcel' : 'parcels'} · no pickup after ${NO_PICKUP_HOURS} h, no scan after ${NO_SCAN_HOURS} h`
}
