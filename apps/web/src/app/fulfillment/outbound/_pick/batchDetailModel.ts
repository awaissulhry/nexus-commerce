/**
 * Outbound › Pick lists › one batch (`?batch=<id>`) and "Batches by order shape" — the pure logic (plan U4; boards
 * O13Batch, O13BatchPhone, O13bAutoGroup, O14EmptyCap O-14e). No React: the tests import it in Node.
 *
 * The batch read (`GET pick-batches/:id`) answers the batch and its shipments as the pick list reads them (`orders`). The
 * Pile tab is the same walk list as To pick (`pickLines` over those shipments: one row per bin · SKU, units summed, bin
 * order); Per order is the shipments one by one. Its ticks are a walking aid on this screen only (nothing stores them),
 * and like To pick's they are kept by the row AND what it held (`lineStamp`): a re-read that changes a row drops its tick.
 *
 * Writes: PATCH `{ version }` (picker, mode, Start picking) · Mark picked · take out · cancel (keyed). Every answer is read
 * by `writeOutcome`: done · stale (409 STALE_VERSION / WRONG_STATUS: "This batch changed since you opened it") · unsure
 * (no answer, 502/503/504, a bare 500, still running: "not sure", the key stays) · refused (a real refusal).
 *
 * By order shape (O13b): the free To pick shipments of one warehouse split by their lines — one line each → Pick to pile
 * ("labels first"), several → Pick by order; Create makes one batch per ticked group (POST pick-batches each).
 */

import { OPEN_PICK_BATCH_STATUSES, PICKABLE_SHIPMENT_STATUSES, type PickBatchStatus } from '@nexus/shared/pick-batch'
import { commandConflict, commandConflictMessage, keepsKey } from '@/lib/command-key'
import { needsPermission } from '../../_lib/heldWords'
import { splitAsks, type AskRow } from '../_lib/askFirst'
import { channelWords } from '../_lib/outboundWords'
import { shipmentStatusWords } from '../_lib/statusWords'
import type { StatusTone } from '../../_ui/statusTone'
import { WAREHOUSE_GONE_HELD, batchModeWords, batchStatusTag, pickerChoices, type BatchWarehouse, type PickBatchRow, type PickerChoice } from './batchModel'
import { itemWords, pickLines, shipmentWord, type PickLine, type PickListAnswer, type PickShipment } from './pickModel'
import { asSentence } from '../../_lib/sentence'

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`

// ── The address ──────────────────────────────────────────────────────────────────────────────────────────────────

/** The batch on show (`?batch=<id>`), or null. */
export function parseBatchParam(search: string): string | null {
  const id = new URLSearchParams(search.startsWith('?') ? search.slice(1) : search).get('batch')?.trim()
  return id || null
}

/** The query with the batch on show (null = closed); every other key stays. Returns the query without '?'. */
export function withBatch(search: string, id: string | null): string {
  const q = new URLSearchParams(search.startsWith('?') ? search.slice(1) : search)
  q.delete('batch')
  if (id) q.set('batch', id)
  return q.toString()
}

// ── The read ─────────────────────────────────────────────────────────────────────────────────────────────────────

/** A shipment of the batch read: the pick list's row, plus whether it is on hold now (Mark picked skips it: HELD). */
export type BatchShipment = PickShipment & { held?: boolean; heldReason?: string | null }

export interface BatchDetailAnswer {
  batch: PickBatchRow
  /** Its shipments as the pick list reads them (binned ones left out), each with held + heldReason. */
  orders: BatchShipment[]
}

/** OPEN / PICKING: the batch can still change. */
export function isLiveBatch(status: PickBatchStatus | string): boolean {
  return (OPEN_PICK_BATCH_STATUSES as readonly string[]).includes(status)
}

/** A shipment Mark picked moves (and that can be taken out): not picked yet. */
export function isPickable(s: Pick<PickShipment, 'status'>): boolean {
  return (PICKABLE_SHIPMENT_STATUSES as readonly string[]).includes(s.status)
}

/**
 * In the walk: while the batch is live, only what is still to pick — not picked yet and not on hold (Mark picked skips a
 * held one, so the sheet never sends the picker to it). A closed batch keeps every shipment it had, as a record.
 */
function inWalk(batch: Pick<PickBatchRow, 'status'>, s: BatchShipment): boolean {
  return !isLiveBatch(batch.status) || (isPickable(s) && s.held !== true)
}

/** The Pile tab: the batch's shipments still to pick as one walk list (the To pick builder). */
export function pileLines(answer: BatchDetailAnswer | null): PickLine[] {
  if (!answer) return []
  const { batch } = answer
  const orders = answer.orders.filter((s) => inWalk(batch, s))
  return pickLines([{ warehouseId: batch.warehouseId, code: batch.warehouse?.code ?? '', name: batch.warehouse?.name ?? '', shipmentCount: orders.length, shipments: orders }])
}

const unitsOf = (s: BatchShipment) => s.items.reduce((u, i) => u + i.quantity, 0)

/**
 * What a live batch's walk leaves out, said apart (under the Pile and on the printed sheet): "3 units on hold and 1 unit
 * already picked are not in this walk." Null when nothing is left out.
 */
export function pileApartWords(answer: BatchDetailAnswer | null): string | null {
  if (!answer || !isLiveBatch(answer.batch.status)) return null
  const held = heldOrders(answer.orders).reduce((u, s) => u + unitsOf(s), 0)
  const done = answer.orders.filter((s) => !isPickable(s)).reduce((u, s) => u + unitsOf(s), 0)
  const parts = [held > 0 ? `${plural(held, 'unit', 'units')} on hold` : null, done > 0 ? `${plural(done, 'unit', 'units')} already picked` : null].filter(Boolean)
  if (parts.length === 0) return null
  return `${parts.join(' and ')} ${held + done === 1 ? 'is' : 'are'} not in this walk.`
}

export const BATCH_EDIT_PERMISSION = needsPermission('Adjust inventory', 'change a pick batch')

export type BatchView = 'pile' | 'order'

/** The tab the batch opens on: its saved mode. */
export function viewOfMode(mode: string): BatchView {
  return mode === 'ORDER' ? 'order' : 'pile'
}

/** What choosing a tab does: save it as the mode, only show it (cannot save, or nothing to save), or nothing (a write runs). */
export function modeChoice(o: { live: boolean; canAdjust: boolean; busy: string | null; saved: BatchView; next: BatchView }): 'save' | 'show' | 'held' {
  if (!o.live || !o.canAdjust || o.next === o.saved) return 'show'
  return o.busy ? 'held' : 'save'
}

const MODE_OF_VIEW = { pile: 'PILE', order: 'ORDER' } as const
const STOCK_NOTE = 'Stock never moves here: it leaves at Mark shipped.'

/** The note beside the picker: it never says the tab is saved when it is not. */
export function modeNote(o: { live: boolean; canAdjust: boolean; saved: BatchView; shown: BatchView; saving: boolean }): string {
  if (!o.live) return STOCK_NOTE
  const saved = batchModeWords(MODE_OF_VIEW[o.saved])
  if (!o.canAdjust) return `The batch's mode is ${saved}; the tabs only change what you see. ${BATCH_EDIT_PERMISSION}`
  if (o.shown !== o.saved) {
    return o.saving ? `Saving ${batchModeWords(MODE_OF_VIEW[o.shown])} as the batch's mode…`
      : `Not saved: the batch's mode is still ${saved}. Choose the tab again to save it.`
  }
  return `The tab you choose is saved as the batch's mode. ${STOCK_NOTE}`
}

