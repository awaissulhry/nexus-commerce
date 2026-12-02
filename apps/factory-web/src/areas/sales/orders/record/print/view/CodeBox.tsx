'use client'

import type { CSSProperties, ReactElement, ReactNode } from 'react'
import type { PercentBox } from '../sheet/model'
import '../code-box.css'

/**
 * owr-s3-25 (25A, the Owner's yes of 2026-12-02 02:59; prototype ui.js:220 qrLayer, v2.css:745 `.mk-qr`) — the scan code on a page as
 * the design draws it: white paper with a thin dark edge, the code, then its NUMBER under it in bold figures; the box is 1.17 × as high
 * as wide (the domain's CODE_BOX_HEIGHT), in per cent of the page (sheet/model codeBoxOf). The window's tiles draw a picture of a code
 * in it (card/SampleCode), the print sheet the real code, Place the scan code its moving box (CodeBoxInside alone). Draws its props.
 */
export interface CodeBoxProps {
  /** Where the box stands, in per cent of the page. */
  readonly box: PercentBox
  /** The code: a drawn picture (an svg) or the real code (an img). */
  readonly children: ReactNode
  /** The number under the code; empty: no number line. */
  readonly number: string
  /** On the print sheet: a printed edge, no shadow. */
  readonly paper?: boolean
}

const pct = (box: PercentBox): CSSProperties => ({ left: `${box.left}%`, top: `${box.top}%`, width: `${box.width}%`, height: `${box.height}%` })

export function CodeBox({ box, children, number, paper = false }: CodeBoxProps): ReactElement {
  return (
    <span className={paper ? 'fw-print-qrbox fw-print-qrbox--paper' : 'fw-print-qrbox'} style={pct(box)}>
      <CodeBoxInside number={number}>{children}</CodeBoxInside>
    </span>
  )
}

/**
 * The inside of a code's box: the code, then its number (Place the scan code puts it in its own moving box). The number's length is
 * handed to the style sheet, so a long number gets smaller letters and is never cut (code-box.css).
 */
export function CodeBoxInside({ children, number }: { readonly children: ReactNode; readonly number: string }): ReactElement {
  return (
    <span className="fw-print-qrbox-in">
      {children}
      {number ? (
        <b className="fw-print-qrbox-no" style={{ '--fw-code-chars': number.length } as CSSProperties}>
          {number}
        </b>
      ) : null}
    </span>
  )
}
