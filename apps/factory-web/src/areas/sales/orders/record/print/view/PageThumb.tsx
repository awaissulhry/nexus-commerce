'use client'

import type { CSSProperties, ReactElement } from 'react'
import { QrCode } from 'lucide-react'
import type { PageMm, Place } from '../place/model'
import { codeBoxOf } from '../sheet/model'

/**
 * owb-ss-lm2a/b (look match; prototype ui.js `printedPage` in a `.mk-fit` box) — a printed page drawn small: the page whole in a wide box
 * (an upright page keeps its shape), and its scan code as a small box at its place (the place in the page's own millimetres, as the
 * print sheet puts it). "Print and start the work" and "Print again" draw their tiles with it. Draws its props.
 */
export interface PageThumbProps {
  /** The page drawn, with its size in mm; null while it draws. */
  readonly drawn: ({ readonly src: string } & PageMm) | null
  /** The page's size while it draws (an A4 upright). */
  readonly fallback: PageMm
  /** Where the code stands on the page; null: no code on this page. */
  readonly code: Place | null
  /** What the page says while it draws, or why it could not be drawn. */
  readonly waiting: string
}

const pct = (box: { left: number; top: number; width: number; height: number }): CSSProperties => ({ left: `${box.left}%`, top: `${box.top}%`, width: `${box.width}%`, height: `${box.height}%` })

export function PageThumb({ drawn, fallback, code, waiting }: PageThumbProps): ReactElement {
  const page = drawn ?? fallback
  return (
    <span className="fw-print-fit">
      <span className="fw-print-paper" style={{ aspectRatio: `${page.widthMm} / ${page.heightMm}`, ...(page.heightMm >= page.widthMm ? { height: '100%' } : { width: '100%' }) }}>
        {drawn ? <img className="fw-print-paper-img" src={drawn.src} alt="" /> : <span className="fw-print-paper-wait">{waiting}</span>}
        {code ? (
          <span className="fw-print-qrbox" style={pct(codeBoxOf(code, page))}>
            <QrCode aria-hidden />
          </span>
        ) : null}
      </span>
    </span>
  )
}
