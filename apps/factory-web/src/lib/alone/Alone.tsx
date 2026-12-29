'use client'

import { useRef, useState } from 'react'
import { z } from 'zod'
import { WithMessages } from '../../record-panels/i18n'
import { newIdempotencyKey } from '../api/client'
import { isApiError } from '../api/errors'
import { useOfficeApi } from '../session/context'
import { setAlone, type AloneSays } from './api'
import { AloneView, type AloneModel } from './view/AloneView'

/**
 * Beside an ask of one's own that nobody else could say yes to: what the person may do about it. Nothing when there is nothing to say
 * (`says` null: somebody else can, or this person does not keep the company's settings). The press switches it on for the company, with a
 * fresh code; then the page reads its ask again (`onSwitched`), and the yes is theirs.
 */
export function Alone({ says, companyId, onSwitched }: { readonly says: AloneSays | undefined; readonly companyId: string; readonly onSwitched: () => void }) {
  const api = useOfficeApi()
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const [code, setCode] = useState<AloneModel['code']>({ open: false, busy: false, problem: null })
  const key = useRef<string | null>(null)
  if (!says) return null

  const press = async () => {
    setBusy(true)
    setProblem(null)
    key.current ??= newIdempotencyKey()
    try {
      await setAlone(api, companyId, true, key.current)
      key.current = null
      setCode({ open: false, busy: false, problem: null })
      onSwitched()
    } catch (error) {
      if (isApiError(error) && error.kind === 'step_up') setCode({ open: true, busy: false, problem: null })
      else setProblem(isApiError(error) && error.kind === 'forbidden' ? 'problem.forbidden' : 'problem.lost')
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

  return (
    <WithMessages namespaces={['alone']}>
      <AloneView model={{ says, busy, problem, code }} actions={{ onSwitch: () => void press(), onCode: (typed) => void submit(typed), onCodeClose: () => setCode({ open: false, busy: false, problem: null }) }} />
    </WithMessages>
  )
}
