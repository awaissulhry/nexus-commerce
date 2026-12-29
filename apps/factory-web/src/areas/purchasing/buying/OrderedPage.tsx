'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { usePathname, useRouter, useSearchParams } from 'next/navigation'
import { whatsappHref } from '@nexus/factory-domain/purchasing/order-now/order-now'
import { GOODS_ARE_HERE } from '@nexus/factory-domain/purchasing/price-after/price-after'
import { newIdempotencyKey } from '../../../lib/api/client'
import { useLocale } from '../../../lib/i18n/provider'
import { useOfficeApi, useOfficeSession } from '../../../lib/session/context'
import { companyPrefix } from '../../../lib/session/session'
import { WithMessages } from '../../../record-panels/i18n'
import { useCoalesced, useLive } from '../../_shared/buying/hooks'
import { getOrder, recordConfirmation, type ConfirmedLine } from '../orders/api'
import { useChase } from '../orders/depth/use-chase'
import { ChaseDialog } from '../orders/depth/view/ChaseDialog'
import { useAskToBuy } from '../requests/ask/AskToBuy'
import { goNow, orderBack, readChat, readOrdered, type Ordered, type OrderedRow } from './api'
import { useAskPerson } from './ask/use-ask-person'
import { asTyped, buyingRights, ORDERED_SHOWS, typedQuantity, type OrderedShow } from './model'
import { useOrderWindow } from './order/use-order-window'
import { priceRefusal, takePriceBack, type PriceWaits } from './price-after/model'
import { usePriceAfter } from './price-after/use-price-after'
import { useBuyingCounts } from './use-counts'
import { OrderedView, type OrderedAction, type OrderedModel } from './view/OrderedView'
import { TheySaidYesWindow, type SaidLine, type TheySaidYesState } from './view/TheySaidYesWindow'
import { isBusinessDate } from '@nexus/factory-domain/core/time'
import { useBuyingWords } from './words'

/**
 * Buying › Ordered (`/w/<company>/purchasing/orders`, `?show=`): the orders that still ask something of somebody. A draft is sent from here
 * with the same wait and Undo as a new order; "They said yes…" writes the supplier's answer down; "Ask them…" is the mail about a late
 * order; "It came…" opens the delivery. Goods that are here and whose price nobody wrote stand first (./price-after; `?came=<delivery>` and
 * `?price=<order>` open the window at once, `&invoice=` proposes the invoice's prices). The long list with every order ever made stays behind the dots (`?list=all`).
 */
