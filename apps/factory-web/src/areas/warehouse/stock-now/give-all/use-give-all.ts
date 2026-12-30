'use client'

import { useCallback, useRef, useState } from 'react'
import { newIdempotencyKey, type ApiClient } from '../../../../lib/api/client'
import type { Phrase } from '../../../_shared/stock/model'
import { takeActBack } from '../now/api'
import { problemOf } from '../now/model'
import { giveAll, type GaveAll } from './api'

/**
 * "Give all to this work" on the work's own page: one press, what went and what did not, and one way back while the page is open. The same
 * key goes again after an answer that was lost, so nothing leaves the stock twice.
 */

export interface GiveAllModel {
  /** This person may give material (inventory.issue). */
  readonly can: boolean
  readonly busy: 'GIVE' | 'BACK' | null
  readonly answer: GaveAll | null
  readonly undone: boolean
  readonly problem: Phrase | null
}
export interface GiveAllActions {
  onGive?: () => void
  onUndo?: () => void
}

const START: Omit<GiveAllModel, 'can'> = { busy: null, answer: null, undone: false, problem: null }

export function useGiveAll(api: ApiClient, workOrderId: string, permissions: readonly string[], onChanged: () => void): { readonly model: GiveAllModel; readonly actions: Required<GiveAllActions> } {
  const [state, setState] = useState(START)
  const keys = useRef<{ give: string | null; back: string | null }>({ give: null, back: null })
  const running = useRef(false)

  const press = useCallback(
    async (what: 'GIVE' | 'BACK', run: () => Promise<Partial<typeof START>>) => {
      if (running.current) return
      running.current = true
      setState((now) => ({ ...now, busy: what, problem: null }))
      try {
        const next = await run()
        setState((now) => ({ ...now, ...next, busy: null }))
        onChanged()
      } catch (error) {
        setState((now) => ({ ...now, busy: null, problem: problemOf(what === 'GIVE' ? 'give' : 'back', error, (quantity) => quantity) }))
      } finally {
        running.current = false
      }
    },
    [onChanged],
  )

  const onGive = useCallback(
    () =>
      void press('GIVE', async () => {
        const answer = await giveAll(api, workOrderId, (keys.current.give ??= newIdempotencyKey()))
        keys.current = { give: null, back: null }
        return { answer, undone: false }
      }),
    [api, press, workOrderId],
  )
  const actId = state.answer?.actId ?? null
  const onUndo = useCallback(
    () =>
      void (actId &&
        press('BACK', async () => {
          await takeActBack(api, actId, null, (keys.current.back ??= newIdempotencyKey()))
          keys.current.back = null
          return { answer: null, undone: true }
        })),
    [actId, api, press],
  )
  return { model: { ...state, can: permissions.includes('inventory.issue') }, actions: { onGive, onUndo } }
}
