/**
 * The seller's cancel on Shopify: Admin GraphQL `orderCancel` (2026-07), WITH the refund. Shopify cancels the order, pays the
 * buyer back everything they paid on the way they paid, puts the goods back into its own stock number, and writes to the
 * buyer. Until 2026-12-24 Nexus asked for no refund, and nobody told the person that the buyer still waited for the money.
 *
 *   - Shopify does it in a job of its own: an answer without a mistake means it TOOK the cancel. Whether the order is
 *     cancelled is read from the order itself (`cancelledAt`), never from the job.
 *   - Its stock number: Shopify counts the pieces back, and Nexus sends its own number afterwards, as always, as an absolute
 *     one. So a product that Nexus does not send is right too, and none is counted twice.
 *
 * The steps, the claim and the words: cancel-ask.ts. Switch: channel-cancel.ts.
 */
import { GatewayNoAnswer } from '../gateway/gateway.js'
import { cancelShopifyOrder, readShopifyCancel, ShopifyCancelRefused, type ShopifyCancelReason } from '../shopify/order-actions.service.js'
import { askedAnswer, NotAsked, refusedAnswer, type CancelDoor } from './cancel-ask.js'

const NAME = 'Shopify'
/** Shopify needs a moment: looked at three times inside the press, then the job looks. */
export const __test = { waits: [1_000, 2_000, 4_000], again: 2_000 }

/** Shopify may have done it although no clear answer came: no answer at all, a fault on its side, or an answer nobody can read. */
const nobodyKnows = (error: unknown) => error instanceof GatewayNoAnswer || error instanceof SyntaxError || /HTTP 5\d\d|returned no|internal|timed? ?out|abort/i.test(error instanceof Error ? error.message : String(error))

export function shopifyDoor(input: { shopifyOrderId: string; accountId: string; reason: ShopifyCancelReason; note: string }): CancelDoor {
  const { shopifyOrderId, accountId } = input
  return {
    channel: 'SHOPIFY', name: NAME, channelReason: input.reason, waits: __test.waits,
    async read() {
      const order = await readShopifyCancel({ accountId, channelOrderId: shopifyOrderId })
      if (order.cancelled) return { state: 'CANCELLED', ref: null }
      return order.shipped ? { state: 'NO', words: 'Shopify says that this order, or a part of it, has left' } : { state: 'OPEN' }
    },
    async ask() {
      try {
        const { jobId } = await cancelShopifyOrder({ accountId, channelOrderId: shopifyOrderId, reason: input.reason, staffNote: input.note })
        return { ref: jobId ?? 'taken' }
      } catch (error) {
        if (error instanceof ShopifyCancelRefused) return { no: `Shopify refused the cancel: ${error.message}` }
        if (nobodyKnows(error)) throw error
        throw new NotAsked(error instanceof Error ? error.message : String(error))
      }
    },
    async look(ref) {
      try {
        let order = await readShopifyCancel({ accountId, channelOrderId: shopifyOrderId, jobId: ref })
        if (!order.cancelled && order.jobDone) {
          // The job is over and the order still stands: read once more, for the two may not be told at the same moment.
          await new Promise((done) => setTimeout(done, __test.again))
          order = await readShopifyCancel({ accountId, channelOrderId: shopifyOrderId, jobId: ref })
        }
        if (order.cancelled) return { state: 'CANCELLED', ref, words: null }
        if (order.jobDone) return refusedAnswer('Shopify ended the cancel without cancelling the order', ref)
        return askedAnswer(NAME, ref)
      } catch { return askedAnswer(NAME, ref) }
    },
  }
}
