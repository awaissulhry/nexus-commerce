'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { usePathname, useRouter, useSearchParams } from 'next/navigation'
import { newIdempotencyKey } from '../../../lib/api/client'
import { useLocale } from '../../../lib/i18n/provider'
import { useOfficeApi, useOfficeSession } from '../../../lib/session/context'
import { listSites } from '../../_shared/buying/api'
import { downloadText, useCoalesced, useLive } from '../_shared/hooks'
import { getLedger, getMethod, getStandards, getWorkOrderCost, getWorkOrderCosts, reverseEntry, type CostTiles, type LedgerEntry, type MethodView, type StandardCost, type WorkOrderCostRow, type WorkOrderCosts } from './api'
import { addressOf, costingCanOf, costingHref, liveTouches, periodOf, readProblem, recentMonths, companyToday, rowsQuery, workOrdersCsv, type CostingAddress, type CsvWords } from './model'
import { CostingView, type CostingModel, type CostingPart, type ListPart } from './view/CostingView'
import type { DetailState, ReverseState } from './view/CostDialogs'
// B-W2b-424: Purchase price variance (sec:ppv) and the closed status's live update (page.live "finance.cost.closed → Status").
import { closedTouches } from './closed/model'
import { usePpv } from './ppv/use-ppv'
import { PpvSection } from './ppv/view/PpvSection'
// B-W2b-GB02 (G053): Variances by work order (GET /costing/variances).
import { useVariances } from './variances/use-variances'
import { VariancesSection } from './variances/view/VariancesSection'
// B-W2b-430: the band's Mass cost update.
import { MassCostUpdate } from './mass-update/MassCostUpdate'
import { CostsTop } from '../costs/top/CostsTop'
import '../costs/by-order/costs.css'
import { useUpdates } from '../../../shell/live/use-updates'

/** The "Still loading…" note after about a second (design: GridSheetNote slow). */
const SLOW_MS = 1000
const SEARCH_MS = 300

type Paged<T> = ListPart<T> & { readonly cursor: string | null }
const EMPTY = { rows: null, more: false, problem: null, slow: false, cursor: null } as const

/**
 * `/w/<company>/finance/costing` (SCR-154): reads the work orders with standard vs actual and the tiles (`?f=&q=&site=`),
 * the frozen standards in force at the period's end, the cost ledger of the period (`?month=`, else this month), the
 * company's costing method, and the company's sites for the scope; counts the live cost events behind "N updates · Show";
 * opens a work order's cost (`?open=`, J / K over the list); reverses a ledger entry with its reason (one Idempotency-Key
 * per attempt; a refusal is said in the dialog). Without costing.view it asks the API nothing (the view says why).
 */
