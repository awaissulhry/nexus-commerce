'use client'

import { PrintStartWindow, type PrintStartWindowProps } from '../print/PrintStartWindow'
import { ShipWholeOrderWindow } from '../shipments/ShipWholeOrderWindow'
import { WarehouseLegWindow } from '../shipments/WarehouseLegWindow'
import { ShipmentWindow } from '../../../../warehouse/shipments/window/ShipmentWindow' // owr-buildc-f5 (row 12)
import type { BandActKind } from '../../model'

/**
 * owb-of5 step 1 (L10: other sessions' windows sit in S2's pages ONLY through the base's stubs) — the windows the band's ONE act
 * opens, mounted once for the order page: Print and start the work… (S3 owb-ss4), Ship… (S3 owb-ss3) and the warehouse leg's It
 * arrived / Send on (S3 owb-ss3). S2 opens them; S3 fills them (a stub draws nothing until then). Never another session's internals.
 * owr-buildc-f5 (row 12; P ship.js:120 `deliver`): "The carrier says: delivered" — the shipment window's Mark delivered at once on the
 * band's shipment (the Shipments row's own one press: no new write path); the window shows only when refused or a stop asks why.
 */
export function OrderActWindows({ open, onClose, companyId, orderId, onPrintStarted, onDone, deliver = null }: { readonly open: BandActKind | null; readonly onClose: () => void; readonly companyId: string; readonly orderId: string; /* owr-s3-fin2 (row 48) */ readonly onPrintStarted?: PrintStartWindowProps['onStarted']; /** owr-gh-s2-order-reads (glitch hunt F1, F4): a leg act went through or a draft shipment was made — the page reads itself again. */ readonly onDone?: () => void; /** owr-buildc-f5 (row 12): the shipment the band delivers, the page's read again, the Shipments tab's window that asks why. */ readonly deliver?: { readonly shipmentId: string; readonly onChanged?: () => void; readonly onMarkDelivered?: () => void } | null }) {
  return (
    <>
      {deliver ? <ShipmentWindow open={open === 'deliver'} shipmentId={deliver.shipmentId} deliverAtOnce onClose={onClose} {...(deliver.onChanged ? { onChanged: deliver.onChanged } : {})} {...(deliver.onMarkDelivered ? { onMarkDelivered: deliver.onMarkDelivered } : {})} /> : null}
      <PrintStartWindow open={open === 'printStart'} onClose={onClose} companyId={companyId} orderId={orderId} onStarted={onPrintStarted} {...(onDone ? { onChanged: onDone } : {})} />
      <ShipWholeOrderWindow open={open === 'ship'} onClose={onClose} companyId={companyId} orderId={orderId} {...(onDone ? { onMade: onDone } : {})} />
      <WarehouseLegWindow open={open === 'arrived' || open === 'sendOn'} onClose={onClose} companyId={companyId} orderId={orderId} act={open === 'arrived' ? 'ARRIVED' : 'SEND_ON'} {...(onDone ? { onDone } : {})} />
    </>
  )
}
