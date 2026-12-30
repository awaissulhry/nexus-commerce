/**
 * Claude tools for fulfilment, PR 6 — the changes of own orders that wait to ship (plan: mcp-tools/plan.md):
 *
 *   update-pick-batch   make, change, start, mark picked, take shipments out of, or cancel a pick batch
 *   hold-orders         hold or release the shipments of whole orders, snooze orders or wake them
 *
 * They write through the services the Outbound pages use (pick-batch.service.ts, ship-queue-actions.service.ts), only in
 * the caller's business. No stock moves, no carrier or channel is called. Which actions a person always decides:
 * person-locks.ts.
 */
import { z } from 'zod'
import { FEATURES as F } from '@nexus/shared/permissions'
import { PICK_BATCH_MODE_WORDS, PICK_BATCH_MODES, PICK_BATCH_REFUSAL_WORDS, PICKABLE_SHIPMENT_STATUSES, defaultPickMode, isOpenPickBatch, pickBatchRefusal, pickBatchSkipReason, type PickBatchMode } from '@nexus/shared/pick-batch'
import prisma from '../../../db.js'
import { cancelPickBatch, createPickBatch, listPickers, markPickBatchPicked, NOTES_MAX, PickBatchRefusal, removeFromPickBatch, updatePickBatch, type PickBatchView } from '../../fulfillment/pick-batch.service.js'
import { blockOf, openAtChannel, openHoldOf, stopsParcel, waitOf, waitTime, WAIT_SELECT } from '../../fulfillment/order-wait.js'
import { holdOrders, releaseOrders, SNOOZE_MAX_DAYS, snoozeOrders, wakeOrders, type MoveOptions } from '../../fulfillment/ship-queue-actions.service.js'
import { holdsUnrecordedLabel } from '../../fulfillment/shipment.service.js'
import { canTransition } from '../../fulfillment/shipment-state.js'
import { personLockOf, type PersonLockedTool } from '../person-locks.js'
import type { AgentTool, ToolChange, ToolContext, ToolResult } from '../tool-types.js'
import { ASK_FIRST_WORDS, readAsks, strayTakeAlong, takeAlongArg, type Asks } from './ask-first.js'
import { staleRefusal } from './stale-preview.js'

const idArg = z.string().trim().min(1).max(64)
const lower = (value: unknown) => (typeof value === 'string' ? value.trim().toLowerCase() : value)
const upper = (value: unknown) => (typeof value === 'string' ? value.trim().toUpperCase() : value)
const iso = (date: Date | null | undefined) => date?.toISOString() ?? null
const NOT_YET = 'Nothing changes until a person approves this.'

/** A refusal in plain words: nothing was changed. */
class Wrong extends Error {}
async function answer(work: () => Promise<ToolResult>): Promise<ToolResult> {
  try {
    return await work()
  } catch (error) {
    if (error instanceof Wrong || error instanceof PickBatchRefusal) {
      const refused = (error as PickBatchRefusal).details?.refused as Array<{ shipmentId: string; why: string }> | undefined
      return { ok: false, error: refused?.length ? `${error.message} ${named(refused)}` : error.message }
    }
    throw error
  }
}
const named = (list: Array<{ shipmentId: string; why: string }>) =>
  `${list.slice(0, 10).map((r) => `${r.shipmentId}: ${r.why}`).join(' ')}${list.length > 10 ? ` And ${list.length - 10} more.` : ''}`

/** The signed-in person a change is written down for. */
function actorOf(ctx: ToolContext): string {
  if (!ctx.userId) throw new Wrong('This change is written down with the name of a signed-in person, and there is none.')
  return ctx.userId
}
const contract = (tool: PersonLockedTool) => ({
  category: 'fulfillment' as const, riskTier: 'medium' as const, readOnly: false, openWorld: false, alwaysPersonFor: personLockOf(tool),
})

/* ── update-pick-batch ────────────────────────────────────────────────────────────────────────── */

