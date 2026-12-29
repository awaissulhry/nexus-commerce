/**
 * Claude tools for fulfilment, PR 7 — transfer orders and recalls (plan: mcp-tools/plan.md):
 *
 *   update-transfer-order   make, edit, ready, send, receive, close or cancel a transfer order between two own warehouses
 *   update-recall           open or close the recall of a lot
 *
 * They write through the services the Stock pages use (stock/stock-transfer.service.ts, lot.service.ts), only in the
 * caller's business. Both ends of a transfer are own warehouses: an Amazon FBA or a Shopify location is refused. Which
 * actions a person always decides: person-locks.ts. The other stock changes (bins, holds, moves) are in stock.tools.ts.
 */
import { z } from 'zod'
import { FEATURES as F } from '@nexus/shared/permissions'
import prisma from '../../../db.js'
import { closeRecall, getRecall, openRecall } from '../../lot.service.js'
import { InsufficientStockError, ProtectedLocationError } from '../../stock-movement.service.js'
import { cancelTransfer, closeTransfer, createTransfer, editTransfer, getTransfer, readyTransfer, receiveTransfer, shipTransfer, TransferRefusal } from '../../stock/stock-transfer.service.js'
import { personLockOf, type PersonLockedTool } from '../person-locks.js'
import type { AgentTool, ToolChange, ToolContext, ToolResult } from '../tool-types.js'
import { PRODUCT_NOT_FOUND } from './live-product.js'
import { staleRefusal } from './stale-preview.js'
import { levelOf, readOnlyLocation } from './stock.tools.js'

