'use client'

import Link from 'next/link'
import { Lock } from 'lucide-react'
import { Card } from '@nexus/ui/components'
import { RecordFrame } from '../../../../_shared/record-frame/RecordFrame'
import type { Translate } from '../../../../../lib/i18n/messages'
import { useFlowWords } from '../flow-words'
import '../../orders.css' // the face's own rules (.fw-so-withsales…): the Draft / Sent page draws it too

/**
 * owr-s2-16 (look round 2 S2-18; prototype office.js:109 `officeShell({ back:'office|desk', backLabel:'Design desk', title:'With sales' }, …)`)
 * → owr-s2-39a step 4 (look round 7 S2-18: the Sent page drew another face — an info glyph, the head "Sales", an extra "Orders" button):
 * the ONE face of an order a designer is not on (D11 / O16; the answer `record/with-sales.ts` decides), for the sales order page AND the
 * Draft / Sent page — never a copy. The band "‹ Design desk · With sales" (no ⋯, no Print: nothing of the order to act on), the lock in a
 * blue circle, "This order is with sales." and when she sees it; no second way back (the band's Back is the one).
 */
export function withSalesBandOf(prefix: string, f: Translate) {
  return { back: <Link href={`${prefix}/home/design-desk`}>{f('back.designDesk')}</Link>, title: f('owr.withSales.head'), design: true, noMore: true } as const
}

/** The card under the band: the lock tile and the two sentences (ONE word key for both pages, owr-s2-33). */
export function WithSalesCard() {
  const f = useFlowWords()
  return (
    <Card padded>
      <div className="fw-so-withsales">
        <span className="fw-so-withsales-i" aria-hidden="true">
          <Lock size={22} />
        </span>
        <p className="fw-so-withsales-t">{f('owr.withSales.title')}</p>
        {/* owr-s2-30 (look round 5 S2-18; O16, D4): the order page is a SALES ORDER's, and a designer sees one only while she is on it
            (on-the-order.ts: she follows it — "Give the graphics to the designer" or "Add people" — or is its customer's designer);
            its being confirmed opens nothing, so the design's "…or when it is confirmed" (prototype core.js:433, a wider rule) would
            say what is not so. owr-s2-33: the Draft / Sent page says the same — ONE word key for both pages. */}
        <p className="fw-so-withsales-s">{f('owr.withSales.body')}</p>
      </div>
    </Card>
  )
}

/** The whole page of the Draft / Sent order a designer is not on: the record frame with the ONE band and card (the order page draws the same two). */
export function WithSalesPage({ prefix, recordType, threadLabel }: { readonly prefix: string; readonly recordType: 'SalesOrder' | 'PortalOrderRequest'; readonly threadLabel: string }) {
  const f = useFlowWords()
  return (
    <RecordFrame recordType={recordType} personId={null} band={withSalesBandOf(prefix, f)} thread={null} threadLabel={threadLabel}>
      <WithSalesCard />
    </RecordFrame>
  )
}
