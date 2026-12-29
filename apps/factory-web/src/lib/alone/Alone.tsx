'use client'

import { useEffect, useRef, useState } from 'react'
import { z } from 'zod'
import { ALONE_LIST, doorsAfter, doorsUpTo } from '@nexus/factory-domain/approvals/alone'
import { WithMessages } from '../../record-panels/i18n'
import { newIdempotencyKey } from '../api/client'
import { isApiError } from '../api/errors'
import { useOfficeApi } from '../session/context'
import { readAlone, setAlone, type AloneSays, type AloneState } from './api'
import { AloneView, type AloneModel } from './view/AloneView'

/**
 * Beside an ask of one's own that nobody else could say yes to: what the person may do about it. Nothing when there is nothing to say
 * (`says` null: somebody else can, or this person is not the Owner). The press switches it on for the company, with a fresh code, and says which
 * worker of the floor they are, so that the program knows one person as one; then the page reads its ask again (`onSwitched`).
 */
export function Alone({ says, companyId, onSwitched }: { readonly says: AloneSays | undefined; readonly companyId: string; readonly onSwitched: () => void }) {
  const api = useOfficeApi()
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const [code, setCode] = useState<AloneModel['code']>({ open: false, busy: false, problem: null })
  const [state, setState] = useState<AloneState | null>(null)
  const [me, setMe] = useState<ReadonlySet<string>>(new Set())
  const key = useRef<string | null>(null)
  const asks = says === 'SWITCH'
  useEffect(() => {
    if (!asks) return
    let live = true
    readAlone(api, companyId).then(
      (found) => {
        if (!live) return
        setState(found)
        // One worker of this name: it is them, unless they take the tick off. Two: nobody can tell, so nothing is ticked.
        setMe(new Set(found.sure ? found.workers.map((worker) => worker.id) : []))
      },
      () => undefined,
    )
    return () => {
      live = false
    }
  }, [api, asks, companyId])
  if (!says) return null

  const press = async () => {
    setBusy(true)
    setProblem(null)
    key.current ??= newIdempotencyKey()
    try {
      await setAlone(api, companyId, { on: true, list: ALONE_LIST, ...(me.size > 0 ? { workerIds: [...me] } : {}) }, key.current)
      key.current = null
      setCode({ open: false, busy: false, problem: null })
      onSwitched()
    } catch (error) {
      if (isApiError(error) && error.kind === 'step_up') setCode({ open: true, busy: false, problem: null })
      else {
        // Refused: the next press is a new one.
        if (isApiError(error)) key.current = null
        setCode({ open: false, busy: false, problem: null })
        setProblem(isApiError(error) && error.kind === 'forbidden' ? 'problem.forbidden' : isApiError(error) && (error.kind === 'invalid' || error.kind === 'conflict') ? 'problem.worker' : 'problem.lost')
      }
    } finally {
      setBusy(false)
    }
  }
  const submit = async (typed: string) => {
    setCode({ open: true, busy: true, problem: null })
    try {
      await api.post('/auth/office/step-up', { body: { code: typed }, schema: z.object({ stepUpUntil: z.string() }) })
    } catch (error) {
      return setCode({ open: true, busy: false, problem: !isApiError(error) ? 'code.lost' : error.kind === 'rate_limited' ? 'code.locked' : 'code.wrong' })
    }
    await press()
  }
  const mark = (workerId: string, is: boolean) => {
    // Another press than the one before: it goes with its own key.
    key.current = null
    setMe((now) => new Set(is ? [...now, workerId] : [...now].filter((id) => id !== workerId)))
  }

  return (
    <WithMessages namespaces={['alone']}>
      <AloneView
        model={{ says, on: state?.on != null, opens: state ? (state.on ? doorsAfter(state.list ?? 1) : doorsUpTo(ALONE_LIST)) : [], company: state?.company ?? '', workers: (state?.workers ?? []).map((worker) => ({ ...worker, me: me.has(worker.id) })), busy, problem, code }}
        actions={{ onSwitch: () => void press(), onMe: mark, onCode: (typed) => void submit(typed), onCodeClose: () => setCode({ open: false, busy: false, problem: null }) }}
      />
    </WithMessages>
  )
}
