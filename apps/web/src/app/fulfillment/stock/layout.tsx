import type { ReactNode } from 'react'
import { StockShell } from './_shell/StockShell'

/**
 * Every /fulfillment/stock page sits in the Stock frame (ISR v2 ST-1, board S00): the DS AreaFrame with the area's band
 * (the menu button right before the page title). Pages hand their header to the frame with `StockFrame`. Old pages not
 * yet rebuilt keep their own header until their unit replaces them (`STOCK_FRAMED`).
 */
export default function StockLayout({ children }: { children: ReactNode }) {
  return <StockShell>{children}</StockShell>
}
