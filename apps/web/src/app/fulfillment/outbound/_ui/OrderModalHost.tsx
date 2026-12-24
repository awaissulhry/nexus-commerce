'use client'

/**
 * Outbound v2 (P1 §2e) — the ONE place an order opens on every Outbound page: the shared area window host
 * (`fulfillment/_area/window/WindowHost`) on `?order=<orderId>&parcel=<shipmentId>`. Mounted once in OutboundShell;
 * pages only link (`orderHref`) or write (`withOrder`) the address.
 *
 * It shows the one order window of the app (`orders/_window/OrderWindow`); `&section=` names its tab (the old names too), J / K move
 * `?order=` on.
 * Old addresses still open the right order: `?drawer=<orderId>` becomes `?order=`; `?id=<shipmentId>` (the dead link of the
 * order page) is read once to find its order, then becomes `?order=<its order>&parcel=<it>`.
 */
import { getBackendUrl } from '@/lib/backend-url'
import { WindowHost, type WindowLookup } from '../../_area/window/WindowHost'
import { forgetSteps } from '../../../orders/_window/orderDoor'
import { OrderWindow } from '../../../orders/_window/OrderWindow'
import { orderTabOf } from '../../../orders/_window/orderTabs'
import { ORDER_WINDOW } from '../_lib/orderParam'

/** `?id=<shipmentId>`: the shipment's order, opened on that parcel; a shipment with no order (or none at all) opens nothing. */
const shipmentOrder: WindowLookup = async (_key, shipmentId, signal) => {
  const res = await fetch(`${getBackendUrl()}/api/fulfillment/shipments/${encodeURIComponent(shipmentId)}`, { cache: 'no-store', signal })
  const body = res.ok ? ((await res.json()) as { orderId?: string | null }) : null
  return body?.orderId ? { id: body.orderId, extras: { parcel: shipmentId } } : null
}

export function OrderModalHost() {
  return (
    <WindowHost
      spec={ORDER_WINDOW}
      lookup={shipmentOrder}
      render={({ id, extras, tab, go, goTab, close }) => (
        <OrderWindow orderId={id} tab={orderTabOf(tab, extras.parcel)} onGo={go} onTab={goTab} onClose={() => { forgetSteps(); close() }} />
      )}
    />
  )
}
