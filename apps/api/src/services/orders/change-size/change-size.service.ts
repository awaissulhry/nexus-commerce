/**
 * "Send size 43 in place of 42": the ONE function behind the order window, the size card beside a chat, and Claude's request.
 *
 *   HERE   Nexus alone: stock, line, parcels and history in one step (swap.ts). The order on the channel keeps its size: every
 *          answer to the channel goes by the channel's own line, and the invoice says what the buyer ordered.
 *   SHOP   Shopify changes the order itself. First the new size is held and the parcel stands still, then Shopify is asked once
 *          (shopify/order-edit.service.ts), then Nexus writes what Shopify did. No clear answer = NOT_SURE: both sizes stay
 *          kept, no label goes out, and a look (a person's, or the minute job's) settles it. It is never asked twice.
 *
 * Undo is the same change the other way round, as long as there is no label. Everything stands behind one switch (changes.ts).
 */
import { orderOnChannel } from '@nexus/shared/channel-links'
import type { SizeChangeView, SizeChangeWay } from '@nexus/shared/orders'
import { workspaceKey } from '@nexus/database/workspace-context'
import prisma from '../../../db.js'
import { logger } from '../../../utils/logger.js'
import { isAmazonFulfilledOrder, MCF_NOT_SHIPPING_STATUSES } from '../../fulfillment/amazon-fulfilled-order.js'
import { recordOrderItem } from '../../sales-aggregate.service.js'
import { channelLabel } from '../../pim/matrix-cells.js'
import { sizeOfVariant } from '../../reviews/review-fit.js'
import { shopifyOrderAccount } from '../../shopify/order-actions.service.js'
import { editSize, lookAtSize, mayEditOrders, NOT_SURE_WORDS, variantOfSku, type SizeEdit, type SizeEditAnswer } from '../../shopify/order-edit.service.js'
import { addAfter, afterOrderHoldsCommit, nothingAfter, type OrderHoldsAfterCommit } from '../../stock-level.service.js'
import { ASKING_DEAD_MS, CHANGE_SELECT, CHANGE_SIZE_OFF, changeSizeIsOn, changesOf, changeWords, undoable, type ChangeWay, type SizeChangeRow } from './changes.js'
import { CHANGE_ORDER, ChangeRefused, holdTarget, isPicked, keptForBuyer, letGoOfTarget, lockAndRead, lockSizes, notFreeWords, orderProblem, readTarget, sizeOfLine, writeSwap, type ChangeCode, type ChangeOrder, type Target, type Tx } from './swap.js'

export interface ChangeInput {
  orderId: string
  lineId: string
  toProductId: string
  /** What the page showed on the line: another person may have changed it since. */
  fromProductId?: string | null
  /** Not said: at the shop for Shopify, only here for every other channel. */
  way?: ChangeWay | null
  reason?: string | null
  /** The parcel is picked already, and a person says that the old size is out of it. */
  tookOut?: boolean
}
export type ChangeAnswer =
  | { ok: true; state: 'DONE' | 'NOT_SURE'; changeId: string; words: string }
  | { ok: false; code: ChangeCode; words: string; status: 403 | 404 | 409; link?: { words: string; url: string } }

const TX = { isolationLevel: 'ReadCommitted' as const, maxWait: 5_000, timeout: 30_000 }
const shopLink = (order: Pick<ChangeOrder, 'channel' | 'marketplace' | 'channelOrderId'>) => orderOnChannel({ channel: order.channel, marketplace: order.marketplace, number: order.channelOrderId }) ?? undefined
const refusal = (code: ChangeCode, words: string, order?: Pick<ChangeOrder, 'channel' | 'marketplace' | 'channelOrderId'> | null): ChangeAnswer => ({
  ok: false, code, words, status: code === 'NOT_FOUND' ? 404 : 409,
  // What only the shop can do gets its door.
  ...(order && ['PRICE', 'SHOP_REFUSED', 'NOT_IN_SHOP', 'NO_RIGHT_AT_SHOP'].includes(code) && shopLink(order) ? { link: { ...shopLink(order)!, words: code === 'PRICE' ? 'Do it in Shopify' : shopLink(order)!.words } } : {}),
})
const answerOf = (error: unknown): ChangeAnswer => { if (error instanceof ChangeRefused) return refusal(error.code, error.words); throw error }