const BATCH_ACTIONS = ['create', 'change', 'start', 'picked', 'remove', 'cancel'] as const
const MAX_IN_CALL = 250
interface BatchArgs {
  action: (typeof BATCH_ACTIONS)[number]
  batchId?: string
  warehouseId?: string
  shipmentIds?: string[]
  mode?: PickBatchMode
  pickerId?: string | null
  notes?: string | null
  takeAlong?: string[]
}
const BATCH_FIELDS: Record<BatchArgs['action'], ReadonlyArray<keyof BatchArgs>> = {
  create: ['warehouseId', 'shipmentIds', 'mode', 'pickerId', 'notes', 'takeAlong'],
  change: ['batchId', 'mode', 'pickerId', 'notes'],
  start: ['batchId'],
  picked: ['batchId'],
  remove: ['batchId', 'shipmentIds'],
  cancel: ['batchId'],
}

async function pickerName(pickerId: string | null | undefined): Promise<string | null> {
  if (!pickerId) return null
  const found = (await listPickers()).pickers.find((p) => p.userId === pickerId)
  if (!found) throw new Wrong('Picker not found: name an active member of this business (pick-batches with pickers: true).')
  return found.name
}
const shipmentFacts = {
  id: true, status: true, warehouseId: true, heldAt: true, deletedAt: true, labelUrl: true, sendcloudParcelId: true, carrierShipmentId: true, labelAttemptId: true,
  pickBatch: { select: { status: true } }, order: { select: { id: true, channelOrderId: true, ...WAIT_SELECT } }, items: { select: { quantity: true } },
} as const

