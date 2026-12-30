'use client'

import { hearsMoneyWaits } from '@nexus/factory-domain/sales/orders/money-waits'
import { useStateOf } from '../../../../lib/use-state-of'
import { formatDate } from '../../../../lib/i18n/format'
import { useBeforePrint } from './before-print/use-before-print'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { OWN_ORDER_PARTS, PRODUCTION_PARTS } from './overview/api' // owb-of-lm12: the Overview's parts a designer on the order reads
import { usePathname, useRouter, useSearchParams } from 'next/navigation'
import { isApiError } from '../../../../lib/api/errors'
import { readOnceMore, spreadLater } from '../../../../lib/api/read-once-more' // FR-10 (R2 #10): the parts' one quiet 429 retry
import { useOfficeApi, useOfficeSession } from '../../../../lib/session/context'
import { useOrderMargin } from './margin/use-margin'
import { WithMessages } from '../../../../record-panels/i18n'
import { PaperMailState } from '../../../../record-panels/PaperMailState'
import { RecordCustomFields } from '../../../../record-panels/custom-fields/RecordCustomFields' // B-TH-280
import { NoCustomFieldCard } from './view/overview/FlowParts' // owr-buildc-f6 (row 18): the design's empty Custom fields card
import { readStyle } from '../../inquiries/api'
import type { ChangedStyle } from '../daily-model'
import { listVersions, type VersionsAnswer } from '../../quotes/api'
import {
  getSchedule,
  listAmendments,
  getOrder,
  getSdi,
  getSettlement,
  listCancelReasons,
  listOrderWorkOrders,
  type AmendmentsAnswer,
  type CancelReason,
  type Order,
  type Schedule,
  type OrderWorkOrder,
  type SdiStatus,
  type Settlement,
} from '../api'
import { isStepUpCancelled, useLive, useStepUp } from '../hooks'
import { useSetPrice } from '../price/use-set-price'
import { keepPageFacts, officeWaitDoorsOf, useOrderPage, withPageFacts } from './page/use-order-page' // N14, N15, N32 (owner round 2026-12-17, Session 3)
import { pictureSetSeen } from '../../../../lib/record-picture/changed' // N9
import { olderRead } from '../../../../lib/records/older-read' // fx-11: a read older than the record held is dropped
import { abilitiesOf, landingOf, readProblem, companyToday, writeProblem } from '../model'
import { readOnlyOnPage } from '../model' // F-OO-211: the custom fields' read-only reader (the view's own rule)
import type { RecordTab } from '../model' // N14 (Session 3)
import { FIRST_TAB, recordTabs } from '../model' // owr-s2-41 step 2: "Open Money" only where the page has a Money tab
// F-SA-239: the page live part by part (the read's own watch list, one coalesce table, stale tabs, typed work kept).
import { changedBy, EMPTY_QUEUE, enqueue, nextDue, opened, ORDER_PARTS, partsOf, take, watchedIds, type LiveQueue, type OrderPagePart } from './live'
import { PART_LOADING, type Loaded, type OrderRecordModel, type Part, type RecordActsBase, type RecordDialog } from './record-model'
import { OrderRecordView } from './view/OrderRecordView'
// ---- F-OP-134 (N-5): one acts hook per tab — the container mounts them and hands the view what they return as plain props ----
import { useBandActs } from './use-band-acts'
import { CREDIT_TERM, creditAgainDoorOf, withoutCreditTerm } from './credit-again-door'
import { SEND_TERM, sendDoorOf, withoutSendTerm } from './send-door'
import { useOverviewActs } from './use-overview-acts'
import { useLinesActs } from './use-lines-acts'
import { useProductionActs } from './use-production-acts'
import { useShipmentsActs } from './use-shipments-acts'
import { useMoneyActs } from './use-money-acts'
import { withSalesOf } from './with-sales' // owr-s2-4 step 5 (O16)
import { customerNameOf } from '../../../../lib/order-cells/customer-name' // owr-s2-39a step 2: the files' customer by its short name
import { usePriceCheckCard } from './use-price-check-card' // F-CP-142: Money's Price check card
import { useLinesReads } from './lines/use-lines-reads' // session 2 PR 4: what the Lines tab reads for itself
import { useOfficeLines } from './lines/use-office-lines' // F-OL-03: what is typed in the Lines tab, Review and save, two people
import { ADD_TERM, addDoorOf, withoutAddTerm } from './lines-add-door' // owr-s2-27: S4's ?tab=lines&add=1 door
// ---- end F-OP-134
// ---- B-W2b-323 (orders in depth on screen) ----
import { useLocale, useT } from '../../../../lib/i18n/provider'
import { useOrderDepth } from '../depth/use-order-depth'
import { confirmationHeld, NAMESPACE as DEPTH } from '../depth/model'
// B-W2b-340: the configurator of an order line (its "Options" dialog).
import { OrderLineOptions } from './configurator/OrderLineOptions'
// B-W2b-368 (XF1:02): "Waits for the factory review" with each unit's review.
import { useReviewBanner } from './review-banner/use-review-banner'
import { ReviewBanner } from './review-banner/view/ReviewBanner'
import { LabelsOwed } from '../../../../record-panels/labels-owed/LabelsOwed'
import { createElement } from 'react'
// B-W2b-380 (XF6:02): cost changed since priced, on the order's lines.
import { useCostChanged } from '../../_shared/cost-changed/use-cost-changed'
import { costChangeWords } from '../../_shared/cost-changed/model'
import { CostChangedMark } from '../../_shared/cost-changed/view/CostChangedMark'
// ---- B-TH-214: the docked thread on the order (RecordFrame; Activity's tools in its "⋯") ----
import { OfficeRecordThread } from '../../../_shared/record-thread/OfficeRecordThread'
// B-TH-256: what points at the order (complaints, returns, planning's re-promises, the gates' refusals).
import { useOrderLinks } from './links/use-order-links'
import { useDeliverTo } from './overview/use-deliver-to' // owr-s2-7 step 1
import { mayReadPlaces, useMockupPages } from './overview/use-mockup-pages' // owr-s2-7: the mockup viewer's read, made here (check-view-boundaries)
import { forgetRecord } from '../../../../lib/record-picture/cache' // owr-buildc-f5f6s (row 21): the order's picture read again after a mockup is on
import { mayAskProof, proofLinesOf } from './proof/model' // owr-s3-asks
import { ProofAskWindow } from './proof/ProofAsk' // owr-s3-asks
import { useFloorAsks } from './production/use-floor-asks' // owr-s2-9w G1: the floor's asks of the order
import { useAskAcceptance } from './changes/use-ask-acceptance' // owr-s2-9w G2: Ask <customer> to accept
import { useAddCharge } from './use-add-charge' // owr-s2-9w G3: Add a charge
// F-SA-230: the ⋯ menu's People — the production lane's dialogs' catalogues (the dialogs are use-band-acts').
import { SUPERVISOR_NS } from '../../../_shared/production-supervisor/model'
import { NOTES_NS } from '../../../production/_shared/notes/model'
import { useOrderProduction } from './overview/use-order-production' // F-SA-232: Overview's production read (the order's own pieces)
import { useEndUndo } from './take-back/use-end-undo'
import { onOrderUndone } from './take-back/undone-here'
import { useOrderAsks } from './production/use-order-asks' // F-PT-103: the order's asks (the issues list)
import { healthViewOf } from './production/now' // F-PT-404: the health mark through the page's one read
import { useStyleSpecs } from './production/use-style-specs' // F-PT-401: the order's styles (What we make it to)
import { styleIdsOf } from './production/specs' // F-PT-401
import { useCustomerReceipt } from './production/use-customer-receipt' // F-PT-304: Record what the customer sent…
import { useAskBuyers } from './production/use-ask-buyers' // F-PT-304: Ask the buyers…
import { customerGoodsOf } from './production/materials' // F-PT-304
import { getReadiness, type ReadinessRow } from '../../../production/work-orders/daily/api' // F-SA-234: the work orders' materials
// F-SA-236: this order's customer requests and the approvals we asked it (Changes).
import { listOrderRequests, type BrandRequest } from '../../../home/approvals/requests/api'
import { readRecordRequests, type OfficeRequest } from '../../../../record-panels/approvals/api'
import { useOrderFiles } from '../../../_shared/record-thread/use-order-files' // F-SA-237: the order's files (one read, two places)
import type { OrderFilesHost } from '../../../_shared/record-thread/use-order-files' // F-OP-215
// ---- F-OF-301: the files in depth on the order page — Versions… of the order's own files, mounted ONCE here
import { useFileDepth } from '../../../../record-panels/files/use-file-depth'
import { DepthDialogs } from '../../../../record-panels/files/view/DepthParts'
import { previewLink } from '../../../../record-panels/files/api'
import { storeUrl } from '../../../../record-panels/store'
import { filesReadOnly, orderFilesOf } from '../../../../lib/record-thread/files-view/model'
// ---- end F-OF-301
import { orderFileHrefOf } from '../../../_shared/record-thread/order-file-href' // F-OF-101: a block's door "Open on … ›"
// owr-s2-mounts (BLOCKS A47, owr-ov-a7's state): a design request still waits → the ONE "Do it anyway…" window, in the flow's words
import { DesignLook } from '../../../_shared/design-look/DesignLook' // one way for a design to the customer: the look, then the send
import { DoItAnywayWindow } from '../../../../lib/window-shell/view/DoItAnywayWindow'
import { useFlowWords } from './flow-words'
import { OrderDock } from './dock/OrderDock' // F-SA-262: the dock's pick of ONE conversation
import { aboutPlace } from './dock/discuss' // F-SA-266: "Show on the page" — a message about a part of the order jumps back to its row
import { narrowNow, tabAddress } from '../../../_shared/record-frame/address' // F-OP-210: the in-page moves keep the dock's scope
import type { Work } from './overview/api' // F-SA-262
// F-SA-243: the order page is a door of the ONE review window (Home › Approvals' own), its "Decide for <customer>" too.
import { useRequestReviewDoor } from '../../../home/approvals/requests/use-request-review-door'
import { doorListOf } from '../../../home/approvals/requests/model'
import { InvoiceWaitsProvider } from '../../../_shared/invoice-waits/InvoiceWaits'
import { VatCheckProvider } from '../../../_shared/vat-check/VatCheck'
import { CustomerOverrideProvider } from '../../../_shared/customer-override/CustomerOverride'
// F-SA-244: the conversation side of a change — the told lines of the order's changes, the cards' facts, Who was told.
import { askFactsOf, changeFactsOf, readToldChanges, type ToldChanges } from './told'
import { stillRowsOf } from './changes/model'
import { WhoWasToldDialog } from './WhoWasTold'
import { useCameIn } from '../../../finance/money/came-in/use-came-in'
import { useOrderFlow } from './band/use-order-flow' // owb-of5: the design band's legs, picture, request and strip
import { useOrderOwnColumns } from './use-own-columns' // owr-s2-f2a (finish row 5)
import type { OrderFile } from '../../../../lib/record-thread/files-view/model' // owr-s4-f9 (row 55)
import { measurementsHrefOf } from './viewer-measurements' // owr-s4-f9 (row 55): the rider's measurement profile page
import { ORDER_TAB_LISTS } from './first-lists'
import { bringOrderParts, bringTab } from '#later/areas/sales/orders/record/view/order-parts'
import { useLater } from '../../../../lib/ahead/use-later'
import { bringFirstLook } from './first-look'
import { WordListsLater } from '../../../../lib/i18n/lists'
import { useChatPanel } from '../../../../lib/record-frame/chat-panel'
import { orderReadsOf } from './order-reads' // nr-file-acts (D2): the page reads only what its reader may read (no 403 call)

