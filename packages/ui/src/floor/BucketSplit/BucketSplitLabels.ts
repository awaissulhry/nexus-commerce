import type { BucketKey } from './bucketSplitModel'

/**
 * `BucketSplit`'s words. English by default, from the receive boards (I21 "Quality check · adds up to Count now": Good,
 * Hold, Failed, Scrap with their lines); a host passes the words it translates (`labels`), or its own bucket names
 * ("Pass", "On hold", "Scrapped" on the Quality check page). A word with a number in it is a function.
 */
export interface BucketSplitLabels {
  /** Each bucket's name. */
  names: Record<BucketKey, string>
  /** The line under each bucket: what happens to its units. */
  hints: Record<BucketKey, string>
  /** "Good minus 1" / "Good minus 10" — a − button's name. */
  minus: (bucket: string, by: number) => string
  /** "Good plus 1" / "Good plus 10". */
  plus: (bucket: string, by: number) => string
  /** "Adds up to 12". */
  balanced: (total: number) => string
  /** "2 left to place · 10 of 12 placed". */
  left: (left: number, total: number) => string
  /** "3 over · only 12 counted". */
  over: (over: number, total: number) => string
  /** Why a + is held: nothing left to place. */
  full: string
  /** Why a − is held: the bucket is at 0. */
  zero: string
  /** The rest bucket's words for a screen reader ("Good is the rest"). */
  rest: (bucket: string) => string
}

export const BUCKET_SPLIT_LABELS: BucketSplitLabels = {
  names: { pass: 'Good', hold: 'Hold', fail: 'Failed', scrap: 'Scrap' },
  hints: { pass: 'Into stock now', hold: 'Waits in Quality check', fail: 'Waits in Quality check', scrap: 'Written off, reason asked' },
  minus: (bucket, by) => `${bucket} minus ${by}`,
  plus: (bucket, by) => `${bucket} plus ${by}`,
  balanced: (total) => `Adds up to ${total}`,
  left: (left, total) => `${left} left to place · ${total - left} of ${total} placed`,
  over: (over, total) => `${over} over · only ${total} counted`,
  full: 'Nothing left to place',
  zero: 'Already 0',
  rest: (bucket) => `${bucket} is the rest`,
}
