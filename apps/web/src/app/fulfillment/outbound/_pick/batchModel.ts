/**
 * Outbound › Pick lists › Batches — the tab's and the New batch modal's pure logic (plan U4; boards O12Batches,
 * O14EmptyCap O-14c / O-14d). No React: the tests import it in Node.
 *
 * The list is the pick-batches read (batchApi.batchListPath; newest first, `counts` per status). The status chips filter it:
 * "Open + picking" (the default, and the tab's count), Picked, Cancelled, All.
 *
 * New batch = POST pick-batches (batchApi.createPickBatch) `{ warehouseId, shipmentIds ≤ 500, mode, assignedToUserId?, notes? }`.
 * Its shipments are the To pick read's shipments of one warehouse; one already in a batch is shown with its code and
 * cannot be ticked. Every free one starts ticked. The mode is suggested by the shared rule (`defaultPickMode`: Pick to
 * pile when more than half of the ticked shipments have one line) until the person picks one. More than 500 ticked →
 * the browser stops before the call (O-14c). A 409 NOT_ELIGIBLE lists the refused shipments; "Create with the other N"
 * sends the rest (O-14d).
 */

import {
  PICK_BATCH_MAX, PICK_BATCH_MODE_WORDS, PICK_BATCH_STATUS_WORDS, defaultPickMode,
  type PickBatchMode, type PickBatchStatus,
} from '@nexus/shared/pick-batch'
import { needsPermission } from '../_lib/heldWords'
import { channelWords } from '../_lib/outboundWords'
import { dateTimeWords } from '../_lib/statusWords'
import type { PickListAnswer, PickShipment } from './pickModel'

// ── The API answer ───────────────────────────────────────────────────────────────────────────────────────────────

export interface PickBatchRow {
  id: string
  code: string
  warehouseId: string
  warehouse: { id: string; code: string; name: string } | null
  status: PickBatchStatus
  mode: PickBatchMode
  assignedToUserId: string | null
  assignedToName: string | null
  startedAt: string | null
  pickedAt: string | null
  cancelledAt: string | null
  notes: string | null
  version: number
  createdAt: string
  shipments: number
  units: number
}

export interface PickBatchListAnswer {
  rows: PickBatchRow[]
  counts: Partial<Record<PickBatchStatus, number>>
  nextCursor: string | null
}

/** One shipment the API refused (409 NOT_ELIGIBLE), with its reason in words. */
export interface PickBatchRefused { shipmentId: string; reason: string; why: string }

// ── The list and its chips ───────────────────────────────────────────────────────────────────────────────────────

/** The API reads at most this many batches per page. */
export const BATCH_LIMIT = 200

export const BATCH_CHIPS = [
  { id: 'open', label: 'Open + picking', statuses: ['OPEN', 'PICKING'] },
  { id: 'picked', label: 'Picked', statuses: ['PICKED'] },
  { id: 'cancelled', label: 'Cancelled', statuses: ['CANCELLED'] },
  { id: 'all', label: 'All', statuses: [] },
] as const satisfies readonly { id: string; label: string; statuses: readonly PickBatchStatus[] }[]
export type BatchChip = (typeof BATCH_CHIPS)[number]['id']

export function parseBatchChip(raw: string | null | undefined): BatchChip {
  return BATCH_CHIPS.some((c) => c.id === raw) ? raw as BatchChip : 'open'
}

/** The list read of a chip: its statuses (none = every status) and the page size. */
export function batchApiQuery(chip: BatchChip): string {
  const def = BATCH_CHIPS.find((c) => c.id === chip) ?? BATCH_CHIPS[0]
  return def.statuses.length ? `status=${def.statuses.join(',')}&limit=${BATCH_LIMIT}` : `limit=${BATCH_LIMIT}`
}

export interface BatchChipView { id: BatchChip; label: string; count: number | null; pressed: boolean }

/** The chips with their counts (none while the counts are unknown). */
export function batchChips(counts: PickBatchListAnswer['counts'] | null | undefined, chip: BatchChip): BatchChipView[] {
  return BATCH_CHIPS.map((c) => {
    const n = (s: PickBatchStatus) => counts?.[s] ?? 0
    const count = !counts ? null : c.statuses.length ? c.statuses.reduce((a, s) => a + n(s), 0) : (['OPEN', 'PICKING', 'PICKED', 'CANCELLED'] as const).reduce((a, s) => a + n(s), 0)
    return { id: c.id, label: c.label, count, pressed: c.id === chip }
  })
}

