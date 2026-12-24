import type { Prisma } from '@prisma/client'
import { envEnabled } from '../../../utils/env-flag.js'
import { tokenServiceEnabled } from '../token.service.js'

/** Deploy everywhere with processing off; retire old workers before activation. */
export const ebayInboundProcessingEnabled = () => process.env.NEXUS_ENABLE_EBAY_INBOUND_PROCESSING === '1'
export const ebayInboundProcessingReady = () => ebayInboundProcessingEnabled() && tokenServiceEnabled()
/** Order notices need their own explicit switch on top of processing (default OFF): until activation
 *  a stored ORDER_CONFIRMATION is held, never claimed, never dead-lettered. */
export const ebayOrderNoticesEnabled = () => process.env.NEXUS_ENABLE_EBAY_ORDER_NOTICES === '1'
/**
 * Message notices (NEW_MESSAGE) need their own switch AND the switch of the message read: a notice only says "look here",
 * and looking is a read. Default OFF; a stored one is held, never claimed, never dead-lettered. While it is off nothing is
 * missing: the 5-minute read (jobs/messages-ebay-read.job.ts) brings every message.
 */
export const ebayMessageNoticesEnabled = () => process.env.NEXUS_ENABLE_EBAY_MESSAGE_NOTICES === '1' && envEnabled('NEXUS_ENABLE_EBAY_MESSAGES_READ')
/** The topics whose stored receipts wait for their switch now. */
export const heldEbayTopics = (): string[] => [...(ebayOrderNoticesEnabled() ? [] : ['ORDER_CONFIRMATION']), ...(ebayMessageNoticesEnabled() ? [] : ['NEW_MESSAGE'])]

/** Only pristine receipts admitted by this protocol can be activated automatically. */
export function heldEbayInboundWhere(): Prisma.WebhookEventWhereInput {
  return {
    channel: 'EBAY', signatureOk: true, verifiedBy: 'ebay_ecdsa', archivedAt: null,
    status: 'pending', attempts: 0, isProcessed: false, processedAt: null,
    nextAttemptAt: null, leaseToken: null, leaseUntil: null, processingToken: null, processingUntil: null, connectionId: { not: null },
    OR: [{ externalId: { startsWith: 'ebay:production:' } }, { externalId: { startsWith: 'ebay:sandbox:' } }],
    NOT: { externalId: { in: ['ebay:production:', 'ebay:sandbox:'] } },
  }
}
