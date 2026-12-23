import { ORDERS_VIEW, ORDERS_VIEW_OWN } from '@nexus/factory-domain/sales/orders/permissions'
import { QUOTES_VIEW } from '@nexus/factory-domain/sales/quotes/permissions'
import { SALES_INQUIRIES_VIEW } from '@nexus/factory-domain/sales/inquiries/permissions'
import { WORKORDERS_VIEW } from '@nexus/factory-domain/production/work-orders/permissions'
import type { PictureSource } from './model'

/** The rights one of which each office picture read takes (the API's manifests). The portal's and the floor's reads have their own walls. */
export const PICTURE_RIGHTS: Readonly<Partial<Record<PictureSource, readonly string[]>>> = Object.freeze({
  order: [ORDERS_VIEW, ORDERS_VIEW_OWN],
  portalOrder: [ORDERS_VIEW, ORDERS_VIEW_OWN],
  quote: [QUOTES_VIEW],
  request: [SALES_INQUIRIES_VIEW],
  workorder: [WORKORDERS_VIEW],
})

/** May this person ask for these pictures? Who may not gets the plain sign at once, and nothing is asked. No office person: their own walls decide. */
export function mayAskPictures(source: PictureSource, permissions: readonly string[] | null): boolean {
  const rights = PICTURE_RIGHTS[source]
  return permissions === null || !rights || rights.some((right) => permissions.includes(right))
}
