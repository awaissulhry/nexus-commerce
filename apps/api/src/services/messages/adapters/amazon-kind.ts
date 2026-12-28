/**
 * Messages › Amazon, the first message — Amazon lets a shop start only with its official question before the parcel leaves
 * (SP-API Messaging, confirmOrderDetails). Asks Amazon first whether this order allows it (marketplace-messaging.service.ts).
 */
import { AMAZON_QUESTION_KIND, sendAmazonMessage } from '../../comms/marketplace-messaging.service.js'
import { amazonMarketplaceIdFor } from '../../reviews/amazon-solicitations.service.js'
import { failed, unsure, type ChannelAdapter } from './types.js'

export const amazonKindAdapter: ChannelAdapter = {
  route: 'AMAZON',
  async send(message) {
    const marketplaceId = amazonMarketplaceIdFor(message.order?.marketplace)
    if (!message.orderId || !message.order || !marketplaceId) return failed('NO_ADDRESS', 'Nexus does not know the Amazon order or its market.')
    const sent = await sendAmazonMessage({ orderId: message.orderId, amazonOrderId: message.order.number, marketplaceId, kind: AMAZON_QUESTION_KIND, text: message.body })
    if (sent.outcome === 'UNKNOWN') return unsure(sent.error ?? 'Amazon gave no answer.')
    if (sent.outcome === 'FAILED') return failed(/does not allow/.test(sent.error ?? '') ? 'NOT_ALLOWED' : 'REFUSED', sent.error ?? 'Amazon refused it.')
    return { outcome: sent.outcome, providerRef: sent.providerRef }
  },
}
