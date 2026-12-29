'use client'

import { customerNameOf } from '../../../../../lib/order-cells/customer-name'
import { CustomerOverrideSlot } from '../../../../_shared/customer-override/slot'
import type { Order } from '../../api'
import type { OrderRecordModel } from '../record-model'

/** Beside the customer's yes to the design, wherever it stands: "Take back…"; once it was taken back: "Undo". Only for who may; the page's own part does the rest. */
export function DesignAnswerDoor({ order, model }: { readonly order: Order; readonly model: OrderRecordModel }) {
  const answer = model.flow?.design.answer ?? null
  if (!answer || !model.can.decideForCustomer) return null
  return <CustomerOverrideSlot source={{ requestId: answer.requestId }} customer={order.party ? customerNameOf(order.party) : ''} version={answer.version} layout="beside" />
}
