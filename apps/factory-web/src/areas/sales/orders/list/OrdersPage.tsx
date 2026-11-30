'use client'

import { OfficeSheetPage } from './office-sheet/OfficeSheetPage'

/** `/w/<company>/sales/orders` (SCR-038). owb-of3: the ONE orders sheet part on of1's read (office-sheet/). owb-of-wf2 (walk fix W3):
 *  the design's two views only — the Sheet and the List (`?view=list`); Board and By promise week went from this page. */
export function OrdersPage() {
  return <OfficeSheetPage />
}