/**
 * `/w/<company>/sales/orders/<id>` (SCR-039): loads the order (orders.view; the API checks its company and customer),
 * and the parts its tabs show by the person's rights — its work orders with their floor progress (workorders.view), the
 * settlement and each issued invoice's SDI state (invoices.view), the quote's acceptance evidence (quotes.view) — and
 * does what the view asks, one write at a time, each with the order's version as read (a 409 reads it again and says
 * so): a new promise, ready by hand, close; the deposit's bank-details page, the payment (with the TD02: a fresh
 * authenticator code), the TD02's send to SDI. Live: events that name the order or a record of its chain read it again.
 * B-W2a-50: the payment schedule and the amendments (Changes tab) with it; "Amend order" holds the draft here (each style
 * read for its sizes and colourways; Review asks the API's preview, Apply sends the version as read); close and reopen
 * lines; the cancel's impact check when its dialog opens, then the cancel with the typed number; copy as a new quote.
 * F-OP-134 (N-5): each tab's acts live in their own container hook (use-band-acts, use-overview-acts, use-lines-acts,
 * use-production-acts, use-shipments-acts, use-money-acts); this container mounts them with the one write and the one dialog slot,
 * and hands the view what they return as plain props (a view never imports a hook that fetches).
 */
/** B-W2b-380: no lines yet (the order is read). */
const NO_LINES: readonly never[] = []

/** The catalogues the order's page loads (W1 browser repair: its tests draw the record with these, as the page does). */
export const RECORD_NAMESPACES = ['orders', 'sales', 'lists', 'records', DEPTH /* B-W2b-323 */, SUPERVISOR_NS, NOTES_NS /* F-SA-230 */, 'order-shipments' /* F-OS-101 (L11) */] as const

export function OrderRecord({ orderId }: { orderId: string }) {
  return (
    <WithMessages namespaces={RECORD_NAMESPACES}>
      <WordListsLater lists={ORDER_TAB_LISTS} />
      <RecordContainer orderId={orderId} />
    </WithMessages>
  )
}

const part = <T,>(value: T): Part<T> => ({ value, problem: null })
const ISSUED = (status: string) => status !== 'DRAFT'
/** The windows that draw the schedule, the settlement or an invoice's state; some open from Overview's rows. */
const MONEY_WINDOWS: ReadonlySet<RecordDialog['kind']> = new Set(['depositLink', 'depositPayment', 'sdiSend', 'moneyPlan', 'undoPayment', 'stopPage'])
/** N14 (Session 3): the live parts that can move what waits on the order beside ORDER_PARTS (those read the whole order again). */
const WAIT_PARTS: readonly OrderPagePart[] = ['quality', 'files']

