'use client'

/**
 * ISR v2 ST-1 — the frame of every rebuilt Stock page (boards S00, S00P): the shared fulfillment frame
 * (`fulfillment/_area/AreaShell`) on the Stock route table, with the menu badges from one read (SK-2b). Stock has no
 * flow, so no pipeline strip: the Overview draws its own tiles.
 *
 * Pages hand their header to the frame with `<StockFrame title subtitle actions kind crumb>` (the shared `AreaPage`).
 *
 * While the build runs, an old Stock page (not in `STOCK_FRAMED`) is drawn as it was, with its own header and sub-nav:
 * the frame stays off there, so no page gets two headers. ST-18 removes that switch.
 */
import type { ReactNode } from 'react'
import { usePathname } from 'next/navigation'
import { useAuth } from '@/lib/auth/AuthProvider'
import { withoutWorkspace } from '@/lib/workspaces/paths'
import { AreaPage, AreaShell } from '../../_area/AreaShell'
import { STOCK_AREA, STOCK_ROOT, stockFramed } from '../_lib/stockRoutes'
import { ProductWindowHost } from '../_window/ProductWindowHost'
import { useStockNavCounts } from './useStockNavCounts'

/** A page's header and room, handed to the Stock frame (the shared `AreaPage`). */
export const StockFrame = AreaPage

function FramedStock({ children }: { children?: ReactNode }) {
  const { status } = useAuth()
  const counts = useStockNavCounts(status === 'authed')
  return <AreaShell area={STOCK_AREA} counts={counts} host={<ProductWindowHost />}>{children}</AreaShell>
}

export function StockShell({ children }: { children?: ReactNode }) {
  const path = withoutWorkspace(usePathname() ?? STOCK_ROOT)
  if (!stockFramed(path)) return <>{children}</>
  return <FramedStock>{children}</FramedStock>
}
