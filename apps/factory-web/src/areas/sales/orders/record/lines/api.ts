import { z } from 'zod'
import { newIdempotencyKey, type ApiClient } from '../../../../../lib/api/client'
import type { LineLayout } from '../../../../../lib/order-draft/schema'

/** Session 2 PR 4 — the Lines grid's columns kept on the order (null: as they start). */
export const saveOfficeLayout = (api: ApiClient, orderId: string, lineLayout: LineLayout | null) => api.request('PUT', `/sales/orders/${encodeURIComponent(orderId)}/line-layout`, { body: { lineLayout }, schema: z.object({}).passthrough(), idempotencyKey: newIdempotencyKey() })
