'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { usePathname, useRouter, useSearchParams } from 'next/navigation'
import { useOfficeApi, useOfficeSession } from '../../../../lib/session/context'
import { formatDateTime } from '../../../../lib/i18n/format'
import { useLocale } from '../../../../lib/i18n/provider'
import { companyPrefix } from '../../../../lib/session/session'
import { WithMessages } from '../../../../record-panels/i18n'
import { useCoalesced, useLive } from '../../../_shared/buying/hooks'
import { useAskPerson } from '../../../purchasing/buying/ask/use-ask-person'
import { useChase } from '../../../purchasing/orders/depth/use-chase'
import { ChaseDialog } from '../../../purchasing/orders/depth/view/ChaseDialog'
import { stockRights } from '../model'
import { useStockCounts } from '../use-counts'
import { useStockWords } from '../words'
import { readDeliveries, type Deliveries, readNote, readNotes, type DoorNote } from './api'
import { DELIVERY_SHOWS, type DeliveryShow } from './model'
import { useCameWindow } from './use-came'
import { useCustomerWindow } from './use-customer'
import { useLooseWindow } from './use-loose'
import { useNotOurs } from './use-not-ours'
import { useTakeBack } from './use-take-back'
import { DeliveriesView, type DeliveriesAction, type DeliveriesModel } from './view/DeliveriesView'
import { PickWindow } from './view/PickWindow'

const EVENTS = ['purchase_order.', 'inventory.receipt', 'inventory.unplanned_changed', 'inventory.door_note_changed', 'ship_notice.', 'supplier_claim.', 'customer_material.'] as const

/**
 * Stock › Deliveries (`/w/<company>/warehouse/receipts`, `?show=`, `?came=<order>` opens "It came…" of that purchase order at once: Buying and
 * the order's page send a person here with it). The long list of every receipt ever made stays behind the dots (`?list=all`).
 */
