'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { usePathname, useRouter, useSearchParams } from 'next/navigation'
import { isApiError } from '../../../lib/api/errors'
import { useLocale } from '../../../lib/i18n/provider'
import { useOfficeApi, useOfficeSession } from '../../../lib/session/context'
import { termOfAddress } from '../../../list-frame/filters/model'
import { WithMessages } from '../../../record-panels/i18n'
import { useCoalesced, useLive } from '../_shared/hooks'
import { readBoard, type Board, type BoardCard } from './api'
import { BASKETS_NAMESPACES, columnsOf } from './model'
import { BasketWindowHost } from './BasketWindowHost'
import { BoardView } from './view/BoardView'

/**
 * owb-fl9 step 1 — `/w/<company>/production/baskets`: reads the Baskets board, reads it again when the floor moves a basket (a burst of
 * changes is one read), and opens a basket's window (owr-ord-fin1: the ONE window container, ./BasketWindowHost.tsx — the order page's
 * Production › Baskets opens the same): its route read on opening (fl1), Move it to (fl2), Problem solved (today's call answer), Give it
 * to (fl4's seam), Print its card and pages again… (S3's window by the base's slot, shown only once that slot is built). owb-fl-lm3b
 * (look match): the window draws the basket's card with the QR of its code.
 * N33: the filter bar over the columns (`?f=`), read on the server.
 */

export function BasketsBoardPage() {
  return (
    <WithMessages namespaces={BASKETS_NAMESPACES}>
      {/* S5 N25: the hand acts' toasts and their Undo stand in the shell's one place, so they outlive the basket's window */}
      <Container />
    </WithMessages>
  )
}

function Container() {
  const api = useOfficeApi()
  const session = useOfficeSession()
  const locale = useLocale()
  const router = useRouter()
  const pathname = usePathname()
  const prefix = pathname.replace(/\/production\/baskets\/?$/, '')
  const f = termOfAddress(useSearchParams()) // N33
  const [board, setBoard] = useState<Board | null>(null)
  const [state, setState] = useState<'loading' | 'ready' | 'failed'>('loading')
  const [problem, setProblem] = useState<string | null>(null)
  const [open, setOpen] = useState<BoardCard | null>(null)
  const reading = useRef<AbortController | null>(null)

  const load = useCallback(() => {
    reading.current?.abort()
    const controller = new AbortController()
    reading.current = controller
    readBoard(api, { f }, controller.signal)
      .then((value) => {
        setBoard(value)
        setState('ready')
        setProblem(null)
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return
        setState('failed')
        setProblem(isApiError(error) && error.kind === 'forbidden' ? 'error.forbidden' : 'error.read')
      })
  }, [api, f])

  useEffect(() => {
    load()
    return () => reading.current?.abort()
  }, [load])

  const reread = useCoalesced(load, 1500)
  useLive(
    (change) => {
      if (change.type.startsWith('production.') || change.type.startsWith('help_call.') || change.type.startsWith('workorder.')) reread()
    },
    load,
  )

  return (
    <>
      <BoardView
        model={{ state, columns: board ? columnsOf(board, locale) : [], problem, f, ordersHref: session.permissions.includes('orders.view') ? `${prefix}/sales/orders` : null }}
        actions={{
          onOpen: setOpen,
          onRetry: load,
          onFilter: (term) => router.replace(term ? `${pathname}?f=${encodeURIComponent(term)}` : pathname, { scroll: false }),
        }}
      />
      {open ? <BasketWindowHost key={open.bundleId} card={open} people={board?.people ?? []} prefix={prefix} onClose={() => setOpen(null)} onChanged={load} /> : null}
    </>
  )
}