async function planBatch(a: BatchArgs): Promise<{ version: number | null; preview: Record<string, unknown> }> {
  const extra = (['batchId', 'warehouseId', 'shipmentIds', 'mode', 'pickerId', 'notes', 'takeAlong'] as const).filter((key) => a[key] !== undefined && !BATCH_FIELDS[a.action].includes(key))
  if (extra.length) throw new Wrong(`${extra.join(', ')}: not for ${a.action}.`)
  if (a.shipmentIds && new Set(a.shipmentIds).size !== a.shipmentIds.length) throw new Wrong('A shipment is named twice.')

  if (a.action === 'create') {
    if (!a.warehouseId || !a.shipmentIds) throw new Wrong('create needs warehouseId and shipmentIds: a batch picks in one warehouse.')
    const stray = strayTakeAlong(a.takeAlong, a.shipmentIds, 'shipmentIds')
    if (stray) throw new Wrong(stray)
    const [warehouse, asked] = await Promise.all([
      prisma.warehouse.findFirst({ where: { id: a.warehouseId }, select: { id: true, code: true } }),
      prisma.shipment.findMany({ where: { id: { in: a.shipmentIds } }, select: shipmentFacts }),
    ])
    if (!warehouse) throw new Wrong('Warehouse not found.')
    const refused = a.shipmentIds.flatMap((shipmentId) => {
      const row = asked.find((r) => r.id === shipmentId)
      const why = pickBatchRefusal(row ? { ...row, waits: !!row.order && stopsParcel(row.order), pickBatchStatus: row.pickBatch?.status ?? null } : null, warehouse.id)
      return why ? [{ shipmentId, why: PICK_BATCH_REFUSAL_WORDS[why] }] : []
    })
    if (refused.length) throw new Wrong(`These shipments cannot go in the batch. ${named(refused)}`)
    const asks = await readAsks(asked.map((row) => row.order))
    const rows = asked.filter((row) => !row.order || !asks.staysOut(row.order, !!a.takeAlong?.includes(row.id)))
    if (!rows.length) throw new Wrong(`No shipment is left for the batch. ${asks.refusal()}`)
    const mode = a.mode ?? defaultPickMode(rows.map((r) => r.items.length))
    const units = rows.reduce((n, r) => n + r.items.reduce((m, it) => m + it.quantity, 0), 0)
    const picker = await pickerName(a.pickerId)
    return {
      version: null,
      preview: {
        action: a.action, summary: `Make a pick batch of ${rows.length} shipments (${units} units) in ${warehouse.code}, ${PICK_BATCH_MODE_WORDS[mode]}${picker ? `, for ${picker}` : ''}.`,
        batch: { warehouse: warehouse.code, mode, picker, notes: a.notes ?? null },
        shipments: a.shipmentIds.flatMap((id) => { const r = rows.find((x) => x.id === id); return r ? [{ shipmentId: id, order: r.order?.channelOrderId ?? null, status: r.status, units: r.items.reduce((m, it) => m + it.quantity, 0) }] : [] }),
        ...asks.fields(),
        note: `No stock moves. ${NOT_YET}`,
      },
    }
  }

  if (!a.batchId) throw new Wrong(`${a.action} needs batchId (from pick-batches).`)
  const [batch, members] = await Promise.all([
    prisma.pickBatch.findFirst({ where: { id: a.batchId }, select: { id: true, code: true, status: true, mode: true, assignedToUserId: true, assignedToName: true, notes: true, version: true, warehouse: { select: { code: true } } } }),
    prisma.shipment.findMany({ where: { pickBatchId: a.batchId }, select: shipmentFacts, orderBy: { id: 'asc' } }),
  ])
  if (!batch) throw new Wrong('Pick batch not found.')
  if (!isOpenPickBatch(batch.status)) throw new Wrong(`Pick batch ${batch.code} is ${batch.status.toLowerCase()}: only an open one can change.`)
  const view = { id: batch.id, code: batch.code, warehouse: batch.warehouse.code, status: batch.status, mode: batch.mode, picker: batch.assignedToName, notes: batch.notes, version: batch.version }
  const brief = (row: (typeof members)[number], why?: string) => ({ shipmentId: row.id, order: row.order?.channelOrderId ?? null, status: row.status, ...(why ? { why } : {}) })
  const pickable = (row: { status: string }) => (PICKABLE_SHIPMENT_STATUSES as readonly string[]).includes(row.status)
  const base = { action: a.action, batch: view, note: `No stock moves. ${NOT_YET}` }
  const asks = await readAsks(members.map((row) => row.order))
  /** The reasons of these shipments. They are in the batch already, so nobody can leave one out here: take it out with remove. */
  const reasons = (rows: typeof members, goesOn: boolean) => { for (const { order } of rows) if (order) (goesOn ? asks.goesOn : asks.about)(order); return asks.fields() }

  if (a.action === 'change') {
    const changes: Record<string, { from: unknown; to: unknown }> = {}
    if (a.mode !== undefined && a.mode !== batch.mode) changes.mode = { from: batch.mode, to: a.mode }
    if (a.pickerId !== undefined && (a.pickerId ?? null) !== batch.assignedToUserId) changes.picker = { from: batch.assignedToName, to: await pickerName(a.pickerId) }
    if (a.notes !== undefined && (a.notes || null) !== batch.notes) changes.notes = { from: batch.notes, to: a.notes || null }
    if (!Object.keys(changes).length) throw new Wrong('Nothing to change: the batch has these values now.')
    return { version: batch.version, preview: { ...base, summary: `Change pick batch ${batch.code}: ${Object.keys(changes).join(', ')}.`, changes, ...reasons(members.filter(pickable), false) } }
  }
  if (a.action === 'start') {
    if (batch.status !== 'OPEN') throw new Wrong(`Pick batch ${batch.code} was started already.`)
    return { version: batch.version, preview: { ...base, summary: `Start pick batch ${batch.code}.`, ...reasons(members.filter(pickable), true) } }
  }
  if (a.action === 'picked') {
    const skip = (row: (typeof members)[number]) => pickBatchSkipReason(row)
    const moves = members.filter((row) => !skip(row))
    const left = members.filter((row) => skip(row))
    if (!moves.length) throw new Wrong(`Pick batch ${batch.code} has no shipment left to pick.`)
    return {
      version: batch.version,
      preview: {
        ...base, summary: `Write down that ${moves.length} shipments of pick batch ${batch.code} were picked, and close the batch.${left.length ? ` ${left.length} are left out.` : ''}`,
        ...reasons(moves, true), shipments: moves.map((row) => brief(row)), leftOut: left.map((row) => brief(row, skip(row) === 'HELD' ? 'on hold' : skip(row) === 'BINNED' ? 'in Trash' : 'already further')),
        warning: 'Only when a person picked the goods: it is written down with the name of the person who asked.',
      },
    }
  }
  if (a.action === 'remove') {
    if (!a.shipmentIds) throw new Wrong('remove needs shipmentIds.')
    const bad = a.shipmentIds.filter((id) => !members.some((row) => row.id === id && pickable(row)))
    if (bad.length) throw new Wrong(`Not in this batch, or already picked: ${bad.slice(0, 10).join(', ')}.`)
    const out = members.filter((row) => a.shipmentIds!.includes(row.id))
    const closes = !members.some((row) => !row.deletedAt && pickable(row) && !a.shipmentIds!.includes(row.id))
    return { version: batch.version, preview: { ...base, summary: `Take ${out.length} shipments out of pick batch ${batch.code}; they go back to the queue.${closes ? ' Nothing is left to pick, so the batch closes.' : ''}`, shipments: out.map((row) => brief(row)), ...reasons(out, false) } }
  }
  const freed = members.filter(pickable)
  return { version: batch.version, preview: { ...base, summary: `Cancel pick batch ${batch.code}: ${freed.length} unpicked shipments go back to the queue.`, shipments: freed.map((row) => brief(row)), ...reasons(freed, false) } }
}

