/**
 * The order's number as the BUYER knows it. Shopify tells the buyer "#1499" and Nexus stores Shopify's inner id
 * ("5978123456789") as `channelOrderId`: nobody finds an order by that. Every other channel shows the buyer the number Nexus
 * stores. For everything a buyer reads: the words of a mail, its subject, a text for an AI.
 */
import prisma from '../../db.js'

const LONGEST = 40
const known = (name: unknown): string | null => (typeof name === 'string' && name.trim() ? name.trim().slice(0, LONGEST) : null)

/** For an order whose `shopifyMetadata` is read already. */
export function numberForBuyer(order: { channel: string; channelOrderId: string; shopifyMetadata?: unknown }): string {
  const name = order.channel === 'SHOPIFY' ? known((order.shopifyMetadata as { name?: unknown } | null | undefined)?.name) : null
  return name ?? order.channelOrderId
}

interface Numbered { id: string; channel: string; channelOrderId: string }
/** For many orders at once, by order id: only the names are read, not the whole bodies Shopify sent. */
export async function readNumbersForBuyers(orders: readonly Numbered[]): Promise<Map<string, string>> {
  const shop = orders.filter((order) => order.channel === 'SHOPIFY').map((order) => order.id)
  const rows = shop.length ? await prisma.$queryRaw<{ id: string; name: string | null }[]>`SELECT id, "shopifyMetadata"->>'name' AS name FROM "Order" WHERE id = ANY(${shop}::text[])` : []
  const names = new Map(rows.map((row) => [row.id, known(row.name)]))
  return new Map(orders.map((order) => [order.id, names.get(order.id) ?? order.channelOrderId]))
}

/** For one order. */
export async function readNumberForBuyer(order: Numbered): Promise<string> {
  if (order.channel !== 'SHOPIFY') return order.channelOrderId
  const [row] = await prisma.$queryRaw<{ name: string | null }[]>`SELECT "shopifyMetadata"->>'name' AS name FROM "Order" WHERE id = ${order.id}`
  return known(row?.name) ?? order.channelOrderId
}
