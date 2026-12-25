/**
 * Outbound › Shipments — Exceptions and Trash (plan U6 PR 3; boards O20Exceptions, O21Trash, O22Conflicts). Pure: Node
 * tests import it; ExcTrashActions.tsx, useExcTrashSteps.tsx and ShipmentsScreen.tsx only draw what it returns.
 *
 *   Exceptions  row: the problem's button (No pickup → Mark shipped · Upload failed → Retry tracking · otherwise Track;
 *               a returned parcel → Open order) and the ⋯ menu: Void label… (label printed) · Retry tracking (a failed
 *               upload) · Release (held unless the parcel is on hold) · Contact customer… · Open the order · Open the return
 *               ticked: "Retry tracking (n)" · "Void labels (n)" — n counts only the ticked rows each verb takes
 *   Trash       row: Restore · ticked: "Restore n" · "Delete permanently" (typed DELETE), held while a ticked
 *               shipment has a label or left already (the server's guard refuses them too: 409 SHIPMENT_LABELLED)
 *
 * Every write's answer is one of the kinds printedModel uses: done · refused (a definite no, nothing changed) · unsure
 * (no answer, a gateway, a bare 500, the key layer: never "failed", the row waits for the next read). Words copied from
 * the boards.
 */
import { commandConflictMessage, keepsKey, type CommandConflict } from '@/lib/command-key'
import { webAddress } from '@/lib/web-address'
import { refusalBanner, unknownOutcome, type RefusalBody } from '../../_order/refusals'
import { CHANNEL_LABEL } from '../../_lib/outboundWords'
import { whenInSentence } from '../../../_lib/whenWords'
import { PRINTED_HELD, printedBulkHeld, type StepBanner } from './printedModel'
import { carrierWord, conflictWords, refusedIds, type ShipRow } from './shipmentsModel'

/** The most ids one bulk call takes (bulk-restore, bulk-hard-delete, bulk-release, tracking-uploads/retry). */
export const BULK_MAX = 200

