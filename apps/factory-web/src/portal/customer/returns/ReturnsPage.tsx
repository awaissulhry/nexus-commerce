'use client'

import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { COMPLAINT_CASE_STATES } from '@nexus/factory-domain/sales/portal-returns/rules'
import { PORTAL_RETURNS_FILTERS } from '@nexus/factory-domain/views/filters/lists/portal'
import { usePathname, useRouter, useSearchParams } from 'next/navigation'
import { isApiError } from '../../../lib/api/errors'
import { useT } from '../../../lib/i18n/provider'
import { readUnreadWith } from '../../../lib/last-message-cell/api'
import { useUnread } from '../../../lib/last-message-cell/use-unread'
import { ListFilterBar, useNoRows } from '../../../list-frame/filters/ListFilterBar'
import { listFilter } from '../../../list-frame/filters/model'
import { touchesReturns, useNewReturnWindow, useReturnsGrid, type SheetCase, type Tab } from '../../../lib/returns-grid'
import { caseNameOf } from '../../../lib/returns-grid/view/ReturnsGridCells'
import { useReturnsWords } from '../../../lib/returns-grid/words'
import { WithMessages } from '../../../record-panels/i18n'
import { usePortalApi, usePortalBand, usePortalFrame, usePortalLive, usePortalUnsaved } from '../../shell/frame'
import { fetchComplaints } from './api'
import { listBandOf } from './band'
import { isPageKey, saveText, useHiddenColumns, useOffline } from './hooks'
import { caseHref, caseTypeOf, listQuery, NS, sheetCsv, sheetTabOf, startHeld, startOf, threadTypeOf } from './model'
import { fetchRepairs } from './repair/api'
import { NS as REPAIR_NS, repairHref } from './repair/model'
import type { RepairsSectionModel } from './repair/RepairsSection'
import { useRepairAsk } from './repair/use-repair-ask'
import { usePortalSafety } from './safety/use-safety' // B-W2b-357 (SAL-414, GP2:02)
import { caseItemsOf, caseMarkOf } from './view/CaseParts'
import { NotInAccess } from './view/parts'
import { ReturnsListView, type ReturnsListViewModel } from './view/ReturnsListView'
import { useReturnWords } from './words'

/**
 * `/p/<party>/returns` for a customer (B-W2b-197; design portal.customer.returns, SCR-187; s4 N28): the customer's returns and claims
 * as ONE sheet (lib/returns-grid reads and writes it; its tab and search live in the address, an old `?chip=` opens its tab), whose rows
 * change in place and flash on the live channel; under it the repairs and — for the Quality role — the complaints. The band holds Updated,
 * "New return or claim" (`c`) and, behind its ⋯, "Ask for a repair or alteration" and "Report a safety incident".
 * `?start=RETURN|COMPLAINT|REPAIR&order=<sales order id>` opens the window once (an order's line can link here).
 */
export function CustomerReturnsPage() {
  return (
    <WithMessages namespaces={[NS, REPAIR_NS, 'ds-words', 'lists', /* B-W2b-357 */ 'safety-reports']}>
      <Suspense fallback={null}>
        <ReturnsRoute />
      </Suspense>
    </WithMessages>
  )
}

/** The page is a customer's with the Returns & claims permission; anyone else reads "not part of your access". */
export const readsReturns = (frame: Pick<ReturnType<typeof usePortalFrame>, 'kinds' | 'me'>): boolean => frame.kinds.includes('CUSTOMER') && frame.me.permissions.includes('portal.returns.view')

function ReturnsRoute() {
  const frame = usePortalFrame()
  const { t } = useReturnWords()
  if (!readsReturns(frame)) return <Closed title={t('list.title')} />
  return <ListContainer />
}

export function Closed({ title }: { title: string }) {
  const frame = usePortalFrame()
  usePortalBand({ title })
  return <NotInAccess admins={(frame.access?.admins ?? []).map((admin) => admin.displayName)} homeHref={frame.prefix} />
}

const SEARCH_ADDRESS_MS = 400
const LIVE_MS = 400
const NO_CASES: readonly SheetCase[] = []

/** The sheet's tab and search, kept in the address: a link, Back and a reload keep them; the search goes there once typing stops. */
function useSheetAddress(seesPrices: boolean | null) {
  const router = useRouter()
  const pathname = usePathname() ?? ''
  const search = useSearchParams()
  const asked = sheetTabOf(search?.get('tab'), search?.get('chip'))
  // "Amounts differ" is refused without the price right: the default tab instead of a page that cannot be read.
  const tab: Tab = asked === 'NOT_EQUAL' && seesPrices === false ? 'OPEN' : asked
  const address = search?.get('q') ?? ''
  // N33: the filter bar's term (the server filters by it: GET /portal/returns/grid?f=).
  const f = search?.get('f') ?? ''
  const [q, setQ] = useState(address)
  /** The searches this page wrote that the address may still show, oldest first: one of them never changes what is being typed. */
  const written = useRef<readonly string[]>([address])
  const go = useCallback(
    (nextTab: Tab, nextQ: string, nextF: string) => {
      written.current = [...written.current, nextQ.trim()]
      setQ(nextQ)
      router.replace(`${pathname}${listQuery(nextTab, nextQ, nextF)}`, { scroll: false })
    },
    [router, pathname],
  )
  useEffect(() => {
    const own = written.current.lastIndexOf(address)
    written.current = own >= 0 ? written.current.slice(own) : [address]
    if (own < 0) setQ(address)
  }, [address])
  useEffect(() => {
    if (q.trim() === written.current.at(-1)?.trim()) return
    const timer = setTimeout(() => go(tab, q, f), SEARCH_ADDRESS_MS)
    return () => clearTimeout(timer)
  }, [q, tab, f, go])
  return { tab, q, f, setQ, go, start: startOf(search?.get('start')), order: search?.get('order') ?? null }
}

