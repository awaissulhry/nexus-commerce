/**
 * Outbound › Shipments — Label printed, In transit and Delivered (plan U6 PR 2; boards O19LabelPrinted, O19bBulkResult,
 * O19cInTransit, O19dDelivered). Pure: Node tests import it.
 *
 *   Label printed  row: Mark shipped · Reprint (icon); no row menu (board O19 draws none)
 *                  ticked: Mark n shipped (asks, ≤ 200) · Print n labels again (one PDF) ·
 *                  Void labels (asks, ≤ 50) · Hold and Move to trash held: "Void the label first"
 *   In transit     row: Mark delivered (asks first; one parcel, the order with its last one)
 *   Delivered      row: Open (the order)
 *
 * Every write's answer is one of four kinds, as for the label buy:
 *   done        the server did it;
 *   refused     a definite no, nothing changed: the only kind "Retry failed" sends again;
 *   unsure      no known outcome (no answer, a gateway, VOID_STATE_UNKNOWN, a key conflict): never retried, the row
 *               waits for the next list read;
 *   moved       VOIDED_STATE_CHANGED: the carrier voided the label but the parcel changed meanwhile (money moved back):
 *               never retried, the key is kept (the server replays its stored answer), open the order.
 */
import { refusalBanner, unknownOutcome, type RefusalBody } from '../../_order/refusals'
import { commandConflictMessage, type CommandConflict } from '@/lib/command-key'
import { carrierWord, conflictWords, lineWords, type ConflictWords, type ShipRow } from './shipmentsModel'

/** The board's caps: bulk-mark-shipped takes 200 ids, a void run 50 labels. */
export const SHIP_MAX = 200
export const VOID_MAX = 50

export const PRINTED_HELD = {
  hold: 'A parcel with a label cannot be held. Void the label first.',
  trash: 'A parcel with a label never goes to the trash. Void the label first.',
  noLabel: 'This parcel has no label to open.',
  running: 'A step is running on the ticked parcels: wait for it to finish',
  blocked: 'A ticked parcel is being changed or waits for the next read: untick it or wait',
  shipMax: `Up to ${SHIP_MAX} parcels at a time: untick some`,
  voidMax: `Up to ${VOID_MAX} labels at a time: untick some`,
} as const

/** Why a row's own step is held: being changed now, or its last step is not settled until the next read. */
export const STEP_RUNNING = 'Working…'
export const SHIP_UNSURE = 'Not sure it was marked shipped: it waits for the next read'
export const DELIVER_UNSURE = 'Not sure it was marked delivered: it waits for the next read'
/**
 * A void with no known outcome. The row still shows its label, so a list read proves nothing: the mark stays (this tab's
 * session storage, VoidMark) until the row leaves Label printed or its label changes, and holds Void, Mark shipped and
 * Reprint (row, ticked, the s key) — a label that may be cancelled must never ship.
 */
export const VOID_UNSURE = 'Nexus is not sure the label was voided at the carrier. Check it at the carrier, then confirm what you found.'
export const VOID_MOVED = 'The label was voided at the carrier, but the parcel changed meanwhile: open the order'

/** A parcel whose void did not say (VOID_UNSURE), by id: its order, and the label it was about (voidKeyName). */
export interface VoidMark { ref: string; orderId: string | null; stamp: string }
export type VoidMarks = Readonly<Record<string, VoidMark>>

/**
 * The mark is only the instant hint; the API's `voidUnconfirmed` is the truth. A read drops the mark when it shows the
 * parcel with `voidUnconfirmed: false` (checked at the carrier, or never held), no longer LABEL_PRINTED (by its status:
 * Exceptions lists old LABEL_PRINTED parcels too), with ANOTHER label, or when a COMPLETE Label printed read lacks it.
 * Otherwise (same label still held, a filtered or partial read) it stays.
 */
