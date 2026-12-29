/**
 * MCP full control 07 — `change-order-size`: another size is sent in an order that has not left (the buyer wrote "better 43").
 *
 * It runs the service of the order window and of the size card beside a chat (orders/change-size/change-size.service.ts), in
 * the caller's business only, and always waits for a person who approves it in Nexus: it moves stock, and at Shopify it
 * changes the order itself. The run looks again and refuses when the order, the size or the free pieces moved. The size can be
 * put back with a request of the same kind, until the label is there.
 */
import { z } from 'zod'
import { FEATURES as F } from '@nexus/shared/permissions'
import prisma from '../../../db.js'
import { sizeStock } from '../../messages/size-stock.js'
import { sizeKey, sizeOfVariant } from '../../reviews/review-fit.js'
import { changesOf, undoable } from '../../orders/change-size/changes.js'
import { changeSize, checkChange, undoChange } from '../../orders/change-size/change-size.service.js'
import { isPicked } from '../../orders/change-size/swap.js'
import type { AgentTool, ToolResult, ToolUndo } from '../tool-types.js'
import { readAsks } from './ask-first.js'
import { staleRefusal } from './stale-preview.js'

const flag = z.preprocess((value) => (value === 'true' ? true : value === 'false' ? false : value), z.boolean())
const input = z.object({
  orderId: z.string().trim().min(1).max(64).describe('Nexus order id (from order-search)'),
  size: z.string().trim().min(1).max(20).optional().describe('the size to send instead, as the product names it, e.g. 43 or XL; leave it out with takeBack'),
  sku: z.string().trim().min(1).max(120).optional().describe('the SKU of the order line; needed only when more than one line has a size'),
  onlyInNexus: flag.optional().describe('Shopify only: true = somebody changed the order in Shopify already, so only Nexus follows'),
  takeBack: flag.optional().describe('true = send the size from before the last change again, while there is no label'),
  reason: z.string().trim().min(3).max(300).optional().describe('why, kept in the history of the order, e.g. "The buyer wrote that 42 is too small"'),
})
type Args = z.infer<typeof input>
interface Plan { orderId: string; lineId: string; fromProductId: string; toProductId: string; way: 'HERE' | 'SHOP'; undoOf: string | null }

/** What the request means now: which line, from which size to which; or why it cannot be done. */
async function planOf(a: Args): Promise<{ plan: Plan; preview: Record<string, unknown> } | { error: string }> {
  const no = (words: string) => ({ error: `${words.replace(/[.\s]+$/, '')}. Nothing was queued.` })
  if (!a.takeBack === !a.size) return no('Name the size to send, or takeBack to undo the last change')
  const order = await prisma.order.findFirst({ where: { id: a.orderId, deletedAt: null }, select: { id: true, channel: true, items: { select: { id: true, sku: true, orderedSku: true, productId: true, product: { select: { id: true, categoryAttributes: true, variantAttributes: true } } } } } })
  if (!order) return { error: 'Order not found' }
  const named = a.sku?.toLowerCase()
  const lines = order.items.flatMap((i) => { const size = i.product && sizeOfVariant(i.product); return size && i.productId && (!named || i.sku.toLowerCase() === named || i.orderedSku?.toLowerCase() === named) ? [{ id: i.id, productId: i.productId, size }] : [] })
  if (lines.length !== 1) return no(lines.length ? 'More than one line of this order has a size: name the sku' : a.sku ? `This order has no line ${a.sku} with a size` : 'Nothing in this order has a size')
  const [line] = lines
  let toProductId: string
  let way: 'HERE' | 'SHOP' = order.channel === 'SHOPIFY' && !a.onlyInNexus ? 'SHOP' : 'HERE'
  let undoOf: string | null = null
  if (a.takeBack) {
    const last = undoable(await changesOf(order.id), line.id)
    if (!last) return no('There is no change of a size to take back on this line')
    ;[toProductId, way, undoOf] = [last.fromProductId, last.way as 'HERE' | 'SHOP', last.id]
  } else {
    const cells = (await sizeStock({ productId: line.productId, orderId: order.id }))?.cells ?? []
    const cell = cells.find((c) => sizeKey(c.size) === sizeKey(a.size!))
    if (!cell) return no(`This product has no size ${a.size}. It has: ${cells.map((c) => c.size).join(', ') || 'none'}`)
    toProductId = cell.productId
  }
  const check = await checkChange({ orderId: order.id, lineId: line.id, fromProductId: line.productId, toProductId, way })
  if (check.ok === false) return no(check.code === 'PICKED' ? 'The parcel is picked already with the old size: a person changes it in the order, with the parcel in the hand' : check.words)
  const about = { id: order.id, channelOrderId: check.order.channelOrderId }
  const asks = await readAsks([about])
  asks.goesOn(about)
  const papers = way === 'SHOP' ? 'Shopify changes the order itself, only when the price stays the same' : 'The order on the channel keeps its size: its papers still say the old one'
  return {
    plan: { orderId: order.id, lineId: line.id, fromProductId: line.productId, toProductId, way, undoOf },
    preview: {
      action: 'change-order-size',
      summary: `Order ${check.order.channelOrderId}: size ${check.to.size} is sent in place of ${check.from.size}. ${check.from.size} is free again, ${check.to.size} is kept for the order.`,
      order: { id: order.id, channel: check.order.channel, marketplace: check.order.marketplace, channelOrderId: check.order.channelOrderId, status: check.order.status },
      line: { id: line.id, sku: check.from.sku, quantity: check.quantity },
      changes: { size: { from: check.from.size, to: check.to.size } },
      way, ...asks.fields(), warning: `${papers}. The buyer is not told by this.`, reason: a.reason ?? null, freePieces: check.free, picked: isPicked(check.order),
    },
  }
}
const preview = async (a: Args): Promise<ToolResult> => { const read = await planOf(a); return 'error' in read ? { ok: false, error: read.error } : { ok: true, preview: read.preview } }

