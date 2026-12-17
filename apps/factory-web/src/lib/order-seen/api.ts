import { z } from 'zod'
import type { ApiClient } from '../api/client'

/**
 * N15 "Not read" (owner round 2026-12-17, Session 3 PR 2; contract pr2-page-contract.md § 9.3) — the marks a person sets for themselves:
 * opening an order (or a Draft / Sent order) says it is seen, "Mark as not read" takes it back, the lists do it for up to 100 rows at
 * once. Nobody else's bold changes; the office's preview of the portal marks nothing. No live event: the page updates its own row and
 * reads again.
 */

/** The most rows one mark takes (the server's SEEN_MANY_MAX). */
export const MARK_MANY_MAX = 100

export type MarkDoor = 'office' | 'portal'
export type MarkKind = 'ORDER' | 'REQUEST'

const marked = z.object({ marked: z.number() })
const ONE: Readonly<Record<MarkDoor, Readonly<Record<MarkKind, string>>>> = {
  office: { ORDER: '/sales/orders', REQUEST: '/sales/order-requests' },
  portal: { ORDER: '/portal/sales-orders', REQUEST: '/portal/order-requests' },
}

/** One order seen, or not read again. */
export const markOrder = (api: ApiClient, door: MarkDoor, kind: MarkKind, id: string, unread: boolean): Promise<{ marked: number }> =>
  api.post(`${ONE[door][kind]}/${encodeURIComponent(id)}/${unread ? 'unread' : 'seen'}`, { schema: marked })

/** The chosen rows of a list (orders and Draft / Sent orders mixed; at most 100). */
export const markOrders = (api: ApiClient, door: MarkDoor, ids: readonly string[], unread: boolean): Promise<{ marked: number }> =>
  api.post(`${ONE[door].ORDER}/${unread ? 'unread-many' : 'seen-many'}`, { body: { ids: ids.slice(0, MARK_MANY_MAX) }, schema: marked })
