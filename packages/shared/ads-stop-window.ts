/**
 * The time to stop a change of the ads before it leaves for a shop. One rule for every page: a person's own change, and a
 * person's yes, wait 20 seconds; what Nexus does alone waits 5 minutes (it decides that itself: the API's
 * ads-mutation.service.ts); a stop goes at once.
 *
 * The one value: the API's queue and its approvals, and the words and clocks of the pages, take it from here.
 */
export const STOP_WINDOW_SECONDS = 20
export const STOP_WINDOW_MS = STOP_WINDOW_SECONDS * 1000