export interface BatchHead {
  /** "Batch PL-0912" */
  title: string
  /** "IT-MAIN · Pick to pile · 4 shipments · 6 units" */
  subtitle: string
  status: { label: string; tone: StatusTone }
  live: boolean
  open: boolean
  /** The shipments not picked yet. */
  pickable: number
  /** Of those, the ones on hold: Mark picked skips them. */
  held: number
  /** The shipments Mark picked would move (not picked yet, not on hold). */
  movable: number
  /** The phone header: "Pick to pile · Marco R." */
  phoneTitle: string
  /** The desktop header as Pills (visual pass, board O13): warehouse, mode, "3 shipments · 4 units", "1 on hold". */
  pills: { warehouse: string | null; mode: string; size: string }
}

export function batchHead(answer: BatchDetailAnswer): BatchHead {
  const { batch, orders } = answer
  const units = orders.reduce((a, s) => a + s.items.reduce((u, i) => u + i.quantity, 0), 0)
  const pickable = orders.filter(isPickable).length
  const held = heldOrders(orders).length
  return {
    title: `Batch ${batch.code}`,
    subtitle: [batch.warehouse?.code, batchModeWords(batch.mode), shipmentWord(orders.length), plural(units, 'unit', 'units'), held > 0 ? `${held} on hold` : null].filter(Boolean).join(' · '),
    status: batchStatusTag(batch.status),
    live: isLiveBatch(batch.status),
    open: batch.status === 'OPEN',
    pickable,
    held,
    movable: pickable - held,
    phoneTitle: `${batchModeWords(batch.mode)} · ${batch.assignedToName?.trim() || 'Nobody yet'}`,
    pills: { warehouse: batch.warehouse?.code ?? null, mode: batchModeWords(batch.mode), size: `${shipmentWord(orders.length)} · ${plural(units, 'unit', 'units')}` },
  }
}

/** How many parcels of a picked batch can get a bought label now: picked or packed, not on hold, not our own courier's. */
export const labelsToBuy = (answer: BatchDetailAnswer): number =>
  answer.batch.status === 'PICKED' ? answer.orders.filter((o) => (o.status === 'PICKED' || o.status === 'PACKED') && !o.held && o.carrierCode !== 'MANUAL').length : 0
export const buyLabelsWords = (n: number): string => `Buy ${n === 1 ? 'the label' : `${n} labels`}…`

/** The done banner: "This batch is picked. Its shipments wait on Pack." (null while the batch is live). */
export function doneWords(status: PickBatchStatus | string): string | null {
  if (status === 'PICKED') return 'This batch is picked. Its shipments wait on Pack.'
  if (status === 'CANCELLED') return 'This batch was cancelled. Its shipments went back to To pick.'
  return null
}

