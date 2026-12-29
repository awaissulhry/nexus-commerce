/**
 * Outbound › Pick lists › Batches — the tab's and the New batch modal's pure logic (plan U4; boards O12Batches,
 * O14EmptyCap O-14c / O-14d). No React: the tests import it in Node.
 *
 * The list is the pick-batches read (batchApi.batchListPath; newest first, `counts` per status). The status chips filter it:
 * "Open + picking" (the default, and the tab's count), Picked, Cancelled, All.
 *
 * New batch = POST pick-batches (batchApi.createPickBatch) `{ warehouseId, shipmentIds ≤ 500, mode, assignedToUserId?, notes? }`.
 * Its shipments are the To pick read's shipments of one warehouse; one already in a batch is shown with its code and
 * cannot be ticked. Every free one is ticked when the modal opens, and the ticks are kept from then on: the page's reads
 * add shipments unticked and drop (and say) a ticked one that left the list (`firstTicks`, `keepTicked`). The mode is suggested by the shared rule (`defaultPickMode`: Pick to
 * pile when more than half of the ticked shipments have one line) until the person picks one. More than 500 ticked →
 * the browser stops before the call (O-14c). A 409 NOT_ELIGIBLE lists the refused shipments; "Create with the other N"
 * sends the rest (O-14d). An answer that cannot say whether the batch was made (`createOutcome`: no answer, 502/503/504,
 * a bare 500) keeps the key: pressing again cannot make two.
 */

import {
  PICK_BATCH_MAX, PICK_BATCH_MODE_WORDS, PICK_BATCH_STATUS_WORDS, defaultPickMode,
  type PickBatchMode, type PickBatchStatus,
} from '@nexus/shared/pick-batch'
import { commandConflict, commandConflictMessage, keepsKey } from '@/lib/command-key'
import { needsPermission } from '../../_lib/heldWords'
import { channelWords } from '../_lib/outboundWords'
import { whenInSentence } from '../../_lib/whenWords'
import { statusTone, type StatusTone } from '../../_ui/statusTone'
import type { PickListAnswer, PickShipment } from './pickModel'
import { asSentence } from '../../_lib/sentence'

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
  /** Of its shipments, how many are on hold now (Mark batch picked skips them); absent from an older API. */
  held?: number
}

export interface PickBatchListAnswer {
  rows: PickBatchRow[]
  counts: Partial<Record<PickBatchStatus, number>>
  nextCursor: string | null
}

/** One shipment the API refused (409 NOT_ELIGIBLE), with its reason in words. */
export interface PickBatchRefused { shipmentId: string; reason: string; why: string }

// ── The list and its chips ───────────────────────────────────────────────────────────────────────────────────────

/** One page of the list: the API is read page by page (its `nextCursor`), as the pager moves. */
export const BATCH_PAGE = 50

export const BATCH_CHIPS = [
  { id: 'open', label: 'Open + picking', statuses: ['OPEN', 'PICKING'] },
  { id: 'picked', label: 'Picked', statuses: ['PICKED'] },
  { id: 'cancelled', label: 'Cancelled', statuses: ['CANCELLED'] },
  { id: 'all', label: 'All', statuses: [] },
] as const satisfies readonly { id: string; label: string; statuses: readonly PickBatchStatus[] }[]
export type BatchChip = (typeof BATCH_CHIPS)[number]['id']

/** The list read of a chip's page: its statuses (none = every status), the page size, and where the page starts. */
export function batchApiQuery(chip: BatchChip, cursor: string | null = null): string {
  const def = BATCH_CHIPS.find((c) => c.id === chip) ?? BATCH_CHIPS[0]
  const parts = [...(def.statuses.length ? [`status=${def.statuses.join(',')}`] : []), `limit=${BATCH_PAGE}`, ...(cursor ? [`cursor=${encodeURIComponent(cursor)}`] : [])]
  return parts.join('&')
}

/** How many batches the chip holds in all (the API's counts), or null while unknown. */
export function batchTotal(counts: PickBatchListAnswer['counts'] | null | undefined, chip: BatchChip): number | null {
  if (!counts) return null
  const def = BATCH_CHIPS.find((c) => c.id === chip) ?? BATCH_CHIPS[0]
  const statuses: readonly PickBatchStatus[] = def.statuses.length ? def.statuses : ['OPEN', 'PICKING', 'PICKED', 'CANCELLED']
  return statuses.reduce((a, s) => a + (counts[s] ?? 0), 0)
}

