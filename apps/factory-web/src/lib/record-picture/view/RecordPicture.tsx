'use client'

import { StoreImage } from '../../store-address/StoreImage' // PR-14 (OFF-08 fix 1): never an expired file address
import { useEffect, useState } from 'react'
import Link from 'next/link'
import { FileText, Image as ImageIcon, Shirt } from 'lucide-react'
import { useT } from '../../i18n/provider'
import { WithMessages } from '../../../record-panels/i18n'
import type { ReadPictures } from '../cache'
import { faceOf, fallbackOf, moreOf, pictureMarkPx, pictureSizeClass, styleWords, type PictureSize, type PictureSource, type RowPicture } from '../model'
import { useRecordPicture } from '../use-record-picture'
import '../record-picture.css'

/** The part's own words (messages/<locale>/record-picture.json). */
export const RECORD_PICTURE_NS = 'record-picture'

export interface RecordPictureProps {
  readonly source: PictureSource
  readonly recordId: string
  /** The record's number in words ("SO-2026-0142"): the part's name says it. */
  readonly number: string
  /** The row's own picture field; undefined: the row names none (the batch read names it); null: no style yet. */
  readonly picture?: RowPicture | null
  /** The record's distinct styles ("+N" = styleCount − 1). */
  readonly styleCount?: number
  readonly size: PictureSize
  /** Incoming: a request that names no style shows the kind of its files with their count, a door to them. */
  readonly fallback?: { readonly photos: number; readonly documents: number; readonly href: string } | null
  /** The page's batch read; none: nothing is read (the placeholder). */
  readonly read?: ReadPictures | null
  /** Design fixtures: the address to draw. */
  readonly demo?: string
  /** A caller that already holds the small address (the order read's lines). */
  readonly held?: { readonly url: string; readonly expiresAt: string } | null
  /** Opens the picture large (the viewer); none: the picture is shown, not a button. */
  readonly onOpen?: () => void
  /**
   * owr-b-21 (research owr-b-print § 4 item 8): the button's own name and tooltip, for a host whose button does something else than
   * "show it large" — the order band's picture opens "The picture of the order" (prototype oplus.js:57: "The picture of the order: change
   * it" / "Change the picture of the order"). The host passes its words. Absent: today's name and tooltip, byte for byte. Only the picture
   * that is a button (`onOpen`) reads them; a missing file still says so in the tooltip first.
   */
  readonly label?: string
  readonly title?: string
}

/**
 * F-SA-211 (sales page plan N8, picks P13, P18, R9; 12-lists-board §2.3) — a record's style picture, the ONE part every list,
 * board and record page mounts: the style's main picture as its ~320 px small preview (never the original), "+N" when the record
 * has more styles; Incoming without a style: the kind of its files with their count (a link to them); else a shirt placeholder.
 * A picture is a real button that opens it large; a placeholder is an image with words (`role="img"`), never a disabled button.
 * A cell crops; a card, a phone card and a line fit (a garment photo is portrait). Layout only, design-system tokens.
 */
export function RecordPicture(props: RecordPictureProps) {
  return (
    <WithMessages namespaces={[RECORD_PICTURE_NS]}>
      <Picture {...props} />
    </WithMessages>
  )
}

function Picture({ source, recordId, number, picture: own, styleCount: count, size, fallback, read, demo, held, onOpen, label, title }: RecordPictureProps) {
  const t = useT(RECORD_PICTURE_NS)
  const { picture, styleCount, src } = useRecordPicture({ source, recordId, picture: own, styleCount: count, read, demo, held })
  const [broken, setBroken] = useState(false)
  useEffect(() => setBroken(false), [src])
  const className = `fw-rpic ${pictureSizeClass(size)}`
  const mark = pictureMarkPx(size) // owb-b4: the log line's small mark
  const face = faceOf(picture, fallback)

  if (face === 'picture' && picture) {
    const style = styleWords(picture) ?? number
    const more = moreOf(styleCount)
    // gh-s1-walk2-order (E17, S5's walk 2): a picture just chosen whose small preview is not made yet said "no picture" (the bare shirt):
    // it says it is being made (the waiting mark), never that there is none.
    const preparing = !src && !broken && picture.preparing === true
    const name = preparing ? t('preparing', { number }) : `${t('open', { number })} · ${style}`
    const body = (
      <>
        {src && !broken ? <StoreImage src={src} alt={t('alt', { style })} loading="lazy" onError={() => setBroken(true)} fallback={<Shirt size={mark} aria-hidden className="fw-rpic-wait" />} /> : <Shirt size={mark} aria-hidden className={src === undefined || preparing ? 'fw-rpic-wait' : undefined} />}
        {more > 0 && <span className="fw-rpic-more">{t('more', { count: more })}</span>}
      </>
    )
    // F-OO-121 (order overview §2.2): a file that does not answer says so in its title ("The picture file is missing"), on every page.
    const missing = broken ? t('broken') : preparing ? name : undefined
    return onOpen ? (
      <button type="button" className={className} onClick={onOpen} aria-label={label ?? name} title={missing ?? title ?? name} aria-busy={src === undefined || undefined} data-picture="">
        {body}
      </button>
    ) : (
      <span className={className} role="img" aria-label={preparing ? name : style} title={missing} aria-busy={src === undefined || undefined}>
        {body}
      </span>
    )
  }

  if (face === 'files' && fallback) {
    const kind = fallbackOf(fallback)!
    const words = t(`files.${kind.kind}`, { count: kind.count })
    return (
      <Link className={`${className} fw-rpic-files`} href={fallback.href} aria-label={`${t('files.door')} · ${number} — ${words}`} title={words} data-door="">
        {kind.kind === 'photos' ? <ImageIcon size={16} aria-hidden /> : <FileText size={16} aria-hidden />}
        <span className="fw-rpic-more">{kind.count}</span>
      </Link>
    )
  }

  if (face === 'reading') {
    return (
      <span className={`${className} fw-rpic-none`} role="img" aria-label={t('reading', { number })} aria-busy>
        <Shirt size={mark} aria-hidden className="fw-rpic-wait" />
      </span>
    )
  }

  return (
    <span className={`${className} fw-rpic-none`} role="img" aria-label={t('noneOf', { number })} title={t('noneOf', { number })}>
      <Shirt size={mark} aria-hidden />
    </span>
  )
}
