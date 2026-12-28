/**
 * Outbound B1 — pick batches (waves). Plan: docs/fulfillment-redesign/outbound/notes/P4-removals-batches-plan.md §B.
 * Words, limits and the pure rules: @nexus/shared/pick-batch. Schema: PickBatch + Shipment.pickBatchId.
 *
 *   create    up to 500 shipments of ONE warehouse that are DRAFT / READY_TO_PICK, not held, not waiting, not binned, without a label
 *             and in no open batch. The shipment rows are locked first (one ordered statement), so two creates naming
 *             the same shipment never both take it: the second sees it taken and is refused. Any refused shipment
 *             refuses the whole create (409 NOT_ELIGIBLE { refused: [{ shipmentId, reason, why }] }); nothing is written.
 *   update    picker (user id → name snapshot), mode PILE / ORDER, notes, and OPEN → PICKING (started).
 *   picked    its DRAFT / READY_TO_PICK shipments → PICKED through the state table (T1), pickedAt now, pickedBy = the
 *             signed-in user (T3); the rest are skipped and listed, also an order that a person must look at first
 *             (ask-first.ts) unless the press names it. The batch → PICKED. NO stock change: stock leaves
 *             at Mark shipped, reservations are untouched.
 *   remove    takes shipments out (they go back to the queue). When nothing pickable is left the batch closes: PICKED
 *             if any shipment in it was picked, CANCELLED if it is empty.
 *   cancel    OPEN / PICKING → CANCELLED; its unpicked shipments are freed.
 *
 * A hold, a cancel (moveShipment, shipment-state.ts LEAVES_PICK_BATCH; the channel order cancel) and the bin take a
 * shipment out of its batch too. Every batch change bumps `version` under a compare-and-set and publishes
 * `pick_batch.changed` in its transaction (outbox); shipment moves also send the `shipment.updated` refresh hint.
 */
import { Prisma } from '@prisma/client'
import {
  OPEN_PICK_BATCH_STATUSES,
  PICKABLE_SHIPMENT_STATUSES,
  PICK_BATCH_MAX,
  PICK_BATCH_REFUSAL_WORDS,
  PICK_BATCH_STATUSES,
  canMovePickBatch,
  defaultPickMode,
  isPickBatchMode,
  isPickBatchStatus,
  nextPickBatchCode,
  pickBatchCodePrefix,
  pickBatchRefusal,
  pickBatchSkipReason,
  pilePickLines,
  type PickBatchMode,
  type PickBatchRefusalReason,
  type PickBatchStatus,
} from '@nexus/shared/pick-batch'
import prisma from '../../db.js'
import { publishEvent } from '../../lib/events/publish.js'
import { workspaceIdForQuery } from '../../lib/workspace-context.js'
import { canTransition } from './shipment-state.js'
import { loadPickShipments, pickRows } from './pick-lines.js'
import { stopsParcel, WAIT_SELECT } from './order-wait.js'
import { asksOf } from './ask-first.js'

/** A batch change refused before anything was written; `status` is the HTTP answer. */
export class PickBatchRefusal extends Error {
  constructor(
    readonly code:
      | 'NOT_FOUND' | 'BAD_INPUT' | 'NO_SHIPMENTS' | 'TOO_MANY_SHIPMENTS' | 'UNKNOWN_WAREHOUSE' | 'UNKNOWN_PICKER'
      | 'NOT_ELIGIBLE' | 'ASK_FIRST' | 'WRONG_STATUS' | 'STALE_VERSION' | 'NOT_IN_BATCH',
    readonly status: number,
    message: string,
    readonly details?: Record<string, unknown>,
  ) {
    super(message)
    this.name = 'PickBatchRefusal'
  }
}

type Tx = Prisma.TransactionClient

const batchInclude = { warehouse: { select: { id: true, code: true, name: true } } } satisfies Prisma.PickBatchInclude
type BatchRow = Prisma.PickBatchGetPayload<{ include: typeof batchInclude }>

const SHIPMENT_FIELDS = {
  id: true, status: true, warehouseId: true, heldAt: true, deletedAt: true, labelUrl: true, sendcloudParcelId: true,
  carrierShipmentId: true, labelAttemptId: true, pickBatchId: true,
  pickBatch: { select: { status: true } },
  order: { select: WAIT_SELECT },
  _count: { select: { items: true } },
} satisfies Prisma.ShipmentSelect