export function DeliveriesPage() {
  const api = useOfficeApi()
  const session = useOfficeSession()
  const router = useRouter()
  const pathname = usePathname()
  const params = useSearchParams()
  const t = useStockWords()
  const locale = useLocale()
  const prefix = companyPrefix(session.company?.code ?? '')
  const rights = useMemo(() => stockRights(session.permissions), [session.permissions])
  const receives = rights.receive
  const counts = useStockCounts()
  const noteId = params?.get('note') ?? null
  const asked = params?.get('show') as DeliveryShow | null
  const show: DeliveryShow = asked && DELIVERY_SHOWS.includes(asked) ? asked : 'all'
  const cameId = params?.get('came') ?? null

  const [list, setList] = useState<Deliveries | null>(null)
  const [failed, setFailed] = useState(false)
  const [notes, setNotes] = useState<readonly DoorNote[]>([])
  const [q, setQ] = useState('')
  const [picking, setPicking] = useState(false)
  const [notice, setNotice] = useState<DeliveriesModel['notice']>(null)
  const read = useRef(0)
  const asks = useRef(q)
  asks.current = q

  const load = useCallback(async () => {
    const id = ++read.current
    try {
      const value = await readDeliveries(api, { q: asks.current })
      if (id !== read.current) return
      setList(value)
      setFailed(false)
      // What was written at the door stands above the deliveries; without it the page is whole all the same.
      if (receives) setNotes(await readNotes(api).catch(() => []))
    } catch {
      if (id === read.current) setFailed(true)
    }
  }, [api, receives])
  useEffect(() => {
    const timer = setTimeout(() => void load(), q ? 300 : 0)
    return () => clearTimeout(timer)
  }, [load, q])
  const again = useCallback(() => void load(), [load])
  const soon = useCoalesced(again, 800)
  useLive((change) => (EVENTS.some((prefixOf) => change.type.startsWith(prefixOf)) ? soon() : undefined), again)

  const came = useCameWindow({ api, onChanged: again })
  const back = useTakeBack({ api, prefix, onChanged: again })
  const loose = useLooseWindow({ api, companyId: session.company?.id ?? null, onChanged: again, onOrder: came.open })
  const notOurs = useNotOurs({ api, onChanged: again })
  const { openNote } = loose
  useEffect(() => {
    if (!noteId || !receives) return
    router.replace(pathname, { scroll: false })
    readNote(api, noteId)
      .then((note) => (note.status === 'WAITING' && note.may.use ? openNote(note) : setNotice(note.status === 'WAITING' ? { tone: 'info', key: 'notes.waitsHere', params: { supplier: note.supplier.name } } : { tone: 'info', key: `notes.was.${note.status}`, params: { supplier: note.supplier.name, name: note.endedBy ?? t('notes.byWarehouse'), when: formatDateTime(note.endedAt!, { locale }), word: note.endedWord ?? '' }, stays: true, ...(note.receipt ? { href: `${prefix}/warehouse/receipts/${note.receipt.id}` } : {}) })))
      .catch(() => setNotice({ tone: 'danger', key: 'readFailed' }))
  }, [api, locale, noteId, openNote, pathname, prefix, receives, router, t])
  const customer = useCustomerWindow({ api, onChanged: again })
  const person = useAskPerson({ api })
  const chase = useChase({ api, onSent: (to) => setNotice({ tone: 'success', key: 'deliveries.asked', params: { address: to } }) })

  // The address opens the window once; closing it leaves the plain address, so "back" and a reload do not open it again.
  const openCame = came.open
  useEffect(() => {
    if (!cameId || !rights.receive) return
    openCame(cameId)
    router.replace(show === 'all' ? pathname : `${pathname}?show=${show}`, { scroll: false })
  }, [cameId, openCame, pathname, rights.receive, router, show])

  const onAction = (action: DeliveriesAction): void => {
    switch (action.type) {
      case 'find':
        return setQ(action.q)
      case 'show':
        return router.replace(action.show === 'all' ? pathname : `${pathname}?show=${action.show}`, { scroll: false })
      case 'came':
        return came.open(action.purchaseOrderId)
      case 'cameFromCustomer':
        return customer.open(action.orderId)
      case 'moreComes':
        return void customer.moreComes(action.row)
      case 'pick': {
        const mine = list?.coming.filter((row) => row.mayReceive) ?? []
        return mine.length === 1 ? came.open(mine[0]!.purchaseOrderId) : setPicking(true)
      }
      case 'loose':
        return void loose.open()
      case 'openNote':
        return void loose.openNote(action.note)
      case 'notOurs':
        return notOurs.open(action.note)
      case 'noteBack':
        return void notOurs.takeBack(action.note)
      case 'askThem':
        return chase.open({ orderId: action.row.purchaseOrderId, number: action.row.number, supplier: action.row.supplier.name })
      case 'tellBuyer':
        return person.open({ act: 'BUY', companyId: action.row.companyId, siteId: action.row.site.id, words: t('deliveries.wordsBuyer', { supplier: action.row.supplier.name, order: action.row.number, count: action.row.daysLate }) })
      case 'takeBack':
        return back.open(action.row)
      case 'retry':
        return again()
      case 'dismiss':
        return setNotice(null)
    }
  }

  return (
    <>
      <DeliveriesView model={{ prefix, permissions: session.permissions, rights, counts, list, failed, q, show, notice, notes }} onAction={onAction} />
      {picking ? (
        <PickWindow
          rows={list?.coming.filter((row) => row.mayReceive) ?? []}
          onPick={(id) => {
            setPicking(false)
            came.open(id)
          }}
          onLoose={() => {
            setPicking(false)
            void loose.open()
          }}
          onClose={() => setPicking(false)}
        />
      ) : null}
      {came.element}
      {back.element}
      {loose.element}
      {notOurs.element}
      {customer.element}
      {person.element}
      {chase.model ? (
        <WithMessages namespaces={['purchasing-orders-depth', 'buying']}>
          <ChaseDialog model={chase.model} status={null} can={{ send: rights.send }} actions={chase.actions} />
        </WithMessages>
      ) : null}
    </>
  )
}
