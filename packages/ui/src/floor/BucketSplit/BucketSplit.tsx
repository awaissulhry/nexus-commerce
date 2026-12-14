'use client'

/**
 * BucketSplit — one received quantity split into Pass / On hold / Failed / Scrapped (ISR v2, boards I21, I22, I27, I29,
 * I30: the receive line's "Quality check · adds up to Count now", and a Quality check line's part quantities).
 *
 *   <BucketSplit label="Quality check · adds up to Count now" description="Good is the rest: what you do not hold, fail or scrap"
 *                total={count} value={split} onChange={setSplit} rest="pass" />
 *   <BucketSplit label="Pass or scrap" total={held} value={split} onChange={setSplit} buckets={['pass', 'scrap']}
 *                labels={{ names: { pass: 'Pass', scrap: 'Scrapped' } }} />
 *
 * - Controlled: `value` in, every change out through `onChange` (all four buckets, the rest bucket worked out).
 * - **Sums checked** (`bucketSplitModel.ts`): the shown buckets must add up to `total`; the status line says what is
 *   left to place or how many are over, in words (never colour alone). Hold the host's save with `bucketHeldReason`.
 * - **The rest** (`rest`): that bucket is `total` minus the others, drawn without steppers (board I21: "Good is the rest").
 * - Each bucket: −10 − [number] + +10 (`bigStep={null}` leaves ±1 only, as the boards draw it). Every button is at
 *   least 44 × 44 px. A + stops at the room left; a held button stays focusable and says why (FloorButton `heldReason`).
 * - **Keyboard**: each number is a spin button (Tab reaches it): ↑ ↓ one, Page ↑ ↓ ten, Home 0, End all the room left.
 * - Lays out by its own width: four across when there is room, two, or one per row on a phone (name left, steppers
 *   right). A tone stripe on top of each bucket (never a left bar: a left border is not used for state).
 * - Every word comes from the app (`labels`; English defaults in `BucketSplitLabels.ts`).
 */
import { useId, useRef, type KeyboardEvent, type ReactNode } from 'react'
import { Minus, Plus } from 'lucide-react'

import { mergeLabels } from '../../lib/labels'
import { FloorButton } from '../FloorButton'
import { useConfirmFeedback } from '../FloorFrame'
import { BUCKET_SPLIT_LABELS, type BucketSplitLabels } from './BucketSplitLabels'
import {
  BUCKET_BIG_STEP,
  BUCKET_TONES,
  bucketBalance,
  bucketKeyFromKeyboard,
  bucketResolve,
  bucketRoom,
  bucketSet,
  bucketStatusText,
  bucketStep,
  restBucket,
  shownBuckets,
  type BucketKey,
  type BucketStepResult,
  type BucketValue,
} from './bucketSplitModel'
import '../floor.css'
import './bucketSplit.css'

export type BucketSplitWords = Partial<Omit<BucketSplitLabels, 'names' | 'hints'>> & {
  names?: Partial<Record<BucketKey, string>>
  hints?: Partial<Record<BucketKey, string>>
}

export interface BucketSplitProps {
  /** The quantity to split (the units counted now, or the units held). */
  total: number
  /** The split now; a missing bucket is 0. */
  value: Partial<BucketValue>
  onChange: (value: BucketValue) => void
  /** The buckets shown, in this order. Default all four. */
  buckets?: readonly BucketKey[]
  /** The bucket that takes what the others leave (drawn without steppers). */
  rest?: BucketKey | null
  /** The big step's size; `null` draws ±1 only. Page ↑ ↓ still step 10. Default 10. */
  bigStep?: number | null
  /** The group's name ("Quality check · adds up to Count now"). */
  label: string
  hideLabel?: boolean
  /** A line beside the name ("Good is the rest: what you do not hold, fail or scrap"). */
  description?: ReactNode
  labels?: BucketSplitWords
  /** Why the split cannot change now (sending). Set: every control held, saying why. */
  heldReason?: string | null
  id?: string
}