/** "Mark 4 shipments picked" (board O13: the shipments it would move). */
export function markBatchLabel(pickable: number): string {
  return `Mark ${shipmentWord(pickable)} picked`
}

export const NOTHING_TO_MARK = 'No shipment in this batch is left to pick'

export const ALL_HELD = 'Every shipment left in this batch is on hold: release it in Ship queue › On hold first'

/** Why Mark picked is held, or undefined: no permission, a write running, nothing left, everything left on hold. */
export function markHeldWords(opts: { canAdjust: boolean; busy: string | null }, head: Pick<BatchHead, 'pickable' | 'movable'>): string | undefined {
  return batchWriteHeld(opts) ?? (head.pickable === 0 ? NOTHING_TO_MARK : head.movable === 0 ? ALL_HELD : undefined)
}

// ── On hold ──────────────────────────────────────────────────────────────────────────────────────────────────────

/** The shipments on hold now that Mark picked would otherwise move (it skips them: HELD). */
export function heldOrders(orders: readonly BatchShipment[]): BatchShipment[] {
  return orders.filter((o) => o.held === true && isPickable(o))
}

/** "Hold note: address check" / "No hold note." */
export function holdNote(o: Pick<BatchShipment, 'heldReason'>): string {
  const reason = o.heldReason?.trim()
  return reason ? `Hold note: ${reason}` : 'No hold note.'
}

/** The batch's warning while some of its shipments are on hold (every view, the phone too), or null. */
export function heldBanner(orders: readonly BatchShipment[]): { title: string; lines: string[] } | null {
  const held = heldOrders(orders)
  if (held.length === 0) return null
  return {
    title: `${shipmentWord(held.length)} on hold: Mark picked skips ${held.length === 1 ? 'it' : 'them'}`,
    lines: [...held.map((o) => `${o.orderRef} — ${holdNote(o)}`), 'Release a hold in Ship queue › On hold; the shipment stays in this batch.'],
  }
}

/** Why a write of the batch is held, or undefined: no permission, a write running, nothing left to move. */
export function batchWriteHeld(opts: { canAdjust: boolean; busy: string | null }, nothingLeft?: boolean): string | undefined {
  if (!opts.canAdjust) return BATCH_EDIT_PERMISSION
  if (opts.busy) return opts.busy
  if (nothingLeft) return NOTHING_TO_MARK
  return undefined
}

/** The Pile footer: "2 of 5 rows ticked on this screen (ticks are a walking aid, not saved)". */
export function pileTickWords(ticked: number, rows: number): string {
  return `${ticked} of ${rows} rows ticked on this screen (ticks are a walking aid, not saved)`
}

/** "Amazon IT · Giulia Ferri · 2 units" — a shipment card's line under its order number. */
export function orderCardWords(s: PickShipment): string {
  const units = s.items.reduce((a, i) => a + i.quantity, 0)
  return [s.orderChannel ? channelWords(s.orderChannel, s.marketplace) : null, s.customerName, plural(units, 'unit', 'units')].filter(Boolean).join(' · ')
}

// ── Cancel (asks first) ──────────────────────────────────────────────────────────────────────────────────────────

export interface CancelWords { title: string; subtitle: string; lines: string[]; aside: string }

export function cancelWords(answer: BatchDetailAnswer): CancelWords {
  const { batch, orders } = answer
  const back = orders.filter(isPickable).length
  const done = orders.length - back
  return {
    title: `Cancel batch ${batch.code}?`,
    subtitle: done === 0
      ? `Its ${shipmentWord(back)} go back to To pick. Nothing is picked or moved.`
      : `Its ${shipmentWord(back)} not picked yet go back to To pick; ${done === 1 ? 'the picked one stays' : `the ${done} picked stay`} picked. Nothing is moved.`,
    lines: orders.map((s) => [s.orderRef, s.orderChannel ? channelWords(s.orderChannel, s.marketplace) : null, s.held && isPickable(s) ? 'On hold' : null].filter(Boolean).join(' · ')),
    aside: 'A cancelled batch stays in the list as Cancelled. Its shipments can join a new batch.',
  }
}

/** The toast after a cancel: "PL-0912 cancelled · 4 shipments back on To pick". */
export function cancelledWords(code: string, freed: number): string {
  return `${code} cancelled · ${shipmentWord(freed)} back on To pick`
}

// ── Mark batch picked: the question ──

/** Orders of the batch that a person must look at first, among those that Mark picked would move; `rest`: how many others it moves. */
export function batchAsks(orders: readonly BatchShipment[]): { rows: AskRow[]; rest: number } {
  const { rows, rest } = splitAsks(orders.filter((o) => isPickable(o) && o.held !== true), (o) => ({ id: o.shipmentId, ref: o.orderRef }))
  return { rows, rest: rest.length }
}

// ── Mark batch picked: the answer (O-14e) ────────────────────────────────────────────────────────────────────────

export interface SkippedShipment { shipmentId: string; status: string; reason: string; /** ASK_FIRST: why a person must look at the order first. */ why?: string }
export interface PickedAnswerBody { batch?: PickBatchRow; picked?: number; skipped?: SkippedShipment[]; code?: string; error?: string; status?: string }

