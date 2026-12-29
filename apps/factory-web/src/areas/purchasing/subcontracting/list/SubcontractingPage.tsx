'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { usePathname, useRouter, useSearchParams } from 'next/navigation'
import { isApiError } from '../../../../lib/api/errors'
import { newIdempotencyKey } from '../../../../lib/api/client'
import { useT } from '../../../../lib/i18n/provider'
import { useOfficeApi, useOfficeSession } from '../../../../lib/session/context'
import { WithMessages } from '../../../../record-panels/i18n'
import { downloadText, useCoalesced, useLive } from '../../../_shared/buying/hooks'
import { csvOf, readProblem, writeProblem } from '../../../_shared/buying/model'
import { createOrder, findWorkOrders, findWorkshops, listOrders, orderCounts, outsideOperations, workshopStock, type OrderRow, type TileCounts, type WorkOrderChoice, type WorkshopStock } from '../api'
import { addressOf, addressText, orderQuery, ORDERS_BAR, subcontractCan, words, type PageAddress, type Words } from '../model'
import { defaultPicks, NO_NEW_ORDER, newOrderBody, newOrderHeld, newOrderRefusal, workshopOf, type NewOrderDraft, type SubcontractingModel } from './list-model'
import { stockKey, stockRowsOf } from './view/StockSection'
import { SubcontractingView } from './view/SubcontractingView'
// B-W2b-344: the Balance open tile and its saved view, days out beside the stock.
import { openBalances, subcontractorAgeing, type Ageing, type OpenBalances } from '../depth/api'
import { ageingKey, daysOutBy, DEPTH } from '../depth/model'
import { pageTimeZone, pageDayOf } from '../../../../lib/i18n/clock'
import { counted } from '@nexus/factory-domain/product/units/words'
import { useUpdates } from '../../../../shell/live/use-updates'


/**
 * `/w/<company>/purchasing/subcontracting` (SCR-128; `?show=stock` SCR-129): the orders of the saved view (`?view=`, the
 * tiles' filters), the search (`?q=`), 50 a page with "Show more", the tiles (GET …/orders/counts), the stock at the
 * workshops when shown, and live subcontract_order.* events behind "N updates · Show". `?new=1` opens New subcontract
 * order; the draft it makes opens on its Operations & quantities.
 */
export function SubcontractingPage() {
  return (
    <WithMessages namespaces={['subcontracting', 'lists', DEPTH]}>
      <Container />
    </WithMessages>
  )
}