export function settleVoidMarks(marks: VoidMarks, read: { tab: string; complete: boolean; rows: ReadonlyArray<Pick<ShipRow, 'id' | 'status' | 'trackingNumber' | 'labelUrl' | 'labelPrintedAt' | 'voidUnconfirmed'>> }): VoidMarks {
  const seen = new Map(read.rows.map((r) => [r.id, r]))
  const out: Record<string, VoidMark> = {}
  for (const [id, m] of Object.entries(marks)) {
    const r = seen.get(id)
    const gone = r
      ? r.voidUnconfirmed === false || r.status !== 'LABEL_PRINTED' || voidKeyName(r) !== m.stamp
      : read.tab === 'label_printed' && read.complete
    if (!gone) out[id] = m
  }
  return Object.keys(out).length === Object.keys(marks).length ? marks : out
}

/** The parcels held for an unconfirmed void: the API's flag on the rows read, and this tab's marks (until a read). */
export function voidHeldIds(rows: ReadonlyArray<Pick<ShipRow, 'id' | 'voidUnconfirmed'>>, marks: VoidMarks): string[] {
  return [...new Set([...rows.filter((r) => r.voidUnconfirmed).map((r) => r.id), ...Object.keys(marks)])]
}

/** "It was voided" / "It was not voided" (POST void-checked): what the answer means. */
export function voidCheckedAnswer(status: number | null, body: RefusalBody | null, orderRef: string, found: 'voided' | 'not-voided'): StepBanner & { clear: boolean } {
  if (status != null && status >= 200 && status < 300) {
    return found === 'voided'
      ? { tone: 'success', title: `Void recorded for ${orderRef}`, desc: 'The parcel is back in Label to buy. The carrier was not asked again.', clear: true }
      : { tone: 'success', title: `Label kept for ${orderRef}`, desc: 'Mark shipped and Void label work again.', clear: true }
  }
  if (body?.code === 'VOID_ALREADY_ANSWERED') return { tone: 'info', title: 'Someone else already answered for this label', desc: 'Nothing else was changed. The list shows the parcel as it is.', clear: true }
  if (body?.code === 'NO_UNCONFIRMED_VOID') return { tone: 'info', title: `${orderRef} no longer waits for a check`, desc: 'Someone answered already, or its label changed. The list shows it as it is.', clear: true }
  if (unknownOutcome(status, body)) return { tone: 'warning', title: 'Not sure your answer was saved', desc: 'The server did not say. Nexus reads the list again; the parcel stays held until it shows the answer.', clear: false }
  const b = refusalBanner(status ?? 0, body)
  return { tone: b.tone, title: b.title, desc: b.desc ?? '', clear: false }
}

export type StepKind = 'ship' | 'void'
export type StepOutcomeKind = 'done' | 'refused' | 'unsure' | 'moved'

export interface StepOutcome {
  id: string
  orderRef: string
  kind: StepOutcomeKind
  /** Why it was not done, in the API's words. */
  reason?: string
}

const ref = (row: ShipRow) => row.order?.channelOrderId || 'No order'

/** "402-… · XAVIA-GLV-RED-S × 1" — a confirm's line (Mark shipped). */
export function shipLine(row: ShipRow): string {
  return [ref(row), lineWords(row), row.askFirst].filter(Boolean).join(' · ')
}

/** "402-… · Sendcloud GLS Business Parcel 0-2 kg · GLS1" — a void confirm's line (the board's voidRows). */
export function voidLine(row: ShipRow): string {
  return [ref(row), [carrierWord(row.carrierCode), row.serviceName].filter(Boolean).join(' '), row.trackingNumber].filter(Boolean).join(' · ')
}

/** The key's subject: the parcel AND its label, so a new label on the same parcel never inherits an old void's key. */
export function voidKeyName(row: Pick<ShipRow, 'id' | 'trackingNumber' | 'labelUrl' | 'labelPrintedAt'>): string {
  return `void-label:${row.id}:${row.trackingNumber ?? row.labelUrl ?? row.labelPrintedAt ?? ''}`
}

/** A void answer that keeps its key: the outcome is unknown (lib/command-key) or money moved and the server stored it. */
export function voidKeepsKey(status: number | null, body: RefusalBody | null): boolean {
  return status == null || unknownOutcome(status, body) || body?.code === 'VOIDED_STATE_CHANGED'
}

