'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { usePathname, useRouter, useSearchParams } from 'next/navigation'
import { useT } from '../../../../lib/i18n/provider'
import type { OverrideInput } from '@nexus/factory-domain/core/overrides'
// owr-ov-f2 (the override kit, BLOCKS F9): a supplier's standing the person may pass asks why in the ONE window.
import { overrideWarningsOf, type OverrideWarning } from '../../../../lib/window-shell/override'
import { DoItAnywayWindow } from '../../../../lib/window-shell/view/DoItAnywayWindow'
import { newIdempotencyKey } from '../../../../lib/api/client'
import { useOfficeApi, useOfficeSession } from '../../../../lib/session/context'
import { WithMessages } from '../../../../record-panels/i18n'
import { findSuppliers, listSites, type SiteOption } from '../../../_shared/buying/api'
import { downloadText, useCoalesced, useLive } from '../../../_shared/buying/hooks'
import { stayLong } from '../../../_shared/stay-long'
import { buyingCan, csvOf, phrase, readProblem, writeProblem } from '../../../_shared/buying/model'
import { createOrder, listOrders, listSupplierReplies, sendChecks, sendMany, type OrderRow, type OrderSummary, type WaitingReply } from '../api'
import { sendManyBody } from '../daily-model'
import { NO_NEW_ORDER, orderQuery, ORDERS_BAR, ordersAddressOf, ordersAddressText, sendWarningsInWords, type NewOrderModel, type OrdersAddress, type OrdersListModel, type SendManyModel } from '../model'
import { OrdersListView } from './view/OrdersListView'
import { typedNumberRefusal } from '../../../admin/documents/override/model'
import { useNumberField } from '../../../admin/documents/override/use-number-field'
// B-W2b-333: the expediting worklist (What it blocks, Confirmed later than needed) and the chase.
import { getWorklist, type WorklistRow } from '../depth/api'
import { DEPTH, depthCanOf, type WorklistPart } from '../depth/model'
import { DEPTH_PREFIX } from '../depth/use-order-depth'
import { useChase } from '../depth/use-chase'
// B-TH-240: Supplier replies (the waiting rows of the page's orders) and the New messages column (one read of the page's rows).
import { REPLIES_PAGES, REPLIES_VIEW, repliesByOrder, showsReplies, type RepliesPart } from './supplier-replies'
import { readUnreadWith } from '../../../../lib/last-message-cell/api'
import { useUnread } from '../../../../lib/last-message-cell/use-unread'
import { pageDayOf } from '../../../../lib/i18n/clock'
import { useUpdates } from '../../../../shell/live/use-updates'

/**
 * `/w/<company>/purchasing/orders` (SCR-058): the orders of the saved view (`?view=`, or the API's own `?status=` and
 * `?waitingOver48h=true` as Today links them) and the search (`?q=`), 50 a page with "Show more", the tiles' counts
 * (the list's summary), the sites (for the site column and New purchase order), and live purchase_order.* events behind
 * "N updates · Show". `?new=1` opens New purchase order; it opens the new draft's studio.
 */
export function OrdersPage() {
  return (
    <WithMessages namespaces={['buying', 'purchasing-orders', DEPTH, 'lists']}>
      <OrdersContainer />
    </WithMessages>
  )
}

