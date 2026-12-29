import type { ApiClient } from '../../../../lib/api/client'
import { isApiError } from '../../../../lib/api/errors'
import { createDraft, discardDraft, fetchPastOrder, reorderInto } from '../../neworder/api'

/** Why a line cannot be copied (a word each in `portal-order-acts` said.cannot). */
export const WHY_NOT = ['MADE_TO_MEASURE', 'STYLE_NOT_SOLD', 'COLOUR_DISCONTINUED', 'NO_SIZES_LEFT', 'NO_SIZES_RECORDED'] as const
export type WhyNot = (typeof WHY_NOT)[number]

/** Nothing of the order can be made again from here: why. */
export class CannotOrderAgain extends Error {
  override name = 'CannotOrderAgain'
  constructor(readonly why: WhyNot) {
    super(why)
  }
}

/** The first reason why no line of this order can be copied; null: not known. */
async function whyNot(api: ApiClient, orderId: string): Promise<WhyNot | null> {
  const past = await fetchPastOrder(api, orderId).catch(() => null)
  const codes = (past?.lines ?? []).filter((line) => !line.addable).flatMap((line) => line.notices.map((notice) => notice.code as string))
  return WHY_NOT.find((code) => codes.includes(code)) ?? null
}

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
    // "Try again in a moment" is never true here: the same order is refused the same way every time.
    const why = isApiError(error) && error.kind === 'invalid' && !of.lineIds ? await whyNot(api, of.orderId) : null
    throw why ? new CannotOrderAgain(why) : error
  }
}