export interface StepBanner { tone: 'success' | 'warning' | 'danger' | 'info'; title: string; desc: string; action?: ConflictWords['action'] }

export type StepAnswer =
  | { kind: 'done'; banner: StepBanner }
  | { kind: 'unsure'; reason: string; banner: StepBanner }
  | { kind: 'moved'; reason: string; banner: StepBanner }
  | { kind: 'refused'; reason: string; banner: StepBanner }

/** A refusal in the board's CONFLICTS words when it draws the code, else the order popup's words. */
function refused(status: number, body: RefusalBody | null, orderRef: string): StepAnswer {
  const c = conflictWords(body?.code, orderRef)
  if (c) return { kind: 'refused', reason: body?.error || c.title, banner: c }
  const b = refusalBanner(status, body)
  return { kind: 'refused', reason: body?.error || b.title, banner: { tone: b.tone, title: b.title, desc: b.desc ?? '' } }
}

/** The channels whose ship confirmation Nexus sends (apps/api tracking-upload.service TRACKING_UPLOAD_CHANNELS). */
export const TRACKING_UPLOAD_CHANNELS: readonly string[] = ['AMAZON', 'EBAY', 'SHOPIFY', 'ETSY']

/** What the tracking words need of a parcel: its carrier, its tracking number and its order's channel. */
export type TrackedParcel = Pick<ShipRow, 'carrierCode'> & { trackingNumber?: string | null; order?: { channel?: string | null } | null }

/** A MANUAL parcel whose Mark shipped queues an upload: it has a tracking number and its channel takes one. */
const manualUploads = (p: TrackedParcel) => !!p.trackingNumber && TRACKING_UPLOAD_CHANNELS.includes(p.order?.channel ?? '')

/**
 * Where a shipped parcel's tracking goes, and when (apps/api ship-shipment.service finishShip): a MANUAL carrier's upload
 * is queued when it is marked shipped — only with a tracking number, to a channel that takes uploads (as Claude's
 * confirm-shipment preview says); a Sendcloud parcel's goes with the carrier's first scan (the webhook); a Buy Shipping
 * label gave Amazon its tracking when it was bought. `where` = "Amazon IT".
 */
export function shipTrackingWords(p: TrackedParcel, where: string): string {
  if (p.carrierCode === 'MANUAL') {
    if (!p.trackingNumber) return 'No tracking number: nothing is uploaded to the channel.'
    if (!manualUploads(p)) return `Nexus does not upload tracking to ${where}: nothing is uploaded.`
    return `Its tracking goes to ${where} now.`
  }
  if (p.carrierCode === 'AMAZON_BUY_SHIPPING') return 'Amazon already has its tracking from the Buy Shipping label.'
  return `Its tracking goes to ${where} when the carrier first scans it.`
}

/** The same for several parcels (the bulk confirm and notice): one line naming only the carriers ticked. */
export function shipTrackingLine(rows: ReadonlyArray<TrackedParcel>): string {
  const manual = rows.filter((r) => r.carrierCode === 'MANUAL')
  const other = rows.some((r) => r.carrierCode !== 'MANUAL' && r.carrierCode !== 'AMAZON_BUY_SHIPPING')
  const parts = [
    manual.some(manualUploads) ? 'manual-carrier parcels with a tracking number send it to the channel now' : null,
    manual.some((r) => !manualUploads(r)) ? 'manual-carrier parcels without a tracking number (or on a channel Nexus does not upload to) upload nothing' : null,
    other ? 'carrier parcels send it at the carrier’s first scan' : null,
    rows.some((r) => r.carrierCode === 'AMAZON_BUY_SHIPPING') ? 'Buy Shipping labels gave Amazon their tracking already' : null,
  ].filter(Boolean) as string[]
  if (parts.length === 0) return 'Tracking goes to each channel.'
  const line = parts.length === 1 ? parts[0] : `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}`
  return `${line.charAt(0).toUpperCase()}${line.slice(1)}.`
}