/** The pager's pages: the total over the page size (at least one; the page read so far when the total is unknown). */
export function batchPageCount(total: number | null, page: number): number {
  return total === null ? page : Math.max(1, Math.ceil(total / BATCH_PAGE))
}

/** The pager's count: "Newest first · 51–100 of 312" (just "Newest first" while there is one page). */
export function batchPageWords(page: number, onPage: number, total: number | null): string {
  if (total === null || total <= BATCH_PAGE || onPage === 0) return 'Newest first'
  const from = (page - 1) * BATCH_PAGE + 1
  return `Newest first · ${from}–${from + onPage - 1} of ${total}`
}

export interface BatchChipView { id: BatchChip; label: string; count: number | null; pressed: boolean }

/** The chips with their counts (none while the counts are unknown). */
export function batchChips(counts: PickBatchListAnswer['counts'] | null | undefined, chip: BatchChip): BatchChipView[] {
  return BATCH_CHIPS.map((c) => ({ id: c.id, label: c.label, count: batchTotal(counts, c.id), pressed: c.id === chip }))
}

export function batchStatusTag(status: PickBatchStatus): { label: string; tone: StatusTone } {
  const label = PICK_BATCH_STATUS_WORDS[status] ?? status
  return { label, tone: statusTone(label) }
}

export function batchModeWords(mode: PickBatchMode): string {
  return PICK_BATCH_MODE_WORDS[mode] ?? mode
}

/** "Created today 08:40" · "Started today 09:05" · "Picked Tue 8 Dec 16:10" · "Cancelled Tue 8 Dec 09:12". */
export function batchWhenWords(b: Pick<PickBatchRow, 'status' | 'createdAt' | 'startedAt' | 'pickedAt' | 'cancelledAt'>, now = new Date()): string {
  const [verb, at] = b.status === 'PICKED' ? ['Picked', b.pickedAt]
    : b.status === 'CANCELLED' ? ['Cancelled', b.cancelledAt]
      : b.status === 'PICKING' && b.startedAt ? ['Started', b.startedAt]
        : ['Created', b.createdAt]
  if (!at) return verb
  return `${verb} ${whenInSentence(at, { now })}`
}

export function batchWord(n: number): string {
  return `${n} ${n === 1 ? 'batch' : 'batches'}`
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
  /** Why a person must look at the order first: said in its line, and it starts without its tick. */
  askFirst?: string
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
    ...(s.askFirst ? { askFirst: s.askFirst } : {}),
  }
}

/** The To pick shipments of one warehouse, in the read's order. */
export function batchCandidates(answer: PickListAnswer | null, warehouseId: string): BatchCandidate[] {
  const w = answer?.warehouses.find((x) => x.warehouseId === warehouseId)
  return w ? w.shipments.map(candidateOf) : []
}

/**
 * The ticks are the person's: every free shipment of the warehouse is ticked once, when New batch opens (or the warehouse
 * changes), and the set is kept from then on. The page reads again every minute, on focus and after other screens'
 * changes: a shipment that arrives later comes in unticked, and a ticked one is never added or taken off by a read —
 * except one that left the list, which `keepTicked` drops and the modal says. An order that a person must look at first is not ticked.
 */
export function firstTicks(candidates: readonly BatchCandidate[]): Set<string> {
  return new Set(candidates.filter((c) => !c.inBatch && !c.askFirst).map((c) => c.shipmentId))
}

/** The ticks still on the list, and how many left it (null = none left: the same set, nothing to say). */
export function keepTicked(candidates: readonly BatchCandidate[], ticked: ReadonlySet<string>): { ticked: Set<string>; left: number } | null {
  const listed = new Set(candidates.map((c) => c.shipmentId))
  const kept = new Set([...ticked].filter((id) => listed.has(id)))
  return kept.size === ticked.size ? null : { ticked: kept, left: ticked.size - kept.size }
}

