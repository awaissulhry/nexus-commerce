'use client'

import { useEffect, useState } from 'react'
import { z } from 'zod'
import type { ApiClient } from '../../../../../lib/api/client'

/**
 * owr-s2-7 step 1 (R3 § 1 A, § 5h; S3's owr-s3-1: GET /sales/orders/:orderId/deliver-to, orders.view) — "Deliver directly to …": the ONE
 * read of the brand's book the factory has — the delivery name and address the brand put on THIS order (its OrderDeliverTo copy);
 * never the brand's customer, its contacts or its money. Read with the order and again when it is read again; none or a refusal: no row.
 */
const deliverToSchema = z.object({
  deliverTo: z
    .object({ name: z.string(), lines: z.string().nullable().catch(null), postcode: z.string().nullable().catch(null), city: z.string().nullable().catch(null), country: z.string().nullable().catch(null), line: z.string() })
    .passthrough()
    .nullable(),
})

/** What the Linked records row draws: the name and the one delivery line. */
export interface DeliverToView {
  readonly name: string
  readonly line: string
}

export const fetchDeliverTo = (api: ApiClient, orderId: string, signal?: AbortSignal) => api.get(`/sales/orders/${encodeURIComponent(orderId)}/deliver-to`, { schema: deliverToSchema, signal })

/** The row's words from the read (null: no copy on the order). */
export const deliverToViewOf = (read: z.infer<typeof deliverToSchema> | null): DeliverToView | null => (read?.deliverTo ? { name: read.deliverTo.name, line: read.deliverTo.line } : null)

export function useDeliverTo(api: ApiClient, order: { readonly id: string; readonly version: number } | null, enabled: boolean): DeliverToView | null {
  const [view, setView] = useState<DeliverToView | null>(null)
  const orderId = order?.id ?? null
  const version = order?.version ?? 0
  useEffect(() => {
    if (!orderId || !enabled) {
      setView(null)
      return
    }
    const abort = new AbortController()
    fetchDeliverTo(api, orderId, abort.signal)
      .then((read) => setView(deliverToViewOf(read)))
      .catch(() => setView(null))
    return () => abort.abort()
  }, [api, orderId, version, enabled])
  return view
}
