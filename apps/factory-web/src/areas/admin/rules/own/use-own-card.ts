'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { newIdempotencyKey, type ApiClient } from '../../../../lib/api/client'
import { isApiError } from '../../../../lib/api/errors'
import { useOfficeApi } from '../../../../lib/session/context'
import { isStepUpCancelled } from '../../shared/step-up'
import { countChanged } from './model'

export interface OwnCard<Read, Draft extends object> {
  readonly read: Read | null
  readonly failed: boolean
  readonly draft: Draft | null
  readonly count: number
  readonly busy: boolean
  readonly saved: boolean
  readonly problem: string | null
  readonly set: (change: Partial<Draft>) => void
  readonly discard: () => void
  readonly save: () => void
}

/** One card's read, its form and its save. The same press again after a lost answer is the same act (one key until something is typed). */
export function useOwnCard<Read, Draft extends object>(ask: { readonly load: (api: ApiClient) => Promise<Read>; readonly draftOf: (read: Read) => Draft; readonly write: (api: ApiClient, read: Read, draft: Draft, key: string) => Promise<Read> }): OwnCard<Read, Draft> {
  const api = useOfficeApi()
  const [read, setRead] = useState<Read | null>(null)
  const [draft, setDraft] = useState<Draft | null>(null)
  const [state, setState] = useState<{ readonly failed: boolean; readonly busy: boolean; readonly saved: boolean; readonly problem: string | null }>({ failed: false, busy: false, saved: false, problem: null })
  const asked = useRef(ask)
  asked.current = ask
  const key = useRef<string | null>(null)
  const take = useCallback((found: Read) => {
    setRead(found)
    setDraft(asked.current.draftOf(found))
  }, [])
  const load = useCallback(() => {
    asked.current.load(api).then(take, () => setState((now) => ({ ...now, failed: true })))
  }, [api, take])
  useEffect(load, [load])
  const count = read !== null && draft !== null ? countChanged(ask.draftOf(read), draft) : 0
  const save = async () => {
    if (read === null || draft === null || state.busy || count === 0) return
    key.current ??= newIdempotencyKey()
    setState({ failed: false, busy: true, saved: false, problem: null })
    try {
      take(await asked.current.write(api, read, draft, key.current))
      key.current = null
      setState({ failed: false, busy: false, saved: true, problem: null })
    } catch (error) {
      // The window for the fresh code was closed: nothing was saved, and what was typed stays.
      if (isStepUpCancelled(error)) return setState({ failed: false, busy: false, saved: false, problem: null })
      const conflict = isApiError(error) && error.kind === 'conflict'
      if (isApiError(error) && error.kind !== 'unavailable') key.current = null
      setState({ failed: false, busy: false, saved: false, problem: conflict ? 'refused.changed' : isApiError(error) && error.kind === 'forbidden' ? 'refused.right' : 'refused.other' })
      if (conflict) load()
    }
  }
  return {
    ...state,
    read,
    draft,
    count,
    set: (change) => {
      key.current = null
      setState((now) => ({ ...now, saved: false, problem: null }))
      setDraft((now) => (now ? { ...now, ...change } : now))
    },
    discard: () => read !== null && take(read),
    save: () => void save(),
  }
}
