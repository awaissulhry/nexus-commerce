'use client'

import { useEffect, useState } from 'react'
import type { ApiClient } from '../../../../../lib/api/client'
import { fileBytes } from './api'
import { imageDrawn, pdfPageDrawn, type DrawnPage } from './page-image'
import { isPdfBytes } from './place/model'
import { isPdf } from './sheet/model'

/**
 * owb-ss-lm2a/b (look match) — the pages of the print windows drawn small, once each: a PDF's page (about 640 px wide), or the picture
 * as it is, with its size in mm (page-image.ts, the same rule as Place the scan code and the print sheet). "Print and start the work"
 * and "Print again" show each page with its scan code at its place, as the prototype's tiles do. Browser only.
 */
export interface PageToDraw {
  readonly fileId: string
  readonly contentType: string | null
  /** The page of the file (1: the first). */
  readonly page: number
}

export type Drawn = DrawnPage | 'failed'

export const drawKeyOf = (page: Pick<PageToDraw, 'fileId' | 'page'>): string => `${page.fileId}:${page.page}`

export function useDrawnPages(api: ApiClient, pages: readonly PageToDraw[]): ReadonlyMap<string, Drawn> {
  const [drawn, setDrawn] = useState<ReadonlyMap<string, Drawn>>(new Map())
  const keys = pages.map((page) => `${drawKeyOf(page)}|${page.contentType ?? ''}`).join(',')
  useEffect(() => {
    let live = true
    const bytes = new Map<string, Promise<Uint8Array>>()
    for (const page of pages) {
      const key = drawKeyOf(page)
      if (drawn.has(key)) continue
      const known = bytes.get(page.fileId) ?? fileBytes(api, page.fileId)
      bytes.set(page.fileId, known)
      known
        .then((data) => {
          if ((page.contentType ? isPdf(page.contentType) : false) || isPdfBytes(data)) return pdfPageDrawn(data, page.page, 640)
          const copy = new Uint8Array(data.byteLength)
          copy.set(data)
          return imageDrawn(URL.createObjectURL(new Blob([copy])))
        })
        .then((value) => {
          if (live) setDrawn((current) => new Map(current).set(key, value))
        })
        .catch(() => {
          if (live) setDrawn((current) => new Map(current).set(key, 'failed'))
        })
    }
    return () => {
      live = false
    }
    // A new set of pages draws the new ones; the ones drawn stay.
  }, [api, keys]) // eslint-disable-line react-hooks/exhaustive-deps
  return drawn
}
