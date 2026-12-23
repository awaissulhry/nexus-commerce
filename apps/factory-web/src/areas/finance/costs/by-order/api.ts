import type { ApiClient } from '../../../../lib/api/client'
import { orderMarginSchema, type CostLineKind, type OrderMargin } from '../../margins/api'

/** A cost added by hand, taken off, and the order's own goal: each answers the order as it stands after. `reason` is kept in the history. */
const path = (orderId: string) => `/costing/margins/orders/${encodeURIComponent(orderId)}`

export const addCost = (api: ApiClient, orderId: string, body: { readonly kind: CostLineKind; readonly amount: number; readonly reason: string }, idempotencyKey: string): Promise<OrderMargin> => api.post(`${path(orderId)}/cost-lines`, { body, schema: orderMarginSchema, idempotencyKey })
export const takeCostOff = (api: ApiClient, orderId: string, lineId: string, reason: string, idempotencyKey: string): Promise<OrderMargin> => api.post(`${path(orderId)}/cost-lines/${encodeURIComponent(lineId)}/remove`, { body: { reason }, schema: orderMarginSchema, idempotencyKey })
export const setGoal = (api: ApiClient, orderId: string, targetPct: string | null, reason: string, idempotencyKey: string): Promise<OrderMargin> => api.request('PUT', `${path(orderId)}/target`, { body: { targetPct, reason }, schema: orderMarginSchema, idempotencyKey })
