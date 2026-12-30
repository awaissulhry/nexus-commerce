'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { usePathname, useRouter, useSearchParams } from 'next/navigation'
import { useLocale } from '../../../lib/i18n/provider'
import { useOfficeApi, useOfficeSession } from '../../../lib/session/context'
import { companyToday } from '../costing/model'
import { downloadText, useLive } from '../_shared/hooks'
import { getMargins, getOrderMargin, type Margins, type OrderMarginRow } from './api'
import { addressOf, liveTouches, marginsCanOf, marginsCsv, marginsHref, marginsQueryOf, pctText, readProblem, stagePhrase, withPick, type CsvWords, type MarginsAddress } from './model'
import { MarginsView, OrderMarginDialog, type MarginsModel, type OrderDetailState } from './view/MarginsView'
// B-W2b-416 (FIN-053): the open order's documents, read beside its profitability.
import { getOrderDocuments } from './documents/api'
import { documentsProblem, type DocumentsState } from './documents/model'
import { useToast } from '@nexus/ui/components'
import { Button } from '@nexus/ui/primitives'
import { ListFilterBar } from '../../../list-frame/filters/ListFilterBar'
import { listFilter } from '../../../list-frame/filters/model'
import { newIdempotencyKey } from '../../../lib/api/client'
import { useT } from '../../../lib/i18n/provider'
import { useUndo } from '../../../lib/undo/use-undo'
import { WithMessages } from '../../../record-panels/i18n'
import { ORDER_MARGIN_FILTERS } from '@nexus/factory-domain/views/filters/lists/finance'
import { DEPTH_NAMESPACE } from './floor/model'
import { CostsTop } from '../costs/top/CostsTop'
import { addCost, setGoal, takeCostOff } from '../costs/by-order/api'
import { mayAdd, mayGoal, minorOf, newLineOf, refusedKey, viewOf, withView, type CostDraft, type CostsView } from '../costs/by-order/model'
import { ByOrderView } from '../costs/by-order/view/ByOrderView'
import { CostPane } from '../costs/by-order/view/CostPane'
import { AddCostWindow, GoalWindow } from '../costs/by-order/view/CostWindows'
import { GroupsView } from '../costs/by-order/view/GroupsView'
import type { MarginHandLine, OrderMargin } from './api'
import { useUpdates } from '../../../shell/live/use-updates'

const SLOW_MS = 1000
const SEARCH_MS = 300

/**
 * `/w/<company>/finance/margins` (SCR-155): reads each order's margin with the tiles and the groups by customer and style
 * (one call: `GET /costing/margins` with the address's filter bar and search), 50 a page with Show
 * more; counts the live cost and order events behind "N updates · Show"; opens one order's profitability (`?open=`, J /
 * K over the list). Without costing.view it asks the API nothing (the view says why).
 * Costs & margins: the short list By order is the page, `?by=group` By customer or product, `?view=table` the big table of before.
 */
export function MarginsPage() {
  return (
    <WithMessages namespaces={['finance-costs', 'finance-margins', DEPTH_NAMESPACE, 'lists']}>
      <Page />
    </WithMessages>
  )
}

