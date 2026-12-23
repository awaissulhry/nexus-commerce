'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { usePathname, useRouter, useSearchParams } from 'next/navigation'
import { isApiError } from '../../../lib/api/errors'
import { WithMessages } from '../../../record-panels/i18n'
import { usePortalApi, usePortalBand, usePortalFrame, usePortalLive } from '../../shell/frame'
import { NotInAccessHere } from '../orders/parts'
import { fetchClaims, type ClaimShow, type ClaimsRead } from './api'
import { workListOf, workTabsOf } from './band'
import { NS, readsClaims, showOf } from './model'
import { ClaimsView } from './view/ClaimsView'
import { useClaimWords } from './words'

/** `/p/<party>/orders/claims?show=`: the claims we sent this supplier. It opens on what waits for them, and on everything when nothing does. */
export function SupplierClaimsPage() {
  return (
    <WithMessages namespaces={[NS, 'ds-words']}>
      <ClaimsContainer />
    </WithMessages>
  )
}

function ClaimsContainer() {
  const frame = usePortalFrame()
  const api = usePortalApi()
  const router = useRouter()
  const pathname = usePathname() ?? ''
  const { t } = useClaimWords()
  const asked = showOf(useSearchParams()?.get('show'))
  const allowed = readsClaims(frame.me.permissions)
  const [read, setRead] = useState<ClaimsRead | null>(null)
  const [show, setShow] = useState<ClaimShow>(asked ?? 'waiting')
  const [state, setState] = useState<'loading' | 'error' | 'ready' | 'forbidden'>('loading')
  const reading = useRef<AbortController | null>(null)

  const load = useCallback(async () => {
    reading.current?.abort()
    const control = new AbortController()
    reading.current = control
    try {
      let which: ClaimShow = asked ?? 'waiting'
      let next = await fetchClaims(api, which, control.signal)
      if (asked === null && next.counts.waiting === 0 && next.counts.all > 0) {
        which = next.counts.open > 0 ? 'open' : 'all'
        next = await fetchClaims(api, which, control.signal)
      }
      if (control.signal.aborted) return
      setRead(next)
      setShow(which)
      setState('ready')
    } catch (error) {
      if (!control.signal.aborted) setState(isApiError(error) && error.kind === 'forbidden' ? 'forbidden' : 'error')
    }
  }, [api, asked])
  useEffect(() => {
    if (!allowed) return
    void load()
    return () => reading.current?.abort()
  }, [allowed, load])
  usePortalLive({ onChange: (change) => (read?.live.events.includes(change.type) ? void load() : undefined), onReconnect: () => void load() }, allowed)

  const list = workListOf(frame.me.permissions)
  usePortalBand({
    title: t('list.title'),
    ...(list ? { tabs: workTabsOf({ t, prefix: frame.prefix, list, active: 'claims', waiting: read?.counts.waiting ?? 0 }) } : {}),
  })
  if (!allowed || state === 'forbidden') return <NotInAccessHere />
  return (
    <ClaimsView
      model={{ state, read, show, prefix: frame.prefix }}
      actions={{
        onShow: (next) => router.replace(`${pathname}?show=${next}`, { scroll: false }),
        onRetry: () => {
          setState('loading')
          void load()
        },
      }}
    />
  )
}