// ── input ─────────────────────────────────────────────────────────────────────────────────────────────────────────

const text = (raw: unknown, max = 2000): string | null | undefined =>
  raw === undefined ? undefined : typeof raw === 'string' && raw.trim() ? raw.trim().slice(0, max) : null

function wholeVersion(raw: unknown): number {
  const n = typeof raw === 'string' && raw.trim() ? Number(raw) : raw
  if (!Number.isInteger(n) || (n as number) < 1) throw new PickBatchRefusal('BAD_INPUT', 400, 'version must be a whole number (the version you last read).')
  return n as number
}

function shipmentIdList(raw: unknown, what: string): string[] {
  if (!Array.isArray(raw) || raw.length === 0) throw new PickBatchRefusal('NO_SHIPMENTS', 400, `${what} needs at least one shipment.`)
  const ids = [...new Set(raw.map((v) => (typeof v === 'string' ? v.trim() : '')))]
  if (ids.some((id) => !id)) throw new PickBatchRefusal('BAD_INPUT', 400, 'shipmentIds must be shipment ids.')
  if (ids.length > PICK_BATCH_MAX) {
    throw new PickBatchRefusal('TOO_MANY_SHIPMENTS', 400, `A pick batch holds at most ${PICK_BATCH_MAX} shipments.`, { max: PICK_BATCH_MAX, sent: ids.length })
  }
  return ids
}

// ── shared steps ──────────────────────────────────────────────────────────────────────────────────────────────────

/**
 * Locks the shipment rows (one statement, ordered by id, so two lockers cannot deadlock). Held to the end of the
 * transaction: a concurrent batch create, hold or label waits, then reads what this one wrote.
 */
async function lockShipments(tx: Tx, ids: string[]): Promise<void> {
  if (ids.length === 0) return
  await tx.$queryRaw`SELECT id FROM "Shipment" WHERE id = ANY(${ids}::text[]) ORDER BY id COLLATE "C" FOR NO KEY UPDATE`
}

/**
 * The name the screens show for a member (lead privacy ruling, 2026-12-11): the display name, never an e-mail; without
 * one, "Team member" and the last 4 characters of the user id, so two such members still differ.
 */
export function memberName(userId: string, displayName: string | null | undefined): string {
  return displayName?.trim() || `Team member ${userId.slice(-4)}`
}

/** The most notes characters a batch keeps (the screen's limit too). */
export const NOTES_MAX = 200

/** Notes as sent: undefined = not sent, null = cleared; more than NOTES_MAX characters is refused, never cut. */
function notesOf(raw: unknown): string | null | undefined {
  const notes = text(raw)
  if (notes && notes.length > NOTES_MAX) throw new PickBatchRefusal('BAD_INPUT', 400, `Notes hold at most ${NOTES_MAX} characters (${notes.length} sent).`)
  return notes
}

/** The picker: an active member of this business. Answers the id and the name snapshot, or null to unassign. */
async function resolvePicker(db: Tx, raw: unknown): Promise<{ assignedToUserId: string | null; assignedToName: string | null } | undefined> {
  if (raw === undefined) return undefined
  if (raw === null || raw === '') return { assignedToUserId: null, assignedToName: null }
  if (typeof raw !== 'string') throw new PickBatchRefusal('BAD_INPUT', 400, 'assignedToUserId must be a user id or null.')
  const member = await db.workspaceMembership.findFirst({
    where: { workspaceId: workspaceIdForQuery(), userId: raw.trim(), status: 'active', user: { status: 'active' } },
    select: { userId: true, user: { select: { displayName: true } } },
  })
  if (!member) throw new PickBatchRefusal('UNKNOWN_PICKER', 400, 'The picker must be an active member of this business.')
  return { assignedToUserId: member.userId, assignedToName: memberName(member.userId, member.user.displayName) }
}

/** The most pickers the picker read answers (a business has far fewer active members). */
export const PICKERS_MAX = 500

/**
 * The people a batch can be given to: the active members of this business (the same rule resolvePicker checks), by
 * name (memberName: never an e-mail). `{ pickers: [{ userId, name }], total }`; `total` > the list length means the list was cut at PICKERS_MAX.
 */
