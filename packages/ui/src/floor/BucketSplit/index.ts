/**
 * BucketSplit (ISR v2, boards I21, I22, I27, I29, I30) — an entry point of its own, NOT re-exported by the floor barrel
 * (it brings its own stylesheet; the same rule as `ReasonGrid`). Import this folder (`@/design-system/floor/BucketSplit`
 * in the web, `@nexus/ui/floor/BucketSplit/index` by package path).
 */
export { BucketSplit, type BucketSplitProps, type BucketSplitWords } from './BucketSplit'
export { BUCKET_SPLIT_LABELS, type BucketSplitLabels } from './BucketSplitLabels'
export {
  BUCKET_BIG_STEP,
  BUCKET_KEYS,
  BUCKET_TONES,
  bucketBalance,
  bucketCanStep,
  bucketHeldReason,
  bucketKeyFromKeyboard,
  bucketResolve,
  bucketRoom,
  bucketSet,
  bucketStatusText,
  bucketStep,
  bucketValue,
  restBucket,
  shownBuckets,
  type BucketBalance,
  type BucketKey,
  type BucketKeyboardAction,
  type BucketRefusal,
  type BucketState,
  type BucketStepResult,
  type BucketTone,
  type BucketValue,
} from './bucketSplitModel'
