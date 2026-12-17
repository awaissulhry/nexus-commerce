'use client'

import { ArrowLeft, ArrowRight, EyeOff, Star, Undo2 } from 'lucide-react'
import { Button } from '@nexus/ui/primitives'
import { Lightbox } from '../../i18n/ds-parts'
import type { BigViewModel, GridCase, GridDoor } from '../design-model'
import { itemWords } from './ReturnsGridCells'

/**
 * s4 design (N30) — the big view of a row's photos: the wrapped DS Lightbox (← → move, Esc closes, held at the ends) with, under the
 * photo, the order buttons of session 4's add to the ONE files cell (L3): ★ Make main · Move earlier · Move later · Take out (L4: the
 * photo leaves the row for the fold "Taken out (n) · Put it back" at the foot, as session 2's rows do). The first photo is the row's
 * main picture and carries the ★ Main tag. A held button says why (focusable, never disabled). The same buttons are the keyboard's and
 * the phone's way (no drag needed).
 */
export function PhotosBigView({ cases, view, door, onIndex, onClose }: { cases: readonly GridCase[]; view: BigViewModel; door: GridDoor; onIndex: (index: number) => void; onClose: () => void }) {
  const item = cases.find((entry) => entry.key === view.caseKey)
  const line = item?.lines.find((entry) => entry.id === view.lineId)
  if (!item || !line || line.photos.length === 0) return null
  const count = line.photos.length
  const at = Math.max(0, Math.min(count - 1, view.index))
  const main = at === 0
  const out = line.photosOut ?? []
  const held = item.readOnly ? (door === 'portal' ? 'Decided: write to us in the case’s messages.' : 'A closed case keeps its photos as they are.') : null
  return (
    <Lightbox
      open
      onClose={onClose}
      items={line.photos.map((photo) => ({ url: photo.url, alt: photo.alt }))}
      index={at}
      onIndex={onIndex}
      title={
        <span className="fw-rgr-big-title">
          Photo {at + 1} of {count}
          {main ? (
            <span className="fw-rgr-main">
              <Star size={12} aria-hidden fill="currentColor" /> Main
            </span>
          ) : null}
        </span>
      }
      meta={`${item.number} · Row ${line.seq} of ${item.lines.length} · ${line.free ? (line.text ?? '') : itemWords(line)}`}
      caption={
        <span className="fw-rgr-big">
          <span className="fw-rgr-big-acts">
            <Button size="sm" heldReason={held ?? (main ? 'This is the main photo already.' : null)}>
              <Star size={14} aria-hidden /> Make main
            </Button>
            <Button size="sm" heldReason={held ?? (at === 0 ? 'This is the first photo.' : null)}>
              <ArrowLeft size={14} aria-hidden /> Move earlier
            </Button>
            <Button size="sm" heldReason={held ?? (at === count - 1 ? 'This is the last photo.' : null)}>
              Move later <ArrowRight size={14} aria-hidden />
            </Button>
            <Button size="sm" variant="danger-outline" heldReason={held}>
              <EyeOff size={14} aria-hidden /> Take out
            </Button>
          </span>
          <span className="fw-rgr-big-hint">The first photo is the row’s main picture. A photo taken out leaves the row and can be put back.</span>
          {out.length > 0 && (
            <span className="fw-rgr-fold">
              <Button size="sm" variant="link" aria-expanded={false}>
                Taken out ({out.length})
              </Button>
              <span className="fw-prs-muted">{out[0]!.alt}</span>
              <Button size="sm" variant="link" heldReason={held}>
                <Undo2 size={13} aria-hidden /> Put it back
              </Button>
            </span>
          )}
        </span>
      }
    />
  )
}
