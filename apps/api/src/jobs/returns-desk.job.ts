/**
 * Returns, per business.
 *
 *   returns-tick     every minute: what a press started and its process could not finish ("yes" to a channel after its 10 seconds,
 *                    a kept size whose old one was posted or whose time is over), and "Say yes by itself" (off at the start).
 *                    It sends nothing that a person or a rule did not ask for; each channel has its own switch.
 *   returns-claims   once a day: money that others owe us, found in what Nexus holds. It calls nobody.
 *   shopify-returns  every 10 minutes, only with NEXUS_ENABLE_SHOPIFY_RETURNS_READ=1: reads the returns of our shops. Reads only.
 */
import cron from '../lib/cron/clustered.js'
import { recordCronRun } from '../utils/cron-observability.js'
import { logger } from '../utils/logger.js'
import { autoAnswers } from '../services/returns/desk/bulk.js'
import { stepsTick } from '../services/returns/desk/channel-steps.js'
import { findClaims } from '../services/returns/desk/claims.js'
import { swapsTick } from '../services/returns/desk/swap.js'
import { readShopifyReturns, shopifyReturnsReadOn } from '../services/shopify-returns/ingest.service.js'

let tasks: Array<ReturnType<typeof cron.schedule>> = []

const run = async (name: string, work: () => Promise<string>): Promise<void> => {
  try { await recordCronRun(name, work) } catch (error) { logger.error(`${name}: failed`, { error: error instanceof Error ? error.message : String(error) }) }
}
/** One run for the business in context. Exported so a test can run it without a scheduler. */
export const runReturnsTick = (): Promise<void> => run('returns-tick', async () => {
  const steps = await stepsTick()
  const swaps = await swapsTick()
  const { yes } = await autoAnswers()
  return `steps=${steps.done} unsure=${steps.unsure} swapsSent=${swaps.sent} swapsOver=${swaps.over} yesByRule=${yes}`
})
export const runReturnsClaims = (): Promise<void> => run('returns-claims', async () => {
  const sum = await findClaims()
  return `looked=${sum.looked} new=${sum.new} changed=${sum.changed} answered=${sum.answered} over=${sum.over}`
})
export const runShopifyReturns = (): Promise<void> => run('shopify-returns', async () => {
  const sum = await readShopifyReturns()
  return `shops=${sum.shops} read=${sum.read} created=${sum.created} updated=${sum.updated} noOrder=${sum.noOrder} failed=${sum.failed}`
})

export function startReturnsDeskCrons(): void {
  if (tasks.length) return
  tasks = [cron.schedule('* * * * *', runReturnsTick), cron.schedule('20 5 * * *', runReturnsClaims), ...(shopifyReturnsReadOn() ? [cron.schedule('4-59/10 * * * *', runShopifyReturns)] : [])]
  logger.info('returns crons: scheduled', { shopifyReturns: shopifyReturnsReadOn() })
}
