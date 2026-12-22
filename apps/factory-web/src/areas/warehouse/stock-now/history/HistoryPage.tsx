'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { usePathname, useRouter, useSearchParams } from 'next/navigation'
import type { ActKind } from '@nexus/factory-domain/inventory/stock-now/acts'
import { useOfficeApi, useOfficeSession } from '../../../../lib/session/context'
import { companyPrefix } from '../../../../lib/session/session'
import { useOfficeScope } from '../../../../shell/scope/scope-context'
import { useCoalesced, useLive } from '../../../_shared/buying/hooks'
import { readHistory, type Act } from '../now/api'
import { useActBack } from '../now/use-act-back'
import { useSay } from '../now/say'
import { useStockCounts } from '../use-counts'
import { HISTORY_SHOWS, HistoryView, type HistoryAction, type HistoryShow } from './view/HistoryView'

const KIND: Readonly<Record<HistoryShow, ActKind | null>> = { all: null, given: 'GIVEN', moved: 'MOVED', counted: 'COUNTED', came: 'CAME' }

/**
 * Stock › History (`/w/<company>/warehouse/moves`; `?show=`, `?find=`, and one material: `?thing=`, `?of=<colour>`, `?at=<site>`): what people did
 * with the stock, one line for one act, each with its way back. Every single move with its numbers stays in the long list behind the dots.
 */
export function HistoryPage() {
  const api = useOfficeApi()
  const session = useOfficeSession()
  const scope = useOfficeScope()
  const router = useRouter()
  const pathname = usePathname()
  const params = useSearchParams()
  const say = useSay()
  const prefix = companyPrefix(session.company?.code ?? '')
  const counts = useStockCounts()
  const asked = params?.get('show') as HistoryShow | null
  const show: HistoryShow = asked && HISTORY_SHOWS.includes(asked) ? asked : 'all'
  const itemId = params?.get('thing') ?? null
  const colourId = params?.get('of') ?? null
  const siteId = params?.get('at') ?? scope.siteId

  const [acts, setActs] = useState<readonly Act[] | null>(null)
  const [next, setNext] = useState<string | null>(null)
  const [failed, setFailed] = useState(false)
  const [busy, setBusy] = useState(false)
  const [q, setQ] = useState(params?.get('find') ?? '')
  const read = useRef(0)
  const wanted = useRef(q)
  wanted.current = q

  const query = useMemo(() => ({ siteId, itemId, colourId, kind: KIND[show] }), [colourId, itemId, show, siteId])
  const load = useCallback(async () => {
    const id = ++read.current
    try {
      const page = await readHistory(api, { ...query, q: wanted.current })
      if (id !== read.current) return
      setActs(page.acts)
      setNext(page.next)
      setFailed(false)
    } catch {
      if (id === read.current) setFailed(true)
    }
  }, [api, query])
  useEffect(() => {
    const timer = setTimeout(() => void load(), q ? 300 : 0)
    return () => clearTimeout(timer)
  }, [load, q])
  const more = async () => {
    if (!next || busy) return
    const id = read.current
    setBusy(true)
    try {
      const page = await readHistory(api, { ...query, q, cursor: next })
      if (id !== read.current) return
      setActs((current) => [...(current ?? []), ...page.acts.filter((act) => !(current ?? []).some((known) => known.id === act.id))])
      setNext(page.next)
    } catch {
      setFailed(true)
    } finally {
      setBusy(false)
    }
  }
  const again = useCallback(() => void load(), [load])
  const soon = useCoalesced(again, 1000)
  useLive((change) => (change.type.startsWith('inventory.') ? soon() : undefined), again)
  const back = useActBack({ api, onChanged: again })

  const onAction = (action: HistoryAction): void => {
    switch (action.type) {
      case 'find':
        return setQ(action.q)
      case 'show':
      case 'everything': {
        const params = new URLSearchParams()
        const to = action.type === 'show' ? action.show : show
        if (to !== 'all') params.set('show', to)
        if (action.type === 'show' && itemId) {
          params.set('thing', itemId)
          if (colourId) params.set('of', colourId)
          if (siteId) params.set('at', siteId)
        }
        const text = params.toString()
        return router.replace(`${pathname}${text ? `?${text}` : ''}`, { scroll: false })
      }
      case 'undo':
        return back.undo(action.act)
      case 'takeBack':
        return back.ask(action.act)
      case 'more':
        return void more()
      case 'retry':
        return again()
    }
  }
  return (
    <>
      <HistoryView model={{ prefix, permissions: session.permissions, counts, acts, more: next !== null, busy, failed, q, show, oneThing: itemId !== null, undoing: back.undoing }} say={say} onAction={onAction} />
      {back.element}
    </>
  )
}
