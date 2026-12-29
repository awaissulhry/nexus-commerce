/**
 * The shop's answers to a return a buyer asked for in Shopify: yes and no. Behind NEXUS_ENABLE_SHOPIFY_RETURN_ACTIONS (off), see
 * returns/desk/channel-steps.ts.
 *
 * Checked on 24 December 2026 with a web search on shopify.dev: `returnApproveRequest` and `returnDeclineRequest` need a return in
 * state REQUESTED and the right write_returns; the reasons of a no are FINAL_SALE, RETURN_PERIOD_ENDED, OTHER; the note has at most
 * 500 signs; `notifyCustomer` of the no is false by itself. NOT confirmed: `notifyCustomer` of the yes, so it is not sent.
 * Never run against a real shop yet. "It is here" is not told alone: Shopify hears of the goods with the refund.
 */
import { GatewayNoAnswer } from '../gateway/gateway.js'
import type { ChannelAnswer } from '../ebay-returns/actions.js'
import { shopifyAdmin } from '../shopify/admin-client.js'

const gid = (id: string) => (id.startsWith('gid://') ? id : `gid://shopify/Return/${id}`)
async function mutate(accountId: string, document: string, field: string, input: object): Promise<ChannelAnswer> {
  try {
    const { graphql } = await shopifyAdmin(accountId)
    const answer = (await graphql<Record<string, { return?: { status?: string } | null; userErrors?: Array<{ message: string }> }>>(document, { input }))[field]
    const no = answer?.userErrors?.[0]?.message
    return no ? { state: 'REFUSED', words: no } : { state: 'DONE', words: null }
  } catch (error) {
    const text = error instanceof Error ? error.message : String(error)
    return error instanceof GatewayNoAnswer || /HTTP 5\d\d/.test(text) ? { state: 'NOT_SURE', words: 'Shopify gave no clear answer.' } : { state: 'REFUSED', words: text }
  }
}
export const shopifyApprove = (accountId: string, returnId: string) => mutate(accountId, 'mutation NexusReturnApprove($input: ReturnApproveRequestInput!) { returnApproveRequest(input: $input) { return { id status } userErrors { field message } } }', 'returnApproveRequest', { id: gid(returnId) })
export const shopifyDecline = (accountId: string, returnId: string, reason: string, late: boolean) => mutate(accountId, 'mutation NexusReturnDecline($input: ReturnDeclineRequestInput!) { returnDeclineRequest(input: $input) { return { id status } userErrors { field message } } }', 'returnDeclineRequest', { id: gid(returnId), declineReason: late ? 'RETURN_PERIOD_ENDED' : 'OTHER', declineNote: reason.slice(0, 500), notifyCustomer: true })