function OrdersContainer() {
  const t = useT('buying')
  const api = useOfficeApi()
  const session = useOfficeSession()
  const router = useRouter()
  const pathname = usePathname()
  const params = useSearchParams()
  const prefix = pathname.replace(/\/purchasing\/orders\/?$/, '')
  const can = useMemo(() => buyingCan(session.permissions), [session.permissions])
  const here = ordersAddressOf(params)
  const { view, q, f } = here
  // N33: what the tiles count under: the bar without its status, which each tile picks itself.
  const tilesUnder = ORDERS_BAR.counts(here)
  const newAsked = params?.get('new') === '1'

  const [rows, setRows] = useState<OrdersListModel['rows']>({ items: null, more: false, problem: null })
  const [cursor, setCursor] = useState<string | null>(null)
  const [summary, setSummary] = useState<OrderSummary | null>(null)
  const [sites, setSites] = useState<SiteOption[]>([])
  const [asOf, setAsOf] = useState<string | null>(null)
  const [updates, setUpdates, news] = useUpdates()
  const [notice, setNotice] = useState<OrdersListModel['notice']>(null)
  const [newOrder, setNewOrder] = useState<NewOrderModel | null>(null)
  // B-W2a-69: Send n (one key per dialog: a retry of the same dialog is the same sends).
  const [sendManyState, setSendMany] = useState<SendManyModel | null>(null)
  // B-W2b-333: the lines at risk (one page of the worklist), the Confirmed later than needed view's lines.
  const depthCan = useMemo(() => depthCanOf(session.permissions), [session.permissions])
  const tw = useT(DEPTH)
  const [worklist, setWorklist] = useState<WorklistPart>({ status: 'loading' })
  const [late, setLate] = useState<{ rows: WorklistRow[] | null; more: boolean; problem: string | null }>({ rows: null, more: false, problem: null })
  const lateCursor = useRef<string | null>(null)
  const lateTurn = useRef(0) // N33: an older answer of these lines never lands under newer filters
  const sendManyKey = useRef(newIdempotencyKey())
  const readId = useRef(0)
  // B-W2b-24 (PLT-125): the number the new order will get, or a migrated order's old number (numbering.override).
  const newSite = newOrder?.siteId ? sites.find((entry) => entry.id === newOrder.siteId) : undefined
  const numberField = useNumberField(api, { kind: 'PURCHASE_ORDER', companyId: newSite?.companyId ?? session.company?.id ?? null, mayType: session.permissions.includes('numbering.override'), open: newOrder !== null })

  const address = useCallback((next: Partial<OrdersAddress>) => `${pathname}${ordersAddressText({ view, q, f, ...next })}`, [pathname, view, q, f])
  // N33: a pick in the bar keeps the page where it is.
  const go = (next: Partial<OrdersAddress>) => router.replace(stayLong(address(next)), { scroll: false })

  const load = useCallback(async () => {
    if (!can.poView) return
    const id = ++readId.current
    try {
      const page = await listOrders(api, orderQuery(view, q, null, f))
      if (id !== readId.current) return
      setRows({ items: page.orders, more: page.nextCursor !== null, problem: null })
      setSummary(page.summary)
      setCursor(page.nextCursor)
      setAsOf(new Date().toISOString())
      setUpdates(0)
    } catch (error) {
      if (id !== readId.current) return
      setRows({ items: null, more: false, problem: readProblem(error) })
    }
  }, [api, can.poView, view, q, f])

  useEffect(() => {
    setRows({ items: null, more: false, problem: null })
    void load()
  }, [load])

  // B-W2b-333: the worklist's lines at risk, ranked by the customer orders they put at risk (200 read: "What it blocks").
  const readWorklist = useCallback(() => {
    if (!can.poView) return
    getWorklist(api, { atRisk: true, limit: 200 })
      .then((page) => setWorklist({ status: 'ready', rows: page.rows, complete: page.complete && page.nextCursor === null, confirmedLate: page.tiles.confirmedLate }))
      .catch((error: unknown) => setWorklist({ status: 'error', problem: readProblem(error) }))
  }, [api, can.poView])
  const readLate = useCallback(
    (more = false) => {
      if (!can.poView) return
      if (!more) setLate({ rows: null, more: false, problem: null })
      const turn = more ? lateTurn.current : ++lateTurn.current
      getWorklist(api, { reason: 'CONFIRMED_LATE', q, f, cursor: more ? lateCursor.current : null, limit: 50 })
        .then((page) => {
          if (turn !== lateTurn.current) return
          lateCursor.current = page.nextCursor
          setLate((current) => ({ rows: more ? [...(current.rows ?? []), ...page.rows] : page.rows, more: page.nextCursor !== null, problem: null }))
        })
        .catch((error: unknown) => turn === lateTurn.current && setLate((current) => ({ ...current, problem: readProblem(error) })))
    },
    [api, can.poView, q, f],
  )
  useEffect(() => readWorklist(), [readWorklist])
  // N33: "Confirmed later than needed" counts under the search and the bar; "What it blocks" is read whole (an order's blocks never shrink with a filter).
  const [lateTile, setLateTile] = useState<WorklistPart | null>(null)
  const tileTurn = useRef(0)
  const readLateTile = useCallback(() => {
    const turn = ++tileTurn.current
    if (!can.poView || (!q.trim() && !tilesUnder)) {
      setLateTile(null)
      return
    }
    setLateTile({ status: 'loading' })
    getWorklist(api, { reason: 'CONFIRMED_LATE', q, f: tilesUnder, limit: 1 })
      .then((page) => turn === tileTurn.current && setLateTile({ status: 'ready', rows: [], complete: page.complete, confirmedLate: page.tiles.confirmedLate }))
      .catch((error: unknown) => turn === tileTurn.current && setLateTile({ status: 'error', problem: readProblem(error) }))
  }, [api, can.poView, q, tilesUnder])
  useEffect(() => readLateTile(), [readLateTile])
  useEffect(() => {
    if (view === 'confirmedLate') readLate()
  }, [view, readLate])
  const chase = useChase({
    api,
    onSent: (to) => {
      setNotice({ tone: 'success', words: phrase(`${DEPTH_PREFIX}notice.chased`, { to }) })
      readWorklist()
    },
  })

  useEffect(() => {
    if (!can.sites) return
    listSites(api, session.company?.id ?? null)
      .then(setSites)
      .catch(() => setSites([]))
  }, [api, can.sites, session.company?.id])

  const more = useCallback(async () => {
    if (!cursor) return
    const id = readId.current
    try {
      const page = await listOrders(api, orderQuery(view, q, cursor, f))
      if (id !== readId.current) return // N33: the list changed meanwhile: these rows are of the old filters
      setRows((current) => ({ items: [...(current.items ?? []), ...page.orders.filter((row) => !current.items?.some((seen) => seen.id === row.id))], more: page.nextCursor !== null, problem: null }))
      setCursor(page.nextCursor)
    } catch (error) {
      if (id === readId.current) setNotice({ tone: 'danger', words: phrase(readProblem(error)) })
    }
  }, [api, cursor, view, q, f])

  // Live: an order changed somewhere → "N updates · Show" (rows never move under the cursor); the tiles follow at once.
  const recount = useCoalesced(() => {
    const id = readId.current
    listOrders(api, { ...orderQuery(view, q, null, f), limit: 1 })
      .then((page) => id === readId.current && setSummary(page.summary))
      .catch(() => undefined)
  }, 800)
  const rereadWorklist = useCoalesced(() => {
    readWorklist()
    readLateTile() // N33
  }, 1500)
  // ---- B-TH-240: the conversations that wait on us (Supplier replies) and the reader's own new messages per order -----------------
  // Only for a reader of conversations (threads.read): the API would count 0 for anyone else. The waiting rows are read page by page
  // (≤ 100 each, at most the API's own 1000) and joined to the orders the list gave — never a row of an order not on the page (W27).
  const readsThreads = showsReplies(can)
  const [waitingRows, setWaitingRows] = useState<{ status: 'loading' } | { status: 'ready'; rows: WaitingReply[]; complete: boolean } | { status: 'error'; problem: string }>({ status: 'loading' })
  const repliesId = useRef(0)
  const readReplies = useCallback(async () => {
    if (!readsThreads || view !== REPLIES_VIEW) return
    const id = ++repliesId.current
    try {
      const rows: WaitingReply[] = []
      let next: string | null = null
      let pages = 0
      do {
        const page = await listSupplierReplies(api, { cursor: next })
        rows.push(...page.rows)
        next = page.next
        pages += 1
      } while (next && pages < REPLIES_PAGES)
      if (id === repliesId.current) setWaitingRows({ status: 'ready', rows, complete: next === null })
    } catch (error) {
      if (id === repliesId.current) setWaitingRows({ status: 'error', problem: readProblem(error) })
    }
  }, [api, readsThreads, view])
  useEffect(() => {
    setWaitingRows({ status: 'loading' })
    void readReplies()
  }, [readReplies])
  const replies = useMemo<RepliesPart | null>(() => {
    if (!readsThreads || view !== REPLIES_VIEW) return null
    if (waitingRows.status !== 'ready') return waitingRows
    return { status: 'ready', byOrder: repliesByOrder(waitingRows.rows, rows.items ?? []), complete: waitingRows.complete }
  }, [readsThreads, view, waitingRows, rows.items])
  const [unreadTick, setUnreadTick] = useState(0)
  const unreadRows = useMemo(() => (rows.items ?? []).map((row) => ({ recordType: 'PurchaseOrder', id: row.id })), [rows.items])
  const unread = useUnread(readsThreads ? readUnreadWith(api) : null, unreadRows, unreadTick)
  const rereadReplies = useCoalesced(() => void readReplies(), 1500)
  // ---- end B-TH-240

  const live = useLive(
    (change) => {
      // B-TH-240: a message on any record may change what is new or what waits on us (the counts are read again, the rows wait for Show).
      if (readsThreads && change.type.startsWith('thread.')) {
        setUnreadTick((tick) => tick + 1)
        recount()
        rereadReplies()
        return
      }
      if (!change.type.startsWith('purchase_order.')) return
      news(change)
      recount()
      // B-W2b-333: a re-dated or confirmed line moves the worklist (the rows wait for Show, as the list's).
      if (change.type === 'purchase_order.date_changed' || change.type === 'purchase_order.dates_confirmed' || change.type === 'purchase_order.confirmed') rereadWorklist()
    },
    () => {
      void load()
      setUnreadTick((tick) => tick + 1) // B-TH-240
      void readReplies() // B-TH-240
    },
    can.poView,
  )

  // ?new=1 (Today's New ▾, the band's button): the dialog, once.
  const openNew = useCallback(() => {
    const draft: NewOrderModel = { ...NO_NEW_ORDER, siteId: sites.length === 1 ? sites[0]!.id : null }
    setNewOrder(draft)
    findSuppliers(api, '')
      .then((suppliers) => setNewOrder((current) => (current && current.query === '' ? { ...current, suppliers } : current)))
      .catch((error: unknown) => setNewOrder((current) => (current ? { ...current, suppliers: [], suppliersProblem: readProblem(error) } : current)))
  }, [api, sites])
  useEffect(() => {
    if (newAsked && !newOrder && can.poManage) openNew()
    // Only when the address asks.
  }, [newAsked])

  const searchSuppliers = useCallback(
    (text: string) => {
      setNewOrder((current) => (current ? { ...current, query: text, suppliers: null, suppliersProblem: null } : current))
      findSuppliers(api, text)
        .then((suppliers) => setNewOrder((current) => (current && current.query === text ? { ...current, suppliers } : current)))
        .catch((error: unknown) => setNewOrder((current) => (current && current.query === text ? { ...current, suppliers: [], suppliersProblem: readProblem(error) } : current)))
    },
    [api],
  )

  // owr-ov-f2 (BLOCKS F9): the new draft waiting for its reason (a supplier on hold, blocked or inactive).
  const [override, setOverride] = useState<OverrideWarning[] | null>(null)
  const create = useCallback(async (passed?: OverrideInput) => {
    const draft = newOrder
    if (!draft || draft.busy || !draft.supplier || !draft.siteId) return
    const site = sites.find((entry) => entry.id === draft.siteId)
    const companyId = site?.companyId ?? session.company?.id
    if (!companyId) return
    setNewOrder({ ...draft, busy: true, problem: null })
    try {
      const typed = numberField.typed
      const order = await createOrder(api, { companyId, siteId: draft.siteId, partyId: draft.supplier.id, ...(draft.requestedDate ? { requestedDate: draft.requestedDate } : {}), ...(typed ? { typedNumber: typed } : {}), ...(passed ? { override: passed } : {}) })
      setOverride(null)
      setNewOrder(null)
      router.push(`${prefix}/purchasing/orders/${order.id}?tab=lines`)
    } catch (error) {
      const warnings = overrideWarningsOf(error)
      if (warnings) {
        setNewOrder((current) => (current ? { ...current, busy: false, problem: null } : current))
        setOverride(sendWarningsInWords(warnings, (key) => t(key)))
        return
      }
      setOverride(null)
      // A typed number that clashed meanwhile: the popup opens again on it, saying why.
      const code = typedNumberRefusal(error)
      if (code) {
        numberField.refused(code)
        setNewOrder((current) => (current ? { ...current, busy: false, problem: null } : current))
        return
      }
      setNewOrder((current) => (current ? { ...current, busy: false, problem: writeProblem(error, (_paths, info) => (info.kind === 'conflict' ? phrase('po.new.refused') : null)) } : current))
    }
  }, [api, newOrder, prefix, router, session.company?.id, sites, numberField, t])

  const exportRows = useCallback(
    (ids: string[]) => {
      const picked = (rows.items ?? []).filter((row: OrderRow) => ids.includes(row.id))
      const header = ['number', 'supplier', 'status', 'orderDate', 'need', 'confirmed', 'lines', ...(can.cost ? ['value', 'currency'] : []), 'site'].map((column) => t(`po.csv.${column}`))
      const csvRows = picked.map((row) => [
        row.number,
        row.supplierName,
        t(`poStatus.${row.status}`),
        row.orderDate,
        row.earliestNeedDate ?? '',
        row.latestConfirmedDate ?? '',
        row.lineCount,
        ...(can.cost ? [row.netAmount === undefined ? '' : (row.netAmount / 100).toFixed(2), row.currency] : []),
        sites.find((site) => site.id === row.siteId)?.code ?? '',
      ])
      downloadText(`purchase-orders-${pageDayOf(new Date())}.csv`, csvOf(header, csvRows))
    },
    [rows.items, can.cost, sites, t],
  )

  const readCards = useCallback(
    (orderIds: string[]) => {
      setSendMany((current) => (current ? { ...current, cards: { status: 'loading' }, problem: null } : current))
      sendChecks(api, orderIds)
        .then((cards) => setSendMany((current) => (current && current.orderIds === orderIds ? { ...current, cards: { status: 'ready', value: cards } } : current)))
        .catch((error: unknown) => setSendMany((current) => (current && current.orderIds === orderIds ? { ...current, cards: { status: 'error', problem: readProblem(error) } } : current)))
    },
    [api],
  )

  const openSendMany = useCallback(
    (orderIds: string[] | null) => {
      if (!orderIds || orderIds.length === 0) {
        setSendMany(null)
        return
      }
      sendManyKey.current = newIdempotencyKey()
      setSendMany({ orderIds, cards: { status: 'loading' }, confirmBy: {}, message: '', sending: false, outcomes: null, problem: null })
      readCards(orderIds)
    },
    [readCards],
  )

  const sendAll = useCallback(async () => {
    const dialog = sendManyState
    if (!dialog || dialog.sending || dialog.cards.status !== 'ready') return
    const orders = sendManyBody(dialog.cards.value, dialog.confirmBy)
    if (orders.length === 0) return
    setSendMany({ ...dialog, sending: true, problem: null })
    try {
      const outcomes = await sendMany(api, { orders, message: dialog.message.trim() || null }, sendManyKey.current)
      setSendMany((current) => (current ? { ...current, sending: false, outcomes } : current))
      void load()
    } catch (error) {
      setSendMany((current) => (current ? { ...current, sending: false, problem: writeProblem(error) } : current))
    }
  }, [api, sendManyState, load])

  // B-W2b-333: the Confirmed later than needed view's rows as CSV (no money, no customer name).
  const exportLate = useCallback(
    (picked: WorklistRow[]) => {
      const header = [tw('late.csv.order'), tw('late.csv.supplier'), tw('late.csv.line'), tw('late.csv.material'), tw('late.csv.asked'), tw('late.csv.theirs'), tw('late.csv.later'), tw('late.csv.atRisk')]
      const csvRows = picked.map((row) => [
        row.number,
        row.supplierName,
        row.seq,
        `${row.item.code} ${row.item.name}`,
        row.nextDelivery?.needDate ?? row.needDate,
        row.nextDelivery?.confirmedDate ?? row.confirmedDate ?? '',
        row.confirmedLaterBy,
        row.blocks.entries.filter((entry) => entry.lateBy > 0).map((entry) => entry.salesOrder?.number ?? entry.workOrder?.number ?? '').filter(Boolean).join(' '),
      ])
      downloadText(`confirmed-later-${pageDayOf(new Date())}.csv`, csvOf(header, csvRows))
    },
    [tw],
  )

  const model: OrdersListModel = {
    prefix, can, view, q, filter: ORDERS_BAR.term(here), rows, summary, sites, asOf, live, updates, notice, newOrder: newOrder ? { ...newOrder, number: numberField.model } : null, sendMany: sendManyState, worklist, lateTile, confirmedLate: view === 'confirmedLate' ? late : null, chase: chase.model, depthCan,
    replies, // B-TH-240
    unread: readsThreads ? unread : null, // B-TH-240
  }

  return (
    <>
      <OrdersListView
        model={model}
        actions={{
          onView: (next) => go(ORDERS_BAR.view(here, next)),
          onSearch: (next) => go({ q: next }),
          onFilter: (term) => go(ORDERS_BAR.change(here, term)),
          onClear: () => go({ view: 'all', q: '', f: '' }),
          onMore: () => void more(),
          onRetry: () => {
            void load()
            void readReplies() // B-TH-240
          },
          onShowUpdates: () => {
            void load()
            void readReplies() // B-TH-240
          },
          onExport: exportRows,
          onOpen: (id) => router.push(`${prefix}/purchasing/orders/${id}`),
          onDismissNotice: () => setNotice(null),
          onSendMany: openSendMany,
          chase: { ...chase.actions, onOpen: (order) => chase.open(order) },
          late: { onMore: () => readLate(true), onRetry: () => readLate(), onExport: exportLate },
          sendMany: {
            onConfirmBy: (orderId, confirmBy) => setSendMany((current) => (current ? { ...current, confirmBy: { ...current.confirmBy, [orderId]: confirmBy } } : current)),
            onMessage: (message) => setSendMany((current) => (current ? { ...current, message } : current)),
            onSend: () => void sendAll(),
            onRetry: () => {
              if (sendManyState) readCards(sendManyState.orderIds)
            },
          },
          onNew: (open) => {
            if (open) openNew()
            else {
              setNewOrder(null)
              if (newAsked) router.replace(address({}))
            }
          },
          newOrder: {
            onQuery: searchSuppliers,
            onSupplier: (supplier) => setNewOrder((current) => (current ? { ...current, supplier } : current)),
            onSite: (siteId) => setNewOrder((current) => (current ? { ...current, siteId: siteId || null } : current)),
            onRequestedDate: (requestedDate) => setNewOrder((current) => (current ? { ...current, requestedDate } : current)),
            onCreate: () => void create(),
            number: numberField.actions,
          },
        }}
      />
      {/* owr-ov-f2 (the override kit, BLOCKS F9): a supplier's standing this person may pass, with a reason kept in the history. */}
      <DoItAnywayWindow open={override !== null} onClose={() => setOverride(null)} warnings={override ?? []} act={{ words: t('po.new.create'), run: (passed) => void create(passed), busy: newOrder?.busy ?? false }} />
    </>
  )
}