export async function listPickers() {
  const where = { workspaceId: workspaceIdForQuery(), status: 'active', user: { status: 'active' } } as const
  const [members, total] = await Promise.all([
    prisma.workspaceMembership.findMany({
      where,
      select: { userId: true, user: { select: { displayName: true } } },
      take: PICKERS_MAX,
      // By name in the query, so a list cut at PICKERS_MAX is the first names A–Z.
      orderBy: [{ user: { displayName: 'asc' } }, { userId: 'asc' }],
    }),
    prisma.workspaceMembership.count({ where }),
  ])
  const pickers = members
    .map((m) => ({ userId: m.userId, name: memberName(m.userId, m.user.displayName) }))
    .sort((a, b) => a.name.localeCompare(b.name) || a.userId.localeCompare(b.userId))
  return { pickers, total }
}

/** Shipment and unit counts of these batches, and how many of the shipments are on hold now (one statement). */
async function countsOf(db: Tx | typeof prisma, batchIds: string[]) {
  const out = new Map<string, BatchCounts>()
  if (batchIds.length === 0) return out
  const rows = await db.$queryRaw<Array<{ id: string; shipments: number; units: number; held: number }>>`
    SELECT s."pickBatchId" AS id, COUNT(DISTINCT s.id)::int AS shipments, COALESCE(SUM(i.quantity), 0)::int AS units,
      COUNT(DISTINCT s.id) FILTER (WHERE s."heldAt" IS NOT NULL)::int AS held
    FROM "Shipment" s LEFT JOIN "ShipmentItem" i ON i."shipmentId" = s.id
    WHERE s."pickBatchId" = ANY(${batchIds}::text[]) AND s."deletedAt" IS NULL
    GROUP BY s."pickBatchId"`
  for (const r of rows) out.set(r.id, { shipments: r.shipments, units: r.units, held: r.held })
  return out
}

type BatchCounts = { shipments: number; units: number; held: number }

function present(batch: BatchRow, counts?: BatchCounts) {
  return {
    id: batch.id,
    code: batch.code,
    warehouseId: batch.warehouseId,
    warehouse: batch.warehouse,
    status: batch.status as PickBatchStatus,
    mode: batch.mode as PickBatchMode,
    assignedToUserId: batch.assignedToUserId,
    assignedToName: batch.assignedToName,
    createdById: batch.createdById,
    startedAt: batch.startedAt,
    pickedAt: batch.pickedAt,
    cancelledAt: batch.cancelledAt,
    notes: batch.notes,
    version: batch.version,
    createdAt: batch.createdAt,
    updatedAt: batch.updatedAt,
    shipments: counts?.shipments ?? 0,
    units: counts?.units ?? 0,
    // Outbound visual pass (O12): the "1 on hold" pill on the Batches tab (Mark batch picked skips these).
    held: counts?.held ?? 0,
  }
}
export type PickBatchView = ReturnType<typeof present>

async function readBatch(db: Tx | typeof prisma, id: string): Promise<PickBatchView> {
  const batch = await db.pickBatch.findUnique({ where: { id }, include: batchInclude })
  if (!batch) throw new PickBatchRefusal('NOT_FOUND', 404, 'This pick batch does not exist.')
  return present(batch, (await countsOf(db, [id])).get(id))
}

/**
 * Compare-and-set: the batch must still have the version the caller saw (when sent) and be in one of `from`. Bumps the
 * version (and writes `data`) under that condition; runs FIRST in every change, so the row lock it takes serialises
 * two changes of one batch and the loser is refused before it writes anything.
 */
async function claim(tx: Tx, id: string, opts: { version?: number; from: readonly PickBatchStatus[]; data?: Prisma.PickBatchUpdateManyMutationInput; what: string }) {
  const seen = await tx.pickBatch.findUnique({ where: { id }, select: { version: true, status: true } })
  if (!seen) throw new PickBatchRefusal('NOT_FOUND', 404, 'This pick batch does not exist.')
  if (opts.version !== undefined && opts.version !== seen.version) {
    throw new PickBatchRefusal('STALE_VERSION', 409, 'This pick batch was changed by someone else. Reload it and try again.', { version: seen.version, status: seen.status })
  }
  if (!opts.from.includes(seen.status as PickBatchStatus)) {
    throw new PickBatchRefusal('WRONG_STATUS', 409, `This pick batch is ${seen.status.toLowerCase()}: it cannot be ${opts.what}.`, { status: seen.status })
  }
  const moved = await tx.pickBatch.updateMany({
    where: { id, version: seen.version, status: { in: [...opts.from] } },
    data: { ...(opts.data ?? {}), version: { increment: 1 } },
  })
  if (moved.count !== 1) {
    const now = await tx.pickBatch.findUnique({ where: { id }, select: { version: true, status: true } })
    throw new PickBatchRefusal('STALE_VERSION', 409, 'This pick batch was changed by someone else. Reload it and try again.', { version: now?.version, status: now?.status })
  }
  return tx.pickBatch.findUniqueOrThrow({ where: { id } })
}

