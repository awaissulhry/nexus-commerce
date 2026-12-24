/**
 * The line in Channels about messages that were not taken in, because no connection here is the shop they name. It stands in the
 * business that had this shop, else in the business of the only shop that is connected now: that shop may have a new name.
 *
 * One line for each shop and day (Settings › Channels › Ingress, and Sync logs › Webhooks), with how often they came and when last,
 * and one notice in the bell until it is read. Only the shop's name: never a word of the message, no buyer and no order.
 */
import prisma from '../../db.js'
import { withIngressWorkspace } from '../../lib/workspace-ingress.js'
import { logger } from '../../utils/logger.js'
import { raiseChannelAlert } from '../cx/channel-alerts.service.js'
import { recordInbound } from '../cx/ingress/ledger.js'
import type { ShopRoute } from './shop-of-message.js'

export const OTHER_SHOP_EVENT = 'another shop'
const PLACE = 'Europe/Rome'

export async function noteOtherShop(where: ShopRoute, shop: string, had: boolean, now = new Date()): Promise<void> {
  const first = had ? `Messages came of a shop that is switched off here: ${shop}. Nothing was taken in.` : `Messages of another shop came: ${shop}. Nothing was taken in.`
  try {
    await withIngressWorkspace(where.workspaceId, async () => {
      const day = new Intl.DateTimeFormat('en-CA', { timeZone: PLACE }).format(now), clock = new Intl.DateTimeFormat('en-GB', { timeZone: PLACE, hour: '2-digit', minute: '2-digit' }).format(now)
      // `dlq`: nothing will try it again, which is what the page says about it.
      const row = await recordInbound({ channel: 'SHOPIFY', eventType: OTHER_SHOP_EVENT, externalId: `another-shop:${shop}:${day}`, rawBody: null, payload: { shop }, signatureOk: true, verifiedBy: 'shopify_hmac', status: 'dlq', lastError: first })
      if (!row.id) return
      const { deliveries } = await prisma.webhookEvent.findUniqueOrThrow({ where: { id: row.id }, select: { deliveries: true } })
      const words = `${first} It came ${deliveries === 1 ? 'once' : `${deliveries} times`} today, the last time at ${clock}.`
      await prisma.webhookEvent.updateMany({ where: { id: row.id }, data: { lastError: words, error: words } })
      await raiseChannelAlert({
        kind: 'channel-notification-unresolved', severity: 'warn', title: first,
        body: had ? 'Connect the shop again if you want its orders here. If not, Shopify stops by itself.' : 'If your shop has a new myshopify name, Nexus learns it within 15 minutes and takes the messages in then. If not, it is a shop that is not connected here.',
        entityType: 'ShopifyShop', entityId: shop, href: '/settings/channels',
      })
    })
  } catch (error) {
    // The note is about a message that is refused anyway: that it could not be written changes nothing about the answer.
    logger.warn('[ShopifyWebhooks] the note about another shop could not be written', { shop, error: error instanceof Error ? error.message : String(error) })
  }
}
