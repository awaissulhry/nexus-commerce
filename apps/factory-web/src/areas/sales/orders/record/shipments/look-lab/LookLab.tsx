'use client'

import type { ReactElement } from 'react'
import { WithMessages } from '../../../../../../record-panels/i18n'
import type { Order } from '../../../api'
import type { OrderRecordModel } from '../../record-model'
import type { Leg } from '../legs/api'
import type { OrderLegsModel } from '../legs/OrderLegs'
import { receivedOf, whereOf } from '../where'
import { SHIPMENTS_TAB_NS } from '../word'
import { ShipmentsHead } from '../view/ShipmentsHead'
import { ShipmentsSection } from '../view/ShipmentsSection'
import { WhereSection } from '../view/WhereSection'
import '../view/shipments.css'

/**
 * owb-ss-lm1d — the design index's look at the order's Shipments tab WITH warehouse legs (`/design/SCR-owb-ship-tab`): the tab's legs
 * come from their own container, which reads nothing in the design index, so this lab hands the sections a legs model directly — the
 * note under a shipment at our warehouse ("It waits at Milan warehouse for the customer's label." + Send on), the label here, and It
 * arrived at the warehouse as the line's next step. The same sections as the tab; made-up data only.
 */
export interface LookLabModel {
  readonly order: Order
  readonly record: OrderRecordModel
  readonly legs: readonly Leg[]
}

export function LookLab({ model }: { model: LookLabModel }): ReactElement {
  const atWarehouse = new Set(model.legs.filter((leg) => leg.state === 'AT_OUR_WAREHOUSE').map((leg) => leg.shipmentId))
  const legs: OrderLegsModel = { legs: new Map(model.legs.map((leg) => [leg.shipmentId, leg])), atWarehouse, rights: { plan: true, send: true }, onAct: () => undefined, onOpenShipment: () => undefined, onMoved: () => undefined, onLeft: () => undefined }
  const received = receivedOf(model.record.shipmentDeliveries?.value ?? null)
  const where = whereOf(model.order, received, atWarehouse)
  return (
    <WithMessages namespaces={SHIPMENTS_TAB_NS}>
      <div className="fw-pt fw-os">
        <ShipmentsHead order={model.order} model={model.record} where={where} legs={legs} />
        <WhereSection order={model.order} model={model.record} where={where} atWarehouse={atWarehouse} received={received} />
        <ShipmentsSection order={model.order} model={model.record} where={where} legs={legs} />
      </div>
    </WithMessages>
  )
}
