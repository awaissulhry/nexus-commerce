'use client'

import { useCallback, useRef, useState, type ReactNode } from 'react'
import { useToast } from '@nexus/ui/components'
import { newIdempotencyKey, type ApiClient } from '../../../../lib/api/client'
import { isApiError } from '../../../../lib/api/errors'
import { useStockWords } from '../words'
import { readUsed, takeBack, type Came } from './api'
import { TakeBackWindow, type TakeBackState } from './view/TakeBackWindow'

/** "Take back…" of a delivery that came: what used its goods is read first, so the window never offers a press that can only fail. */
export function useTakeBack({ api, prefix, onChanged }: { readonly api: ApiClient; readonly prefix: string; readonly onChanged: () => void }) {
  const t = useStockWords()
  const { toast } = useToast()
  const [state, setState] = useState<TakeBackState | null>(null)
  const key = useRef(newIdempotencyKey())

  const open = useCallback(
    (row: Came) => {
      key.current = newIdempotencyKey()
      setState({ row, used: undefined, readFailed: false, reason: '', busy: false, problem: null })
      readUsed(api, row.receiptId)
        .then((used) => setState((current) => (current?.row.receiptId === row.receiptId ? { ...current, used } : current)))
        .catch(() => setState((current) => (current?.row.receiptId === row.receiptId ? { ...current, readFailed: true } : current)))
    },
    [api],
  )
  const press = async () => {
    if (!state || state.busy) return
    setState({ ...state, busy: true, problem: null })
    try {
      const done = await takeBack(api, state.row.receiptId, state.reason.trim(), key.current)
      setState(null)
      toast(t('back.done', { number: done.receipt.number }), 'success')
      onChanged()
    } catch (error) {
      key.current = newIdempotencyKey()
      // Somebody used it in this very moment: read it again, the window names what stands.
      const problem = isApiError(error) ? t(error.kind === 'forbidden' ? 'came.problem.forbidden' : 'back.problem') : t('came.problem.lost')
      setState((current) => (current ? { ...current, busy: false, problem } : current))
      readUsed(api, state.row.receiptId)
        .then((used) => setState((current) => (current ? { ...current, used } : current)))
        .catch(() => undefined)
    }
  }
  const element: ReactNode = state ? <TakeBackWindow state={state} prefix={prefix} onReason={(reason) => setState({ ...state, reason })} onPress={() => void press()} onClose={() => (state.busy ? undefined : setState(null))} /> : null
  return { open, element }
}
