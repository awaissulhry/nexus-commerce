'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { usePathname, useRouter, useSearchParams } from 'next/navigation'
import { useLocale, useT } from '../../../../lib/i18n/provider'
import { useOfficeApi, useOfficeSession } from '../../../../lib/session/context'
import { WithMessages } from '../../../../record-panels/i18n'
import { downloadText, useCoalesced, useLive } from '../../../_shared/buying/hooks'
import { stayLong } from '../../../_shared/stay-long'
import { buyingCan, csvOf, part, phrase, readProblem, startOfDayIn, type Part } from '../../../_shared/buying/model'
import { EVERY_COMPANY, useSheetImport } from '../../../products/styles/import/sheet-import'
import { hideListSummary, type HideListSummary } from '../daily-api'
import { dailyCan, hideListHeld, NAMESPACE, readSay } from '../daily-model'
import { countReceipts, expectedPage, listReceipts, type ReceiptCounts } from '../api'
import { addressOf, addressText, RECEIPT_BAR, receiptQuery, type ReceiptsAddress, type ReceiptsListModel } from '../model'
import { ReceiptsListView } from './view/ReceiptsListView'
// B-W2b-182 (SCM-110): the inbound board and its switch.
import { InboundBoard, useInboundOn } from '../inbound/InboundBoard'
import { InboundMenu } from '../inbound/view/InboundBoardView'
import { pageTimeZone, pageDayOf } from '../../../../lib/i18n/clock'
import { counted } from '@nexus/factory-domain/product/units/words'
import { useUpdates } from '../../../../shell/live/use-updates'


/**
 * `/w/<company>/warehouse/receipts` (SCR-063): the view (`?view=expected|posted|today|waiting|reversed|all`, the API's
 * `?status=` too), the search (`?q=`) and the filter bars (N33: `?f=` of the receipts, `?f2=` of the expected lines) in the address; the receipts 50 a page with "Show more", the order lines still
 * to receive (inventory.receive), the tiles' counts, and live inventory.receipt_* and purchase_order.* events behind
 * "N updates · Show". Receive opens the receiving page (`/warehouse/receipts/new?order=…`).
 */
export function ReceiptsPage() {
  return (
    <WithMessages namespaces={['buying', 'lists', NAMESPACE, 'admin-import', 'admin']}>
      <ReceiptsContainer />
    </WithMessages>
  )
}

