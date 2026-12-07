'use client'

import { useEffect, useState } from 'react'
import { askOrderAcceptance, listAmendments, type Order } from '../../api'
import type { RecordActsBase } from '../record-model'
import type { AskAcceptanceView } from './ask-acceptance'

/**
 * owr-s2-9w G2 (walks 44, 50) — "Ask <customer> to accept", the container's part (OrderRecord.tsx mounts it; a view never imports it):
 *
 *   read   GET /sales/orders/:orderId/amendments `askAcceptance { may, held }` — while Changes shows, for a reader who may change the
 *          order (orders.manage), again at each new version of the order; an order with no change saved reads nothing (no button)
 *   ask    POST /sales/orders/:orderId/ask-acceptance { version } through the page's ONE write (busy, the refusal in the page's words,
 *          the order read again); then the depth's changes read again, so Customer's agreement says "Waiting for their yes"
 *
 * No notice on success: the design's press changes the agreement's tag, nothing else (rec.js:569). A failed read draws no button.
 */
export function useAskAcceptance(input: { readonly base: RecordActsBase; readonly order: Order | null; readonly enabled: boolean; readonly againChanges: () => void }): { readonly state: AskAcceptanceView | null; readonly onAsk: () => void } {
  const { base, order, enabled, againChanges } = input
  const [state, setState] = useState<AskAcceptanceView | null>(null)
  const orderId = order?.id ?? null
  const version = order?.version ?? 0
  const saved = order?.amendments.count ?? 0
  const api = base.api
  useEffect(() => {
    if (!orderId || !enabled || saved === 0) {
      setState(null)
      return
    }
    const abort = new AbortController()
    listAmendments(api, orderId, abort.signal, { only: 'askAcceptance' }) // gh-s1-reads (B13): the state only, no snapshots
      .then((answer) => !abort.signal.aborted && setState(answer.askAcceptance ?? null))
      .catch(() => !abort.signal.aborted && setState(null))
    return () => abort.abort()
  }, [api, orderId, version, saved, enabled])
  const onAsk = () =>
    void base.write(async () => {
      await askOrderAcceptance(base.api, base.orderId, base.version())
      againChanges()
      return null
    }, null)
  return { state: enabled ? state : null, onAsk }
}