/** Why the API skipped a shipment, in words: "on hold: release it first. It waits in Ship queue › On hold." */
export function skipWords(s: Pick<SkippedShipment, 'status' | 'reason' | 'why'>): string {
  if (s.reason === 'ASK_FIRST') return `it waits for you first: ${s.why ?? 'look at the order'}. It is back on To pick.`
  if (s.reason === 'HELD') return 'on hold: release it first. It waits in Ship queue › On hold.'
  if (s.reason === 'BINNED') return 'in Trash: restore it first.'
  return `already ${shipmentStatusWords(s.status).label.toLowerCase()}: only a shipment not picked yet is marked.`
}

export interface PickedResult {
  /** All moved: a toast. Some skipped: the warning banner of O-14e, in the batch's view. */
  tone: 'success' | 'warning'
  title: string
  /** "305-6618230-1170045 — on hold: release it first. …", one per skipped shipment. */
  lines: string[]
  /** A skipped shipment waits on hold: the banner offers the ship queue. */
  toQueue: boolean
}

export function pickedResult(code: string, picked: number, skipped: readonly SkippedShipment[], orders: readonly PickShipment[]): PickedResult {
  const refOf = new Map(orders.map((s) => [s.shipmentId, s.orderRef]))
  if (skipped.length === 0) return { tone: 'success', title: `${code}: ${shipmentWord(picked)} picked`, lines: [], toQueue: false }
  return {
    tone: 'warning',
    title: `${code}: ${shipmentWord(picked)} picked, ${skipped.length} skipped`,
    lines: skipped.map((s) => `${refOf.get(s.shipmentId) ?? s.shipmentId} — ${skipWords(s)}`),
    toQueue: skipped.some((s) => s.reason === 'HELD'),
  }
}

// ── What a write's answer means ──────────────────────────────────────────────────────────────────────────────────

/** While a write's outcome is unknown its buttons stay held, with these words, until the batch is read again. */
export const REREAD_WORDS = 'Reading the batch again…'

/** When a write frees the batch's buttons: at once after an answer, after the re-read when not sure. */
export function releaseAfter(kind: WriteOutcome<unknown>['kind']): 'now' | 'read' {
  return kind === 'unsure' ? 'read' : 'now'
}

/**
 * The command-key name of a batch write. It carries the batch version: the same press on the same version keeps its
 * key (a replay cannot do it twice), and once the batch moved on, a press is a new request with a new key.
 */
export function batchIntent(kind: 'picked' | 'remove' | 'cancel', batchId: string, version: number, shipmentId?: string): string {
  return `pick-batch-${kind}:${batchId}:v${version}${shipmentId ? `:${shipmentId}` : ''}`
}

export type WriteOutcome<B> =
  | { kind: 'done'; body: B }
  /** 409 STALE_VERSION / WRONG_STATUS: someone else saved the batch first. Nothing of ours was saved. */
  | { kind: 'stale'; status: string | null }
  /** The write may have run: the key stays (pressing again cannot do it twice) and the batch is read again. */
  | { kind: 'unsure'; title: string; words: string }
  /** It did not run. */
  | { kind: 'refused'; title: string; words: string }

export const UNSURE_WRITE_WORDS = 'Pressing again cannot do it twice.'

/**
 * `answer` null = no answer reached the page. `what` names the step for the words: "Mark picked", "the cancel".
 */
export function writeOutcome<B extends { code?: string; error?: string; status?: string }>(
  answer: { ok: boolean; status: number; body: B | null } | null,
  what: { unsure: string; refused: string; request: string },
): WriteOutcome<B> {
  if (!answer) return { kind: 'unsure', title: what.unsure, words: UNSURE_WRITE_WORDS }
  const { ok, status, body } = answer
  const conflict = commandConflict(status, body)
  if (conflict === 'running') return { kind: 'unsure', title: what.unsure, words: commandConflictMessage('running', what.request) }
  if (keepsKey(status, body)) return { kind: 'unsure', title: what.unsure, words: UNSURE_WRITE_WORDS }
  if (conflict === 'reused') return { kind: 'refused', title: what.refused, words: commandConflictMessage('reused', what.request) }
  if (status === 409 && (body?.code === 'STALE_VERSION' || body?.code === 'WRONG_STATUS')) return { kind: 'stale', status: typeof body.status === 'string' ? body.status : null }
  if (ok && body) return { kind: 'done', body }
  if (ok) return { kind: 'unsure', title: what.unsure, words: 'Nexus said yes without the batch. It has been read again: check it before you press again.' }
  return { kind: 'refused', title: what.refused, words: `${asSentence(body?.error) || `Nexus answered ${status}.`} Nothing changed.` }
}

export const STALE_TITLE = 'This batch changed since you opened it'

/** "Someone else saved it (it is Picking now). Nothing of yours was saved. Read it again, then try once more." */
export function staleWords(status: string | null): string {
  const now = status ? ` (it is ${batchStatusTag(status as PickBatchStatus).label} now)` : ''
  return `Someone else saved it${now}. Nothing of yours was saved. Read it again, then try once more.`
}

// ── Picker: the team read (GET pick-batches/pickers) ─────────────────────────────────────────────────────────────

export interface PickerPerson { userId: string; name: string }