function ListContainer() {
  const frame = usePortalFrame()
  const api = usePortalApi()
  const router = useRouter()
  const words = useReturnWords()
  const { t, locale, at } = words
  const r = useT(REPAIR_NS)
  const sheetWords = useReturnsWords()
  const offline = useOffline()
  const { prefix } = frame
  const { preview } = frame.me
  const can = (permission: string) => frame.me.permissions.includes(permission)
  const who = { preview, mayRequest: can('portal.returns.request'), offline }

  // ── the sheet ──────────────────────────────────────────────────────────────────────────────────────────────────────
  const { tab, q, f, setQ, go, start, order } = useSheetAddress(frame.access?.role?.seesPrices ?? null)
  const sheet = useReturnsGrid({ door: 'portal', api, prefix, preview, f }, tab, q)
  const { read } = sheet
  const [hidden, hideColumn] = useHiddenColumns(frame.me.user.id)
  // Nothing at all: read without a search, this visit never searched (a search that finds nothing is the sheet's own words).
  const searched = useRef(false)
  if (q.trim() !== '') searched.current = true
  // N33: the same for the filter bar. A visit that filtered keeps the sheet ("No rows with these filters" and Clear), also in
  // the moment after Clear, when the read in hand still counts only what the filter kept.
  const filtered = useRef(false)
  if (f !== '') filtered.current = true
  const none = read !== null && sheet.state !== 'failed' && !searched.current && !filtered.current && read.tabs.find((entry) => entry.id === 'ALL')?.count === 0

  // ── under it: the complaints (the Quality role) and the repairs (B-W2b-342) ────────────────────────────────────────
  const readsComplaints = can('portal.complaints.view')
  const [complaints, setComplaints] = useState<ReturnsListViewModel['complaints']>({ state: readsComplaints ? 'loading' : 'hidden', read: null })
  const [repairs, setRepairs] = useState<RepairsSectionModel>({ state: 'loading', read: null })
  const loadComplaints = useCallback(async () => {
    if (!readsComplaints) return
    try {
      setComplaints({ state: 'ready', read: await fetchComplaints(api) })
    } catch (error) {
      setComplaints((current) => (isApiError(error) && error.kind === 'forbidden' ? { state: 'hidden', read: null } : { state: 'error', read: current.read }))
    }
  }, [api, readsComplaints])
  const loadRepairs = useCallback(async () => {
    try {
      setRepairs({ state: 'ready', read: await fetchRepairs(api) })
    } catch {
      setRepairs((current) => ({ state: 'error', read: current.read }))
    }
  }, [api])
  useEffect(() => void loadComplaints(), [loadComplaints])
  useEffect(() => void loadRepairs(), [loadRepairs])

  // The live channel: the sheet's rows change in place; a burst reads the two sections under it once.
  const sectionsTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const readSections = () => {
    if (sectionsTimer.current) clearTimeout(sectionsTimer.current)
    sectionsTimer.current = setTimeout(() => {
      void loadComplaints()
      void loadRepairs()
    }, LIVE_MS)
  }
  useEffect(() => () => void (sectionsTimer.current && clearTimeout(sectionsTimer.current)), [])
  usePortalLive({
    onChange: (change) => {
      sheet.onLive(change)
      if (touchesReturns('portal', change)) readSections()
    },
    onReconnect: () => {
      sheet.onReconnect()
      readSections()
    },
  })

  // ---- B-TH-275: the person's own new messages on the cases shown (threads.read; ONE POST /threads/unread of ≤ 200), again live.
  const readsThreads = can('threads.read')
  const [unreadTick, setUnreadTick] = useState(0)
  usePortalLive({ onChange: (change) => (change.type.startsWith('thread.') || change.type === 'partner_notification.created' ? setUnreadTick((tick) => tick + 1) : undefined), onReconnect: () => setUnreadTick((tick) => tick + 1) }, readsThreads)
  const cases = read?.cases ?? NO_CASES
  const unreadRows = useMemo(() => cases.map((item) => ({ recordType: threadTypeOf(caseTypeOf(item)), id: item.id })), [cases])
  const unread = useUnread(readsThreads ? readUnreadWith(api) : null, unreadRows, unreadTick)
  // ---- end B-TH-275
  const caseMark = useCallback((item: SheetCase) => caseMarkOf(item, prefix, unread), [prefix, unread])

  // ── New return or claim; a repair; a safety report ─────────────────────────────────────────────────────────────────
  const ask = useNewReturnWindow({ door: 'portal', api, person: frame.me.user.id, seesPrices: read?.seesPrices ?? false, offline }, (sent) => {
    // A tab, a search or a filter that does not hold a case just asked gives way to the open cases.
    if ((tab !== 'OPEN' && tab !== 'ALL') || q.trim() !== '' || f !== '') go('OPEN', '', '')
    sheet.loadNew(sent.id)
    frame.refreshTasks()
  })
  const repairAsk = useRepairAsk({
    api,
    prefix,
    who,
    onSent: () => {
      void loadRepairs()
      frame.refreshTasks()
    },
  })
  const safety = usePortalSafety({ api, offline, preview, keeper: null }) // B-W2b-357
  const held = startHeld(who)
  const openNew = (orderId: string | null = null) => (held === null ? ask.open({ orderId }) : undefined)

  const openers = useRef({ openNew, openRepair: repairAsk.open, isOpen: ask.isOpen })
  openers.current = { openNew, openRepair: repairAsk.open, isOpen: ask.isOpen }
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'c' || openers.current.isOpen || !isPageKey(event)) return
      event.preventDefault()
      openers.current.openNew()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])
  // `?start=…&order=…`: open once, then leave the address clean.
  const cleaned = useRef({ go, tab, q, f })
  cleaned.current = { go, tab, q, f }
  useEffect(() => {
    if (start === null) return
    if (start === 'repair') openers.current.openRepair(order)
    else openers.current.openNew(order)
    const now = cleaned.current
    now.go(now.tab, now.q, now.f)
  }, [start, order])

  usePortalUnsaved('returns-repair', { dirty: repairAsk.dirty, what: r('portal.start.unsaved') })
  usePortalUnsaved('returns-safety', { dirty: safety.dirty, what: safety.label })
  usePortalBand(
    listBandOf({
      words,
      asOf: read?.asOf ?? null,
      startHeld: held ? t(held) : null,
      onStart: openNew,
      repair: { label: repairAsk.label, held: repairAsk.heldText, onOpen: repairAsk.open },
      safety: { label: safety.label, held: safety.heldText, onOpen: safety.open },
    }),
  )

  // N33 (the Owner, 2026-12-17: "a collapsible filter bar" over every grid): the bar over the one sheet, its choices this party's own.
  const bar = listFilter(PORTAL_RETURNS_FILTERS, {
    drawn: true,
    term: f,
    onTerm: (next) => go(tab, q, next),
    words: {
      status: (state) => ((COMPLAINT_CASE_STATES as readonly string[]).includes(state) ? t('bar.claimState', { state: t(`state.COMPLAINT.${state}`) }) : t(`state.RETURN.${state}`)),
      kind: (kind) => t(`bar.kind.${kind}`),
      wish: (wish) => sheetWords.t(wish === 'NONE' ? 'wish.none' : `wish.${wish}`),
    },
    labels: { kind: t('bar.kindLabel'), wish: sheetWords.t('col.wish.portal') },
  })
  const noRows = useNoRows(bar, read?.cases.length)

  const onExport = (picked: readonly SheetCase[]) =>
    saveText(`${t('list.fileName')}.csv`, sheetCsv(picked, { seesPrices: read?.seesPrices ?? false, locale, t, sheet: sheetWords.t, nameOf: (item) => caseNameOf(item, sheetWords.t), at }))

  return (
    <>
      <ReturnsListView
        model={{
          sheet: {
            read,
            loading: sheet.state === 'loading',
            reloading: sheet.reloading,
            error: sheet.state === 'failed' ? t('list.failed') : null,
            onRetry: sheet.retry,
            tab,
            onTab: (next) => go(next, q, f),
            q,
            onQ: setQ,
            acts: sheet.acts,
            flashKeys: sheet.flashKeys,
            onNew: () => openNew(),
            onExport,
            caseItems: (item) => caseItemsOf(item, prefix, t),
            ...(readsThreads ? { caseMark } : {}),
            hidden,
            onCustomise: hideColumn,
            onPictureFailed: sheet.renewPictures,
            offline,
            filterSlot: <ListFilterBar filter={bar} />,
            noRows: noRows.instead,
          },
          none,
          startHeld: held ? t(held) : null,
          offlineSince: offline ? (read?.asOf ?? null) : null,
          complaints,
          repairs,
        }}
        actions={{
          onStart: openNew,
          onOpenComplaint: (id) => router.push(caseHref(prefix, 'COMPLAINT', id)),
          onRetryComplaints: () => {
            setComplaints({ state: 'loading', read: null })
            void loadComplaints()
          },
          onOpenRepair: (id) => router.push(repairHref(prefix, id)),
          onRetryRepairs: () => {
            setRepairs({ state: 'loading', read: null })
            void loadRepairs()
          },
        }}
      />
      {ask.element}
      {repairAsk.dialog}
      {safety.dialog}
    </>
  )
}
