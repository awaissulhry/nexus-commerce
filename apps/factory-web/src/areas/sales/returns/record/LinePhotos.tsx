'use client'

import { useCallback, useEffect, useState } from 'react'
import type { ApiClient } from '../../../../lib/api/client'
import { Lightbox } from '../../../../lib/i18n/ds-parts'
import { readPhoto, readPhotoList } from '../../../../lib/returns-grid/api'
import type { ListedPhoto } from '../../../../lib/returns-grid/model'
import { StoreImage } from '../../../../lib/store-address/StoreImage'
import { useDayWords, useWords } from '../view/parts'

/**
 * The photos of one garment of a return (`lineId`), or of the whole return (null): small ones where the garment is judged; a press shows them
 * large. The customer's and the factory's alike, in the order of the list of returns. Read when they are first shown, and again when their
 * number moves (`count`); a photo that was taken out is not shown, and one this person may not open is not in the answer.
 */
export interface LinePhotosProps {
  readonly api: ApiClient
  readonly returnId: string
  readonly lineId: string | null
  /** How many the return says there are; null: not said (the whole return's). */
  readonly count: number | null
  /** What they show: "Line 10 · Jacket". */
  readonly what: string
}
interface Shown {
  readonly id: string
  readonly url: string | null
  /** Whose it is: who pays hangs on it. */
  readonly from?: ListedPhoto['from']
}
/** The customer's first, then what was added before the goods came, then what our dock saw; each in its own order. */
export const customersFirst = (photos: readonly Shown[]): Shown[] => {
  const place = ({ from }: Shown) => (from?.side !== 'FACTORY' ? 0 : from.beforeGoods ? 1 : 2)
  return [0, 1, 2].flatMap((at) => photos.filter((photo) => place(photo) === at))
}

export function LinePhotos({ api, returnId, lineId, count, what }: LinePhotosProps) {
  const [photos, setPhotos] = useState<readonly Shown[]>([])
  const [failed, setFailed] = useState(false)
  const [open, setOpen] = useState<number | null>(null)
  const [full, setFull] = useState<ReadonlyMap<string, string | null>>(() => new Map())
  useEffect(() => {
    if (count === 0) return setPhotos([])
    let gone = false
    readPhotoList(api, 'office', { caseId: returnId, lineId }).then(
      (list) => {
        if (gone) return
        setFailed(false)
        setPhotos(customersFirst(list.filter((photo) => photo.removed === null).map(({ id, url, from }) => ({ id, url, from }))))
      },
      () => (gone ? undefined : setFailed(true)),
    )
    return () => {
      gone = true
    }
  }, [api, returnId, lineId, count])
  const show = useCallback(
    (at: number) => {
      setOpen(at)
      const id = photos[at]?.id
      if (id) void readPhoto(api, 'office', id).then((photo) => photo?.url ?? null, () => null).then((url) => setFull((now) => new Map(now).set(id, url)))
    },
    [api, photos],
  )
  return <PhotosView photos={photos} failed={failed} what={what} whole={lineId === null} open={open} full={full} onOpen={show} onClose={() => setOpen(null)} />
}

/** View only. */
export function PhotosView({ photos, failed = false, what, whole = false, open = null, full = new Map(), onOpen, onClose }: { readonly photos: readonly Shown[]; readonly failed?: boolean; readonly what: string; readonly whole?: boolean; readonly open?: number | null; readonly full?: ReadonlyMap<string, string | null>; readonly onOpen?: (at: number) => void; readonly onClose?: () => void }) {
  const t = useWords()
  const day = useDayWords()
  if (failed) return <span className="fw-q-hint">{t(whole ? 'photos.failedWhole' : 'photos.failed')}</span>
  if (photos.length === 0) return null
  const whose = (photo: Shown) => (photo.from ? t(`photos.whose.${photo.from.beforeGoods ? 'BEFORE' : photo.from.side}`, { day: day(photo.from.at) }) : null)
  const alt = (at: number) => [t('photos.alt', { at: at + 1, count: photos.length, what }), whose(photos[at]!), photos[at]!.from?.name || null].filter(Boolean).join(' · ')
  const number = (at: number) => <span className="fw-q-hint">{t('photos.number', { at: at + 1 })}</span>
  return (
    <div className="fw-rr-photos" role="group" aria-label={t('photos.of', { what })}>
      {whole ? <span className="fw-q-hint">{t('photos.whole')}</span> : null}
      {photos.map((photo, at) => (
        <span key={photo.id} className="fw-rr-photo-of">
          <button type="button" className="fw-rr-photo" aria-label={t('photos.open', { photo: alt(at) })} onClick={() => onOpen?.(at)}>
            {/* No small picture (a photo that just came, or a HEIC): its number stands there. */}
            {photo.url ? <StoreImage src={photo.url} alt="" fallback={number(at)} /> : number(at)}
          </button>
          {photo.from ? <small className="fw-q-hint">{whose(photo)}</small> : null}
        </span>
      ))}
      {open !== null && photos[open] ? (
        <Lightbox
          open
          onClose={() => onClose?.()}
          items={photos.map((photo, at) => ({ url: full.get(photo.id) ?? photo.url ?? '', alt: alt(at), fallback: t(full.has(photo.id) ? 'photos.notShown' : 'photos.reading') }))}
          index={open}
          onIndex={(at) => onOpen?.(at)}
          title={alt(open)}
        />
      ) : null}
    </div>
  )
}