const UNDO: ToolUndo = {
  async current(change) {
    const after = (change.after ?? {}) as { orderId?: string; lineId?: string }
    const line = await prisma.orderItem.findFirst({ where: { id: after.lineId, orderId: after.orderId }, select: { product: { select: { categoryAttributes: true, variantAttributes: true } } } })
    return { orderId: after.orderId, lineId: after.lineId, size: (line?.product && sizeOfVariant(line.product)) ?? null }
  },
  request(change) {
    const [before, after] = [(change.before ?? {}) as { sku?: string }, (change.after ?? {}) as { orderId?: string }]
    return after.orderId ? { tool: 'change-order-size', args: { orderId: after.orderId, takeBack: true, ...(before.sku ? { sku: before.sku } : {}), reason: 'Undo' } } : { refusal: 'This change does not name its order.' }
  },
}

const changeOrderSize: AgentTool = {
  name: 'change-order-size',
  title: 'Send another size',
  input,
  requires: [F.ordersEdit],
  category: 'orders',
  riskTier: 'high',
  readOnly: false,
  // Round 36 — other goods leave than were bought: after Claude read words of a buyer, a person decides (outside-words.ts).
  afterOutsideWords: 'person',
  alwaysAsk: true,
  openWorld: true,
  reversibility: 'partial',
  maxClaudeTrust: 'ask',
  undo: UNDO,
  description:
    'Send another size of the same product in an order that has no label yet, e.g. 43 in place of 42: the old size goes back into stock, '
    + 'the new one is kept, pick list and label say it. On Shopify the order itself changes, only when the price stays the '
    + 'same; on Amazon, eBay and Etsy the order keeps its size, and the preview warns of that. Refused when the size is not free, the '
    + 'label is there, or Amazon ships the order. The buyer is not told: write to them with send-customer-message. Always waits for a person to approve it in Nexus. '
    + 'takeBack undoes it, until there is a label. If the order changes before the approval runs, nothing is changed.',
  handler: (args) => preview(args as Args),
  async execute(args, ctx) {
    const a = args as Args
    const read = await planOf(a)
    if ('error' in read) return { ok: false, error: read.error }
    const stale = staleRefusal(ctx.approvedPreview, read.preview, ['order', 'line', 'changes', 'way'], 'the order')
    if (stale) return { ok: false, error: stale }
    const { plan } = read
    const done = plan.undoOf ? await undoChange({ orderId: plan.orderId, changeId: plan.undoOf }, ctx.userId ?? null) : await changeSize({ ...plan, reason: a.reason ?? null }, ctx.userId ?? null)
    if (done.ok === false) return { ok: false, error: done.words }
    if (done.state === 'NOT_SURE') return { ok: true, data: { orderId: plan.orderId, status: 'NOT_SURE', words: done.words } }
    const { from, to } = (read.preview.changes as { size: { from: string; to: string } }).size
    const line = await prisma.orderItem.findUnique({ where: { id: plan.lineId }, select: { sku: true } })
    return { ok: true, data: { orderId: plan.orderId, status: 'DONE', words: done.words }, change: { before: { orderId: plan.orderId, lineId: plan.lineId, size: from, sku: line?.sku ?? null }, after: { orderId: plan.orderId, lineId: plan.lineId, size: to } } }
  },
}

export const ORDER_SIZE_TOOLS: AgentTool[] = [changeOrderSize]