const TONES: Record<PickBatchStatus, 'info' | 'warning' | 'success' | 'neutral'> = { OPEN: 'info', PICKING: 'warning', PICKED: 'success', CANCELLED: 'neutral' }

export function batchStatusTag(status: PickBatchStatus): { label: string; tone: 'info' | 'warning' | 'success' | 'neutral' } {
  return { label: PICK_BATCH_STATUS_WORDS[status] ?? status, tone: TONES[status] ?? 'neutral' }
}

export function batchModeWords(mode: PickBatchMode): string {
  return PICK_BATCH_MODE_WORDS[mode] ?? mode
}

function sameDay(a: Date, b: Date): boolean {
  return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate()
}

/** "Created today 08:40" · "Started today 09:05" · "Picked Tue 8 Dec 16:10" · "Cancelled Tue 8 Dec 09:12". */
export function batchWhenWords(b: Pick<PickBatchRow, 'status' | 'createdAt' | 'startedAt' | 'pickedAt' | 'cancelledAt'>, now = new Date()): string {
  const [verb, at] = b.status === 'PICKED' ? ['Picked', b.pickedAt]
    : b.status === 'CANCELLED' ? ['Cancelled', b.cancelledAt]
      : b.status === 'PICKING' && b.startedAt ? ['Started', b.startedAt]
        : ['Created', b.createdAt]
  if (!at) return verb
  const d = new Date(at)
  if (sameDay(d, now)) return `${verb} today ${d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', hour12: false })}`
  return `${verb} ${dateTimeWords(at)}`
}

export function batchWord(n: number): string {
  return `${n} ${n === 1 ? 'batch' : 'batches'}`
}

/** A batch's own view (`?batch=<id>`, built in ov2/pick-batch-detail): the page's address with the batch set. */
export function batchHref(path: string, query: string, id: string): string {
  const q = new URLSearchParams(query.startsWith('?') ? query.slice(1) : query)
  q.set('batch', id)
  return `${path}?${q.toString()}`
}

// ── New batch ────────────────────────────────────────────────────────────────────────────────────────────────────

export const BATCH_PERMISSION = needsPermission('Adjust inventory', 'create a pick batch')

export interface BatchWarehouse { id: string; label: string }

/** The warehouses New batch can pick in: those of the To pick read that have shipments ("IT-MAIN · Riccione"). */
export function batchWarehouses(answer: PickListAnswer | null): BatchWarehouse[] {
  return (answer?.warehouses ?? [])
    .filter((w) => w.warehouseId && w.shipments.length > 0)
    .map((w) => ({ id: w.warehouseId!, label: w.name && w.name !== w.code ? `${w.code} · ${w.name}` : w.code }))
}

export interface BatchCandidate {
  shipmentId: string
  orderRef: string
  /** "Amazon FR · 1 line · 1 unit" (channelWords: eBay has no market word). */
  words: string
  lines: number
  /** The code of the batch that holds it: shown, not tickable. */
  inBatch: string | null
}

