'use client'

/**
 * ISR v2 IN-5 — the ONE place the shipment window opens on every Inbound page: the shared area window host
 * (`fulfillment/_area/window/WindowHost`) on `?shipment=<id>&tab=` (`SHIPMENT_WINDOW`). Mounted once in InboundShell as
 * the AreaShell `host`; pages only link or write the address. The PO page's old `?shipmentId=` becomes `?shipment=`.
 */
import { usePathname } from 'next/navigation'
import { WindowHost } from '../../_area/window/WindowHost'
import { RECEIVE_PATH, SHIPMENT_WINDOW } from '../_lib/inboundParams'
import { INBOUND_ROOT } from '../_lib/inboundRoutes'
import { ShipmentWindow } from './ShipmentWindow'

const QC_PATH = `${INBOUND_ROOT}/qc`

export function ShipmentWindowHost() {
  // The Receive desk (IN-7) uses `?shipment=` for the shipment it counts, not for this window: no window opens there.
  const path = usePathname() ?? ''
  if (path === RECEIVE_PATH || path.endsWith(RECEIVE_PATH)) return null
  // Quality check mounts this same window itself, on a row's line (IN-12 `_qc/RowWindow`): one window, never two.
  if (path.endsWith(QC_PATH)) return null
  return (
    <WindowHost
      spec={SHIPMENT_WINDOW}
      render={({ id, tab, go, goTab, close }) => (
        <ShipmentWindow shipmentId={id} tab={tab} onGo={go} onTab={goTab} onClose={close} />
      )}
    />
  )
}
