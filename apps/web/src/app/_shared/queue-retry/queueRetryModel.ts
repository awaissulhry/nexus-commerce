/**
 * The question before failed changes go out again: the push queue screen, Stock sync's "Retry failed" and the Inbox ask it
 * with the same words. Pure. The server counts (`POST /api/outbound-queue/bulk-retry` with `dryRun`).
 */

export type LeftOutReason = 'newer' | 'old' | 'held' | 'removal' | 'not_failed'
export interface QueueRetryPlan {
  count: number
  kinds: { price: number; stock: number; other: number }
  leftOut: Partial<Record<LeftOutReason, number>>
  more: boolean
  /** The time of the count: the press takes only rows that had failed by then. */
  askedAt: string
}
export interface QueueRetryFilter {
  tab: 'active' | 'dead' | 'failed'
  status?: string
  channel?: string
  syncType?: string
  stuckOnly?: string
  channelListingIds?: string[]
}
/** What the screen asks for: the ticked rows, or its own filter. */
export type QueueRetryRequest = { ids: string[] } | { filter: QueueRetryFilter }

const changes = (n: number): string => `${n.toLocaleString('en-GB')} ${n === 1 ? 'change' : 'changes'}`

export const retryTitle = (plan: QueueRetryPlan): string => plan.count === 0 ? 'Nothing to send again' : `Send ${changes(plan.count)} again?`
export const retryButton = (plan: QueueRetryPlan): string => `Send ${plan.count.toLocaleString('en-GB')} again`

/** Prices, stock numbers and the rest, only the kinds there are. */
export function retryKinds(plan: QueueRetryPlan): Array<{ label: string; value: string }> {
  const { stock, price, other } = plan.kinds
  return [
    ...(stock ? [{ label: 'Stock', value: changes(stock) }] : []),
    ...(price ? [{ label: 'Prices', value: changes(price) }] : []),
    ...(other ? [{ label: 'Other', value: changes(other) }] : []),
  ]
}

const LEFT_OUT: Record<LeftOutReason, (n: number) => string> = {
  newer: (n) => `${n} ${n === 1 ? 'has' : 'have'} a newer value. The newer one counts.`,
  old: (n) => `${n} ${n === 1 ? 'is' : 'are'} older than 7 days. To send one, press it in its own row.`,
  held: (n) => `${n} ${n === 1 ? 'price waits' : 'prices wait'} for a paused or draft listing. ${n === 1 ? 'It goes' : 'They go'} when the listing goes on.`,
  removal: (n) => `${n} ${n === 1 ? 'ends or deletes a listing' : 'end or delete listings'}. To send one, press it in its own row.`,
  not_failed: (n) => `${n} did not fail.`,
}
const ORDER: LeftOutReason[] = ['newer', 'old', 'held', 'removal', 'not_failed']

export const leftOutCount = (plan: QueueRetryPlan): number => ORDER.reduce((n, reason) => n + (plan.leftOut[reason] ?? 0), 0)
/** Why rows stay behind, one sentence each, with their number. */
export const leftOutLines = (plan: QueueRetryPlan): string[] =>
  ORDER.flatMap((reason) => plan.leftOut[reason] ? [LEFT_OUT[reason](plan.leftOut[reason]!)] : [])

/** What the screen says after the press. */
export function retryDone(plan: QueueRetryPlan): string {
  const left = leftOutCount(plan)
  const base = plan.count === 0 ? 'Nothing was sent again.' : `${changes(plan.count)} on ${plan.count === 1 ? 'its' : 'their'} way again.`
  return `${base}${left ? ` ${left} left out.` : ''}${plan.more ? ' There are more: press it again for the next ones.' : ''}`
}
