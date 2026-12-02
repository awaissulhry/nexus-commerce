'use client'

import { useState, type ReactElement } from 'react'
import { useFlowWords } from '../../flow-words'
import type { MockupPagesRead } from '../../overview/use-mockup-pages'
import { drawKeyOf } from '../../print/use-drawn-pages'
import { BigPage } from './MockupPages'

/**
 * owr-s1-32 (the full list's row 2, the Owner's yes 2026-12-02 with 1A: the button says "Zoom…") — the design's big page window opened from
 * the ONE file viewer on a line's design page (prototype dl.js:80 `e.open` "Zoom and scan code…" → ui.js:245-250 `mockModal`: the whole page,
 * 100–300 %, the piece before / next, Download — no scan code drawn, `mockPage(o, i)` without `qr`). It IS S2's BigPage (#2561), on the
 * page's own print read (useMockupPages: the read answers only who prints or the order's designer), opened at the asked file's page; the
 * page drawn as the Overview draws it (MockupPages Pages). A file that is no design page (any more): nothing.
 */
export function ZoomPage({ pagesRead, fileId, onClose }: { readonly pagesRead: MockupPagesRead; readonly fileId: string; readonly onClose: () => void }): ReactElement | null {
  const f = useFlowWords()
  const start = pagesRead.pages.findIndex((page) => page.fileId === fileId)
  const [index, setIndex] = useState(Math.max(0, start))
  const page = start < 0 ? undefined : pagesRead.pages[Math.min(index, pagesRead.pages.length - 1)]
  if (!page) return null
  const drawn = pagesRead.drawn.get(drawKeyOf({ fileId: page.fileId, page: 1 }))
  const shown = drawn && drawn !== 'failed' ? drawn : null
  const waiting = drawn === 'failed' ? f('owr.mock.failed') : f('owr.mock.drawing')
  return (
    <BigPage
      pages={pagesRead.pages}
      index={Math.min(index, pagesRead.pages.length - 1)}
      onIndex={setIndex}
      shown={shown}
      waiting={waiting}
      {...(pagesRead.download ? { download: pagesRead.download } : {})}
      onClose={onClose}
    />
  )
}