function ReceiptsContainer() {
  const t = useT('buying')
  const td = useT(NAMESPACE)
  const locale = useLocale()
  const api = useOfficeApi()
  const session = useOfficeSession()
  const router = useRouter()
  const pathname = usePathname()
  const params = useSearchParams()
  const prefix = pathname.replace(/\/warehouse\/receipts\/?$/, '')
  const can = useMemo(() => buyingCan(session.permissions), [session.permissions])
  const asked = params?.toString() ?? ''
  const address = useMemo(() => addressOf(new URLSearchParams(asked), can.receive), [asked, can.receive])
  const { view, q, f2 } = address
  // N33: the receipts' filter bar, and without its status for the tiles (each picks its own); `f2` is the expected lines' bar.
  const f = RECEIPT_BAR.term(address)
  const countsTerm = RECEIPT_BAR.counts(address)
  const postedFrom = useMemo(() => startOfDayIn(pageTimeZone()), [])

  const [rows, setRows] = useState<ReceiptsListModel['rows']>({ items: null, more: false, problem: null })
  const [expected, setExpected] = useState<ReceiptsListModel['expected']>({ items: null, problem: null })
  const [cursor, setCursor] = useState<string | null>(null)
  const [expectedCursor, setExpectedCursor] = useState<string | null>(null)
  const [counts, setCounts] = useState<ReceiptCounts | null>(null)
  const [asOf, setAsOf] = useState<string | null>(null)
  const [updates, setUpdates, news] = useUpdates()
  const [notice, setNotice] = useState<ReceiptsListModel['notice']>(null)
  const readId = useRef(0)
  const countsId = useRef(0)
  const expectedId = useRef(0)

  const go = (next: Partial<ReceiptsAddress>) => router.replace(stayLong(addressText(pathname, { ...address, ...next })), { scroll: false })

  const loadCounts = useCallback(() => {
    const id = ++countsId.current
    countReceipts(api, postedFrom, q, countsTerm)
      .then((next) => id === countsId.current && setCounts(next))
      .catch(() => id === countsId.current && setCounts(null))
  }, [api, postedFrom, q, countsTerm])

  // N33: the search and the bar ask every open order (the screen searched the first orders read); an older answer is never shown.
  const loadExpected = useCallback(() => {
    if (!can.receive) return
    const id = ++expectedId.current
    expectedPage(api, { q, f: f2, cursor: null })
      .then((page) => {
        if (id !== expectedId.current) return
        setExpected({ items: page.lines, more: page.nextCursor !== null, problem: null })
        setExpectedCursor(page.nextCursor)
      })
      .catch((error: unknown) => id === expectedId.current && setExpected({ items: null, problem: readProblem(error) }))
  }, [api, can.receive, q, f2])
  useEffect(() => setExpected({ items: null, problem: null }), [q, f2])

  const load = useCallback(async () => {
    if (!can.stockView) return
    const id = ++readId.current
    loadCounts()
    loadExpected()
    if (view === 'expected') {
      setAsOf(new Date().toISOString())
      setUpdates(0)
      return
    }
    try {
      const page = await listReceipts(api, receiptQuery(view, q, postedFrom, null, f))
      if (id !== readId.current) return
      setRows({ items: page.receipts, more: page.nextCursor !== null, problem: null })
      setCursor(page.nextCursor)
      setAsOf(new Date().toISOString())
      setUpdates(0)
    } catch (error) {
      if (id !== readId.current) return
      setRows({ items: null, more: false, problem: readProblem(error) })
    }
  }, [api, can.stockView, view, q, f, postedFrom, loadCounts, loadExpected])

  useEffect(() => {
    setRows({ items: null, more: false, problem: null })
    void load()
  }, [load])

  const more = useCallback(async () => {
    const at = view === 'expected' ? expectedCursor : cursor
    if (!at) return
    const read = view === 'expected' ? expectedId : readId
    const id = read.current // N33: a page of the old filter never comes under the new one
    try {
      if (view === 'expected') {
        const page = await expectedPage(api, { q, f: f2, cursor: at })
        if (id !== read.current) return
        setExpected((current) => ({ items: [...(current.items ?? []), ...page.lines], more: page.nextCursor !== null, problem: null }))
        setExpectedCursor(page.nextCursor)
        return
      }
      const page = await listReceipts(api, receiptQuery(view, q, postedFrom, at, f))
      if (id !== read.current) return
      setRows((current) => ({ items: [...(current.items ?? []), ...page.receipts.filter((row) => !current.items?.some((seen) => seen.id === row.id))], more: page.nextCursor !== null, problem: null }))
      setCursor(page.nextCursor)
    } catch (error) {
      if (id !== read.current) return
      setNotice({ tone: 'danger', words: phrase(readProblem(error)) })
    }
  }, [api, cursor, expectedCursor, view, q, f, f2, postedFrom])

  // Live: a receipt posted or reversed, or an order's state moved: the tiles and the expected lines follow at once, the
  // receipts wait behind "N updates · Show" (rows never move under the cursor).
  const refresh = useCoalesced(() => {
    loadCounts()
    loadExpected()
  }, 800)
  const live = useLive(
    (change) => {
      if (change.type.startsWith('inventory.receipt_')) {
        news(change)
        refresh()
      } else if (change.type.startsWith('purchase_order.')) refresh()
    },
    () => void load(),
    can.stockView,
  )

  const exportRows = useCallback(
    (ids: string[]) => {
      const picked = (rows.items ?? []).filter((row) => ids.includes(row.id))
      const header = ['number', 'status', 'supplier', 'order', 'ddt', 'ddtDate', 'receivedAt', 'lines', 'lots', 'released', 'hides', 'quantity', ...(can.cost ? ['value', 'currency'] : [])].map((column) => t(`rc.csv.${column}`))
      const csvRows = picked.map((row) => [
        row.number,
        t(`rcStatus.${row.status}`),
        row.supplier.name,
        row.purchaseOrder?.number ?? '',
        row.supplierDdtNumber ?? '',
        row.supplierDdtDate ?? '',
        row.receivedAt,
        row.lines,
        row.lots,
        row.lotsReleased,
        row.hides,
        row.quantities.map((entry) => `${counted(entry.baseQuantity, t(`uom.${entry.uom}`))}`).join(' + '),
        ...(can.cost ? [row.value ? (row.value.valueAmount / 100).toFixed(2) : '', row.value?.currency ?? ''] : []),
      ])
      downloadText(`receipts-${pageDayOf(new Date())}.csv`, csvOf(header, csvRows))
    },
    [rows.items, can.cost, t],
  )

  // ---- B-W2a-63: the tannery's hide list (importer inventory.hideList; one list = one order = ONE receipt) ----
  const dCan = useMemo(() => dailyCan(session.permissions), [session.permissions])
  const companies = useMemo(() => session.companies.map((company) => ({ id: company.id, name: company.name })), [session.companies])
  const sheet = useSheetImport(api, {
    importerKey: 'inventory.hideList',
    // A hide list is received by the order's company: the address's company (the API refuses "every company").
    companyId: session.company?.id ?? EVERY_COMPANY,
    companies,
    everyCompany: td('hideList.everyCompany'),
    rights: { view: dCan.importView, run: dCan.importRun, apply: dCan.importApply, people: false },
    locale: locale === 'en' ? 'en' : 'it',
    onApplied: () => void load(),
  })
  const jobId = sheet.model?.wizard.job?.id ?? null
  const [importId, setImportId] = useState<string | null>(null)
  const [summary, setSummary] = useState<Part<HideListSummary>>({ value: null, problem: null })
  useEffect(() => {
    if (jobId) setImportId(jobId)
  }, [jobId])
  const wizardOpen = sheet.model !== null
  const loadSummary = useCallback(() => {
    if (!importId) return
    setSummary({ value: null, problem: null })
    hideListSummary(api, importId)
      .then((value) => setSummary(part(value)))
      .catch((error: unknown) => setSummary({ value: null, problem: readSay(error) }))
  }, [api, importId])
  useEffect(() => {
    if (!wizardOpen) loadSummary()
  }, [wizardOpen, loadSummary])

  const inbound = useInboundOn()

  const model: ReceiptsListModel = {
    prefix,
    can,
    view,
    q,
    rows,
    expected,
    term: view === 'expected' ? f2 : f,
    counts,
    asOf,
    live,
    updates,
    notice,
    timeZone: pageTimeZone(),
    hideList: { held: hideListHeld(dCan), sheet: sheet.model, summary: importId && !wizardOpen ? { importId, part: summary } : null },
  }

  return (
    <ReceiptsListView
      model={model}
      inbound={{ menu: <InboundMenu on={inbound.on !== false} onToggle={inbound.toggle} />, section: can.stockView && inbound.on === true ? <InboundBoard on prefix={prefix} /> : null }}
      actions={{
        onView: (next) => go(RECEIPT_BAR.view(address, next)),
        onFilter: (term) => go(view === 'expected' ? { f2: term } : RECEIPT_BAR.change(address, term)), // N33
        onClear: () => go(view === 'expected' ? { q: '', f2: '' } : { view: 'all', q: '', f: '' }),
        onSearch: (next) => go({ q: next }),
        onMore: () => void more(),
        onRetry: () => void load(),
        onShowUpdates: () => void load(),
        onOpen: (id) => router.push(`${prefix}/warehouse/receipts/${id}`),
        onReceive: (orderId, lineIds) => {
          const query = new URLSearchParams()
          if (orderId) query.set('order', orderId)
          if (orderId && lineIds && lineIds.length > 0) query.set('lines', lineIds.join(','))
          const qs = query.toString()
          router.push(`${prefix}/warehouse/receipts/new${qs ? `?${qs}` : ''}`)
        },
        onExport: exportRows,
        onDismissNotice: () => setNotice(null),
        hideList: {
          onOpen: () => {
            if (!hideListHeld(dCan)) sheet.open()
          },
          wizard: sheet.actions,
          onRetrySummary: loadSummary,
          onDismiss: () => setImportId(null),
        },
      }}
    />
  )
}