function Container() {
  const t = useT('subcontracting')
  const depth = useT(DEPTH)
  const api = useOfficeApi()
  const session = useOfficeSession()
  const router = useRouter()
  const pathname = usePathname()
  const params = useSearchParams()
  const prefix = pathname.replace(/\/purchasing\/subcontracting\/?$/, '')
  const can = useMemo(() => subcontractCan(session.permissions), [session.permissions])
  const here = addressOf(params)
  const { view, show, q, f, f2, f3 } = here
  // N33: what the tiles count under: the orders' bar without its status, which each tile picks itself.
  const tilesUnder = ORDERS_BAR.counts(here)
  const newAsked = params?.get('new') === '1'

  const [rows, setRows] = useState<SubcontractingModel['rows']>({ items: null, more: false, problem: null })
  const [cursor, setCursor] = useState<string | null>(null)
  const [counts, setCounts] = useState<TileCounts | null>(null)
  const [countsProblem, setCountsProblem] = useState<string | null>(null)
  const [stock, setStock] = useState<{ value: WorkshopStock | null; problem: string | null }>({ value: null, problem: null })
  const [balances, setBalances] = useState<{ value: OpenBalances | null; problem: string | null }>({ value: null, problem: null })
  const [balanceTile, setBalanceTile] = useState<number | null | undefined>(undefined) // N33
  const [balanceRows, setBalanceRows] = useState<SubcontractingModel['balanceRows']>({ items: null, more: false, problem: null })
  const [ageing, setAgeing] = useState<{ value: Ageing | null; problem: string | null }>({ value: null, problem: null })
  const [stockQ, setStockQ] = useState('')
  const [asOf, setAsOf] = useState<string | null>(null)
  const [updates, setUpdates, news] = useUpdates()
  const [slow, setSlow] = useState(false)
  const [notice, setNotice] = useState<SubcontractingModel['notice']>(null)
  const [draft, setDraft] = useState<NewOrderDraft | null>(null)
  const draftRef = useRef<NewOrderDraft | null>(null)
  draftRef.current = draft
  const createKey = useRef<string | null>(null)
  const readId = useRef(0)
  const countsId = useRef(0) // N33
  const stockId = useRef(0) // N33

  const address = useCallback((next: Partial<PageAddress>) => `${pathname}${addressText({ show, view, q, f, f2, f3, ...next })}`, [pathname, show, view, q, f, f2, f3])
  // N33: a pick in a bar keeps the page where it is.
  const go = (next: Partial<PageAddress>) => router.replace(address(next), { scroll: false })

  const loadCounts = useCallback(() => {
    if (!can.view) return
    const id = ++countsId.current
    orderCounts(api, { q: q.trim(), f: tilesUnder })
      .then((value) => {
        if (id !== countsId.current) return
        setCounts(value)
        setCountsProblem(null)
      })
      .catch((error: unknown) => id === countsId.current && setCountsProblem(readProblem(error)))
    // B-W2b-344: every job with material open (the Balance open tile's count, the grid's Balance open).
    openBalances(api)
      .then((value) => setBalances({ value, problem: null }))
      .catch((error: unknown) => setBalances({ value: null, problem: readProblem(error) }))
    // N33: the tile counts what its press shows; the column beside each order keeps the whole read.
    if (!q.trim() && !f3) setBalanceTile(undefined)
    else {
      openBalances(api, { open: true, q, f: f3 })
        .then((value) => id === countsId.current && setBalanceTile(value.counts.balanceOpen))
        .catch(() => id === countsId.current && setBalanceTile(null))
    }
  }, [api, can.view, q, tilesUnder, f3])

  const load = useCallback(async () => {
    if (!can.view) return
    const id = ++readId.current
    loadCounts()
    if (view === 'balance') {
      // B-W2b-344: the tile's saved view is the API's own filter (every piece back, material still open).
      try {
        const value = await openBalances(api, { open: true, q, f: f3 })
        if (id !== readId.current) return
        setBalanceRows({ items: value.items, more: false, problem: null })
        setAsOf(new Date().toISOString())
        setUpdates(0)
      } catch (error) {
        if (id !== readId.current) return
        setBalanceRows({ items: null, more: false, problem: readProblem(error) })
      }
      return
    }
    try {
      const page = await listOrders(api, orderQuery(view, q, null, f))
      if (id !== readId.current) return
      setRows({ items: page.items, more: page.nextCursor !== null, problem: null })
      setCursor(page.nextCursor)
      setAsOf(new Date().toISOString())
      setUpdates(0)
    } catch (error) {
      if (id !== readId.current) return
      setRows({ items: null, more: false, problem: readProblem(error) })
    }
  }, [api, can.view, view, q, f, f3, loadCounts])

  const loadStock = useCallback(async () => {
    if (!can.view) return
    // B-W2b-344: the days out of the same stock lines, read beside it (a failed read leaves the stock drawn).
    subcontractorAgeing(api)
      .then((value) => setAgeing({ value, problem: null }))
      .catch((error: unknown) => setAgeing({ value: null, problem: readProblem(error) }))
    const id = ++stockId.current
    try {
      const value = await workshopStock(api, { f: f2 })
      if (id === stockId.current) setStock({ value, problem: null })
    } catch (error) {
      if (id === stockId.current) setStock({ value: null, problem: readProblem(error) })
    }
  }, [api, can.view, f2])

  useEffect(() => {
    setRows({ items: null, more: false, problem: null })
    setBalanceRows({ items: null, more: false, problem: null })
    void load()
  }, [load])

  useEffect(() => {
    if (show === 'stock') void loadStock()
  }, [show, loadStock])

  // "Still loading…" after about a second (the design's slow note); never while a read failed.
  useEffect(() => {
    setSlow(false)
    const timer = setTimeout(() => setSlow(true), 1000)
    return () => clearTimeout(timer)
  }, [view, q, show])

  const more = useCallback(async () => {
    if (!cursor) return
    const id = readId.current
    try {
      const page = await listOrders(api, orderQuery(view, q, cursor, f))
      if (id !== readId.current) return // N33: the list changed meanwhile: these rows are of the old filters
      setRows((current) => ({ items: [...(current.items ?? []), ...page.items.filter((row) => !current.items?.some((seen) => seen.id === row.id))], more: page.nextCursor !== null, problem: null }))
      setCursor(page.nextCursor)
    } catch (error) {
      if (id === readId.current) setNotice({ tone: 'danger', words: words(readProblem(error)) })
    }
  }, [api, cursor, view, q, f])

  // Live: an order changed somewhere → "N updates · Show" (rows never move under the cursor); the tiles follow at once.
  const recount = useCoalesced(() => loadCounts(), 800)
  const restock = useCoalesced(() => void loadStock(), 1200)
  const live = useLive(
    (change) => {
      if (!change.type.startsWith('subcontract_order.')) return
      news(change)
      recount()
      if (show === 'stock' && (change.type === 'subcontract_order.kit_sent' || change.type === 'subcontract_order.received' || change.type === 'subcontract_order.kit_returned' || change.type === 'subcontract_order.balance_booked')) restock()
    },
    () => {
      void load()
      if (show === 'stock') void loadStock()
    },
    can.view,
  )

  // ---- New subcontract order -----------------------------------------------------------------------------------------------

  const searchWorkOrders = useCallback(
    (text: string) => {
      setDraft((current) => (current ? { ...current, query: text, workOrders: null, workOrdersProblem: null } : current))
      findWorkOrders(api, text)
        .then((found) => setDraft((current) => (current && current.query === text ? { ...current, workOrders: found } : current)))
        .catch((error: unknown) => setDraft((current) => (current && current.query === text ? { ...current, workOrders: [], workOrdersProblem: readProblem(error) } : current)))
    },
    [api],
  )

  const openNew = useCallback(() => {
    createKey.current = newIdempotencyKey()
    setDraft({ ...NO_NEW_ORDER })
    searchWorkOrders('')
  }, [searchWorkOrders])

  useEffect(() => {
    if (newAsked && !draft && can.manage) openNew()
    // Only when the address asks.
  }, [newAsked])

  const closeNew = useCallback(() => {
    setDraft(null)
    if (newAsked) router.replace(address({}))
  }, [address, newAsked, router])

  const pickWorkOrder = useCallback(
    (choice: WorkOrderChoice | null) => {
      if (!choice) {
        setDraft((current) => (current ? { ...NO_NEW_ORDER, query: current.query, workOrders: current.workOrders } : current))
        return
      }
      setDraft((current) => (current ? { ...current, workOrder: choice, outside: null, outsideProblem: null, picked: [], workshop: null, problem: null } : current))
      outsideOperations(api, choice.id)
        .then((outside) => setDraft((current) => (current && current.workOrder?.id === choice.id ? { ...current, outside, picked: defaultPicks(outside) } : current)))
        .catch((error: unknown) => setDraft((current) => (current && current.workOrder?.id === choice.id ? { ...current, outsideProblem: readProblem(error) } : current)))
    },
    [api],
  )

  const searchOthers = useCallback(
    (text: string) => {
      setDraft((current) => (current ? { ...current, otherQuery: text, others: null } : current))
      findWorkshops(api, text)
        .then((found) => setDraft((current) => (current && current.otherQuery === text ? { ...current, others: found } : current)))
        .catch(() => setDraft((current) => (current && current.otherQuery === text ? { ...current, others: [] } : current)))
    },
    [api],
  )

  const create = useCallback(async () => {
    const current = draftRef.current
    if (!current || newOrderHeld(current, can)) return
    const key = createKey.current ?? newIdempotencyKey()
    createKey.current = key
    setDraft({ ...current, busy: true, problem: null })
    try {
      const order = await createOrder(api, newOrderBody(current), key)
      setDraft(null)
      router.push(`${prefix}/purchasing/subcontracting/${order.id}?tab=ops`)
    } catch (error) {
      const name = workshopOf(current)?.name ?? ''
      const problem: Words = writeProblem(error, (paths, info) => newOrderRefusal(paths, info.kind, isApiError(error) ? error.english : '', name))
      // A refused create used no number: the next try is a new request.
      createKey.current = newIdempotencyKey()
      setDraft((latest) => (latest ? { ...latest, busy: false, problem } : latest))
    }
  }, [api, can, prefix, router])

  // ---- export --------------------------------------------------------------------------------------------------------------------

  const exportRows = useCallback(
    (ids: string[]) => {
      const picked = (rows.items ?? []).filter((row: OrderRow) => ids.includes(row.id))
      const header = ['number', 'status', 'workshop', 'workOrder', 'style', 'services', 'ordered', 'sent', 'backGood', 'backDefective', 'scrapped', 'kit', 'expectedBack', ...(can.cost ? ['fee', 'currency'] : []), 'site'].map((column) => t(`csv.${column}`))
      const csvRows = picked.map((row) => [
        row.number,
        t(`status.${row.status}`),
        row.workshop.name,
        row.workOrder.number,
        row.workOrder.style.code,
        row.services.map((service) => service.code).join(' '),
        row.pieces.ordered,
        row.pieces.sent,
        row.pieces.backGood,
        row.pieces.backDefective,
        row.pieces.scrapped,
        t(`kit.${row.kit.state}`),
        row.expectedBackDate ?? '',
        ...(can.cost ? [row.netAmount === undefined ? '' : (row.netAmount / 100).toFixed(2), row.currency] : []),
        row.site.code,
      ])
      downloadText(`subcontract-orders-${pageDayOf(new Date())}.csv`, csvOf(header, csvRows))
    },
    [rows.items, can.cost, t],
  )

  const exportStock = useCallback(
    (keys: string[]) => {
      const all = stock.value ? stockRowsOf(stock.value.rows, stockQ) : []
      const picked = all.filter((row) => keys.includes(stockKey(row)))
      const days = daysOutBy(ageing.value)
      const header = [t('stock.col.workshop'), t('csv.site'), t('stock.col.material'), t('stock.col.lot'), t('stock.col.quantity'), 'UoM', ...(can.cost ? [t('stock.col.value'), t('csv.currency')] : []), t('stock.col.lastSent'), t('stock.col.daysOut')]
      const csvRows = picked.map((row) => [
        row.workshop.name,
        row.site.code,
        `${row.item.code} ${row.item.name}${row.colour ? ` ${row.colour.code}` : ''}`,
        row.lot?.code ?? row.hide?.code ?? '',
        row.onHand,
        row.item.baseUom,
        ...(can.cost ? [row.value === null || row.value === undefined ? '' : (row.value / 100).toFixed(2), row.currency] : []),
        row.lastSentAt?.slice(0, 10) ?? '',
        days.get(ageingKey(row))?.daysOut ?? '',
      ])
      downloadText(`stock-at-subcontractors-${pageDayOf(new Date())}.csv`, csvOf(header, csvRows))
    },
    [stock.value, stockQ, can.cost, t, ageing.value],
  )

  const exportBalances = useCallback(
    (orderIds: string[]) => {
      const picked = (balanceRows.items ?? []).filter((row) => orderIds.includes(row.order.id))
      const header = [t('csv.number'), t('csv.status'), t('csv.workshop'), t('csv.workOrder'), depth('balanceView.col.open'), depth('balanceView.col.lines'), depth('balanceView.col.oldest'), depth('balanceView.col.daysOut')]
      const csvRows = picked.map((row) => [
        row.order.number,
        t(`status.${row.order.status}`),
        row.order.workshop.name,
        row.order.workOrder.number,
        row.open.map((entry) => `${counted(entry.quantity, depth(`uom.${entry.uom}`))}`).join(' + '),
        `${row.openLines}/${row.kitLines}`,
        row.oldestSentAt?.slice(0, 10) ?? '',
        row.daysOut ?? '',
      ])
      downloadText(`balance-open-${pageDayOf(new Date())}.csv`, csvOf(header, csvRows))
    },
    [balanceRows.items, depth, t],
  )

  const model: SubcontractingModel = {
    prefix,
    can,
    show,
    view,
    q,
    // N33
    filter: ORDERS_BAR.term(here),
    stockFilter: f2,
    balanceFilter: f3,
    balanceTile,
    rows,
    counts,
    countsProblem,
    stock,
    balances,
    balanceRows,
    ageing,
    stockQ,
    asOf,
    live,
    updates,
    notice,
    newOrder: draft,
    timeZone: pageTimeZone(),
    slow,
  }

  return (
    <SubcontractingView
      model={model}
      actions={{
        onShow: (next) => go({ show: next }),
        // N33: a tile pressed on the stock shows its orders.
        onView: (next) => go({ ...ORDERS_BAR.view(here, next), show: 'orders' }),
        onSearch: (next) => go({ q: next }),
        onFilter: (grid, term) => go(grid === 'f' ? ORDERS_BAR.change(here, term) : { [grid]: term }),
        onClear: () => go(view === 'balance' ? { q: '', f3: '' } : { view: 'open', q: '', f: '' }),
        onMore: () => void more(),
        onRetry: () => void load(),
        onRetryStock: () => void loadStock(),
        onRetryBalances: () => loadCounts(),
        onRetryAgeing: () => void loadStock(),
        onExportBalances: exportBalances,
        onShowUpdates: () => void load(),
        onExport: exportRows,
        onExportStock: exportStock,
        onStockSearch: setStockQ,
        // B-W2b-344: a row of the Balance open view opens on the order's Material balance.
        onOpen: (id) => router.push(`${prefix}/purchasing/subcontracting/${id}${view === 'balance' ? '?tab=balance' : ''}`),
        onDismissNotice: () => setNotice(null),
        onNew: (open) => (open ? (can.manage ? openNew() : undefined) : closeNew()),
        newOrder: {
          onQuery: searchWorkOrders,
          onWorkOrder: pickWorkOrder,
          onToggle: (operationId, on) =>
            setDraft((current) => {
              if (!current?.outside) return current
              const left = Math.max(0, current.outside.cells.reduce((sum, cell) => sum + cell.quantity, 0) - (current.outside.operations.find((entry) => entry.id === operationId)?.ordered ?? 0))
              const picked = on ? [...current.picked.filter((entry) => entry.operationId !== operationId), { operationId, pieces: String(left) }] : current.picked.filter((entry) => entry.operationId !== operationId)
              return { ...current, picked, problem: null }
            }),
          onPieces: (operationId, pieces) => setDraft((current) => (current ? { ...current, picked: current.picked.map((entry) => (entry.operationId === operationId ? { ...entry, pieces } : entry)), problem: null } : current)),
          onWorkshop: (workshop) => setDraft((current) => (current ? { ...current, workshop, problem: null } : current)),
          onOther: (open) => {
            setDraft((current) => (current ? { ...current, otherOpen: open } : current))
            if (open) searchOthers('')
          },
          onOtherQuery: searchOthers,
          onReturnDate: (day) => setDraft((current) => (current ? { ...current, returnDate: day } : current)),
          onPlanKit: (on) => setDraft((current) => (current ? { ...current, planKit: on } : current)),
          onNote: (note) => setDraft((current) => (current ? { ...current, note } : current)),
          onCreate: () => void create(),
        },
      }}
    />
  )
}