function RecordContainer({ orderId }: { orderId: string }) {
  const api = useOfficeApi()
  const session = useOfficeSession()
  const pathname = usePathname()
  const router = useRouter()
  const params = useSearchParams()
  const prefix = pathname.replace(/\/sales\/orders\/[^/]+\/?$/, '')
  const can = useMemo(() => abilitiesOf(session.permissions), [session.permissions])
  const reads = useMemo(() => orderReadsOf(session.permissions), [session.permissions]) // nr-file-acts (D2)
  // F-SA-230: the tabs re-cut; an old address lands on its new tab and section (`?tab=margin` → Money #margin with the margin grain).
  const landing = landingOf(params?.get('tab'), can)
  const [order, setOrder] = useState<Loaded<Order>>({ status: 'loading' })
  const orderOfTabs = order.status === 'ready' ? order.value : null
  const tabsOfReader = useMemo(() => recordTabs(can, orderOfTabs), [can, orderOfTabs]) // N14 (Session 3): a waiting row opens only a tab this reader has
  // An address may name a tab this reader does not have (an old link to Money): the first tab, never one that reads for ever.
  const tab = tabsOfReader.includes(landing.tab) ? landing.tab : FIRST_TAB
  // F-OP-210: through tabAddress — an arrival: every term kept as it came (a scope, the narrow view, `new`, a message to open at).
  useEffect(() => {
    if (!landing.moved) return
    router.replace(tabAddress(pathname, window.location.search, landing.tab, { anchor: landing.anchor, arrival: true }), { scroll: false })
  }, [landing.moved, landing.tab, landing.anchor]) // eslint-disable-line react-hooks/exhaustive-deps

  const current = useRef<Order | null>(null)
  const [workOrders, setWorkOrders] = useState<Part<OrderWorkOrder[]> | null>(can.viewWorkOrders ? PART_LOADING : null)
  const [settlement, setSettlement] = useState<Part<Settlement> | null>(can.viewInvoices ? PART_LOADING : null)
  const [sdi, setSdi] = useState<Record<string, Part<SdiStatus>> | null>(can.viewInvoices ? {} : null)
  const [versions, setVersions] = useState<Part<VersionsAnswer> | null>(null)
  const [dialog, setDialog] = useState<RecordDialog | null>(null)
  const dialogRef = useRef<RecordDialog | null>(null)
  dialogRef.current = dialog
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState<OrderRecordModel['notice']>(null)
  const [dialogProblem, setDialogProblem] = useState<OrderRecordModel['dialogProblem']>(null)
  const [changed, setChanged] = useState<{ at: string; parts?: readonly string[]; by?: string | null } | null>(null)
  const [schedule, setSchedule] = useState<Part<Schedule> | null>(null)
  const [amendments, setAmendments] = useState<Part<AmendmentsAnswer> | null>(null)
  const [changeStyles, setChangeStyles] = useState<Record<string, ChangedStyle | null | undefined>>({})
  // B-W2b-16: the CANCEL reasons (the code a close of lines names, and its words on a closed line).
  const [cancelReasons, setCancelReasons] = useState<CancelReason[] | null>(null)
  const asksReasons = dialog?.kind === 'closeLines'
  useEffect(() => {
    if (!asksReasons) return
    const abort = new AbortController()
    listCancelReasons(api, abort.signal)
      .then(setCancelReasons)
      .catch(() => setCancelReasons(null))
    return () => abort.abort()
  }, [api, asksReasons])
  const { stepUp, guard, ensureFresh, submitStepUp, cancelStepUp } = useStepUp(api)

  // What only one tab or window draws is read when that shows, and again with the order while it does; until then it is owed.
  const draws = { work: tab === 'production', money: tab === 'money' || (dialog !== null && MONEY_WINDOWS.has(dialog.kind)), quote: tab === 'changes' }
  const drawsRef = useRef(draws)
  drawsRef.current = draws
  const owed = useRef({ work: true, money: true, quote: true })
  const readDrawn = useCallback(
    (value: Order) => {
      const turnOf = (part: keyof typeof owed.current): boolean => {
        if (!drawsRef.current[part] || !owed.current[part]) return false
        owed.current[part] = false
        return true
      }
      const money = turnOf('money')
      // FR-10 (fix round 2026-12-21, R2 #10; P2: never the shared client): a part read refused with 429 in a burst (a resync, a reload
      // of every tab) is asked ONCE more, quietly, each part at its own moment (lib/api/read-once-more.ts) while the page still shows
      // this order; a second refusal is the part's own "Couldn't load … · Try again", as before.
      const partRead = <T,>(read: () => Promise<T>): Promise<T> => readOnceMore(read, () => current.current?.id === value.id, spreadLater())
      if (can.viewWorkOrders && turnOf('work'))
        partRead(() => listOrderWorkOrders(api, value.id))
          .then((rows) => setWorkOrders(part(rows)))
          .catch((error: unknown) => setWorkOrders({ value: null, problem: readProblem(error) }))
      if (can.viewInvoices && money) {
        partRead(() => getSettlement(api, value.id))
          .then((answer) => setSettlement(part(answer)))
          .catch((error: unknown) => setSettlement({ value: null, problem: readProblem(error) }))
        const issued = value.chain.invoices.filter((invoice) => ISSUED(invoice.status))
        setSdi((known) => Object.fromEntries(issued.map((invoice) => [invoice.id, known?.[invoice.id] ?? PART_LOADING])))
        for (const invoice of issued) {
          partRead(() => getSdi(api, invoice.id))
            .then((answer) => setSdi((known) => ({ ...(known ?? {}), [invoice.id]: part(answer) })))
            .catch((error: unknown) => setSdi((known) => ({ ...(known ?? {}), [invoice.id]: { value: null, problem: readProblem(error) } })))
        }
      }
      if (can.viewQuotes && value.chain.quote && turnOf('quote')) {
        setVersions((known) => known ?? PART_LOADING)
        const quoteId = value.chain.quote.id
        partRead(() => listVersions(api, quoteId))
          .then((answer) => setVersions(part(answer)))
          .catch((error: unknown) => setVersions({ value: null, problem: readProblem(error) }))
      }
      // B-W2a-50: the payment schedule and the amendments (none yet: nothing to read). nr-file-acts (D2): the schedule only for who
      // reads it (orders.view): never a 403 call for the designer.
      if (reads.schedule && value.depositRequired !== null && money) {
        setSchedule((known) => known ?? PART_LOADING)
        partRead(() => getSchedule(api, value.id))
          .then((answer) => setSchedule(part(answer)))
          .catch((error: unknown) => setSchedule({ value: null, problem: readProblem(error) }))
      }
    },
    [api, can.viewWorkOrders, can.viewInvoices, can.viewQuotes, reads.schedule],
  )
  useEffect(() => {
    if (current.current) readDrawn(current.current)
  }, [draws.work, draws.money, draws.quote, readDrawn])
  const loadParts = useCallback(
    (value: Order) => {
      owed.current = { work: true, money: true, quote: true }
      // What does not show now is dropped: back on its tab it says that it reads, never the numbers of before the change.
      const shows = drawsRef.current
      if (!shows.work) setWorkOrders(can.viewWorkOrders ? PART_LOADING : null)
      if (!shows.money) {
        setSettlement(can.viewInvoices ? PART_LOADING : null)
        setSdi(can.viewInvoices ? {} : null)
        setSchedule(null)
      }
      if (!shows.quote) setVersions(null)
      readDrawn(value)
      // F-SA-236: the amendments (with their frozen snapshots) are read when "Before → after" opens, no longer on every read: Changes'
      // history comes from the ONE `…/changes` read (the depth's). gh-s1-reread (A4): while "Before → after" is open its snapshots stay
      // (a re-read under it — the poll, a live event — no longer turns the window into an endless "Reading…"); closed, they are read again
      // when it next opens.
      if (dialogRef.current?.kind !== 'compare') setAmendments(null)
    },
    [readDrawn, can.viewWorkOrders, can.viewInvoices],
  )

  // F-SA-236: the amendments' snapshots for "Before → after" (read when the dialog opens; a line the order no longer holds is named
  // by its style: those styles are read too).
  const readAmendments = useCallback(
    // gh-s1-reads (glitch hunt 12-07, F15): the one amendment "Before → after" shows (was every amendment with both snapshots).
    (value: Order, amendmentId?: string) => {
      if (value.amendments.count === 0) return setAmendments(part({ orderId: value.id, number: value.number, reapprovalNeededAt: value.reapprovalNeededAt, amendments: [] }))
      setAmendments((known) => known ?? PART_LOADING)
      listAmendments(api, value.id, undefined, amendmentId ? { amendmentId } : {})
        .then((answer) => {
          setAmendments(part(answer))
          const own = new Set(value.lines.map((line) => line.styleId))
          const missing = [...new Set(answer.amendments.flatMap((entry) => entry.diff.lines.map((line) => line.styleId)))].filter((styleId) => !own.has(styleId))
          for (const styleId of missing)
            readStyle(api, styleId, undefined, value.partyId)
              .then((style) => setChangeStyles((known) => ({ ...known, [styleId]: style })))
              .catch(() => setChangeStyles((known) => ({ ...known, [styleId]: null })))
        })
        .catch((error: unknown) => setAmendments({ value: null, problem: readProblem(error) }))
    },
    [api],
  )

  // fx-11 (end check): the page never goes back to an older version of its order (olderRead, as the purchase order since fx-10): a live
  // re-read that left before a write and answered after it would put the order as it was back, and the next write would send that
  // version and be refused as changed (409). Such a read is dropped: the write's own answer is newer, and its event reads it again.
  const setValue = useCallback((next: Order): boolean => {
    if (olderRead(current.current, next)) return false
    next = keepPageFacts(current.current, next) // N14, N32: a write's own answer comes without what waits and the message
    current.current = next
    setOrder({ status: 'ready', value: next })
    return true
  }, [])
  // N14, N9 (Session 3): what waits and who chose the picture move without the order's version (an ask sent or answered, a paid notice,
  // a problem): the order is read again and ONLY those facts are laid on the page — safe under typed work.
  const layPageFacts = useCallback((fresh: Order) => {
    const known = current.current
    if (!known || known.id !== fresh.id || olderRead(known, fresh)) return
    current.current = withPageFacts(known, fresh)
    setOrder({ status: 'ready', value: current.current })
  }, [])
  const rereadPage = useCallback(() => {
    getOrder(api, orderId)
      .then(layPageFacts)
      .catch(() => undefined) // what is shown stays
  }, [api, orderId, layPageFacts])

  const load = useCallback(async () => {
    try {
      const next = await getOrder(api, orderId)
      if (!setValue(next)) return // fx-11: an older read than the page holds
      setChanged(null)
      loadParts(next)
    } catch (error) {
      if (isApiError(error) && error.kind === 'not_found') setOrder({ status: 'not_found' })
      // owr-s2-4 step 5 (O16): a designer not on the order reads "This order is with sales." (existence only).
      else if (isApiError(error) && error.kind === 'forbidden') setOrder({ status: 'forbidden', ...(withSalesOf(error) ? { withSales: true } : {}) })
      else setOrder({ status: 'error', problem: readProblem(error) })
    }
  }, [api, orderId, setValue, loadParts])

  // The small questions of the parts below, in one, beside the order itself: each part gets its answer when it asks (first-look.ts).
  const company = session.company?.code ?? null
  useEffect(() => bringFirstLook(api, company, orderId), [api, company, orderId])
  useEffect(() => {
    void load()
  }, [load])

  // ---- F-SA-239: live, part by part — an event re-reads only the parts the order read's own watch list names for it (and only when it
  // names one of the order's records), through ONE coalesce table (parts 700 ms; piece counts 3 s trailing, ≤ 1 read / 10 s); Money,
  // Shipments and Files only while they show (else stale, read when opened); under typed work the order waits for Reload.
  // B-TH-214: the tab's live state shows in the shell's band; F-SA-232: the stream's state for Overview's freshness line.
  const queueRef = useRef<LiveQueue>(EMPTY_QUEUE)
  const [queueTick, setQueueTick] = useState(0)
  const tabRef = useRef(tab)
  // The programs of the other tabs and of the windows come when the page stands; that of the tab in the address beside the order itself.
  useEffect(() => void bringTab(tab).catch(() => undefined), [tab]) // the tab says it
  useLater(bringOrderParts)
  tabRef.current = tab
  const runPartsRef = useRef<(parts: readonly OrderPagePart[]) => void>(() => undefined)
  const toldSoonRef = useRef<() => void>(() => undefined) // F-SA-244
  const noticesRef = useRef<() => void>(() => undefined) // gh-s1-rest (S1-A14)
  const pictureRef = useRef<() => void>(() => undefined) // N9 (Session 3)
  const reconnectRef = useRef<() => void>(() => void load())
  // F-PT-402: the customer's tech pack hangs on the order's inquiry — its file events are the page's too (read again on Production).
  const packRef = useRef<{ readonly inquiryId: string | null; readonly again: () => void }>({ inquiryId: null, again: () => undefined })
  const liveState = useLive(
    (change) => {
      const value = current.current
      if (!value) return
      // F-SA-244: a new message on the order's conversation may be a change's line: its told lines are read again (a moment later).
      if (change.type === 'thread.message_posted' && change.fields.recordType === 'SalesOrder' && change.fields.recordId === value.id) toldSoonRef.current()
      // gh-s1-rest (glitch hunt S1-A14): the customer said it paid for this order — its "I paid" notices are read again now, on any tab
      // (Money's count, Overview's waiting row; a notice moves nothing owed, so no part of the order's watch list re-reads them).
      if (change.type === 'payment_notice.sent' && change.fields.salesOrderId === value.id) {
        noticesRef.current()
        rereadPage() // N14: it waits for us
      }
      // N9 (Session 3): somebody chose another picture — the order is read again (its picture, "Changed by …"), never under typed work.
      if (pictureSetSeen('office', change)?.id === value.id) pictureRef.current()
      const ids = watchedIds(value, value.live)
      if (packRef.current.inquiryId) ids.add(packRef.current.inquiryId) // F-PT-402
      const parts = partsOf(change, value.live, ids)
      if (parts.length === 0) return
      if (parts.includes('files') && tabRef.current === 'production') packRef.current.again() // F-PT-402: the pack on Production
      queueRef.current = enqueue(queueRef.current, change.type, parts, Date.now(), tabRef.current)
      setQueueTick((count) => count + 1)
    },
    () => reconnectRef.current(),
  )
  // One timer for the next due moment; what is due is read, nothing waiting is dropped.
  useEffect(() => {
    const due = nextDue(queueRef.current)
    if (due === null) return
    const timer = setTimeout(() => {
      const { read, queue } = take(queueRef.current, Date.now())
      queueRef.current = queue
      if (read.length > 0) runPartsRef.current(read)
      setQueueTick((count) => count + 1)
    }, Math.max(0, due - Date.now()))
    return () => clearTimeout(timer)
  }, [queueTick])
  // A tab that opens reads its stale parts.
  useEffect(() => {
    const { read, queue } = opened(queueRef.current, tab)
    if (read.length === 0) return
    queueRef.current = queue
    runPartsRef.current(read)
  }, [tab])
  // ---- end F-SA-239

  // gh-s1-reread (glitch hunt 12-07, T2): what MY write moves beside the order — the production read (headline, work, dates, still to do,
  // Asks & changes), the work-order changes list and the band's own reads (legs, baskets, design, notices, log) — is read again at once,
  // not at the next poll (≤ 30 s on a server without the stream). Set below, once those hooks exist.
  const afterWriteRef = useRef<() => void>(() => undefined)
  /** One write; the order it answers (when it answers one) replaces the page's, then the parts are read again. */
  const write = useCallback(
    async (run: () => Promise<Order | null>, success: string | null, keepDialog = false) => {
      if (busy) return
      setBusy(true)
      setNotice(null)
      setDialogProblem(null)
      try {
        const next = await run()
        if (next) {
          setValue(next)
          loadParts(next)
        } else await load()
        afterWriteRef.current() // gh-s1-reread (A9, B3, F3, F4)
        if (!keepDialog) setDialog(null)
        if (success) setNotice({ tone: 'success', words: { key: success } })
      } catch (error) {
        if (isStepUpCancelled(error)) return
        const words = writeProblem(error)
        if (dialogRef.current) setDialogProblem(words)
        else setNotice({ tone: 'danger', words })
        if (words.reload) void load()
      } finally {
        setBusy(false)
      }
    },
    [busy, load, loadParts, setValue],
  )

  const version = () => current.current?.version ?? 1

  // ---- F-SA-232: the production read (every part on arrival: the band's health and Overview need it); the line sizes' window is
  // use-overview-acts' (F-OP-134). F-OO-145: read before the tabs' acts — Overview's gate acts build Planning's model from it ----
  // owb-of-lm12 (B9/B10): a designer on the order without "Allow production" reads the Overview's parts by name (the server's own list).
  const production = useOrderProduction(api, order.status === 'ready' ? order.value.id : null, true, can.viewOwn && !can.viewWorkOrders ? OWN_ORDER_PARTS : null)
  // ---- end F-SA-232
  // ---- F-PT-103: the order's asks and questions (the ONE issues list, orders.view), read while Production shows ----
  const asks = useOrderAsks(api, order.status === 'ready' ? order.value.id : null, tab === 'production')
  // ---- end F-PT-103
  // owr-s2-9w G1 (walk 88): the order's open floor asks (Problems & holds), read while Production shows.
  // owr-s2-f3 (N3; P rec.js:507): the floor's asks are rows of the order's waiting list — read on Overview and Changes too, not only Production.
  const floorAsks = useFloorAsks({ api, orderId: order.status === 'ready' ? order.value.id : null, enabled: tab === 'production' || tab === 'overview' || tab === 'changes', setNotice, onMoved: rereadPage /* N14: the answered row goes */ })
  // ---- F-PT-401 (L6): the order's styles, read once "What we make it to" came into view (product.styles.view) ----
  const specsOrder = order.status === 'ready' ? order.value.id : null
  const [specsSeen, setSpecsSeen] = useStateOf([specsOrder], false)
  const mayStyles = session.permissions.includes('product.styles.view')
  const specStyles = order.status === 'ready' ? styleIdsOf(order.value) : { ids: [], more: 0 }
  const styleSpecs = useStyleSpecs(api, specsOrder, specStyles.ids, mayStyles && specsSeen && tab === 'production')
  // ---- end F-PT-401
  // ---- F-OP-134 (N-5): the tabs' acts, one container hook per tab, each with the one write and the order as last read ----------------
  const ready = order.status === 'ready' ? order.value : null
  const ownColumns = useOrderOwnColumns({ api, order: ready, can, load }) // owr-s2-f2a (finish row 5): the customer's own columns
  const endedAgain = useRef<() => void>(() => undefined)
  endedAgain.current = () => {
    void load()
    afterWriteRef.current()
  }
  const onEnded = useEndUndo(useCallback(() => endedAgain.current(), []))
  // An Undo pressed at the foot of the screen that was made before this page opened (a Confirm on the draft).
  useEffect(() => onOrderUndone((undoneId) => (undoneId === orderId ? endedAgain.current() : undefined)), [orderId])
  const actsBase: RecordActsBase = { api, orderId, current, write, version, setNotice, load, loadParts, onEnded }
  const band = useBandActs({ ...actsBase, order: ready, permissions: session.permissions, stepUp: { ensureFresh, guard }, setDialog /* F-OP-101: the yes in place */, againProduction: production.again /* F-OO-142: a promise save reads the headline and dates again */, againAsks: asks.again /* F-PT-103 */ })
  // F-OL-05: the lines' own windows (close, reopen, cancel, split, the order fields); the lines themselves are typed in the Lines tab (use-office-lines.ts).
  const lines = useLinesActs({
    ...actsBase,
    setDialog,
    permissions: session.permissions, // F-OP-111: the split's Ship to reads the customer's addresses (parties.view)
  })
  const productionActs = useProductionActs({
    api,
    order: ready,
    tab,
    changeWaits: production.state?.status === 'ready' && (production.state.read.changes?.stillToDo?.rows.length ?? 0) > 0,
    can,
    permissions: session.permissions,
    setNotice,
    // F-OP-112: a work order made in place reads the order and its production again.
    reload: () => {
      void load()
      production.again()
    },
    // F-OP-113: a work order changed in place reads the order's work again, in place (its rows keep their places).
    rereadWork: () => production.again(['work', 'headline', 'changes']),
    offline: liveState === 'offline', // F-OP-116: the decide window holds its writes offline
    // F-PT-404 (B-PT-007): the mark reads the production read's headline (no second GET) and reads it again after a write.
    health: { view: ready && production.state?.status === 'ready' ? healthViewOf(ready, production.state.read.headline) : null, reread: () => production.again(['headline']) },
  })
  // F-OS-303: a return or a complaint opened from the Shipments tab reads the order's links again (they are read below).
  const linksAgain = useRef<() => void>(() => undefined)
  // owr-s2-33 (W-14f): the claim window's "<number> · <subject>" — the subject is the band's read (useOrderFlow, below), kept here.
  const claimSubject = useRef<string | null>(null)
  const shipments = useShipmentsActs({ order: ready, prefix, permissions: session.permissions, reload: () => void load() /* F-OP-119 */, api /* F-OP-121 */, setNotice /* F-OP-121 */, onCaseOpened: () => linksAgain.current() /* F-OS-303 */, shipmentsOpen: tab === 'shipments' /* os-fx9 (N-01): the rows' facts only on Shipments */, subjectOf: () => claimSubject.current /* owr-s2-33 */ })
  // ---- F-CP-142 (customer page plan C3): Money's "Price check" — read while Money shows, by a price holder only (else hidden, F-OM-301:
  // no call); its save and take-over say so in the page's one notice.
  const priceCheck = usePriceCheckCard({ api, orderId, can, tab, version: order.status === 'ready' ? order.value.version : null, permissions: session.permissions, setNotice })
  // ---- end F-CP-142
  // F-OM-301 / 302: read before Money's acts — an accept, a cost line or a target reads them again (the acts' rereads).
  // B-W2a-72: the Margin tab reads the order's margin while it is open.
  // F-SA-230: Margin is Money's last section (#margin), read while Money shows, with the margin grain.
  const margin = useOrderMargin(api, orderId, tab === 'money' && can.margin, session.permissions, order.status === 'ready' ? order.value.version : null)
  // gh-s1-lines (B11): set below, once the Lines tab's changes exist — Make the invoice leaves through its guard.
  const leaveToRef = useRef<(href: string) => void>((href) => router.push(href))
  const money = useMoneyActs({
    ...actsBase,
    permissions: session.permissions,
    sdi,
    setSdi,
    stepUp: { ensureFresh, guard },
    onInvoiced: (invoiceId) => leaveToRef.current(`${prefix}/finance/invoices/${invoiceId}?tab=lines`), // gh-s1-lines (B11): through the leave guard
    // F-OM-203: the order as read and the page's address (Money's "Invoice shipped goods…" door into Finance).
    order: ready,
    prefix,
    rereads: { priceCheck: priceCheck.actions.onRetry, margin: margin.retry }, // F-OM-301 / 302
    me: session.user.displayName, // F-OM-fx3 (W-11): the hand windows' who line
  })
  // ---- end F-OP-134

  // B-W2b-380 (XF6:02): the lines' cost sheets (once per revision) while the Lines tab shows them, with the cost grain.
  const costChanges = useCostChanged({ api, companyId: order.status === 'ready' ? order.value.companyId : null, lines: order.status === 'ready' ? order.value.lines : NO_LINES, enabled: order.status === 'ready' && can.cost && tab === 'lines' })
  // B-W2b-323: the orders in depth (reads by tab, writes with the order's version; an answered order replaces the page's).
  const locale = useLocale()
  const t = useT('orders')
  const depth = useOrderDepth({
    api,
    session,
    order: order.status === 'ready' ? order.value : null,
    tab,
    // F-OC-203 (L9): the confirmation is made and sent in the order's own language (the hook reads it from the order).
    onOrder: (next) => {
      setValue(next)
      loadParts(next)
    },
    onReload: () => void load(),
    onAmendDone: () => {
      setChanged(null)
      setDialog(null)
    },
  })
  packRef.current = { inquiryId: depth.model.techPack?.value?.inquiry?.id ?? null, again: () => depth.actions.onRetry?.('techPack') } // F-PT-402
  // ---- F-OL-03, session 2 PR 4: the Lines tab's own reads (the new lines asked, this customer's products), and what I typed in it, Review
  // and save, two people — mounted after the depth read (the company's freeze rules make a change priced).
  const linesReads = useLinesReads({ api, orderId, order: ready, can, permissions: session.permissions, open: tab === 'lines', load })
  const officeLines = useOfficeLines({
    ...actsBase,
    order: ready,
    can,
    freeze: depth.model.freeze?.value ?? null,
    language: locale === 'en' ? 'en' : 'it',
    showTab: (next) => {
      if (tab !== next) router.replace(tabAddress(pathname, window.location.search, next, { narrow: narrowNow() }))
    },
    reads: linesReads.reads,
    readsActs: linesReads.acts,
    leftWords: (what, seq) => t(`save.left.${what}`, { seq: seq ?? '' }),
    // F-OL-04: the line's ⋯ "Options and artwork…" opens today's window (OrderLineOptions, its own container) for that line.
    options: (lineId, onClose) => {
      const value = current.current
      const line = value?.lines.find((entry) => entry.id === lineId)
      return value && line ? createElement(OrderLineOptions, { key: `options-${lineId}`, api, order: value, line, permissions: session.permissions, onReload: () => void load(), opened: true, onClose }) : null
    },
    go: (href) => router.push(href), // F-OL-07: after "Leave and discard"
  })
  // ---- end F-OL-03
  // ---- owr-s2-27 (S4's ask, shared-asks 21:09): `?tab=lines&add=1` opens the Lines tab's first empty row ONCE on load — only when the order may still
  // change and this person may add lines (else the tab only, no window, no error) — then drops `add=1` (replace: no history entry).
  const addAsked = params?.get(ADD_TERM) ?? null
  const addDone = useRef(false)
  leaveToRef.current = officeLines.leaveTo // gh-s1-lines (B11)
  const landRef = useRef(officeLines.actions.onLand)
  landRef.current = officeLines.actions.onLand
  const openAddLine = officeLines.actions.onNewLine
  useEffect(() => {
    if (addDone.current) return
    const door = addDoorOf({ tab, add: addAsked }, ready, can)
    if (!door) return
    addDone.current = true
    if (door === 'open') openAddLine?.()
    router.replace(withoutAddTerm(window.location.href), { scroll: false })
  }, [addAsked, ready, tab, can, openAddLine, router])
  // ---- end owr-s2-27
  // F-OO-125: a line's Change quantity or sizes… starts the amendment (Lines' acts) and focuses its style group (the page's one focus);
  // F-OO-144: the requested date's Change… opens its small dialog in the page's one slot; F-OO-210: the office note writes through
  // the Orders sheet's own write with the page's one write (the acts base).
  // F-OO-145: Next dates' gates — Planning's own dialogs from the production read's dates, their writes through the one write.
  // F-OO-106: the order's own credit hold (read with sales.credit.view); after a credit act the yes's read and the headline again.
  // F-OO-106 (walk #2): mounted after the depth read — the credit part reads the yes's read (a credit hold the order read does not name).
  // F-MS-103: the stage set by hand (production.brand.manage) — Set, Change and Clear through the one write, the headline read again.
  // owr-s2-9w G2 (walks 44, 50): "Ask <customer> to accept" — read while Changes shows (orders.manage), asked through the one write.
  // owr-s2-9w G3 (walk 42): "Add a charge" on Lines › Charges (the price grain and the amendment's rule; live once owr-s2-9b lands).
  const addCharge = useAddCharge({ base: actsBase, order: ready, can, busy })
  const askAcceptance = useAskAcceptance({ base: actsBase, order: ready, enabled: tab === 'changes' && can.manage, againChanges: () => depth.actions.onRetry?.('changes') })
  const overview = useOverviewActs({ setDialog /* F-OO-144 */, base: actsBase /* F-OO-210 */, gates: { production: production.state, again: production.again, permissions: session.permissions, me: session.user.id, prefix, live: liveState } /* F-OO-145 */, credit: { permissions: session.permissions, reread: () => { depth.actions.onRetry?.('approval'); production.again(['headline']) }, approval: depth.model.approval?.value ?? null /* walk #2 */ } /* F-OO-106 */, stage: { permissions: session.permissions, production: production.state, reread: () => production.again(['headline']) } /* F-MS-103: the stage set by hand, then the headline again */ })
  // `?credit=again` (Today's "Ask again…"): the window that checks the credit again is open on arrival, once.
  const creditAsked = params?.get(CREDIT_TERM) ?? null
  const creditDone = useRef(false)
  const creditDoor = creditAgainDoorOf(creditAsked, { settled: !!ready && (ready.status !== 'PENDING_APPROVAL' || !!depth.model.approval?.value || !!depth.model.approval?.problem), credit: overview.model.credit ?? null })
  useEffect(() => {
    if (creditDone.current || !creditDoor) return
    creditDone.current = true
    if (creditDoor === 'open') setDialog({ kind: 'creditCheck' })
    router.replace(withoutCreditTerm(window.location.href), { scroll: false })
  }, [creditDoor, router])

  // `?tab=changes&send=confirmation` (the message after Confirm, where nobody of the customer reads the portal): the window that sends it is open on arrival.
  const confirmationPart = depth.model.confirmation
  const sendDoor = sendDoorOf(params?.get(SEND_TERM) ?? null, { tab, order: ready, can: depth.model.can, held: confirmationPart?.value ? confirmationHeld(confirmationPart.value, depth.model.can) : confirmationPart?.problem ? 'problem' : undefined })
  const openDepth = depth.actions.onDialog
  const sendDone = useRef(false)
  useEffect(() => {
    if (sendDoor === null) sendDone.current = false
    if (sendDone.current || !sendDoor) return
    sendDone.current = true
    if (sendDoor === 'open') openDepth?.({ kind: 'send', cc: '', subject: '', message: '' })
    router.replace(withoutSendTerm(window.location.href), { scroll: false })
  }, [sendDoor, openDepth, router])

  const reviewBanner = useReviewBanner(api, order.status === 'ready' ? order.value : null, session.permissions, prefix) // B-W2b-368
  // B-TH-256: read with the order and again whenever it is read again; an accepted or declined re-promise reads the order again.
  const links = useOrderLinks(api, order.status === 'ready' ? order.value : null, () => void load())
  // owr-s2-7 step 1: "Deliver directly to …" — the delivery name + address the brand put on this order (the factory's ONE read of the book).
  const deliverTo = useDeliverTo(api, order.status === 'ready' ? order.value : null, session.permissions.includes('orders.view'))
  // owr-s2-4 O7 (moved by owr-s2-7: a view fetches nothing): the Overview's design pages — S3's print read and the drawn pages.
  // owr-s2-42 item 5: Production's "What we make it to" draws the same design pages (the same read, no new one).
  // owr-s1-32 (the full list's row 2): read on Files too — its viewer offers "Zoom…" on a line's design page (the same read, the same rights).
  const mockupPages = useMockupPages(api, order.status === 'ready' ? order.value : null, tab === 'overview' || tab === 'production' || tab === 'files', mayReadPlaces(session.permissions))
  const [zoomAt, setZoomAt] = useState<string | null>(null) // owr-s1-32: the design page "Zoom…" opened from the file viewer
  linksAgain.current = () => links.actions.onRetry?.() // F-OS-303

  // ---- B-TH-228: the request an order was made from straight (no quote between) — the band's "Made from INQ-… — Open". The source
  // read answers nothing to a person who may not read that request (office only: the portal never reads it).
  // undefined: still reading (the band says nothing yet — never "Typed by the office" before it knows); null: none.
  // F-SA-230: the tech pack is read ONCE (the depth's read, also Production's Specs in force); a failed read claims nothing.
  const readsRequests = session.permissions.includes('sales.inquiries.view')
  const straight = order.status === 'ready' && order.value.chain.quote === null
  const pack = depth.model.techPack
  const madeFrom: { id: string; number: string } | null | undefined = !straight || !readsRequests || !pack ? null : pack.value ? (pack.value.inquiry ? { id: pack.value.inquiry.id, number: pack.value.inquiry.number } : null) : undefined
  // What the first print waits for: read once, said by the list on top, the next step, the band's button and what waits.
  const beforePrint = useBeforePrint(api, order.status === 'ready' ? order.value : null, session.permissions.includes('production.print.start'), hearsMoneyWaits(can), session.permissions)
  // ---- end B-TH-228
  // ---- F-OO-133 (B-OO-008: the owner change emits no event): the dock changed who answers This order's conversation — People only is
  // read again (Answers the customer and why); the other parts keep their figures.
  const rereadPeople = () => production.again(['people'])
  // ---- end F-OO-133
  // ---- F-OO-213 (B-OO-014): a custom value saved on Overview moved the order's version (no live message says it) — the order is read
  // again, quietly (no loading state: the page keeps what it shows), so its next command is sent at the new version, never refused.
  const fieldsSaved = (saved: number) => {
    if ((current.current?.version ?? 0) < saved) void load()
  }
  // ---- end F-OO-213
  // ---- F-SA-234: the materials' readiness of the work orders the production read names (Production › Work orders, while it shows) ----
  const [readiness, setReadiness] = useState<Part<ReadinessRow[]> | null>(null)
  const [readinessAgain, setReadinessAgain] = useState(0) // F-PT-303: the live 'materials' part reads it again
  const readWork = production.state?.status === 'ready' ? production.state.read.work : null
  const workIds = (readWork?.workOrders ?? []).map((row) => row.id).join(',')
  useEffect(() => {
    if (tab !== 'production' || workIds === '') return setReadiness(null)
    const abort = new AbortController()
    setReadiness((known) => known ?? PART_LOADING)
    getReadiness(api, workIds.split(','), abort.signal)
      .then((rows) => !abort.signal.aborted && setReadiness(part(rows)))
      // owr-gh-s2-order-reads (T5): a failed re-read keeps the readiness shown; a failed first read says so.
      .catch((error: unknown) => !abort.signal.aborted && setReadiness((known) => (known?.value ? known : { value: null, problem: readProblem(error) })))
    return () => abort.abort()
  }, [api, tab, workIds, readinessAgain])
  // ---- end F-SA-234
  // ---- F-PT-304: Record what the customer sent… (inventory.receive) and Ask the buyers… (the Material plan's own dialog) ----
  const mayReceive = session.permissions.includes('inventory.receive')
  const receipt = useCustomerReceipt({
    api,
    order: order.status === 'ready' ? order.value : null,
    may: mayReceive,
    goods: customerGoodsOf(depth.model.materials?.value),
    onDone: (number) => {
      setNotice({ tone: 'success', words: { key: 'productionTab.receipt.done', params: { number } } })
      depth.actions.onRetry?.('materials')
      setReadinessAgain((count) => count + 1)
    },
  })
  const askBuyers = useAskBuyers({ api, prefix, permissions: session.permissions, enabled: tab === 'production', workOrders: order.status === 'ready' ? order.value.chain.workOrders : [] })
  // ---- end F-PT-304
  // F-SA-235: the order's health (raise to At risk / clear) is use-production-acts' (F-OP-134).
  // ---- F-SA-236: the order's customer requests (every state; the API's wall) and the approvals we asked it (partners.approvals.view),
  // read while Changes shows, again after each change of the order.
  const [requests, setRequests] = useState<Part<BrandRequest[]> | null>(null)
  const [askedOfCustomer, setAskedOfCustomer] = useState<Part<OfficeRequest[]> | null>(null)
  const mayAsked = session.permissions.includes('partners.approvals.view')
  const readyId = order.status === 'ready' ? order.value.id : null
  const readyVersion = order.status === 'ready' ? order.value.version : null
  const readRequests = useCallback(() => {
    if (!readyId) return
    // nr-file-acts (D2): the customer's requests only for who reads them (orders.view or workorders.view): never a 403 call.
    if (reads.requests) {
      setRequests((known) => known ?? PART_LOADING)
      listOrderRequests(api, readyId)
        .then((rows) => setRequests(part(rows)))
        // owr-gh-s2-order-reads (T5): a failed re-read (the poll, an event) keeps the requests shown; a failed first read says so.
        .catch((error: unknown) => setRequests((known) => (known?.value ? known : { value: null, problem: readProblem(error) })))
    }
    if (!mayAsked) return
    readRecordRequests(api, { type: 'SalesOrder', id: readyId })
      .then((answer) => setAskedOfCustomer(part(answer.requests)))
      .catch((error: unknown) => setAskedOfCustomer((known) => (known?.value ? known : { value: null, problem: readProblem(error) })))
  }, [api, readyId, mayAsked, reads.requests])
  // F-SA-243: read on every tab while the production read says a request waits or a change has steps left — the band notice and
  // Overview name them (none waiting: no read at all, as before).
  const changesPart = production.state?.status === 'ready' ? production.state.read.changes : undefined
  // F-SA-244: and while the order's own conversation is open: its asks' cards draw their live chips.
  const mayThread = session.permissions.includes('threads.read')
  const inChat = useChatPanel()?.showing
  const chatOpen = mayThread && readyId !== null && inChat?.type === 'SalesOrder' && inChat.id === readyId
  // Walk #3: and while an approval we asked of the customer waits — its row on Overview says its own question (partners.approvals.view).
  const asksCustomer = production.state?.status === 'ready' && (production.state.read.headline?.waiting.blockers ?? []).some((blocker) => blocker.kind === 'APPROVAL' && blocker.ref?.type === 'ApprovalRequest')
  const wantsRequests = tab === 'changes' || (changesPart?.openRequests.length ?? 0) > 0 || (changesPart?.stillToDo?.rows.length ?? 0) > 0 || chatOpen || asksCustomer
  const wantsRef = useRef(wantsRequests)
  wantsRef.current = wantsRequests
  useEffect(() => {
    if (wantsRequests) readRequests()
  }, [wantsRequests, readRequests, readyVersion])
  // ---- end F-SA-236
  // ---- F-SA-243: the window on this page (`?open=<request id>`, the tab kept: Esc returns to the same tab and scroll); its ‹ › walk
  // this order's waiting requests; an answer reads the requests and the production read's changes again.
  const doorList = useMemo(() => doorListOf(requests?.value ?? []), [requests])
  const door = useRequestReviewDoor({
    ids: doorList.ids,
    batches: doorList.batches,
    offline: liveState === 'offline',
    orderId: readyId,
    onChanged: () => {
      readRequests()
      production.again(['changes', 'headline'])
      toldSoonRef.current() // F-SA-244: the change's line comes a moment after the answer
      rereadPage() // N14: the answered row goes
    },
  })
  // ---- end F-SA-243
  // ---- F-SA-237: the order's files, read while Files shows (the thread's window reads the same route); shared by files.manage ----
  // F-OP-125 (N-1): THE order-files container of this page — mounted once, its read kept, the same model for the Files tab and (F-OP-215)
  // the dock: one read, one count.
  // owr-buildc-f5f6s (OFFICE-ORDERS row 21): a mockup is on a line (S2's "Attach a mockup", from Files › Waiting or the Overview's viewer) —
  // the order read again (its lines' hasMockup), its picture (the first line's design when it has none of its own) and its design pages.
  const mockupOn = () => {
    if (readyId) forgetRecord('order', readyId)
    mockupPages.again()
    void load()
  }
  const orderFiles = useOrderFiles(api, {
    orderId: readyId,
    // F-OP-215: wanted on every tab where the reader may read files — the dock's files line counts this one set (one read per page).
    enabled: tab === 'files' || session.permissions.includes('files.read'),
    withRemoved: tab === 'files',
    partyId: order.status === 'ready' ? order.value.partyId : null,
    canShare: session.permissions.includes('files.manage'),
    onProblem: () => setNotice({ tone: 'danger', words: { key: 'files.openFailed' } }), // F-OF-304: an act's notice is the body's own
    keep: true, // F-OP-125: the page's one read
    // F-OF-101: a block's door "Open on … ›" — the source record's own page (a change request: this order's Changes tab)
    hrefOf: (record) => (readyId ? orderFileHrefOf(record, { prefix, id: readyId, companyId: order.status === 'ready' ? order.value.companyId : null }) : null),
    // F-OF-103: "Add files…" in place — the order or one of its lines ("Line 1 · SEED-JKT-02 Black"); the session's rights until the read's `may`
    companyId: order.status === 'ready' ? order.value.companyId : null,
    lines: order.status === 'ready' ? order.value.lines.map((line) => ({ id: line.id, seq: line.seq, what: [line.style?.code, line.colourway?.name].filter(Boolean).join(' ') || null })) : [],
    canUpload: session.permissions.includes('files.upload'),
    // owr-s2-f3c (F3b; P files.js:30): "Attach a mockup" on a waiting line — the line artwork route's rights; the order read again after.
    // owr-buildc-f5f6s (row 21): the same act from the Overview's empty viewer — after it the order's picture and design pages read again too.
    attachMockup: session.permissions.includes('files.upload') && session.permissions.includes('orders.manage') ? { onDone: () => mockupOn(), onFailed: (password: boolean) => setNotice({ tone: 'danger', words: { key: password ? 'files.mockupPassword' : 'files.mockupFailed' } }) } : null,
    canDelete: session.permissions.includes('files.delete'),
    // F-OF-201: "Waiting for files" — a floor ask lands on one of the order's live work orders; a closed or cancelled order holds a new ask
    // (L1); the session's rights until the read's `may` lands; Read-only acts nothing (L3); the company's day
    workOrders: order.status === 'ready' ? order.value.chain.workOrders.filter((row) => row.status !== 'CANCELLED').map((row) => ({ id: row.id, number: row.number, siteId: row.siteId })) : [],
    closed: order.status === 'ready' && (order.value.status === 'CLOSED' || order.value.status === 'CANCELLED'),
    canAsk: session.permissions.includes('tasks.manage') && session.permissions.includes('threads.post'),
    canAskCustomer: session.permissions.includes('partners.tasks.manage'),
    readOnly: filesReadOnly(session.permissions), // fx7w: Read-only on the files = no right that acts on files or asks (the asked designer uploads)
    today: companyToday(),
    // F-OF-301 / F-OF-303: a card's Versions… opens the page's ONE depth (below); Who can see… names the order's customer
    onVersions: (fileId) => depthOpen.current(fileId),
    // owr-s2-39a step 2 (look round 7 M-59 "C-name"; P/files.js:67 the chip `custOf(o).name`): the bulk "Who can see N…" window and the
    // files' acts name the customer by its short name — the ONE rule, as the Files tab's chips (FilesTab.tsx).
    partyName: order.status === 'ready' && order.value.party ? customerNameOf(order.value.party) : null,
    canSeePrices: can.price, // fx5w (W-09): "This file shows prices" only for a reader with the price grain
    // owr-s2-41 step 2 (prototype dl.js:80 "Open Money"): an invoice's paper in the viewer opens the Money tab — where the reader has one.
    ...(tabsOfReader.includes('money') ? { onMoney: () => router.replace(tabAddress(pathname, window.location.search, 'money', { narrow: narrowNow() }), { scroll: false }) } : {}),
    // owr-s1-32 (the full list's row 2, the Owner's 1A; prototype dl.js:80 `e.open`): "Zoom…" on a file that IS a line's design page of the
    // page's print read (who prints, or the order's designer: the read answers only them) — the big page window at it.
    zoom: { has: (fileId) => mockupPages.pages.some((page) => page.fileId === fileId), open: setZoomAt },
    // owr-s4-f9 (OFFICE-ORDERS row 55; dl.js:80 "Open the measurements…"; the lead's pick A): a rider's measurement file of a line opens the
    // rider's measurement profile page in a new tab — ONLY for a reader who may read measures (sales.measurements.view: body measures are
    // personal data); anyone else gets no act. The line's `rider` comes with that right only.
    ...(can.measurements ? { measurements: (file: OrderFile) => measurementsHrefOf(file, { mayReadMeasures: can.measurements, prefix, lines: order.status === 'ready' ? order.value.lines : null }) } : {}),
  })
  // ---- end F-SA-237
  // ---- F-OF-301 (13-backend §7 rows 2-3): the files in depth on the order page — Versions… (Restore inside, two pictures side by side)
  // of the order's own files and its lines', mounted ONCE here and drawn once below (the tab and the order's window open it through the
  // container's card ⋯; the dock keeps its own for its record). No document tags here (the documents read stays the dock's).
  const depthOpen = useRef<(fileId: string) => void>(() => undefined)
  const orderRead = orderFiles.model.read
  // ---- owb-of5: what the design band and the Overview's new parts read beside the order (S3's legs, the picture's ports, the request it
  // came from, S5's baskets per department) and Restrict on the floor; the order is read again after a picture save or a restrict.
  const flow = useOrderFlow({ api, order: order.status === 'ready' ? order.value : null, permissions: session.permissions, files: orderRead, onReload: () => void load(), onFilesChanged: orderFiles.reload /* gh-s1-walk2-order (E18) */ })
  noticesRef.current = flow.rereadNotices // gh-s1-rest (S1-A14)
  claimSubject.current = flow.model?.subject ?? null // owr-s2-33 (W-14f)
  const flowWords = useFlowWords() // owr-s2-mounts (A47): the design window's act, "Send the design for approval"
  // gh-s1-desk (E9): a design sent anyway and refused says why in its window (the flow's problem: a key of ours, else the server's words).
  const designProblem = flow.model?.design.problem ? flowWords(flow.model.design.problem) : null // gh-s1-words-2 (E8): always a key of ours
  // ---- end owb-of5
  // owr-s3-asks (N14 item 7): "Ask to approve the proof…" — the lines it may ask on, the one whose window is open.
  const [proofLine, setProofLine] = useState<string | null>(null)
  const proofLines = order.status === 'ready' && mayAskProof(session.permissions) ? proofLinesOf(order.value) : []
  const proofAsked = proofLines.find((line) => line.id === proofLine) ?? null
  const depthFiles = useMemo(() => (orderRead ? orderFilesOf(orderRead).filter((file) => file.version !== undefined).map((file) => ({ id: file.id, originalName: file.name, contentType: file.contentType, version: file.version! })) : null), [orderRead])
  // fx3w: `fileDepth` (the page's `depth` is the orders in depth, B-W2b-323).
  const fileDepth = useFileDepth({
    api,
    record: { type: 'SalesOrder', id: readyId ?? '' },
    files: depthFiles,
    canUpload: !filesReadOnly(session.permissions) && (orderFiles.model.may?.upload ?? false),
    canRead: false,
    prefix,
    reloadFiles: orderFiles.reload,
    // An earlier version (not in the read) opens in a new tab through its preview address; a refusal in the page's notice.
    openPdf: (fileId) =>
      void previewLink(api, fileId)
        .then(({ preview }) => window.open(storeUrl(preview.url), '_blank', 'noopener'))
        .catch(() => setNotice({ tone: 'danger', words: { key: 'files.openFailed' } })),
  })
  depthOpen.current = (fileId) => fileDepth.actions.onOpenVersions?.(fileId)
  // ---- end F-OF-301
  // ---- F-OP-215 (11-dock §6.2): the dock gets this container (no read of its own): "All files" opens the Files tab (the dock's scope
  // kept; below 1280 px the full-width thread gives way), a tile opens the file in the ONE viewer there.
  const toFiles = () => router.replace(tabAddress(pathname, window.location.search, 'files', { narrow: narrowNow() }), { scroll: false })
  const orderFilesHost: OrderFilesHost = {
    model: orderFiles.model,
    actions: orderFiles.actions,
    reload: orderFiles.reload,
    onAll: toFiles,
    onOpen: (fileId, opener) => {
      toFiles()
      orderFiles.actions.onOrderOpen?.(fileId, 'preview', opener)
    },
  }
  // ---- end F-OP-215

  // ---- F-SA-266: "Show on the page" — the message's part: its tab (a replace: no history entry), then its row in view with the focus
  // (the row is drawn after the tab's read: looked for a few frames).
  const [focusRow, setFocusRow] = useState<{ anchor: string; at: number } | null>(null)
  const showOnPage = useCallback(
    (about: { kind: string; id: string }) => {
      // An order's line is a row of the Lines grid, which draws it only where it is scrolled to: the grid goes there itself.
      if (about.kind === 'SalesOrderLine') return landRef.current?.({ lineId: about.id, box: 'first' })
      const place = aboutPlace(about)
      if (!place) return
      // F-OP-210: the dock's scope kept; below 1280 px the full-width thread gives way to the row.
      router.replace(tabAddress(pathname, window.location.search, place.tab, { narrow: narrowNow(), anchor: place.anchor }), { scroll: false })
      setFocusRow({ anchor: place.anchor, at: Date.now() })
    },
    [router, pathname],
  )
  useEffect(() => {
    if (!focusRow) return
    let frames = 0
    let handle = 0
    const find = () => {
      const row = document.getElementById(focusRow.anchor)
      if (row) {
        row.scrollIntoView({ block: 'center' })
        row.focus({ preventScroll: true })
        return
      }
      if (frames++ < 60) handle = requestAnimationFrame(find)
    }
    handle = requestAnimationFrame(find)
    return () => cancelAnimationFrame(handle)
  }, [focusRow])
  // ---- end F-SA-266
  // ---- F-SA-244 (14-change-flow §4.1, §5.2): the told lines of every change of the order (ONE read for the thread's cards, History,
  // Production and Overview), again after an answer and a moment after a new message on the order's conversation; Who was told of
  // one change in its window. Only with the conversation's read right (else nothing is claimed).
  const [told, setTold] = useState<Part<ToldChanges> | null>(null)
  const [toldOpen, setToldOpen] = useState<string | null>(null)
  const readTold = useCallback(() => {
    if (!readyId || !mayThread) return
    setTold((known) => known ?? PART_LOADING)
    readToldChanges(api, readyId)
      .then((answer) => setTold(part(answer)))
      .catch((error: unknown) => setTold((known) => (known?.value ? known : { value: null, problem: readProblem(error) })))
  }, [api, readyId, mayThread])
  useEffect(() => readTold(), [readTold, readyVersion])
  const toldTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  toldSoonRef.current = () => {
    if (toldTimer.current) clearTimeout(toldTimer.current)
    toldTimer.current = setTimeout(() => readTold(), 1_500)
  }
  useEffect(() => () => void (toldTimer.current && clearTimeout(toldTimer.current)), [])
  // The cards' facts: the customer's asks by their message (the requests read), each change's line (its Still to do as read now).
  const stillRead = production.state?.status === 'ready' ? production.state.read : null
  const stillRows = useMemo(() => (stillRead?.changes?.stillToDo ? stillRowsOf(stillRead) : null), [stillRead])
  const changeSide = useMemo(
    () => ({
      asks: askFactsOf(requests?.value ?? [], stillRows ?? []),
      changes: changeFactsOf(told?.value?.changes ?? [], stillRows),
      onWhoWasTold: (messageId: string) => setToldOpen(messageId),
      onStillToDo: () => {
        // Narrower than the dock: the full-width conversation gives way to the page (Back still holds the way to it; the frame keeps
        // the scope). F-OP-210: through tabAddress, the dock's scope kept docked.
        router.replace(tabAddress(pathname, window.location.search, 'changes', { narrow: narrowNow(), anchor: 'still-to-do' }), { scroll: false })
        setFocusRow({ anchor: 'still-to-do', at: Date.now() })
      },
    }),
    [requests, stillRows, told, router, pathname],
  )
  // ---- end F-SA-244

  // ---- F-SA-239: what a due part reads (the latest closures, through a ref the timer calls) ----
  // Z02 cleanup (W11's note): the credit's Check again dialog holds nothing typed (it only says what the check does): a live change
  // reads the order under it, as under the deposit's and Before → after.
  // F-OL-03: what is typed in the Lines tab does not hold the order back — it is rebased on the fresh order (use-office-lines.ts).
  const typedOpen = (): boolean => {
    const open = dialogRef.current
    return !!open && (open.kind !== 'depositLink' && open.kind !== 'compare' && open.kind !== 'creditCheck')
  }
  pictureRef.current = () => (typedOpen() ? rereadPage() : void load()) // N9
  runPartsRef.current = (parts) => {
    const typed = typedOpen()
    const orderParts = parts.filter((part) => ORDER_PARTS.includes(part))
    if (orderParts.length > 0) {
      // Under typed work the order is not read under it: "Changed by <name> at hh:mm · Reload" (the draft is kept).
      if (typed) {
        setChanged({ at: new Date().toISOString(), parts: orderParts })
        // Who changed it: the order read's own last change, read beside the typed work (never applied under it).
        getOrder(api, orderId)
          .then((fresh) => {
            layPageFacts(fresh) // N14: what waits is safe to show under typed work
            const by = changedBy(fresh.lastChange, orderParts, locale === 'en' ? 'en' : 'it')
            setChanged((known) => (known ? { ...known, by: by.name, at: by.at ?? known.at } : known))
          })
          .catch(() => undefined)
      } else void load()
    } else if (parts.some((part) => WAIT_PARTS.includes(part))) rereadPage() // N14: an ask, a problem, a file or a shipment moved what waits
    const productionParts = parts.filter((part): part is 'headline' | 'lines' | 'work' | 'dates' | 'quality' | 'people' => ['headline', 'lines', 'work', 'dates', 'quality', 'people'].includes(part))
    if (productionParts.length > 0) production.again(productionParts.includes('lines') || productionParts.includes('work') ? [...new Set([...productionParts, 'headline' as const])] : productionParts)
    if (parts.includes('work') && can.viewWorkOrders && current.current && !orderParts.length)
      listOrderWorkOrders(api, current.current.id)
        .then((rows) => setWorkOrders(part(rows)))
        .catch(() => undefined)
    if (parts.includes('changes') && (tabRef.current === 'changes' || wantsRef.current /* F-SA-243 */)) readRequests()
    if (parts.includes('changes')) productionActs.rereadChanges() // F-OP-116: a work-order change proposed, applied or left as is
    if (parts.includes('changes')) flow.rereadDesign() // gh-s1-reread (E3): the customer approved or asked a change (approval_request.*)
    if (parts.includes('quality')) asks.again() // F-PT-103: an ask raised, answered or escalated (production_issue.*)
    if (parts.includes('quality') || parts.includes('work')) floorAsks.again() // owr-s2-9w G1: the floor's asks move with the baskets
    if (parts.includes('files')) orderFiles.reload() // F-OP-125: read again when shown, else the next time it is wanted
    // F-PT-303 (B-PT-017): the customer's goods received or used, or what we buy reserved or issued — Materials reads both again.
    if (parts.includes('materials')) {
      depth.actions.onRetry?.('materials')
      setReadinessAgain((count) => count + 1)
    }
    // owr-gh-s2-order-reads (glitch hunt T4, F1): a floor event moves the baskets board (the department tiles, Production now, the
    // Baskets rows); a shipment event may move a warehouse leg.
    if (parts.includes('work') || parts.includes('lines') || parts.includes('quality')) flow.actions.onBaskets?.()
    if (parts.includes('shipments') || parts.includes('order')) flow.rereadLegs()
  }
  // owr-gh-s2-order-reads (glitch hunt T5): the fallback poll and a reconnect read again what an event could have touched — the order,
  // Production, the band's legs and baskets, the floor's asks and the order's, the files, the requests (on Changes), the work-order
  // changes and the readiness — with no events (a server that only polls) nothing else brings them. Each keeps what it shows while it
  // reads and when a re-read fails (owr-b-40). Materials stays on its event: its part shows "loading" on every re-read (use-order-depth).
  // gh-s1-reread (glitch hunt 12-07, A3): under typed work the order is read BESIDE it, as the live path does — never under it (the save
  // would carry the new version and silently overwrite the other person's change): a newer version says "Changed by … · Reload".
  // gh-s1-resync-light (lead 43's speed sweep: the resync cost 377 queries / 627 ms every 30 s — every production part, the forecast,
  // Money's parts on every tab): the resync reads the order first (one read). Its version moved → the order and everything beside it,
  // as a live change does (under typed work: "Changed by … · Reload", never read under it). The same version → only what moves
  // without the order: the floor (the headline, work, quality), its baskets and asks, and the tab on screen's own parts; the dates'
  // forecast (≈ 70 queries) every 4th resync (≈ 2 min on the poll) or while Production shows.
  const resyncs = useRef(0)
  reconnectRef.current = () => {
    const turn = resyncs.current++
    getOrder(api, orderId)
      .then((fresh) => {
        const value = current.current
        if (!value || fresh.version > value.version) {
          if (typedOpen()) {
            if (value) {
              const by = changedBy(fresh.lastChange, ORDER_PARTS, locale === 'en' ? 'en' : 'it')
              setChanged({ at: by.at ?? new Date().toISOString(), parts: ORDER_PARTS, by: by.name })
            }
          } else if (setValue(fresh)) {
            setChanged(null)
            loadParts(fresh)
          }
          production.again(PRODUCTION_PARTS) // every part, named: the figures stay shown while it reads (no "Loading…" flash)
          flow.rereadLegs()
          flow.actions.onBaskets?.()
          floorAsks.again()
          void asks.again()
          orderFiles.reload()
          if (tabRef.current === 'changes' || wantsRef.current) readRequests()
          productionActs.rereadChanges()
          setReadinessAgain((count) => count + 1)
          flow.again() // the design's state, the notices, the log
          return
        }
        layPageFacts(fresh) // N14: what waits moves without the order's version
        const tab = tabRef.current
        production.again(tab === 'production' || turn % 4 === 0 ? ['headline', 'work', 'quality', 'dates'] : ['headline', 'work', 'quality'])
        flow.actions.onBaskets?.()
        floorAsks.again()
        void asks.again()
        // gh-s1-rest (glitch hunt S1-A14): the customer's "I paid" notices move without the order's version (one small read): on every
        // tab, so Money's count and Overview's waiting row follow a server that only polls (Changes reads them in flow.again below).
        if (tab !== 'changes') flow.rereadNotices()
        // The tab on screen's own parts (the others are read when they open, or when the order moves).
        if (tab === 'money') loadParts(value)
        if (tab === 'files') orderFiles.reload()
        if (tab === 'shipments') flow.rereadLegs()
        if (tab === 'production') {
          productionActs.rereadChanges()
          setReadinessAgain((count) => count + 1)
        }
        if (tab === 'changes') {
          readRequests()
          productionActs.rereadChanges()
          flow.again()
        }
      })
      .catch(() => undefined)
  }
  // gh-s1-reread (A9, B3, F3, F4, E3): what MY write moves beside the order — the production read (by named parts: no "Loading…" flash),
  // the work-order changes, the baskets, the design's state, the notices and the log.
  afterWriteRef.current = () => {
    production.again(PRODUCTION_PARTS)
    productionActs.rereadChanges()
    flow.actions.onBaskets?.()
    flow.again()
    rereadPage() // N14
  }
  // ---- end F-SA-239

  // ---- N14, N15, N32 (Session 3): the message card, "not read" and "Things that wait" — every row opens a tab or window of this page.
  const toTab = useCallback((to: RecordTab, anchor?: string) => router.replace(tabAddress(pathname, window.location.search, to, { narrow: narrowNow(), ...(anchor ? { anchor } : {}) }), { scroll: false }), [router, pathname])
  const openRequest = useRef<(id: string) => void>(() => undefined)
  openRequest.current = (id) => door.open(id)
  const askOpen = useCallback((id: string) => openRequest.current(id), [])
  // The price of this order: its window over the page, for who sets prices; once set, the order and what waits on it are read again.
  const { open: setPrice, window: priceWindow } = useSetPrice({
    kind: 'ORDER',
    recordId: orderId,
    permissions: session.permissions,
    onDone: () => {
      // The newest press has the word: what an earlier one said at the top of the page goes.
      setNotice(null)
      depth.actions.onDismissNotice?.()
      void load()
      afterWriteRef.current()
    },
  })
  const waitDoors = useMemo(() => officeWaitDoorsOf({ tabs: tabsOfReader, toTab, openRequest: askOpen, setPrice }), [tabsOfReader, toTab, askOpen, setPrice])
  const page = useOrderPage({
    api,
    kind: 'ORDER',
    id: orderId,
    facts: order.status === 'ready' ? order.value : null,
    seen: true,
    customer: order.status === 'ready' && order.value.party ? customerNameOf(order.value.party) : null,
    factory: session.company?.name ?? null,
    permissions: session.permissions,
    search: params,
    doors: waitDoors,
    onAllChanges: tabsOfReader.includes('changes') ? () => toTab('changes') : null,
  })
  // ---- end N14

  const model: OrderRecordModel = {
    page, // N14, N15, N32 (Session 3)
    flow: flow.model, // owb-of5
    depth: depth.model, // B-W2b-323
    reviewBanner: createElement(ReviewBanner, { model: reviewBanner.model, onRetry: reviewBanner.retry }), // B-W2b-368
    labelsOwed: order.status === 'ready' && tab === 'overview' ? createElement(LabelsOwed, { on: { orderId }, guard, version: order.value.version, onChanged: () => void load() }) : null,
    prefix,
    can,
    cancelReasons,
    today: companyToday(),
    tab,
    order,
    workOrders,
    settlement,
    sdi,
    versions,
    personId: session.user.id, // B-TH-214
    madeFrom: madeFrom ?? null, // B-TH-228
    madeFromReading: madeFrom === undefined,
    beforePrint,
    links: links.model, // B-TH-256
    deliverTo, // owr-s2-7 step 1
    mockupPages, // owr-s2-7 (check-view-boundaries)
    zoomAt, // owr-s1-32: "Zoom…" from the file viewer
    production: production.state, // F-SA-232
    asks: asks.state, // F-PT-103
    floorAsks: floorAsks.model, // owr-s2-9w G1
    styleSpecs: mayStyles ? { parts: styleSpecs.parts, more: specStyles.more } : null, // F-PT-401
    receipt: mayReceive ? { dialog: receipt.model } : null, // F-PT-304
    askBuyers: askBuyers.model, // F-PT-304
    specCan: { versions: session.permissions.includes('product.bom.view'), changeRequest: session.permissions.includes('product.changes.request') && session.permissions.includes('product.changes.view') }, // F-PT-401 (L11)
    stylesManage: session.permissions.includes('product.styles.manage'), // F-OO-121: a line's missing picture is added on its style
    readiness, // F-SA-234
    requests, // F-SA-236
    requestDoor: { parts: door, hrefOf: (id: string) => door.hrefOf(id), open: (id: string) => door.open(id) /* F-SA-244 */ }, // F-SA-243
    told, // F-SA-244
    files: orderFiles.model, // F-SA-237; F-OP-125: the page's one read, kept across tabs
    askedOfCustomer,
    liveState,
    changed,
    notice,
    busy,
    dialog,
    dialogProblem,
    stepUp,
    schedule,
    amendments,
    askAcceptance: askAcceptance.state, // owr-s2-9w G2
    proofLines, // owr-s3-asks (N14 item 7)
    addCharge: addCharge.model, // owr-s2-9w G3
    changeStyles,
    margin: margin.model,
    priceCheck: priceCheck.model, // F-CP-142
    priceCheckDialog: priceCheck.dialog.model, // F-CP-142
    // ---- F-OP-134: what each tab's acts hook holds (the band's portal, people and copy; Overview's line window; closed lines, the
    // cancel check; the health; the deposit's page and payment, the schedule's verbs) ----
    ...band.model,
    ...overview.model,
    ...lines.model,
    ...productionActs.model,
    ...money.model,
    ...shipments.model, // F-OP-119: the tracking dialog of the shipment opened
    // B-W2b-340 → F-OL-04: a line's options window opens from its ⋯ (linesTab.options below), no button per line any more.
    // B-W2b-380 (XF6:02)
    lineCost: order.status === 'ready' ? (line) => (costChangeWords(costChanges.get(line.id)) ? createElement(CostChangedMark, { change: costChanges.get(line.id), currency: order.value.currency }) : null) : undefined,
    linesTab: officeLines.model, // F-OL-03
  }

  const value = order.status === 'ready' ? order.value : null
  // ---- F-OO-211 (11-design §8.1): the order's custom fields are built ONCE here and are Overview's second card beside Order facts (the
  // 7 + 8 pair), no longer the frame's slot at the body's end; the frame slot stays for every other record page. Read-only for a
  // reader who can change nothing on this page (the view's own rule): no Edit at all.
  const fieldsReadOnly = readOnlyOnPage(model.can, { assignSupervisor: model.people?.mayAssign, qualityHold: model.workOrderActs?.can.qualityHold })
  // owr-buildc-f6 (row 18; P rec.js:119): the card is always drawn on the confirmed page — no field applies: the design's "No custom field yet."
  const customFields = value && tab === 'overview' ? <RecordCustomFields record={{ type: 'SalesOrder', id: value.id }} title={value.number} version={value.version /* F-OO-213 */} onSaved={fieldsSaved} readOnly={fieldsReadOnly} empty={<NoCustomFieldCard />} /> : null
  // ---- end F-OO-211

  // Money that came in for a deposit: Finance's one window, on this deposit (never a second one with other words). Once booked, the order and
  // all that hangs on it is read again; the customer's "I paid" is answered by the money itself.
  const cameIn = useCameIn({
    onBooked: async () => {
      const id = current.current?.id
      // The order and its money plan first: the message says "booked", and the plan under it no longer asks.
      await Promise.all([load(), id && reads.schedule ? getSchedule(api, id).then((answer) => setSchedule(part(answer))).catch(() => undefined) : undefined])
      afterWriteRef.current()
    },
  })
  const openCameIn = (asked: Extract<RecordDialog, { kind: 'depositPayment' }>) => {
    const now = current.current
    if (!now) return
    const notice = asked.noticeId ? flow.model?.notices?.rows?.find((row) => row.id === asked.noticeId && row.state === 'OPEN') : undefined
    cameIn.open({
      customer: { id: now.partyId, companyId: now.companyId, name: now.party ? customerNameOf(now.party) : now.number },
      invoiceId: asked.requestId,
      ...(notice ? { noticeId: notice.id, amount: notice.amount ?? null, day: notice.paidOn.slice(0, 10), words: notice.note } : {}),
    })
  }

  // F-SA-243: "Decide for <customer>" on a counter-offer in the window reads it and the requests again once done. owr-buildc-ns3b (the
  // wave 1 look; lead 43's yes): on the waiting rows 9 / 10 too, so the production read (the waiting list, its changes) and the design's
  // state are read again — the row goes at once, no stale "waits for the customer" words beside "Decided by us".
  return (
    <CustomerOverrideProvider
      onDone={() => {
        door.refresh()
        readRequests()
        production.again(['headline', 'changes'])
        flow.rereadDesign()
      }}
    >
    <VatCheckProvider onDone={() => door.refresh()}>
    <InvoiceWaitsProvider onDone={() => door.refresh()}>
    <OrderRecordView
      model={model}
      mailState={value ? <PaperMailState record={{ type: 'SalesOrder', id: value.id }} onChange={() => depth.actions.onRetry?.('confirmation')} /> : null}
      // B-TH-214: the docked thread (Head with Activity's doors, files line, Files view, feed, box). owr-s2-25 (the Owner 2026-11-30; research
      // owr-b-print-research.md A6): no print address — the design's chat has no "Print or save as PDF" (P/chat.js:150-170), no print view.
      // F-SA-262: the dock's pick — This order · <Customer> (general) · Projects ▾ · Work orders ▾ (office only) · All of <Customer>.
      thread={
        value ? (
          value.party ? (
            <OrderDock
              order={{ id: value.id, number: value.number, companyId: value.companyId, partyId: value.partyId, partyName: customerNameOf(value.party) /* owr-s2-41 step 5: the short name, the ONE rule */, partyCode: value.party.code }}
              workOrders={dockWorkOrders(readWork, value)}
              prefix={prefix}
              showOnPage={showOnPage /* F-SA-266 */}
              changeSide={changeSide /* F-SA-244 */}
              orderFiles={orderFilesHost /* F-OP-215 */}
              onOwnerChanged={rereadPeople /* F-OO-133 */}
            />
          ) : (
            <OfficeRecordThread
              docked
              record={{ type: 'SalesOrder', id: value.id, companyId: value.companyId, siteId: null }}
              title={value.number}
              recordLabel={value.number}
              party={null}
              partyRole="customer"
              orderFiles={orderFilesHost /* F-OP-215 */}
              onOwnerChanged={rereadPeople /* F-OO-133 */}
            />
          )
        ) : null
      }
      // B-TH-280: the order's custom fields; F-SA-233: on Overview; F-OO-211: beside Order facts (Overview's 7 + 8 pair).
      // nr-file-acts (D2): only to who reads them (orders.view) — the designer's page calls no 403 read and draws no card.
      customFields={reads.fields ? customFields : null}
      actions={{
        flow: flow.actions, // owb-of5
        onZoomClose: () => setZoomAt(null), // owr-s1-32
        // ---- F-OP-134: each tab's acts (the band; Overview; Lines; Production; Money) ----
        ...band.actions,
        ...overview.actions,
        ...lines.actions,
        ...productionActs.actions,
        ...money.actions,
        ...shipments.actions, // F-OP-119
        // ---- end F-OP-134
        onRetry: () => void load(),
        linesTab: { ...officeLines.actions, ...linesReads.acts, onProduct: (styleId) => officeLines.leaveTo(`${prefix}/products/styles/${encodeURIComponent(styleId)}`) }, // F-OL-03
        ownColumns: ownColumns.actions, // owr-s2-f2a (finish row 5)
        onRetryMargin: margin.retry,
        priceCheck: priceCheck.actions, // F-CP-142
        priceCheckDialog: priceCheck.dialog.actions, // F-CP-142
        links: links.actions, // B-TH-256
        // ---- F-SA-232 ----
        onRetryProduction: () => production.again(),
        onRetryAsks: asks.again, // F-PT-103
        floorAsks: floorAsks.actions, // owr-s2-9w G1
        onAskAcceptance: askAcceptance.onAsk, // owr-s2-9w G2
        onAskProof: setProofLine, // owr-s3-asks (N14 item 7)
        addCharge: addCharge.actions, // owr-s2-9w G3
        onSpecsSeen: () => setSpecsSeen(true), // F-PT-401 (L6)
        onRetrySpec: styleSpecs.again, // F-PT-401
        onOpenOrderFile: orderFilesHost.onOpen, // F-PT-402: the ONE viewer through the order's open route
        receipt: receipt.actions, // F-PT-304
        onAskBuyers: askBuyers.open, // F-PT-304
        files: orderFiles.actions, // F-SA-237
        // ---- B-W2b-323 ----
        depth: depth.actions,
        onRetryPart: (which) => {
          if (which === 'cancelCheck') return lines.readCancelCheck() // F-OP-134: the cancel's impact check is use-lines-acts'
          if (which === 'amendments' && value) return readAmendments(value, dialogRef.current?.kind === 'compare' ? dialogRef.current.amendmentId : undefined)
          if (which === 'requests') return readRequests()
          if (value) loadParts(value)
        },
        // owr-gh-s2-order-reads (glitch hunt F1, F4): Reload — and the band's leg act or "Ship the whole order" — reads the order AND the
        // band's own reads (the legs, the baskets board): "It arrived" moves the leg, not the order's status.
        onReload: () => {
          void load()
          flow.rereadLegs()
          afterWriteRef.current() // gh-s1-reread: + the production read, the work-order changes, the design, the notices, the log
        },
        // owr-s3-fin2 (audit row 48; app.js:166 printCards): the order opens on Production; the window's own message says where the baskets start, with Undo
        onPrintStarted: () => {
          void load()
          afterWriteRef.current() // owr-gh-s2-order-reads (T3) + gh-s1-reread (A8): Production shows the work just started — its read and the baskets board again
          if (recordTabs(can).includes('production')) router.replace(tabAddress(pathname, window.location.search, 'production', { narrow: narrowNow() }), { scroll: false })
        },
        onDismissNotice: () => setNotice(null),
        onDialog: (next) => {
          if (next?.kind === 'depositPayment') return openCameIn(next)
          setDialog(next)
          setDialogProblem(null)
          // F-OP-134: each tab's acts clear what their last dialog showed (the cancel reads its impact check as it opens).
          band.opened(next)
          lines.opened(next)
          money.opened(next)
          // F-SA-236: Before → after reads the amendments' snapshots as it opens.
          if (next?.kind === 'compare' && current.current && !amendments?.value?.amendments.some((entry) => entry.id === next.amendmentId)) readAmendments(current.current, next.amendmentId)
        },
        onStepUpSubmit: (code) => void submitStepUp(code),
        onStepUpCancel: cancelStepUp,
        onWhoWasTold: (messageId) => setToldOpen(messageId), // F-SA-244: History's Told line
      }}
    />
    {/* owr-s2-f2a (finish row 5): the customer's own columns' window (the Sent page's ONE window), over the page. */}
    {ownColumns.window}
    {cameIn.element}
    {priceWindow}
    {/* F-SA-244: Who was told of one change (its line's card, History's Told line) — never who read it. */}
    {toldOpen && readyId && <WhoWasToldDialog orderId={readyId} messageId={toldOpen} onClose={() => setToldOpen(null)} />}
    {/* owr-s3-asks (N14 item 7): the proof of a made-to-measure line: the ONE "Ask a partner to approve" window, on the line. */}
    {proofAsked && readyId && order.status === 'ready' && <ProofAskWindow key={proofAsked.id} api={api} orderId={readyId} line={proofAsked} number={order.value.number} party={order.value.party ? { name: customerNameOf(order.value.party), emails: [] } : null} onClose={() => setProofLine(null)} />}
    {/* F-OF-301: Versions… of the order's own files — the page's ONE depth window. */}
    <DepthDialogs depth={fileDepth.model} actions={fileDepth.actions} />
    {/* owr-s2-mounts (BLOCKS A47): the customer already has a design to approve (409 override/REPLACES_WAITING) — sent again with a
        reason, the new one replaces the waiting one in the same step (use-order-flow.ts onSendDesign). */}
    {order.status === 'ready' ? <DesignLook api={api} open={flow.designLook.open} fileId={flow.designLook.fileId} others={flow.designLook.others} leftOut={flow.designLook.leftOut} saidNoAt={flow.designLook.saidNoAt} saidYesOn={flow.model?.design.approved ? formatDate(flow.model.design.approved.at, { locale }) : null} customer={order.value.party ? customerNameOf(order.value.party) : ''} order={order.value.number} busy={flow.model?.design.busy ?? false} problem={designProblem} replaces={flow.designLook.replaces} onSend={flow.designLook.onSend} onClose={flow.designLook.onClose} /> : null}
    <DoItAnywayWindow open={flow.designOverride.warnings !== null} onClose={flow.designOverride.onClose} warnings={flow.designOverride.warnings ?? []} act={{ words: flowWords('design.send'), run: flow.designOverride.onSend, busy: flow.model?.design.busy ?? false }} problem={designProblem /* gh-s1-desk (E9) */} />
    </InvoiceWaitsProvider>
    </VatCheckProvider>
    </CustomerOverrideProvider>
  )
}

