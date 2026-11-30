'use client'

import { useLayoutEffect, type ReactElement, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { ChevronLeft } from 'lucide-react'
import { useBandSlot } from '../../../../shell/office/band-slot'
import '../../../_shared/record-frame/record-frame.css'
import '../structure.css'

/**
 * owb-ss-lm3a (look match; prototype officeShell head: the page's title, then ONE line of words under it, e.g. "Factory structure — Who
 * leads whom. Every unit and every person has a profile. Which orders are handled how: Order structures ›") — S3's page head. It claims
 * the shell's band row (shell/office/band-slot, the same row a record band uses: the crumbs give way, the live notice stays beside it).
 * owr-s3-13: the shell's Print (`slot.actions`) is not drawn in this band (the design draws none). Where the shell has no band row (the
 * design index, a server-drawn test) a page head draws nothing and a record band draws in the page's own column (`inPage`).
 * owr-s3-14 (BASE look B-25; plan § 3 D12; prototype ui.js:164-168 bandHTML, org.js:123-126 unitBand, :163-166 personBand): the design's
 * band, not the DS detail header pattern — ONE row of 48 px with the 15 px bold title, drawn with the record frame's own design band classes
 * (`_shared/record-frame/record-frame.css` `.fw-rcf-d*`, the band every D12 record draws; never a copy): ‹ back · the picture (32) · the
 * title · the kind or role in plain words (hidden on a phone, as every design band) · the flags (outlined band chips,
 * `_shared/record-frame/band-chip`) or the page's line · the record's own buttons at the end, no ⋯. A phone wraps it as the design does:
 * the title row, the flags, the buttons on a full-width row.
 */
export interface PageBandProps {
  readonly title: ReactNode
  /** A page's line of words after the title (small grey words, its link at the end). */
  readonly meta?: ReactNode
  /** owr-s3-14: a record's kind (a unit) or role (a person) in plain words after the title — the design's `ref`. */
  readonly kind?: ReactNode
  /** owr-s3-14: a record's flags — band chips (`chipClassOf` / `flagClassOf`) in the design's tones; null draws none. */
  readonly flags?: ReactNode
  /** A record's way back, as the page's own link. */
  readonly back?: ReactElement
  /** A record's picture, before the title. */
  readonly picture?: ReactNode
  /** The band's buttons (a record's acts). */
  readonly actions?: ReactNode
  /** No band row: draw it in the page (a record), else nothing (a page head). */
  readonly inPage?: boolean
}

export function PageBand({ title, meta, kind, flags, back, picture, actions, inPage = false }: PageBandProps): ReactElement | null {
  const slot = useBandSlot()
  // Claimed before paint while the page is on screen: no flash of the crumbs.
  useLayoutEffect(() => slot.claim(), [slot.claim])
  const band = (
    <div className="fw-rcf-dband fw-fs-pband">
      {back ? (
        <span className="fw-rcf-dback">
          <ChevronLeft size={14} aria-hidden />
          {back}
        </span>
      ) : null}
      {picture ? <span className="fw-rcf-pic">{picture}</span> : null}
      <h1 className="fw-rcf-dtitle">{title}</h1>
      {kind ? <span className="fw-rcf-dref">{kind}</span> : null}
      {flags || meta ? (
        <span className="fw-rcf-dchips">
          {flags}
          {meta ? <span className="fw-fs-pband-meta">{meta}</span> : null}
        </span>
      ) : null}
      {/* no Live word or dot: only the shell's "updates paused" notice, while updates are lost (as every design band) */}
      {slot.status ? <span className="fw-rcf-dstatus">{slot.status}</span> : null}
      {/* owr-s3-13: the record's own acts only — never the shell's Print (`slot.actions`): the design draws no Print in this band */}
      {actions ? <div className="fw-rcf-dacts">{actions}</div> : null}
    </div>
  )
  if (slot.element) return createPortal(band, slot.element)
  return inPage ? <div className="fw-fs-pband-page">{band}</div> : null
}
