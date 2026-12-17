'use client'

import { useEffect, useState } from 'react'
import { ArrowLeft, ArrowRight, EyeOff, Images, Star, Trash2 } from 'lucide-react'
import { Button } from '@nexus/ui/primitives'
import { ListKeysInfo } from '../../../list-frame/ListKeysInfo'
import { Lightbox } from '../../i18n/ds-parts'
import type { Locale } from '../../i18n/locales'
import type { Translate } from '../../i18n/messages'
import { movedPhoto, say, type Door, type PhotoMove, type SheetCase, type SheetLine } from '../model'
import { caseNameOf, lineWords } from './ReturnsGridCells'

/**
 * s4 (N30) — the big view of a row's photos (or of the whole case's, `line` null): the design system's Lightbox with, under the photo, its
 * order: ★ Make main · Move earlier · Move later, then Remove (kept, it comes back in "All photos") and All photos. The first photo is the row's main picture on both doors and carries the ★ Main tag. The
 * photo shown stays the one shown while it moves, and while another person moves it. The small picture stands until the full one is read.
 * A held button says why (focusable, never disabled); the same buttons are the keyboard's and the phone's way, no drag needed.
 */
export interface PhotosBigViewProps {
  readonly door: Door
  readonly item: SheetCase
  readonly line: SheetLine | null
  /** The photo it opens on, from 0. */
  readonly start: number
  readonly t: Translate
  readonly locale: Locale
  readonly openPhoto: (id: string) => Promise<string | null>
  /** The photos in a new order; the refusal in words, or null. */
  readonly onOrder: (ids: readonly string[]) => Promise<string | null>
  /** Removes the photo (never deleted); the refusal in words, or null. Absent: nothing is removed here. */
  readonly onRemove?: (id: string) => Promise<string | null>
  readonly removeHeldOf?: (id: string) => string | null
  /** The window with all of them: add, download, what was removed. */
  readonly onAll?: () => void
  readonly onClose: () => void
}

export function PhotosBigView({ door, item, line, start, t, locale, openPhoto, onOrder, onRemove, removeHeldOf, onAll, onClose }: PhotosBigViewProps) {
  const photos = (line ?? item).photos
  const [shown, setShown] = useState(() => ({ id: photos[start]?.id ?? null, at: start }))
  /** The full pictures read so far; null: it does not open. */
  const [full, setFull] = useState<ReadonlyMap<string, string | null>>(() => new Map())
  const [refusal, setRefusal] = useState<string | null>(null)

  // Its own place now; a photo that is gone leaves its place to the one that stands there.
  const own = photos.findIndex((photo) => photo.id === shown.id)
  const at = own >= 0 ? own : Math.max(0, Math.min(shown.at, photos.length - 1))
  const photo = photos[at]
  const id = photo?.id ?? null
  useEffect(() => {
    if (id === null) return
    let gone = false
    void openPhoto(id).then((url) => {
      if (!gone) setFull((now) => new Map(now).set(id, url))
    })
    return () => {
      gone = true
    }
  }, [id, openPhoto])

  if (!photo) return null
  const count = photos.length
  const ids = photos.map((entry) => entry.id)
  const what = line ? lineWords(line) : caseNameOf(item, t)
  // A case's own photos are put in order by the customer, on a return only: elsewhere they are looked at.
  const ordered = line !== null || (door === 'portal' && item.kind === 'RETURN')
  const heldWhy = line ? line.may.photos : item.may.addPhotos
  const held = heldWhy ? say(heldWhy, locale) : null
  const move = async (to: PhotoMove) => {
    const next = movedPhoto(ids, photo.id, to)
    if (next === null) return
    setShown({ id: photo.id, at: next.indexOf(photo.id) })
    setRefusal(null)
    setRefusal(await onOrder(next))
  }
  return (
    <Lightbox
      open
      onClose={onClose}
      items={photos.map((entry, n) => ({
        url: full.get(entry.id) ?? entry.url ?? '',
        alt: t('photos.alt', { at: n + 1, count, what }),
        fallback: full.has(entry.id) ? t(`photos.notShown.${door}`) : t('photos.reading'),
      }))}
      index={at}
      onIndex={(next) => {
        setRefusal(null)
        setShown({ id: photos[next]?.id ?? null, at: next })
      }}
      keys={<ListKeysInfo keys={KEYS.map(({ keys, does }) => ({ keys, does: t(does) }))} />}
      title={
        <span className="fw-rgr-big-title">
          {t('photos.big', { at: at + 1, count })}
          {at === 0 && (
            <span className="fw-rgr-main">
              <Star size={12} aria-hidden fill="currentColor" /> {t('photos.main')}
            </span>
          )}
        </span>
      }
      meta={line ? [caseNameOf(item, t), t('photos.name', { place: line.place }), what].join(' · ') : what}
      caption={
        <span className="fw-rgr-big">
          {ordered && (
            <span className="fw-rgr-big-acts">
              <Button size="sm" heldReason={held ?? (at === 0 ? t('photos.isMain') : null)} onClick={() => void move('main')}>
                <Star size={14} aria-hidden /> {t('photos.makeMain')}
              </Button>
              <Button size="sm" heldReason={held ?? (at === 0 ? t('photos.isFirst') : null)} onClick={() => void move('earlier')}>
                <ArrowLeft size={14} aria-hidden /> {t('photos.earlier')}
              </Button>
              <Button size="sm" heldReason={held ?? (at === count - 1 ? t('photos.isLast') : null)} onClick={() => void move('later')}>
                {t('photos.later')} <ArrowRight size={14} aria-hidden />
              </Button>
            </span>
          )}
          {(onRemove || onAll) && (
            <span className="fw-rgr-big-acts">
              {onRemove && (
                <Button
                  size="sm"
                  heldReason={removeHeldOf?.(photo.id) ?? null}
                  onClick={() => {
                    setRefusal(null)
                    void onRemove(photo.id).then(setRefusal)
                  }}
                >
                  <Trash2 size={14} aria-hidden /> {t('photos.remove')}
                </Button>
              )}
              {onAll && (
                <Button size="sm" onClick={onAll}>
                  <Images size={14} aria-hidden /> {t('photos.all')}
                </Button>
              )}
            </span>
          )}
          {refusal && (
            <strong className="fw-rgr-new-asks" role="alert">
              {refusal}
            </strong>
          )}
          {!photo.shared && (
            <span className="fw-rgr-big-hint">
              <EyeOff size={13} aria-hidden /> {t('photos.officeOnly')}
            </span>
          )}
          {ordered && <span className="fw-rgr-big-hint">{t(line ? 'photos.hint.row' : 'photos.hint.case')}</span>}
        </span>
      }
    />
  )
}

const KEYS = [
  { keys: ['←', '→'], does: 'photos.keys.move' },
  { keys: ['Esc'], does: 'photos.keys.close' },
]