function plural(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`
}

export function candidateOf(s: PickShipment): BatchCandidate {
  const lines = s.items.length
  const units = s.items.reduce((a, i) => a + i.quantity, 0)
  const channel = s.orderChannel ? channelWords(s.orderChannel, s.marketplace) : 'No channel'
  return {
    shipmentId: s.shipmentId,
    orderRef: s.orderRef,
    words: `${channel} · ${plural(lines, 'line', 'lines')} · ${plural(units, 'unit', 'units')}`,
    lines,
    inBatch: s.pickBatch?.code ?? null,
  }
}

/** The To pick shipments of one warehouse, in the read's order. */
export function batchCandidates(answer: PickListAnswer | null, warehouseId: string): BatchCandidate[] {
  const w = answer?.warehouses.find((x) => x.warehouseId === warehouseId)
  return w ? w.shipments.map(candidateOf) : []
}

export interface NewBatchView {
  /** The free shipments that are ticked (every free one unless unticked). */
  ticked: BatchCandidate[]
  free: number
  /** "7 of 9 free shipments ticked · a batch holds up to 500". */
  countWords: string
  suggested: PickBatchMode
  mode: PickBatchMode
  /** "Suggested: Pick to pile — 5 of 7 have one line (more than half)." */
  modeHint: string
  /** O-14c: "512 ticked: a batch holds at most 500. Untick 12, or make two batches." */
  capError: string | null
  createLabel: string
  createHeld: string | undefined
}

export function newBatchView(
  candidates: readonly BatchCandidate[],
  unticked: ReadonlySet<string>,
  chosenMode: PickBatchMode | null,
  opts: { canCreate: boolean; busy: boolean },
): NewBatchView {
  const free = candidates.filter((c) => !c.inBatch)
  const ticked = free.filter((c) => !unticked.has(c.shipmentId))
  const suggested = defaultPickMode(ticked.map((c) => c.lines))
  const single = ticked.filter((c) => c.lines === 1).length
  const over = ticked.length - PICK_BATCH_MAX
  const capError = over > 0 ? `${ticked.length} ticked: a batch holds at most ${PICK_BATCH_MAX}. Untick ${over}, or make two batches.` : null
  const createHeld = !opts.canCreate ? BATCH_PERMISSION
    : ticked.length === 0 ? 'Tick at least one shipment'
      : over > 0 ? `${ticked.length} ticked: a batch holds at most ${PICK_BATCH_MAX}`
        : opts.busy ? 'Creating…'
          : undefined
  return {
    ticked,
    free: free.length,
    countWords: `${ticked.length} of ${free.length} free shipments ticked · a batch holds up to ${PICK_BATCH_MAX}`,
    suggested,
    mode: chosenMode ?? suggested,
    modeHint: `Suggested: ${batchModeWords(suggested)} — ${single} of ${ticked.length} have one line${suggested === 'PILE' ? ' (more than half).' : ' (half or fewer).'}`,
    capError,
    createLabel: ticked.length > 0 && over <= 0 ? `Create batch (${plural(ticked.length, 'shipment', 'shipments')})` : 'Create batch',
    createHeld,
  }
}

export interface PickerChoice { value: string; label: string }

/** "Nobody yet", the signed-in person, and the pickers already named on the listed batches (no picker read yet). */
export function pickerChoices(me: { id: string; displayName: string } | null, batches: readonly Pick<PickBatchRow, 'assignedToUserId' | 'assignedToName'>[]): PickerChoice[] {
  const out: PickerChoice[] = [{ value: '', label: 'Nobody yet' }]
  const seen = new Set<string>()
  const add = (id: string | null, name: string | null) => {
    if (!id || seen.has(id)) return
    seen.add(id)
    out.push({ value: id, label: name?.trim() || 'Unnamed person' })
  }
  if (me) add(me.id, me.displayName)
  for (const b of batches) add(b.assignedToUserId, b.assignedToName)
  return out
}

export interface CreateBatchBody { warehouseId: string; shipmentIds: string[]; mode: PickBatchMode; assignedToUserId?: string; notes?: string }

export function createBatchBody(warehouseId: string, shipmentIds: readonly string[], mode: PickBatchMode, picker: string, notes: string): CreateBatchBody {
  return {
    warehouseId,
    shipmentIds: [...shipmentIds],
    mode,
    ...(picker ? { assignedToUserId: picker } : {}),
    ...(notes.trim() ? { notes: notes.trim() } : {}),
  }
}

/** The toast after a create: "B-261209-03 created · 7 shipments". */
export function createdWords(code: string, count: number): string {
  return `${code} created · ${plural(count, 'shipment', 'shipments')}`
}

/** O-14d: the refused shipments as result rows (order number + the API's reason), the title, the sub and the retry. */
export function notCreatedWords(refused: readonly PickBatchRefused[], sent: readonly BatchCandidate[]) {
  const byId = new Map(sent.map((c) => [c.shipmentId, c]))
  const refusedIds = new Set(refused.map((r) => r.shipmentId))
  const others = sent.filter((c) => !refusedIds.has(c.shipmentId))
  return {
    title: 'The batch was not created',
    subtitle: `${refused.length} of ${sent.length} shipments cannot join a batch right now.`,
    rows: refused.map((r) => ({ id: r.shipmentId, label: byId.get(r.shipmentId)?.orderRef ?? r.shipmentId, ok: false, reason: r.why })),
    others,
    retryLabel: others.length > 0 ? `Create with the other ${others.length}` : null,
  }
}
