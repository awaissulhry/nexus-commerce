'use client'

import { useEffect, useRef, useState } from 'react'
import type { ApiClient } from '../../../lib/api/client'
import { pdfPageImage, pictureSize } from '../../../lib/pdf/pdf-page'
import { downloadLink } from '../../../record-panels/api'
import { readFromStore } from '../../../record-panels/store'
import type { MockupSheet, MockupSheets } from '../../../lib/mockup-view/MockupView'

/**
 * owr-s2-where (the Owner's picture of "Where your order is"; prototype ui.js:207-238 mockPage / mockViewer: "A real mockup is an A4 page —
 * a PDF, a JPG or a PNG — with the FRONT and the BACK on ONE page … a mockup box keeps the page's own shape and shows the WHOLE page") —
 * the portal draws each line's design page itself on the Overview's stage and strip, as the office does: the line's OWN `mockup.fileId`
 * (owr-s2-9c: its newest ARTWORK file shared with THIS customer, available, past the content wall — the file "Open big" opens), read
 * through the files' own route and walls (GET /files/:fileId/download, the 60-second address, as lib/order-lines/mockup-big.ts) — no new reader. A PDF's
 * first page is drawn about 640 px wide (lib/pdf pdfPageImage: a data address), a picture is shown as it is (an object address); each with
 * its own shape. Once each; a file no browser draws (an .ai, a .psd) or a failed read is 'failed' — the stage then keeps the line's FRONT /
 * BACK pair or its one picture — never asked again by itself. The container calls it; the view draws the answer.
 * S2 review (owr-s2-where): every object address the hook makes is freed — a picture that is not drawn at once, an answer that comes after
 * the page moved on at once, the ones shown when the page leaves (`sheetUrls`).
 */

const isPdf = (bytes: Uint8Array): boolean => bytes.length >= 4 && bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46

/** What drawing a page needs from the browser (the tests give their own). */
export interface SheetTools {
  readonly pdf: (bytes: Uint8Array) => Promise<{ readonly src: string; readonly width: number; readonly height: number }>
  readonly size: (src: string) => Promise<{ readonly width: number; readonly height: number }>
  readonly createUrl: (blob: Blob) => string
  readonly revokeUrl: (url: string) => void
}

const browserTools = (): SheetTools => ({
  pdf: (bytes) => pdfPageImage(bytes, 1, 640),
  size: pictureSize,
  createUrl: (blob) => URL.createObjectURL(blob),
  revokeUrl: (url) => URL.revokeObjectURL(url),
})

/** One design file drawn: its first page (a PDF) or the picture (anything a browser draws); a file it cannot draw throws, its address freed. */
export async function drawSheet(bytes: Uint8Array, tools: SheetTools = browserTools()): Promise<MockupSheet> {
  if (isPdf(bytes)) {
    const page = await tools.pdf(bytes)
    return { src: page.src, width: page.width, height: page.height }
  }
  const copy = new Uint8Array(bytes.byteLength)
  copy.set(bytes)
  const src = tools.createUrl(new Blob([copy]))
  try {
    const size = await tools.size(src)
    return { src, width: size.width, height: size.height }
  } catch (problem) {
    tools.revokeUrl(src)
    throw problem
  }
}

/**
 * The object addresses (`blob:`) the hook made: `keep` one that is shown, `drop` one nobody will show (freed at once), `releaseAll` when
 * the page leaves. A data address (a PDF's page) holds nothing to free.
 */
export function sheetUrls(revoke: (url: string) => void) {
  const made = new Set<string>()
  const isObject = (url: string) => url.startsWith('blob:')
  return {
    keep(url: string): void {
      if (isObject(url)) made.add(url)
    },
    drop(url: string): void {
      if (isObject(url)) revoke(url)
    },
    releaseAll(): void {
      for (const url of made) revoke(url)
      made.clear()
    },
  }
}

export function useMockupSheets(api: ApiClient, fileIds: readonly string[]): MockupSheets {
  const [sheets, setSheets] = useState<MockupSheets>(new Map())
  const urls = useRef<ReturnType<typeof sheetUrls> | null>(null)
  if (urls.current === null) urls.current = sheetUrls((url) => URL.revokeObjectURL(url))
  // The page leaves: every picture it showed is freed.
  useEffect(() => () => urls.current?.releaseAll(), [])
  const key = [...new Set(fileIds)].sort().join(',')
  useEffect(() => {
    let live = true
    for (const fileId of key ? key.split(',') : []) {
      if (sheets.has(fileId)) continue
      downloadLink(api, fileId)
        .then(({ download }) => readFromStore({ method: 'GET', url: download.url, headers: download.headers ?? {}, expiresAt: download.expiresAt }))
        .then((bytes) => drawSheet(bytes))
        .then((sheet) => {
          if (!live) {
            urls.current?.drop(sheet.src) // an answer for a page that moved on: nobody shows it
            return
          }
          urls.current?.keep(sheet.src)
          setSheets((current) => new Map(current).set(fileId, sheet))
        })
        .catch(() => {
          if (live) setSheets((current) => new Map(current).set(fileId, 'failed'))
        })
    }
    return () => {
      live = false
    }
    // A new set of files draws the new ones; the ones drawn stay (and keep their addresses until the page leaves).
  }, [api, key]) // eslint-disable-line react-hooks/exhaustive-deps
  return sheets
}
