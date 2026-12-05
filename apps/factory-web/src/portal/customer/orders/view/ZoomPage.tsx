'use client'

import { useState, type ReactElement } from 'react'
import { useOrderWords } from '../words'
import { BigPageWindow } from '../../../../lib/mockup-view/BigPageWindow' // owr-s1-f14b: the ONE big page window (office + portal)
import { MockSheet, type MockupSheets } from '../../../../lib/mockup-view/MockupView'

/**
 * owr-s1-f14b (FINISH CHAT 11; prototype dl.js:80 `e.open` "Zoom and scan code…" → ui.js:245-250 `mockModal`; the Owner's 1A: "Zoom…", no
 * scan code) — the portal's "Zoom…" from the ONE file viewer on a line's design page: the office's big page window (lib/mockup-view
 * BigPageWindow) on the customer's own page read (the Overview's sheets: the lines' `mockup.fileId`, drawn from the files route), opened at
 * the asked file's page; the lines' pages before / next. A file that is no line's design page: nothing. Draws its props; fetches nothing.
 */
export function ZoomPage({ pages, fileId, sheets, download, onClose }: {
  /** The lines' design pages, in the lines' order: the file and the words the page is named by. */
  readonly pages: readonly { readonly fileId: string; readonly name: string }[]
  readonly fileId: string
  readonly sheets: MockupSheets
  /** Download a page's file (true when it went); absent: no Download. */
  readonly download?: (fileId: string, name: string) => Promise<boolean>
  readonly onClose: () => void
}): ReactElement | null {
  const { t } = useOrderWords()
  const start = pages.findIndex((page) => page.fileId === fileId)
  const [index, setIndex] = useState(Math.max(0, start))
  const page = start < 0 ? undefined : pages[Math.min(index, pages.length - 1)]
  if (!page) return null
  const sheet = sheets.get(page.fileId)
  const drawn = sheet && sheet !== 'failed' ? sheet : null
  return (
    <BigPageWindow
      title={page.name}
      subtitle={t('look.mock.a4')}
      index={Math.min(index, pages.length - 1)}
      count={pages.length}
      onIndex={setIndex}
      page={<MockSheet src={drawn?.src ?? null} width={drawn?.width ?? 297} height={drawn?.height ?? 210} waiting={sheet === 'failed' ? t('look.mock.failed') : t('look.mock.drawing')} alt={page.name} />}
      words={{
        before: t('look.mock.zoomBefore'),
        next: t('look.mock.zoomNext'),
        of: (i, n) => t('look.mock.zoomOf', { i, n }),
        smaller: t('look.mock.zoomSmaller'),
        bigger: t('look.mock.zoomBigger'),
        zoom: (pct) => t('look.mock.zoomPct', { pct }),
        whole: t('look.mock.zoomWhole'),
        download: t('look.mock.zoomDownload'),
        downloadFailed: t('look.mock.zoomDownloadFailed'),
      }}
      download={download ? () => download(page.fileId, page.name) : undefined}
      onClose={onClose}
    />
  )
}
