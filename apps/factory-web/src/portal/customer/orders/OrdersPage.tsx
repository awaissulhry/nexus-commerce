'use client'

import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { usePathname, useRouter, useSearchParams } from 'next/navigation'
import { BringNext } from '../../../lib/next-page/BringNext'
import { isApiError } from '../../../lib/api/errors'
import { WithMessages } from '../../../record-panels/i18n'
import { usePortalApi, usePortalBand, usePortalFrame, usePortalLive } from '../../shell/frame'
import { closedHere } from '../../shell/model'
import { fetchRequests, type RequestRow } from '../requests/api'
import type { OrderRow, OrdersRead } from './api'
// B-TH-246: the customer's own sheet — the list's rows with the portal columns, and "Download (Excel)" written by the server.
import { downloadSheet, fetchSheet, fetchWholeSheet } from './api'
import { sheetFileName } from './model'
import { saveBytes } from './hooks'
import { listBandOf } from './band'
import { NAV_KEY, NS, opens, portalCellText, portalColumnLabel, portalColumnsOf, recordHref } from './model'
// pg-w2 (portal grid plan § 3): the address's group (the Home's doors), the search.
import { groupOfAddress, groupQuery, nextOffsetOf, termQuery } from './list-view-model'
import { ListFilterBar, useNoRows } from '../../../list-frame/filters/ListFilterBar' // N33
import { listFilter } from '../../../list-frame/filters/model' // N33
import { PORTAL_ORDERS_FILTERS } from '@nexus/factory-domain/views/filters/lists/portal' // N33
import { CUSTOMER_ORDER_STATUSES, CUSTOMER_STATUS_WORDS, type CustomerOrderStatus } from '@nexus/factory-domain/sales/portal-orders/status' // N33
import { REQUEST_STATE_WORDS, type PortalRequestState } from '@nexus/factory-domain/sales/portal-requests/state' // N33
import { DRAFT_ROW_WORDS } from '@nexus/factory-domain/sales/portal-orders/sheet-rows' // N33
import type { CustomerGroup } from '../../../lib/order-groups/groups'
import { useOffline } from './hooks'
// owr-s2-15 (look round 2, C-P2): the List as the design — the Sheet's card and rows, the plain table (no groups band, no own search).
import { PortalListView } from './view/PortalListView'
// pg-w2 (D4): the customer's own orders' pictures (the walled partner read; one batch per page).
import { pictureReader } from '../../../lib/record-picture/api'
import type { ReadPictures } from '../../../lib/record-picture/cache' // owb-po-f4b
import { Closed } from './Closed'
import { NotInAccess, ReadFailed } from './view/parts'
import { useOrderWords } from './words'
// ---- owb-po7.2 + po7.3: the drafts bar, Send… (Review and send), Take it back, Delete the drafts, Withdrawn, the picture window.
import { Banner } from '@nexus/ui/components'
import { Button, Input } from '@nexus/ui/primitives' // owb-po7b: the delete question's buttons · owb-po-lm2: Find an order…
import { Banknote, ChevronRight, Plus, SlidersHorizontal } from 'lucide-react' // owr-s2-3 (P12): + New row · Customise; owr-s2-7: Prices › (owr-s2-42 item 9: the design's `bank` = Banknote)
import type { PreferencesValue } from '@nexus/ui/patterns'
import { PreferencesModal } from '../../../lib/i18n/ds-parts'
import { pickedColumnsOf, pickedOfPreferences, preferencesOfPicked } from '../../../lib/orders-sheet/columns'
import { newIdempotencyKey } from '../../../lib/api/client'
import { useT } from '../../../lib/i18n/provider'
import { DRAFT_NS } from '../../../lib/order-draft/words'
import { afterSend, joinedNoteOf, reviewDraftOf, sendResultsOf, type ReviewDraft } from '../../../lib/order-draft/review-send'
import { ReviewSendWindow } from '../../../lib/order-draft/view/ReviewSendWindow'
import { OrderPictureWindow } from '../../../lib/record-picture/OrderPictureWindow'
import { orderPicturePath, orderPictureSaver } from '../../../lib/record-picture/api'
import { pictureKindOf, type PictureChoice } from '../../../lib/record-picture/order-picture'
import { bulkSend, fetchColleagues, fetchDraft, sendDraft, takeBack, takeTodaysPrices, withdrawSent } from '../neworder/api'
import { ORDERING_LIMITS } from '@nexus/factory-domain/sales/portal-ordering/rules'
import { draftsFull, whoMayOrder } from '../neworder/model' // owr-portal-fa (H2): who sends a Designer's drafts (as the New order window names them)
import { askRequest, fetchOrder } from './api'
// owr-s2-13 (step 3; P/oplus.js coverModal): "Choose an image or a PDF…" on the sheet's picture window too — the order's file route (as the
// order page), a draft's reference (the draft's own upload).
import { announceOrderFile, completeOrderFile } from './api'
import { portalDraftPort } from '../neworder/api'
import { draftPictureUpload, type PictureUpload } from '../../../lib/record-picture/upload-ports'
import { putToStore, sha256Hex } from '../../../record-panels/store'
import { draftsOf, pageOf, pictureDoorOf, rowTitleOf, SENT_TERM, sentElsewhere, sentIdsOfAddress, sentLineOf, sentRowOf, takeBackOutcomeOf, takeBackRefusalOf, waitChipsOf, withdrawnCount, type RowPage, type SentRow } from './sheet/model'
import { SentLine, SHEET_NS, WithdrawnChip } from './sheet/view/SheetParts'
import { bookOrdersOf, fetchForOrder, linkMany, useBookChoices } from './book-doors' // owr-s2-7 step 1; owr-portal-fa (L6): For your customer
import { BookBulkSelect } from './view/BookBulk' // owr-s2-7 step 1
// ---- owb-po7b (po7.1): S2's ONE sheet part, kind `portal` (no index.ts: imported from its files), through this page's adapter.
import { OrdersSheet } from '../../../lib/orders-sheet/view/OrdersSheet'
import { SheetPicturesProvider } from '../../../lib/orders-sheet/pictures'
import { askCellsOf, lastChangeOf, markPlanOf, onePieceCellOf, parseTarget, piecesOf, saysOf, sizesFromText } from '../../../lib/orders-sheet/rows'
import { inTurns } from '../../../lib/typed-cell/model'
import type { SeenCommit, SheetColumnId, SheetCommit, SheetCommitAnswer, SheetTabTone } from '../../../lib/orders-sheet/model'
import { fileChipOf, inquiryIdOfKey, isInquiryKey, isPortalSheetFilter, lineIdOfKey, PORTAL_COLUMNS_KEY, PORTAL_SHEET_COLUMNS, PORTAL_SHEET_FILTERS, sheetOrdersOf, sheetOrdersOfInquiries, tabHolds, withdrawnInquiries, type PortalSheetFilter } from './sheet/adapter'
import { requestHref } from '../requests/model' // owb-po-f4b: a request row's page
import { MARK_MANY_MAX, markOrder, markOrders } from '../../../lib/order-seen/api' // N15 (Session 3 PR 2)
import { withWaitsOpen } from '../../../lib/order-waits/model' // N14
import { pictureSetSeen, type PictureChange } from '../../../lib/record-picture/changed' // N9
import { pictureChangeOutside } from '../../../lib/order-message/model'
import { addCustomLine, changeCustomLine, changeHeader, changeLine, createDraft } from '../neworder/api'
// ---- end owb-po7b
// ---- end owb-po7
import { useNarrow } from '@nexus/ui/components'
import { SheetFilterTabs } from '../../../lib/orders-sheet/view/OrdersSheet'
import type { OrdersSheetOrder } from '../../../lib/orders-sheet/model'
import { asksOf, isLook, nounOf, NS as ANSWERS_NS, type Ask } from '../answers/model'
import { useAnswers } from '../answers/use-answers'
import type { ProductionRow } from '../production/api'
import { rowHref, rowName, NS as PRODUCTION_NS } from '../production/model'
import { ProductionBoardView } from '../production/board/view/ProductionBoardView'
import { wholeBoard, type CountedOrder } from '../production/board/whole'
import { useProductionPageWords } from '../production/words'
import { waitingButtonOf, type ActId, type ActTarget } from './acts/model'
import { ACTS_NS, useOrderActs } from './acts/use-order-acts'
import { NS as HOME_NS } from '../home/model'
import { COMPOSE_NS } from '../../../lib/request-compose/model'
import { ORDER_PAGE_NS } from './page-words'
import { useUrgentOrder } from './acts/use-urgent-order'
import { OrderActsMenu, WaitsButton } from './acts/view/RowActs'
import { LOOK_KEY, lookNamed, lookOf, looksFor, placeQuery, tabNamed, type OrderLook } from './look'
import { useWork } from './use-work'
import { LookSwitch } from './view/LookSwitch'
import { FirstRead, useFirstReads } from '../../../lib/stand-still/FirstRead'
import { FootWaits } from '../../shell/FootWaits'
import './acts/acts.css'

/** What an order's own page draws with besides this one's words: brought early (lib/next-page/BringNext.tsx). */
const ORDER_LISTS = ['box-receipt', 'portal-documents', 'portal-book', 'order-message', 'order-claim', 'complaints', 'portal-designers', 'chat-profile'] as const

/**
 * `/p/<party>/orders` for a customer — Orders & requests (B-W2b-191; B-TH-223; pg-w2 — portal grid plan § 3): reads the customer's
 * own sheet (GET /portal/sales-orders/sheet) for the group of the address (`?chip=<GROUP>`, none: everything open) and its search
 * (pages of 50 by `offset`) — its answer also carries the band's numbers, counted by the server — and the customer's requests (GET
 * /portal/inquiries, every state, up to 200: the group and the search narrow them here). Fills the band (Updated, New order, ⋯
 * Download (Excel)), reads a request again when the live channel says it moved (owr-s2-15: the design's List has no "N updates · Show"
 * line; the old List view keeps it for the gallery only), and keeps what was loaded when the connection is gone. No print view, no CSV, no "On the way" any more (Z8, D7).
 */
