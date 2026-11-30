'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import type { ApiClient } from '../../../../lib/api/client'
import { readProblem } from '../../changes/model'
import { readHistory } from './api'
import type { HistoryActions, HistoryModel, ProductHistoryView } from './history-model'
import type { Read } from './model'

/**
 * owr-s4-14b item 14 (SP-22 / SP-23; design prod.js:114-131) — the container of "What changed": it reads the product's history
 * (GET /product/styles/:id/history, product.styles.view) while Versions & changes shows, again when a revision moves or the record
 * is read again (`loadKey`); kept on screen while it is read again. A failure says why in Products › Changes' words.
 */
export function useHistory({ api, styleId, enabled, loadKey }: { api: ApiClient; styleId: string | null; enabled: boolean; loadKey: string | null }): { model: HistoryModel; actions: HistoryActions; reload: () => void } {
  const [part, setPart] = useState<Read<ProductHistoryView>>({ status: 'idle' })
  const seq = useRef(0)

  const load = useCallback(() => {
    if (!styleId) return
    const mine = ++seq.current
    setPart((current) => (current.status === 'ready' ? current : { status: 'loading' }))
    readHistory(api, styleId)
      .then((value) => mine === seq.current && setPart({ status: 'ready', value }))
      .catch((error: unknown) => mine === seq.current && setPart({ status: 'error', problem: readProblem(error) }))
  }, [api, styleId])

  useEffect(() => {
    if (enabled) load()
  }, [enabled, loadKey, load])

  return { model: { part }, actions: { onRetry: load }, reload: load }
}
