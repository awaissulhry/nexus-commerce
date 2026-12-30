'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { usePathname, useRouter, useSearchParams } from 'next/navigation'
import { useNarrow } from '@nexus/ui/components'
import { useOfficeApi, useOfficeSession } from '../../../../lib/session/context'
import { companyPrefix } from '../../../../lib/session/session'
import { useOfficeScope } from '../../../../shell/scope/scope-context'
import { useCoalesced, useLive } from '../../../_shared/buying/hooks'
import { useAlways } from '../../../purchasing/buying/always/use-always'
import { buyingRights } from '../../../purchasing/buying/model'
import { useBuyMaterial } from '../../../purchasing/buying/order/use-buy-material'
import { useGoodsCame } from '../deliveries/use-goods-came'
import { stockRights } from '../model'
import { useStockCounts } from '../use-counts'
import { readItem, readNow, type ItemRef, type StockItem, type StockNow } from './api'
import { nowAddressOf, nowQueryOf, numberToBuy, refOf, soughtRow, stillToAsk, thingName, FROM_HOLD } from './model'
import { useSay } from './say'
import { useActBack } from './use-act-back'
import { useCount } from './use-count'
import { PlaceHold, type PlaceHoldPrefill } from '../../../quality/holds/place/PlaceHold'
import { useGive } from './use-give'
import { useMove } from './use-move'
import { NowView, type NowAction } from './view/NowView'

const EVENTS = ['inventory.', 'purchase_order.', 'purchase_requests.', 'workorder.', 'planning.run', 'lot.', 'quality.hold', 'shipment.'] as const

/**
 * Stock › Now (`/w/<company>/warehouse/stock`; `?show=`, `?find=`, and the material that stands open: `?item=`, `?colour=`, `?at=<site>`).
 * Where it lies first, then how much and for whom; a press on a row opens it beside the list, with everything that is done with it. The long
 * list of before (every column, every filter, a past day) stays behind the dots.
 */
