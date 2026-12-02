'use client'

import { useEffect, useState } from 'react'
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
 * through the files' own route and walls (GET /files/:fileId/download, the 60-second address, as mockup-big.ts) — no new reader. A PDF's
 * first page is drawn about 640 px wide (lib/pdf pdfPageImage), a picture is shown as it is; each with its own shape. Once each; a failed
 * read is 'failed' (the stage then says so), never asked again by itself. The container calls it; the view draws the answer.
 */

const isPdf = (bytes: Uint8Array): boolean => bytes.length >= 4 && bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46

/** One design file drawn: its first page (a PDF) or the picture (anything a browser draws). */
export async function drawSheet(bytes: Uint8Array): Promise<MockupSheet> {
  if (isPdf(bytes)) {
    const page = await pdfPageImage(bytes, 1, 640)
    return { src: page.src, width: page.width, height: page.height }
  }
  const copy = new Uint8Array(bytes.byteLength)
  copy.set(bytes)
  const src = URL.createObjectURL(new Blob([copy]))
  const size = await pictureSize(src)
  return { src, width: size.width, height: size.height }
}

export function useMockupSheets(api: ApiClient, fileIds: readonly string[]): MockupSheets {
  const [sheets, setSheets] = useState<MockupSheets>(new Map())
  const key = [...new Set(fileIds)].sort().join(',')
  useEffect(() => {
    let live = true
    for (const fileId of key ? key.split(',') : []) {
      if (sheets.has(fileId)) continue
      downloadLink(api, fileId)
        .then(({ download }) => readFromStore({ method: 'GET', url: download.url, headers: download.headers ?? {}, expiresAt: download.expiresAt }))
        .then((bytes) => drawSheet(bytes))
        .then((sheet) => {
          if (live) setSheets((current) => new Map(current).set(fileId, sheet))
        })
        .catch(() => {
          if (live) setSheets((current) => new Map(current).set(fileId, 'failed'))
        })
    }
    return () => {
      live = false
    }
    // A new set of files draws the new ones; the ones drawn stay.
  }, [api, key]) // eslint-disable-line react-hooks/exhaustive-deps
  return sheets
}