export type PickerRead =
  | { kind: 'reading' }
  | { kind: 'ready'; pickers: PickerPerson[]; total: number }
  /** `shortList`: the person chose the short list (the signed-in person + the current picker) instead of waiting. */
  | { kind: 'failed'; error: string; shortList: boolean }

export const PICKERS_READING = 'Reading the team…'
export const PICKERS_FAILED = 'The team could not be read'

/** The picker read's answer (null = no answer reached the page). */
export function pickerReadOutcome(answer: { ok: boolean; status: number; body: unknown } | null): PickerRead {
  if (!answer) return { kind: 'failed', error: 'No answer reached Nexus.', shortList: false }
  const body = (answer.body && typeof answer.body === 'object' ? answer.body : null) as { pickers?: unknown; total?: unknown; error?: unknown } | null
  if (answer.ok && body && Array.isArray(body.pickers)) {
    const pickers = (body.pickers as unknown[])
      .filter((p): p is { userId: string; name?: unknown } => !!p && typeof (p as { userId?: unknown }).userId === 'string' && !!(p as { userId: string }).userId)
      .map((p) => ({ userId: p.userId, name: (typeof p.name === 'string' && p.name.trim()) || 'Unnamed person' }))
    const total = typeof body.total === 'number' && body.total >= pickers.length ? body.total : pickers.length
    return { kind: 'ready', pickers, total }
  }
  const error = typeof body?.error === 'string' && body.error.trim() ? body.error.trim() : `Nexus answered ${answer.status}.`
  return { kind: 'failed', error, shortList: false }
}

export interface PickerView {
  choices: PickerChoice[]
  /** Why the select is held (shown under it), or undefined. */
  held: string | undefined
  /** A line under the select (the list was cut, the short list is in use), or null. */
  hint: string | null
  /** The read failed: offer Try again (and the short list while it is not in use). */
  failed: { words: string; offerShortList: boolean } | null
}

/**
 * The Picker select: "Nobody yet", then the team by name. `keep` (the batch's current picker, the person's own choice)
 * always shows, even when the read does not name it (left the team, past the first 500): a re-read never drops a choice.
 * While the read runs the select is held; a failed read says so and offers Try again or the short list (the signed-in
 * person + `keep`) — never a silent empty list.
 */
export function pickerView(read: PickerRead, me: { id: string; displayName: string } | null, keep: readonly { id: string | null; name: string | null }[]): PickerView {
  const kept = keep.filter((k): k is { id: string; name: string | null } => !!k.id).map((k) => ({ assignedToUserId: k.id, assignedToName: k.name }))
  if (read.kind === 'ready') {
    const choices: PickerChoice[] = [{ value: '', label: 'Nobody yet' }, ...read.pickers.map((p) => ({ value: p.userId, label: p.name }))]
    const seen = new Set(read.pickers.map((p) => p.userId))
    for (const k of kept) {
      if (seen.has(k.assignedToUserId)) continue
      seen.add(k.assignedToUserId)
      choices.push({ value: k.assignedToUserId, label: `${k.assignedToName?.trim() || 'Unnamed person'} (not in the team list)` })
    }
    const cut = read.total > read.pickers.length
    return { choices, held: undefined, hint: cut ? `Showing the first ${read.pickers.length} of ${read.total} people, by name.` : null, failed: null }
  }
  if (read.kind === 'reading') return { choices: pickerChoices(null, kept), held: PICKERS_READING, hint: null, failed: null }
  const words = `${PICKERS_FAILED}: ${read.error}`
  if (read.shortList) {
    return { choices: pickerChoices(me, kept), held: undefined, hint: `${PICKERS_FAILED}: only you and the current picker are offered.`, failed: { words, offerShortList: false } }
  }
  return { choices: pickerChoices(null, kept), held: PICKERS_FAILED, hint: null, failed: { words, offerShortList: true } }
}

// ── Notes (PATCH { version, notes }) ─────────────────────────────────────────────────────────────────────────────

export const NOTES_MAX = 200

/** What the person typed, and the saved note when they started (to see someone else's save meanwhile). */
export interface NotesDraft { text: string; base: string }

export interface NotesView {
  /** The Input's value: the person's text while they edit, else the saved note. */
  value: string
  /** The text differs from the saved note. */
  dirty: boolean
  saveHeld: string | undefined
  /** A line under the field, or null. */
  hint: string | null
}

/** The notes field of a live batch the person may change. A re-read never replaces what they typed. */
export function notesView(o: { saved: string | null; draft: NotesDraft | null; busy: string | null }): NotesView {
  const saved = o.saved ?? ''
  const value = o.draft?.text ?? saved
  const dirty = !!o.draft && o.draft.text.trim() !== saved.trim()
  const changed = dirty && o.draft!.base.trim() !== saved.trim()
  return {
    value,
    dirty,
    saveHeld: o.busy ?? (dirty ? undefined : 'Nothing changed in the note'),
    hint: changed ? `Someone else changed the note meanwhile (now: ${saved.trim() ? `“${saved.trim()}”` : 'empty'}). Saving yours replaces it.`
      : dirty ? 'Not saved yet.' : null,
  }
}

