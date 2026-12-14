/**
 * BucketSplit's rules (ISR v2, boards I21, I22, I27, I29, I30): one received quantity split into Pass / On hold / Failed
 * / Scrapped. Framework-free, so the receive desk and the tests read the same rules.
 *
 * - **Buckets**: `pass`, `hold`, `fail`, `scrap`; the host shows the ones its screen needs, in its order.
 * - **Sums checked**: the shown buckets must add up to `total`. The balance says how many are still `left` to place or
 *   how many are `over`; only `balanced` lets the host save (`bucketHeldReason`).
 * - **The rest** (`rest`, board I21 "Good is the rest: what you do not hold, fail or scrap"): one bucket is not typed but
 *   is `total` minus the others, so the split always adds up while the others stay within `total`. The others then
 *   share the room with it: a + on Hold takes one from Good. It is over only when `total` drops below the others.
 * - **Steps**: ±1 and ±`bigStep` (10). Never under 0. A + never pushes the split past `total`: it stops at the room
 *   left (a +10 with 3 left adds 3), and with no room it is refused (`full`). A − at 0 is refused (`zero`).
 * - Counts are whole units; anything else (a negative, a fraction, NaN) reads as its floor, at least 0.
 */

export type BucketKey = 'pass' | 'hold' | 'fail' | 'scrap'
export type BucketValue = Record<BucketKey, number>
export type BucketTone = 'success' | 'warning' | 'danger' | 'neutral'
export type BucketState = 'balanced' | 'left' | 'over'
export type BucketRefusal = 'zero' | 'full' | 'rest' | null

export const BUCKET_KEYS: readonly BucketKey[] = ['pass', 'hold', 'fail', 'scrap']

/** Each bucket's colour (the top stripe). Words carry the meaning; the colour repeats it. */
export const BUCKET_TONES: Readonly<Record<BucketKey, BucketTone>> = { pass: 'success', hold: 'warning', fail: 'danger', scrap: 'neutral' }

export const BUCKET_BIG_STEP = 10

/** A count as whole units, at least 0. */
export const units = (n: number | null | undefined): number => (typeof n === 'number' && Number.isFinite(n) && n > 0 ? Math.floor(n) : 0)

/** Every bucket present (a missing one is 0), each a whole count. */
export function bucketValue(value: Partial<BucketValue> | null | undefined): BucketValue {
  return { pass: units(value?.pass), hold: units(value?.hold), fail: units(value?.fail), scrap: units(value?.scrap) }
}

/** The shown buckets, in the host's order, each once; none given (or none known) = all four. */
export function shownBuckets(buckets?: readonly BucketKey[] | null): BucketKey[] {
  const out: BucketKey[] = []
  for (const key of buckets ?? []) if (BUCKET_KEYS.includes(key) && !out.includes(key)) out.push(key)
  return out.length ? out : [...BUCKET_KEYS]
}

/** The rest bucket when it is one of the shown buckets, else none. */
export const restBucket = (keys: readonly BucketKey[], rest?: BucketKey | null): BucketKey | null => (rest && keys.includes(rest) ? rest : null)

const sumOf = (value: BucketValue, keys: readonly BucketKey[]) => keys.reduce((sum, key) => sum + value[key], 0)

/**
 * The value the split stands at: whole counts, and with a rest bucket that bucket set to what the others leave
 * (`total` − the others, at least 0). Hidden buckets are kept as given.
 */
export function bucketResolve(total: number, value: Partial<BucketValue> | null | undefined, keys: readonly BucketKey[], rest?: BucketKey | null): BucketValue {
  const out = bucketValue(value)
  const r = restBucket(keys, rest)
  if (r) out[r] = Math.max(0, units(total) - sumOf(out, keys.filter((key) => key !== r)))
  return out
}

export interface BucketBalance {
  total: number
  /** The shown buckets added up. */
  sum: number
  /** Units still to place (0 unless `left`). */
  left: number
  /** Units placed past `total` (0 unless `over`). */
  over: number
  state: BucketState
}

/** How the shown buckets stand against `total` (resolve the rest bucket first: `bucketResolve`). */
export function bucketBalance(total: number, value: Partial<BucketValue> | null | undefined, keys: readonly BucketKey[], rest?: BucketKey | null): BucketBalance {
  const t = units(total)
  const resolved = bucketResolve(t, value, keys, rest)
  const r = restBucket(keys, rest)
  // With a rest bucket the others alone can pass `total` (the count went down); the rest is then 0, not negative.
  const placed = r ? sumOf(resolved, keys.filter((key) => key !== r)) : sumOf(resolved, keys)
  const sum = r ? Math.max(placed, t) : placed
  if (placed > t) return { total: t, sum: placed, left: 0, over: placed - t, state: 'over' }
  if (sum < t) return { total: t, sum, left: t - sum, over: 0, state: 'left' }
  return { total: t, sum, left: 0, over: 0, state: 'balanced' }
}