async function announce(tx: Tx, batch: { id: string; status: string; warehouseId: string }, shipmentIds: string[]) {
  await publishEvent(tx, 'pick_batch.changed', { batchId: batch.id, status: batch.status as PickBatchStatus, warehouseId: batch.warehouseId, shipmentIds: shipmentIds.slice(0, PICK_BATCH_MAX) })
}

/** After the commit: the Outbound screens re-read these shipments. */
async function hintShipments(ids: string[], status?: string) {
  if (ids.length === 0) return
  const { publishOutboundEvent } = await import('../outbound-events.service.js')
  const ts = Date.now()
  for (const shipmentId of ids) publishOutboundEvent({ type: 'shipment.updated', shipmentId, ...(status ? { status } : {}), ts })
}

// ── reads ─────────────────────────────────────────────────────────────────────────────────────────────────────────

/** Newest first, cursor paging on id; `counts` per status for the same warehouse / picker filter. */
export async function listPickBatches(opts: { status?: string[]; warehouseId?: string; assignedTo?: string; cursor?: string; limit?: number }) {
  const bad = (opts.status ?? []).filter((s) => !isPickBatchStatus(s))
  if (bad.length) throw new PickBatchRefusal('BAD_INPUT', 400, `status must be among ${PICK_BATCH_STATUSES.join(', ')}.`)
  const take = Math.min(200, Math.max(1, opts.limit ?? 50))
  const scope: Prisma.PickBatchWhereInput = {
    ...(opts.warehouseId ? { warehouseId: opts.warehouseId } : {}),
    ...(opts.assignedTo ? { assignedToUserId: opts.assignedTo } : {}),
  }
  const where: Prisma.PickBatchWhereInput = { ...scope, ...(opts.status?.length ? { status: { in: opts.status } } : {}) }
  const rows = await prisma.pickBatch.findMany({
    where,
    include: batchInclude,
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    take: take + 1,
    ...(opts.cursor ? { cursor: { id: opts.cursor }, skip: 1 } : {}),
  })
  const page = rows.slice(0, take)
  const counts = await countsOf(prisma, page.map((b) => b.id))
  const byStatus = await prisma.pickBatch.groupBy({ by: ['status'], where: scope, _count: { _all: true } })
  const statusCounts = Object.fromEntries(PICK_BATCH_STATUSES.map((s) => [s, byStatus.find((g) => g.status === s)?._count._all ?? 0])) as Record<PickBatchStatus, number>
  return {
    rows: page.map((b) => present(b, counts.get(b.id))),
    counts: statusCounts,
    nextCursor: rows.length > take ? page[page.length - 1]!.id : null,
  }
}

/**
 * The batch, its pick to pile (one row per SKU, summed, in walk order) and its shipments order by order — the lines from
 * the same builder as the pick list (pick-lines.ts). Binned shipments are left out.
 */
export async function getPickBatch(id: string) {
  const batch = await readBatch(prisma, id)
  const shipments = await loadPickShipments({ pickBatchId: id, deletedAt: null }, PICK_BATCH_MAX)
  const orders = await pickRows(shipments)
  const pile = pilePickLines(orders.flatMap((o) => o.items.map((it) => ({
    shipmentId: o.shipmentId, productId: it.productId, sku: it.sku, productName: it.productName, quantity: it.quantity, location: it.location,
  }))))
  return { batch, pile, orders }
}

// ── create ────────────────────────────────────────────────────────────────────────────────────────────────────────