/** One row's Mark shipped answer (POST /:id/mark-shipped). `where` = "Amazon IT". */
export function shipAnswer(status: number | null, body: RefusalBody | null, orderRef: string, where: string, parcel: TrackedParcel = { carrierCode: 'SENDCLOUD' }): StepAnswer {
  if (status != null && status >= 200 && status < 300) {
    return { kind: 'done', banner: { tone: 'success', title: `${orderRef} marked shipped`, desc: shipTrackingWords(parcel, where) } }
  }
  if (unknownOutcome(status, body)) {
    return { kind: 'unsure', reason: SHIP_UNSURE, banner: { tone: 'warning', title: `Not sure ${orderRef} was marked shipped`, desc: 'The server did not say. Nexus reads the list again; Mark shipped stays held until then. Marking it twice never ships it twice.' } }
  }
  return refused(status ?? 0, body, orderRef)
}

/**
 * One label's void answer (POST /:id/void-label, keyed). `resend`: this press re-sent the key of an attempt whose outcome
 * was not known. Then "the carrier refused" proves nothing — the first attempt may have cancelled the label, so the
 * carrier now refuses an already-cancelled one: it is Not sure, never Failed, never retried.
 */
export function voidAnswer(status: number | null, body: RefusalBody | null, orderRef: string, opts: { resend?: boolean } = {}): StepAnswer {
  if (status != null && status >= 200 && status < 300) {
    return { kind: 'done', banner: { tone: 'success', title: `Label voided for ${orderRef}`, desc: 'The parcel is back in Label to buy. Refunds follow the carrier’s own rules.' } }
  }
  if (body?.code === 'VOIDED_STATE_CHANGED') {
    return {
      kind: 'moved',
      reason: VOID_MOVED,
      banner: { tone: 'danger', title: `The label for ${orderRef} was voided, but the parcel changed meanwhile`, desc: `${body.error ?? 'The carrier cancelled the label; the parcel did not record it.'} Open the order and check the parcel with the carrier before anything else.`, action: { label: 'Open the order', kind: 'order' } },
    }
  }
  // VOID_UNCONFIRMED: an earlier void of this label has no known outcome (another tab, the order popup, a teammate).
  if (unknownOutcome(status, body) || body?.code === 'VOID_UNCONFIRMED' || (opts.resend && body?.code === 'CARRIER_REFUSED')) {
    const b = refusalBanner(status ?? 502, body)
    return {
      kind: 'unsure',
      reason: VOID_UNSURE,
      banner: { tone: 'warning', title: body?.code === 'VOID_STATE_UNKNOWN' ? b.title : `Not sure the label for ${orderRef} was voided`, desc: VOID_UNSURE, action: { label: 'Open the order', kind: 'order' } },
    }
  }
  return refused(status ?? 0, body, orderRef)
}

/**
 * Bulk Mark shipped (POST bulk-mark-shipped): the answer names only the refused ids. Every other id shipped, or had
 * left already (skipped): both are in transit now. No answer (or a gateway) → every id unsure; a definite refusal of the
 * whole call (400, 403…) → every id refused with its words.
 */
export function bulkShipOutcomes(
  rows: readonly ShipRow[],
  status: number | null,
  body: { refused?: Array<{ id: string; error: string }>; error?: string; code?: string } | null,
  conflict: CommandConflict | null = null,
): StepOutcome[] {
  // The key layer answered, not the step: still running = it may finish (Not sure); reused = it never ran (Failed, Retry).
  if (conflict === 'running') return rows.map((r) => ({ id: r.id, orderRef: ref(r), kind: 'unsure', reason: commandConflictMessage(conflict, 'mark shipped') }))
  if (conflict) return rows.map((r) => ({ id: r.id, orderRef: ref(r), kind: 'refused', reason: commandConflictMessage(conflict, 'mark shipped') }))
  if (status != null && status >= 200 && status < 300 && body) {
    const no = new Map((body.refused ?? []).map((r) => [r.id, r.error]))
    // A parcel held for an unconfirmed void is not a failure to retry: Not sure, with the words.
    return rows.map((r) => (no.get(r.id) === VOID_UNSURE ? { id: r.id, orderRef: ref(r), kind: 'unsure', reason: VOID_UNSURE }
      : no.has(r.id) ? { id: r.id, orderRef: ref(r), kind: 'refused', reason: no.get(r.id) } : { id: r.id, orderRef: ref(r), kind: 'done' }))
  }
  if (unknownOutcome(status, body)) return rows.map((r) => ({ id: r.id, orderRef: ref(r), kind: 'unsure', reason: 'The server did not answer: it may have been marked shipped' }))
  return rows.map((r) => ({ id: r.id, orderRef: ref(r), kind: 'refused', reason: body?.error || `Nexus answered ${status}` }))
}