/** After a read: a draft the batch now holds is done (null); else it stays. */
export function settleNotesDraft(draft: NotesDraft | null, saved: string | null): NotesDraft | null {
  return draft && draft.text.trim() === (saved ?? '').trim() ? null : draft
}

/** A typed note left unsaved on a batch that can no longer change, or null. */
export function notesLostWords(draft: NotesDraft | null, saved: string | null, live: boolean): string | null {
  if (live || !draft || draft.text.trim() === (saved ?? '').trim()) return null
  return `Your note “${draft.text.trim() || 'empty'}” was not saved: this batch can no longer change.`
}

/** The PATCH body's notes: trimmed; '' clears it. */
export function notesBody(text: string): string {
  return text.trim()
}

// ── Print: the batch's own pick sheet ────────────────────────────────────────────────────────────────────────────

export interface PrintLine {
  bin: string; sku: string; product: string; qty: number
  /** A smaller line under the product (the pick list: which orders it is for, until when it must ship). */
  note?: string
}

export interface PrintSheet {
  title: string
  facts: { label: string; value: string }[]
  /** "402-1 · 2 units — Hold note: address check", one per shipment on hold. */
  held: string[]
  /** What the walk leaves out (pileApartWords), or null. */
  apart: string | null
  /** Pile: the walk in bin order. Null in Per order. */
  pile: PrintLine[] | null
  /** Per order: a card per shipment. Null in Pile. */
  orders: { ref: string; sub: string; hold: string | null; lines: PrintLine[] }[] | null
}

/** Why Print is held, or undefined. */
export function printHeld(answer: BatchDetailAnswer | null): string | undefined {
  if (!answer) return 'Reading the batch…'
  return answer.orders.length === 0 ? 'Nothing to print' : undefined
}

/** The sheet Print prints: the batch's facts, then the walk (Pile) or the shipments (Per order) as shown. */
export function batchPrintSheet(answer: BatchDetailAnswer, view: BatchView, printedAt: string): PrintSheet {
  const { batch, orders } = answer
  const w = batch.warehouse
  const units = orders.reduce((a, s) => a + s.items.reduce((u, i) => u + i.quantity, 0), 0)
  const facts = [
    { label: 'Warehouse', value: w ? (w.name && w.name !== w.code ? `${w.code} · ${w.name}` : w.code) : 'Unknown warehouse' },
    { label: 'Picker', value: batch.assignedToName?.trim() || 'Nobody yet' },
    { label: 'Mode', value: batchModeWords(batch.mode) },
    { label: 'Status', value: batchStatusTag(batch.status).label },
    { label: 'Shipments', value: `${shipmentWord(orders.length)} · ${plural(units, 'unit', 'units')}` },
    { label: 'Notes', value: batch.notes?.trim() || 'None' },
    { label: 'Printed', value: printedAt },
  ]
  const held = heldOrders(orders).map((o) => `${o.orderRef} · ${plural(unitsOf(o), 'unit', 'units')} — ${holdNote(o)}`)
  const apart = view === 'pile' ? pileApartWords(answer) : null
  const lineOf = (bin: string | null, sku: string, title: string | null, variant: string | null, qty: number): PrintLine =>
    ({ bin: bin ?? 'No bin', sku, product: itemWords({ title, variant }), qty })
  if (view === 'pile') {
    return { title: `Batch ${batch.code}`, facts, held, apart, orders: null, pile: pileLines(answer).map((l) => lineOf(l.bin, l.sku, l.title, l.variant, l.quantity)) }
  }
  return {
    title: `Batch ${batch.code}`, facts, held, apart, pile: null,
    orders: orders.map((o) => ({
      ref: o.orderRef,
      sub: orderCardWords(o),
      hold: o.held && isPickable(o) ? `On hold — ${holdNote(o)}` : null,
      lines: o.items.map((it) => lineOf(it.location?.binCode ?? null, it.sku, it.productName, it.variant ?? null, it.quantity)),
    })),
  }
}

// ── J / K: the open batches ──────────────────────────────────────────────────────────────────────────────────────

/** The list J / K walk (board: "Move between open batches"): the open + picking batches, newest first. */
export const OPEN_BATCHES_QUERY = 'status=OPEN,PICKING&limit=200'

/** The Prev / Next group's name (the DS default adds an "s": "batchs"). */
export const BATCH_NAV_LABELS = { moveBetween: () => 'Move between open batches' }

// ── Batches by order shape (O13b) ────────────────────────────────────────────────────────────────────────────────

export type ShapeId = 'single' | 'multi'

export interface ShapeShipment { shipmentId: string; orderRef: string; words: string; units: number }

export interface ShapeGroups { single: ShapeShipment[]; multi: ShapeShipment[] }

/** The free To pick shipments of one warehouse (none already in an open batch, none that waits for a person first), split by their lines. */
export function shapeGroups(answer: PickListAnswer | null, warehouseId: string): ShapeGroups {
  const w = answer?.warehouses.find((x) => x.warehouseId === warehouseId)
  const out: ShapeGroups = { single: [], multi: [] }
  for (const s of w?.shipments ?? []) {
    if (s.pickBatch || s.items.length === 0 || s.askFirst) continue
    const channel = s.orderChannel ? channelWords(s.orderChannel, s.marketplace) : 'No channel'
    const units = s.items.reduce((a, i) => a + i.quantity, 0)
    if (s.items.length === 1) out.single.push({ shipmentId: s.shipmentId, orderRef: s.orderRef, units, words: `${channel} · ${s.items[0]!.sku} ×${s.items[0]!.quantity}` })
    else out.multi.push({ shipmentId: s.shipmentId, orderRef: s.orderRef, units, words: `${channel} · ${plural(s.items.length, 'line', 'lines')}` })
  }
  return out
}

