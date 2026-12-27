/**
 * Channels › Connection › Messages: does this account's channel tell Nexus what happens there? When the last message came, what
 * was not taken in and why, and what a person has to set. READ ONLY, and never a secret: only whether there is one.
 */
import { Prisma } from '@prisma/client'
import prisma from '../../db.js'
import { NOTE_EVENTS } from '../cx/ingress/daily-note.js'
import { publicApiOrigin } from '../public-api-origin.js'
import { orderReading, type OrderReading } from '../shopify/order-reading.js'
import { shopNamesOf, shopOfMessage } from '../shopify/shop-of-message.js'
import { SHOPIFY_TOPIC_REGISTRATIONS } from '../shopify/webhook-registration.service.js'
import { plainName } from './activity.js'

const DAY = 24 * 3600_000
export interface MessagesView {
  last: { at: string; what: string } | null
  day: number
  /** Of the last 7 days: what came and was not taken in, newest first. */
  notTaken: Array<{ at: string; words: string }>
  /** False: this channel tells nobody, Nexus asks it. */
  tells: boolean
  /** Only for a Shopify shop. */
  shop: { name: string | null; /** Two connections keep this name: nothing is taken in for either. */ twice: boolean; ownSecret: boolean; addresses: Array<{ what: string; address: string }>; orders: OrderReading | null } | null
}

/** The words a person sees in Shopify for each message that can be made by hand there. */
const TOPIC_WORDS: Record<string, string> = { ORDERS_CREATE: 'Order creation', ORDERS_UPDATED: 'Order update', FULFILLMENTS_CREATE: 'Fulfillment creation', REFUNDS_CREATE: 'Refund create' }
/** They tell Nexus nothing by themselves. */
const ASKED: readonly string[] = ['GOOGLE', 'AMAZON_ADS', 'WOOCOMMERCE']

export async function messagesIn(account: { id: string; channel: string; isMain: boolean }, now = new Date()): Promise<MessagesView> {
  // Amazon's messages name no account in their row: they are the main account's.
  const mine: Prisma.WebhookEventWhereInput = account.isMain ? { channel: account.channel, OR: [{ connectionId: account.id }, { connectionId: null }] } : { connectionId: account.id }
  // NULL is "nothing to check" (Amazon's queue): only `false` was refused.
  const taken: Prisma.WebhookEventWhereInput = { AND: [mine, { OR: [{ signatureOk: true }, { signatureOk: null }] }, { eventType: { notIn: [...NOTE_EVENTS] } }] }
  const since = new Date(now.getTime() - 7 * DAY)
  const [last, day, notes, wrong, shop] = await Promise.all([
    prisma.webhookEvent.findFirst({ where: taken, orderBy: { createdAt: 'desc' }, select: { createdAt: true, eventType: true } }),
    prisma.webhookEvent.count({ where: { AND: [taken, { createdAt: { gte: new Date(now.getTime() - DAY) } }] } }),
    prisma.webhookEvent.findMany({ where: { AND: [mine, { eventType: { in: [...NOTE_EVENTS] }, updatedAt: { gte: since } }] }, orderBy: { updatedAt: 'desc' }, take: 7, select: { updatedAt: true, lastError: true } }),
    prisma.webhookEvent.aggregate({ where: { connectionId: account.id, signatureOk: false, createdAt: { gte: since } }, _count: { _all: true }, _max: { createdAt: true } }),
    account.channel === 'SHOPIFY' ? shopOf(account.id, now) : null,
  ])
  const n = wrong._count._all
  return {
    last: last ? { at: last.createdAt.toISOString(), what: plainName(last.eventType) } : null, day, tells: !ASKED.includes(account.channel), shop,
    notTaken: [
      ...(n && wrong._max.createdAt ? [{ at: wrong._max.createdAt.toISOString(), words: `${n === 1 ? 'A message' : `${n} messages`} with a wrong signature. Nothing was taken in.` }] : []),
      ...notes.map((note) => ({ at: note.updatedAt.toISOString(), words: note.lastError ?? 'Messages came that were not taken in.' })),
    ].sort((a, b) => b.at.localeCompare(a.at)),
  }
}

async function shopOf(id: string, now: Date): Promise<MessagesView['shop']> {
  const row = await prisma.channelConnection.findUnique({ where: { id }, select: { region: true, externalAccountId: true, identity: true, webhookSecretEnc: true } })
  if (!row) return null
  const name = shopNamesOf(row)[0] ?? null, here = publicApiOrigin()
  const [orders, found] = await Promise.all([orderReading(id, now), name ? shopOfMessage(name) : null])
  return {
    name, orders, ownSecret: !!row.webhookSecretEnc, twice: !!found && 'refused' in found && found.refused === 'shop_connected_twice',
    addresses: 'error' in here ? [] : SHOPIFY_TOPIC_REGISTRATIONS.flatMap((one) => (TOPIC_WORDS[one.topic] ? [{ what: TOPIC_WORDS[one.topic], address: `${here.origin}${one.path}` }] : [])),
  }
}
