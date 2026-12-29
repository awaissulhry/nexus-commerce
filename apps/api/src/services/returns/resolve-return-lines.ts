/**
 * What a return made by hand is about: its order and its products (24 December 2026). The form sent a SKU without a
 * product, so the units never came back into stock although the return said "restocked"; and "Order ID" took only
 * Nexus's inner id. Now the server finds both, and says in one plain sentence what it cannot find.
 *
 *   order    Nexus's id, or the marketplace's own order number.
 *   line     the order line named by id, else by SKU, else by barcode (EAN, GTIN, UPC) or another name of the product.
 *   no order the product by the one inbound match every channel writer uses, else by barcode or alias.
 *
 * One piece comes back once (25 December 2026): whoever WRITES a return with order lines calls `moreThanSold` in the same
 * transaction. It locks the lines, so two people with the same piece at one moment stand in a row and the second counts the first.
 */
import type { Prisma } from '@prisma/client'
import { channelLabel } from '@nexus/shared/channel-label'
import prisma from '../../db.js'
import { matchInboundSku } from '../listings/channel-sku-inbound.js'
import { lineBySku } from '../orders/change-size/changes.js'

export interface Refusal { error: string; code: string }
export interface AskedLine { orderItemId?: string | null; productId?: string | null; sku?: string | null; quantity: number }
export interface ReturnLine { orderItemId: string | null; productId: string | null; sku: string; quantity: number }

const ORDER_SELECT = {
  id: true, channel: true, channelOrderId: true, marketplace: true, currencyCode: true, fulfillmentMethod: true, channelConnectionId: true,
  items: { select: { id: true, sku: true, orderedSku: true, productId: true, quantity: true }, orderBy: { id: 'asc' as const } },
} as const
export type ReturnOrder = NonNullable<Awaited<ReturnType<typeof readOrder>>>
const readOrder = (id: string) => prisma.order.findFirst({ where: { id, deletedAt: null }, select: ORDER_SELECT })

/** The order a person named: by Nexus's id, or by the marketplace's order number (its channel decides between two). */
export async function findReturnOrder(named: string, channel?: string | null): Promise<{ order: ReturnOrder } | { refusal: Refusal }> {
  const text = named.trim()
  const own = await readOrder(text)
  if (own) return { order: own }
  const byNumber = await prisma.order.findMany({ where: { channelOrderId: { equals: text, mode: 'insensitive' }, deletedAt: null }, select: ORDER_SELECT, take: 5 })
  const hits = byNumber.length > 1 && channel ? byNumber.filter((o) => o.channel === channel.toUpperCase()) : byNumber
  if (hits.length === 1) return { order: hits[0] }
  if (!byNumber.length) return { refusal: { code: 'ORDER_NOT_FOUND', error: `Nexus has no order with the number ${text}. Check the number. No return was made.` } }
  return { refusal: { code: 'ORDER_AMBIGUOUS', error: `The number ${text} stands on more than one order (${byNumber.map((o) => channelLabel(o.channel)).join(', ')}). Choose the channel. No return was made.` } }
}

/** Products that carry this code as barcode, or as another name. */
async function productsByCode(code: string): Promise<Array<{ id: string; sku: string }>> {
  const direct = await prisma.product.findMany({ where: { deletedAt: null, OR: [{ ean: code }, { gtin: code }, { upc: code }] }, select: { id: true, sku: true }, take: 5 })
  if (direct.length) return direct
  const alias = await prisma.skuAlias.findFirst({ where: { alias: code.toLowerCase() }, select: { product: { select: { id: true, sku: true } } } })
  return alias?.product ? [alias.product] : []
}

/** The pieces of an order line that are in a return already; a return we said no to counts nothing. */
const inReturns = async (db: Pick<Prisma.TransactionClient, 'returnItem'>, orderItemId: string) =>
  (await db.returnItem.aggregate({ where: { orderItemId, return: { status: { not: 'REJECTED' } } }, _sum: { quantity: true } }))._sum.quantity ?? 0
function tooMany(line: { sku: string; quantity: number }, taken: number): Refusal {
  const left = line.quantity - taken
  return { code: 'TOO_MANY', error: `${line.sku}: the order has ${line.quantity}, and ${taken} ${taken === 1 ? 'is' : 'are'} in a return already. ${left > 0 ? `At most ${left} can come back.` : 'None is left.'} No return was made.` }
}

/**
 * Counts again, under a lock on the lines of the order that holds until the transaction ends: the first line of which more would
 * come back than was sold, or null. `lines` = what this transaction is about to write.
 */
export async function moreThanSold(tx: Prisma.TransactionClient, order: Pick<ReturnOrder, 'id' | 'items'>, lines: ReadonlyArray<Pick<ReturnLine, 'orderItemId' | 'quantity'>>): Promise<Refusal | null> {
  // NO KEY: a channel that writes its own return of this order meanwhile only checks that the line is there, and need not wait.
  await tx.$queryRaw`SELECT id FROM "OrderItem" WHERE "orderId" = ${order.id} ORDER BY id FOR NO KEY UPDATE`
  for (const id of new Set(lines.map((l) => l.orderItemId))) {
    const line = order.items.find((l) => l.id === id)
    if (!line) continue
    const taken = await inReturns(tx, line.id)
    if (lines.filter((l) => l.orderItemId === id).reduce((n, l) => n + l.quantity, 0) > line.quantity - taken) return tooMany(line, taken)
  }
  return null
}

