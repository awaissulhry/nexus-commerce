'use client'

/** The catalogue search of a SKU picker (GET /api/products?search=), 250 ms after the last key; each opening starts empty. */
import { useEffect, useState } from 'react'

import type { MediaChoice } from '@/design-system/lib/media-choice'
import { getBackendUrl } from '@/lib/backend-url'

import { productChoices, productSearchUrl } from '../fbaShipments'

export interface SkuSearch {
  query: string
  onQuery: (query: string) => void
  choices: MediaChoice[]
  loading: boolean
  error: string | null
  /** What the empty list says: nothing was searched before two letters. */
  emptyText: string | undefined
}

export function useSkuSearch(open: boolean): SkuSearch {
  const [query, onQuery] = useState('')
  const [choices, setChoices] = useState<MediaChoice[]>([])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => { if (open) { onQuery(''); setChoices([]); setError(null) } }, [open])
  useEffect(() => {
    if (!open) return
    const q = query.trim()
    if (q.length < 2) { setChoices([]); setLoading(false); return }
    const ctrl = new AbortController()
    setLoading(true); setError(null)
    const t = setTimeout(() => {
      fetch(`${getBackendUrl()}${productSearchUrl(q)}`, { signal: ctrl.signal })
        .then(async (res) => {
          const body = await res.json().catch(() => null)
          if (!res.ok) throw new Error(`The search did not answer (HTTP ${res.status})`)
          setChoices(productChoices(body))
        })
        .catch((e: unknown) => { if (!ctrl.signal.aborted) setError(e instanceof Error ? e.message : String(e)) })
        .finally(() => { if (!ctrl.signal.aborted) setLoading(false) })
    }, 250)
    return () => { ctrl.abort(); clearTimeout(t) }
  }, [open, query])
  return { query, onQuery, choices, loading, error, emptyText: query.trim().length < 2 ? 'Type at least 2 letters of a SKU or a name' : undefined }
}
