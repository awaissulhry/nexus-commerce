import { defineDesignScreen } from '../../../../../../lib/design/design-screen'
import type { Order } from '../../../api'
import { designScreen as orderScreen } from '../../fixtures'
import type { OrderRecordModel } from '../../record-model'
import type { Leg } from '../legs/api'
import { LookLab, type LookLabModel } from './LookLab'

/**
 * owb-ss-lm1d — the order's Shipments tab with warehouse legs in the design index (`/design/SCR-owb-ship-tab`): the split order (SCR-039
 * os-split) whose shipped shipment went to our warehouse first — waiting there for the customer's label, its label here, still on its
 * way. Made-up data only.
 */
const record = (orderScreen.cases.find((entry) => entry.id === 'os-split')!.model as { readonly record: OrderRecordModel }).record
const order = (record.order as { status: 'ready'; value: Order }).value
const shipped = order.chain.shipments.find((row) => row.status === 'SHIPPED')!
const leg = (over: Partial<Leg>): Leg => ({ shipmentId: shipped.id, version: 3, warehouse: { siteId: 'wh-1', name: 'Milan warehouse', city: 'Milan' }, state: 'AT_OUR_WAREHOUSE', arrivedAt: '2026-11-14T09:00:00.000Z', forwardedAt: null, forwardedWithoutLabel: false, label: null, may: { arrived: true, sendOn: true, label: true }, paymentDue: false, ...over })
const base: LookLabModel = { order, record, legs: [leg({})] }

export const designScreen = defineDesignScreen<LookLabModel>({
  screen: 'SCR-owb-ship-tab',
  title: 'Order › Shipments with our warehouse — the note under the line, Send on, It arrived (owb-ss-lm1d)',
  view: LookLab,
  cases: [
    { id: 'waits', label: 'At our warehouse, waiting for the customer’s label', model: base, note: 'ship.js: "It waits at Milan warehouse for the customer’s label." + Send on to the customer.' },
    { id: 'label', label: 'At our warehouse, the label is here', model: { ...base, legs: [leg({ label: { sentAt: '2026-11-15T09:00:00.000Z', byCustomer: true, fileId: 'file-1' } })] }, note: 'Send on is the primary.' },
    // owr-s3-5 (R6 B3): the payment that is due is said BEFORE Send on (the legs read's paymentDue, owr-s3-4).
    { id: 'payment-due', label: 'At our warehouse, a payment that is due is still open', model: { ...base, legs: [leg({ paymentDue: true })] }, note: 'A yellow line under the note before the press; Send on goes on and the history keeps it.' },
    { id: 'on-the-way', label: 'On its way to our warehouse', model: { ...base, legs: [leg({ state: 'ON_THE_WAY', arrivedAt: null })] }, note: 'The line’s next step: It arrived at the warehouse.' },
  ],
})
