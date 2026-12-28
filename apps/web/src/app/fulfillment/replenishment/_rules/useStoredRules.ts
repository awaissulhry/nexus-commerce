'use client'

/** Every stored reorder setting of the business, page by page (GET …/replenishment/rules, 500 a page): Rules and Insights read it. */
import { useCallback, useEffect, useRef, useState } from 'react'
import { getBackendUrl } from '@/lib/backend-url'
import type { StoredRule } from './reorderModel'
import { RULES_API, type StoredRulesRead } from './rulesShared'

const MAX_PAGES = 40

export function useStoredRules(enabled: boolean): StoredRulesRead {
  const [state, setState] = useState<Omit<StoredRulesRead, 'refetch'>>({ data: null, error: null, loading: false, lastFetchedAt: null })
  const [tick, setTick] = useState(0)
  const run = useRef(0)
  useEffect(() => {
    if (!enabled) return
    const id = ++run.current
    setState(x => ({ ...x, loading: true }))
    void (async () => {
      try {
        const map = new Map<string, StoredRule>()
        let cursor: string | null = null
        for (let page = 0; page < MAX_PAGES; page++) {
          const res: Response = await fetch(`${getBackendUrl()}${RULES_API}/rules?limit=500${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`, { cache: 'no-store' })
          if (!res.ok) throw new Error(`HTTP ${res.status}`)
          const body = (await res.json()) as { items?: StoredRule[]; nextCursor?: string | null }
          if (!Array.isArray(body.items)) throw new Error('Nexus answered without a list.')
          for (const r of body.items) map.set(r.productId, r)
          cursor = body.nextCursor ?? null
          if (!cursor) break
        }
        if (id === run.current) setState({ data: map, error: null, loading: false, lastFetchedAt: Date.now() })
      } catch (err) {
        if (id === run.current) setState(x => ({ ...x, loading: false, error: err instanceof Error ? err.message : String(err) }))
      }
    })()
  }, [enabled, tick])
  const refetch = useCallback(() => setTick(t => t + 1), [])
  return { ...state, refetch }
}