/** After the commit: the listings of both sizes get their new number, the sales of the day their new SKU, open pages a word. */
async function afterChange(orderId: string, lineId: string, after: OrderHoldsAfterCommit, moved: boolean): Promise<void> {
  const quiet = (what: string) => (error: unknown) => logger.warn(`change size: ${what}`, { orderId, error: error instanceof Error ? error.message : String(error) })
  await afterOrderHoldsCommit(after).catch(quiet('the listings were not told'))
  if (!moved) return
  await recordOrderItem(lineId).catch(quiet('the sales of the day were not written again'))
  try {
    const order = await prisma.order.findUnique({ where: { id: orderId }, select: { shipments: { where: { deletedAt: null, status: { in: ['DRAFT', 'READY_TO_PICK', 'ON_HOLD', 'PICKED', 'PACKED'] } }, select: { id: true, status: true } } } })
    const { publishOutboundEvent } = await import('../../outbound-events.service.js')
    for (const s of order?.shipments ?? []) publishOutboundEvent({ type: 'shipment.updated', shipmentId: s.id, status: s.status, ts: Date.now() })
  } catch (error) { quiet('open pages were not told')(error) }
}

interface Row { order: ChangeOrder; from: Target; to: Target; lineRef: string | null }
const newRow = (tx: Tx, { order, from, to, lineRef }: Row, input: ChangeInput & { undoOfId?: string | null }, way: ChangeWay, actor: string | null) => tx.orderLineChange.create({
  data: {
    orderId: order.id, orderItemId: input.lineId, channel: order.channel, way, quantity: order.items.find((i) => i.id === input.lineId)!.quantity, reason: input.reason?.trim().slice(0, 300) || null, askedBy: actor, undoOfId: input.undoOfId ?? null, fromLineRef: way === 'SHOP' ? lineRef : null,
    fromProductId: from.id, fromSku: from.sku, fromSize: from.size, toProductId: to.id, toSku: to.sku, toSize: to.size, ...(way === 'SHOP' ? { state: 'ASKING', openOrderId: order.id } : { state: 'DONE', settledAt: new Date(), settledBy: actor }),
  },
  select: { id: true },
})
/** The change that was taken back says so. */
const closeUndone = (tx: Tx, undoOfId: string | null | undefined, actor: string | null) => (undoOfId ? tx.orderLineChange.updateMany({ where: { id: undoOfId, state: 'DONE' }, data: { state: 'UNDONE', settledBy: actor } }) : Promise.resolve(null))

/** What a press would say now, before anybody presses (a message that waits its 10 seconds, Claude's request). Writes nothing. */
export async function checkChange(input: ChangeInput): Promise<{ ok: true; from: Target; to: Target; quantity: number; free: number; way: ChangeWay; order: ChangeOrder } | { ok: false; code: ChangeCode; words: string }> {
  if (!changeSizeIsOn()) return { ok: false, code: 'SWITCH_OFF', words: CHANGE_SIZE_OFF }
  const order = await prisma.order.findFirst({ where: { id: input.orderId, deletedAt: null }, select: CHANGE_ORDER })
  if (!order) return { ok: false, code: 'NOT_FOUND', words: 'This order is not here.' }
  try {
    const { line, size, to } = await readTarget(prisma as unknown as Tx, order, input)
    const free = (await prisma.stockLevel.findMany({ where: { productId: to.id, location: { type: 'WAREHOUSE', isActive: true } }, select: { available: true } })).reduce((n, l) => n + Math.max(0, l.available), 0) + (await keptForBuyer(prisma, order.id, to.id)).reduce((n, piece) => n + piece.quantity, 0)
    if (free < line.quantity) return { ok: false, code: 'NOT_FREE', words: notFreeWords(to.size, free, line.quantity) }
    return { ok: true, from: { id: line.productId, sku: line.sku, size }, to, quantity: line.quantity, free, way: input.way ?? (order.channel === 'SHOPIFY' ? 'SHOP' : 'HERE'), order }
  } catch (error) { if (error instanceof ChangeRefused) return { ok: false, code: error.code, words: error.words }; throw error }
}