const batchState = (batch: Pick<PickBatchView, 'id' | 'status' | 'version'>) => ({ batchId: batch.id, status: String(batch.status), version: batch.version })
const BATCH_MATERIAL = ['batch', 'shipments', 'leftOut', 'changes']

const updatePickBatchTool: AgentTool = {
  ...contract('update-pick-batch'),
  name: 'update-pick-batch',
  title: 'Make or change a pick batch',
  input: z.object({
    action: z.preprocess(lower, z.enum(BATCH_ACTIONS)).describe('create, change (mode, picker, notes), start, picked (the goods were picked), remove (take shipments out) or cancel'),
    batchId: idArg.optional().describe('every action but create: the batch, from pick-batches'),
    warehouseId: idArg.optional().describe('create: the one warehouse the batch picks in'),
    shipmentIds: z.array(idArg).min(1).max(MAX_IN_CALL).optional().describe(`create or remove: the shipments (at most ${MAX_IN_CALL})`),
    takeAlong: takeAlongArg('shipmentIds (create)', MAX_IN_CALL),
    mode: z.preprocess(upper, z.enum(PICK_BATCH_MODES)).optional().describe('create or change: PILE (one line per SKU) or ORDER (shipment by shipment); left out, Nexus chooses'),
    pickerId: idArg.nullable().optional().describe('create or change: who picks, from pick-batches with pickers: true; null = nobody'),
    notes: z.string().trim().max(NOTES_MAX).nullable().optional().describe('create or change: a note for the picker; null clears it'),
  }),
  requires: [F.inventoryAdjust],
  alwaysAsk: true,
  reversibility: 'partial',
  maxClaudeTrust: 'ask',
  description:
    'Pick batches (shipments picked together): make one from shipments of one warehouse that are not picked, held or labelled; change its picker, mode or notes; start it; '
    + 'write down that it was picked; take shipments out; or cancel it. Say "picked" only when the person told you the goods were picked. No stock moves. '
    + `Undo of create cancels the batch; the other actions are not put back. A person approves each request in Nexus. For create: ${ASK_FIRST_WORDS}`,
  undo: {
    async current(change: ToolChange) {
      const { batchId } = change.after as { batchId: string }
      const now = await prisma.pickBatch.findFirst({ where: { id: batchId }, select: { id: true, status: true, version: true } })
      return now ? batchState(now as never) : { batchId, status: 'gone', version: 0 }
    },
    request(change: ToolChange) {
      if ((change.before as { action?: string }).action !== 'create') return { refusal: 'This step is not put back by Claude: change the batch in Nexus, or make a new one.' }
      return { tool: 'update-pick-batch', args: { action: 'cancel', batchId: (change.after as { batchId: string }).batchId } }
    },
  },
  handler: (args) => answer(async () => ({ ok: true, preview: (await planBatch(args as unknown as BatchArgs)).preview })),
  execute: (args, ctx) => answer(async () => {
    const a = args as unknown as BatchArgs
    const actor = actorOf(ctx)
    const { version, preview } = await planBatch(a)
    const shipmentIds = (preview.shipments as Array<{ shipmentId: string }> | undefined)?.map((one) => one.shipmentId)
    const stale = staleRefusal(ctx.approvedPreview, preview, BATCH_MATERIAL, 'the pick batch or a shipment')
    if (stale) return { ok: false, error: stale }
    const id = a.batchId!
    let batch: PickBatchView
    let more: Record<string, unknown> = {}
    if (a.action === 'create') batch = await createPickBatch({ warehouseId: a.warehouseId, shipmentIds, mode: a.mode, assignedToUserId: a.pickerId ?? undefined, notes: a.notes ?? undefined, actor })
    else if (a.action === 'change') batch = await updatePickBatch(id, { version, mode: a.mode, assignedToUserId: a.pickerId, notes: a.notes })
    else if (a.action === 'start') batch = await updatePickBatch(id, { version, status: 'PICKING' })
    else if (a.action === 'picked') {
      // The preview named each order that a person must look at first, with its reason; the person said yes to all of them.
      const out = await markPickBatchPicked(id, { version, actorUserId: actor, along: shipmentIds })
      batch = out.batch
      more = { picked: out.picked, leftOut: out.skipped }
    } else if (a.action === 'remove') batch = await removeFromPickBatch(id, { version, shipmentIds: a.shipmentIds })
    else {
      const out = await cancelPickBatch(id, { version })
      batch = out.batch
      more = { backInQueue: out.freed }
    }
    return {
      ok: true,
      data: { batchId: batch.id, code: batch.code, status: batch.status, shipments: batch.shipments, units: batch.units, ...more },
      change: { before: { action: a.action, batchId: a.batchId ?? null }, after: batchState(batch) },
    }
  }),
}

