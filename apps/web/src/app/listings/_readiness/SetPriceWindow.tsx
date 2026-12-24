'use client'

/**
 * "Set price…" for the ticked listings: one box, and under it what the typed price does — who gets it, what they cost today,
 * which ones stay and why, what is worth a second look. The answer comes from the check that the prices go through when they
 * are sent (`priceReview.ts`). One press sends; there is no second question, because Undo gives every old price back.
 */
import { useEffect, useState } from 'react'

import { Banner, Field, Modal } from '@/design-system/components'
import { Button, Input } from '@/design-system/primitives'
import type { PriceCheck } from '@/app/pricing/_lib/answers'

import { listingCall } from './listingCall'
import { parsePinPrice } from './listingDialogModel'
import { plural } from './marketChips'
import { priceReview, uncheckedReview, type PriceReview } from './priceReview'
import styles from './readiness.module.css'

const TYPING_MS = 250

export interface SetPriceWindowProps {
  listingIds: readonly string[]
  place: string
  currency: string | null
  /** Why no price can be set now. */
  held: string | null
  onClose: () => void
  onSet: (price: number) => void
}

export function SetPriceWindow({ listingIds, place, currency, held, onClose, onSet }: SetPriceWindowProps) {
  const [text, setText] = useState('')
  const [asked, setAsked] = useState(false)
  const [seen, setSeen] = useState<{ cents: number; review: PriceReview } | null>(null)
  const typed = parsePinPrice(text)
  const cents = typed.ok ? Math.round(typed.value * 100) : null

  useEffect(() => {
    if (cents === null) return
    const controller = new AbortController()
    const timer = setTimeout(() => {
      listingCall<{ lines?: PriceCheck[] }>('pricing/prices/check', { body: { lines: listingIds.map((listingId) => ({ listingId, priceCents: cents, own: true })) }, signal: controller.signal })
        .then((a) => (a.ok && Array.isArray(a.json.lines) ? priceReview(a.json.lines, cents, currency) : uncheckedReview(listingIds.length, cents, currency)))
        .catch(() => uncheckedReview(listingIds.length, cents, currency))
        .then((review) => { if (!controller.signal.aborted) setSeen({ cents, review }) })
    }, TYPING_MS)
    return () => { clearTimeout(timer); controller.abort() }
  }, [cents, listingIds, currency])

  // The words of the last price stay while the next one is looked at; the button waits for its own.
  const review = cents === null ? null : seen?.review ?? null
  const looking = cents !== null && seen?.cents !== cents
  const why = held ?? (typed.ok ? (looking ? 'Looking at the prices…' : review?.held ?? null) : null)
  const submit = () => {
    if (!typed.ok) { setAsked(true); return }
    if (!why) onSet(typed.value)
  }

  return (
    <Modal
      open
      onClose={onClose}
      size="md"
      title="Set a price"
      subtitle={`${plural(listingIds.length, 'listing')} on ${place}`}
      footer={<>
        <Button onClick={onClose}>Cancel</Button>
        <Button variant="primary" heldReason={why} onClick={submit}>{review && !looking && review.go > 0 ? review.action : 'Set price'}</Button>
      </>}
    >
      <div className={styles.setPrice}>
        <Field label={`Price${currency ? ` (${currency})` : ''}`} error={asked && !typed.ok ? typed.reason : undefined}>
          <Input inputMode="decimal" data-autofocus value={text} placeholder="49.90"
            onChange={(e) => { setText(e.target.value); setAsked(false) }}
            onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); submit() } }} />
        </Field>
        <div className={styles.priceReview} data-looking={looking || undefined} aria-live="polite">
          {review ? (
            <>
              {review.warning && <Banner tone="warning">{review.warning}</Banner>}
              {review.stays && (
                <Banner tone="info" title={`${plural(review.stays.count, 'listing')} ${review.stays.count === 1 ? 'keeps its price' : 'keep their price'}`}>
                  {review.stays.words}{review.stays.more > 0 ? ` And ${review.stays.more.toLocaleString('en')} more.` : ''}
                </Banner>
              )}
              {review.lines.map((line) => <p key={line}>{line}</p>)}
            </>
          ) : <p>{cents === null ? 'Type a price. You see here what it does before you send it.' : 'Looking at the prices…'}</p>}
        </div>
      </div>
    </Modal>
  )
}
