/**
 * Stored NEW_MESSAGE execution: the notice names an account and a conversation, and that conversation is read back from
 * eBay with this account's own sign-in (services/messages/sources/ebay-read.ts). Held unless
 * NEXUS_ENABLE_EBAY_MESSAGE_NOTICES=1 and NEXUS_ENABLE_EBAY_MESSAGES_READ=1 (ebay-processing-policy.ts).
 *
 * The 5-minute read brings every message with or without this notice. So a notice that cannot be used (an account that must
 * be connected again, a conversation that is gone, eBay down for all its tries) ends quietly as done: it is no work for a
 * person, and nothing is lost. Only a notice for another seller than its account is a dead letter.
 */
import prisma from '../../../db.js'
import { workspaceIdForQuery } from '../../../lib/workspace-context.js'
import { logger } from '../../../utils/logger.js'
import { EbayMessageReadError } from '../connectors/ebay/message-client.js'
import { ebaySellerIdentity } from '../ebay-identity.js'
import { readEbayConversation, readEbayAccountNow } from '../../messages/sources/ebay-read.js'
import { commitEbayInbound, finishEbayInbound, type EbayInboundClaim } from './ebay-claims.js'
import { raiseEbayFailureNotificationInTx } from './ebay-failure-notification.js'
import { ebayMessageNoticeTarget } from './ebay-message-notice.js'
import { readEbayNoticeIdentity } from './ebay-revocation-notice.js'
import { MAX_INBOUND_ATTEMPTS } from './ledger.js'
import type { EbayProcessingOutcome } from './ebay-processing.js'

/** Is the notice for the seller of its own account? Checked before any call. */
async function forItsAccount(claim: EbayInboundClaim): Promise<boolean> {
  if (!claim.connectionId) return false
  const account = await prisma.channelConnection.findFirst({
    where: { id: claim.connectionId, workspaceId: workspaceIdForQuery(), channelType: 'EBAY', managedBy: 'oauth' }, select: { externalAccountId: true, connectionMetadata: true },
  })
  if (!account) return false
  try {
    const notice = readEbayNoticeIdentity(claim.payload)
    const seller = ebaySellerIdentity(account)
    return notice.userId === seller.userId && claim.externalId === `ebay:${seller.environment}:${notice.notificationId}`
  } catch { return false }
}

/** Called by processEbayInbound with a claim it already owns. */
export async function processEbayMessageClaim(claim: EbayInboundClaim): Promise<EbayProcessingOutcome> {
  if (!await forItsAccount(claim)) {
    const saved = await finishEbayInbound(claim, { kind: 'dead_letter', reason: 'This eBay message notice does not fit the seller of its account. Nothing was read.' }, raiseEbayFailureNotificationInTx)
    return { kind: saved ? 'dead_letter' : 'not_claimed' }
  }
  try {
    const target = ebayMessageNoticeTarget(claim.payload)
    // Each message is stored in its own transaction and only once, so a second run of this receipt changes nothing.
    if (target) await readEbayConversation(claim.connectionId!, target.conversationId, target.type)
    else await readEbayAccountNow(claim.connectionId!)
  } catch (error) {
    const problem = error instanceof EbayMessageReadError ? error.problem : 'unknown'
    const mayPass = ['rate_limited', 'transport', 'remote_error', 'unknown'].includes(problem)
    if (mayPass && claim.attempt < MAX_INBOUND_ATTEMPTS) {
      const saved = await finishEbayInbound(claim, { kind: 'retry', retryAfterMs: error instanceof EbayMessageReadError ? error.retryAfterMs : undefined, reason: 'eBay could not show this conversation yet. It will be read again; the 5-minute read brings it too.' })
      return { kind: saved ? 'retry' : 'not_claimed' }
    }
    logger.info('messages: an eBay message notice was left to the 5-minute read', { receiptId: claim.id, reason: problem })
  }
  const completed = await commitEbayInbound(claim, async () => undefined)
  return { kind: completed.committed ? 'done' : 'not_claimed' }
}