// ---- F-SA-262: the work orders the dock may show the notes of — the production read's (this reader's wall), each with its site
// from the order's chain (a floor note goes to that site's tablets); null while the read is not there. Made-to-measure units (the
// read counts them per style × colourway, without their numbers) are the chain's other work orders — only when the read left
// none out (else a unit could not be told from a work order out of this reader's reach), at most the read's count of them; one
// group names its style and colourway, several are "Made to measure".
function dockWorkOrders(work: Work | null | undefined, order: Order): (DockWorkOrderRow & { siteId: string | null })[] | null {
  if (!work) return null
  const siteOf = (id: string) => order.chain.workOrders.find((chained) => chained.id === id)?.siteId ?? null
  const listed = work.workOrders.map((row) => ({
    id: row.id,
    number: row.number,
    style: row.style ? `${row.style.code} · ${row.style.name}` : null,
    colourway: row.colourways.length > 0 ? row.colourways.map((colour) => colour.name).join(', ') : null,
    siteId: siteOf(row.id),
  }))
  const unitCount = work.mtm.reduce((sum, group) => sum + group.workOrders, 0)
  const single = work.mtm.length === 1 ? work.mtm[0]! : null
  const units =
    work.workOrdersLeftOut === 0 && unitCount > 0
      ? order.chain.workOrders
          .filter((chained) => !work.workOrders.some((row) => row.id === chained.id))
          .slice(0, unitCount)
          .map((chained) => ({ id: chained.id, number: chained.number, style: single?.style ? `${single.style.code} · ${single.style.name}` : null, colourway: single?.colourway?.name ?? null, siteId: chained.siteId, mtm: true }))
      : []
  return [...listed, ...units]
}
type DockWorkOrderRow = { id: string; number: string; style: string | null; colourway: string | null; mtm?: boolean }
// ---- end F-SA-262
