'use client'

import { useLayoutEffect, type ReactElement, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { DetailHeader } from '@nexus/ui/patterns'
import { useBandSlot } from '../../../../shell/office/band-slot'
import '../structure.css'

/**
 * owb-ss-lm3a (look match; prototype officeShell head: the page's title, then ONE line of words under it, e.g. "Factory structure — Who
 * leads whom. Every unit and every person has a profile. Which orders are handled how: Order structures ›") — S3's page head. It claims
 * the shell's band row (shell/office/band-slot, the same row a record band uses: the crumbs give way, the live notice stays beside it)
 * and draws the DS DetailHeader there. A record (a unit, a person) passes `back`, `picture`, `meta` and `actions` (prototype unitBand /
 * personBand). owr-s3-13: the shell's Print (`slot.actions`) is not drawn in this band (the design draws none). Where the shell has no
 * band row (the design index, a server-drawn test) a page head draws nothing and a record band draws in the page's own column (`inPage`).
 */
export interface PageBandProps {
  readonly title: ReactNode
  /** The words after the title (a page's line, a record's kind and chips). */
  readonly meta?: ReactNode
  /** A record's way back, as the page's own link. */
  readonly back?: ReactElement
  /** A record's picture, before the title. */
  readonly picture?: ReactNode
  /** The band's buttons (a record's acts). */
  readonly actions?: ReactNode
  /** No band row: draw it in the page (a record), else nothing (a page head). */
  readonly inPage?: boolean
}

export function PageBand({ title, meta, back, picture, actions, inPage = false }: PageBandProps): ReactElement | null {
  const slot = useBandSlot()
  // Claimed before paint while the page is on screen: no flash of the crumbs.
  useLayoutEffect(() => slot.claim(), [slot.claim])
  const header = (
    <DetailHeader
      dense
      className="fw-fs-pband"
      backAsChild={back !== undefined}
      backLabel={back}
      title={
        picture ? (
          <span className="fw-fs-pband-t">
            {picture}
            <span className="fw-fs-pband-name">{title}</span>
          </span>
        ) : (
          title
        )
      }
      meta={meta ? <span className="fw-fs-pband-meta">{meta}</span> : undefined}
      status={slot.status}
      // owr-s3-13 (BASE's print research A2; prototype unitBand / personBand / officeShell head): the band draws the record's own acts only —
      // the shell's Print (`slot.actions`) is not drawn here, the design draws no Print in this band
      actions={actions ? <span className="fw-fs-pband-acts">{actions}</span> : undefined}
    />
  )
  if (slot.element) return createPortal(header, slot.element)
  return inPage ? <div className="fw-fs-pband-page">{header}</div> : null
}
