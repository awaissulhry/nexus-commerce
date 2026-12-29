'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import { useOfficeApi, useOfficeSession } from '../../../../../../lib/session/context'
import { WithMessages } from '../../../../../../record-panels/i18n'
import { getOrder, type Order } from '../../../api'
import { ORDER_FLOW_NS } from '../../../record/flow-words'
import { mayReadPlaces, useMockupPages } from '../../../record/overview/use-mockup-pages'
import { ZoomPage } from '../../../record/view/overview/ZoomPage'

/**
 * owr-s5-f1011 (plan-S2 F10 row 41; prototype sheet.js:128 → ui.js:245-250 `mockModal`: the A4 page front and back, "i of n" ‹ ›, zoom
 * 100–300 %, Whole page, Download) — a piece row's picture opens THE big page window of its line's design page: the order read
 * (`GET /sales/orders/:id`, the lines' artwork names), the order page's own print read (record/overview/use-mockup-pages: it answers only
 * who prints, or the order's designer — no read is opened wider, the lead's Q5) and S2's ZoomPage at the line's page, its "i of n" over
 * the order's pages. No page for the line, or no print read for this reader (`'none'`), or a failed read: the order's own page instead
 * (`onFallback`, as the design's `noMock` opens the order's sheet page).
 */
export function LineMockupWindow({ orderId, lineId, onClose, onFallback }: { readonly orderId: string; readonly lineId: string; readonly onClose: () => void; readonly onFallback: () => void }) {
  const api = useOfficeApi()
  const { permissions } = useOfficeSession()
  // The host's callback may change each render: read it through a ref, so the reads below run once per order.
  const fallback = useRef(onFallback)
  fallback.current = onFallback
  const [order, setOrder] = useState<Order | null>(null)
  useEffect(() => {
    const control = new AbortController()
    getOrder(api, orderId, control.signal)
      .then((read) => setOrder(read))
      .catch(() => {
        if (!control.signal.aborted) fallback.current()
      })
    return () => control.abort()
  }, [api, orderId])
  const pagesRead = useMockupPages(api, order, order !== null, mayReadPlaces(permissions))
  const page = useMemo(() => pagesRead.pages.find((entry) => entry.salesOrderLineId === lineId) ?? null, [pagesRead.pages, lineId])
  const settled = order !== null && pagesRead.answer !== null
  useEffect(() => {
    if (settled && !page) fallback.current()
  }, [settled, page])
  if (!page) return null
  return (
    <WithMessages namespaces={[ORDER_FLOW_NS]}>
      <ZoomPage pagesRead={pagesRead} fileId={page.fileId} onClose={onClose} />
    </WithMessages>
  )
}