/** Changes the size of one line, or says why not. Throws only for a fault of the database: then nothing was changed. */
export async function changeSize(input: ChangeInput, actor: string | null): Promise<ChangeAnswer> {
  return change(input, actor, null)
}

/** Takes the last change of a line back, as long as there is no label. */
export async function undoChange(input: { orderId: string; changeId: string; tookOut?: boolean }, actor: string | null): Promise<ChangeAnswer> {
  const rows = await changesOf(input.orderId)
  const last = rows.find((c) => c.id === input.changeId)
  if (!last || undoable(rows, last.orderItemId)?.id !== last.id) return refusal('NOTHING_TO_UNDO', 'This was changed again, or taken back already. Look again.')
  return change({ orderId: input.orderId, lineId: last.orderItemId, fromProductId: last.toProductId, toProductId: last.fromProductId, way: last.way as ChangeWay, reason: 'Undo', tookOut: input.tookOut }, actor, last)
}

async function change(input: ChangeInput, actor: string | null, undo: SizeChangeRow | null): Promise<ChangeAnswer> {
  if (!changeSizeIsOn()) return refusal('SWITCH_OFF', CHANGE_SIZE_OFF)
  const head = await prisma.order.findFirst({ where: { id: input.orderId, deletedAt: null }, select: { id: true, channel: true, marketplace: true, channelOrderId: true } })
  if (!head) return refusal('NOT_FOUND', 'This order is not here.')
  const way = input.way ?? (head.channel === 'SHOPIFY' ? 'SHOP' : 'HERE')
  if (way === 'SHOP') return head.channel === 'SHOPIFY' ? atShop(input, actor, undo, head) : refusal('NOT_SHOPIFY', `${channelLabel(head.channel)} does not let a seller change an order.`)
  try {
    const done = await prisma.$transaction(async (tx) => {
      const order = await lockAndRead(tx, input.orderId)
      const { line, size, ...read } = await readTarget(tx, order, input)
      // Undo writes the SKU the line had, not the product's own.
      const to: Target = undo ? { ...read.to, sku: undo.fromSku } : read.to
      const from: Target = { id: line.productId, sku: line.sku, size }
      await lockSizes(tx, order.id, from.id, to)
      if (undo && !(await tx.orderLineChange.count({ where: { id: undo.id, state: 'DONE' } }))) throw new ChangeRefused('NOTHING_TO_UNDO', 'This was changed again, or taken back already. Look again.')
      const { id } = await newRow(tx, { order, from, to, lineRef: null }, { ...input, undoOfId: undo?.id }, 'HERE', actor)
      const after = await writeSwap(tx, order, line, from, to, { way: 'HERE', actor: actor ?? 'system', changeId: id, reason: input.reason ?? null, tookOut: input.tookOut })
      await closeUndone(tx, undo?.id, actor)
      return { id, after, from, to }
    }, TX)
    await afterChange(input.orderId, input.lineId, done.after, true)
    return { ok: true, state: 'DONE', changeId: done.id, words: `${changeWords({ fromSize: done.from.size, fromSku: done.from.sku, toSize: done.to.size, toSku: done.to.sku, way: 'HERE', state: 'DONE', undoOfId: undo?.id ?? null })}.` }
  } catch (error) { return answerOf(error) }
}

// ── Shopify: hold first, ask once, then write ───────────────────────

async function editOf(row: SizeChangeRow, order: Pick<ChangeOrder, 'id' | 'channelOrderId'>, variantId: string): Promise<SizeEdit> {
  const lines = await prisma.orderItem.findMany({ where: { orderId: order.id }, select: { externalLineItemId: true } })
  return {
    accountId: await shopifyOrderAccount({ orderId: order.id }), channelOrderId: order.channelOrderId, lineRef: row.fromLineRef ?? '', variantId, quantity: row.quantity, from: row.fromSize ?? row.fromSku, to: row.toSize ?? row.toSku,
    note: `Nexus: size ${row.fromSize ?? row.fromSku} changed to ${row.toSize ?? row.toSku}`, knownRefs: lines.flatMap((l) => l.externalLineItemId ?? []),
  }
}
/** The new size at this shop: the variant its listing records, else the one variant with its SKU. */
async function variantAtShop(accountId: string, product: { id: string; sku: string }): Promise<string | null> {
  const rows = await prisma.channelListing.findMany({ where: { productId: product.id, channel: 'SHOPIFY', channelConnectionId: accountId }, select: { platformAttributes: true } })
  const ids = new Set(rows.flatMap((r) => { const id = (r.platformAttributes as { variantId?: unknown } | null)?.variantId; return typeof id === 'string' || typeof id === 'number' ? [String(id).split('/').pop()!] : [] }))
  if (ids.size === 1) return `gid://shopify/ProductVariant/${[...ids][0]}`
  return ids.size ? null : variantOfSku(accountId, product.sku)
}

