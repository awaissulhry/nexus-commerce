'use client'

import { useEffect, useRef, type ReactNode } from 'react'
import { ChevronLeft, ChevronRight, ExternalLink } from 'lucide-react'
import { Button } from '../primitives/Button'
import { Kbd } from '../primitives/Kbd'
import { Modal } from '../components/Modal'
import { MediaPreview } from '../components/MediaPreview'
import { Thumbnail } from '../components/Thumbnail'
import type { ReturnFocusTarget } from '../components/modalStack'
import { lightboxCounter, lightboxHeld, lightboxKey, lightboxStep, lightboxThumbLabel, type LightboxDirection } from './lightboxModel'
import { mergeLabels } from '../lib/labels'
import { LIGHTBOX_LABELS, type LightboxLabels } from './LightboxLabels'

export interface LightboxItem {
  url: string
  /** What the photo shows, or who sent it ("Photo 2 of 4 from Jonas K." — `photoAlt`). */
  alt: string
  /** `IMAGE` (default) or `VIDEO`, as `MediaPreview` takes it. */
  type?: string
  /** The host's own words when the photo cannot be shown (`MediaPreview` `fallback`: then no "Open original" link). */
  fallback?: string
  /**
   * The photo's address is being read again (the one held has expired): the stage holds its place (`MediaPreview` `loading`)
   * and asks nothing. The strip keeps its thumbnail.
   */
  loading?: boolean
}

export interface LightboxProps {
  open: boolean
  onClose: () => void
  items: LightboxItem[]
  /** The photo shown, 0-based. */
  index: number
  onIndex: (index: number) => void
  /** Default "Photo 2 of 4". */
  title?: ReactNode
  /** Under the title: stars, who and when. */
  meta?: ReactNode
  /** Under the photo: the review's words. */
  caption?: ReactNode
  /** The photo where it lives ("Open on eBay"); opens in a new tab. */
  external?: { label: string; href: string }
  /** The host's own place of the key hints (one information icon); left out: the line "← → move · Esc close". */
  keys?: ReactNode
  /** Where the focus goes on close. Default: what had it when the lightbox opened. */
  returnFocusTo?: ReturnFocusTarget<HTMLElement>
  /** B-W2b-F41: the lightbox's words in the person's language; a word left out stays English. */
  labels?: Partial<LightboxLabels>
  /**
   * A photo failed to load — the one on the stage or its thumbnail in the strip — by its index. A host whose addresses expire
   * (signed file addresses) passes a fresh one in `items`.
   */
  onError?: (index: number) => void
}

/**
 * Photos of one review, one at a time (Reviews parts, 2026-10-26; wired in Phase 3). A DS `Modal` with the photo
 * (`MediaPreview`: a photo that does not load says so and keeps the link to the original), Previous / Next over it,
 * a strip of thumbnails and the counter "2 of 4". ← / → move, Esc closes and gives the focus back. No wrap: at the first
 * photo Previous is HELD and says "This is the first photo." (focusable, never disabled); the same for Next at the last.
 */
export function Lightbox({ open, onClose, items, index, onIndex, title, meta, caption, external, keys, returnFocusTo, labels, onError }: LightboxProps) {
  const words = mergeLabels(LIGHTBOX_LABELS, labels)
  const count = items.length
  const current = Math.max(0, Math.min(count - 1, index))
  const item = items[current]
  const bodyRef = useRef<HTMLDivElement>(null)
  const latest = useRef({ current, count, onIndex })
  useEffect(() => { latest.current = { current, count, onIndex } })

  useEffect(() => {
    if (!open) return
    const onKey = (event: KeyboardEvent) => {
      const direction = lightboxKey(event.key)
      if (direction == null || event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey) return
      // Only while the focus is in this dialog, and never inside a text field or a video's own controls.
      const dialog = bodyRef.current?.closest('[role="dialog"]')
      const active = document.activeElement
      if (!dialog || !active || !dialog.contains(active)) return
      if (active.closest('input, textarea, select, video, audio, [contenteditable="true"]')) return
      const { current: at, count: total, onIndex: go } = latest.current
      const next = lightboxStep(at, total, direction)
      event.preventDefault()
      if (next != null) go(next)
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [open])

  if (!item) return null
  const move = (direction: LightboxDirection) => {
    const next = lightboxStep(current, count, direction)
    if (next != null) onIndex(next)
  }
  const prevHeld = lightboxHeld(current, count, -1, words)
  const nextHeld = lightboxHeld(current, count, 1, words)

  return (
    <Modal
      open={open}
      onClose={onClose}
      size="xl"
      className="nds-lightbox"
      title={title ?? words.title(Math.min(count, current + 1), count)}
      subtitle={meta}
      initialFocus="dialog"
      returnFocusTo={returnFocusTo}
      labels={words.modal}
      headerActions={external ? (
        <Button size="sm" asChild>
          <a href={external.href} target="_blank" rel="noopener noreferrer">
            {external.label}
            <ExternalLink size={13} aria-hidden focusable={false} />
          </a>
        </Button>
      ) : undefined}
    >
      <div className="nds-lightbox-body" ref={bodyRef}>
        <div className="nds-lightbox-stage">
          <MediaPreview type={item.type ?? 'IMAGE'} url={item.url} label={item.alt} fallback={item.fallback} loading={item.loading} onError={onError ? () => onError(current) : undefined} />
          <div className="nds-lightbox-nav">
            <Button className="nds-lightbox-go" aria-label={words.previous} aria-keyshortcuts="ArrowLeft" heldReason={prevHeld} onClick={() => move(-1)}>
              <ChevronLeft size={18} aria-hidden focusable={false} />
            </Button>
            <Button className="nds-lightbox-go" aria-label={words.next} aria-keyshortcuts="ArrowRight" heldReason={nextHeld} onClick={() => move(1)}>
              <ChevronRight size={18} aria-hidden focusable={false} />
            </Button>
          </div>
        </div>
        {caption != null && <p className="nds-lightbox-caption">{caption}</p>}
        <div className="nds-lightbox-foot">
          {count > 1 && (
            <ol className="nds-lightbox-strip" aria-label={words.photos}>
              {items.map((photo, n) => (
                <li key={`${n}:${photo.url}`} className={n === current ? 'is-current' : undefined} aria-current={n === current ? 'true' : undefined}>
                  <Thumbnail src={photo.url} alt={photo.alt} hoverPreview={false} title={lightboxThumbLabel(n, count, n === current, words)} onClick={() => onIndex(n)} onError={onError ? () => onError(n) : undefined} />
                </li>
              ))}
            </ol>
          )}
          <span className="grow" />
          <span className="nds-lightbox-count" aria-live="polite">{lightboxCounter(current, count, words)}</span>
          {keys !== undefined ? <span className="nds-lightbox-keys">{keys}</span> : (
            <span className="nds-lightbox-keys" aria-hidden>
              <Kbd>←</Kbd><Kbd>→</Kbd>{` ${words.move} · `}<Kbd>Esc</Kbd>{` ${words.close}`}
            </span>
          )}
        </div>
      </div>
    </Modal>
  )
}
