'use client'

/**
 * ISR v2 RE-3 — the ONE place a SKU opens on every Replenishment page: the shared area window host
 * (`fulfillment/_area/window/WindowHost`) on `?sku=<sku>&tab=` (`SKU_WINDOW`). Mounted once in the Replenishment frame
 * (`ReplShell` host slot); pages only link (`windowHref(SKU_WINDOW, …)`) or write the address, and publish their list
 * (`usePublishSkuList`) for "Suggestions · 2 of 47" and ▲ ▼.
 *
 * The old `?drawer=<productId>` (the 12-09 drawer; links from Stock, the palette, the dashboard) is read once: the
 * product's forecast detail names its SKU, the address becomes `?sku=<that SKU>`; an unknown product opens nothing.
 */
import { getBackendUrl } from '@/lib/backend-url'
import { WindowHost, type WindowLookup } from '../../_area/window/WindowHost'
import { SKU_WINDOW } from '../_lib/replParams'
import { legacyDrawerSku } from './skuWindowModel'
import { SkuWindow } from './SkuWindow'

const drawerProduct: WindowLookup = async (_key, productId, signal) => {
  const res = await fetch(`${getBackendUrl()}/api/fulfillment/replenishment/${encodeURIComponent(productId)}/forecast-detail`, { cache: 'no-store', signal })
  const sku = res.ok ? legacyDrawerSku(await res.json().catch(() => null)) : null
  return sku ? { id: sku } : null
}

export function SkuWindowHost() {
  return (
    <WindowHost
      spec={SKU_WINDOW}
      lookup={drawerProduct}
      render={({ id, tab, go, goTab, close }) => <SkuWindow sku={id} tab={tab} onGo={go} onTab={goTab} onClose={close} />}
    />
  )
}