async function atShop(input: ChangeInput, actor: string | null, undo: SizeChangeRow | null, head: Pick<ChangeOrder, 'channel' | 'marketplace' | 'channelOrderId'>): Promise<ChangeAnswer> {
  // What can be known without a promise is asked first: nothing is held for a change that cannot start.
  let variantId: string | null
  try {
    const accountId = await shopifyOrderAccount({ orderId: input.orderId })
    if (!(await mayEditOrders(accountId))) return refusal('NO_RIGHT_AT_SHOP', 'Shopify has not given Nexus the right to change orders. Connect Shopify again in Settings, Channels.', head)
    const product = await prisma.product.findFirst({ where: { id: input.toProductId, deletedAt: null }, select: { id: true, sku: true } })
    variantId = product && await variantAtShop(accountId, product)
  } catch (error) { return refusal('SHOP_REFUSED', `Shopify could not be asked: ${(error instanceof Error ? error.message : String(error)).replace(/[.\s]+$/, '')}. Nothing was changed.`, head) }
  if (!variantId) return refusal('NOT_IN_SHOP', 'Nexus does not find this size in your Shopify shop. Do it in Shopify.', head)

  let claimed: { row: SizeChangeRow; after: OrderHoldsAfterCommit }
  try {
    claimed = await prisma.$transaction(async (tx) => {
      const order = await lockAndRead(tx, input.orderId)
      const { line, size, ...read } = await readTarget(tx, order, input)
      // Undo writes the SKU the line had, not the product's own.
      const to: Target = undo ? { ...read.to, sku: undo.fromSku } : read.to
      if (!line.externalLineItemId) throw new ChangeRefused('NOT_IN_SHOP', 'Nexus does not know this line at Shopify. Do it in Shopify.')
      const from: Target = { id: line.productId, sku: line.sku, size }
      await lockSizes(tx, order.id, from.id, to)
      if (undo && !(await tx.orderLineChange.count({ where: { id: undo.id, state: 'DONE' } }))) throw new ChangeRefused('NOTHING_TO_UNDO', 'This was changed again, or taken back already. Look again.')
      const after = await holdTarget(tx, order, line, to, actor ?? 'system')
      const { id } = await newRow(tx, { order, from, to, lineRef: line.externalLineItemId }, { ...input, undoOfId: undo?.id }, 'SHOP', actor)
      await tx.order.update({ where: { id: order.id }, data: { changeOpen: 'ASKED' } })
      return { row: await tx.orderLineChange.findUniqueOrThrow({ where: { id }, select: CHANGE_SELECT }), after }
    }, TX)
  } catch (error) { const answer = answerOf(error); return answer.ok === false ? refusal(answer.code, answer.words, head) : answer }
  await afterChange(input.orderId, input.lineId, claimed.after, false)

  const { row } = claimed
  let said: SizeEditAnswer
  // Until the commit is sent nothing can have changed; editSize itself never throws.
  try { said = await editSize(await editOf(row, { id: input.orderId, channelOrderId: head.channelOrderId }, variantId)) } catch (error) { said = { state: 'REFUSED', code: 'SHOP_REFUSED', words: `Shopify could not be asked: ${error instanceof Error ? error.message : String(error)}` } }
  return settle(row.id, said, { actor, head, tookOut: input.tookOut })
}