/** One void of a run, as an outcome. */
export function voidOutcome(row: ShipRow, a: StepAnswer): StepOutcome {
  return { id: row.id, orderRef: ref(row), kind: a.kind, reason: a.kind === 'done' ? undefined : a.kind === 'refused' ? a.reason : a.banner.title }
}

const TAG: Record<StepKind, Record<StepOutcomeKind, { tone: 'success' | 'danger' | 'warning'; text: string }>> = {
  ship: { done: { tone: 'success', text: 'Shipped' }, refused: { tone: 'danger', text: 'Failed' }, unsure: { tone: 'warning', text: 'Not sure' }, moved: { tone: 'warning', text: 'Not sure' } },
  void: { done: { tone: 'success', text: 'Voided' }, refused: { tone: 'danger', text: 'Failed' }, unsure: { tone: 'warning', text: 'Not sure' }, moved: { tone: 'warning', text: 'Voided, not recorded' } },
}

export interface StepResultWords {
  title: string
  subtitle: string
  rows: ReadonlyArray<{ id: string; label: string; tag: { tone: 'success' | 'danger' | 'warning'; text: string }; reason?: string }>
  aside: string
  /** "Retry failed (n)" — the definite refusals only; null when there are none. */
  retryLabel: string | null
  retryIds: string[]
}

const parcels = (n: number) => (n === 1 ? 'parcel' : 'parcels')
const labels = (n: number) => (n === 1 ? 'label' : 'labels')

/** The result of a bulk Mark shipped or Void (O19b's frame): "x of n …", why the rest did not, Retry for definite refusals. */
export function stepResultWords(kind: StepKind, outcomes: readonly StepOutcome[]): StepResultWords {
  const by = (k: StepOutcomeKind) => outcomes.filter((o) => o.kind === k)
  const done = by('done').length
  const failed = by('refused')
  const unsure = by('unsure').length
  const moved = by('moved').length
  const n = outcomes.length
  const title = kind === 'ship' ? `${done} of ${n} ${parcels(n)} marked shipped` : `${done} of ${n} ${labels(n)} voided`
  const parts = [
    failed.length ? (kind === 'ship' ? `${failed.length} not marked: nothing changed for ${failed.length === 1 ? 'it' : 'them'}.` : `${failed.length} not voided: ${failed.length === 1 ? 'its label is' : 'their labels are'} kept.`) : null,
    unsure ? `${unsure} did not answer: ${unsure === 1 ? 'it waits' : 'they wait'} for the next read before anything else.` : null,
    moved ? `${moved} voided at the carrier but not recorded on ${moved === 1 ? 'its parcel' : 'their parcels'}: open the order before anything else.` : null,
  ].filter(Boolean)
  const subtitle = parts.length ? parts.join(' ') : kind === 'ship' ? 'They moved to In transit. Tracking goes to each channel.' : 'The parcels are back in Label to buy. Refunds follow the carrier’s own rules.'
  return {
    title,
    subtitle,
    rows: outcomes.map((o) => ({ id: o.id, label: o.orderRef, tag: TAG[kind][o.kind], reason: o.reason })),
    aside: kind === 'ship' ? 'Parcels marked shipped are in In transit.' : 'Voided parcels are in Label to buy, ready for a new label.',
    retryLabel: failed.length ? `Retry failed (${failed.length})` : null,
    retryIds: failed.map((o) => o.id),
  }
}

