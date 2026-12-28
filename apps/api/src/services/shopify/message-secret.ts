/**
 * The secret a shop signs its messages with. The app of Nexus signs the messages that Nexus signed up for, with one secret for every
 * shop (`ChannelApp`). Messages that a person made by hand in the shop (Shopify › Settings › Notifications › Webhooks) are signed
 * with a secret of that shop: it is kept with the connection, encrypted like the other keys, and it counts for that shop only.
 */
import prisma from '../../db.js'
import { decryptSecret, encryptSecret } from '../../lib/crypto.js'
import { withIngressWorkspace } from '../../lib/workspace-ingress.js'
import { logger } from '../../utils/logger.js'
import { WebhookValidator } from '../../utils/webhook.js'
import { digestOf, recordInbound } from '../cx/ingress/ledger.js'
import type { ShopRoute } from './shop-of-message.js'

export const MIN_SECRET = 16

/** Is this message signed with the shop's own secret? False when the shop has none, or when it cannot be read (the log says so). */
export async function signedByShopItself(shop: ShopRoute, body: Buffer | undefined, signature: string | undefined): Promise<boolean> {
  const row = await withIngressWorkspace(shop.workspaceId, () => prisma.channelConnection.findUnique({ where: { id: shop.connectionId }, select: { webhookSecretEnc: true } }))
  if (!row?.webhookSecretEnc) return false
  try { return WebhookValidator.validateShopifySignature(body, signature, decryptSecret(row.webhookSecretEnc)).isValid } catch (error) {
    logger.error('[ShopifyWebhooks] the own secret of a shop could not be read', { connectionId: shop.connectionId, error: error instanceof Error ? error.message : String(error) })
    return false
  }
}

/** The time, the topic and a fingerprint, in the business of the shop it claims: who sent it is not proven, so no word of it is kept. */
export async function noteWrongSignature(shop: ShopRoute, eventType: string, body: Buffer | undefined): Promise<void> {
  await withIngressWorkspace(shop.workspaceId, () => recordInbound({
    channel: 'SHOPIFY', eventType, externalId: body ? `refused:${digestOf(body)}` : null, rawBody: null, payload: {}, connectionId: shop.connectionId,
    signatureOk: false, verifiedBy: 'shopify_hmac', status: 'failed', lastError: 'Wrong signature',
  }))
}

/** Null takes it away. Answers a sentence when it cannot be. */
export async function setMessageSecret(connectionId: string, secret: string | null): Promise<string | null> {
  const row = await prisma.channelConnection.findUnique({ where: { id: connectionId }, select: { channelType: true, isActive: true } })
  if (!row?.isActive) return 'This account is not connected here.'
  if (row.channelType !== 'SHOPIFY') return 'Only a Shopify shop has a secret of its own for messages.'
  if (secret !== null && secret.length < MIN_SECRET) return `This is too short for a secret. Copy all of it: at least ${MIN_SECRET} letters and numbers.`
  await prisma.channelConnection.update({ where: { id: connectionId }, data: { webhookSecretEnc: secret === null ? null : encryptSecret(secret) } })
  return null
}
