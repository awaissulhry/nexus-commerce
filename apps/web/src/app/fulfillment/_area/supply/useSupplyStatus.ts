'use client'

/**
 * FBA v3 FW-2 — the supply status of ONE SKU (GET /api/fulfillment/supply/:productId, FB-3), for a window's M card
 * (boards X04, X06, X10, X13). Read again on `supply.status_changed` for this SKU (FB-5), every minute while the tab is
 * visible, and when the tab comes back.
 *
 *   status        the last good answer (kept when a later read fails)
 *   loading       the first read is under way
 *   notJudged     the server has no status for it (404: not judged yet, or not in this business) — not an error
 *   fbaUnread     Amazon's numbers could not be read: a status with no FBA lane then says so, never "not sold on FBA"
 *   error         a failed read's words ("HTTP 503"), null when the last read worked
 *
 * Read only: nothing here writes, and never an Amazon FBA quantity.
 */
import type { SupplyStatus } from '@nexus/shared/supply-status'
import { usePolledList } from '@/lib/sync/use-polled-list'
import { statusUrl } from './supplyStoryModel'
import { useSupplyStatusChanged, type SupplyStream } from './useSupplyLive'

export interface SupplyStatusRead {
  status: SupplyStatus | null
  loading: boolean
  notJudged: boolean
  fbaUnread: boolean
  error: string | null
  updatedAt: number | null
  refresh: () => void
}

/** GET /api/fulfillment/supply/:productId's answer. */
export interface SupplyStatusAnswer { status: SupplyStatus; fbaRead?: unknown; warnings?: ReadonlyArray<{ source: string }>; generatedAt?: string }

/** The server leaves every FBA lane out when Amazon's numbers could not be read, and names that source in `warnings`. */
export const fbaUnreadOf = (answer: { warnings?: ReadonlyArray<{ source: string }> } | null | undefined): boolean =>
  !!answer?.warnings?.some((w) => w.source === 'fba')

/** The answer's status when it is this SKU's (a window that moved on to the next SKU shows nothing stale). */
export function statusOf(answer: SupplyStatusAnswer | null | undefined, productId: string | null | undefined): SupplyStatus | null {
  const status = answer?.status
  return status && status.productId === productId ? status : null
}

/** A 404 is "not judged", not a failed read. */
export const isNotJudged = (error: string | null) => /\b404\b/.test(error ?? '')

export function useSupplyStatus(productId: string | null | undefined, opts: { enabled?: boolean; stream?: SupplyStream } = {}): SupplyStatusRead {
  const on = (opts.enabled ?? true) && !!productId
  // The read answers { status, fbaRead, warnings, generatedAt } (supply-status.service getSupplyStatus).
  const read = usePolledList<SupplyStatusAnswer>({ url: on ? statusUrl(productId!) : null, intervalMs: 60_000 })
  useSupplyStatusChanged({ enabled: on, productId, stream: opts.stream, onEvent: read.refetch })
  const notJudged = isNotJudged(read.error)
  // A status from another SKU (the window moved to the next product) is not shown while the new one is read.
  const status = statusOf(read.data, productId)
  return {
    status: notJudged ? null : status,
    loading: on && !status && !read.error,
    notJudged,
    fbaUnread: fbaUnreadOf(read.data),
    error: notJudged ? null : read.error,
    updatedAt: read.lastFetchedAt,
    refresh: read.refetch,
  }
}