/** The free shipments that are in no group, because a person must look at their orders first: the dialog names them. */
export const shapeAsks = (answer: PickListAnswer | null, warehouseId: string): AskRow[] =>
  splitAsks((answer?.warehouses.find((x) => x.warehouseId === warehouseId)?.shipments ?? []).filter((s) => !s.pickBatch), (s) => ({ id: s.shipmentId, ref: s.orderRef })).rows

/**
 * The groups are frozen when the dialog opens (or the warehouse changes): a later read never adds a shipment nobody saw,
 * and drops one that left the list (or joined a batch) — said by `leftWords` in the dialog. A group whose Create was
 * not sure (`hold`) keeps its exact list: a press must resend the same body with the same key.
 */
export function keepShapes(frozen: ShapeGroups, now: ShapeGroups, hold: Partial<Record<ShapeId, boolean>> = {}): { groups: ShapeGroups; left: number } | null {
  const free = new Set([...now.single, ...now.multi].map((s) => s.shipmentId))
  const single = hold.single ? frozen.single : frozen.single.filter((s) => free.has(s.shipmentId))
  const multi = hold.multi ? frozen.multi : frozen.multi.filter((s) => free.has(s.shipmentId))
  const left = frozen.single.length + frozen.multi.length - single.length - multi.length
  return left === 0 ? null : { groups: { single, multi }, left }
}

/** Create stays held with these words after a not-sure Create, until the page's read lands. */
export const SHAPES_REREAD_WORDS = 'Reading the batches again…'

/**
 * After a not-sure Create, the re-read decides: every shipment of the frozen group now in ONE batch → it was made (the
 * group is done). Anything else → a press resends the same body with the same key (the API replays a made batch, or
 * makes it, or refuses — never a second batch).
 */
export function frozenShapeOutcome(
  list: readonly ShapeShipment[], answer: PickListAnswer | null, warehouseId: string,
): { kind: 'made'; batch: { id: string; code: string } } | { kind: 'send-again' } {
  const shipments = answer?.warehouses.find((w) => w.warehouseId === warehouseId)?.shipments ?? []
  const batches = list.map((x) => shipments.find((s) => s.shipmentId === x.shipmentId)?.pickBatch ?? null)
  const first = batches[0]
  if (list.length > 0 && first && batches.every((b) => b?.id === first.id)) return { kind: 'made', batch: { id: first.id, code: first.code } }
  return { kind: 'send-again' }
}

/**
 * Not-sure groups are kept at PAGE level (PickListScreen state), keyed by warehouse + group: closing and reopening the
 * dialog brings back the exact list (the body) and the key, until a newer To pick read decides. Never two batches.
 */
export interface FrozenShape {
  list: readonly ShapeShipment[]
  keyName: string
  /** The To pick read the not-sure answer came on; a newer one decides. */
  readFrom: PickListAnswer | null
  /** A newer read said "not made": a press resends the same body with the same key. */
  decided: boolean
}
export type FrozenShapes = Readonly<Record<string, FrozenShape>>

const frozenKey = (warehouseId: string, shape: ShapeId) => `${warehouseId}:${shape}`
function splitFrozenKey(k: string): { warehouseId: string; shape: ShapeId } {
  const at = k.lastIndexOf(':')
  return { warehouseId: k.slice(0, at), shape: k.slice(at + 1) as ShapeId }
}

export function freezeShape(f: FrozenShapes, warehouseId: string, shape: ShapeId, list: readonly ShapeShipment[], keyName: string, readFrom: PickListAnswer | null): FrozenShapes {
  return { ...f, [frozenKey(warehouseId, shape)]: { list, keyName, readFrom, decided: false } }
}

export function thawShape(f: FrozenShapes, warehouseId: string, shape: ShapeId): FrozenShapes {
  const next = { ...f }
  delete next[frozenKey(warehouseId, shape)]
  return next
}

/** The key a group's Create uses: the frozen one if the group is frozen, else this opening's. */
export function shapeKeyFor(f: FrozenShapes, warehouseId: string, shape: ShapeId, opening: number): string {
  return f[frozenKey(warehouseId, shape)]?.keyName ?? shapeKeyName(opening, warehouseId, shape)
}

/** The warehouse a reopened dialog starts on while a group is frozen there. */
export function frozenStartWarehouse(f: FrozenShapes): string | null {
  const k = Object.keys(f)[0]
  return k ? splitFrozenKey(k).warehouseId : null
}