/** The highest a bucket may reach: `total` minus the other typed buckets (the rest bucket gives way). */
export function bucketRoom(total: number, value: Partial<BucketValue> | null | undefined, keys: readonly BucketKey[], key: BucketKey, rest?: BucketKey | null): number {
  const v = bucketValue(value)
  const r = restBucket(keys, rest)
  const others = keys.filter((k) => k !== key && k !== r)
  return Math.max(0, units(total) - sumOf(v, others))
}

export interface BucketStepResult {
  value: BucketValue
  refused: BucketRefusal
}

/**
 * One press on a bucket's − or + (`delta` ±1 or ±`bigStep`), or a jump to a number (`bucketSet`). Returns the new value
 * (rest resolved) or the same value with why it was refused.
 */
export function bucketStep(total: number, value: Partial<BucketValue> | null | undefined, keys: readonly BucketKey[], key: BucketKey, delta: number, rest?: BucketKey | null): BucketStepResult {
  const now = bucketResolve(total, value, keys, rest)
  if (restBucket(keys, rest) === key) return { value: now, refused: 'rest' }
  const d = Math.trunc(delta)
  if (!d) return { value: now, refused: null }
  const at = now[key]
  if (d < 0) {
    if (at <= 0) return { value: now, refused: 'zero' }
    return { value: bucketResolve(total, { ...now, [key]: Math.max(0, at + d) }, keys, rest), refused: null }
  }
  const room = bucketRoom(total, now, keys, key, rest)
  if (at >= room) return { value: now, refused: 'full' }
  return { value: bucketResolve(total, { ...now, [key]: Math.min(room, at + d) }, keys, rest), refused: null }
}

/** Home / End: a bucket to 0 or to all the room it has. */
export function bucketSet(total: number, value: Partial<BucketValue> | null | undefined, keys: readonly BucketKey[], key: BucketKey, to: 'min' | 'max', rest?: BucketKey | null): BucketStepResult {
  const now = bucketResolve(total, value, keys, rest)
  if (restBucket(keys, rest) === key) return { value: now, refused: 'rest' }
  const target = to === 'min' ? 0 : bucketRoom(total, now, keys, key, rest)
  return { value: bucketResolve(total, { ...now, [key]: target }, keys, rest), refused: null }
}

/** Can this bucket's − / + run now (the steppers' held state). */
export function bucketCanStep(total: number, value: Partial<BucketValue> | null | undefined, keys: readonly BucketKey[], key: BucketKey, direction: 1 | -1, rest?: BucketKey | null): boolean {
  return bucketStep(total, value, keys, key, direction, rest).refused === null
}

export type BucketKeyboardAction = { kind: 'step'; delta: number } | { kind: 'set'; to: 'min' | 'max' }

/** A key on a bucket's number: ↑ ↓ (and → ←) step one, Page ↑ ↓ step `bigStep`, Home / End go to 0 / the room. */
export function bucketKeyFromKeyboard(key: string, bigStep: number = BUCKET_BIG_STEP): BucketKeyboardAction | null {
  const big = Math.max(1, Math.trunc(bigStep) || BUCKET_BIG_STEP)
  switch (key) {
    case 'ArrowUp':
    case 'ArrowRight':
      return { kind: 'step', delta: 1 }
    case 'ArrowDown':
    case 'ArrowLeft':
      return { kind: 'step', delta: -1 }
    case 'PageUp':
      return { kind: 'step', delta: big }
    case 'PageDown':
      return { kind: 'step', delta: -big }
    case 'Home':
      return { kind: 'set', to: 'min' }
    case 'End':
      return { kind: 'set', to: 'max' }
    default:
      return null
  }
}

/** The balance in words (the status line). */
export function bucketStatusText(balance: BucketBalance, words: { balanced: (total: number) => string; left: (left: number, total: number) => string; over: (over: number, total: number) => string }): string {
  if (balance.state === 'over') return words.over(balance.over, balance.total)
  if (balance.state === 'left') return words.left(balance.left, balance.total)
  return words.balanced(balance.total)
}

/** Why the host's save must wait (null when the split adds up). The same words as the status line. */
export function bucketHeldReason(total: number, value: Partial<BucketValue> | null | undefined, keys: readonly BucketKey[], rest: BucketKey | null | undefined, words: Parameters<typeof bucketStatusText>[1]): string | null {
  const balance = bucketBalance(total, value, keys, rest)
  return balance.state === 'balanced' ? null : bucketStatusText(balance, words)
}