export function OrderedPage() {
  const api = useOfficeApi()
  const session = useOfficeSession()
  const router = useRouter()
  const pathname = usePathname()
  const params = useSearchParams()
  const t = useBuyingWords()
  const comma = useLocale() === 'it'
  const prefix = companyPrefix(session.company?.code ?? '')
  const rights = useMemo(() => buyingRights(session.permissions), [session.permissions])
  const counts = useBuyingCounts()
  const asked = params?.get('show') as OrderedShow | null
  const show: OrderedShow = asked && ORDERED_SHOWS.includes(asked) ? asked : 'all'

  const [list, setList] = useState<Ordered | null>(null)
  const [failed, setFailed] = useState(false)
  const [q, setQ] = useState('')
  const [showCame, setShowCame] = useState(false)
  const [notice, setNotice] = useState<OrderedModel['notice']>(null)
  const [yes, setYes] = useState<TheySaidYesState | null>(null)
  const read = useRef(0)
  const yesKey = useRef(newIdempotencyKey())
  const asks = useRef(q)
  asks.current = q

  const load = useCallback(async () => {
    const id = ++read.current
    try {
      const value = await readOrdered(api, { q: asks.current })
      if (id !== read.current) return
      setList(value)
      setFailed(false)
    } catch {
      if (id === read.current) setFailed(true)
    }
  }, [api])
  useEffect(() => {
    const timer = setTimeout(() => void load(), q ? 300 : 0)
    return () => clearTimeout(timer)
  }, [load, q])
  const again = useCallback(() => void load(), [load])
  // From the page that closes a month: only what came up to its last day.
  const until = isBusinessDate(params?.get('until') ?? '') ? params!.get('until')! : null
  const price = usePriceAfter({ api, may: rights.order && rights.cost, until: until ?? undefined, onChanged: again })
  // A delivery's mark, or an invoice that came first, leads here: the window opens once, and the address is the page's own again.
  const { open: openPrice } = price
  const wanted = useMemo(() => ({ receiptId: params?.get('came') ?? undefined, purchaseOrderId: params?.get('price') ?? undefined, invoiceId: params?.get('invoice') ?? undefined }), [params])
  useEffect(() => {
    if (!wanted.receiptId && !wanted.purchaseOrderId) return
    openPrice(wanted)
    router.replace(pathname, { scroll: false })
  }, [openPrice, pathname, router, wanted])
  const { reload } = price
  const both = useCallback(() => {
    again()
    reload()
  }, [again, reload])
  const soon = useCoalesced(both, 800)
  useLive((change) => (change.type.startsWith('purchase_order.') || change.type.startsWith('inventory.receipt_') ? soon() : undefined), both)

  const order = useOrderWindow({ api, prefix, companyId: session.company?.id ?? null, seesCost: rights.cost, maySend: rights.order, onChanged: again })
  const chase = useChase({ api, onSent: (to) => setNotice({ tone: 'success', key: 'late.asked', params: { address: to } }) })
  const person = useAskPerson({ api })
  const ask = useAskToBuy({ api, prefix, permissions: session.permissions, onAsked: again })

  const openYes = useCallback(
    (row: Ordered['orders'][number]) => {
      yesKey.current = newIdempotencyKey()
      setYes({ row, mode: 'ALL', lines: null, who: '', busy: false, failed: null })
      getOrder(api, row.id)
        .then((found) => {
          const lines = found.lines
            .filter((line) => !line.ended)
            .map((line): SaidLine => {
              const own = { quantity: asTyped(line.quantity, comma), day: line.needDate }
              return { id: line.id, name: [line.item.name, line.colour?.name].filter(Boolean).join(', '), uom: line.uom, ...own, ordered: own }
            })
          setYes((current) => (current && current.row.id === row.id ? { ...current, row: { ...current.row, version: found.version }, lines } : current))
        })
        .catch(() => setYes((current) => (current ? { ...current, failed: 'read' } : current)))
    },
    [api, comma],
  )

  const sendYes = useCallback(async () => {
    if (!yes?.lines || yes.busy) return
    setYes({ ...yes, busy: true, failed: null })
    const other = yes.mode === 'OTHER' && yes.lines.some((line) => line.quantity !== line.ordered.quantity || line.day !== line.ordered.day)
    const lines = yes.lines.map((line): ConfirmedLine => {
      const same = line.quantity === line.ordered.quantity && line.day === line.ordered.day
      return same ? { lineId: line.id, answer: 'AS_ASKED' } : { lineId: line.id, answer: 'OTHER', quantity: typedQuantity(line.quantity), date: line.day }
    })
    try {
      await recordConfirmation(api, yes.row.id, { version: yes.row.version, mode: other ? 'BY_LINE' : 'ALL_AS_ASKED', ...(other ? { lines } : {}), byName: yes.who.trim() || null }, yesKey.current)
      setYes(null)
      setNotice({ tone: 'success', key: 'yes.done', params: { number: yes.row.number, supplier: yes.row.supplier.name } })
      again()
    } catch {
      yesKey.current = newIdempotencyKey()
      setYes((current) => (current ? { ...current, busy: false, failed: 'write' } : current))
    }
  }, [again, api, yes])

  /** An order written for goods that are here did not go (a rule, the company's data): the same press again, or it is taken back. */
  const priceAgain = async (row: OrderedRow): Promise<void> => {
    try {
      await goNow(api, row, GOODS_ARE_HERE, undefined, newIdempotencyKey())
      price.goes(row.id)
      setNotice({ tone: 'success', key: 'price.done.NO_ORDER', params: { number: row.number } })
    } catch (error) {
      setNotice({ tone: 'danger', key: `price.problem.${priceRefusal(error)}` })
    }
    again()
  }
  const priceBack = async (row: OrderedRow): Promise<void> => {
    try {
      await orderBack(api, row.id, 'LIST', newIdempotencyKey())
      price.takenBack(row.id)
      setNotice({ tone: 'success', key: 'price.done.back' })
    } catch (error) {
      setNotice({ tone: 'danger', key: `price.problem.${priceRefusal(error)}` })
    }
    price.reload()
    again()
  }

  /** Prices that are typed and wait for a yes: taken back, the request goes with them. */
  const typedBack = async (row: PriceWaits): Promise<void> => {
    if (!row.order || !row.typed) return
    try {
      await takePriceBack(api, { order: row.order, pressId: row.typed.pressId }, newIdempotencyKey())
      setNotice({ tone: 'success', key: 'price.done.back' })
    } catch (error) {
      setNotice({ tone: 'danger', key: `price.problem.${priceRefusal(error)}` })
    }
    price.reload()
    again()
  }

  /** The chat once more: the first tab was closed before the text was sent. A tab opened by the press itself is never blocked. */
  const openChat = async (row: OrderedRow): Promise<void> => {
    const tab = window.open('', '_blank')
    try {
      const chat = await readChat(api, row.id)
      if (!tab) return setNotice({ tone: 'danger', key: 'chat.blocked' })
      tab.opener = null
      tab.location.href = whatsappHref(chat.digits, chat.text)
    } catch {
      tab?.close()
      setNotice({ tone: 'danger', key: 'chat.failed' })
    }
  }

  const onAction = (action: OrderedAction): void => {
    switch (action.type) {
      case 'find':
        return setQ(action.q)
      case 'show':
        return router.replace(action.show === 'all' ? pathname : `${pathname}?show=${action.show}`, { scroll: false })
      case 'showCame':
        return setShowCame(action.open)
      case 'yes':
        return openYes(action.row)
      case 'chat':
        return void openChat(action.row)
      case 'askThem':
        return chase.open({ orderId: action.row.id, number: action.row.number, supplier: action.row.supplier.name })
      case 'tellBuyer':
        return person.open({ act: 'BUY', companyId: action.row.companyId, siteId: action.row.site.id, words: t('ordered.wordsBuyer', { supplier: action.row.supplier.name, order: action.row.number, count: action.row.daysLate }) })
      case 'send':
        return void order.openDraft(action.row.id)
      case 'price':
        return price.open(action.of)
      case 'priceAgain':
        return void priceAgain(action.row)
      case 'priceBack':
        return void priceBack(action.row)
      case 'typedBack':
        return void typedBack(action.row)
      case 'came':
        return router.push(`${prefix}/warehouse/receipts?came=${action.row.id}`)
      case 'ask':
        return ask.open(null)
      case 'new':
        return void order.openNew()
      case 'retry':
        return again()
      case 'dismiss':
        return setNotice(null)
    }
  }

  return (
    <>
      <OrderedView model={{ prefix, permissions: session.permissions, rights, counts, list, failed, q, show, showCame, going: [...order.going, ...price.going], notice, price: { until, waiting: price.waiting, more: price.more } }} onAction={onAction} />
      {order.element}
      {price.element}
      {person.element}
      {ask.element}
      {chase.model ? (
        <WithMessages namespaces={['purchasing-orders-depth', 'buying']}>
          <ChaseDialog model={chase.model} status={null} can={{ send: rights.order }} actions={chase.actions} />
        </WithMessages>
      ) : null}
      {yes ? (
        <TheySaidYesWindow
          model={yes}
          onMode={(mode) => setYes({ ...yes, mode })}
          onLine={(id, next) => setYes({ ...yes, lines: yes.lines?.map((line) => (line.id === id ? { ...line, ...next } : line)) ?? null })}
          onWho={(who) => setYes({ ...yes, who })}
          onSend={() => void sendYes()}
          onClose={() => (yes.busy ? undefined : setYes(null))}
        />
      ) : null}
    </>
  )
}