/** A warehouse's groups on (re)open: a frozen group's exact list; the others fresh, without a frozen group's shipments. */
export function openWithFrozen(f: FrozenShapes, warehouseId: string, fresh: ShapeGroups): { groups: ShapeGroups; hold: Partial<Record<ShapeId, boolean>> } {
  const single = f[frozenKey(warehouseId, 'single')]
  const multi = f[frozenKey(warehouseId, 'multi')]
  const taken = new Set([...(single?.list ?? []), ...(multi?.list ?? [])].map((x) => x.shipmentId))
  const hold: Partial<Record<ShapeId, boolean>> = {}
  if (single) hold.single = true
  if (multi) hold.multi = true
  return {
    groups: {
      single: single ? [...single.list] : fresh.single.filter((x) => !taken.has(x.shipmentId)),
      multi: multi ? [...multi.list] : fresh.multi.filter((x) => !taken.has(x.shipmentId)),
    },
    hold,
  }
}

/** A frozen group of this warehouse still waits for a newer read (Create held). */
export function shapesUndecided(f: FrozenShapes, warehouseId: string): boolean {
  return (['single', 'multi'] as const).some((id) => { const x = f[frozenKey(warehouseId, id)]; return !!x && !x.decided })
}

/** A newer To pick read decides every waiting group: made → thawed (and said), not made → kept, decided. Null: nothing to decide. */
export function settleFrozen(f: FrozenShapes, answer: PickListAnswer | null): { frozen: FrozenShapes; made: { warehouseId: string; shape: ShapeId; code: string }[] } | null {
  const waiting = Object.entries(f).filter(([, x]) => !x.decided && x.readFrom !== answer)
  if (waiting.length === 0) return null
  const next: Record<string, FrozenShape> = { ...f }
  const made: { warehouseId: string; shape: ShapeId; code: string }[] = []
  for (const [k, x] of waiting) {
    const { warehouseId, shape } = splitFrozenKey(k)
    const o = frozenShapeOutcome(x.list, answer, warehouseId)
    if (o.kind === 'made') { delete next[k]; made.push({ warehouseId, shape, code: o.batch.code }) } else next[k] = { ...x, decided: true }
  }
  return { frozen: next, made }
}

export const SHAPE_DEFS: readonly { id: ShapeId; title: string; mode: 'PILE' | 'ORDER'; hint: string }[] = [
  { id: 'single', title: 'One line each: labels first', mode: 'PILE', hint: 'Pick one pile, then Pack + print label item by item: no sorting by order. Mark the batch picked before any label is bought: a labelled shipment is skipped. The picked batch then has “Buy labels”: all its parcels chosen, one price, one PDF.' },
  { id: 'multi', title: 'Several lines: pick by order', mode: 'ORDER', hint: "Picked shipment by shipment, so each order's items stay together for Pack." },
]

/** "3 shipments" / "4 units · Pick to pile" — a group's count line. */
export function shapeCountWords(list: readonly ShapeShipment[], mode: 'PILE' | 'ORDER'): { count: string; sub: string } {
  return { count: shipmentWord(list.length), sub: `${plural(list.reduce((a, s) => a + s.units, 0), 'unit', 'units')} · ${batchModeWords(mode)}` }
}

export interface ShapeView {
  /** The groups Create would make, in order. */
  make: ShapeId[]
  createLabel: string
  createHeld: string | undefined
}


export function shapeView(
  groups: ShapeGroups,
  on: Readonly<Record<ShapeId, boolean>>,
  opts: { canCreate: boolean; busy: boolean; warehouseGone?: boolean; noWarehouse?: boolean; rereading?: boolean },
): ShapeView {
  const make = (['single', 'multi'] as const).filter((id) => on[id] && groups[id].length > 0)
  return {
    make,
    createLabel: make.length > 0 ? `Create ${plural(make.length, 'batch', 'batches')}` : 'Create batches',
    createHeld: !opts.canCreate ? needsPermission('Adjust inventory', 'create a pick batch')
      : opts.rereading ? SHAPES_REREAD_WORDS
      : opts.noWarehouse ? 'Choose a warehouse'
      : opts.warehouseGone ? WAREHOUSE_GONE_HELD
      : make.length === 0 ? 'Tick at least one group'
        : opts.busy ? 'Creating…'
          : undefined,
  }
}

/** "The free shipments on To pick (IT-MAIN), split by how many lines they have." (+ the 500 cap when the read hit it) */
export function shapeSubtitle(w: BatchWarehouse | null, capped: boolean): string {
  const words = `The free shipments on To pick${w ? ` (${w.label})` : ''}, split by how many lines they have.`
  return capped ? `${words} To pick was read up to its 500 oldest shipments: newer ones are not in these groups.` : words
}

/**
 * The warehouse Batches by order shape starts on: the one the page shows, else the only one; with several and the page
 * on All, none — the person chooses (never a silent first one).
 */
export function shapeStartWarehouse(warehouses: readonly BatchWarehouse[], pageWarehouse: string): BatchWarehouse | null {
  return warehouses.find((w) => w.id === pageWarehouse) ?? (warehouses.length === 1 ? warehouses[0]! : null)
}

/** The command-key name of one group's Create: one opening, one warehouse, one group — a kept key never meets another selection. */
export function shapeKeyName(opening: number, warehouseId: string, shape: ShapeId): string {
  return `pick-batch-shape:${opening}:${warehouseId}:${shape}`
}
