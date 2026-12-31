'use client'

import { useEffect, useState } from 'react'
import { doorsAfter } from '@nexus/factory-domain/approvals/alone'
import { formatDate } from '../i18n/format'
import { useLocale } from '../i18n/provider'
import { WithMessages } from '../../record-panels/i18n'
import { useOfficeApi } from '../session/context'
import { Alone } from './Alone'
import { readAlone, setAlone, type AloneState } from './api'
import { AloneSettingView } from './view/AloneSettingView'

/** The company's own page: whether one person alone may say yes to their own ask, since when and by whom; off with one press, on with a code. */
export function AloneSetting({ companyId, mayChange }: { readonly companyId: string; readonly mayChange: boolean }) {
  const api = useOfficeApi()
  const locale = useLocale()
  const [state, setState] = useState<AloneState | null>(null)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState(false)
  const read = () => readAlone(api, companyId).then(setState, () => setState(null))
  useEffect(() => {
    let live = true
    readAlone(api, companyId).then((found) => (live ? setState(found) : undefined), () => undefined)
    return () => {
      live = false
    }
  }, [api, companyId])
  if (!state) return null
  const off = async () => {
    setBusy(true)
    setProblem(false)
    try {
      setState(await setAlone(api, companyId, { on: false }))
    } catch {
      setProblem(true)
    } finally {
      setBusy(false)
    }
  }
  const day = (at: string) => formatDate(at, { locale })
  return (
    <WithMessages namespaces={['alone']}>
      <AloneSettingView
        model={{ on: state.on ? { since: day(state.on.at), by: state.on.by } : null, offSince: state.offAt ? day(state.offAt) : null, others: state.others, busy, problem }}
        onOff={mayChange ? () => void off() : undefined}
        // Offered only where it would do something, and to the Owner alone: to switch it on, or to say which worker they are.
        offer={state.maySwitchOn && !state.others && (!state.on || state.workers.length > 0 || doorsAfter(state.list ?? 1).length > 0) ? <Alone key={`${state.on !== null}:${state.workers.length}:${state.list}`} says="SWITCH" companyId={companyId} onSwitched={() => void read()} /> : null}
      />
    </WithMessages>
  )
}
