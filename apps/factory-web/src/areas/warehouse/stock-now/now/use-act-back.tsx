'use client'

import { useCallback, useRef, useState, type ReactNode } from 'react'
import { useToast } from '@nexus/ui/components'
import { newIdempotencyKey, type ApiClient } from '../../../../lib/api/client'
import { isApiError } from '../../../../lib/api/errors'
import { takeActBack, type Act } from './api'
import { problemOf } from './model'
import { useSay } from './say'
import { ActBackWindow } from './view/ActBackWindow'

export interface ActBackState {
  readonly act: Act
  readonly note: string
  readonly busy: boolean
  readonly problem: string | null
}

/** The way back of what happened to the stock: "Undo" at once for what was done today, "Take back…" with a question for a count and older things. */
export function useActBack({ api, onChanged }: { readonly api: ApiClient; readonly onChanged: () => void }) {
  const say = useSay()
  const { t } = say
  const { toast } = useToast()
  const [state, setState] = useState<ActBackState | null>(null)
  /** The act whose Undo runs: its button waits, so two quick presses are one. */
  const [undoing, setUndoing] = useState<string | null>(null)
  const key = useRef(newIdempotencyKey())

  const send = useCallback(
    async (act: Act, note: string | null): Promise<string | null> => {
      try {
        const done = await takeActBack(api, act.id, note, key.current)
        key.current = newIdempotencyKey()
        toast(done.waits ? t('undo.asked', { number: done.waits.number }) : done.count ? t('undo.doneCount', { number: done.count.number }) : t('undo.done'), 'success')
        onChanged()
        return null
      } catch (error) {
        if (!isApiError(error) || error.kind !== 'unavailable') key.current = newIdempotencyKey()
        const phrase = problemOf('back', error, (value) => value)
        onChanged()
        return t(phrase.key, phrase.params)
      }
    },
    [api, onChanged, t, toast],
  )
  const undo = async (act: Act) => {
    if (undoing) return
    setUndoing(act.id)
    const problem = await send(act, null)
    setUndoing(null)
    if (problem) toast(problem, 'danger', { duration: 8_000 })
  }
  const press = async () => {
    if (!state || state.busy) return
    setState({ ...state, busy: true, problem: null })
    const problem = await send(state.act, state.note.trim() || null)
    setState((current) => (current && problem ? { ...current, busy: false, problem } : null))
  }
  const element: ReactNode = state ? <ActBackWindow state={state} say={say} onNote={(note) => setState({ ...state, note })} onPress={() => void press()} onClose={() => (state.busy ? undefined : setState(null))} /> : null
  return { undo: (act: Act) => void undo(act), ask: (act: Act) => setState({ act, note: '', busy: false, problem: null }), undoing, element }
}
