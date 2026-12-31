'use client'

import { useMemo, useState, type ReactElement, type ReactNode } from 'react'
import { ShipmentWindow } from '../../../../../warehouse/shipments/window/ShipmentWindow'
import { LeavesNow } from '../../../../../warehouse/leaving/LeavesNow'
import type { AtWarehouse } from '../where'
import type { Leg } from './api'
import { LegActWindow } from './LegActWindow'
import { atWarehouseIds, legByShipment, shipRightsOf, type LegAct, type ShipRights } from './model'
import { useOfficeApiIfAny, useOfficeSessionIfAny, useOrderLegs } from './use-legs'

/** What the order's Shipments tab draws of the legs: each shipment's leg, the "At our warehouse" part, the reader's two rights. */
export interface OrderLegsModel {
  readonly legs: ReadonlyMap<string, Leg>
  /** The shipments at our warehouse now; null while not read (the bar then draws as before). */
  readonly atWarehouse: AtWarehouse | null
  readonly rights: ShipRights
  /** Does the leg's act on a shipment ("It arrived at the warehouse" · "Send on to the customer"): at once (owr-s3-5), a window only when refused or warned. */
  readonly onAct: (shipmentId: string, act: LegAct) => void
  /**
   * owr-s3-5 step 2 (plan.md § 1 "the design's shipment window as a second door"): opens the shipment window on a shipment — `shipAtOnce`:
   * the row's Ship it (the window shows only when refused or warned); `onMarkDelivered`: the tab's own Mark delivered door.
   */
  readonly onOpenShipment: (shipmentId: string, options?: ShipmentWindowOpen) => void
  /** "It left", the same press as on the page Shipping: its questions, its message with Undo. */
  readonly onLeft: (shipmentId: string, onChanged?: () => void) => void
  /** What a leg may do moved without the order's shipments (a package was asked for, or refused): read them again. */
  readonly onMoved: () => void
}

export interface ShipmentWindowOpen {
  /** owr-s3-10b: the row's Mark delivered — one press (the window shows only when refused). */
  readonly deliverAtOnce?: boolean
  readonly onChanged?: () => void
  readonly onMarkDelivered?: () => void
}

const NO_RIGHTS: ShipRights = Object.freeze({ plan: false, send: false })

/**
 * owb-ss3 step 3.2 — the order Shipments tab's leg container (the tab's layout is a view: it fetches nothing, so it hands its sections
 * to this part): reads the order's legs (`GET /shipping/warehouse-legs?salesOrderId=`, again when the order's shipments change and
 * after an act), the reader's two rights (plan · pack and send), and mounts the leg's window while one is open. Drawn without the
 * office session (the design index, the render tests): nothing is read and the sections draw as before.
 */
export function OrderLegs({ orderId, stamp, children }: { orderId: string; stamp: string; children: (model: OrderLegsModel) => ReactNode }): ReactElement {
  const session = useOfficeSessionIfAny()
  const api = useOfficeApiIfAny(session)
  const permissions = session?.permissions ?? null
  const rights = useMemo(() => (permissions ? shipRightsOf(permissions) : NO_RIGHTS), [permissions])
  const read = useOrderLegs(api, orderId, stamp)
  const [open, setOpen] = useState<{ readonly shipmentId: string; readonly act: LegAct } | null>(null)
  const [left, setLeft] = useState<{ readonly shipmentId: string; readonly turn: number; readonly onChanged?: () => void } | null>(null)
  const [win, setWin] = useState<(ShipmentWindowOpen & { readonly shipmentId: string }) | null>(null)
  const model: OrderLegsModel = {
    legs: legByShipment(read.legs),
    atWarehouse: read.legs ? atWarehouseIds(read.legs) : null,
    rights,
    onAct: (shipmentId, act) => setOpen({ shipmentId, act }),
    onOpenShipment: (shipmentId, options = {}) => setWin({ shipmentId, ...options }),
    onLeft: (shipmentId, onChanged) => setLeft((now) => ({ shipmentId, turn: (now?.turn ?? 0) + 1, ...(onChanged ? { onChanged } : {}) })),
    onMoved: read.reload,
  }
  return (
    <>
      {children(model)}
      {left && session ? (
        <LeavesNow
          key={left.turn}
          shipmentId={left.shipmentId}
          onDone={() => {
            read.reload()
            left.onChanged?.()
          }}
        />
      ) : null}
      {win && session ? (
        <ShipmentWindow
          open
          shipmentId={win.shipmentId}
          deliverAtOnce={win.deliverAtOnce === true}
          onClose={() => setWin(null)}
          onChanged={() => {
            read.reload()
            win.onChanged?.()
          }}
          {...(win.onMarkDelivered ? { onMarkDelivered: win.onMarkDelivered } : {})}
        />
      ) : null}
      {open && session ? <LegActWindow open act={open.act} salesOrderId={orderId} shipmentId={open.shipmentId} sawPayment /* owr-s3-5: the row's note said it first */ onClose={() => setOpen(null)} onDone={read.reload} /> : null}
    </>
  )
}
