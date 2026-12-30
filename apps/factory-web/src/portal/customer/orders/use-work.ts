'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import type { ApiClient } from '../../../lib/api/client'
import { usePortalLive } from '../../shell/frame'
import { fetchProductionBoard, type ProductionBoard } from '../production/api'
import { fetchWaiting, type WaitingApproval } from '../waiting/api'
import { useUpdates } from '../../../shell/live/use-updates'

/**
 * What the Orders page knows beside its rows: where the pieces are (the board; it also says what can be done with each order now) and what
 * the factory asks a yes for. Each is read only for a person who may read it, and one that fails never takes the orders away. The board does
 * not move under a finger: a change is counted (`updates`) and shown when the person asks.
 */
export interface Work {
  readonly board: ProductionBoard | null
  readonly state: 'loading' | 'ready' | 'error' | 'none'
  readonly updates: number
  readonly approvals: readonly WaitingApproval[]
  /** What waits for a yes, read now; null: it cannot be read now. */
  readonly waiting: () => Promise<readonly WaitingApproval[] | null>
  readonly reload: () => Promise<ProductionBoard | null>
}

/** `order`: a page of ONE order knows only what is asked about it. */
export function useWork(api: ApiClient, may: { readonly board: boolean; readonly approvals: boolean; readonly order?: string }): Work {
  const [board, setBoard] = useState<ProductionBoard | null>(null)
  const [state, setState] = useState<Work['state']>(may.board ? 'loading' : 'none')
  const [updates, setUpdates, news] = useUpdates()
  const [approvals, setApprovals] = useState<readonly WaitingApproval[]>([])
  const reading = useRef<AbortController | null>(null)

  const waiting = useCallback(async (): Promise<readonly WaitingApproval[] | null> => {
    if (!may.approvals) return null
    try {
      const { items } = await fetchWaiting(api, may.order === undefined ? {} : { order: may.order })
      setApprovals(items)
      return items
    } catch {
      return null
    }
  }, [api, may.approvals, may.order])
  const readApprovals = useCallback(() => void waiting(), [waiting])

  const readBoard = useCallback(async (): Promise<ProductionBoard | null> => {
    if (!may.board) return null
    reading.current?.abort()
    const control = new AbortController()
    reading.current = control
    try {
      const next = await fetchProductionBoard(api, {}, control.signal)
      if (control.signal.aborted) return null
      setBoard(next)
      setState('ready')
      setUpdates(0)
      return next
    } catch {
      if (!control.signal.aborted) setState((current) => (current === 'ready' ? current : 'error'))
      return null
    }
  }, [api, may.board])

  useEffect(() => {
    void readBoard()
    readApprovals()
    return () => reading.current?.abort()
  }, [readBoard, readApprovals])

  usePortalLive({
    onChange: (change) => {
      if (board?.live.events.includes(change.type)) news(change)
      if (change.type.startsWith('approval_request.')) readApprovals()
    },
    onReconnect: () => void readBoard(),
  })

  const reload = useCallback(() => {
    readApprovals()
    return readBoard()
  }, [readBoard, readApprovals])
  return { board, state, updates, approvals, waiting, reload }
}