function Page() {
  const api = useOfficeApi()
  const session = useOfficeSession()
  const router = useRouter()
  const pathname = usePathname()
  const params = useSearchParams()
  const locale = useLocale()
  const prefix = pathname.replace(/\/finance\/margins\/?$/, '')
  const can = useMemo(() => marginsCanOf(session.permissions), [session.permissions])
  const address = useMemo(() => addressOf(params), [params])
  const companyId = session.company?.id ?? null
  const [margins, setMargins] = useState<{ value: Margins | null; problem: string | null; slow: boolean }>({ value: null, problem: null, slow: false })
  const [rows, setRows] = useState<OrderMarginRow[] | null>(null)
  const [cursor, setCursor] = useState<string | null>(null)
  const [readAt, setReadAt] = useState<number | null>(null)
  const [updates, setUpdates, news] = useUpdates()
  const [detail, setDetail] = useState<OrderDetailState | null>(null)
  const [documents, setDocuments] = useState<DocumentsState | null>(null)
  const [notice, setNotice] = useState<MarginsModel['notice']>(null)
  const view = viewOf(params)
  /** The window that is open over the short list. */
  const [asks, setAsks] = useState<'cost' | 'goal' | 'whole' | null>(null)
  const asked = useRef(address)
  asked.current = address
  const readId = useRef(0)

  const load = useCallback(async () => {
    if (!can.view) return
    const target = asked.current
    const id = ++readId.current // N33: an answer of filters that no longer stand is dropped
    const slow = setTimeout(() => setMargins((current) => (current.value || current.problem ? current : { ...current, slow: true })), SLOW_MS)
    try {
      const value = await getMargins(api, marginsQueryOf(target, companyId))
      if (id !== readId.current) return
      setMargins({ value, problem: null, slow: false })
      setRows(value.rows)
      setCursor(value.nextCursor)
      setReadAt(Date.now())
      setUpdates(0)
    } catch (error) {
      if (id === readId.current) {
        setMargins({ value: null, problem: readProblem(error), slow: false })
        setRows(null)
      }
    } finally {
      clearTimeout(slow)
    }
  }, [api, can.view, companyId])

  const filterKey = `${address.f}|${address.q}`
  useEffect(() => {
    setMargins({ value: null, problem: null, slow: false })
    setRows(null)
    setCursor(null) // N33: "Show more" waits for the new filter's own first page
    void load()
  }, [load, filterKey])

  const readDetail = useCallback(
    (id: string) => {
      setDetail({ id, value: null, problem: null })
      getOrderMargin(api, id)
        .then((value) => setDetail((current) => (current?.id === id ? { id, value, problem: null } : current)))
        .catch((error: unknown) => setDetail((current) => (current?.id === id ? { id, value: null, problem: readProblem(error) } : current)))
    },
    [api],
  )
  const readDocuments = useCallback(
    (id: string) => {
      setDocuments({ orderId: id, value: null, problem: null })
      getOrderDocuments(api, id)
        .then((value) => setDocuments((current) => (current?.orderId === id ? { orderId: id, value, problem: null } : current)))
        .catch((error: unknown) => setDocuments((current) => (current?.orderId === id ? { orderId: id, value: null, problem: documentsProblem(error) } : current)))
    },
    [api],
  )
  useEffect(() => {
    if (!can.view) return
    if (!address.open) {
      setDetail(null)
      setDocuments(null)
    } else if (detail?.id !== address.open) {
      readDetail(address.open)
    }
  }, [address.open, can.view])
  // Its papers are read when they are looked at: in the big table's window, or in "Everything about it".
  const papers = view === 'table' || asks === 'whole'
  useEffect(() => {
    if (can.view && address.open && papers && documents?.orderId !== address.open) readDocuments(address.open)
  }, [address.open, can.view, papers])

  const live = useLive(
    (change) => {
      if (liveTouches(change)) news(change)
    },
    () => void load(),
    can.view,
  )

  // N33: from the address of now: a search typed just before a pick must not write the pick away.
  const go = (next: Partial<MarginsAddress>, to: CostsView = view) => router.replace(withView(marginsHref(prefix, { ...asked.current, ...next }), to), { scroll: false })
  const searchTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  useEffect(
    () => () => {
      if (searchTimer.current) clearTimeout(searchTimer.current)
    },
    [],
  )

  const more = async () => {
    if (!cursor) return
    const id = readId.current
    try {
      const page = await getMargins(api, marginsQueryOf(address, companyId, cursor))
      if (id !== readId.current) return
      setRows((current) => [...(current ?? []), ...page.rows.filter((row) => !current?.some((seen) => seen.order.id === row.order.id))])
      setCursor(page.nextCursor)
    } catch (error) {
      if (id === readId.current) setNotice({ tone: 'danger', words: { key: readProblem(error) } })
    }
  }

  // N33: "Export this view" is every order the search and the bar find, not only the rows on screen.
  const exportAll = async (words: CsvWords, fileName: string) => {
    try {
      const every: OrderMarginRow[] = []
      for (let next: string | null | undefined; next !== null; ) {
        const page: Margins = await getMargins(api, marginsQueryOf(address, companyId, next ?? null, 100))
        every.push(...page.rows)
        next = page.nextCursor
      }
      downloadText(fileName, marginsCsv(every, can, words, locale))
    } catch (error) {
      setNotice({ tone: 'danger', words: { key: readProblem(error) } })
    }
  }

  // ---- Costs & margins: a cost added or taken off, the goal; each answers the order as it stands after ---------------------------
  const t = useT('finance-costs')
  const m = useT('finance-margins')
  const { toast } = useToast()
  const { doneWithUndo } = useUndo()
  const [query, setQuery] = useState(address.q ?? '')
  const [busy, setBusy] = useState(false)
  const [refused, setRefused] = useState<string | null>(null)
  const attempts = useRef({ body: '', key: '' })
  const keyFor = (body: string) => {
    // The same press sent again after a lost answer is the same act.
    if (attempts.current.body !== body) attempts.current = { body, key: newIdempotencyKey() }
    return attempts.current.key
  }
  const landed = (value: OrderMargin) => {
    attempts.current = { body: '', key: '' }
    setDetail((current) => (current?.id === value.order.id ? { id: value.order.id, value, problem: null } : current))
    void load()
  }
  const write = async (body: string, send: (key: string) => Promise<OrderMargin>, said: (value: OrderMargin) => void) => {
    setBusy(true)
    setRefused(null)
    try {
      const value = await send(keyFor(body))
      setAsks(null)
      landed(value)
      said(value)
    } catch (error) {
      // Said in the open window; an act without one says it at the foot of the page.
      if (asks === null) toast(t(refusedKey(error)), 'danger')
      else setRefused(refusedKey(error))
    } finally {
      setBusy(false)
    }
  }
  const words = (error: unknown) => t(refusedKey(error))
  const onAdd = (before: OrderMargin, draft: CostDraft) => {
    const { id, number } = before.order
    const amount = minorOf(draft.amount)!
    const name = draft.name.trim()
    void write(`add|${id}|${name}|${amount}`, (key) => addCost(api, id, { kind: 'OTHER', amount, reason: name }, key), (after) => {
      const line = newLineOf(before.handLines, after.handLines)
      if (line) doneWithUndo({ message: t('add.done', { name, number }), undone: t('add.undone'), undo: async (key) => landed(await takeCostOff(api, id, line.id, t('add.undoWhy'), key)), refusal: words, onAnswer: () => void load() })
    })
  }
  const onOff = (before: OrderMargin, line: MarginHandLine) => {
    const { id, number } = before.order
    void write(`off|${line.id}`, (key) => takeCostOff(api, id, line.id, t('off.why'), key), () =>
      doneWithUndo({ message: t('off.done', { name: line.reason, number }), undone: t('off.undone'), undo: async (key) => landed(await addCost(api, id, { kind: line.kind, amount: line.amount, reason: line.reason }, key)), refusal: words, onAnswer: () => void load() }),
    )
  }
  const onGoal = (before: OrderMargin, pct: string | null) => {
    const { id, number } = before.order
    const was = before.target?.pct ?? null
    void write(`goal|${id}|${pct}`, (key) => setGoal(api, id, pct, t('goal.why'), key), () =>
      doneWithUndo({ message: pct === null ? t('goal.cleared', { number }) : t('goal.done', { number, pct: pctText(pct, locale) }), undo: async (key) => landed(await setGoal(api, id, was, t('goal.why'), key)), refusal: words, onAnswer: () => void load() }),
    )
  }

  const model: MarginsModel = { prefix, can, today: companyToday(), address, margins, rows, more: cursor !== null, readAt, live, updates, detail, documents, notice }
  const search = (text: string) => {
    if (searchTimer.current) clearTimeout(searchTimer.current)
    searchTimer.current = setTimeout(() => go({ q: text.trim() || null }), SEARCH_MS)
  }
  const top = <CostsTop prefix={prefix} tab={view === 'group' ? 'group' : 'order'} />
  if (view === 'group') return <GroupsView can={can} margins={margins.value} problem={margins.problem} top={top} onPick={(field, value) => router.push(marginsHref(prefix, { ...address, open: null, f: withPick(address, field, value) }))} onRetry={() => void load()} />
  if (view === 'order') {
    const seen = detail?.value ?? null
    return (
      <>
        <ByOrderView
          top={
            <>
              {top}
              {can.view && <ListFilterBar filter={listFilter(ORDER_MARGIN_FILTERS, { term: address.f, onTerm: (f) => go({ f }), words: { status: (value) => m(`status.${value}`) } })} />}
            </>
          }
          side={
            address.open ? (
              <CostPane
                prefix={prefix}
                can={{ ...can, add: mayAdd(session.permissions), goal: mayGoal(session.permissions) }}
                detail={seen}
                problem={detail?.problem ?? null}
                busy={busy}
                onAdd={() => setAsks('cost')}
                onGoal={() => setAsks('goal')}
                onOff={(line) => seen && onOff(seen, line)}
                onWhole={() => setAsks('whole')}
                onRetry={() => readDetail(address.open!)}
              />
            ) : null
          }
          model={{ can, today: companyToday(), term: address.f, query, open: address.open, rows, more: cursor !== null, problem: margins.problem ?? notice?.words.key ?? null, updates }}
          actions={{
            onTerm: (f) => go({ f }),
            onQuery: (text) => {
              setQuery(text)
              search(text)
            },
            onOpen: (id) => {
              setAsks(null)
              setRefused(null)
              go({ open: id })
            },
            onMore: () => void more(),
            onUpdates: () => {
              void load()
              if (address.open) readDetail(address.open)
            },
            onRetry: () => {
              setNotice(null)
              void load()
            },
            onExport: () => void exportAll({ header: (column) => m(`csv.${column}`), status: (row) => m(`status.${row.order.status}`), stage: (row) => [m(stagePhrase(row).key), ...(row.fromProduct ? [m('row.fromProduct')] : [])].join(' · '), floor: (row) => (row.belowFloor === true ? t('row.belowGoal') : '') }, `${m('csv.file', { day: companyToday() })}.csv`),
            onTable: () => go({ open: null }, 'table'),
          }}
        />
        {seen && asks === 'cost' && <AddCostWindow number={seen.order.number} currency={seen.currency} busy={busy} problem={refused} onGo={(draft) => onAdd(seen, draft)} onClose={() => setAsks(null)} />}
        {seen && asks === 'goal' && <GoalWindow number={seen.order.number} now={seen.target?.pct ?? null} floor={seen.floor && !seen.target ? pctText(seen.floor.pct, locale) : null} busy={busy} problem={refused} onGo={(pct) => onGoal(seen, pct)} onClose={() => setAsks(null)} />}
        {asks === 'whole' && detail && <OrderMarginDialog state={detail} documents={documents} ids={(rows ?? []).map((row) => row.order.id)} can={can} prefix={prefix} onGo={(id) => go({ open: id })} onClose={() => setAsks(null)} onRetry={() => readDetail(detail.id)} onRetryDocuments={() => readDocuments(detail.id)} />}
      </>
    )
  }
  return (
    <div className="fw-cst-table">
      {top}
      <p>
        <Button size="sm" onClick={() => go({ open: null }, 'order')}>
          {t('more.short')}
        </Button>
      </p>
      <MarginsView
        model={model}
        actions={{
          onAddress: go,
          onSearch: search,
          onRetry: (part) => {
            if (part === 'margins') void load()
            if (part === 'detail' && address.open) readDetail(address.open)
            if (part === 'documents' && address.open) readDocuments(address.open)
          },
          onMore: () => void more(),
          onShowUpdates: () => {
            void load()
            if (address.open) {
              readDetail(address.open)
              readDocuments(address.open)
            }
          },
          onExportAll: (words, fileName) => void exportAll(words, fileName),
          onExport: (picked, words, fileName) => downloadText(fileName, marginsCsv(picked, can, words, locale)),
          onDismissNotice: () => setNotice(null),
        }}
      />
    </div>
  )
}