/** Writes down what Shopify did. A try that is over already answers what it became. */
async function settle(changeId: string, said: SizeEditAnswer, more: { actor: string | null; head: Pick<ChangeOrder, 'channel' | 'marketplace' | 'channelOrderId'>; tookOut?: boolean }): Promise<ChangeAnswer> {
  const { actor, head } = more
  const seen = await prisma.orderLineChange.findUniqueOrThrow({ where: { id: changeId }, select: CHANGE_SELECT })
  const out = await prisma.$transaction(async (tx) => {
    const order = await lockAndRead(tx, seen.orderId)
    // Read under the lock: a press and the minute job may come at the same moment.
    const row = await tx.orderLineChange.findUniqueOrThrow({ where: { id: changeId }, select: CHANGE_SELECT })
    if (row.openOrderId === null) return { state: row.state, after: nothingAfter(), moved: false }
    const now = new Date()
    if (said.state === 'NOT_SURE') {
      await tx.orderLineChange.update({ where: { id: row.id }, data: { state: 'NOT_SURE', channelWords: said.words } })
      await tx.order.update({ where: { id: order.id }, data: { changeOpen: 'NOT_SURE' } })
      return { state: 'NOT_SURE', after: nothingAfter(), moved: false }
    }
    const to: Target = { id: row.toProductId, sku: row.toSku, size: row.toSize ?? row.toSku }
    const from: Target = { id: row.fromProductId, sku: row.fromSku, size: row.fromSize ?? row.fromSku }
    await lockSizes(tx, order.id, from.id, to)
    await tx.order.update({ where: { id: order.id }, data: { changeOpen: null } })
    const over = { openOrderId: null, settledAt: now, settledBy: actor }
    if (said.state === 'REFUSED') {
      await tx.orderLineChange.update({ where: { id: row.id }, data: { ...over, state: 'REFUSED', channelWords: said.words.slice(0, 500) } })
      return { state: 'REFUSED', after: order.status === 'CANCELLED' ? nothingAfter() : await letGoOfTarget(tx, order, to, actor ?? 'system'), moved: false }
    }
    const line = order.items.find((i) => i.id === row.orderItemId)
    await tx.orderLineChange.update({ where: { id: row.id }, data: { ...over, state: 'DONE', channelWords: null, toLineRef: said.lineRef } })
    if (!line) return { state: 'DONE', after: nothingAfter(), moved: false }
    const after = nothingAfter()
    addAfter(after, await writeSwap(tx, order, line, from, to, { way: 'SHOP', actor: row.askedBy ?? actor ?? 'system', changeId: row.id, reason: row.reason, lineRef: said.lineRef, tookOut: more.tookOut }))
    await closeUndone(tx, row.undoOfId, row.askedBy)
    return { state: 'DONE', after, moved: true }
  }, TX)
  await afterChange(seen.orderId, seen.orderItemId, out.after, out.moved)
  const row = { ...seen, state: out.state }
  if (out.state === 'NOT_SURE') return { ok: true, state: 'NOT_SURE', changeId, words: said.state === 'NOT_SURE' ? said.words : NOT_SURE_WORDS }
  if (out.state === 'REFUSED') return refusal(said.state === 'REFUSED' ? said.code : 'SHOP_REFUSED', said.state === 'REFUSED' ? `${said.words.replace(/[.\s]+$/, '')}. Nothing was changed.` : 'Shopify did not change the size.', head)
  return { ok: true, state: 'DONE', changeId, words: `${changeWords(row)}.` }
}

/** "Look again": reads the order at Shopify and settles an open try. It asks Shopify for nothing. */
export async function lookAtChange(orderId: string, actor: string | null): Promise<ChangeAnswer> {
  const row = await prisma.orderLineChange.findUnique({ where: { workspace_openOrderId: workspaceKey({ openOrderId: orderId }) }, select: { ...CHANGE_SELECT, order: { select: { id: true, channel: true, marketplace: true, channelOrderId: true } } } })
  if (!row) return refusal('NOTHING_TO_UNDO', 'No change of a size is open in this order.')
  // A press that is calling Shopify at this moment writes its own answer.
  if (row.state === 'ASKING' && Date.now() - row.askedAt.getTime() < ASKING_DEAD_MS) return { ok: true, state: 'NOT_SURE', changeId: row.id, words: 'Shopify is being asked right now. Wait a moment.' }
  let said: SizeEditAnswer
  try {
    const accountId = await shopifyOrderAccount({ orderId })
    const variantId = await variantAtShop(accountId, { id: row.toProductId, sku: row.toSku })
    said = variantId ? await lookAtSize(await editOf(row, row.order, variantId)) : { state: 'NOT_SURE', words: NOT_SURE_WORDS }
  } catch { said = { state: 'NOT_SURE', words: 'Shopify could not be read just now. Try “Look again” in a moment.' } }
  return settle(row.id, said, { actor, head: row.order })
}

