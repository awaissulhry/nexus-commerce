'use client'

import { useCallback, useEffect, useState } from 'react'
import type { ApiClient } from '../../../../lib/api/client'
import { Lightbox } from '../../../../lib/i18n/ds-parts'
import { readPhoto, readPhotoList } from '../../../../lib/returns-grid/api'
import { StoreImage } from '../../../../lib/store-address/StoreImage'
import { useWords } from '../view/parts'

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
        setPhotos(list.filter((photo) => photo.removed === null).map(({ id, url }) => ({ id, url })))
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
  return <PhotosView photos={photos} failed={failed && (count ?? 0) > 0} what={what} whole={lineId === null} open={open} full={full} onOpen={show} onClose={() => setOpen(null)} />
}

/** View only. */
export function PhotosView({ photos, failed = false, what, whole = false, open = null, full = new Map(), onOpen, onClose }: { readonly photos: readonly Shown[]; readonly failed?: boolean; readonly what: string; readonly whole?: boolean; readonly open?: number | null; readonly full?: ReadonlyMap<string, string | null>; readonly onOpen?: (at: number) => void; readonly onClose?: () => void }) {
  const t = useWords()
  if (failed) return <span className="fw-q-hint">{t('photos.failed')}</span>
  if (photos.length === 0) return null
  const alt = (at: number) => t('photos.alt', { at: at + 1, count: photos.length, what })
  const number = (at: number) => <span className="fw-q-hint">{t('photos.number', { at: at + 1 })}</span>
  return (
    <div className="fw-rr-photos" role="group" aria-label={t('photos.of', { what })}>
      {whole ? <span className="fw-q-hint">{t('photos.whole')}</span> : null}
      {photos.map((photo, at) => (
        <button key={photo.id} type="button" className="fw-rr-photo" aria-label={t('photos.open', { photo: alt(at) })} onClick={() => onOpen?.(at)}>
          {/* No small picture (a photo that just came, or a HEIC): its number stands there. */}
          {photo.url ? <StoreImage src={photo.url} alt="" fallback={number(at)} /> : number(at)}
        </button>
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
