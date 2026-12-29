'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import type { ApiClient } from '../../../../../lib/api/client'
import { readPlacements, type Placements } from '../print/api'
import { useDrawnPages, type Drawn } from '../print/use-drawn-pages'
import { mockPagesOf, type MockPage } from './mockup'
import { openOrderFile } from '../../../../_shared/record-thread/api' // owr-s2-16: Download in the big window (the order files' route)
import { storeUrl } from '../../../../../record-panels/store'

/**
 * owr-s2-4 step 1 (O7), moved by owr-s2-7 (check-view-boundaries: a view fetches nothing) — the reads of the Overview's mockup viewer,
 * made by the page that loads the order: S3's print read (`GET …/placements`: the design pages and their saved code places;
 * production.print.start, or the Factory designer on the order) and each design page drawn. A reader without that read (403 / 404) or a
 * failed read: 'none' — the viewer keeps the order's ONE picture, as before. Read while the Overview is open, again after a place is saved.
 */
export interface MockupPagesRead {
  /** null: reading · 'none': no print read here (the order's picture) · else the placements. */
  readonly answer: Placements | 'none' | null
  /** Each line's design page (none: the order's picture). */
  readonly pages: readonly MockPage[]
  /** The pages drawn, by `drawKeyOf`. */
  readonly drawn: ReadonlyMap<string, Drawn>
  /** A code place was saved: read the placements again. */
  readonly again: () => void
  /** owr-s2-16 (prototype ui.js mockModal "Download"): download a design page's file through the order files' own route; false: refused. */
  readonly download?: (fileId: string, name: string) => Promise<boolean>
}

type OrderOfPages = { readonly id: string; readonly lines: Parameters<typeof mockPagesOf>[1] }

/** Who may read where the scan code stands on each page: who prints, and the designer of the order (while on it: the server asks that). */
export const mayReadPlaces = (permissions: readonly string[]): boolean => permissions.includes('production.print.start') || permissions.includes('orders.view.own')

/** `may`: false: this person cannot read the places; nothing is asked, the order's picture stands. */
export function useMockupPages(api: ApiClient, order: OrderOfPages | null, enabled: boolean, may: boolean): MockupPagesRead {
  const [answer, setAnswer] = useState<Placements | 'none' | null>(null)
  const [round, setRound] = useState(0)
  const orderId = order?.id ?? null
  useEffect(() => {
    if (!orderId || !enabled) return undefined
    if (!may) {
      setAnswer('none')
      return undefined
    }
    let live = true
    readPlacements(api, orderId)
      .then((value) => {
        if (live) setAnswer(value)
      })
      // Not one who prints, nor the designer on the order (403 / 404), or the read failed: the order's picture, as before.
      .catch(() => {
        if (live) setAnswer('none')
      })
    return () => {
      live = false
    }
  }, [api, orderId, enabled, may, round])
  const lines = order?.lines
  const pages = useMemo(() => (answer && answer !== 'none' && lines ? mockPagesOf(answer, lines) : []), [answer, lines])
  const drawn = useDrawnPages(api, useMemo(() => pages.map((page) => ({ fileId: page.fileId, contentType: page.contentType, page: 1 })), [pages]))
  const again = useCallback(() => setRound((n) => n + 1), [])
  const download = useCallback(
    async (fileId: string, name: string): Promise<boolean> => {
      if (!orderId) return false
      try {
        const answer = await openOrderFile(api, orderId, fileId, 'download')
        const anchor = document.createElement('a')
        anchor.href = storeUrl(answer.url)
        anchor.rel = 'noopener'
        anchor.download = name
        document.body.appendChild(anchor)
        anchor.click()
        anchor.remove()
        return true
      } catch {
        return false
      }
    },
    [api, orderId],
  )
  return { answer, pages, drawn, again, download }
}