export async function createPickBatch(input: { warehouseId?: unknown; shipmentIds?: unknown; mode?: unknown; assignedToUserId?: unknown; notes?: unknown; actor: string }) {
  const warehouseId = typeof input.warehouseId === 'string' ? input.warehouseId.trim() : ''
  if (!warehouseId) throw new PickBatchRefusal('BAD_INPUT', 400, 'warehouseId is required: a batch picks in one warehouse.')
  const ids = shipmentIdList(input.shipmentIds, 'A pick batch')
  if (input.mode !== undefined && input.mode !== null && !isPickBatchMode(input.mode)) throw new PickBatchRefusal('BAD_INPUT', 400, 'mode must be PILE or ORDER.')
  const notes = notesOf(input.notes) ?? null

  // Two creates of the same day may pick the same code: the unique key refuses one, which then takes the next.
  for (let attempt = 0; ; attempt++) {
    try {
      const done = await prisma.$transaction(async (tx) => {
        const warehouse = await tx.warehouse.findUnique({ where: { id: warehouseId }, select: { id: true } })
        if (!warehouse) throw new PickBatchRefusal('UNKNOWN_WAREHOUSE', 400, `There is no warehouse ${warehouseId}.`)
        await lockShipments(tx, ids)
        const rows = await tx.shipment.findMany({ where: { id: { in: ids } }, select: SHIPMENT_FIELDS })
        const byId = new Map(rows.map((r) => [r.id, r]))
        const refused: Array<{ shipmentId: string; reason: PickBatchRefusalReason; why: string }> = []
        for (const shipmentId of ids) {
          const row = byId.get(shipmentId)
          const reason = pickBatchRefusal(row ? { ...row, waits: !!row.order && stopsParcel(row.order), pickBatchStatus: row.pickBatch?.status ?? null } : null, warehouseId)
          if (reason) refused.push({ shipmentId, reason, why: PICK_BATCH_REFUSAL_WORDS[reason] })
        }
        if (refused.length) {
          throw new PickBatchRefusal('NOT_ELIGIBLE', 409, refused.length === 1
            ? `A shipment cannot go in this batch: ${refused[0]!.why}`
            : `${refused.length} shipments cannot go in this batch. Take them out and try again.`, { refused })
        }
        const picker = await resolvePicker(tx, input.assignedToUserId)
        const now = new Date()
        const used = await tx.pickBatch.findMany({ where: { code: { startsWith: pickBatchCodePrefix(now) } }, select: { code: true } })
        const mode = isPickBatchMode(input.mode) ? input.mode : defaultPickMode(rows.map((r) => r._count.items))
        const batch = await tx.pickBatch.create({
          data: {
            code: nextPickBatchCode(used.map((u) => u.code), now),
            warehouseId,
            status: 'OPEN',
            mode,
            assignedToUserId: picker?.assignedToUserId ?? null,
            assignedToName: picker?.assignedToName ?? null,
            createdById: input.actor,
            notes,
          },
        })
        const taken = await tx.shipment.updateMany({ where: { id: { in: ids } }, data: { pickBatchId: batch.id } })
        if (taken.count !== ids.length) throw new Error(`pick batch create: took ${taken.count} of ${ids.length} locked shipments`)
        await announce(tx, batch, ids)
        return batch.id
      })
      await hintShipments(ids)
      return readBatch(prisma, done)
    } catch (error) {
      if (attempt < 4 && error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') continue
      throw error
    }
  }
}

// ── update ────────────────────────────────────────────────────────────────────────────────────────────────────────

/** Picker, mode, notes, and OPEN → PICKING (`status: 'PICKING'`, stamps startedAt). OPEN / PICKING only. */
export async function updatePickBatch(id: string, input: { version?: unknown; assignedToUserId?: unknown; mode?: unknown; notes?: unknown; status?: unknown }) {
  const version = wholeVersion(input.version)
  if (input.mode !== undefined && !isPickBatchMode(input.mode)) throw new PickBatchRefusal('BAD_INPUT', 400, 'mode must be PILE or ORDER.')
  if (input.status !== undefined && input.status !== 'PICKING') throw new PickBatchRefusal('BAD_INPUT', 400, "status may only be 'PICKING' here: use /picked or /cancel to close a batch.")
  await prisma.$transaction(async (tx) => {
    const picker = await resolvePicker(tx, input.assignedToUserId)
    const notes = notesOf(input.notes)
    const start = input.status === 'PICKING'
    const seen = await tx.pickBatch.findUnique({ where: { id }, select: { status: true } })
    if (start && seen && seen.status !== 'PICKING' && !canMovePickBatch(seen.status, 'PICKING')) {
      throw new PickBatchRefusal('WRONG_STATUS', 409, `This pick batch is ${seen.status.toLowerCase()}: it cannot be started.`, { status: seen.status })
    }
    const startNow = start && seen?.status === 'OPEN'
    const batch = await claim(tx, id, {
      version,
      from: OPEN_PICK_BATCH_STATUSES,
      what: 'changed (only an open batch can be changed)',
      data: {
        ...(picker ?? {}),
        ...(isPickBatchMode(input.mode) ? { mode: input.mode } : {}),
        ...(notes !== undefined ? { notes } : {}),
        ...(startNow ? { status: 'PICKING', startedAt: new Date() } : {}),
      },
    })
    await announce(tx, batch, [])
  })
  return readBatch(prisma, id)
}

// ── picked ────────────────────────────────────────────────────────────────────────────────────────────────────────

/**
 * Mark the batch picked: each DRAFT / READY_TO_PICK shipment in it → PICKED (the state table decides, the write is
 * conditional on the status read under the row lock), pickedAt now, pickedBy the signed-in user, version + 1. Held,
 * binned or moved-on shipments are skipped and listed. The batch → PICKED. No stock is moved and no reservation changes.
 *
 * An order that a person must look at first ("The buyer wants size 43, not 42") is left out with its reason, unless `along` names its
 * shipment: a person saw the reason and takes it along. When only such orders are left to pick, nothing is written and the batch stays open.
 */
export async function markPickBatchPicked(id: string, input: { version?: unknown; actorUserId: string; along?: unknown }) {
  const version = wholeVersion(input.version)
  const along = new Set(Array.isArray(input.along) ? input.along.filter((one): one is string => typeof one === 'string') : [])
  const inside = await prisma.shipment.findMany({ where: { pickBatchId: id, deletedAt: null, status: { in: [...PICKABLE_SHIPMENT_STATUSES] } }, select: { id: true, orderId: true, order: { select: { channelOrderId: true } } } })
  const asks = await asksOf(inside.filter((s) => !along.has(s.id)).map((s) => s.orderId))
  const waits = new Map(inside.flatMap((s) => { const why = !along.has(s.id) && s.orderId ? asks.get(s.orderId) : undefined; return why ? [[s.id, { why, number: s.order?.channelOrderId ?? s.id }] as const] : [] }))
  const result = await prisma.$transaction(async (tx) => {
    const now = new Date()
    const batch = await claim(tx, id, { version, from: OPEN_PICK_BATCH_STATUSES, data: { status: 'PICKED', pickedAt: now }, what: 'marked picked' })
    const members = await tx.shipment.findMany({ where: { pickBatchId: id }, select: { id: true } })
    const ids = members.map((m) => m.id)
    await lockShipments(tx, ids)
    const rows = await tx.shipment.findMany({ where: { id: { in: ids }, pickBatchId: id }, select: { id: true, status: true, heldAt: true, deletedAt: true } })
    const skipped: Array<{ shipmentId: string; status: string; reason: string; /** ASK_FIRST: why a person must look first. */ why?: string }> = []
    const byFrom = new Map<string, string[]>()
    for (const r of rows) {
      const skip = pickBatchSkipReason(r)
      if (skip || !canTransition(r.status, 'PICKED')) {
        skipped.push({ shipmentId: r.id, status: r.status, reason: skip ?? 'STATUS' })
        continue
      }
      const wait = waits.get(r.id)
      if (wait) { skipped.push({ shipmentId: r.id, status: r.status, reason: 'ASK_FIRST', why: wait.why }); continue }
      byFrom.set(r.status, [...(byFrom.get(r.status) ?? []), r.id])
    }
    const looks = skipped.flatMap((s) => (s.reason === 'ASK_FIRST' ? [waits.get(s.shipmentId)!] : []))
    if (byFrom.size === 0 && looks.length) {
      throw new PickBatchRefusal('ASK_FIRST', 409, `Look at ${looks.length === 1 ? 'this order' : 'these orders'} first: ${looks.slice(0, 5).map((one) => `${one.number} (${one.why})`).join(', ')}${looks.length > 5 ? ` and ${looks.length - 5} more` : ''}. Nothing was marked.`)
    }
    const picked: string[] = []
    for (const [from, group] of byFrom) {
      // Outbound T1 — conditional on the status read (the rows are locked, so the count is exact).
      const moved = await tx.shipment.updateMany({
        where: { id: { in: group }, status: from as never, pickBatchId: id, heldAt: null, deletedAt: null },
        data: { status: 'PICKED', pickedAt: now, pickedBy: input.actorUserId, version: { increment: 1 } },
      })
      if (moved.count !== group.length) throw new Error(`pick batch picked: moved ${moved.count} of ${group.length} locked shipments`)
      picked.push(...group)
    }
    // What is left out for a person goes back to the queue, as with "Remove from batch": the batch is closed now.
    if (looks.length) await tx.shipment.updateMany({ where: { id: { in: skipped.filter((s) => s.reason === 'ASK_FIRST').map((s) => s.shipmentId) }, pickBatchId: id }, data: { pickBatchId: null } })
    await announce(tx, batch, rows.map((r) => r.id))
    return { picked, skipped }
  })
  await hintShipments(result.picked, 'PICKED')
  return { batch: await readBatch(prisma, id), picked: result.picked.length, pickedShipmentIds: result.picked, skipped: result.skipped }
}

// ── remove ────────────────────────────────────────────────────────────────────────────────────────────────────────

/**
 * Take shipments out ("not picked"): they go back to the queue. OPEN / PICKING only; a shipment not in this batch, or
 * already picked, is refused (409 NOT_IN_BATCH) and nothing changes. When no pickable shipment is left the batch
 * closes: PICKED when one of its shipments was picked, else CANCELLED (an empty batch was never picked).
 */
export async function removeFromPickBatch(id: string, input: { version?: unknown; shipmentIds?: unknown }) {
  const version = input.version === undefined || input.version === null ? undefined : wholeVersion(input.version)
  const ids = shipmentIdList(input.shipmentIds, 'Taking shipments out')
  await prisma.$transaction(async (tx) => {
    const batch = await claim(tx, id, { version, from: OPEN_PICK_BATCH_STATUSES, what: 'changed (only an open batch can be changed)' })
    await lockShipments(tx, ids)
    const rows = await tx.shipment.findMany({ where: { id: { in: ids } }, select: { id: true, status: true, pickBatchId: true } })
    const notIn = ids.filter((sid) => {
      const r = rows.find((x) => x.id === sid)
      return !r || r.pickBatchId !== id || !(PICKABLE_SHIPMENT_STATUSES as readonly string[]).includes(r.status)
    })
    if (notIn.length) {
      throw new PickBatchRefusal('NOT_IN_BATCH', 409, 'Only unpicked shipments of this batch can be taken out.', { shipmentIds: notIn })
    }
    await tx.shipment.updateMany({ where: { id: { in: ids }, pickBatchId: id }, data: { pickBatchId: null } })
    const left = await tx.shipment.findMany({ where: { pickBatchId: id, deletedAt: null }, select: { status: true } })
    let status = batch.status
    if (!left.some((s) => (PICKABLE_SHIPMENT_STATUSES as readonly string[]).includes(s.status))) {
      status = left.length > 0 ? 'PICKED' : 'CANCELLED'
      await tx.pickBatch.update({ where: { id }, data: status === 'PICKED' ? { status, pickedAt: new Date() } : { status, cancelledAt: new Date() } })
    }
    await announce(tx, { ...batch, status }, ids)
  })
  await hintShipments(ids)
  return readBatch(prisma, id)
}

// ── cancel ────────────────────────────────────────────────────────────────────────────────────────────────────────

/** OPEN / PICKING → CANCELLED; its unpicked shipments (DRAFT / READY_TO_PICK) are freed for another batch. */
export async function cancelPickBatch(id: string, input: { version?: unknown }) {
  const version = wholeVersion(input.version)
  const freed = await prisma.$transaction(async (tx) => {
    const batch = await claim(tx, id, { version, from: OPEN_PICK_BATCH_STATUSES, data: { status: 'CANCELLED', cancelledAt: new Date() }, what: 'cancelled' })
    const members = await tx.shipment.findMany({ where: { pickBatchId: id }, select: { id: true } })
    await lockShipments(tx, members.map((m) => m.id))
    const unpicked = await tx.shipment.findMany({ where: { pickBatchId: id, status: { in: [...PICKABLE_SHIPMENT_STATUSES] } }, select: { id: true } })
    const freedIds = unpicked.map((s) => s.id)
    if (freedIds.length) await tx.shipment.updateMany({ where: { id: { in: freedIds }, pickBatchId: id }, data: { pickBatchId: null } })
    await announce(tx, batch, freedIds)
    return freedIds
  })
  await hintShipments(freed)
  return { batch: await readBatch(prisma, id), freed: freed.length }
}
