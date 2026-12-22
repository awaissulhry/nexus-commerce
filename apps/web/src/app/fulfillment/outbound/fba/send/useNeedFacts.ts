'use client'

/**
 * The need behind a draft's SKUs (easy send): the forecast numbers of From and the market, read once per draft, From and
 * market (GET /api/fulfillment/replenishment/fba). The list shows "Need 25", and a SKU added in the window comes in with it.
 */
import { useCallback, useEffect, useRef, useState } from 'react'

import type { FbaPlanView } from '@nexus/shared/fba-send'
import type { FbaSendSettings } from '@nexus/shared/fba-send-qty'

import { getBackendUrl } from '@/lib/backend-url'

import { readSkuAnswer, type FbaSkuRow } from '../views/skus/skusModel'
import { factsUrl } from './sendQuantitiesModel'

export interface NeedFacts {
  rows: Map<string, FbaSkuRow>
  settings: FbaSendSettings
  /** This draft's units as the server counted them (they are in its open-draft numbers). */
  saved: Map<string, number>
  fbaStockAt: string | null
}
export interface NeedRead { facts: NeedFacts | null; error: string | null; again: () => void }

export function useNeedFacts(plan: FbaPlanView | null, from: string | null, market: string | null): NeedRead {
  const planId = plan?.id ?? null
  const linesRef = useRef(plan?.lines ?? [])
  linesRef.current = plan?.lines ?? []
  const [facts, setFacts] = useState<NeedFacts | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [tick, setTick] = useState(0)
  useEffect(() => {
    setFacts(null); setError(null)
    if (!planId || !from || !market) return
    const ac = new AbortController()
    fetch(`${getBackendUrl()}${factsUrl(from, market)}`, { cache: 'no-store', signal: ac.signal })
      .then(async (res) => {
        const body = await res.json().catch(() => null)
        const read = readSkuAnswer(res.status, body)
        if (!read.ok) { setError(read.message); return }
        const sync = body && typeof body === 'object' ? (body as { fbaSync?: { lastRunAt?: unknown } }).fbaSync : undefined
        setFacts({
          rows: new Map(read.answer.rows.map((r) => [r.productId, r])),
          settings: read.answer.settings,
          saved: new Map(linesRef.current.map((l) => [l.productId, l.quantity])),
          fbaStockAt: typeof sync?.lastRunAt === 'string' ? sync.lastRunAt : null,
        })
      })
      .catch((e: unknown) => { if (!ac.signal.aborted) setError(e instanceof Error ? e.message : String(e)) })
    return () => ac.abort()
  }, [planId, from, market, tick])
  const again = useCallback(() => setTick((t) => t + 1), [])
  return { facts, error, again }
}