/** The minute job: presses that died in the middle, and answers nobody could read. Reads at Shopify only. */
export async function lookAtOpenChanges(now = new Date()): Promise<{ looked: number; settled: number; unsure: number }> {
  const sum = { looked: 0, settled: 0, unsure: 0 }
  const rows = await prisma.orderLineChange.findMany({
    // Every five minutes for the first hour, then every hour, for two weeks: `updatedAt` is the last look.
    where: { openOrderId: { not: null }, askedAt: { lt: new Date(now.getTime() - ASKING_DEAD_MS), gt: new Date(now.getTime() - 14 * 86_400_000) } }, orderBy: { updatedAt: 'asc' }, take: 25, select: { orderId: true, askedAt: true, updatedAt: true },
  })
  for (const row of rows) {
    const every = now.getTime() - row.askedAt.getTime() < 3_600_000 ? ASKING_DEAD_MS : 3_600_000
    if (now.getTime() - row.updatedAt.getTime() < every) continue
    sum.looked++
    try { const answer = await lookAtChange(row.orderId, null); if (answer.ok && answer.state === 'NOT_SURE') sum.unsure++; else sum.settled++ } catch (error) { logger.error('change size: one order could not be looked at', { orderId: row.orderId, error: error instanceof Error ? error.message : String(error) }) }
  }
  return sum
}

// ── What the pages show before a press ──────────────────────────────

const waysOf = (channel: string): SizeChangeWay[] => {
  const here = (warn: string, label = 'Send the other size'): SizeChangeWay => ({ id: 'HERE', label, what: 'Stock, pick list and label say the new size.', warn })
  if (channel === 'SHOPIFY') return [{ id: 'SHOP', label: 'Change it in the order', what: 'Shopify, stock, pick list and label all say the new size. Only for the same price.', warn: null }, here('Only for an order you changed in Shopify yourself: Nexus does not tell Shopify.', 'I changed it in Shopify already')]
  return [here(`${channelLabel(channel)} does not let a seller change an order. Its papers still say the old size.`)]
}

/** For the order window: per line what is sent, what was ordered, why it cannot change now, and what can be taken back. */
export async function sizeChangeView(orderId: string): Promise<SizeChangeView | null> {
  const [order, rows] = await Promise.all([
    prisma.order.findUnique({ where: { id: orderId }, select: { ...CHANGE_ORDER, mcfShipments: { where: { status: { notIn: [...MCF_NOT_SHIPPING_STATUSES] } }, select: { id: true } } } }), changesOf(orderId),
  ])
  if (!order) return null
  const problem = changeSizeIsOn() ? orderProblem(order, isAmazonFulfilledOrder(order, order.mcfShipments.length)) : { code: 'SWITCH_OFF' as const, words: CHANGE_SIZE_OFF }
  const orderedIds = order.items.flatMap((i) => i.orderedProductId ?? [])
  const ordered = new Map(orderedIds.length ? (await prisma.product.findMany({ where: { id: { in: orderedIds } }, select: { id: true, categoryAttributes: true, variantAttributes: true } })).map((p) => [p.id, sizeOfVariant(p)] as const) : [])
  const open = rows.find((r) => r.openOrderId)
  return {
    held: problem?.words ?? null, picked: isPicked(order), ways: waysOf(order.channel), open: open ? { words: `${changeWords(open)}.`, notSure: open.state === 'NOT_SURE', detail: open.channelWords } : null,
    lines: order.items.map((line) => {
      const size = sizeOfLine(line)
      const undo = undoable(rows, line.id)
      return {
        lineId: line.id, productId: line.productId, size, held: problem?.words ?? (size ? null : 'This line has no size.'), ordered: line.orderedSku ? { sku: line.orderedSku, size: ordered.get(line.orderedProductId ?? '') ?? null } : null,
        undo: undo ? { id: undo.id, words: `Send ${undo.fromSize ?? undo.fromSku} again`, held: problem?.words ?? null } : null,
      }
    }),
  }
}