/** The ticked rows' bulk buttons on Label printed: held reasons (null = free). */
export function printedBulkHeld(ticked: readonly ShipRow[], blocked: Readonly<Record<string, string>>, running: boolean) {
  // A ticked label that may be cancelled holds everything, in its own words.
  const base = running ? PRINTED_HELD.running
    : ticked.some((r) => blocked[r.id] === VOID_UNSURE) ? VOID_UNSURE
      : ticked.some((r) => blocked[r.id]) ? PRINTED_HELD.blocked : null
  return {
    ship: base ?? (ticked.length > SHIP_MAX ? PRINTED_HELD.shipMax : null),
    void: base ?? (ticked.length > VOID_MAX ? PRINTED_HELD.voidMax : null),
    reprint: base ?? (ticked.some((r) => !r.labelUrl) ? 'A ticked parcel has no label to open: untick it' : null),
  }
}

/** Reprint of n labels: honest about the browser's pop-up limit. */
export function reprintWords(asked: number, opened: number, failed: number): StepBanner {
  if (opened === asked) {
    return asked === 1
      ? { tone: 'success', title: 'Label opened', desc: 'It opens in a new tab to print. No new label is bought.' }
      : { tone: 'success', title: `${opened} labels opened`, desc: 'All in one PDF. No new label is bought.' }
  }
  const blocked = asked - opened - failed
  return {
    tone: 'warning',
    title: `${opened} of ${asked} ${labels(asked)} opened`,
    desc: [
      blocked > 0 ? 'The browser blocked the new tab: allow pop-ups for Nexus and press Reprint again.' : null,
      failed > 0 ? `${failed} ${failed === 1 ? 'label' : 'labels'} could not be read: open ${failed === 1 ? 'its order' : 'their orders'}.` : null,
      'No new label is bought.',
    ].filter(Boolean).join(' '),
  }
}

/** The row's Reprint answer: the stored label's address, or why there is none. */
export function reprintUrl(status: number | null, body: { labelUrl?: string | null } | null): string | null {
  return status != null && status >= 200 && status < 300 && body?.labelUrl ? body.labelUrl : null
}

// ── In transit: Mark delivered (POST /:id/mark-delivered) ────────────────────────────────────────────────────────────

/** Asked before, as on the order page: nothing takes "delivered" back, and the review rules of the business count from that day. */
export function deliverAsk(row: ShipRow) {
  return {
    level: 'confirm' as const,
    title: 'Did the buyer get this parcel?',
    confirmLabel: 'Yes, delivered',
    consequences: [
      `${[ref(row), lineWords(row)].filter(Boolean).join(' · ')}: marked delivered today. You cannot take it back.`,
      row.carrierCode === 'MANUAL' ? 'Your own courier tells Nexus nothing: look at their page first.' : 'The carrier tells Nexus by itself when a parcel arrives: press this only when it did not.',
      'With its last parcel the whole order is delivered, as by the button in the order. Your review rules count from that day.',
      'No message goes to the buyer now.',
    ],
  }
}

export function deliverAnswer(status: number | null, body: (RefusalBody & { orderDelivered?: boolean }) | null, orderRef: string): StepAnswer {
  if (status != null && status >= 200 && status < 300) {
    return { kind: 'done', banner: { tone: 'success', title: `${orderRef}: the parcel is delivered`, desc: body?.orderDelivered ? 'It was the last one: the order is delivered too.' : 'It moved to Delivered.' } }
  }
  if (unknownOutcome(status, body)) {
    return { kind: 'unsure', reason: DELIVER_UNSURE, banner: { tone: 'warning', title: `Not sure the parcel of ${orderRef} was marked delivered`, desc: 'The server did not say. Nexus reads the list again. Marking it twice changes nothing.' } }
  }
  return refused(status ?? 0, body, orderRef)
}
