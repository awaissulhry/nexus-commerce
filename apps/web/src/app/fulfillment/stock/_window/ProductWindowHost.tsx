'use client'

/**
 * ISR v2 ST-4 — the ONE place the Stock product window opens, on every Stock page: the shared area window host
 * (`fulfillment/_area/window/WindowHost`) on `?product=<sku>&tab=` (PRODUCT_WINDOW). Mounted once in StockShell
 * (AreaShell's `host` slot); pages only link (`windowHref`) or write the address. Closing drops the keys; the DS
 * DetailModal gives the focus back to what opened it (the row).
 */
import { ToastProvider } from '@/design-system/components/Toast'
import { WindowHost } from '../../_area/window/WindowHost'
import { PRODUCT_WINDOW } from '../_lib/stockParams'
import { ProductWindow } from './ProductWindow'

export function ProductWindowHost() {
  return (
    <WindowHost
      spec={PRODUCT_WINDOW}
      render={({ id, tab, go, goTab, close }) => (
        // Its own toasts: the host sits in the shell, outside each page's ToastProvider.
        <ToastProvider><ProductWindow sku={id} tab={tab} onGo={go} onTab={goTab} onClose={close} /></ToastProvider>
      )}
    />
  )
}