export function NowPage() {
  const api = useOfficeApi()
  const session = useOfficeSession()
  const scope = useOfficeScope()
  const router = useRouter()
  const pathname = usePathname()
  const params = useSearchParams()
  const say = useSay()
  const narrow = useNarrow()
  const prefix = companyPrefix(session.company?.code ?? '')
  const companyId = session.company?.id ?? null
  const rights = useMemo(() => stockRights(session.permissions), [session.permissions])
  const mayAlways = useMemo(() => buyingRights(session.permissions).always, [session.permissions])
  const counts = useStockCounts()
  const address = useMemo(() => nowAddressOf(params), [params])
  const { open } = address

  const [list, setList] = useState<StockNow | null>(null)
  const [failed, setFailed] = useState(false)
  const [q, setQ] = useState(address.find)
  const [item, setItem] = useState<StockItem | null>(null)
  const [itemFailed, setItemFailed] = useState(false)
  const read = useRef(0)
  const readOne = useRef(0)
  const wanted = useRef(q)
  wanted.current = q
  const siteId = scope.siteId

  const load = useCallback(async () => {
    const id = ++read.current
    try {
      const value = await readNow(api, { siteId, q: wanted.current })
      if (id !== read.current) return
      setList(value)
      setFailed(false)
    } catch {
      if (id === read.current) setFailed(true)
    }
  }, [api, siteId])
  useEffect(() => {
    const timer = setTimeout(() => void load(), q ? 300 : 0)
    return () => clearTimeout(timer)
  }, [load, q])

  const [openSite, openItem, openColour] = [open?.siteId ?? null, open?.itemId ?? null, open?.colourId ?? null]
  const loadItem = useCallback(async () => {
    const id = ++readOne.current
    if (!openSite || !openItem) return setItem(null)
    try {
      const value = await readItem(api, { siteId: openSite, itemId: openItem, colourId: openColour })
      if (id !== readOne.current) return
      setItem(value)
      setItemFailed(false)
    } catch {
      if (id === readOne.current) setItemFailed(true)
    }
  }, [api, openColour, openItem, openSite])
  useEffect(() => {
    setItem(null)
    setItemFailed(false)
    void loadItem()
  }, [loadItem])

  // A link that names only the material: its row opens as soon as the list is here; Today's "Order it" (`?buy=1`) opens the window that orders it too.
  const { seek } = address
  const asksToBuy = params?.get('buy') === '1'
  const orders = useRef<(ref: ItemRef) => void>(() => undefined)
  /** Followed once: the list may be read again before the address says so. */
  const followed = useRef(false)
  useEffect(() => {
    if (!seek) followed.current = false
    if (!seek || !list || followed.current) return
    followed.current = true
    const row = soughtRow(list.rows, seek)
    router.replace(`${pathname}${nowQueryOf({ ...address, open: row ? refOf(row) : null })}`, { scroll: false })
    if (row && asksToBuy && stillToAsk(row.cover, 'ORDER')) orders.current(refOf(row))
  }, [address, asksToBuy, list, pathname, router, seek])

  const again = useCallback(() => {
    void load()
    void loadItem()
  }, [load, loadItem])
  const soon = useCoalesced(again, 1000)
  useLive((change) => (EVENTS.some((prefixOf) => change.type.startsWith(prefixOf)) ? soon() : undefined), again)

  const give = useGive({ api, onChanged: again })
  const [aside, setAside] = useState<PlaceHoldPrefill | null>(null)
  const move = useMove({ api, onChanged: again })
  const count = useCount({ api, prefix, onChanged: again })
  const back = useActBack({ api, onChanged: again })
  const buy = useBuyMaterial({ api, prefix, companyId, permissions: session.permissions, onChanged: again })
  const always = useAlways({ api, onChanged: again })
  const goods = useGoodsCame({ api, companyId, onChanged: again })

  const addressOf = (next: Partial<typeof address>) => `${pathname}${nowQueryOf({ ...address, find: q, ...next })}`
  const go = (next: Partial<typeof address>) => router.replace(addressOf(next), { scroll: false })
  const buyIt = (ref: ItemRef) => {
    const from = (value: StockItem) => buy.buy({ companyId: value.site.companyId, siteId: value.site.id, item: value.item, colourId: value.colour?.id ?? null, name: thingName(value), supplier: value.supplier, missing: numberToBuy(value.cover, buy.way), uom: value.item.baseUom, needDate: value.short?.day ?? null, reason: value.short && stillToAsk(value.cover, buy.way) ? say.t('now.buyWhy', { order: value.short.orderNumber }) : null })
    if (item && item.item.id === ref.itemId && item.site.id === ref.siteId && (item.colour?.id ?? null) === ref.colourId) return from(item)
    void readItem(api, ref)
      .then(from)
      .catch(() => setFailed(true))
  }

  // Only who orders: somebody who asks reads the row first.
  orders.current = (ref) => (buy.way === 'ORDER' ? buyIt(ref) : undefined)

  const onAction = (action: NowAction): void => {
    switch (action.type) {
      case 'find':
        return setQ(action.q)
      case 'found':
        return q.trim() === address.find ? undefined : go({ find: q })
      case 'show':
        return go({ show: action.show })
      case 'open':
        // On a phone the thing stands in the place of the list: the phone's own Back leads to the list again.
        return narrow && action.ref && !open ? router.push(addressOf({ open: action.ref }), { scroll: false }) : go({ open: action.ref })
      case 'buy':
        return buyIt(action.ref)
      case 'give':
        return give.open(action.ref)
      case 'aside':
        return setAside({ subjectType: 'Lot', subjectIds: [action.lotId] })
      case 'move':
        return move.open(action.ref, action.source ?? (address.show === 'hold' ? FROM_HOLD : undefined))
      case 'count':
        return count.open(action.scope)
      case 'countPlace': {
        const sites = session.sites.filter((site) => siteId === null || site.id === siteId)
        return sites.length > 0 ? count.open(sites) : undefined
      }
      case 'always':
        return always.open({ siteId: action.ref.siteId, itemId: action.ref.itemId, itemColourId: action.ref.colourId })
      case 'goods':
        return goods.open()
      case 'undo':
        return back.undo(action.act)
      case 'takeBack':
        return back.ask(action.act)
      case 'retry':
        return again()
    }
  }

  return (
    <>
      <NowView
        model={{ prefix, permissions: session.permissions, rights: { ...rights, buy: buy.way, always: mayAlways }, counts, list, failed, q, show: address.show, open, item, itemFailed, undoing: back.undoing, manySites: siteId === null && (list?.sites.length ?? 0) > 1 }}
        say={say}
        onAction={onAction}
      />
      {give.element}
      {aside ? <PlaceHold open prefill={aside} onClose={() => setAside(null)} onPlaced={again} /> : null}
      {move.element}
      {count.element}
      {back.element}
      {buy.element}
      {always.element}
      {goods.element}
    </>
  )
}
