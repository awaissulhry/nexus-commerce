/**
 * The time to stop a change before it leaves for a shop. One rule: a person's own change waits 20 seconds, what Nexus does
 * alone waits 5 minutes (ads-mutation.service.ts GRACE_PERIOD_MS), a stop goes at once.
 *
 * The caller asks for the person's window (`stopWindow: 'person'`, the same word in the body of a route); who does not ask gets
 * what they got before. The answer says until when the change can be stopped (`stopUntil`), and
 * DELETE /advertising/mutations/:id stops it.
 *
 * Pure: a route and a service take it from here; the value itself is shared with the pages (@nexus/shared/ads-stop-window).
 */
import { STOP_WINDOW_MS } from '@nexus/shared/ads-stop-window'

export const PERSON_STOP_WINDOW_MS = STOP_WINDOW_MS

/** A job is asked for a moment after the hold ends: a worker whose clock is a little behind would call it "not due" and leave it to the next minute. */
export const JOB_AFTER_HOLD_MS = 500

export type StopWindow = 'person'

/** The body of a request asks for it in this one word; anything else is as if nothing was asked. */
export const stopWindowOf = (asked: unknown): { stopWindow?: StopWindow } => (asked === 'person' ? { stopWindow: 'person' } : {})