/** "2 shipments left the list. They are no longer ticked." */
export function leftWords(left: number): string | null {
  return left > 0 ? `${plural(left, 'shipment', 'shipments')} left the list. ${left === 1 ? 'It is' : 'They are'} no longer ticked.` : null
}

/** A shipment can be ticked when it is in no batch; one ticked before it joined another batch can still be unticked. */
export function canTick(c: BatchCandidate, ticked: ReadonlySet<string>): boolean {
  return !c.inBatch || ticked.has(c.shipmentId)
}

/** The chosen warehouse has no shipments to pick any more: said in the field, and Create is held (never another one). */
export function warehouseGoneWords(label: string): string {
  return `${label} has no shipments to pick now. Choose another warehouse.`
}
export const WAREHOUSE_GONE_HELD = 'The chosen warehouse has no shipments to pick now'

export interface NewBatchView {
  /** The ticked shipments, in the list's order. */
  ticked: BatchCandidate[]
  /** The shipments that can be ticked. */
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
  tickedIds: ReadonlySet<string>,
  chosenMode: PickBatchMode | null,
  opts: { canCreate: boolean; busy: boolean; warehouseGone?: boolean },
): NewBatchView {
  const free = candidates.filter((c) => canTick(c, tickedIds))
  const ticked = free.filter((c) => tickedIds.has(c.shipmentId))
  const suggested = defaultPickMode(ticked.map((c) => c.lines))
  const single = ticked.filter((c) => c.lines === 1).length
  const over = ticked.length - PICK_BATCH_MAX
  const capError = over > 0 ? `${ticked.length} ticked: a batch holds at most ${PICK_BATCH_MAX}. Untick ${over}, or make two batches.` : null
  const createHeld = !opts.canCreate ? BATCH_PERMISSION
    : opts.warehouseGone ? WAREHOUSE_GONE_HELD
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

// ── What a create's answer means ─────────────────────────────────────────────────────────────────────────────────

export const UNSURE_TITLE = 'Not sure if the batch was made'
export const UNSURE_WORDS = 'Pressing again cannot make two.'

export type CreateOutcome =
  | { kind: 'created'; batch: Pick<PickBatchRow, 'id' | 'code'> }
  | { kind: 'not-eligible'; refused: PickBatchRefused[] }
  /** The batch may have been made: the modal stays, the key stays, the list is read again. */
  | { kind: 'unsure'; title: string; words: string }
  /** Nothing was created (a real refusal, or the idempotency layer turning this attempt away). */
  | { kind: 'refused'; title: string; words: string }

export interface CreateAnswerBody { batch?: Pick<PickBatchRow, 'id' | 'code'>; code?: string; error?: string; refused?: PickBatchRefused[] }

/**
 * The answer to a create, in the words the modal shows. `answer` null = no answer reached the page (network, abort).
 * Unsure exactly when the command key is kept (`keepsKey`: 502/503/504, a 500 with no JSON body, "still running").
 */
export function createOutcome(answer: { ok: boolean; status: number; body: CreateAnswerBody | null } | null): CreateOutcome {
  if (!answer) return { kind: 'unsure', title: UNSURE_TITLE, words: UNSURE_WORDS }
  const { ok, status, body } = answer
  if (ok && body?.batch) return { kind: 'created', batch: body.batch }
  const conflict = commandConflict(status, body)
  if (conflict === 'running') return { kind: 'unsure', title: 'The batch is still being made', words: commandConflictMessage('running', 'batch request') }
  if (keepsKey(status, body)) return { kind: 'unsure', title: UNSURE_TITLE, words: UNSURE_WORDS }
  if (conflict === 'reused') return { kind: 'refused', title: 'The batch was not created', words: commandConflictMessage('reused', 'batch request') }
  if (status === 409 && body?.code === 'NOT_ELIGIBLE' && body.refused?.length) return { kind: 'not-eligible', refused: body.refused }
  // A yes that names no batch: the key is gone with it, so pressing again could make a second one — check first.
  if (ok) return { kind: 'unsure', title: UNSURE_TITLE, words: 'Nexus said yes but named no batch. Close this and check the Batches list before you press again.' }
  return { kind: 'refused', title: 'The batch was not created', words: `${asSentence(body?.error) || `Nexus answered ${status}.`} Nothing was created.` }
}
