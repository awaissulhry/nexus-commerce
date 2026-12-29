import type { GateInput } from '../../sales/credit/check'

/** What a check of the customer's credit is about when goods leave. */
export const creditOf = (shipment: { readonly id: string; readonly number: string; readonly companyId: string; readonly partyId: string }): GateInput => ({ step: 'SHIPMENT', recordType: 'Shipment', recordId: shipment.id, label: `Shipment ${shipment.number}`, companyId: shipment.companyId, partyIds: [shipment.partyId] })
