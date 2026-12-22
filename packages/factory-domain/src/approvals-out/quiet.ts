/**
 * A quiet ask (Owner round 2026-12-17, session 2; the rule of a stage set by hand, production-brand/events stageNoticeWaitMs): the
 * office changes an order several times in a row (a price, the next one, a size) and each change asks the customer for its yes. The
 * ask is written at once — it waits on the customer's Home — but its mail and its notice leave ten minutes later, and only while it is
 * still the one that waits: a newer ask took its place meanwhile (the older one is withdrawn, its task closed), so one sitting is ONE
 * mail. The events say so with `quiet` (a flag only: never a live field, never a notice param).
 */
export const QUIET_ASK_DELAY_MS = 600_000

const QUIET_EVENTS: readonly string[] = ['approval_request.asked', 'partner_task.opened']

/** How long the mail or the notice of an ask waits, from its event alone: the rest of the ten minutes for a quiet one, 0 for any other. */
export function quietAskWaitMs(event: { readonly type: string; readonly payload: unknown; readonly occurredAt: string }, now: Date): number {
  if (!QUIET_EVENTS.includes(event.type) || !isQuiet(event.payload)) return 0
  const at = Date.parse(event.occurredAt)
  if (!Number.isFinite(at)) return QUIET_ASK_DELAY_MS
  return Math.min(QUIET_ASK_DELAY_MS, Math.max(0, at + QUIET_ASK_DELAY_MS - now.getTime()))
}

export const isQuiet = (payload: unknown): boolean => typeof payload === 'object' && payload !== null && (payload as { readonly quiet?: unknown }).quiet === true