const ref = (row: ShipRow) => row.order?.channelOrderId || 'this parcel'
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`

// ── Exceptions ───────────────────────────────────────────────────────────────────────────────────────────────────────

/** The board's row kinds: what the problem's own button does. */
export type ExcKind = 'nopickup' | 'upload' | 'returned' | 'labelpaid' | 'address' | 'track'

export function excKind(row: ShipRow): ExcKind {
  if (row.status === 'RETURNED' || row.exceptionReason === 'RETURNED' || row.exceptionReason === 'RETURNED_TO_SENDER') return 'returned'
  if (row.exceptionReason === 'LABEL_STILL_PAID') return 'labelpaid'
  if (row.exceptionReason === 'LABEL_OUTDATED') return 'address'
  if (row.exceptionReason === 'NO_PICKUP_48H') return 'nopickup'
  if (row.exceptionReason === 'UPLOAD_FAILED') return 'upload'
  return 'track'
}

/** The upload statuses a retry takes (apps/api tracking-upload-read RETRYABLE_STATUSES). */
const RETRYABLE = ['FAILED', 'DEAD_LETTER']

/** Void label…: a printed label (board canVoid), and the paid label of a cancelled order. */
export const canVoid = (row: ShipRow) => row.status === 'LABEL_PRINTED' || row.exceptionReason === 'LABEL_STILL_PAID'
/** Retry tracking: only where the newest tracking upload failed or stopped (board canRetry: To channel "Failed"). */
export const canRetry = (row: ShipRow) => !!row.trackingUpload?.id && RETRYABLE.includes(row.trackingUpload.status)
/**
 * A retry the upload job already queued (lead L8): the newest upload is PENDING (or being sent) after an error — the
 * channel refused a try and the job backs off and tries again by itself. Retry tracking takes only FAILED / DEAD_LETTER,
 * so the screen says what is true: "Retry queued", with the next try's time.
 */
export const retryQueued = (row: ShipRow) => {
  const u = row.trackingUpload
  return !!u?.id && (u.status === 'PENDING' || u.status === 'IN_FLIGHT') && !!(u.lastError || u.lastErrorCode)
}
/** Why Retry waits on a queued retry: when the job tries again (a past time is due: it goes with the next round). */
export function retryQueuedWords(row: ShipRow, now: number = Date.now()): string {
  const u = row.trackingUpload
  if (u?.status === 'IN_FLIGHT') return 'Nexus is sending it again now'
  const next = u?.nextAttemptAt ? Date.parse(u.nextAttemptAt) : NaN
  if (Number.isFinite(next) && next > now) return `Nexus tries again by itself: next try ${whenInSentence(next, { now })}`
  return 'Nexus tries again by itself: the retry is due and goes with the next upload round'
}
/** Release: only a parcel on hold. */
export const canRelease = (row: ShipRow) => row.status === 'ON_HOLD'
/** Open the return (opens Returns in Nexus): a parcel that came back (board isReturned). */
export const isReturned = (row: ShipRow) => excKind(row) === 'returned'

export const EXC_WORDS = {
  release: 'Release',
  releaseHeld: 'Only for held parcels',
  releaseDesc: 'Only for held parcels (Ship queue, On hold tab)',
  noRetry: 'This parcel has no failed tracking upload to send again',
  noTrackingPage: 'No tracking page is stored for this parcel',
  retryUnsure: 'Not sure the retry was queued: it waits for the next read',
  releaseUnsure: 'Not sure it was released: it waits for the next read',
  retryNone: 'No ticked parcel has a failed tracking upload',
  voidNone: 'No ticked parcel has a printed label',
  shipNone: 'No ticked parcel waits for its pickup',
  bulkMax: `Up to ${BULK_MAX} at a time: untick some`,
} as const

/** The problem's own button: its words, and why it is held (null = it runs). */
export function excMain(row: ShipRow, now: number = Date.now()): { label: string; held: string | null } | null {
  switch (excKind(row)) {
    case 'returned': return null
    case 'labelpaid':
    case 'address': return { label: 'Void label…', held: null }
    case 'nopickup': return { label: 'Mark shipped', held: null }
    case 'upload':
      if (canRetry(row)) return { label: 'Retry tracking', held: null }
      if (retryQueued(row)) return { label: 'Retry queued', held: retryQueuedWords(row, now) }
      return { label: 'Retry tracking', held: EXC_WORDS.noRetry }
    case 'track': return { label: 'Track', held: webAddress(row.trackingUrl) ? null : EXC_WORDS.noTrackingPage }
  }
}

/** "Opened the tracking page" — the board's notice after Track. */
export function trackWords(row: ShipRow, opened: boolean): StepBanner {
  if (!opened) return { tone: 'warning', title: 'The tracking page did not open', desc: 'The browser blocked the new tab: allow pop-ups for Nexus and try again.' }
  return { tone: 'success', title: 'Opened the tracking page', desc: [[carrierWord(row.carrierCode), row.serviceName].filter(Boolean).join(' '), row.trackingNumber].filter(Boolean).join(' · ') }
}

/**
 * The ticked rows' verbs on Exceptions: which rows each takes (the board's nRetry / nVoid), and why the button is held —
 * the person may not write (`held`), none of the ticked rows takes it, or the page's own reason for those rows (a step
 * running, a row not settled, an unconfirmed void) or over the cap (printedBulkHeld: 200 uploads, 50 labels).
 */
export function excBulk(ticked: readonly ShipRow[], blocked: Readonly<Record<string, string>>, running: boolean, held: string | null) {
  const retry = ticked.filter(canRetry)
  const voids = ticked.filter(canVoid)
  const ship = ticked.filter((row) => row.status === 'LABEL_PRINTED' && excKind(row) === 'nopickup')
  return {
    retry,
    void: voids,
    /** Printed, no pickup after 48 h: the carrier took them and nobody said so (06-19). */
    ship,
    shipHeld: ship.length === 0 ? EXC_WORDS.shipNone : held ?? printedBulkHeld(ship, blocked, running).ship,
    retryHeld: retry.length === 0 ? EXC_WORDS.retryNone : held ?? printedBulkHeld(retry, blocked, running).ship,
    voidHeld: voids.length === 0 ? EXC_WORDS.voidNone : held ?? printedBulkHeld(voids, blocked, running).void,
  }
}

/** tracking-uploads/retry's answer. */
export interface RetryAnswer { requeued: number; skipped: Array<{ id: string; reason: string }> }

const RETRY_SKIP_WORDS: Record<string, string> = {
  NOT_FOUND: 'not found',
  ALREADY_SENT: 'already sent',
  ALREADY_QUEUED: 'another upload of the parcel is already queued',
  CHANGED_MEANWHILE: 'the job took it meanwhile',
}
const skipWord = (reason: string) => RETRY_SKIP_WORDS[reason] ?? (reason.startsWith('NOT_RETRYABLE_') ? 'not failed or stopped' : reason)

export type RetryOutcome =
  | { kind: 'done'; banner: StepBanner }
  | { kind: 'refused'; banner: StepBanner; orderId?: string }
  | { kind: 'unsure'; banner: StepBanner }

/**
 * Retry tracking's answer (POST tracking-uploads/retry, keyed). `rows`: the parcels asked; `answered`: null when no answer
 * came. Queued again → the board's notice ("Retry queued for <order>" / "Retry queued"); nothing queued → why, per row;
 * the key layer or no answer → not sure (the key is kept: the same press cannot queue twice).
 */
export function retryAnswer(rows: readonly ShipRow[], answered: { status: number; body: (Partial<RetryAnswer> & { error?: string }) | null; conflict: CommandConflict | null } | null): RetryOutcome {
  const one = rows.length === 1 ? ref(rows[0]) : null
  const unsure: RetryOutcome = {
    kind: 'unsure',
    banner: { tone: 'warning', title: one ? `Not sure the retry for ${one} was queued` : 'Not sure the retry was queued', desc: 'The server did not say. Press Retry tracking again: it cannot be queued twice.' },
  }
  if (!answered) return unsure
  const { status, body, conflict } = answered
  if (conflict === 'running') return { kind: 'unsure', banner: { tone: 'warning', title: 'Still running', desc: commandConflictMessage(conflict, 'retry') } }
  if (keepsKey(status, body)) return unsure
  if (conflict) return { kind: 'refused', banner: { tone: 'warning', title: 'Not sent', desc: commandConflictMessage(conflict, 'retry') } }
  if (status < 200 || status >= 300 || !body) {
    return { kind: 'refused', banner: { tone: 'danger', title: 'The retry was not queued', desc: body?.error ?? `Nexus answered ${status}.` } }
  }
  const requeued = body.requeued ?? 0
  const skipped = (body.skipped ?? []).map((s) => skipWord(s.reason))
  const skippedLine = skipped.length ? ` Skipped ${skipped.length}: ${[...new Set(skipped)].join('; ')}.` : ''
  if (requeued === 0) return { kind: 'refused', banner: { tone: 'warning', title: 'No upload was queued again', desc: skipped.length ? skippedLine.trim() : 'Nothing was sent.' } }
  if (one) return { kind: 'done', banner: { tone: 'success', title: `Retry queued for ${one}`, desc: `The paced upload job sends it in the next minutes.${skippedLine}` } }
  return { kind: 'done', banner: { tone: 'success', title: 'Retry queued', desc: `${plural(requeued, 'tracking upload')} ${requeued === 1 ? 'goes' : 'go'} out with the paced job.${skippedLine}` } }
}

/** Release's answer (POST bulk-release; not keyed: a second press is skipped, never released twice). */
export function releaseAnswer(row: ShipRow, status: number | null, body: ({ released?: number; skipped?: number } & RefusalBody) | null): RetryOutcome {
  if (status != null && status >= 200 && status < 300 && body) {
    return (body.released ?? 0) > 0
      ? { kind: 'done', banner: { tone: 'success', title: `${ref(row)} released`, desc: 'It left the Ship queue’s On hold tab.' } }
      : { kind: 'refused', banner: { tone: 'warning', title: `${ref(row)} was not released`, desc: 'Nothing was released. Reload to see it as it is.' } }
  }
  if (unknownOutcome(status, body)) return { kind: 'unsure', banner: { tone: 'warning', title: `Not sure ${ref(row)} was released`, desc: 'The server did not say. Nexus reads the list again; releasing twice never changes it twice.' } }
  const b = refusalBanner(status ?? 0, body)
  return { kind: 'refused', banner: { tone: b.tone, title: b.title, desc: b.desc ?? '' } }
}

// ── Contact buyer: the chat of the order (orders/_window/MessagesTab) ───────────────────────────────────────────────

export const CONTACT_NO_ORDER = 'This parcel has no order to write about'

/**
 * The words the chat starts with, in English (the box beside them takes the buyer's language): a carrier delay for a carrier problem, and words true to the exception for the others
 * (lead ruling 12-11: a failed tracking upload is not "delayed with the carrier").
 */
export function contactDraft(row: ShipRow): string {
  const item = row.items[0]
  const what = item?.title || item?.sku
  const parcel = `your parcel for order ${ref(row)}${what ? ` (${what})` : ''}`
  const back = 'We will write again within one working day.'
  switch (excKind(row)) {
    case 'upload': {
      const where = CHANNEL_LABEL[row.order?.channel ?? ''] ?? 'the shop'
      const tracking = row.trackingNumber ? ` Its tracking number is ${row.trackingNumber}.` : ''
      return `Hello, ${parcel} has left our warehouse, but its tracking number did not reach ${where} yet. We are fixing that now.${tracking} Sorry for the trouble.`
    }
    case 'nopickup': return `Hello, ${parcel} is packed, but the carrier has not collected it yet. We are arranging the pickup now. ${back} Sorry for the wait.`
    // A RETURNED_TO_SENDER scan: on its way back, not arrived yet.
    case 'returned': return row.status === 'RETURNED'
      ? `Hello, ${parcel} came back to us. We are checking it now. ${back}`
      : `Hello, ${parcel} is on its way back to us: the carrier could not deliver it. We are checking it now. ${back}`
    case 'labelpaid': return `Hello, your order ${ref(row)} is cancelled, so we do not send the parcel.`
    case 'address': return `Hello, we saw your new address for order ${ref(row)}. We print a new label now, so ${what ? 'it' : 'the parcel'} goes to the new address.`
    case 'track': return `Hello, ${parcel} is delayed with the carrier. We are checking it now and will write again within one working day. Sorry for the wait.`
  }
}

// ── Trash ────────────────────────────────────────────────────────────────────────────────────────────────────────────

/** A shipment the server never erases: it has (or is buying) a label (apps/api binRefusalReason). */
export const hasLabel = (row: ShipRow) => !!(row.labelUrl || row.sendcloudParcelId || row.carrierShipmentId || row.labelAttemptId)

export const TRASH_HELD = {
  shipped: 'Not for shipped parcels: they stay for the records.',
  labelled: 'Not for shipments with a bought label: restore it and void the label first. Untick it to delete the others.',
} as const

/** Delete permanently, for the ticked rows: held while one has a label or left (the board's delReason), or over the cap. */
export function deleteHeld(ticked: readonly ShipRow[]): string | null {
  if (ticked.some((r) => r.shippedAt)) return TRASH_HELD.shipped
  if (ticked.some(hasLabel)) return TRASH_HELD.labelled
  return ticked.length > BULK_MAX ? EXC_WORDS.bulkMax : null
}

/** Restore n and Delete permanently, for the ticked rows: held reasons (null = free). */
export function trashBulkHeld(ticked: readonly ShipRow[], blocked: Readonly<Record<string, string>>, running: boolean, held: string | null, purgeHeld: string | null = null) {
  const base = running ? PRINTED_HELD.running : ticked.some((r) => blocked[r.id]) ? PRINTED_HELD.blocked : ticked.length > BULK_MAX ? EXC_WORDS.bulkMax : null
  return { restore: held ?? base, delete: held ?? purgeHeld ?? deleteHeld(ticked) ?? base }
}

export const DELETE_WORDS = {
  title: (n: number) => `Delete ${plural(n, 'shipment')} permanently?`,
  subtitle: 'This cannot be undone. Their audit history stays.',
  confirm: 'Delete permanently',
} as const

/** Where a restored shipment shows again: restore only clears the trash mark, its status stays (null = no one tab). */
const LABEL_TO_BUY = new Set(['DRAFT', 'READY_TO_PICK', 'PICKED', 'PACKED'])
export function restoredPlace(status: string): string | null {
  if (LABEL_TO_BUY.has(status)) return 'Label to buy'
  if (status === 'ON_HOLD') return 'the Ship queue’s On hold tab'
  if (status === 'LABEL_PRINTED') return 'Label printed'
  return null
}
function restoredWords(rows: readonly ShipRow[], one: boolean): string {
  const places = new Set(rows.map((r) => restoredPlace(r.status)))
  const place = places.size === 1 ? [...places][0] : null
  return place ? `${one ? 'It is' : 'They are'} back in ${place}.` : `${one ? 'It is' : 'They are'} out of the trash.`
}

/** What a restore or a delete did. `rows`: the shipments asked. */
export function trashAnswer(
  verb: 'restore' | 'delete',
  rows: readonly ShipRow[],
  status: number | null,
  body: ({ changed?: number; purged?: number; skipped?: number; shipments?: unknown[] } & RefusalBody) | null,
): RetryOutcome {
  const one = rows.length === 1 ? ref(rows[0]) : null
  if (status != null && status >= 200 && status < 300 && body) {
    const done = (verb === 'restore' ? body.changed : body.purged) ?? 0
    const skipped = body.skipped ?? 0
    const gone = skipped ? ` ${plural(skipped, 'was', 'were')} not in the trash any more.` : ''
    if (done === 0) return { kind: 'refused', banner: { tone: 'warning', title: verb === 'restore' ? 'Nothing was restored' : 'Nothing was deleted', desc: `${one ? 'It is' : 'They are'} not in the trash any more. Reload to see the list as it is.` } }
    if (verb === 'restore') {
      return { kind: 'done', banner: one && done === 1
        ? { tone: 'success', title: `${one} restored`, desc: restoredWords(rows, true) }
        : { tone: 'success', title: `${plural(done, 'shipment')} restored`, desc: `${restoredWords(rows, false)}${gone}` } }
    }
    return { kind: 'done', banner: { tone: 'success', title: `${plural(done, 'shipment')} deleted permanently`, desc: `Their audit history stays.${gone}` } }
  }
  if (unknownOutcome(status, body)) {
    return { kind: 'unsure', banner: { tone: 'warning', title: verb === 'restore' ? 'Not sure it was restored' : 'Not sure it was deleted', desc: 'The server did not say. Nexus reads the list again: check it before pressing again.' } }
  }
  // The 409 names the shipments it refused ({ id, orderId, … }): the words and the order link follow the first of them,
  // not the first row ticked.
  const first = (body?.shipments?.[0] ?? null) as { id?: string; orderId?: string } | null
  const hit = (first?.id && rows.find((r) => r.id === first.id)) || (first?.orderId && rows.find((r) => r.orderId === first.orderId)) || null
  const named = hit ? ref(hit) : one ?? rows[0]?.order?.channelOrderId ?? 'this shipment'
  const c = conflictWords(body?.code, named, body?.shipments?.length || rows.length, refusedIds(body?.shipments))
  if (c) return { kind: 'refused', banner: c, orderId: first?.orderId ?? hit?.orderId ?? undefined }
  const b = refusalBanner(status ?? 0, body)
  return { kind: 'refused', banner: { tone: b.tone, title: b.title, desc: b.desc ?? '' } }
}
