'use client'

import type { ReactElement } from 'react'
import { SampleCode } from '../card/SampleCode'
import type { PageMm, Place } from '../place/model'
import { codeBoxOf } from '../sheet/model'
import { CodeBox } from './CodeBox'

/**
 * owb-ss-lm2a/b (look match; prototype ui.js `printedPage` in a `.mk-fit` box) — a printed page drawn small: the page whole in a wide box
 * (an upright page keeps its shape), and its scan code as a small box at its place (the place in the page's own millimetres, as the
 * print sheet puts it). "Print and start the work" and "Print again" draw their tiles with it. Draws its props.
 * owr-s3-24 (look r30; prototype ui.js:220 qrLayer, v2.css:745 `.mk-qr`): the code is DRAWN as the design draws one (card/SampleCode: dark
 * cells and three corner eyes on white, in a box with a thin dark edge) — a picture of a code: the page's real code is its work order's,
 * made at the print. Decoration: the tile's button names the act.
 * owr-s3-25 (25A): under the code, its NUMBER (CodeBox) — the number the page will carry (the read's `codeNumber`).
 */
interface PageThumbBase {
  /** The page drawn, with its size in mm; null while it draws. */
  readonly drawn: ({ readonly src: string } & PageMm) | null
  /** The page's size while it draws (an A4 upright). */
  readonly fallback: PageMm
  /** What the page says while it draws, or why it could not be drawn. */
  readonly waiting: string
}

/**
 * owr-s3-24 (the lead's fix): a page drawn WITH its code — where the code stands and what its drawn picture comes from (the page's key:
 * the same page, the same picture) — or WITHOUT one (`code: null`): the design draws the order Overview's page, its strip and the
 * "Open big" window without a code (prototype ui.js:231, :236, :248 `mockPage(o, i)`), the print window, Print again and Production's
 * "What we make it to" thumbs with it (office.js:157, reprint.js:33, rec.js:468 `{ qr:true }`).
 */
export type PageThumbProps = PageThumbBase & ({ readonly code: Place; readonly codeSeed: string; readonly codeNumber: string } | { readonly code: null; readonly codeSeed?: undefined; readonly codeNumber?: undefined })

export function PageThumb({ drawn, fallback, code, waiting, codeSeed, codeNumber }: PageThumbProps): ReactElement {
  const page = drawn ?? fallback
  return (
    <span className="fw-print-fit">
      <span className="fw-print-paper" style={{ aspectRatio: `${page.widthMm} / ${page.heightMm}`, ...(page.heightMm >= page.widthMm ? { height: '100%' } : { width: '100%' }) }}>
        {drawn ? <img className="fw-print-paper-img" src={drawn.src} alt="" /> : <span className="fw-print-paper-wait">{waiting}</span>}
        {code && codeSeed !== undefined ? (
          <CodeBox box={codeBoxOf(code, page)} number={codeNumber ?? ''}>
            <SampleCode seed={codeSeed} />
          </CodeBox>
        ) : null}
      </span>
    </span>
  )
}
