/**
 * "Read its orders from today on" (Channels › Connection of a Shopify shop). After "Disconnect" a fresh "Connect" makes a new
 * connection without a start date, so Nexus takes no order of it in: that stays so until a person says yes, because orders take stock.
 *
 * `orderReading` is the look before: which shop, from which day, and, when the same shop was connected in this business before, the
 * old start date as the second choice, with how long it was away. Nothing here asks Shopify, so nobody can say how many orders
 * were placed meanwhile: the page says the days. `tellOrdersNotRead` is the one line a day about orders that came all the same.
 */
import { workspaceKey } from '@nexus/database/workspace-context'
import prisma from '../../db.js'
import { writeDailyNote } from '../cx/ingress/daily-note.js'
import { shopifyOrderIngestEnabled, shopifyOrderIngestStart } from './order-ingest-switch.js'
import { shopNamesOf } from './shop-of-message.js'

const DAY = 86_400_000
/** An order somebody still has to send: when it was placed before the start date, Nexus does not hear what happens to it in Shopify. */
const OPEN = ['PENDING', 'PROCESSING', 'PARTIALLY_SHIPPED', 'ON_HOLD', 'AWAITING_PAYMENT'] as const
const SHOP = { id: true, channelType: true, isActive: true, region: true, externalAccountId: true, identity: true, updatedAt: true } as const

export interface EarlierStart { since: string; /** When this shop went away; its orders since then never came in. */ awaySince: string; awayDays: number }
export interface OrderReading {
  shop: string | null
  /** The switch of the server: while it is off, nothing is read, whatever stands here. */
  switchOn: boolean
  since: string | null
  earlier: EarlierStart | null
  /** Orders of this shop that are still open in Nexus. With a start from today on, what Shopify says about them later is not read. */
  openOrders: number
}

/** Null: this is no Shopify shop that is connected in this business. */
export async function orderReading(connectionId: string, now = new Date()): Promise<OrderReading | null> {
  const row = await prisma.channelConnection.findUnique({ where: { id: connectionId }, select: SHOP })
  if (!row?.isActive || row.channelType !== 'SHOPIFY') return null
  const [start, before] = await Promise.all([shopifyOrderIngestStart(connectionId), row.externalAccountId
    ? prisma.channelConnection.findMany({ where: { channelType: 'SHOPIFY', externalAccountId: row.externalAccountId, id: { not: connectionId } }, select: SHOP })
    : []])
  const ids = [connectionId, ...before.map((one) => one.id)]
  const openOrders = await prisma.order.count({ where: { channel: 'SHOPIFY', channelConnectionId: { in: ids }, status: { in: [...OPEN] }, deletedAt: null } })
  return { shop: shopNamesOf(row)[0] ?? null, switchOn: shopifyOrderIngestEnabled(), since: start?.since.toISOString() ?? null, earlier: start ? null : await earlierStart(before, now), openOrders }
}

async function earlierStart(before: Array<{ id: string; updatedAt: Date }>, now: Date): Promise<EarlierStart | null> {
  if (!before.length) return null
  // The last one that read orders. An older one ended earlier, and its orders are in that one's time, too.
  const old = await prisma.shopifyOrderIngest.findFirst({ where: { connectionId: { in: before.map((one) => one.id) } }, orderBy: { activatedAt: 'desc' }, select: { connectionId: true, activatedAt: true } })
  if (!old) return null
  const ended = await prisma.connectionEvent.findFirst({ where: { connectionId: old.connectionId, type: { in: ['disconnect', 'revoke'] } }, orderBy: { createdAt: 'desc' }, select: { createdAt: true } })
  const awaySince = ended?.createdAt ?? before.find((one) => one.id === old.connectionId)!.updatedAt
  return { since: old.activatedAt.toISOString(), awaySince: awaySince.toISOString(), awayDays: Math.max(1, Math.ceil((now.getTime() - awaySince.getTime()) / DAY)) }
}

/** Writes the old start date for the new connection, once. False: it has a start date already, and keeps it. */
export async function takeEarlierStart(connectionId: string, since: Date, by: string | null): Promise<boolean> {
  const { count } = await prisma.shopifyOrderIngest.createMany({ data: [{ connectionId, activatedAt: since, activatedBy: by }], skipDuplicates: true })
  if (count === 1) return true
  await prisma.shopifyOrderIngest.findUniqueOrThrow({ where: { workspace_connectionId: workspaceKey({ connectionId }) }, select: { id: true } })
  return false
}

/** An order came for a shop whose orders are not read: answered, not taken in, and said once a day. */
export async function tellOrdersNotRead(connectionId: string): Promise<void> {
  const row = await prisma.channelConnection.findUnique({ where: { id: connectionId }, select: SHOP })
  const shop = (row && shopNamesOf(row)[0]) ?? 'this shop'
  await writeDailyNote({
    channel: 'SHOPIFY', event: 'orders not read', key: connectionId, connectionId, verifiedBy: 'shopify_hmac',
    words: `Orders of ${shop} are not read. Nothing was taken in, and no stock was taken.`,
    bell: { title: `Orders of ${shop} are not read`, body: 'The shop is connected, but nobody said from which day Nexus reads its orders. Open the connection and press “Read its orders from today on”.', href: `/channels?account=${connectionId}&part=connection` },
  })
}