const PREVIEW_LINES = 20
const MAX_LINES = 250
const NOT_YET = 'Nothing changes until a person approves this.'
const idArg = z.string().trim().min(1).max(64)
const lower = (value: unknown) => (typeof value === 'string' ? value.trim().toLowerCase() : value)
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`

/** A refusal in plain words: nothing was changed. */
class Wrong extends Error {}
async function answer(work: () => Promise<ToolResult>): Promise<ToolResult> {
  try {
    return await work()
  } catch (error) {
    if (error instanceof TransferRefusal && error.code === 'NOT_FOUND') return { ok: false, error: 'Transfer order not found' }
    if (error instanceof Wrong || error instanceof TransferRefusal || error instanceof ProtectedLocationError) return { ok: false, error: error.message }
    if (error instanceof InsufficientStockError) return { ok: false, error: `Not changed: a product has only ${error.have} units free there now; ${error.need} are needed. Ask again to see it as it is now.` }
    throw error
  }
}
/** The signed-in person a change is written down for. */
function actorOf(ctx: ToolContext): string {
  if (!ctx.userId) throw new Wrong('This change is written down with the name of a signed-in person, and there is none.')
  return ctx.userId
}
const contract = (tool: PersonLockedTool) => ({
  category: 'fulfillment' as const, riskTier: 'high' as const, readOnly: false, alwaysPersonFor: personLockOf(tool),
})
/** The fields each action takes: a field of another action is refused, never left out in silence. */
function checkFields<T extends { action: string }>(args: T, fields: Record<string, ReadonlyArray<keyof T>>, needed: Record<string, ReadonlyArray<keyof T>>) {
  const given = (Object.keys(args) as Array<keyof T>).filter((key) => key !== 'action' && args[key] !== undefined)
  const stray = given.filter((key) => !fields[args.action].includes(key) && (key as string) !== 'business')
  if (stray.length) throw new Wrong(`${stray.join(', ')}: not for ${args.action}.`)
  const missing = needed[args.action].filter((key) => args[key] === undefined)
  if (missing.length) throw new Wrong(`${args.action} needs ${missing.join(' and ')}.`)
}

/* ── update-transfer-order ────────────────────────────────────────────────────────────────────── */

const TRANSFER_ACTIONS = ['create', 'edit', 'ready', 'send', 'receive', 'close', 'cancel'] as const
interface TransferArgs {
  action: (typeof TRANSFER_ACTIONS)[number]
  transferId?: string
  version?: number
  fromLocation?: string
  toLocation?: string
  lines?: Array<{ productId: string; quantity: number }>
  rest?: 'return' | 'lost'
  reference?: string | null
  notes?: string | null
}
const TRANSFER_FIELDS: Record<TransferArgs['action'], ReadonlyArray<keyof TransferArgs>> = {
  create: ['fromLocation', 'toLocation', 'lines', 'reference', 'notes'],
  edit: ['transferId', 'version', 'fromLocation', 'toLocation', 'lines', 'reference', 'notes'],
  ready: ['transferId', 'version'],
  send: ['transferId', 'version'],
  receive: ['transferId', 'version', 'lines'],
  close: ['transferId', 'version', 'rest', 'notes'],
  cancel: ['transferId', 'version', 'notes'],
}
const TRANSFER_NEEDS: Record<TransferArgs['action'], ReadonlyArray<keyof TransferArgs>> = {
  create: ['fromLocation', 'toLocation', 'lines'], edit: ['transferId'], ready: ['transferId'], send: ['transferId'],
  receive: ['transferId', 'lines'], close: ['transferId', 'rest'], cancel: ['transferId'],
}
const FROM_STATUS: Record<Exclude<TransferArgs['action'], 'create'>, readonly string[]> = {
  edit: ['DRAFT'], ready: ['DRAFT'], send: ['READY'], receive: ['IN_TRANSIT', 'PARTLY_RECEIVED'], close: ['IN_TRANSIT', 'PARTLY_RECEIVED'], cancel: ['DRAFT', 'READY'],
}
const TRANSFER_MATERIAL = ['action', 'transfer', 'lines', 'moreLines', 'changes', 'rest'] as const
export const TRANSFER_PREVIEW_FIELDS: string[] = [...TRANSFER_MATERIAL]

interface Place { id: string; code: string; name: string; type: string; isActive: boolean }
/** An own warehouse by its code, as typed or in upper case. Never Amazon's, Shopify's or a switched-off one. */
async function placeByCode(code: string): Promise<Place> {
  const rows = await prisma.stockLocation.findMany({ where: { code: { in: [code, code.toUpperCase()] } }, select: { id: true, code: true, name: true, type: true, isActive: true } })
  const place = rows.find((r) => r.code === code) ?? rows[0]
  if (!place) throw new Wrong('Location not found: see stock-locations for this business\'s location codes')
  const readOnly = readOnlyLocation(place)
  if (readOnly) throw new Wrong(`Not changed: ${readOnly}.`)
  if (!place.isActive) throw new Wrong(`${place.code} is switched off.`)
  return place
}

interface LineNow { id: string | null; productId: string; variationId: string | null; sku: string; quantity: number; shipped: number; received: number; inTransit: number }
interface TransferPlan {
  action: TransferArgs['action']
  id: string | null
  number: string | null
  status: string | null
  version: number | null
  from: { id: string; code: string }
  to: { id: string; code: string }
  /** The lines as they stand after this change (receive, close: the units it moves). */
  lines: Array<LineNow & { units: number }>
  changes: Record<string, { from: unknown; to: unknown }>
  /** What an edit replaced, to put back. */
  old: { fromLocation: string; toLocation: string; lines: Array<{ productId: string; quantity: number }>; reference: string | null; notes: string | null } | null
}

async function askedLines(lines: NonNullable<TransferArgs['lines']>): Promise<Array<LineNow & { units: number }>> {
  const ids = lines.map((l) => l.productId)
  if (new Set(ids).size !== ids.length) throw new Wrong('A product is named twice: put all its units on one line.')
  const products = new Map((await prisma.product.findMany({ where: { id: { in: ids }, deletedAt: null }, select: { id: true, sku: true } })).map((p) => [p.id, p.sku]))
  if (ids.some((id) => !products.has(id))) throw new Wrong(PRODUCT_NOT_FOUND)
  return lines.map((l) => ({ id: null, productId: l.productId, variationId: null, sku: products.get(l.productId)!, quantity: l.quantity, shipped: 0, received: 0, inTransit: 0, units: l.quantity }))
}

async function planTransferOrder(args: TransferArgs): Promise<TransferPlan> {
  checkFields(args, TRANSFER_FIELDS, TRANSFER_NEEDS)
  if (args.action === 'create') {
    const [from, to] = [await placeByCode(args.fromLocation!), await placeByCode(args.toLocation!)]
    if (from.id === to.id) throw new Wrong('From and to are the same warehouse.')
    return {
      action: 'create', id: null, number: null, status: null, version: null, from, to, lines: await askedLines(args.lines!), old: null,
      changes: { ...(args.reference ? { reference: { from: null, to: args.reference } } : {}), ...(args.notes ? { notes: { from: null, to: args.notes } } : {}) },
    }
  }
  const t = await getTransfer(args.transferId!)
  const name = t.number
  if (args.version !== undefined && args.version !== t.version) throw new Wrong(`${name} changed since you read it (version ${t.version} now). Read it again with transfer-orders.`)
  if (!FROM_STATUS[args.action].includes(t.status)) {
    const why = args.action === 'cancel' ? ' Its units left: use close for what is still on the way.' : args.action === 'edit' ? ' Only a draft is edited.' : ''
    throw new Wrong(`${name} is ${t.status}: ${args.action} is not possible.${t.status === 'CANCELLED' || t.status === 'CLOSED' || t.status === 'RECEIVED' ? '' : why}`)
  }
  for (const place of [t.sourceLocation, t.destinationLocation]) {
    const readOnly = readOnlyLocation(place)
    if (readOnly) throw new Wrong(`${name}: ${readOnly}.`)
  }
  const now: LineNow[] = (t.lines as unknown as Array<{ id: string; productId: string; variationId: string | null; quantity: number; quantityShipped: number; quantityReceived: number; inTransit: number; product: { sku: string } | null }>)
    .map((l) => ({ id: l.id, productId: l.productId, variationId: l.variationId, sku: l.product?.sku ?? l.productId, quantity: l.quantity, shipped: l.quantityShipped, received: l.quantityReceived, inTransit: l.inTransit }))
  const plan: TransferPlan = {
    action: args.action, id: t.id, number: t.number, status: t.status, version: t.version, from: t.sourceLocation, to: t.destinationLocation,
    lines: now.map((l) => ({ ...l, units: l.quantity })), changes: {}, old: null,
  }
  if (args.action === 'edit') {
    if (args.lines && (now.some((l) => l.variationId) || now.length > MAX_LINES)) throw new Wrong(`${name}: its lines are changed in Nexus (${now.length > MAX_LINES ? `more than ${MAX_LINES} lines` : 'a line names a variation'}).`)
    if (args.fromLocation) plan.from = await placeByCode(args.fromLocation)
    if (args.toLocation) plan.to = await placeByCode(args.toLocation)
    if (plan.from.id === plan.to.id) throw new Wrong('From and to are the same warehouse.')
    plan.old = { fromLocation: t.sourceLocation.code, toLocation: t.destinationLocation.code, lines: now.map((l) => ({ productId: l.productId, quantity: l.quantity })), reference: t.reference, notes: t.notes }
    const moved = (key: string, from: unknown, to: unknown) => { if (JSON.stringify(from) !== JSON.stringify(to)) plan.changes[key] = { from, to } }
    moved('from', t.sourceLocation.code, plan.from.code)
    moved('to', t.destinationLocation.code, plan.to.code)
    if (args.reference !== undefined) moved('reference', t.reference, args.reference || null)
    if (args.notes !== undefined) moved('notes', t.notes, args.notes || null)
    if (args.lines) {
      plan.lines = await askedLines(args.lines)
      const units = (lines: LineNow[]) => Object.fromEntries(lines.map((l) => [l.sku, l.quantity]).sort(([a], [b]) => String(a).localeCompare(String(b))))
      const [was, will] = [units(now), units(plan.lines)]
      for (const sku of [...new Set([...Object.keys(was), ...Object.keys(will)])]) moved(`units of ${sku}`, was[sku] ?? 0, will[sku] ?? 0)
    }
    if (!Object.keys(plan.changes).length) throw new Wrong(`Nothing to change: ${name} already says that.`)
  }
  if (args.action === 'receive') {
    plan.lines = (await askedLines(args.lines!)).map((asked) => {
      const on = now.filter((l) => l.productId === asked.productId)
      if (!on.length) throw new Wrong(`${asked.sku} is not on ${name}.`)
      if (on.length > 1) throw new Wrong(`${asked.sku} is on ${name} more than once: receive it in Nexus.`)
      if (asked.quantity > on[0].inTransit) throw new Wrong(`${asked.sku}: ${plural(on[0].inTransit, 'unit')} still on the way on ${name}; ${asked.quantity} is more.`)
      return { ...on[0], units: asked.quantity }
    })
  }
  if (args.action === 'close') plan.lines = now.filter((l) => l.inTransit > 0).map((l) => ({ ...l, units: l.inTransit }))
  return plan
}

async function previewTransfer(plan: TransferPlan, args: TransferArgs) {
  const units = plan.lines.reduce((n, l) => n + l.units, 0)
  const all = `${plural(units, 'unit')} of ${plural(plan.lines.length, 'product')}`
  const order = plan.number ?? 'a new transfer order'
  const { from, to } = plan
  // Free units at the source, for the steps before the units leave: shown, and ready is refused while they are short.
  const early = ['create', 'edit', 'ready'].includes(plan.action)
  const free = new Map<string, number>()
  if (early) for (const l of plan.lines) free.set(l.productId, l.variationId ? Number.NaN : (await levelOf(l.productId, from.id)).available)
  const short = plan.lines.filter((l) => (free.get(l.productId) ?? Infinity) < l.units)
  if (plan.action === 'ready' && short.length) {
    throw new Wrong(`${order} cannot be made ready: ${short.slice(0, 5).map((l) => `${l.sku}: ${free.get(l.productId)} free at ${from.code}, ${l.units} asked`).join('; ')}${short.length > 5 ? `; and ${short.length - 5} more` : ''}.`)
  }
  const says: Record<TransferArgs['action'], string> = {
    create: `A draft: ${all} from ${from.code} to ${to.code}. No stock moves and nothing is held yet.`,
    edit: `${order} stays a draft. No stock moves.`,
    ready: `${all} are held at ${from.code} for ${order}. Channels that sell from ${from.code} then show fewer units for sale. Cancel gives them back.`,
    send: `${all} leave ${from.code} for ${to.code} now. They are in no warehouse until somebody receives them. This has no undo: later only receive or close.`,
    receive: `${all} go into stock at ${to.code}. Channels that sell from ${to.code} can then show more units for sale. This has no undo.`,
    close: args.rest === 'lost'
      ? `${all} still on the way are written off as lost, at cost. ${order} is closed. This has no undo.`
      : `${all} still on the way go back into stock at ${from.code}. Channels that sell from ${from.code} can then show more units for sale. ${order} is closed. This has no undo.`,
    cancel: `${order} is cancelled for good.${plan.status === 'READY' ? ` The ${all} it holds at ${from.code} are free again: channels that sell from ${from.code} can then show more units for sale.` : ' It holds no stock.'}`,
  }
  return {
    action: plan.action,
    summary: says[plan.action],
    transfer: { transferId: plan.id, number: plan.number, status: plan.status, version: plan.version, from: from.code, to: to.code },
    lines: plan.lines.slice(0, PREVIEW_LINES).map((l) => ({
      sku: l.sku, units: l.units,
      ...(plan.action === 'receive' || plan.action === 'close' ? { planned: l.quantity, shipped: l.shipped, received: l.received, onTheWay: l.inTransit } : {}),
    })),
    ...(plan.lines.length > PREVIEW_LINES ? { moreLines: plan.lines.length - PREVIEW_LINES } : {}),
    ...(Object.keys(plan.changes).length ? { changes: plan.changes } : {}),
    ...(args.rest ? { rest: args.rest } : {}),
    ...(early && short.length ? { notEnoughNow: short.slice(0, PREVIEW_LINES).map((l) => ({ sku: l.sku, freeAtFrom: free.get(l.productId), asked: l.units })) } : {}),
    totals: { products: plan.lines.length, units },
    note: `${NOT_YET} Amazon FBA stock is never changed here.`,
  }
}

const transferState = (t: { id: string; status: string; version: number }) => ({ transferId: t.id, status: t.status, version: t.version })

const updateTransferOrder: AgentTool = {
  ...contract('update-transfer-order'),
  name: 'update-transfer-order',
  title: 'Change a transfer order',
  input: z.object({
    action: z.preprocess(lower, z.enum(TRANSFER_ACTIONS)).describe('create (a draft), edit (a draft), ready (hold the units at the source), send (they leave), receive (what arrived goes into stock), close (end it with units still on the way) or cancel (before it is sent)'),
    transferId: idArg.optional().describe('the transfer order (transfer-orders lists them); not for create'),
    version: z.number().int().min(1).optional().describe('the version you read: the change is refused when the order changed since'),
    fromLocation: z.string().trim().min(1).max(30).optional().describe('create, edit: the own warehouse code the units leave'),
    toLocation: z.string().trim().min(1).max(30).optional().describe('create, edit: the own warehouse code they go to'),
    lines: z.array(z.object({
      productId: idArg.describe('Nexus product id'),
      quantity: z.coerce.number().int().min(1).max(100_000).describe('units: create, edit: to send; receive: that arrived now'),
    })).min(1).max(MAX_LINES).optional().describe(`create and receive: the products; edit: all the lines, they replace the old ones. 1 to ${MAX_LINES}`),
    rest: z.preprocess(lower, z.enum(['return', 'lost'])).optional().describe('close: what is still on the way went back to the source (return) or is lost (lost: written off)'),
    reference: z.string().trim().max(200).nullable().optional().describe('create, edit: an outside reference; null clears it'),
    notes: z.string().trim().max(2000).nullable().optional().describe('create, edit: notes, null clears them; close, cancel: the reason'),
  }),
  requires: [F.inventoryAdjust, F.stockTransfer],
  alwaysAsk: true,
  openWorld: true,
  reversibility: 'partial',
  maxClaudeTrust: 'ask',
  undo: {
    async current(change) {
      const after = (change.after ?? {}) as { transferId?: string }
      if (!after.transferId) return null
      const t = await prisma.stockTransfer.findUnique({ where: { id: after.transferId }, select: { id: true, status: true, version: true } })
      return t ? transferState(t) : null
    },
    request(change: ToolChange) {
      const before = (change.before ?? {}) as { action?: string; old?: TransferPlan['old'] }
      const after = (change.after ?? {}) as { transferId?: string }
      if (!after.transferId) return { refusal: 'This change does not name its transfer order.' }
      if (before.action === 'create' || before.action === 'ready') return { tool: 'update-transfer-order', args: { action: 'cancel', transferId: after.transferId } }
      if (before.action === 'edit' && before.old) return { tool: 'update-transfer-order', args: { action: 'edit', transferId: after.transferId, ...before.old } }
      return { refusal: before.action === 'cancel' ? 'A cancelled transfer order does not come back: make a new one.' : 'This step moved stock and is not put back: make a transfer order the other way.' }
    },
  },
  description:
    'A transfer order moves units between two own warehouses in steps: create a draft, edit it, make it ready (the units '
    + 'are held and leave sale), send it (they are on the way, in no warehouse), receive what arrived, or close it when the rest '
    + 'went back or is lost. cancel ends one before it is sent. Until it is sent the undo is cancel; after that there is none. '
    + 'A person always decides send, receive, close and cancel. To move units at once, without an order, use transfer-stock. '
    + 'Amazon FBA and Shopify locations are refused. Waits for a person to approve it in Nexus.',
  handler: (args) => answer(async () => {
    const a = args as unknown as TransferArgs
    return { ok: true, preview: await previewTransfer(await planTransferOrder(a), a) }
  }),
  execute: (args, ctx) => answer(async () => {
    const a = args as unknown as TransferArgs
    const actor = actorOf(ctx)
    const plan = await planTransferOrder(a)
    const stale = staleRefusal(ctx.approvedPreview, await previewTransfer(plan, a), TRANSFER_MATERIAL, plan.number ?? 'the transfer order')
    if (stale) throw new Wrong(stale)
    const at = { version: plan.version ?? undefined, actor }
    const note = a.notes ?? undefined
    const done = await (async () => {
      switch (a.action) {
        case 'create': return createTransfer({ sourceLocationId: plan.from.id, destinationLocationId: plan.to.id, lines: a.lines, reference: a.reference ?? undefined, notes: a.notes ?? undefined, actor })
        case 'edit': return editTransfer(plan.id!, { ...at, sourceLocationId: plan.from.id, destinationLocationId: plan.to.id, ...(a.lines ? { lines: a.lines } : {}), ...(a.reference !== undefined ? { reference: a.reference } : {}), ...(a.notes !== undefined ? { notes: a.notes } : {}) })
        case 'ready': return readyTransfer(plan.id!, at)
        case 'send': return shipTransfer(plan.id!, at)
        case 'receive': return receiveTransfer(plan.id!, { ...at, lines: plan.lines.map((l) => ({ lineId: l.id, quantity: l.units })) })
        case 'close': return closeTransfer(plan.id!, { ...at, mode: a.rest, note })
        case 'cancel': return cancelTransfer(plan.id!, { ...at, note })
      }
    })()
    return {
      ok: true,
      data: { transferId: done.id, number: done.number, status: done.status, version: done.version, units: plan.lines.reduce((n, l) => n + l.units, 0), inTransit: done.inTransit },
      change: { before: { action: a.action, number: done.number, status: plan.status, ...(plan.old ? { old: plan.old } : {}) }, after: transferState(done) },
    }
  }),
}

/* ── update-recall ────────────────────────────────────────────────────────────────────────────── */

const RECALL_ACTIONS = ['open', 'close'] as const
interface RecallArgs { action: (typeof RECALL_ACTIONS)[number]; lotId?: string; recallId?: string; reason?: string; notes?: string }
const RECALL_FIELDS: Record<RecallArgs['action'], ReadonlyArray<keyof RecallArgs>> = { open: ['lotId', 'reason', 'notes'], close: ['recallId', 'notes'] }
const RECALL_NEEDS: Record<RecallArgs['action'], ReadonlyArray<keyof RecallArgs>> = { open: ['lotId', 'reason'], close: ['recallId'] }
const RECALL_MATERIAL = ['action', 'lot', 'recall'] as const
export const RECALL_PREVIEW_FIELDS: string[] = [...RECALL_MATERIAL]

async function planRecall(args: RecallArgs) {
  checkFields(args, RECALL_FIELDS, RECALL_NEEDS)
  const recall = args.action === 'close' ? await getRecall(args.recallId!) : null
  if (args.action === 'close' && !recall) throw new Wrong('Recall not found')
  if (recall && recall.status !== 'OPEN') throw new Wrong(`The recall of lot ${recall.lot.lotNumber} is closed already.`)
  const lot = await prisma.lot.findUnique({
    where: { id: recall?.lotId ?? args.lotId! },
    select: { id: true, lotNumber: true, unitsRemaining: true, product: { select: { id: true, sku: true, name: true } }, recalls: { where: { status: 'OPEN' }, select: { id: true } } },
  })
  if (!lot) throw new Wrong('Lot not found')
  if (args.action === 'open' && lot.recalls.length) throw new Wrong(`Lot ${lot.lotNumber} has an open recall already.`)
  return { lot, recall }
}
function previewRecall(plan: Awaited<ReturnType<typeof planRecall>>, args: RecallArgs) {
  const { lot, recall } = plan
  return {
    action: args.action,
    summary: args.action === 'open'
      ? `Lot ${lot.lotNumber} of ${lot.product.sku} is recalled: Nexus does not choose this lot for new orders while the recall is open. The only way back is to close the recall, and a person always decides that.`
      : `The recall of lot ${lot.lotNumber} of ${lot.product.sku} is closed: Nexus can choose this lot for new orders again.`,
    lot: { lotId: lot.id, lotNumber: lot.lotNumber, sku: lot.product.sku, name: lot.product.name },
    recall: recall ? { recallId: recall.id, reason: recall.reason, openedAt: recall.openedAt.toISOString() } : { reason: args.reason },
    unitsRemaining: lot.unitsRemaining,
    note: `${NOT_YET} No unit is held, freed or moved, and the number on the channels stays the same${args.action === 'open' ? ': hold the units with reserve-stock (QUARANTINE) to take them out of sale. Orders that have their units already are not stopped' : ''}.`,
  }
}

const updateRecall: AgentTool = {
  ...contract('update-recall'),
  name: 'update-recall',
  title: 'Open or close a recall',
  input: z.object({
    action: z.preprocess(lower, z.enum(RECALL_ACTIONS)).describe('open (recall a lot) or close (end the recall)'),
    lotId: idArg.optional().describe('open: the lot (lot-trace lists them)'),
    recallId: idArg.optional().describe('close: the open recall (lot-trace with recalls lists them)'),
    reason: z.string().trim().min(1).max(500).optional().describe('open: why the lot is recalled'),
    notes: z.string().trim().min(1).max(2000).optional().describe('notes kept on the recall'),
  }),
  requires: [F.inventoryView, F.lotsManage],
  // Round 36 — after Claude read words of a buyer a person decides (outside-words.ts): goods are called back (“this is dangerous, call them back”), or a call-back ends.
  afterOutsideWords: 'person',
  alwaysAsk: true,
  openWorld: false,
  reversibility: 'full',
  maxClaudeTrust: 'ask',
  undo: {
    async current(change) {
      const after = (change.after ?? {}) as { recallId?: string }
      if (!after.recallId) return null
      const recall = await prisma.lotRecall.findUnique({ where: { id: after.recallId }, select: { id: true, status: true } })
      return recall ? { recallId: recall.id, status: recall.status } : null
    },
    request(change: ToolChange) {
      const before = (change.before ?? {}) as { action?: string; lotId?: string; reason?: string }
      const after = (change.after ?? {}) as { recallId?: string }
      if (before.action === 'open' && after.recallId) return { tool: 'update-recall', args: { action: 'close', recallId: after.recallId } }
      if (before.action === 'close' && before.lotId && before.reason) return { tool: 'update-recall', args: { action: 'open', lotId: before.lotId, reason: before.reason } }
      return { refusal: 'This change does not say what to put back.' }
    },
  },
  description:
    'Open the recall of a lot (batch), or close it. While a recall is open Nexus does not choose that lot for new orders. It does not '
    + 'hold, free or move any unit, and channels keep the same number: hold the units with reserve-stock. An open recall has '
    + 'one way back, close, and a person always decides close, because the lot can go to buyers again. Waits for a person to '
    + 'approve it in Nexus.',
  handler: (args) => answer(async () => {
    const a = args as unknown as RecallArgs
    return { ok: true, preview: previewRecall(await planRecall(a), a) }
  }),
  execute: (args, ctx) => answer(async () => {
    const a = args as unknown as RecallArgs
    const actor = actorOf(ctx)
    const plan = await planRecall(a)
    const stale = staleRefusal(ctx.approvedPreview, previewRecall(plan, a), RECALL_MATERIAL, `lot ${plan.lot.lotNumber}`)
    if (stale) throw new Wrong(stale)
    const by = (await prisma.userProfile.findUnique({ where: { id: actor }, select: { displayName: true } }))?.displayName?.trim() || null
    if (a.action === 'open') {
      const { recall, alreadyOpen } = await openRecall({ lotId: plan.lot.id, reason: a.reason!, openedBy: by, notes: a.notes ?? null })
      if (alreadyOpen) throw new Wrong(`Lot ${plan.lot.lotNumber} has an open recall already.`)
      return { ok: true, data: { recallId: recall.id, status: recall.status }, change: { before: { action: 'open', lotId: plan.lot.id, lotNumber: plan.lot.lotNumber }, after: { recallId: recall.id, status: recall.status } } }
    }
    const { recall, alreadyClosed } = await closeRecall({ recallId: plan.recall!.id, closedBy: by, notes: a.notes ?? null })
    if (alreadyClosed) throw new Wrong(`The recall of lot ${plan.lot.lotNumber} is closed already.`)
    return { ok: true, data: { recallId: recall.id, status: recall.status }, change: { before: { action: 'close', lotId: plan.lot.id, lotNumber: plan.lot.lotNumber, reason: recall.reason }, after: { recallId: recall.id, status: recall.status } } }
  }),
}

export const STOCK_ORDER_CHANGE_TOOLS: AgentTool[] = [updateTransferOrder, updateRecall]
