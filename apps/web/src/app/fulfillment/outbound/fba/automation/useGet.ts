'use client'

/**
 * Outbound › FBA automation — one GET, kept with its last good answer (U12; the home page and the pages under it).
 *
 * `status`: the HTTP status of the last answer (null: none). `data` is always the answer for THIS address: another
 * address (another market) starts empty, so a number of one market never shows under another. A `null` address waits:
 * nothing is read until the page knows what to ask (the draft's market).
 */
import { useCallback, useEffect, useRef, useState } from 'react'

import { getBackendUrl } from '@/lib/backend-url'

export interface Read<T> { url: string | null; data: T | null; error: string | null; status: number | null; loading: boolean }

export function useGet<T>(url: string | null, parse: (status: number, body: unknown) => T): Read<T> & { reload: () => void } {
  const [state, setState] = useState<Read<T>>({ url, data: null, error: null, status: null, loading: true })
  const abort = useRef<AbortController | null>(null)
  const parseRef = useRef(parse)
  parseRef.current = parse
  const load = useCallback(async () => {
    abort.current?.abort()
    if (url === null) return
    const controller = new AbortController()
    abort.current = controller
    setState((prev) => (prev.url === url ? { ...prev, loading: true } : { url, data: null, error: null, status: null, loading: true }))
    try {
      let res: Response
      try { res = await fetch(`${getBackendUrl()}${url}`, { cache: 'no-store', signal: controller.signal }) } catch (e) {
        if (controller.signal.aborted) return
        throw new Error(e instanceof Error && e.message ? e.message : 'No answer from the server.')
      }
      const body = await res.json().catch(() => null)
      if (controller.signal.aborted) return
      try {
        const data = parseRef.current(res.status, body)
        setState({ url, data, error: null, status: res.status, loading: false })
      } catch (e) {
        setState((prev) => ({ url, data: prev.url === url ? prev.data : null, error: e instanceof Error ? e.message : String(e), status: res.status, loading: false }))
      }
    } catch (e) {
      if (controller.signal.aborted) return
      setState((prev) => ({ url, data: prev.url === url ? prev.data : null, error: e instanceof Error ? e.message : String(e), status: null, loading: false }))
    }
  }, [url])
  useEffect(() => { void load() }, [load])
  useEffect(() => () => abort.current?.abort(), [])
  // While a new address is read (or none is asked yet), the old answer is not this address's.
  const mine = url !== null && state.url === url
  return { ...state, data: mine ? state.data : null, error: mine ? state.error : null, status: mine ? state.status : null, loading: mine ? state.loading : true, reload: load }
}