/* ── hold-orders ──────────────────────────────────────────────────────────────────────────────── */

const HOLD_ACTIONS = ['hold', 'hold-started', 'release', 'snooze', 'wake'] as const
/** The undo of a hold or a release is one update-shipment call, which takes 50 shipments. */
const MAX_HOLD = 50
interface HoldArgs {
  action: (typeof HOLD_ACTIONS)[number]
  orderIds: string[]
  reason?: string
  until?: string
  untils?: Array<{ orderId: string; until: string | null }>
  takeAlong?: string[]
}
interface HoldStep { shipmentId: string; orderId: string; order: string; from: { status: string; heldReason: string | null; pickBatchId: string | null }; to: { status: string; heldReason: string | null } }
interface SnoozeStep { orderId: string; order: string; from: string | null; to: string | null }
interface HoldPlan { shipments: HoldStep[]; orders: SnoozeStep[]; skipped: Array<{ orderId: string; reason: string }>; asks: Asks }

const dateArg = (what: string) => z.string().trim().max(40).refine((v) => !Number.isNaN(Date.parse(v)), 'a date and time, like 2026-12-18T09:00:00Z').describe(what)

async function planHold(a: HoldArgs, now = new Date()): Promise<HoldPlan> {
  if (new Set(a.orderIds).size !== a.orderIds.length) throw new Wrong('An order is named twice.')
  const holds = a.action === 'hold' || a.action === 'hold-started'
  if (a.reason && !holds) throw new Wrong(`reason: not for ${a.action}.`)
  if ((a.until || a.untils) && a.action !== 'snooze') throw new Wrong(`until: not for ${a.action}.`)
  if (a.takeAlong && a.action !== 'release') throw new Wrong(`takeAlong: not for ${a.action}.`)
  const stray = strayTakeAlong(a.takeAlong, a.orderIds, 'orderIds')
  if (stray) throw new Wrong(stray)
  if (holds && !a.reason) throw new Wrong('reason is required: one short sentence, so the next person knows why.')
  if (a.action === 'snooze' && !a.until === !a.untils) throw new Wrong('snooze needs until (one time for all the orders), or untils (one per order).')
  const orders = await prisma.order.findMany({
    where: { id: { in: a.orderIds }, deletedAt: null },
    select: {
      id: true, channelOrderId: true, status: true, ...WAIT_SELECT,
      shipments: { where: { status: { not: 'CANCELLED' }, deletedAt: null }, orderBy: { id: 'asc' }, select: { id: true, status: true, heldReason: true, pickBatchId: true } },
    },
  })
  const missing = a.orderIds.filter((id) => !orders.some((o) => o.id === id))
  if (missing.length) throw new Wrong(`Order not found: ${missing.slice(0, 10).join(', ')}.`)
  const asks = await readAsks(orders)
  const plan: HoldPlan = { shipments: [], orders: [], skipped: [], asks }
  const list = a.orderIds.map((id) => orders.find((o) => o.id === id)!)

  if (holds || a.action === 'release') {
    for (const order of list) {
      const skip = (reason: string) => plan.skipped.push({ orderId: order.id, reason })
      // A late order without a shipment stands still itself (order-wait.ts UNTIL_RELEASED): a person sets and ends that, in Nexus.
      const open = openHoldOf(order)
      if (!order.shipments.length) { skip(open ? `somebody holds it until it is released (${open.reason}): a person releases it in Nexus` : order.shipByDate && order.shipByDate < now ? 'it is late and has no shipment yet: a person can hold it in Nexus (Orders, Hold)' : 'it has no shipment yet: snooze it, or make the shipment first'); continue }
      const held = order.shipments.filter((s) => s.status === 'ON_HOLD')
      const movable = a.action === 'release' ? held : order.shipments.filter((s) => s.status !== 'ON_HOLD' && canTransition(s.status, 'ON_HOLD'))
      if (!movable.length) { skip(a.action === 'release' ? 'it is not on hold' : held.length ? 'it is on hold already' : `its shipment is ${order.shipments[0].status}: void the label first`); continue }
      const started = movable.find((s) => s.status !== 'DRAFT' || s.pickBatchId)
      if (a.action === 'hold' && started) {
        throw new Wrong(`Order ${order.channelOrderId}: work on its shipment has started (${started.pickBatchId ? 'it is in a pick batch' : started.status}). A hold takes it out of that, and a release brings it back only as a new draft. Ask for hold-started, which a person always decides.`)
      }
      const paid = a.action === 'release' && movable.find((s) => holdsUnrecordedLabel(s.heldReason))
      if (paid) throw new Wrong(`Order ${order.channelOrderId}: a label was paid for shipment ${paid.id} but is not in Nexus. A person checks it at the carrier first and releases it in Nexus, or a second label could be bought.`)
      // A release lets the parcel go; a hold stops it, and that never waits because of a reason.
      if (a.action !== 'release') asks.about(order)
      else if (asks.staysOut(order, !!a.takeAlong?.includes(order.id))) continue
      for (const s of movable) {
        plan.shipments.push({
          shipmentId: s.id, orderId: order.id, order: order.channelOrderId, from: { status: s.status, heldReason: s.heldReason, pickBatchId: s.pickBatchId },
          to: a.action === 'release' ? { status: 'DRAFT', heldReason: null } : { status: 'ON_HOLD', heldReason: a.reason! },
        })
      }
    }
    if (plan.shipments.length > MAX_HOLD) throw new Wrong(`These orders have ${plan.shipments.length} shipments to move: at most ${MAX_HOLD} in one request.`)
  } else {
    if (a.untils && (a.untils.length !== a.orderIds.length || a.orderIds.some((id) => !a.untils!.some((u) => u.orderId === id)))) throw new Wrong('untils needs each order of orderIds once.')
    const running = (value: Date | null) => (value && value.getTime() > now.getTime() ? value.toISOString() : null)
    for (const order of list) {
      // The buyer was asked, or somebody holds it: only a person ends that, in Nexus, where the reason and the chat stand.
      const cancel = openAtChannel(order)
      if (cancel) { plan.skipped.push({ orderId: order.id, reason: `${cancel.reason}: it stands still until that is answered` }); continue }
      const block = blockOf(order)
      if (block) { plan.skipped.push({ orderId: order.id, reason: `${block.reason}: only a person can say “Ship anyway”` }); continue }
      const open = openHoldOf(order)
      if (open) { plan.skipped.push({ orderId: order.id, reason: `somebody holds it until it is released (${open.reason}): a person releases it in Nexus` }); continue }
      const wait = waitOf(order, now)
      if (wait) { plan.skipped.push({ orderId: order.id, reason: `its parcel waits until ${waitTime(wait.until)} (${wait.reason}): a person releases it in Nexus` }); continue }
      const from = running(order.shipSnoozedUntil)
      const asked = a.action === 'wake' ? null : a.until ?? a.untils!.find((u) => u.orderId === order.id)!.until
      if (a.until && Date.parse(a.until) <= now.getTime()) throw new Wrong('until must be in the future.')
      // In untils a time that has passed is the same as no snooze.
      const to = asked ? running(new Date(asked)) : null
      if (to && Date.parse(to) > now.getTime() + SNOOZE_MAX_DAYS * 86_400_000) throw new Wrong(`until may be at most ${SNOOZE_MAX_DAYS} days ahead.`)
      if (to && !['PENDING', 'PROCESSING'].includes(order.status)) plan.skipped.push({ orderId: order.id, reason: `it is ${order.status}: only an open order can be snoozed` })
      else if (from === to) plan.skipped.push({ orderId: order.id, reason: to ? 'it is snoozed until then already' : 'it is not snoozed' })
      else { asks.about(order); plan.orders.push({ orderId: order.id, order: order.channelOrderId, from, to }) }
    }
  }
  if (!plan.shipments.length && !plan.orders.length) {
    throw new Wrong([plan.skipped.length ? `Nothing to change: ${plan.skipped.slice(0, 10).map((s) => `${s.orderId} (${s.reason})`).join('; ')}.` : 'Nothing to change.', asks.refusal()].filter(Boolean).join(' '))
  }
  return plan
}

