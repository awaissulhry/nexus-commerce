'use client'

import type { ReactNode } from 'react'
import { customerNameOf } from '../../../../../lib/order-cells/customer-name'
import { CustomerOverrideSlot } from '../../../../_shared/customer-override/slot'
import type { Order } from '../../api'
import type { OrderRecordModel } from '../record-model'

/**
 * Beside the customer's yes to the design, wherever it stands (`children`: its words): "Take back…"; once it was taken back: "Undo". Only for who may; the page's
 * own part does the rest. Long words keep their own lines, and the button stands under them.
 */
export function DesignAnswerDoor({ order, model, children }: { readonly order: Order; readonly model: OrderRecordModel; readonly children?: ReactNode }) {
  const answer = model.flow?.design.answer ?? null
  if (!answer || !model.can.decideForCustomer) return <>{children}</>
  const door = <CustomerOverrideSlot source={{ requestId: answer.requestId }} customer={order.party ? customerNameOf(order.party) : ''} version={answer.version} layout="beside" />
  if (!children) return door
  return (
    <span className="fw-cov-beside">
      <span>{children}</span>
      {door}
    </span>
  )
}