export function CustomerOrdersPage() {
  return (
    <WithMessages namespaces={[NS, 'ds-words', 'lists', DRAFT_NS /* owb-po7: Review and send */, SHEET_NS /* owb-po7: the sheet's parts */, ACTS_NS, COMPOSE_NS, ORDER_PAGE_NS, HOME_NS /* what an answer is about */, ANSWERS_NS, PRODUCTION_NS, 'portal', 'shell', 'orders-sheet' /* owr-s2-3: the ONE sheet's Customise words */, 'list-filters' /* the bar over the list: when its words came later, it did too, and moved the tabs */]}>
      <Suspense fallback={null}>
        <OrdersRoute />
      </Suspense>
    </WithMessages>
  )
}

function OrdersRoute() {
  const frame = usePortalFrame()
  const allowed = frame.kinds.includes('CUSTOMER') && frame.me.permissions.includes('portal.salesOrders.view')
  const { t } = useOrderWords()
  if (!allowed) return <Closed title={t('list.title')} />
  return <ListContainer />
}

/** owb-po-lm2 (prototype `P_FILTERS`): the tabs' count tints — In work orange, Shipped blue, Delivered emerald. */
const SHEET_TAB_TONE: Readonly<Record<PortalSheetFilter, SheetTabTone>> = { DRAFT: 'slate', ALL: 'slate', OPEN: 'orange', SHIPPED: 'blue', DELIVERED: 'emerald' }