export function BucketSplit({ total, value, onChange, buckets, rest, bigStep = BUCKET_BIG_STEP, label, hideLabel, description, labels, heldReason, id }: BucketSplitProps) {
  const { names: nameWords, hints: hintWords, ...rest_ } = labels ?? {}
  const words = mergeLabels(BUCKET_SPLIT_LABELS, rest_)
  const names = { ...BUCKET_SPLIT_LABELS.names, ...stripUndefined(nameWords) }
  const hints = { ...BUCKET_SPLIT_LABELS.hints, ...stripUndefined(hintWords) }
  const keys = shownBuckets(buckets)
  const restKey = restBucket(keys, rest)
  const now = bucketResolve(total, value, keys, restKey)
  const balance = bucketBalance(total, now, keys, restKey)
  const status = bucketStatusText(balance, words)
  // With a rest bucket the split always adds up; the line is drawn only when it does not (the count went down).
  const showStatus = !restKey || balance.state !== 'balanced'
  const big = bigStep == null ? null : Math.max(2, Math.trunc(bigStep))
  const labelId = useId()
  const statusId = useId()
  const baseId = useId()
  const feedback = useConfirmFeedback()
  const numberRefs = useRef<Partial<Record<BucketKey, HTMLDivElement | null>>>({})

  const apply = (r: BucketStepResult, key: BucketKey) => {
    if (r.refused) {
      feedback('warning', numberRefs.current[key] ?? null)
      return
    }
    onChange(r.value)
  }

  const step = (key: BucketKey, delta: number) => {
    if (heldReason) return
    apply(bucketStep(total, now, keys, key, delta, restKey), key)
  }

  const onKeyDown = (key: BucketKey) => (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return
    const action = bucketKeyFromKeyboard(e.key, big ?? BUCKET_BIG_STEP)
    if (!action) return
    e.preventDefault()
    if (heldReason) return
    apply(action.kind === 'step' ? bucketStep(total, now, keys, key, action.delta, restKey) : bucketSet(total, now, keys, key, action.to, restKey), key)
  }

  const held = (key: BucketKey, delta: number): string | null => {
    if (heldReason) return heldReason
    const r = bucketStep(total, now, keys, key, delta, restKey)
    return r.refused === 'zero' ? words.zero : r.refused === 'full' ? words.full : null
  }

  return (
    <div id={id} className="nds-bsplit" role="group" aria-labelledby={labelId} aria-describedby={showStatus ? statusId : undefined}>
      <div className="nds-bsplit-head">
        <span id={labelId} className={hideLabel ? 'nds-floor-sr' : 'nds-bsplit-label'}>
          {label}
        </span>
        {description ? <span className="nds-bsplit-desc">{description}</span> : null}
      </div>
      <div className="nds-bsplit-grid">
        {keys.map((key) => {
          const name = names[key]
          const nameId = `${baseId}-${key}`
          const isRest = key === restKey
          return (
            <div key={key} className="nds-bsplit-b" data-tone={BUCKET_TONES[key]} data-bucket={key} data-rest={isRest ? 'true' : undefined}>
              <div className="nds-bsplit-in">
              <span id={nameId} className="nds-bsplit-name">
                {name}
              </span>
              <div className="nds-bsplit-n" data-big={big && !isRest ? 'true' : undefined}>
                {isRest ? (
                  <span className="nds-bsplit-v" role="status" aria-label={`${name} ${now[key]}, ${words.rest(name)}`}>
                    {now[key]}
                  </span>
                ) : (
                  <>
                    {big ? (
                      <FloorButton className="nds-bsplit-step" aria-label={words.minus(name, big)} heldReason={held(key, -1)} onClick={() => step(key, -big)}>
                        −{big}
                      </FloorButton>
                    ) : null}
                    <FloorButton className="nds-bsplit-step" icon={<Minus />} aria-label={words.minus(name, 1)} heldReason={held(key, -1)} onClick={() => step(key, -1)} />
                    <div
                      ref={(el) => {
                        numberRefs.current[key] = el
                      }}
                      className="nds-bsplit-v"
                      role="spinbutton"
                      tabIndex={0}
                      aria-labelledby={nameId}
                      aria-valuenow={now[key]}
                      aria-valuemin={0}
                      aria-valuemax={Math.max(now[key], bucketRoom(total, now, keys, key, restKey))}
                      aria-disabled={heldReason ? true : undefined}
                      onKeyDown={onKeyDown(key)}
                    >
                      {now[key]}
                    </div>
                    <FloorButton className="nds-bsplit-step" icon={<Plus />} aria-label={words.plus(name, 1)} heldReason={held(key, 1)} onClick={() => step(key, 1)} />
                    {big ? (
                      <FloorButton className="nds-bsplit-step" aria-label={words.plus(name, big)} heldReason={held(key, 1)} onClick={() => step(key, big)}>
                        +{big}
                      </FloorButton>
                    ) : null}
                  </>
                )}
              </div>
              {hints[key] ? <span className="nds-bsplit-hint">{hints[key]}</span> : null}
              </div>
            </div>
          )
        })}
      </div>
      {showStatus ? (
        <p id={statusId} className="nds-bsplit-status" data-state={balance.state} role="status" aria-live="polite">
          {status}
        </p>
      ) : null}
    </div>
  )
}

function stripUndefined<T extends object>(o: T | undefined): Partial<T> {
  const out: Partial<T> = {}
  if (!o) return out
  for (const [k, v] of Object.entries(o)) if (v !== undefined) (out as Record<string, unknown>)[k] = v
  return out
}