function holdPreview(a: HoldArgs, plan: HoldPlan) {
  const n = plan.shipments.length
  const orders = plan.orders.length
  const summary = a.action === 'release' ? `Release ${n} shipments: they can ship again.`
    : a.action === 'wake' ? `Wake ${orders} snoozed orders: they are back in the queue.`
      : a.action === 'snooze' ? `Snooze ${orders} orders${a.until ? ` until ${a.until}` : ''}: they leave the queue until then.`
        : `Hold ${n} shipments: "${a.reason}".`
  return {
    action: a.action, summary, shipments: plan.shipments, orders: plan.orders, skipped: plan.skipped, ...plan.asks.fields(),
    ...(a.action === 'hold-started' ? { warning: 'Picked, packed and batch work on these shipments is lost: a release brings them back only as drafts.' } : {}),
    note: `In Nexus only: no carrier or channel is told. ${NOT_YET}`,
  }
}

const holdState = async (shipmentIds: string[], orderIds: string[]) => {
  const [shipments, orders] = await Promise.all([
    shipmentIds.length ? prisma.shipment.findMany({ where: { id: { in: shipmentIds } }, select: { id: true, status: true, heldReason: true } }) : [],
    orderIds.length ? prisma.order.findMany({ where: { id: { in: orderIds } }, select: { id: true, shipSnoozedUntil: true } }) : [],
  ])
  return {
    shipments: shipmentIds.map((id) => { const s = shipments.find((x) => x.id === id); return { shipmentId: id, status: String(s?.status ?? 'gone'), heldReason: s?.heldReason ?? null } }),
    orders: orderIds.map((id) => ({ orderId: id, until: iso(orders.find((x) => x.id === id)?.shipSnoozedUntil) })),
  }
}

