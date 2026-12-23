import type { ApiClient } from '../../../../lib/api/client'
import { createDraft, discardDraft, reorderInto } from '../../neworder/api'

/**
 * "Order again": a new draft with the lines of an order as it was (`lineIds`: only these, one product of it), at today's prices. `left`: the
 * lines that cannot be made today. When nothing of it can, the empty draft goes again and the refusal is the caller's to say.
 */
export async function orderAgain(api: ApiClient, of: { readonly orderId: string; readonly lineIds?: readonly string[] }): Promise<{ readonly draftId: string; readonly left: number }> {
  const made = await createDraft(api, { source: 'REORDER' })
  try {
    const answer = await reorderInto(api, made.request.id, { version: made.request.version, orderId: of.orderId, ...(of.lineIds ? { lines: of.lineIds.map((orderLineId) => ({ orderLineId })) } : {}) })
    return { draftId: made.request.id, left: answer.skipped.length }
  } catch (error) {
    await discardDraft(api, made.request.id, made.request.version).catch(() => undefined)
    throw error
  }
}