function ListContainer() {
  const frame = usePortalFrame()
  const api = usePortalApi()
  const router = useRouter()
  const pathname = usePathname() ?? ''
  const search = useSearchParams()
  const words = useOrderWords()
  const { t, locale } = words
  const offline = useOffline()
  const group: CustomerGroup | null = groupOfAddress(search?.get('chip'))
  const q = search?.get('q') ?? ''
  // N33: the filter bar's term (the server keeps the orders, the Sent orders, the drafts and the requests by it).
  const f = search?.get('f') ?? ''
  // B-TH-223: the requests are read whole (every state) and narrowed here; a reader without the orders' right reads none.
  const seesRequests = frame.me.permissions.includes('portal.salesOrders.view')
  const [requests, setRequests] = useState<{ state: 'loading' | 'error' | 'ready' | 'none'; rows: RequestRow[]; complete: boolean }>({ state: seesRequests ? 'loading' : 'none', rows: [], complete: true })
  // owr-s2-7 step 1 (prototype sheet.js bulk "For your customer…"): the brand's own book — its own people only, never the office's preview.
  const book = useBookChoices({ api, enabled: !frame.me.preview && frame.me.permissions.includes('portal.brandCustomers.view') })
  const [bookBulk, setBookBulk] = useState<{ busy: boolean; said: { linked: number } | null }>({ busy: false, said: null })

  const [read, setRead] = useState<OrdersRead | null>(null)
  const [rows, setRows] = useState<OrderRow[]>([])
  const [state, setState] = useState<'loading' | 'error' | 'ready' | 'forbidden'>('loading')
  const [loadingMore, setLoadingMore] = useState(false)
  const reading = useRef<AbortController | null>(null)
  // The tab and the look are the address's; without a look in it, the last one this person used here (./look).
  const phone = useNarrow()
  const mayBoard = frame.me.permissions.includes('portal.production.view')
  const [kept, setKept] = useState<OrderLook | null>(null)
  useEffect(() => {
    try {
      setKept(lookNamed(window.localStorage.getItem(LOOK_KEY)))
    } catch {
      // no storage here (a private window): the first look
    }
  }, [])
  const sheetFilter: PortalSheetFilter = tabNamed(search?.get('chip'))
  const look = lookOf({ asked: lookNamed(search?.get('view')), kept, phone, board: mayBoard, tab: sheetFilter })
  const place = (next: { readonly tab?: PortalSheetFilter; readonly look?: OrderLook }) => router.replace(`${pathname}${placeQuery(search?.toString() ?? '', next)}`, { scroll: false })
  const pickLook = (next: OrderLook) => {
    setKept(next)
    try {
      window.localStorage.setItem(LOOK_KEY, next)
    } catch {
      // kept for this visit only
    }
    // The board is the orders in work: it is shown on their tab.
    place(next === 'where' ? { look: next, tab: 'OPEN' } : { look: next })
  }
  const work = useWork(api, { board: mayBoard, approvals: frame.me.permissions.includes('portal.approvals.view') })
  // owb-po-lm2d: the Sheet reads every row once (ALL) and its tabs filter them here — the counts and the rows follow ONE rule.
  // owr-s2-15 (look round 2, C-P2; prototype portal.js: the List keeps the Sheet's card and tabs): the List reads the same rows.
  const chipNow = 'ALL'

  const readList = useCallback((control: { readonly signal?: AbortSignal; readonly onFirst?: (first: OrdersRead) => void } = {}) => fetchWholeSheet(api, { chip: chipNow, q, f, ...(frame.me.permissions.includes('portal.orderDrafts.edit') ? { drafts: true } : {}), withdrawn: true }, control), [api, q, f, chipNow, frame.me.permissions])
  /** A list stands there: it is read again whole, not in a short first part. */
  const shown = useRef(false)
  const load = useCallback(async () => {
    reading.current?.abort()
    const control = new AbortController()
    reading.current = control
    try {
      // The sheet's read: the group's rows with their portal columns, and the band's numbers (the server's, before the search). Closed
      // requests hold no order: the read then brings the band's numbers only.
      // owb-po7: the drafts come with the sheet (the drafts bar holds them) for a reader who keeps drafts.
      // PR-16: and the withdrawn and refused requests (the ‹Withdrawn n› chip shows them; the server never counts them).
      // Many orders come in parts: the first part stands there at once when nothing does yet.
      const onFirst = (first: OrdersRead) => {
        if (control.signal.aborted) return
        setRead((now) => now ?? first)
        setRows((now) => (now.length > 0 ? now : first.items))
        setState((now) => (now === 'loading' ? 'ready' : now))
      }
      const next = await readList({ signal: control.signal, ...(shown.current ? {} : { onFirst }) })
      if (control.signal.aborted) return
      shown.current = true
      setRead(next)
      setRows(next.items)
      setState('ready')
    } catch (error) {
      if (control.signal.aborted) return
      setState(isApiError(error) && error.kind === 'forbidden' ? 'forbidden' : 'error')
    }
  }, [readList])

  const loadRequests = useCallback(async () => {
    if (!seesRequests) return
    try {
      const next = await fetchRequests(api, { state: 'ALL', limit: 200, f })
      setRequests({ state: 'ready', rows: next.rows, complete: next.complete })
    } catch {
      setRequests((current) => ({ ...current, state: 'error' }))
    }
  }, [api, seesRequests, f])
  useEffect(() => {
    void loadRequests()
  }, [loadRequests])

  useEffect(() => {
    setState((current) => (current === 'ready' ? current : 'loading'))
    void load()
    return () => reading.current?.abort()
  }, [load])

  // J / K on an order walk the list the person came from.
  useEffect(() => {
    try {
      window.sessionStorage.setItem(NAV_KEY, JSON.stringify(rows.filter(opens).map((row) => row.id)))
    } catch {
      // No storage (a private window): J / K simply have no list.
    }
  }, [rows])

  // N9 (owner round 2026-12-17, Session 3 PR 2; contract § 9.4): somebody chose another picture of an order — its row's pictures read again in place.
  const rereadPictures = useCallback(() => {
    fetchWholeSheet(api, { chip: chipNow, q, f, ...(frame.me.permissions.includes('portal.orderDrafts.edit') ? { drafts: true } : {}) })
      .then((next) => {
        const fresh = new Map(next.items.map((row) => [row.id, row]))
        setRows((current) => current.map((row) => (fresh.has(row.id) ? { ...row, pictures: fresh.get(row.id)!.pictures } : row)))
      })
      .catch(() => undefined)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [api, q, f, chipNow])
  usePortalLive({
    onChange: (change) => {
      if (pictureSetSeen('portal', change)) rereadPictures()
      // B-TH-223: a request of this customer moved (our answer, a quote, its order): its row reads again in place.
      if (change.type.startsWith('inquiry.')) void loadRequests()
    },
    onReconnect: () => {
      void loadRequests()
    },
  })

  const more = async () => {
    if (!read || loadingMore) return
    setLoadingMore(true)
    try {
      const next = await fetchSheet(api, { chip: chipNow, q, f, offset: nextOffsetOf(rows) }) // B-TH-246: the server's own offset (no drafts)
      setRows((current) => [...current, ...next.items.filter((row) => !current.some((old) => old.id === row.id))])
    } catch {
      setState('error')
    } finally {
      setLoadingMore(false)
    }
  }

  const go = (nextGroup: CustomerGroup | null, nextQ: string) => router.replace(`${pathname}${groupQuery(nextGroup, nextQ, f)}`, { scroll: false })

  // B-W2b-194: New order (a person who may order, not in a preview). owr-portal-fa (H2; prototype portal.js:167 portalApp — every portal
  // person has "+ New order" on Orders): and who keeps drafts (the brand's Designer starts one), as Home offers it (CustomerHome `buyer ||
  // mayDraft`); the New order window itself opens for a draft keeper.
  const newOrder = (frame.me.permissions.includes('portal.orderRequests.manage') || frame.me.permissions.includes('portal.orderDrafts.edit')) && !frame.me.preview ? `${frame.prefix}/orders/new` : null
  // ── B-TH-246, Z8: "Download (Excel)" of the group shown — the server writes the file in the customer's own scope (never the office's
  // export job); under Requests it holds the order requests (the inquiries are not in the file); Closed requests holds no order.
  const [downloading, setDownloading] = useState(false)
  const [downloadFailed, setDownloadFailed] = useState(false)
  const downloadAll = async () => {
    setDownloading(true)
    setDownloadFailed(false)
    try {
      const file = await downloadSheet(api, { chip: fileChipOf(sheetFilter), q, f, format: 'XLSX', locale: locale === 'it' ? 'it' : 'en' })
      saveBytes(file.fileName ?? sheetFileName(t('list.fileName'), 'XLSX'), file.bytes, file.contentType)
    } catch {
      setDownloadFailed(true)
    } finally {
      setDownloading(false)
    }
  }
  // ── end B-TH-246 ──
  // N33 (the Owner, 2026-12-17: "a collapsible filter bar" over every grid): ONE bar over the Sheet and the List, its choices this party's
  // own; the server keeps the rows by it (the count, the tabs, "Show more", the band and the file stand under it).
  const said = locale === 'it' ? 'it' : 'en'
  const bar = listFilter(PORTAL_ORDERS_FILTERS, {
    drawn: true,
    term: f,
    onTerm: (next) => router.replace(`${pathname}${termQuery(search?.toString() ?? '', next)}`, { scroll: false }),
    words: {
      kind: (kind) => (kind === 'DRAFT' ? DRAFT_ROW_WORDS[said] : t(kind === 'ORDER' ? 'kind.order' : kind === 'REQUEST' ? 'kind.orderRequest' : 'kind.request')),
      status: (status) => ((CUSTOMER_ORDER_STATUSES as readonly string[]).includes(status) ? CUSTOMER_STATUS_WORDS[status as CustomerOrderStatus][said] : t('bar.requestState', { state: REQUEST_STATE_WORDS[status as PortalRequestState]?.[said] ?? status })),
      waits: (side) => t(`bar.waits.${side}`),
    },
    labels: { needsYou: t('bar.needsYou') },
  })
  // The rows the server answered under the term (the orders and the requests); unknown while either is read.
  const noRows = useNoRows(bar, read && state !== 'loading' && requests.state !== 'loading' ? rows.length + (requests.state === 'ready' ? requests.rows.length : 0) : undefined)
  // owr-s2-15 (look round 2, S2-3; prototype portalApp: "Orders" + "+ New order", no ⋯): the band holds no "Download (Excel)" — the file
  // is the toolbar's Export (the Sheet) and the bulk band's Export (both views).
  // pg-w2 (D4): one picture reader for the page (the shared picture part batches the rows' asks; a 404 before the route: no picture).
  const pictures = useMemo(() => pictureReader(api), [api])
  // owb-po-f4b: the Sheet's picture read never asks for a request written like an e-mail (its row has no picture of its own).
  const sheetPictures = useMemo<ReadPictures>(() => (source, ids) => {
    const asked = ids.filter((id) => !isInquiryKey(id))
    return asked.length > 0 ? pictures(source, asked) : Promise.resolve([])
  }, [pictures])

  // ---- owb-po7.2 + po7.3 ---------------------------------------------------------------------------------------------------------
  const ts = useT(SHEET_NS)
  const tsheet = useT('orders-sheet') // owr-s2-3 (P12): the ONE sheet's words — New row, Customise, its columns (the office's, the same)
  const mayOrder = frame.me.permissions.includes('portal.orderRequests.manage') && !frame.me.preview
  const mayDraft = frame.me.permissions.includes('portal.orderDrafts.edit') && !frame.me.preview
  const [showWithdrawn, setShowWithdrawn] = useState(false)
  const [sentIds, setSentIds] = useState<string[]>([])
  const [sentState, setSentState] = useState<{ busy: boolean; refused: string | null }>({ busy: false, refused: null })
  const [notice, setNotice] = useState<string | null>(null)
  const [review, setReview] = useState<{ drafts: ReviewDraft[]; currency: string; busy: boolean; note: string; subjects: Record<string, string>; results: ReturnType<typeof sendResultsOf> | null; refused?: unknown; pricesRefused?: unknown } | null>(null)
  // owr-portal-fa (L2; prototype portal.js:128 `listed`): the lines of ONE order just sent that have the agreed price (a price holder only).
  const [sentListed, setSentListed] = useState<Readonly<Record<string, number>>>({})
  // owr-portal-fa (H1; prototype app.js:148 draftSend → `UI.sentNote = id`): the New order window's Close after Send lands here with
  // `?sent=<id>` — the green line names that order (Take it back while the factory has not confirmed); the address then drops it.
  const sentParam = search?.get(SENT_TERM) ?? null
  useEffect(() => {
    const ids = sentIdsOfAddress(sentParam)
    if (ids.length === 0) return
    setSentIds(ids)
    setSentState({ busy: false, refused: null })
    const params = new URLSearchParams(search?.toString() ?? '')
    params.delete(SENT_TERM)
    const query = params.toString()
    router.replace(`${pathname}${query ? `?${query}` : ''}`, { scroll: false })
    if (ids.length === 1 && frame.access?.role?.seesPrices === true) {
      const id = ids[0]!
      fetchDraft(api, id)
        .then((record) => setSentListed({ [id]: reviewDraftOf(record, '').listed ?? 0 }))
        .catch(() => undefined) // no count: the words that ask for a price
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sentParam])
  // owr-portal-fa (H2 / L6; prototype sheet.js:143 `cant` "Ask Bianca Brand."): a colleague who keeps drafts but may not order reads who
  // sends them (their names; else the admins) — read once, as the New order window reads them.
  const [orderers, setOrderers] = useState<string[] | null>(null)
  const keepsOnly = mayDraft && !mayOrder
  useEffect(() => {
    if (!keepsOnly || orderers !== null) return
    const admins = (frame.access?.admins ?? []).map((admin) => admin.displayName)
    if (!frame.me.permissions.includes('portal.colleagues.view')) {
      setOrderers(whoMayOrder(null, frame.me.user.id, admins))
      return
    }
    fetchColleagues(api)
      .then((answer) => setOrderers(whoMayOrder(answer.people, answer.me, admins)))
      .catch(() => setOrderers(whoMayOrder(null, frame.me.user.id, admins)))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [keepsOnly, orderers, api])
  const [picture, setPicture] = useState<{ page: RowPage; number: string; subject: string | null; version: number; fileId: string | null; choices: PictureChoice[]; changed: PictureChange | null /* N9 */ } | null>(null)
  const [withdrawing, setWithdrawing] = useState(false)
  const drafts = draftsOf(rows)
  const heldOffline = offline ? t('held.offline') : null
  /** A refusal in this page's own words, by its kind (never the API's sentence). */
  const refusalWords = (error: unknown): string => {
    const kind = isApiError(error) ? error.kind : null
    return kind === 'conflict' ? ts('ordersSheet.refusedConflict') : kind === 'forbidden' ? ts('ordersSheet.refusedAccess') : ts('ordersSheet.failed')
  }
  /** Send… → "Review and send" for the drafts (each read for its version, its lines and its list prices). */
  const openReview = async (ids?: readonly string[]) => {
    // owb-po7b: the sheet's Send… (one row) or its bulk bar (the drafts picked); the drafts bar sends them all.
    const chosen = ids ? drafts.filter((row) => ids.includes(row.id)) : drafts
    if (chosen.length === 0) return
    setReview({ drafts: [], currency: 'EUR', busy: true, note: '', subjects: {}, results: null })
    try {
      const records = await Promise.all(chosen.map((row) => fetchDraft(api, row.id)))
      // owr-portal-fa (L6; prototype sheet.js:139 "For your customer: X"): the brand's customer of each draft, when the book is open here.
      const forCustomers = await Promise.all(chosen.map((row) => (book.state === 'ready' ? fetchForOrder(api, { recordType: 'PortalOrderRequest', recordId: row.id }).then((read) => read.customer?.name ?? null).catch(() => null) : Promise.resolve(null))))
      setReview({ drafts: records.map((record, index) => ({ ...reviewDraftOf(record, rowTitleOf(chosen[index]!) ?? ts('ordersSheet.noSubject'), locale === 'it' ? 'it' : 'en'), forCustomer: forCustomers[index] ?? null })), currency: records[0]?.request.currency ?? 'EUR', busy: false, note: '', subjects: {}, results: null })
    } catch (error) {
      setReview(null)
      setNotice(refusalWords(error))
    }
  }
  const sendReviewed = async () => {
    if (!review || review.busy) return
    setReview({ ...review, busy: true, refused: null, pricesRefused: null })
    try {
      // owr-s2-3 (walk 33): "A note to the factory (if you want)" joins each draft's own note first (the draft's message), then Send.
      // owr-portal-fa (L6; prototype sheet.js:138 `data-sendsub`): a subject typed on the card of a draft that had none is saved with it.
      const drafts = await Promise.all(
        review.drafts.map(async (draft) => {
          const note = joinedNoteOf(draft.note, review.note)
          const typed = draft.hasSubject === false ? (review.subjects[draft.id] ?? '').trim() : ''
          if (note === null && typed === '') return draft
          const saved = await changeHeader(api, draft.id, { version: draft.version, ...(note !== null ? { note } : {}), ...(typed !== '' ? { subject: typed } : {}) }, newIdempotencyKey())
          return { ...draft, version: saved.request.version, note: note ?? draft.note ?? null }
        }),
      )
      setSentState({ busy: false, refused: null })
      if (drafts.length === 1) {
        const one = drafts[0]!
        await sendDraft(api, one.id, one.version, newIdempotencyKey())
        setReview(null)
        setSentIds([one.id])
        setSentListed({ [one.id]: one.listed ?? 0 })
      } else {
        const answer = await bulkSend(api, drafts.map((draft) => ({ id: draft.id, version: draft.version })), newIdempotencyKey())
        const results = sendResultsOf(answer.results, review.drafts, locale === 'it' ? 'it' : 'en', ts('ordersSheet.failed'))
        // owr-portal-fa (L6; prototype app.js:200 sendOrders `UI.modal = null` + the green line): all of them went → the window closes and
        // the green line names them; a refused one keeps the window open with why (the server's words).
        setReview(results.refused.length === 0 ? null : { ...review, busy: false, results })
        setSentIds(answer.results.filter((entry) => entry.ok).map((entry) => entry.id))
      }
      frame.refreshTasks()
      void load()
    } catch (error) {
      const only = review.drafts.length === 1 ? review.drafts[0]! : null
      if (only) {
        // One order: why is said in the window, beside what it is now.
        const now = afterSend(only, review.note, await fetchDraft(api, only.id).catch(() => null), locale)
        if (now.gone) {
          setReview(null)
          if (now.sent) setSentIds([only.id])
          void load()
        } else setReview((shown) => (shown ? { ...shown, busy: false, refused: error, note: now.note, drafts: [now.draft] } : shown))
        return
      }
      // Many, and no answer: some may have gone. Each is read again.
      const read = await Promise.all(review.drafts.map((draft) => fetchDraft(api, draft.id).then((record) => record.request.status, () => null)))
      const went = review.drafts.filter((_, index) => read[index] === 'SENT').map((draft) => draft.id)
      if (went.length > 0) {
        setSentIds(went)
        void load()
      }
      setReview((now) => (now ? { ...now, busy: false, results: { sent: went.length, refused: now.drafts.filter((draft) => !went.includes(draft.id)).map((draft) => ({ id: draft.id, title: draft.title, words: refusalWords(error) })) } } : now))
    }
  }
  /** A price changed since it was shown: today's are taken here, and the order can be sent. */
  const takePrices = async (draft: ReviewDraft) => {
    setReview((now) => (now ? { ...now, busy: true, refused: null, pricesRefused: null } : now))
    try {
      const record = await takeTodaysPrices(api, draft.id, draft.version)
      setReview((now) => (now ? { ...now, busy: false, drafts: now.drafts.map((one) => (one.id === draft.id ? { ...one, ...reviewDraftOf(record, one.title, locale) } : one)) } : now))
    } catch (error) {
      // A colleague may have changed it: read again, or every next press would be refused as well.
      const fresh = afterSend(draft, '', await fetchDraft(api, draft.id).catch(() => null), locale)
      setReview((now) => {
        if (!now) return now
        const drafts = now.drafts.flatMap((one) => (one.id !== draft.id ? [one] : fresh.gone ? [] : [fresh.draft]))
        return drafts.length === 0 ? null : { ...now, busy: false, pricesRefused: error, drafts }
      })
      if (fresh.sent) setSentIds([draft.id])
      if (fresh.gone) void load()
    }
  }
  /**
   * Take it back: each sent order the factory has not confirmed goes back to a draft (its number kept). PR-22 (video helper 12-21): one
   * answer per order, and NOTHING hidden — the notice says how many are drafts again, the green line keeps naming the ones still sent
   * with why each was refused (the API's reason in the reader's language; else the page's words).
   */
  const takeItBack = async (ids: readonly string[]) => {
    setSentState({ busy: true, refused: null })
    const answers: { id: string; refused: string | null }[] = []
    for (const id of ids) {
      try {
        const record = await fetchDraft(api, id)
        await takeBack(api, id, record.request.version, newIdempotencyKey())
        answers.push({ id, refused: null })
      } catch (error) {
        answers.push({ id, refused: takeBackRefusalOf(error, locale === 'it' ? 'it' : 'en') ?? refusalWords(error) })
      }
    }
    const outcome = takeBackOutcomeOf(answers, [...rows, ...sentAlone], locale === 'it' ? 'it' : 'en')
    setSentState({ busy: false, refused: outcome.why === null ? null : ts('ordersSheet.notTakenBack', { count: outcome.refused, why: outcome.why }) })
    if (outcome.wentBack.length > 0) {
      // the line keeps naming every order still with the factory (refused, or one that could not be taken back); none left: it closes
      setSentIds((now) => now.filter((id) => !outcome.wentBack.includes(id)))
      setNotice(ts('ordersSheet.takenBack', { count: outcome.wentBack.length }))
    }
    void load()
  }
  /** The picture of a row: its record read for its version (and a draft's files), then the window; you stay on the orders page. */
  const openPicture = async (order: OrderRow) => {
    const page = pictureDoorOf(order)
    if (!page) return
    // owr-s2-42 (item 6, look round 8 M-113; prototype rec.js:80 `${portalNo(o)} · ${o.subject || 'New order'}`): the window names the order by
    // its subject alone — the record's own (read here anyway; an ORDER row of the list carries none), else the row's — and the ONE title rule
    // (lib/order-cells/order-title.ts, in OrderPictureWindowView) says "Your order 8 · New order" when there is none; never the PO in the
    // subject's place (`rowTitleOf` falls back to the customer's reference: the list's own title, not this window's).
    const subjectOf = (read: string | null | undefined) => read?.trim() || order.subject?.trim() || null
    try {
      if (page.kind === 'request') {
        const record = await fetchDraft(api, page.id)
        const files = record.request.files ? [...record.request.files.logos, ...record.request.files.references] : []
        const choices = files.filter((file) => file.contentType.startsWith('image/') || file.contentType === 'application/pdf').map((file) => ({ fileId: file.id, name: file.originalName ?? '—', kind: pictureKindOf({ type: file.contentType, name: file.originalName ?? '' }), small: null }))
        // owr-s2-22: a sent order's own number ("Your order 7", the row's); a draft none (D7) — "Your order".
        setPicture({ page, number: order.yourNumber ? order.yourNumber.words[locale === 'it' ? 'it' : 'en'] : ts('ordersSheet.yourOrder'), subject: subjectOf(record.request.subject), version: record.request.version, fileId: record.request.picture?.fileId ?? null, choices, changed: pictureChangeOutside(record.request) })
      } else {
        const record = await fetchOrder(api, page.id)
        setPicture({ page, number: order.yourNumber ? order.yourNumber.words[locale === 'it' ? 'it' : 'en'] : ts('ordersSheet.yourOrder'), subject: subjectOf(record.order.subject), version: record.order.version, fileId: record.picture?.fileId ?? null, choices: [], changed: pictureChangeOutside(record) })
      }
    } catch (error) {
      setNotice(refusalWords(error))
    }
  }
  // owr-s2-13 (step 3; P/oplus.js coverModal, walks 113 / 114): the picture window's upload port — a draft or sent order's reference (the
  // draft's own upload: portal.orderDrafts.edit), a confirmed order's file (portal.upload + portal.comment, as the order page); none in a
  // preview or offline. The new file is used at once; the sheet reads again after the save.
  const mayUploadOrderFile = frame.me.permissions.includes('portal.upload') && frame.me.permissions.includes('portal.comment') && !frame.me.preview
  const pictureUpload = (page: RowPage): PictureUpload | null => {
    if (offline) return null
    if (page.kind === 'request') return mayDraft ? draftPictureUpload(portalDraftPort(api), page.id) : null
    if (!mayUploadOrderFile) return null
    return async (file) => {
      const bytes = await file.arrayBuffer()
      const contentType = file.type || 'application/octet-stream'
      const { file: announced, upload: target } = await announceOrderFile(api, page.id, { originalName: file.name, contentType, sizeBytes: file.size, sha256: await sha256Hex(bytes) })
      await putToStore(target, new Blob([bytes], { type: contentType }))
      const done = await completeOrderFile(api, page.id, announced.id)
      return { fileId: done.id, name: file.name, kind: pictureKindOf({ type: contentType, name: file.name }), small: null }
    }
  }
  const pageHref = (page: RowPage | null): string | null => (page ? (page.kind === 'order' ? `${frame.prefix}/orders/${encodeURIComponent(page.id)}` : `${frame.prefix}/orders/requests/${encodeURIComponent(page.id)}`) : null)
  // The list may not hold an order that was just sent (a filter, more orders than one page): it is read by itself, again with every read of the list.
  const [sentAlone, setSentAlone] = useState<readonly SentRow[]>([])
  useEffect(() => {
    const missing = sentElsewhere(rows, sentIds)
    if (missing.length === 0) return setSentAlone((now) => (now.length === 0 ? now : []))
    let live = true
    void Promise.all(missing.map((id) => fetchDraft(api, id).then((record) => sentRowOf(record.request), () => undefined))).then((read) => {
      // A read that failed says nothing: what is known stays.
      if (live) setSentAlone((now) => read.flatMap((row, index) => (row === undefined ? now.filter((known) => known.id === missing[index]) : row ? [row] : [])))
    })
    return () => {
      live = false
    }
  }, [api, rows, sentIds])
  const sentLine = sentLineOf([...rows, ...sentAlone], sentIds, locale === 'it' ? 'it' : 'en')
  // owr-s2-7 step 2 (prototype portal.js:128-133): "It is on your Prices page too" + Open Prices — a price holder only (My access's grain).
  const sentPrices = frame.access?.role?.seesPrices === true && seesRequests ? `${frame.prefix}/prices` : null

  // ---- owb-po7b (po7.1): the sheet's own doors — a typed cell of a draft saved in place, the "New order" row makes a draft and opens
  // nothing, every number / chip / picture / bin a door, the bulk bar. A draft deleted comes back with Undo.
  // owr-s2-3 (P5): the "x" of a sent order asks first, then withdraws it (taken back, then withdrawn: kept under "Withdrawn").
  const [askWithdraw, setAskWithdraw] = useState<string | null>(null)
  const turns = useRef(inTurns()).current
  /** This person's own last save on the sheet: the draft's version it made, and its cell. */
  const lastSave = useRef<{ readonly order: string; readonly cell: string; readonly version: number } | null>(null)
  const draftOf = (key: string) => rows.find((row) => row.id === key && row.kind === 'DRAFT')
  const refused = (key: string): SheetCommitAnswer => ({ kind: 'REFUSED', words: ts(key) })
  /**
   * owr-s2-3 (P14; prototype sheet.js `askable`): after Confirm a typed cell is an ask — the Sizes cell (the sizes typed; a size left
   * out is asked at 0) or the Pieces of a line of one size, as ONE change ask (the order page's Ask command, `CHANGE` with cells). It
   * changes nothing before the factory's yes; the cell then shows "⌛ new value" (the next read). Another product or material is asked
   * in the order's Ask window.
   */
  const askFromSheet = async (order: OrderRow, commit: SheetCommit): Promise<SheetCommitAnswer> => {
    const orderId = pageOf(order)?.id ?? order.id
    if (commit.lineKey === null || (commit.column !== 'sizes' && commit.column !== 'pieces')) return refused('ordersSheet.askInWindow')
    const lineId = lineIdOfKey(commit.lineKey)
    const line = (order.lines ?? []).find((entry) => entry.id === lineId)
    if (!line) return refused('ordersSheet.failed')
    let cells: ReturnType<typeof askCellsOf>
    if (commit.column === 'sizes') {
      const typed = sizesFromText(commit.value)
      if (typed === null || typed.length === 0) return refused('ordersSheet.typeSizes')
      cells = askCellsOf(line.sizes, typed)
    } else {
      const pieces = piecesOf(commit.value)
      const one = pieces === null ? null : onePieceCellOf(line.sizes, pieces)
      if (!one) return refused('ordersSheet.askSizesInstead')
      cells = [one]
    }
    if (cells === null) return refused('ordersSheet.askInWindow')
    try {
      await askRequest(api, orderId, { kind: 'CHANGE', cells: cells.map((cell) => ({ lineId, size: cell.size, quantity: cell.quantity })) }, newIdempotencyKey())
      void load()
      return { kind: 'ASKED' }
    } catch (error) {
      return { kind: 'REFUSED', words: refusalWords(error) }
    }
  }
  const saveInDraft = async (commit: SeenCommit): Promise<SheetCommitAnswer> => {
    const order = draftOf(commit.orderKey)
    if (!order) return refused('ordersSheet.typeDraftOnly')
    try {
      const record = await fetchDraft(api, order.id)
      const version = record.request.version
      const value = commit.value.trim()
      // Somebody else wrote in this draft since the list was read (the factory helps with it, a colleague too): the list is read again, and what was typed
      // goes only while its cell still says what this person saw. (Nobody wrote since this person's own last save, and it was in this cell: then it says that.)
      const cell = `${commit.lineKey ?? commit.orderKey}|${commit.column}`
      const mine = lastSave.current
      if (version !== order.version && !(mine?.cell === cell && mine.order === order.id && mine.version === version)) {
        const item = (await readList()).items.find((entry) => entry.id === order.id)
        const says = item ? saysOf(sheetOrdersOf([item], sheetCtx, true), commit) : null
        if (says === null || !commit.seen.includes(says)) void load()
        if (says === null) return { kind: 'REFUSED', words: ts('ordersSheet.failed'), stale: true }
        if (!commit.seen.includes(says)) return { kind: 'CHANGED', says }
      }
      if (commit.lineKey === null) {
        if (commit.column === 'what') await changeHeader(api, order.id, { version, subject: value === '' ? null : value }, newIdempotencyKey())
        else if (commit.column === 'wanted') await changeHeader(api, order.id, { version, requestedDate: value === '' ? null : value }, newIdempotencyKey())
        else return refused('ordersSheet.typeInWindow')
      } else {
        // owr-s2-3 (P13; owr-s2-2's one-line patches): a catalogue line takes its sizes here (and its pieces when it has one size); its
        // product and its material are a pick of the catalogue, made in the draft's window. A line in the customer's own words takes its
        // words, its material, its sizes and its pieces here.
        const lineId = lineIdOfKey(commit.lineKey)
        const catalogue = record.request.lines.find((entry) => entry.id === lineId)
        if (catalogue) {
          if (commit.column === 'sizes') {
            const sizes = sizesFromText(value)
            if (sizes === null || sizes.length === 0) return refused('ordersSheet.typeSizes')
            await changeLine(api, order.id, lineId, { version, sizes }, newIdempotencyKey())
          } else if (commit.column === 'pieces') {
            const pieces = piecesOf(value)
            if (pieces === null) return refused('ordersSheet.typePieces')
            if (catalogue.sizes.length !== 1) return refused('ordersSheet.askSizesInstead')
            await changeLine(api, order.id, lineId, { version, sizes: [{ size: catalogue.sizes[0]!.size, quantity: pieces }] }, newIdempotencyKey())
          } else return refused('ordersSheet.typeInWindow')
        } else {
          const line = (record.request.customLines ?? []).find((entry) => entry.id === lineId)
          if (!line || line.byPerson) return refused('ordersSheet.typeInWindow')
          if (commit.column === 'what') await changeCustomLine(api, order.id, line.id, { version, description: value === '' ? null : value }, newIdempotencyKey())
          else if (commit.column === 'material') await changeCustomLine(api, order.id, line.id, { version, colourText: value === '' ? null : value }, newIdempotencyKey())
          else if (commit.column === 'sizes') {
            const sizes = sizesFromText(value)
            if (sizes === null) return refused('ordersSheet.typeSizes')
            await changeCustomLine(api, order.id, line.id, { version, sizes }, newIdempotencyKey())
          } else if (commit.column === 'pieces') {
            const total = /^\d+$/.test(value) ? Number(value) : null
            if (value !== '' && (total === null || total < 1)) return refused('ordersSheet.typePieces')
            await changeCustomLine(api, order.id, line.id, { version, byPerson: false, quantity: total, sizes: [] }, newIdempotencyKey())
          } else return refused('ordersSheet.typeInWindow')
        }
      }
      lastSave.current = { order: order.id, cell, version: version + 1 } // each write of a draft counts its version up by one
      void load()
      return { kind: 'SAVED' }
    } catch (error) {
      return { kind: 'REFUSED', words: refusalWords(error), ...(isApiError(error) && error.kind === 'conflict' ? { stale: true } : {}) }
    }
  }
  /** An order takes an ask; the saves of one draft go one after the other, so a quick hand is never refused by its own save before. */
  const commitSheet = async (commit: SeenCommit): Promise<SheetCommitAnswer> => {
    const row = rows.find((entry) => entry.id === commit.orderKey)
    return row?.kind === 'ORDER' ? askFromSheet(row, commit) : turns(commit.orderKey, () => saveInDraft(commit))
  }
  /** owr-s2-3 (P5): withdraw a sent order the factory has not decided — today's Withdraw (kept under "Withdrawn"). */
  const withdrawOne = async (id: string) => {
    setWithdrawing(true)
    try {
      const record = await fetchDraft(api, id)
      await withdrawSent(api, id, record.request.version, newIdempotencyKey())
      setNotice(ts('ordersSheet.withdrawnOne'))
      frame.refreshTasks()
    } catch (error) {
      setNotice(refusalWords(error))
    } finally {
      setWithdrawing(false)
      void load()
    }
  }
  /** The "New order" row: what is typed makes a draft (the subject, the date wanted, or a line in the customer's words) and opens nothing. */
  const newOrderFromSheet = async (seed: { column: string; value: string }) => {
    const value = seed.value.trim()
    if (value === '' || offline) return
    try {
      const made = await createDraft(api, { source: 'PICKER', ...(seed.column === 'what' ? { subject: value } : seed.column === 'wanted' ? { requestedDate: value } : {}) }, newIdempotencyKey())
      if (seed.column === 'pieces' || seed.column === 'material' || seed.column === 'sizes') {
        const total = /^\d+$/.test(value) ? Number(value) : null
        await addCustomLine(api, made.request.id, { version: made.request.version, line: { kind: 'DESCRIBED', ...(seed.column === 'pieces' && total ? { quantity: total } : { description: value }) } }, newIdempotencyKey())
      }
    } catch (error) {
      setNotice(draftsFull(error) ? ts('refusal.draftsFull', { max: ORDERING_LIMITS.drafts }) : refusalWords(error))
      return void load()
    }
    await load()
    if (sheetFilter !== 'DRAFT' && sheetFilter !== 'ALL') place({ tab: 'DRAFT' }) // where the new draft stands
  }
  // ---- N15 (owner round 2026-12-17, Session 3 PR 2): "Mark as not read" / "Mark as read" — the rows follow at once; a refusal puts them back.
  const mayMark = !frame.me.preview
  const markRows = (chosen: readonly OrderRow[], unread: boolean) => {
    const rowsToMark = chosen.filter((row) => row.kind !== 'DRAFT' && pageOf(row) !== null).slice(0, MARK_MANY_MAX)
    if (!mayMark || rowsToMark.length === 0) return
    const before = new Map(rowsToMark.map((row) => [row.id, row]))
    setRows((current) => current.map((row) => (before.has(row.id) ? { ...row, unread, ...(unread || !row.news ? {} : { news: { newOrder: false, newFiles: 0, newMessages: 0 } }) } : row)))
    const one = rowsToMark[0]!
    void (rowsToMark.length === 1 ? markOrder(api, 'portal', one.kind === 'ORDER' ? 'ORDER' : 'REQUEST', pageOf(one)!.id, unread) : markOrders(api, 'portal', rowsToMark.map((row) => pageOf(row)!.id), unread)).catch((error: unknown) => {
      setRows((current) => current.map((row) => (before.has(row.id) ? { ...row, unread: before.get(row.id)!.unread, news: before.get(row.id)!.news } : row)))
      setNotice(refusalWords(error))
    })
    if (chosen.length > MARK_MANY_MAX) setNotice(ts('ordersSheet.markMany', { max: MARK_MANY_MAX }))
  }
  // ---- end N15
  /** A door of the sheet (`act:key`): the order's page, its chat, the design, the picture, a line to add, the bin, Send…. */
  const openTarget = (target: string) => {
    const { act, key } = parseTarget(target)
    // owb-po-f4b: every door of a request written like an e-mail (its number, its chip, its picture, Open) opens the request's own page.
    if (isInquiryKey(key)) {
      router.push(requestHref(frame.prefix, inquiryIdOfKey(key), { email: true })) // FR-10 (R2 #3)
      return
    }
    const row = rows.find((entry) => entry.id === key)
    if (!row) return
    const href = pageHref(pageOf(row))
    if (act === 'picture') void openPicture(row)
    else if (act === 'deleteDraft') acts.removeDrafts([row.id])
    // owr-s2-3 (P5, P14, P15): the "x" of a sent order · Ask the factory to cancel (the order's Ask window at Cancel) · Remake of …
    else if (act === 'withdraw') setAskWithdraw(row.id)
    else if (act === 'askCancel' && href) router.push(`${href}?ask=CANCEL`)
    else if (act === 'remake' && row.remakeOf) router.push(recordHref(frame.prefix, row.remakeOf.id))
    else if (act === 'send') void openReview([row.id])
    else if (act === 'addLine' && row.kind === 'DRAFT') router.push(`${frame.prefix}/orders/new?draft=${encodeURIComponent(row.id)}`)
    else if (act === 'chat' && href) router.push(`${href}?thread=open`)
    // N14, N15 (Session 3 PR 2): "N for you" (the order with its window open) · "1 new file" (its Files) · the mark
    else if (act === 'waits' && href) router.push(withWaitsOpen(href))
    else if (act === 'files' && href) router.push(`${href}?tab=files`)
    else if (act === 'mark') markRows([row], !row.unread)
    else if (href) router.push(href)
  }
  // owr-s2-3 (P12): + New row (a count the part follows) and Customise (the columns picked, this browser only; any failure: every column).
  const [newRowFocus, setNewRowFocus] = useState(0)
  const [customising, setCustomising] = useState(false)
  const [sheetColumns, setSheetColumns] = useState<readonly SheetColumnId[]>(PORTAL_SHEET_COLUMNS)
  useEffect(() => {
    try {
      setSheetColumns(pickedColumnsOf(window.localStorage.getItem(PORTAL_COLUMNS_KEY), PORTAL_SHEET_COLUMNS))
    } catch {
      // no storage here (a private window): every column
    }
  }, [])
  const pickSheetColumns = (next: readonly SheetColumnId[]) => {
    setSheetColumns(next)
    try {
      window.localStorage.setItem(PORTAL_COLUMNS_KEY, JSON.stringify(next))
    } catch {
      // kept for this visit only
    }
  }
  // ---- the acts on an order: the same on a card, on a row and for the ticked ones ---------------------------------------------------------
  const ta = useT(ACTS_NS)
  const production = useProductionPageWords()
  const lang = locale === 'it' ? ('it' as const) : ('en' as const)
  const rowById = useMemo(() => new Map(rows.map((row) => [row.id, row])), [rows])
  const workById = useMemo(() => new Map((work.board?.items ?? []).map((row) => [row.id, row])), [work.board])
  const readyOf = useMemo(() => new Map((work.board?.sendable ?? []).map((row) => [row.orderId, row.pieces] as const)), [work.board])
  const again = () => {
    void load()
    void work.reload()
  }
  const nameOf = (id: string): string => {
    const row = rowById.get(id)
    const own = row?.yourNumber?.words[lang]
    if (own) return own
    if (row) return rowTitleOf(row) ?? ts('ordersSheet.noSubject')
    const inWork = workById.get(id)
    return inWork ? rowName(inWork, locale, production.t) : ts('ordersSheet.yourOrder')
  }
  const acts = useOrderActs({
    read: work.board,
    nameOf,
    draftVersionOf: (id) => rowById.get(id)?.version ?? null,
    onChanged: again,
    onSend: (ids) => void openReview(ids),
    onTakeBack: (id) => void takeItBack([id]),
  })
  const urgent = useUrgentOrder({ api, read: work.board, locale, t: production.t, held: frame.me.preview ? production.t('held.preview') : offline ? production.t('held.offline') : null, reload: work.reload })
  const answers = useAnswers({ held: frame.me.preview ? production.t('held.preview') : heldOffline, onChanged: again })
  /** What the factory asks a yes for, by the order it is about. */
  const asksByOrder = useMemo(() => {
    const out = new Map<string, Ask[]>()
    for (const ask of asksOf(work.approvals, locale)) if (ask.order) out.set(ask.order.id, [...(out.get(ask.order.id) ?? []), ask])
    return out
  }, [work.approvals, locale])
  const packagesHref = frame.me.packages === true ? `${frame.prefix}/packages` : null
  const targetOf = (row: OrderRow): ActTarget => ({
    id: pageOf(row)?.id ?? row.id,
    kind: row.kind,
    life: row.life ?? 'SENT',
    refused: row.lifeNote?.kind === 'REFUSED' || row.lifeNote?.kind === 'QUOTE_OVER',
    row: workById.get(row.id) ?? null,
    takeBack: row.may?.takeBack ?? false,
  })
  const waitsOf = (row: OrderRow) =>
    waitingButtonOf({ kind: row.kind, asks: asksByOrder.get(row.id)?.length ?? 0, forYou: row.waitCounts?.forYou ?? 0, ready: readyOf.get(row.id) ?? 0, maySend: row.lifeNote?.kind === 'REFUSED' ? mayDraft : mayOrder || mayDraft, packages: packagesHref !== null, refused: row.lifeNote?.kind === 'REFUSED' })
  const pressWaits = (row: OrderRow) => {
    const waits = waitsOf(row)
    if (waits?.kind === 'YES') answers.open(asksByOrder.get(row.id) ?? [])
    else if (waits?.kind === 'SEND') void openReview([row.id])
    else if (waits?.kind === 'AGAIN') acts.run('SEND_AGAIN', targetOf(row))
    else if (waits?.kind === 'PACKAGE' && packagesHref) router.push(packagesHref)
    else if (waits) openTarget(`waits:${row.id}`)
  }
  /** The end of a row: the one button that waits, then ⋯. */
  const rowActs = (order: OrdersSheetOrder, touch: boolean) => {
    const row = rowById.get(order.key)
    if (!row) return null
    const target = targetOf(row)
    return (
      <span className="fw-oact">
        <WaitsButton name={nameOf(row.id)} waits={waitsOf(row)} onPress={() => pressWaits(row)} />
        <OrderActsMenu name={nameOf(row.id)} acts={acts.actsOf(target)} onAct={(id: ActId) => acts.run(id, target)} touch={touch} />
      </span>
    )
  }
  const cardMenu = (row: ProductionRow, name: string) => {
    const order = rowById.get(row.id)
    const target: ActTarget = order ? targetOf(order) : { id: row.id, kind: 'ORDER', life: 'IN_PRODUCTION', row }
    return <OrderActsMenu name={name} acts={acts.actsOf(target)} onAct={(id) => acts.run(id, target)} touch={phone} />
  }
  const urgentUse = work.board?.urgencyOn ? work.board.urgentUse : null
  usePortalBand(
    state === 'forbidden'
      ? { title: t('list.title') }
      : {
          ...listBandOf({ words, asOf: read?.asOf ?? null, newOrder }),
          more: [
            // One hand's width has no switch beside the tabs: the other look is here.
            ...(phone && mayBoard ? [{ id: 'look', label: ta(look === 'where' ? 'look.list' : 'look.where'), onSelect: () => pickLook(look === 'where' ? 'list' : 'where') }] : []),
            ...(urgent.count > 1 && frame.me.permissions.includes('portal.production.urgency')
              ? [{ id: 'urgent-order', label: ta('board.urgentOrder'), description: urgentUse ? ta('board.urgentUse', { used: urgentUse.used, max: urgentUse.max }) : undefined, onSelect: urgent.open }]
              : []),
          ],
        },
  )
  // ---- end owb-po7b
  const above = (
    <>
      {/* owr-s2-15 (C-P2): the switch sits on the tabs row in both views (the part's filtersEnd); the failed reads are said here, once. */}
      {downloadFailed ? <Banner tone="danger" title={t('sheet.downloadFailed')} action={<Button size="sm" onClick={() => void downloadAll()}>{t('state.retry')}</Button>} /> : null}
      {requests.state === 'error' ? (
        <ReadFailed
          title={t('list.requestsFailed')}
          onRetry={() => {
            setRequests((current) => ({ ...current, state: 'loading' }))
            void loadRequests()
          }}
        />
      ) : null}
      {askWithdraw ? (
        <Banner
          tone="warning"
          title={ts('ordersSheet.withdrawOne', { title: rowTitleOf(rows.find((row) => row.id === askWithdraw) ?? { subject: null, customerRef: null }) ?? ts('ordersSheet.noSubject') })}
          action={
            <span className="fw-pos-acts">
              <Button size="sm" onClick={() => setAskWithdraw(null)}>
                {ts('ordersSheet.cancel')}
              </Button>
              <Button
                size="sm"
                variant="danger"
                heldReason={heldOffline ?? (withdrawing ? ts('ordersSheet.busy') : null)}
                onClick={() => {
                  const id = askWithdraw
                  setAskWithdraw(null)
                  void withdrawOne(id)
                }}
              >
                {ts('ordersSheet.withdraw')}
              </Button>
            </span>
          }
        />
      ) : null}
      {notice ? <Banner tone="info" title={notice} action={<button type="button" className="fw-pos-chip" onClick={() => setNotice(null)}>{ts('ordersSheet.ok')}</button>} /> : null}
      {/* owr-portal-fa (H1): after the sheet's first read — a line that lands from `?sent=` names its order at once, never "No subject yet". */}
      {sentLine && read ? (
        <SentLine
          // owr-s2-6 (P16): "Open the order" — the ONE order just sent (its request page until the factory confirms, then the order's).
          model={{
            titles: sentLine.titles,
            takeBack: mayOrder && sentLine.takeBack.length > 0,
            takeBackCount: sentLine.takeBack.length, // PR-22: "Take back 1 of 2" when not every one can go back
            busy: sentState.busy,
            refused: sentState.refused,
            open: sentLine.page ? (sentLine.page.kind === 'order' ? recordHref(frame.prefix, sentLine.page.id) : requestHref(frame.prefix, sentLine.page.id)) : null,
            prices: sentPrices /* owr-s2-7 step 2 */,
            numbers: sentLine.numbers, // owr-portal-fa (L2): "Sent: Your order 7 · …" / "(Your order 7, Your order 8)"
            remakeOf: sentLine.remakeOf,
            listed: sentLine.ids.length === 1 ? (sentListed[sentLine.ids[0]!] ?? null) : null,
          }}
          onTakeBack={() => void takeItBack(sentLine.takeBack)}
          onOk={() => {
            setSentIds([])
            setSentState({ busy: false, refused: null })
          }}
        />
      ) : null}
      {sheetFilter === 'ALL' ? (
      <span className="fw-pos-bar">
        {/* PR-16: the chip counts every row it shows again — the read's withdrawn, refused and cancelled rows and the requests closed (the group's and the search's). */}
        <WithdrawnChip count={withdrawnCount(rows) + withdrawnInquiries(group, q, requests.state === 'ready' ? requests.rows : [], locale === 'it' ? 'it' : 'en')} shown={showWithdrawn} onToggle={() => setShowWithdrawn(!showWithdrawn)} />
      </span>
      ) : null}
    </>
  )
  // ---- end owb-po7

  // The tabs come with their numbers, and what we ask of the person stands over the list: all of it at once.
  const firstReads = useFirstReads(state === 'loading' || requests.state === 'loading' || (look === 'where' && work.state === 'loading'))
  if (state === 'forbidden') return <NotInAccess {...closedHere(frame)} />

  // owb-po7b (po7.1): the Sheet — S2's ONE part, kind `portal`, fed by this page's adapter; no price column for anybody. The office-ticked
  // portal columns and "Download (Excel)" stay (the List shows the columns; the band and Export keep the file).
  // owb-po-f4b: the requests written like an e-mail come first, as the List shows them (the group, the search, the one that needs you on
  // top); the tabs count them with the rest (ONE rule).
  const sheetCtx = { locale: locale === 'it' ? ('it' as const) : ('en' as const), t: ts, ownColumns: read?.ownColumns ?? [], mayAsk: frame.me.permissions.includes('portal.salesOrders.ask') && !frame.me.preview, mayOrder, keepsDrafts: mayDraft, mayMark }
  // owr-s2-15 (C-P2): the List shows the same rows (and the same tabs) as the Sheet.
  const allSheetOrders = [...sheetOrdersOfInquiries(group, q, requests.state === 'ready' ? requests.rows : [], sheetCtx, showWithdrawn), ...sheetOrdersOf(rows, sheetCtx, showWithdrawn)]
  const sheetOrders = allSheetOrders.filter((order) => tabHolds(sheetFilter, order.life))
  // owb-po-lm2 (prototype `filterTabs`): each tab with its count, tinted as the prototype's — the Sheet's and the List's.
  const sheetTabs = { items: PORTAL_SHEET_FILTERS.map((id) => ({ id, words: ts(`ordersSheet.filter.${id}`), tone: SHEET_TAB_TONE[id], count: read ? allSheetOrders.filter((order) => tabHolds(id, order.life)).length : null })), active: sheetFilter, onPick: (id: string) => (isPortalSheetFilter(id) ? place({ tab: id }) : undefined) }
  // owr-s2-3 (walk 33; prototype sheet.js sheetBulk): "Send the drafts · 2…" and "Delete the drafts · 2" count the drafts picked — the
  // Sheet's and the List's ONE band (owr-s2-15, prototype portal.js `sheetBulk('portal', list)` above the List's table).
  // Only the looks: a changed order or a price is answered alone, with its lines and its sums on the screen.
  const asksIn = (keys: readonly string[]): Ask[] => keys.flatMap((key) => asksByOrder.get(key) ?? []).filter((ask) => isLook(ask.kind))
  const looksThere = asksIn([...asksByOrder.keys()])
  const inWork = sheetFilter === 'OPEN' || sheetFilter === 'ALL'
  const sheetBulk = [
    // The ticked orders in work: sooner, wait, one yes to all their designs, their files.
    ...(inWork && work.board?.urgencyOn && frame.me.permissions.includes('portal.production.urgency') ? [{ id: 'sooner', words: ta('bulk.sooner'), icon: 'clock', countOf: acts.many.sooner.count, run: acts.many.sooner.run }] : []),
    ...(inWork && frame.me.permissions.includes('portal.salesOrders.ask') && mayBoard ? [{ id: 'wait', words: ta('bulk.wait'), icon: 'pause', countOf: acts.many.wait.count, run: acts.many.wait.run }] : []),
    ...(inWork && looksThere.length > 0
      ? [{ id: 'yes', words: ta('bulk.yesNone'), icon: 'check', countOf: (keys: readonly string[]) => asksIn(keys).length, wordsOf: (count: number) => ta(nounOf(looksThere.map((ask) => ask.kind)) === 'design' ? 'bulk.yes' : 'bulk.yesThings', { count }), run: (keys: readonly string[]) => answers.open(asksIn(keys)) }]
      : []),
    ...(inWork && frame.me.permissions.includes('portal.customerDocuments.view') && mayBoard ? [{ id: 'files', words: ta('bulk.files'), icon: 'download', countOf: acts.many.files.count, run: acts.many.files.run }] : []),
    // owr-portal-fa (H2; prototype sheet.js:151 — "Send the drafts · n…" for every portal person): a draft keeper who may not order counts
    // every draft picked; its window then says who sends them (sheet.js:143).
    ...(mayOrder || mayDraft ? [{ id: 'send', words: ts('ordersSheet.sendDrafts'), icon: 'send', primary: true, ellipsis: true, countOf: (keys: readonly string[]) => keys.filter((key) => { const draft = draftOf(key); return draft !== undefined && ((draft.may?.send ?? false) || !mayOrder) }).length, run: (keys: readonly string[]) => void openReview(keys) }] : []),
    ...(mayDraft
      ? [{ id: 'deleteDrafts', words: ts('ordersSheet.deleteDrafts'), icon: 'trash-2', countOf: (keys: readonly string[]) => keys.filter((key) => draftOf(key)?.may?.delete ?? false).length, run: (keys: readonly string[]) => acts.removeDrafts(keys.filter((key) => draftOf(key)?.may?.delete ?? false)) }]
      : []),
    // N15 (Session 3 PR 2): the bold ones read · the others not read again (at most 100; none in the office's preview).
    ...(mayMark
      ? ([false, true] as const).map((unread) => ({
          id: unread ? 'markUnread' : 'markRead',
          words: ts(unread ? 'ordersSheet.markUnread' : 'ordersSheet.markRead'),
          icon: unread ? 'mail' : 'mail-open',
          countOf: (keys: readonly string[]) => markPlanOf(sheetOrders, keys, unread).length,
          run: (keys: readonly string[]) => {
            const plan = markPlanOf(sheetOrders, keys, unread)
            markRows(rows.filter((row) => plan.includes(row.id)), unread)
          },
        }))
      : []),
    { id: 'export', words: ts('ordersSheet.export'), icon: 'download', run: () => void downloadAll() },
  ]
  // owr-s2-7 step 1: "For your customer…" — the selected confirmed and sent orders (never a draft) to ONE customer of the book.
  const sheetBulkSlot =
    book.state === 'ready' && book.manage && book.choices.length > 0
      ? (keys: readonly string[]) => {
          const linkable = bookOrdersOf(rows, keys)
          return (
            <BookBulkSelect
              choices={book.choices}
              count={linkable.length}
              busy={bookBulk.busy}
              said={bookBulk.said}
              onPick={(customerId) => {
                setBookBulk({ busy: true, said: null })
                void linkMany(api, customerId, linkable).then((linked) => setBookBulk({ busy: false, said: { linked } }))
              }}
            />
          )
        }
      : null
  // owr-s2-15 (look round 2, S2-4 foot; prototype sheet.js:162): "last change" = the newest line the customer reads of the rows read.
  const lastChange = lastChangeOf(rows.map((row) => row.lastNews?.at))
  const sheet = (
    <div className="fw-pos-top">
      {above}
      <ListFilterBar filter={bar} />
      <SheetPicturesProvider value={{ read: sheetPictures, sourceOf: (record) => (record.kind === 'REQUEST' ? 'customerRequest' : 'customerOrder') }}>
        <OrdersSheet
          kind="portal"
          orders={sheetOrders}
          columns={sheetColumns}
          empty={noRows.instead ?? undefined}
          filters={sheetTabs}
          onCommit={commitSheet}
          onOpen={openTarget}
          {...(mayDraft ? { onNewOrder: (seed: { column: string; value: string }) => newOrderFromSheet(seed) } : {})}
          bulk={sheetBulk}
          {...(sheetBulkSlot ? { bulkSlot: sheetBulkSlot } : {})}
          live={{ lastChange, flashKeys: [] }}
          // owb-po-lm2 (prototype `sheetHTML`, S2's props #2129): Sheet | List on the tabs row; Find an order… and Export in the toolbar; the
          // office-ticked portal columns after Details (never a money column: the orders sheet has no price for anybody).
          filtersEnd={<LookSwitch look={look} looks={looksFor({ phone, board: mayBoard })} onPick={pickLook} />}
          // owr-s2-7 step 2 (prototype sheet.js:165): "Prices ›" before the autosave words — a price holder only (My access's grain).
          toolbarAside={
            sentPrices ? (
              <Button asChild size="sm" variant="ghost">
                <a href={sentPrices}>
                  <Banknote size={14} aria-hidden /> {ts('ordersSheet.prices')} <ChevronRight size={14} aria-hidden />
                </a>
              </Button>
            ) : null
          }
          toolbar={
            <span className="fw-pos-acts">
              <Input
                key={q}
                type="search"
                aria-label={ts('ordersSheet.find')}
                placeholder={ts('ordersSheet.find')}
                defaultValue={q}
                onKeyDown={(event) => (event.key === 'Enter' ? go(group, (event.target as HTMLInputElement).value) : undefined)}
                onBlur={(event) => (event.target.value.trim() !== q.trim() ? go(group, event.target.value) : undefined)}
              />
            </span>
          }
          // owb-po-lm2d (prototype `sheetHTML`): Export last, at the right of the toolbar. owr-s2-3 (P12, prototype sheet.js:165): after
          // "✓ Autosave on" — + New row (the cursor in the "New order" row) · Customise (the columns, this browser only) · Export.
          toolbarEnd={
            <>
              {mayDraft ? (
                <Button size="sm" heldReason={heldOffline} onClick={() => setNewRowFocus((count) => count + 1)}>
                  <Plus size={14} aria-hidden /> {tsheet('office.newRow')}
                </Button>
              ) : null}
              <Button size="sm" onClick={() => setCustomising(true)}>
                <SlidersHorizontal size={14} aria-hidden /> {tsheet('office.customise.open')}
              </Button>
              <Button size="sm" heldReason={downloading ? ts('ordersSheet.busy') : null} onClick={() => void downloadAll()}>
                {ts('ordersSheet.export')}
              </Button>
            </>
          }
          newRowFocus={newRowFocus}
          extraColumns={portalColumnsOf(read)
            .filter((column) => !column.grain)
            .map((column) => ({
              id: column.columnId,
              words: portalColumnLabel(column, locale),
              valueOf: (key: string) => portalCellText(column, rows.find((row) => row.id === key)?.values?.[column.columnId], locale, { yes: t('sheet.yes'), no: t('sheet.no'), day: words.day }),
            }))}
          loading={state === 'loading' && !read}
          error={state === 'error' ? ts('ordersSheet.failed') : null}
        />
      </SheetPicturesProvider>
      {read && nextOffsetOf(rows) < read.count ? (
        <span className="fw-pos-bar">
          <Button size="sm" heldReason={loadingMore ? ts('ordersSheet.busy') : heldOffline} onClick={() => void more()}>
            {ts('ordersSheet.showMore')}
          </Button>
        </span>
      ) : null}
    </div>
  )
  // owr-s2-15 (look round 2, C-P2; prototype portal.js portalOrders, the List): the same card — the tabs with Sheet · List, the bulk band —
  // then the plain table of the design's six columns; the drafts bar and the line after Send above it, as in the Sheet.
  const list = (
    <div className="fw-pos-top">
      {above}
      <ListFilterBar filter={bar} />
      <SheetPicturesProvider value={{ read: sheetPictures, sourceOf: (record) => (record.kind === 'REQUEST' ? 'customerRequest' : 'customerOrder') }}>
        <PortalListView
          orders={sheetOrders}
          empty={noRows.instead ?? undefined}
          factsOf={(key) => {
            const row = rows.find((entry) => entry.id === key)
            return { lastNews: row?.lastNews ?? null, late: row ? waitChipsOf(row.waits).some((chip) => chip.kind === 'LATE') : false, refused: row?.lifeNote?.kind === 'REFUSED' }
          }}
          filters={sheetTabs}
          filtersEnd={<LookSwitch look={look} looks={looksFor({ phone, board: mayBoard })} onPick={pickLook} />}
          bulk={sheetBulk}
          {...(sheetBulkSlot ? { bulkSlot: sheetBulkSlot } : {})}
          lateWord={ts('ordersSheet.waits.LATE')}
          refusedWord={ts('ordersSheet.refused')}
          actsOf={rowActs}
          loading={state === 'loading' && !read}
          onOpen={openTarget}
        />
      </SheetPicturesProvider>
      {state === 'error' ? <Banner tone="danger" title={ts('ordersSheet.failed')} /> : null}
      {read && nextOffsetOf(rows) < read.count ? (
        <span className="fw-pos-bar">
          <Button size="sm" heldReason={loadingMore ? ts('ordersSheet.busy') : heldOffline} onClick={() => void more()}>
            {ts('ordersSheet.showMore')}
          </Button>
        </span>
      ) : null}
    </div>
  )
  // "Where it is": the same tabs, then the board of the orders in work: exactly the ones the tab counts.
  const sheetById = new Map(allSheetOrders.map((order) => [order.key, order]))
  const counted = allSheetOrders.map((order): CountedOrder => {
    const row = rowById.get(order.key)
    const page = row ? pageOf(row) : null
    const inquiry = isInquiryKey(order.key) ? requests.rows.find((request) => request.id === inquiryIdOfKey(order.key)) : undefined
    return {
      id: order.key,
      life: order.life,
      name: order.number || ts('ordersSheet.yourOrder'),
      pieces: order.pieces ?? 0,
      day: row?.orderedOn ?? inquiry?.receivedAt.slice(0, 10) ?? null,
      quote: row?.lifeNote?.kind === 'QUOTE' ? ((row.waitCounts?.forYou ?? 0) > 0 ? 'ASKS' : 'STANDS') : null,
      href: inquiry ? requestHref(frame.prefix, inquiry.id, { email: true }) : row ? pageHref(page) : null,
      picture: row && page ? { source: row.kind === 'ORDER' ? 'customerOrder' : 'customerRequest', id: page.id } : null,
    }
  })
  const whole = work.board && state === 'ready' ? wholeBoard(work.board, counted, read !== null && nextOffsetOf(rows) >= read.count) : work.board ? { board: work.board, sent: undefined, others: new Map<string, CountedOrder>() } : null
  const where = (
    <div className="fw-pos-top">
      {above}
      <SheetFilterTabs filters={sheetTabs} filtersEnd={<LookSwitch look={look} looks={looksFor({ phone, board: mayBoard })} onPick={pickLook} />} />
      {work.state === 'error' && !work.board ? (
        <Banner tone="danger" title={ta('board.failed')} action={<Button size="sm" onClick={() => void work.reload()}>{ta('board.again')}</Button>} />
      ) : (
        <ProductionBoardView
          model={{
            board: whole?.board ?? null,
            sent: whole?.sent,
            others: whole?.others,
            prefix: frame.prefix,
            updates: work.updates,
            pictures,
            ordersReading: state === 'loading' || requests.state === 'loading',
            // Until the orders are read: its own reference, what the sheet says of an order without a subject.
            subjectOf: (row) => sheetById.get(row.id)?.subject?.trim() || (state === 'loading' ? row.customerRef?.trim() : null) || null,
            packagesHref,
          }}
          actions={{ onOpen: (row) => router.push(whole?.others.get(row.id)?.href ?? rowHref(frame.prefix, row)), onShowUpdates: again }}
          menuOf={cardMenu}
        />
      )}
    </div>
  )
  const anOrder = rows.find((row) => row.kind === 'ORDER') // the page behind any of them is brought while this one is read
  // The windows over the page: Review and send, the picture of the order, the acts' own.
  return (
    <>
      {firstReads ? <FirstRead page /> : null}
      {firstReads ? <FootWaits /> : null}
      {look === 'where' ? where : look === 'sheet' ? sheet : list}
      <BringNext page="portal.order" href={anOrder ? pageHref(pageOf(anOrder)) : null} lists={ORDER_LISTS} />
      {acts.windows}
      {urgent.window}
      {answers.window}
      {review ? (
        <ReviewSendWindow
          // owr-s2-3 (walk 33): the note to the factory and each card's picture, as the design's window
          model={{
            open: true,
            drafts: review.drafts,
            currency: review.currency,
            note: review.note,
            noteDoor: true,
            held: review.busy && review.drafts.length === 0 ? ts('ordersSheet.busy') : mayOrder ? heldOffline : ts('ordersSheet.sendNotYours'),
            busy: review.busy,
            results: review.results,
            pictures: { read: sheetPictures, source: 'customerRequest' },
            to: frame.me.company.name, // owr-portal-fa (L6): "To Seed Factory A · Sales. …"
            noSend: mayOrder ? null : { names: orderers && orderers.length > 0 ? orderers.join(', ') : null }, // owr-portal-fa (H2 / L6)
            subjects: review.subjects,
            refused: review.refused,
            pricesRefused: review.pricesRefused,
          }}
          actions={{
            onClose: () => setReview((now) => (now?.busy ? now : null)),
            onNote: (text) => setReview((now) => (now ? { ...now, note: text } : now)),
            onSubject: (id, text) => setReview((now) => (now ? { ...now, subjects: { ...now.subjects, [id]: text } } : now)),
            onSend: () => void sendReviewed(),
            onTakePrices: (draft) => void takePrices(draft),
            onOpenDraft: (draft) => router.push(`${frame.prefix}/orders/requests/${draft.id}`),
          }}
        />
      ) : null}
      {/* owr-s2-3 (P12): Customise — the office's ONE DS preferences window, the portal's columns, kept in this browser only. */}
      {customising ? (
        <PreferencesModal
          open
          onClose={() => setCustomising(false)}
          value={preferencesOfPicked(sheetColumns, PORTAL_SHEET_COLUMNS)}
          onConfirm={(next: PreferencesValue) => {
            pickSheetColumns(pickedOfPreferences(next, PORTAL_SHEET_COLUMNS))
            setCustomising(false)
          }}
          allColumns={PORTAL_SHEET_COLUMNS.map((id) => ({ key: id, label: id === 'act' ? tsheet('office.customise.act') : tsheet(`part.col.${id}`), ...(id === 'act' ? { locked: true, lockSide: 'right' as const } : {}) }))}
          defaultVisible={PORTAL_SHEET_COLUMNS}
          pageSizeChoices={[]}
          sortFieldOptions={[]}
          showSticky={false}
          title={tsheet('office.customise.title')}
          listHint={tsheet('office.customise.hint')}
        />
      ) : null}
      {picture ? (
        <OrderPictureWindow
          open
          onClose={() => setPicture(null)}
          number={picture.number}
          subject={picture.subject}
          record={{ source: picture.page.kind === 'request' ? 'customerRequest' : 'customerOrder', recordId: picture.page.id }}
          now={{ fileId: picture.fileId, version: picture.version }}
          changed={picture.changed}
          choices={picture.choices}
          save={orderPictureSaver(api, orderPicturePath('portal', picture.page.kind, picture.page.id))}
          upload={pictureUpload(picture.page)}
          closed={frame.me.filesOpen === false}
          onSaved={() => void load()}
        />
      ) : null}
    </>
  )
}