const holdOrdersTool: AgentTool = {
  ...contract('hold-orders'),
  name: 'hold-orders',
  title: 'Hold or snooze orders',
  input: z.object({
    action: z.preprocess(lower, z.enum(HOLD_ACTIONS)).describe('hold (shipments nobody worked on yet), hold-started (also picked, packed or batched ones; a person always decides), release, snooze or wake'),
    orderIds: z.array(idArg).min(1).max(MAX_HOLD).describe(`Nexus order ids, from shipping-queue (at most ${MAX_HOLD})`),
    reason: z.string().trim().min(1).max(300).optional().describe('hold, hold-started: why, in one short sentence'),
    until: dateArg(`snooze: until when, for all the orders (at most ${SNOOZE_MAX_DAYS} days ahead)`).optional(),
    takeAlong: takeAlongArg('orderIds (release)', MAX_HOLD),
    untils: z.array(z.object({ orderId: idArg.describe('the order'), until: dateArg('until when; null = not snoozed').nullable() }).strict()).min(1).max(MAX_HOLD).optional().describe('snooze: a time of its own for each order, in place of until'),
  }),
  requires: [F.outboundManage],
  requiresApprovalDefault: true,
  reversibility: 'partial',
  consequencesFor: (args) => (args.action === 'hold-started' ? null : { reversibility: 'full' }),
  maxClaudeTrust: 'confirm',
  // Round 36 — after Claude read words of a buyer a person decides (outside-words.ts): a parcel that somebody stopped goes on. To stop one does not wait.
  afterOutsideWords: (args) => args.action !== 'hold' && args.action !== 'snooze',
  description:
    'Hold or release the shipments of whole orders (release frees EVERY held shipment of an order, also one that waits for stock), or snooze orders so they leave the queue '
    + 'until a time, and wake them. An order without a shipment can only be snoozed. An order whose parcel waits for the buyer\'s answer is left to a person. Nothing is told to a carrier, a channel or the buyer, and the ship-by date stays. '
    + 'Undo puts back the hold with its reason, or the old snooze; not for hold-started. '
    + `Waits for a person: approved in Nexus, or confirmed in Claude with the asker's authenticator code when the business set it so. For release: ${ASK_FIRST_WORDS}`,
  undo: {
    current: (change: ToolChange) => {
      const after = change.after as Awaited<ReturnType<typeof holdState>>
      return holdState(after.shipments.map((s) => s.shipmentId), after.orders.map((o) => o.orderId))
    },
    request(change: ToolChange) {
      const before = change.before as { action: HoldArgs['action']; shipments: HoldStep[]; orders: SnoozeStep[] }
      if (before.action === 'hold-started') return { refusal: 'The pick and pack work is not put back: release the orders in hold-orders, and pick them again.' }
      if (before.orders.length) {
        if (before.orders.every((o) => !o.from)) return { tool: 'hold-orders', args: { action: 'wake', orderIds: before.orders.map((o) => o.orderId) } }
        return { tool: 'hold-orders', args: { action: 'snooze', orderIds: before.orders.map((o) => o.orderId), untils: before.orders.map((o) => ({ orderId: o.orderId, until: o.from })) } }
      }
      return {
        tool: 'update-shipment',
        args: { shipments: before.shipments.map((s) => (before.action === 'release'
          ? { shipmentId: s.shipmentId, action: 'hold', ...(s.from.heldReason ? { reason: s.from.heldReason.slice(0, 300) } : {}) }
          : { shipmentId: s.shipmentId, action: 'release' })) },
      }
    },
  },
  handler: (args) => answer(async () => { const a = args as unknown as HoldArgs; return { ok: true, preview: holdPreview(a, await planHold(a)) } }),
  execute: (args, ctx) => answer(async () => {
    const a = args as unknown as HoldArgs
    const actor = actorOf(ctx)
    const plan = await planHold(a)
    const stale = staleRefusal(ctx.approvedPreview, holdPreview(a, plan), ['shipments', 'orders'], 'an order')
    if (stale) return { ok: false, error: stale }
    if (plan.shipments.length) {
      const orderIds = [...new Set(plan.shipments.map((s) => s.orderId))]
      const options: MoveOptions = { expect: new Map(plan.shipments.map((s) => [s.shipmentId, s.from])) }
      await (a.action === 'release' ? releaseOrders({ orderIds }, actor, options) : holdOrders({ orderIds, reason: a.reason }, actor, options))
    } else {
      const wake = plan.orders.filter((o) => !o.to).map((o) => o.orderId)
      if (wake.length) await wakeOrders({ orderIds: wake }, actor)
      for (const until of new Set(plan.orders.flatMap((o) => (o.to ? [o.to] : [])))) {
        const out = await snoozeOrders({ orderIds: plan.orders.filter((o) => o.to === until).map((o) => o.orderId), until }, actor)
        if (out.status !== 200) throw new Wrong((out.body as { error: string }).error)
      }
    }
    // What really moved is written down (and can be undone); the rest is said.
    const now = await holdState(plan.shipments.map((s) => s.shipmentId), plan.orders.map((o) => o.orderId))
    const shipments = plan.shipments.filter((s, i) => now.shipments[i].status === s.to.status && now.shipments[i].heldReason === s.to.heldReason)
    const orders = plan.orders.filter((o, i) => now.orders[i].until === o.to)
    const notChanged = [...plan.shipments.filter((s) => !shipments.includes(s)).map((s) => s.orderId), ...plan.orders.filter((o) => !orders.includes(o)).map((o) => o.orderId)]
    if (!shipments.length && !orders.length) return { ok: false, error: 'Nothing changed: the orders changed in the same moment. Ask again to see them as they are now.' }
    return {
      ok: true,
      data: { shipments: shipments.length, orders: orders.length || new Set(shipments.map((s) => s.orderId)).size, skipped: plan.skipped, notChanged: [...new Set(notChanged)] },
      change: {
        before: { action: a.action, shipments, orders },
        after: { shipments: shipments.map((s) => ({ shipmentId: s.shipmentId, status: s.to.status, heldReason: s.to.heldReason })), orders: orders.map((o) => ({ orderId: o.orderId, until: o.to })) },
      },
    }
  }),
}

export const OWN_ORDER_CHANGE_TOOLS: AgentTool[] = [updatePickBatchTool, holdOrdersTool]
