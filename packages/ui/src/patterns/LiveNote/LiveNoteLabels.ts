/**
 * `LiveNote`'s words (ISR v2, 2026-12-14). English by default, copied from the ISR v2 boards; a host passes the words it
 * translates. Every writer takes numbers or a clock time the model already wrote ("10:42", in Europe/Rome).
 */
export interface LiveNoteLabels {
  /** The lead: "Updated 10:42". */
  updated: (time: string) => string
  /** After the time while server events arrive (boards I01–I07, S01–S19, R01–R19): "live". */
  live: string
  /** After the time when events dropped and the page checks on a timer (board S14 "Live updates lost"). */
  polling: (seconds: number) => string
  /** After the time when the numbers are older than the stale limit (board S14): "30 min old", "2 h old", "3 d old". */
  stale: (minutes: number) => string
  /** After the time when the last refresh failed (board R02): "refresh failed". */
  failed: string
  /** After the time when the device has no network (board I48): "offline". */
  offline: string
  /** No read has answered yet and one runs. */
  reading: string
  /** No read has answered yet and none runs (it failed: the page shows its own error state). */
  notRead: string
  /** The icon button's name. */
  refresh: string
  /** The note's hover words, per state. */
  liveTitle: (seconds: number) => string
  pollingTitle: (seconds: number) => string
  staleTitle: (time: string) => string
  failedTitle: (time: string) => string
  offlineTitle: string
}

/** "30 min old" under an hour, "2 h old" under a day, then "3 d old". */
function oldWords(minutes: number): string {
  if (minutes < 60) return `${minutes} min old`
  if (minutes < 24 * 60) return `${Math.floor(minutes / 60)} h old`
  return `${Math.floor(minutes / (24 * 60))} d old`
}

export const LIVE_NOTE_LABELS: LiveNoteLabels = {
  updated: (time) => `Updated ${time}`,
  live: 'live',
  polling: (seconds) => `checking every ${seconds} s`,
  stale: oldWords,
  failed: 'refresh failed',
  offline: 'offline',
  reading: 'Reading…',
  notRead: 'Not read yet',
  refresh: 'Refresh',
  liveTitle: (seconds) => `Live: changes arrive on their own (events), with a ${seconds} s check and a refresh when you come back to the tab`,
  pollingTitle: (seconds) => `Live updates are off for now: the page checks every ${seconds} s until they come back`,
  staleTitle: (time) => `These numbers are from ${time}. Refresh to read them again.`,
  failedTitle: (time) => `The last refresh failed. The numbers shown are from ${time}.`,
  offlineTitle: 'No network: the numbers shown are the last ones read',
}
