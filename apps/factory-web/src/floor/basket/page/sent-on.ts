import type { QueueItem } from '../../queue/model'

/**
 * Whether this basket was sent on by a press that still waits on this device: its Done at the step the page shows, or a move of it. The office does not know
 * yet, so its read still says "Working": the page says that the act waits, and offers nothing to press again. Also for who comes back to the page.
 */
export function waitsToGo(items: readonly Pick<QueueItem, 'kind' | 'payload' | 'state' | 'refusal'>[], basket: { readonly id: string; readonly code: string; readonly operationId: string | null }): boolean {
  return items.some((item) => {
    if (item.state !== 'waiting' || item.refusal !== null) return false
    if (item.kind === 'production.scan.report') return item.payload.code === basket.code && basket.operationId !== null && item.payload.workOrderOperationId === basket.operationId
    if (item.kind === 'production.baskets.move') return Array.isArray(item.payload.bundleIds) && item.payload.bundleIds.includes(basket.id) && item.payload.toOperationId !== basket.operationId
    return false
  })
}
