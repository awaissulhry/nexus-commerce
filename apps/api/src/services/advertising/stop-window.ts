/**
 * The time to stop a change before it leaves for a shop. One rule: a person's own change waits 20 seconds, what Nexus does
 * alone waits 5 minutes (ads-mutation.service.ts GRACE_PERIOD_MS), a stop goes at once.
 *
 * The caller asks for the person's window (`stopWindow: 'person'`, the same word in the body of a route); who does not ask gets
 * what they got before. The answer says until when the change can be stopped (`stopUntil`), and
 * DELETE /advertising/mutations/:id stops it.
 *
 * Pure, no imports: a route, a service and a screen's reader take it from here.
 */
export const PERSON_STOP_WINDOW_MS = 20_000

export type StopWindow = 'person'

/** The body of a request asks for it in this one word; anything else is as if nothing was asked. */
export const stopWindowOf = (asked: unknown): { stopWindow?: StopWindow } => (asked === 'person' ? { stopWindow: 'person' } : {})