/** The lines of the return, each with its product; or why one cannot be made. */
export async function resolveReturnLines(asked: AskedLine[], order: ReturnOrder | null, channel: string): Promise<{ lines: ReturnLine[] } | { refusal: Refusal }> {
  const lines: ReturnLine[] = []
  const no = (code: string, words: string) => ({ refusal: { code, error: `${words} No return was made.` } })
  for (const item of asked) {
    const code = item.sku?.trim() ?? ''
    if (!Number.isInteger(item.quantity) || item.quantity < 1) return no('BAD_QUANTITY', `Give a number of pieces of 1 or more for ${code || 'each item'}.`)
    if (order) {
      const free = (l: { id: string }) => !lines.some((made) => made.orderItemId === l.id)
      let line = item.orderItemId ? order.items.find((l) => l.id === item.orderItemId) : undefined
      if (item.orderItemId && !line) return no('LINE_NOT_FOUND', `Order ${order.channelOrderId} has no line ${item.orderItemId}.`)
      // Another size was sent than ordered: the piece in the hand names what was sent, the channel's paper what was ordered.
      line ??= lineBySku(order.items.filter(free), code, 'HAND') ?? lineBySku(order.items, code, 'HAND')
      let product: { id: string; sku: string } | null = null
      if (!line) {
        const products = code ? await productsByCode(code) : []
        const own = await prisma.product.findFirst({ where: { sku: { equals: code, mode: 'insensitive' }, deletedAt: null }, select: { id: true, sku: true } })
        const ids = [...products, ...(own ? [own] : [])]
        line = order.items.find((l) => ids.some((p) => p.id === l.productId))
        product = line ? ids.find((p) => p.id === line!.productId) ?? null : null
      }
      if (!line) return no('ITEM_NOT_IN_ORDER', `${code || 'This item'} is not in order ${order.channelOrderId}. Its items: ${order.items.map((l) => l.sku).join(', ') || 'none'}.`)
      const taken = await inReturns(prisma, line.id) + lines.filter((made) => made.orderItemId === line!.id).reduce((n, made) => n + made.quantity, 0)
      if (item.quantity > line.quantity - taken) return { refusal: tooMany(line, taken) }
      const productId = line.productId ?? product?.id ?? (await productOfSku(order.channel, order.channelConnectionId, order.marketplace, line.sku)).id
      if (!productId) return no('PRODUCT_NOT_FOUND', `${line.sku} of order ${order.channelOrderId} is not linked to a product in Nexus, so its stock could not come back. Link the order line first.`)
      lines.push({ orderItemId: line.id, productId, sku: line.sku, quantity: item.quantity })
      continue
    }
    if (item.productId) {
      const named = await prisma.product.findFirst({ where: { id: item.productId, deletedAt: null }, select: { id: true, sku: true } })
      if (!named) return no('PRODUCT_NOT_FOUND', `The product of ${code || 'this item'} is not in Nexus.`)
      lines.push({ orderItemId: null, productId: named.id, sku: code || named.sku, quantity: item.quantity })
      continue
    }
    if (!code) return no('ITEM_NOT_NAMED', 'Give the SKU or the barcode of each item.')
    const hit = await productOfSku(channel, null, null, code)
    if (hit.problem) return no('PRODUCT_AMBIGUOUS', hit.problem)
    if (hit.id) { lines.push({ orderItemId: null, productId: hit.id, sku: code, quantity: item.quantity }); continue }
    const products = await productsByCode(code)
    if (products.length > 1) return no('PRODUCT_AMBIGUOUS', `${code} stands on more than one product (${products.map((p) => p.sku).join(', ')}). Give the SKU.`)
    if (!products.length) return no('PRODUCT_NOT_FOUND', `Nexus knows no product with the SKU or barcode ${code}. Check it.`)
    lines.push({ orderItemId: null, productId: products[0].id, sku: products[0].sku, quantity: item.quantity })
  }
  return { lines }
}

async function productOfSku(channel: string, channelConnectionId: string | null, marketplace: string | null, sku: string): Promise<{ id: string | null; problem?: string }> {
  const match = await matchInboundSku(prisma, { channel, channelConnectionId, marketplace, sku })
  return { id: match.productId, problem: match.problem?.sentence }
}

/** The product of a return item that has none yet, tried again when its goods go into stock. */
export async function productOfReturnItem(item: { sku: string; orderItemId: string | null }, ret: { channel: string; marketplace: string | null; orderId: string | null }): Promise<string | null> {
  if (item.orderItemId) {
    const line = await prisma.orderItem.findFirst({ where: { id: item.orderItemId }, select: { productId: true } })
    if (line?.productId) return line.productId
  }
  const order = ret.orderId ? await prisma.order.findFirst({ where: { id: ret.orderId }, select: { channelConnectionId: true, marketplace: true, items: { select: { sku: true, orderedSku: true, productId: true } } } }) : null
  const line = lineBySku(order?.items.filter((l) => l.productId) ?? [], item.sku, 'HAND')
  if (line) return line.productId
  const hit = await productOfSku(ret.channel, order?.channelConnectionId ?? null, order?.marketplace ?? null, item.sku)
  if (hit.id || hit.problem) return hit.id
  const products = await productsByCode(item.sku.trim())
  return products.length === 1 ? products[0].id : null
}
