/**
 * Settings › Data and privacy: who is this buyer? From an e-mail or an order number to everything that is certainly the same person.
 *
 * Certain is: the same e-mail letter for letter, a buyer whom a person joined with them, an order that hangs on one of these buyers, and
 * the same eBay name. A name or an address alone is never enough: two people may share it. Where the orders carry more than one name the
 * page says so, and a person decides. Every read is in this business only.
 */
import prisma from '../../db.js'
import { workspaceIdForQuery } from '../../lib/workspace-context.js'
import { emailsOfPerson } from '../customers/buyer-decision.js'
import { chatsOfBuyer } from '../messages/thread-store.js'
import { shownName } from '../messages/thread-rules.js'

export interface Person { emails: string[]; names: string[]; customerIds: string[]; orderIds: string[]; chatIds: string[]; ebayNames: string[] }
export interface OrderChoice { id: string; number: string; channel: string; name: string | null; day: string }
export type Found = { state: 'none' } | { state: 'choose'; orders: OrderChoice[] } | { state: 'one'; person: Person }
export interface Asked { q?: unknown; orderId?: unknown }

const text = (value: unknown, max: number): string => (typeof value === 'string' ? value.trim().slice(0, max) : '')
const isMail = (value: string) => /^[^\s@]+@[^\s@]+$/.test(value)
/** More orders than this hang on one address only when it is no buyer's address (the shop's own on orders typed by hand). */
export const ORDERS_MAX = 2_000

interface OrderPart { id: string; customerId: string | null; customerEmail: string; customerName: string; ebayName: string | null }
const ordersOf = (by: { ids?: string[]; emails?: string[]; customerIds?: string[]; ebayNames?: string[] }) => prisma.$queryRaw<OrderPart[]>`
  SELECT id, "customerId", "customerEmail", "customerName", CASE WHEN jsonb_typeof("ebayMetadata"->'buyer'->'username') = 'string' THEN "ebayMetadata"->'buyer'->>'username' END AS "ebayName" FROM "Order"
   WHERE "workspaceId" = ${workspaceIdForQuery()} AND (id = ANY(${by.ids ?? []}) OR lower("customerEmail") = ANY(${by.emails ?? []}) OR "customerId" = ANY(${by.customerIds ?? []})
     OR (channel::text = 'EBAY' AND "ebayMetadata"->'buyer'->>'username' = ANY(${by.ebayNames ?? []})))
   ORDER BY "createdAt" DESC, id LIMIT ${ORDERS_MAX + 1}`

export class TooMany extends Error { constructor() { super(`More than ${ORDERS_MAX.toLocaleString('en-GB')} orders carry this address, so it is not the address of one buyer. Look for one order instead.`); this.name = 'TooMany' } }

export async function findBuyer(asked: Asked): Promise<Found> {
  const q = text(asked.q, 254), orderId = text(asked.orderId, 100)
  let seeds: OrderPart[] = []
  const emails = new Set<string>()
  if (orderId) seeds = await ordersOf({ ids: [orderId] })
  else if (isMail(q)) emails.add(q.toLowerCase())
  else if (q) {
    const number = q.replace(/^#/, '').toLowerCase()
    const rows = await prisma.$queryRaw<Array<{ id: string; channelOrderId: string; channel: string; customerName: string; at: Date }>>`
      SELECT id, "channelOrderId", channel::text AS channel, "customerName", COALESCE("purchaseDate", "createdAt") AS at FROM "Order"
       WHERE "workspaceId" = ${workspaceIdForQuery()} AND lower("channelOrderId") = ANY(${[number, `#${number}`]}) ORDER BY at DESC LIMIT 20`
    if (rows.length > 1) return { state: 'choose', orders: rows.map((row) => ({ id: row.id, number: row.channelOrderId, channel: row.channel, name: shownName(row.customerName), day: row.at.toISOString() })) }
    if (rows.length === 1) seeds = await ordersOf({ ids: [rows[0].id] })
  }
  if (!seeds.length && !emails.size) return { state: 'none' }

  const customers = new Map<string, { id: string; email: string; name: string | null }>(), ebayNames = new Set<string>()
  let orders = seeds
  // Each round may bring one more address of the same person (a joined buyer). It stands still after two or three.
  for (let round = 0; round < 5; round++) {
    const before = `${emails.size}|${customers.size}|${orders.length}|${ebayNames.size}`
    for (const order of orders) { const mail = order.customerEmail.trim().toLowerCase(); if (isMail(mail)) emails.add(mail); if (order.ebayName) ebayNames.add(order.ebayName) }
    for (const mail of [...emails]) for (const one of await emailsOfPerson(mail)) if (one) emails.add(one)
    const hung = [...new Set(orders.flatMap((order) => order.customerId ?? []))]
    const rows = await prisma.$queryRaw<Array<{ id: string; email: string; name: string | null }>>`
      WITH roots AS (SELECT COALESCE("joinedIntoId", id) AS id FROM "Customer" WHERE "workspaceId" = ${workspaceIdForQuery()} AND (id = ANY(${hung}) OR (email <> '' AND lower(email) = ANY(${[...emails]}))))
      SELECT id, email, name FROM "Customer" WHERE "workspaceId" = ${workspaceIdForQuery()} AND (id IN (SELECT id FROM roots) OR "joinedIntoId" IN (SELECT id FROM roots))`
    for (const row of rows) { customers.set(row.id, row); if (isMail(row.email.trim())) emails.add(row.email.trim().toLowerCase()) }
    orders = await ordersOf({ ids: seeds.map((order) => order.id), emails: [...emails], customerIds: [...customers.keys()], ebayNames: [...ebayNames] })
    if (orders.length > ORDERS_MAX) throw new TooMany()
    if (before === `${emails.size}|${customers.size}|${orders.length}|${ebayNames.size}`) break
  }
  const orderIds = orders.map((order) => order.id), customerIds = [...customers.keys()]
  const chatIds = await chatsOfBuyer({ emails: [...emails], orderIds, customerIds, ebayNames: [...ebayNames] })
  // An address that stands nowhere here is nobody we know. (A mail-stop or a yes to advertising alone is asked for by the places.)
  const names = new Map<string, string>()
  for (const name of [...orders.map((o) => o.customerName), ...[...customers.values()].map((c) => c.name)]) { const shown = shownName(name); if (shown && !names.has(shown.toLowerCase())) names.set(shown.toLowerCase(), shown) }
  return { state: 'one', person: { emails: [...emails].sort(), names: [...names.values()], customerIds, orderIds, chatIds, ebayNames: [...ebayNames] } }
}