export function CostingPage() {
  const api = useOfficeApi()
  const session = useOfficeSession()
  const router = useRouter()
  const pathname = usePathname()
  const params = useSearchParams()
  const locale = useLocale()
  const prefix = pathname.replace(/\/finance\/costing\/?$/, '')
  const can = useMemo(() => costingCanOf(session.permissions), [session.permissions])
  const address = useMemo(() => addressOf(params), [params])
  const companyId = session.company?.id ?? null
  const today = companyToday()
  const period = useMemo(() => periodOf(address.month, today), [address.month, today])
  const months = useMemo(() => recentMonths(today), [today])

  const [workOrders, setWorkOrders] = useState<Paged<WorkOrderCostRow> & { tiles: CostTiles | null }>({ ...EMPTY, tiles: null })
  const [standards, setStandards] = useState<Paged<StandardCost>>(EMPTY)
  const [ledger, setLedger] = useState<Paged<LedgerEntry>>(EMPTY)
  const [method, setMethod] = useState<MethodView | null>(null)
  const [sites, setSites] = useState<Array<{ id: string; code: string }>>([])
  const [readAt, setReadAt] = useState<number | null>(null)
  const [updates, setUpdates, news] = useUpdates()
  const [detail, setDetail] = useState<DetailState | null>(null)
  const [reverse, setReverse] = useState<ReverseState | null>(null)
  const [notice, setNotice] = useState<CostingModel['notice']>(null)
  const asked = useRef(address)
  asked.current = address
  const attempt = useRef<string | null>(null)

  // N33: an answer of filters that no longer stand is dropped, per list.
  const readId = useRef({ workOrders: 0, standards: 0, ledger: 0 })

  const readWorkOrders = useCallback(async () => {
    if (!can.view) return
    const target = asked.current
    const id = ++readId.current.workOrders
    const slow = setTimeout(() => setWorkOrders((current) => (current.rows || current.problem ? current : { ...current, slow: true })), SLOW_MS)
    try {
      const page = await getWorkOrderCosts(api, rowsQuery(target, companyId))
      if (id !== readId.current.workOrders) return
      setWorkOrders({ rows: page.rows, more: page.nextCursor !== null, problem: null, slow: false, cursor: page.nextCursor, tiles: page.tiles })
      setReadAt(Date.now())
      setUpdates(0)
    } catch (error) {
      if (id === readId.current.workOrders) setWorkOrders((current) => ({ ...current, rows: null, problem: readProblem(error), slow: false }))
    } finally {
      clearTimeout(slow)
    }
  }, [api, can.view, companyId])

  const readStandards = useCallback(async () => {
    if (!can.view) return
    const id = ++readId.current.standards
    const slow = setTimeout(() => setStandards((current) => (current.rows || current.problem ? current : { ...current, slow: true })), SLOW_MS)
    try {
      const page = await getStandards(api, { companyId, on: period.to, f: asked.current.f2 })
      if (id !== readId.current.standards) return
      setStandards({ rows: page.standards, more: page.nextCursor !== null, problem: null, slow: false, cursor: page.nextCursor })
    } catch (error) {
      if (id === readId.current.standards) setStandards({ ...EMPTY, problem: readProblem(error) })
    } finally {
      clearTimeout(slow)
    }
  }, [api, can.view, companyId, period.to])

  const readLedger = useCallback(async () => {
    if (!can.view) return
    const id = ++readId.current.ledger
    const slow = setTimeout(() => setLedger((current) => (current.rows || current.problem ? current : { ...current, slow: true })), SLOW_MS)
    try {
      const page = await getLedger(api, { companyId, siteId: asked.current.site, f: asked.current.f3, from: period.from, to: period.to })
      if (id !== readId.current.ledger) return
      setLedger({ rows: page.entries, more: page.nextCursor !== null, problem: null, slow: false, cursor: page.nextCursor })
    } catch (error) {
      if (id === readId.current.ledger) setLedger({ ...EMPTY, problem: readProblem(error) })
    } finally {
      clearTimeout(slow)
    }
  }, [api, can.view, companyId, period.from, period.to])

  const readDetail = useCallback(
    (id: string) => {
      setDetail({ id, value: null, problem: null })
      getWorkOrderCost(api, id)
        .then((value) => setDetail((current) => (current?.id === id ? { id, value, problem: null } : current)))
        .catch((error: unknown) => setDetail((current) => (current?.id === id ? { id, value: null, problem: readProblem(error) } : current)))
    },
    [api],
  )

  useEffect(() => {
    setWorkOrders({ ...EMPTY, tiles: null })
    void readWorkOrders()
  }, [readWorkOrders, address.f, address.q, address.site])
  useEffect(() => {
    setStandards(EMPTY)
    void readStandards()
  }, [readStandards, address.f2])
  useEffect(() => {
    setLedger(EMPTY)
    void readLedger()
  }, [readLedger, address.site, address.f3])
  useEffect(() => {
    if (!can.view) return
    getMethod(api, companyId)
      .then(setMethod)
      .catch(() => setMethod(null))
  }, [api, can.view, companyId])
  useEffect(() => {
    if (!can.view || !can.sites) return
    listSites(api, companyId)
      .then((found) => setSites(found.map((site) => ({ id: site.id, code: site.code }))))
      .catch(() => setSites([]))
  }, [api, can.view, can.sites, companyId])
  // The cost that is open follows the address (`?open=`; J / K and the back button move it).
  useEffect(() => {
    if (!can.view) return
    if (!address.open) setDetail(null)
    else if (detail?.id !== address.open) readDetail(address.open)
  }, [address.open, can.view])

  const refreshAll = useCallback(() => {
    void readWorkOrders()
    void readLedger()
    void readStandards()
  }, [readWorkOrders, readLedger, readStandards])
  const rereadLedger = useCoalesced(() => void readLedger(), 900)
  const rereadWorkOrders = useCoalesced(() => void readWorkOrders(), 900)
  const live = useLive(
    (change) => {
      // B-W2b-424: a close, an undo or a reopen changes the Status in place.
      if (closedTouches(change)) {
        rereadWorkOrders()
        return
      }
      if (!liveTouches(change)) return
      news(change)
      if (change.type.startsWith('work_order_cost.')) rereadLedger()
    },
    () => refreshAll(),
    can.view,
  )

  // N33: from the address of now: a search typed just before a pick must not write the pick away.
  const go = (next: Partial<CostingAddress>) => router.replace(costingHref(prefix, { ...asked.current, ...next }), { scroll: false })
  const searchTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  useEffect(
    () => () => {
      if (searchTimer.current) clearTimeout(searchTimer.current)
    },
    [],
  )

  const more = async (part: 'workOrders' | 'standards' | 'ledger') => {
    const id = readId.current[part]
    const stale = () => id !== readId.current[part]
    try {
      if (part === 'workOrders' && workOrders.cursor) {
        const page = await getWorkOrderCosts(api, rowsQuery(address, companyId, workOrders.cursor))
        if (stale()) return
        setWorkOrders((current) => ({ ...current, rows: [...(current.rows ?? []), ...page.rows.filter((row) => !current.rows?.some((seen) => seen.workOrder.id === row.workOrder.id))], more: page.nextCursor !== null, cursor: page.nextCursor }))
      }
      if (part === 'standards' && standards.cursor) {
        const page = await getStandards(api, { companyId, on: period.to, f: address.f2, cursor: standards.cursor })
        if (stale()) return
        setStandards((current) => ({ ...current, rows: [...(current.rows ?? []), ...page.standards], more: page.nextCursor !== null, cursor: page.nextCursor }))
      }
      if (part === 'ledger' && ledger.cursor) {
        const page = await getLedger(api, { companyId, siteId: address.site, f: address.f3, from: period.from, to: period.to, cursor: ledger.cursor })
        if (stale()) return
        setLedger((current) => ({ ...current, rows: [...(current.rows ?? []), ...page.entries], more: page.nextCursor !== null, cursor: page.nextCursor }))
      }
    } catch (error) {
      if (!stale()) setNotice({ tone: 'danger', words: { key: readProblem(error) } })
    }
  }

  // N33: "Export this view" is every work order the search and the bar find, not only the rows on screen.
  const exportAll = async (words: CsvWords, fileName: string) => {
    try {
      const every: WorkOrderCostRow[] = []
      for (let cursor: string | null | undefined; cursor !== null; ) {
        const page: WorkOrderCosts = await getWorkOrderCosts(api, rowsQuery(address, companyId, cursor ?? null, 100))
        every.push(...page.rows)
        cursor = page.nextCursor
      }
      downloadText(fileName, workOrdersCsv(every, can, words, locale))
    } catch (error) {
      setNotice({ tone: 'danger', words: { key: readProblem(error) } })
    }
  }

  const retry = (part: CostingPart) => {
    if (part === 'workOrders') void readWorkOrders()
    if (part === 'standards') void readStandards()
    if (part === 'ledger') void readLedger()
    if (part === 'detail' && address.open) readDetail(address.open)
  }

  const submitReverse = (reason: string) => {
    if (!reverse || reverse.busy) return
    const entry = reverse.entry
    attempt.current ??= newIdempotencyKey()
    setReverse({ entry, busy: true, problem: null })
    reverseEntry(api, entry.id, reason, attempt.current)
      .then(() => {
        attempt.current = null
        setReverse(null)
        setNotice({ tone: 'success', words: { key: 'notice.reversed', params: { number: entry.workOrder.number } } })
        refreshAll()
        if (detail?.id === entry.workOrder.id) readDetail(entry.workOrder.id)
      })
      .catch((error: unknown) => {
        attempt.current = null
        setReverse({ entry, busy: false, problem: { key: readProblem(error) } })
      })
  }

  // B-W2b-424
  // B-W2b-GB02 (G053): Reverse… and Post a document… with costing.ledger.manage (the API's right for both).
  const ppv = usePpv(api, can.view, can.cost, companyId, period, locale, prefix, (href) => router.push(href), can.reverse, address.f4)

  // B-W2b-GB02 (G053)
  const variances = useVariances(api, can.view, can.cost, companyId, period, locale, prefix, (href) => router.push(href), address.f5)

  const model: CostingModel = {
    prefix,
    can,
    today,
    address,
    period,
    months,
    sites,
    method,
    workOrders,
    standards,
    ledger,
    readAt,
    live,
    updates,
    detail,
    reverse,
    notice,
  }
  return (
    <div className="fw-cst-table">
      <CostsTop prefix={prefix} tab="plan" />
      <CostingView
        model={model}
        ppv={can.view ? <PpvSection model={ppv.model} prefix={prefix} actions={{ ...ppv.actions, onFilter: (f4) => go({ f4 }) }} /> : null}
        mass={can.view ? <MassCostUpdate prefix={prefix} /> : null /* B-W2b-430 */}
        variances={can.view ? <VariancesSection model={variances.model} prefix={prefix} actions={{ ...variances.actions, onFilter: (f5) => go({ f5 }) }} oneSite={sites.length === 1} /> : null /* B-W2b-GB02 (G053) */}
        actions={{
          onSite: (site) => go({ site }),
          onBar: (next) => go(next),
          onMonth: (month) => go({ month }),
          onSearch: (text) => {
            if (searchTimer.current) clearTimeout(searchTimer.current)
            searchTimer.current = setTimeout(() => go({ q: text.trim() || null }), SEARCH_MS)
          },
          onRetry: retry,
          onMore: (part) => void more(part),
          onShowUpdates: () => refreshAll(),
          onOpen: (id) => go({ open: id }),
          onReverse: (entry) => {
            attempt.current = null
            setReverse(entry ? { entry, busy: false, problem: null } : null)
          },
          onReverseSubmit: submitReverse,
          onExportAll: (words, fileName) => void exportAll(words, fileName),
          onExport: (rows, words, fileName) => downloadText(fileName, workOrdersCsv(rows, can, words, locale)),
          onDismissNotice: () => setNotice(null),
        }}
      />
    </div>
  )
}
