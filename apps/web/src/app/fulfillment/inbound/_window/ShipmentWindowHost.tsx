'use client'

/**
 * ISR v2 IN-5 — the ONE place the shipment window opens on every Inbound page: the shared area window host
 * (`fulfillment/_area/window/WindowHost`) on `?shipment=<id>&tab=` (`SHIPMENT_WINDOW`). Mounted once in InboundShell as
 * the AreaShell `host`; pages only link or write the address. The PO page's old `?shipmentId=` becomes `?shipment=`.
 */
import { WindowHost } from '../../_area/window/WindowHost'
import { SHIPMENT_WINDOW } from '../_lib/inboundParams'
import { ShipmentWindow } from './ShipmentWindow'

export function ShipmentWindowHost() {
  return (
    <WindowHost
      spec={SHIPMENT_WINDOW}
      render={({ id, tab, go, goTab, close }) => (
        <ShipmentWindow shipmentId={id} tab={tab} onGo={go} onTab={goTab} onClose={close} />
      )}
    />
  )
}
