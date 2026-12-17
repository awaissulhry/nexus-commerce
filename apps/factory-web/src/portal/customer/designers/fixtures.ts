import type { DesignerShare, DesignerShares } from './api'

/** N22 (session 6) — made-up shares for the design cases and the tests: invented people, no real order. */

export const ORDER_13 = { recordType: 'SalesOrder', recordId: '00000000-0000-4000-8000-000000000d13', yourNumber: 13, subject: 'Race suits 2027', customerRef: 'PO-ALPHA-13' } as const
export const REQUEST_1 = { recordType: 'PortalOrderRequest', recordId: '00000000-0000-4000-8000-000000000d01', yourNumber: null, subject: 'Rain covers', customerRef: null } as const

export function share(n: number, over: Partial<DesignerShare> = {}): DesignerShare {
  return {
    id: `00000000-0000-4000-8000-0000000005${String(n).padStart(2, '0')}`,
    version: 1,
    what: 'ADDRESS',
    order: null,
    sharedAt: '2026-12-17T09:00:00.000Z',
    sharedByName: 'Anna Esempio',
    endedAt: null,
    endedByName: null,
    ...over,
  }
}

export const sharesOf = (over: Partial<DesignerShares> = {}): DesignerShares => ({ mayManage: true, always: [], onOrder: [], history: [], ...over })

/** Addresses shared always, prices shared on one order, the customers' details shared once and stopped. */
export const SHARED: DesignerShares = (() => {
  const always = share(1)
  const prices = share(2, { what: 'PRICE', order: ORDER_13 })
  const stopped = share(3, { what: 'END_CUSTOMER', order: REQUEST_1, sharedAt: '2026-12-10T09:00:00.000Z', endedAt: '2026-12-12T09:00:00.000Z', endedByName: 'Anna Esempio' })
  return sharesOf({ always: [always], history: [always, prices, stopped] })
})()
