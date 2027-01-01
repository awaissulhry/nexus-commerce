'use client'

import { todayIn } from '../../../lib/order-draft/model'
import { hrefOf as packagesHrefOf, readsPackages } from '../packages/model'
import { createElement, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { fetchRequestsOpen } from '../requests/api' // gh-s1-words (E11): the outside uploads' gate
import { useRouter, useSearchParams } from 'next/navigation'
import { isHiddenAddress } from '@nexus/factory-domain/brand-privacy/rules' // N22 (session 6)
import { failureWords } from '@nexus/factory-domain/payments/online/rules'
import { shares } from '@nexus/factory-domain/production-brand/levels' // B-PR-40
import { newIdempotencyKey } from '../../../lib/api/client'
import { isApiError, issuePath } from '../../../lib/api/errors'
import { WithMessages } from '../../../record-panels/i18n'
import { readFromStore } from '../../../record-panels/store'
import { BOX_NS } from '../../../lib/box-receipt/model'
import { useBoxActs } from '../../../lib/box-receipt/use-boxes'
import { usePortalApi, usePortalBand, usePortalChatAt, usePortalFrame, usePortalLive, usePortalUnsaved } from '../../shell/frame'
// ---- B-TH-275: what the order was made from (the summary read, B-TH-076: its parent, only when the customer opens it too).
// ---- end B-TH-275
import {
  answerApproval,
  askDesignerHelp, // owr-s1-p2
  askRequest,
  confirmFake,
  fetchApproval,
  fetchIntent,
  fetchOpenItems,
  fetchOrder,
  fetchProgress,
  fetchRequests,
  fetchRules,
  fetchShipments,
  findRevision,
  orderNumbersOf, // F-OC fx4
  // B-W2b-170
  makeTrackingLink,
  openDocument,
  startDepositPayment,
  withdrawRequest,
  type ApprovalPage,
  type ChangeRequest,
  type ChangeRules,
  type FakeScenario,
  type OpenItems,
  type OrderRecord,
  type PaymentIntent,
  type ShipmentsRead,
} from './api'
import { bandProductionOf, mayAskChangeOf, orderBandOf } from './band'
import { lifeOfStatus } from '../../../lib/order-cells/model'
import { waitActOf } from '../../../lib/order-waits/model'
import { ArrowLeftRight } from 'lucide-react'
import { useToast } from '@nexus/ui/components'
import { useUndo } from '../../../lib/undo/use-undo'
import { withdrawAsk as withdrawLineAsk } from './lines/api'
import { takePaidBack } from '../documents/api'
import { NS as DOCUMENTS_NS } from '../documents/model'
import type { ActId, ActTarget } from './acts/model'
import { ACTS_NS, useOrderActs } from './acts/use-order-acts'
import { actMenuItems } from './acts/view/RowActs'
import { askDoorsOf, type DoorId } from './ask-doors'
import { asksOf, changedAsksOf, colleagueAsksOf, isLook, nounOf, NS as ANSWERS_NS } from '../answers/model'
import { NS as HOME_NS } from '../home/model'
import { useAnswers } from '../answers/use-answers'
import { yesDoor, type YesDoor } from '../answers/yes-door'
import { ReadingAskProvider, type ReadingAsk } from '../../../lib/order-waits/reading'
import { ChangedAsks } from '../answers/ChangedAsks'
import { ColleagueAsks } from '../answers/ColleagueAsks'
import { useAnswerWords } from '../answers/words'
import { useWork } from './use-work'
import { saveBytes, useOffline, usePortalOrderFiles } from './hooks'
import { browserClipboard, tryCopy } from './copy-text' // FR-3 (R1 CUS-08): a copy says whether it copied
import { useFilesTabActs } from './files-tab' // owb-po-lm4
import { useDesignSaid } from './line-design'
import { linesToLookAt } from './approved-design'
import { designLinesOf } from './line-waits'
import { lifeOf } from './overview/look'
import { usePortalFileTiles } from './files-tiles' // s3-files (N11, N31): the ONE files list's own doors
// owr-s1-f14a (FINISH CHAT 11; P dl.js:80): the Files tab's ONE viewer — the office's hook (lib), on the customer's own files route.
import { useOrderFileViewer } from '../../../lib/record-thread/files-view/use-order-file-viewer'
import { orderSectionsOf, orderShownFilesOf } from '../../../lib/record-thread/files-view/model'
import { downloadLink } from '../../../record-panels/api' // F-SA-238: a shared order file opens through the files route (the content wall)
import {
  askRefusal,
  cancelBodyOf,
  cancelHeld,
  cancellableLines,
  EMPTY_CANCEL,
  isFinal,
  NAV_KEY,
  neighbourOf,
  NS,
  openDeposits,
  payHeld,
  paymentStateOf,
  POLL_MS,
  reconfirmHeld,
  reconfirmProblem,
  recordHref,
  tabOf,
  // B-TH-275
  type CancelDraft,
  type ReconfirmDecision,
} from './model'
import { Closed } from './Closed'
import { OrderRecordView, type OrderDialog, type OrderRecordViewModel } from './view/OrderRecordView'
// ---- F-PR-12a: the order's production (B-PR-18) on the Overview (was Status & progress), part 1
import { fetchProductionOrder } from '../production/api'
import { waitingHrefOf } from '../production/model'
import { productionOwnsProgress } from '../production/model' // F-PR-12b
import { orderNameOf, orderTitleOf } from './model'
import { useDesignWindow } from './use-design-window' // owr-s1-p1 (FINISH PORTAL H4); owr-s1-r5-4b: the ONE design window's rules, as a Draft / Sent order's
import { useRememberPlace } from '../../../lib/record-frame/place-names' // owr-b-59
// ---- end F-PR-12a
// ---- F-PR-12c: + Quality & photos (B-PR-19): the order's quality read, its inspection report PDF, its shared photos
import { fetchProductionQuality, fetchQualityReport, qualityPhotoBytes, type QualityPhoto } from '../production/api'
import { qualityShared } from '../production/model'
// ---- end F-PR-12c
// ---- F-PR-13: the Ask dialog (B-PR-25: the production asks the customer's limits open, the impact before Send)
import { fetchImpact, type AskBody } from './api'
import { askBodyOf, askChoicesOf, askHeld, askProblem, EMPTY_ASK, impactHeld, impactShown, impactViewOf, isAskKind, productionAskRefusal, type AskDraft, type AskKind, type StepKind } from './ask-model'
import { useLiveImpact } from './use-live-impact'
// ---- end F-PR-13
// ---- F-SA-246 (R6): the design change — its lines, words and files (from the device through the order's conversation, or already on it)
import { fetchOrderFiles, type PortalOrderFiles } from './api'
import { availableIdsOf, designAskRefusal, designBodyOf, designFilesOf, designProblem, goingUploadsOf, scanningUploadsOf, sentUploadsOf } from './ask-model'
import { useDesignUploads } from './hooks'
import { useWholeAsk } from './use-whole-ask'
import { mayAskAddress, mayAskDay } from './whole-ask'
import { uploading } from '../../../lib/request-compose/files'
import { COMPOSE_NS } from '../../../lib/request-compose/model'
import { useT } from '../../../lib/i18n/provider'
// ---- end F-SA-246
import { useOrderWords } from './words'
// ---- owb-po5: the picture of the order (the band's button), All changes (the ONE log), the order page's own words
import { orderLogPath, orderLogReader } from '../../../lib/change-log/api'
import { orderPicturePath, orderPictureSaver, pictureReader } from '../../../lib/record-picture/api'
import { OrderPictureWindow } from '../../../lib/record-picture/OrderPictureWindow'
import { pictureKindOf, type PictureChoice } from '../../../lib/record-picture/order-picture' // owr-s2-11 (walk 109)
import { ORDER_PAGE_NS, usePageWords } from './page-words'
import { pictureChoicesOf } from './picture'
// ---- end owb-po5
// ---- owb-po6.1: the customer's own columns (lib/order-lines) and the asks after Confirm
import { ownColumnsPort } from '../../../lib/order-lines/api'
import { OwnColumnsWindow } from '../../../lib/order-lines/own-columns/OwnColumnsWindow'
import type { OwnColumn, OwnColumnKind } from '../../../lib/order-lines/schema'
// Session 2 PR 4: the Lines tab on THE grid; what is typed there is the page's, so another tab does not lose it.
import type { Typed } from '../../../lib/lines-grid/order/typed'
import { laterPart } from '../../../lib/ahead/later-part'
import { useLater } from '../../../lib/ahead/use-later'
import { PageLoading } from './view/parts'
// ---- end owb-po6.1
// ---- owr-s2-19 step 2 ("Open big"): a line's design file in the ONE file viewer (S1's: called, never copied)
import { FileViewer } from '../../../lib/record-thread/popups/view/FileViewer'
import { useMockupBig } from '../../../lib/order-lines/mockup-big' // owr-s4-f2b: moved to lib
import { useMockupSheets } from './mockup-sheets' // owr-s2-where: the lines' design pages drawn on the Overview's stage
import { ZoomPage } from './view/ZoomPage' // owr-s1-f14b (CHAT 11): "Zoom…" — the ONE big page window
// ---- end owr-s2-19
// ---- owb-po6.2: the money read and "I paid: tell the factory…"
import { fetchMoney, noticeBodyOf, noticeProblem, sendPaymentNotice, stepOpen } from './money'
import type { NoticeWindowModel } from './view/MoneyTab'
// ---- end owb-po6.2
// ---- owb-po6.3: the shipping label and the report door
import { announceOrderFile, announceShipmentFile, completeOrderFile, completeShipmentFile, sendShipmentLabel } from './api' // owb-po6.3, owb-f1d
import { putToStore, sha256Hex } from '../../../record-panels/store'
import { pageBuilt } from '../../shell/nav/portal-nav'
import { usePortalTasks } from '../../shell/PortalShell' // owr-s2-31 (look M-40): the frame's ONE task list (read only)
import { orderTasksOf } from './order-tasks'
// ---- end owb-po6.3
// ---- owr-s2-6 (P7): "Report a complaint or a return" — the order's window on the Returns page's commands
import { fetchReturnable, reportComplaint, requestReturn, type ComplaintBody, type ReturnableItem, type ReturnableRead, type ReturnRequestBody } from '../returns/api'
import type { ClaimKind, ClaimWindowModel } from '../../../lib/order-claim/view/ClaimWindow' // owr-s2-33 (W-14f): the ONE window of both doors
import { PhotoAdd } from './view/PhotoAdd'
import { useClaimPhotos } from './claim-photos'
import { useClaimWords } from '../../../lib/order-claim/words' // owr-s2-33: its words ("size 52")
// ---- end owr-s2-6
// B-W2b-374: the lines' options and artwork.
import { PortalLineOptions } from './options/PortalLineOptions'
import { usePortalPriceCheck } from './use-price-check' // F-CP-143: the customer's own price check (a price holder's)
import { useOrderBook } from './book-doors' // owr-s2-7 step 1: For your customer
import { OrderDesignersSee } from '../designers/OrderDesignersSee' // N22 (session 6)
import { BOOK_NS } from '../book/model' // owr-s2-28 step 6
// ---- owner round 2026-12-17, Session 3 PR 2: the message card (N32), "Things that wait" (N14), not read (N15), who chose the picture (N9)
import { pictureChangeOutside } from '../../../lib/order-message/model'
import { useMessageWords } from '../../../lib/order-message/words'
import { WaitsButton } from '../../../lib/order-waits/view/WaitsButton'
import { WaitsWindow } from '../../../lib/order-waits/view/WaitsWindow'
import { askJump } from '../../../lib/chat-panel/search/jump-ask'
import { pictureSetSeen } from '../../../lib/record-picture/changed'
import { markMenuItem } from './mark-item'
import { portalWaitDoorsOf, usePortalOrderPage, type YesTogether } from './use-order-page'
// ---- end Session 3 PR 2
// ---- F-PR-24: Report a problem (the dialog My production opens too), the chip of the problems reported, the order's files card
import { NS as PRODUCTION_NS, rowName } from '../production/model'
import { problemChipOf } from '../production/problem/model'
import { useReportProblem } from '../production/problem/useReportProblem'
import { useProductionPageWords } from '../production/words'
import { pageDayOf } from '../../../lib/i18n/clock'
// ---- end F-PR-24

/** The Lines tab's table is the largest program of this page; whoever opens an order from a mail begins on its Overview. */
const lines = laterPart(() => import('./lines/PortalLines').then((module) => module.PortalLines), () => createElement(PageLoading, { rows: 4 }))

/**
 * `/p/<party>/orders/<id>?tab=overview|lines|shipments|files&line=` for a customer (B-W2b-191; design portal.customer.orders rec
 * "Order"; pp-w1: the old `status` / `documents` open Overview / Files; B-TH-275: the conversation docks beside the four tabs — an
 * old `?tab=messages` opens Overview with it shown and focused; "Made from your request" from the order's summary): reads the order (GET /portal/sales-orders/:id) and each part on its own — the
 * revised version that waits (B-W2b-184), progress while shared (polled every `refreshSeconds`), the change and cancel
 * requests and their rules (B-W2b-183), shipments, documents (B-W2b-178), the deposit's open item (B-W2b-185) — fills the
 * band, runs the pop-ups (each write one Idempotency-Key per body), guards a typed change, reads again on the live
 * channel's hints, and walks to the previous / next order of the list with J / K.
 */
export function CustomerOrderPage({ id }: { id: string }) {
  return (
    <WithMessages namespaces={[NS, ORDER_PAGE_NS /* owb-po5 */, BOX_NS /* the boxes of a shipment */, 'ds-words', 'lists', PRODUCTION_NS /* F-PR-24: Report a problem */, ACTS_NS, ANSWERS_NS, HOME_NS, DOCUMENTS_NS /* where to pay */, COMPOSE_NS /* F-SA-246: a design change's files */, BOOK_NS /* owr-s2-28 step 6: For your customer's talk links (S3's words) */]}>
      <Suspense fallback={null}>
        <OrderRoute id={id} />
      </Suspense>
    </WithMessages>
  )
}

function OrderRoute({ id }: { id: string }) {
  const frame = usePortalFrame()
  const { t } = useOrderWords()
  const allowed = frame.kinds.includes('CUSTOMER') && frame.me.permissions.includes('portal.salesOrders.view')
  return allowed ? <OrderContainer id={id} /> : <Closed title={t('list.title')} />
}

type CancelState = { kind: 'cancel'; draft: CancelDraft; busy: boolean; problem: string | null }
type AskState = {
  kind: 'ask'
  /** owr-s2-6 (P2): an ask, or "Report a problem" (step 1's last choice; Next opens its own window). */
  ask: StepKind
  draft: AskDraft
  busy: boolean
  problem: string | null
  /** F-SA-246: a design change — the order's shared files (the ones it may name; a clean upload of ours is listed there). */
  orderFiles?: { state: 'loading' | 'error' | 'ready'; read: PortalOrderFiles | null }
}
type ReconfirmState = { kind: 'reconfirm'; state: 'loading' | 'error' | 'ready'; page: ApprovalPage | null; decision: ReconfirmDecision | null; comment: string; busy: boolean; problem: string | null; done: { decision: ReconfirmDecision; name: string; at: string } | null }
type PayState = { kind: 'pay'; depositId: string; method: 'CARD' | 'SEPA_DEBIT' | null; phase: 'idle' | 'starting' | 'ready' | 'paying'; secret: string | null; intent: PaymentIntent | null; problem: string | null }
type PreviewState = { kind: 'preview'; fileId: string; title: string; state: 'loading' | 'error' | 'ready'; bytes: Uint8Array | null }
// F-PR-12c: a final inspection's report PDF (read once for the viewer) and a shared photo full size (an object URL of its bytes).
type ReportState = { kind: 'report'; inspectionId: string; title: string; fileName: string; state: 'loading' | 'error' | 'ready'; bytes: Uint8Array | null; problem: string | null }
type PhotoState = { kind: 'photo'; photos: readonly QualityPhoto[]; index: number; state: 'loading' | 'error' | 'ready'; src: string | null; problem: string | null }
type DialogState = CancelState | ReconfirmState | PayState | PreviewState | ReportState | PhotoState | AskState /* F-PR-13 */ | null

type Part<T> = { state: 'loading' | 'error' | 'ready'; read: T | null }
const loading = <T,>(): Part<T> => ({ state: 'loading', read: null })
/** What a press says that could not read its question: it goes when a press works again. */
const NOT_READ: ReadonlySet<string> = new Set(['designWindow.failed', 'reconfirm.failed'])

function OrderContainer({ id }: { id: string }) {
  const frame = usePortalFrame()
  const chatAt = usePortalChatAt() // owr-s2-c6 (CHAT row 11): "Show in the chat" opens the order's chat at the file's message
  const api = usePortalApi()
  const router = useRouter()
  const search = useSearchParams()
  const words = useOrderWords()
  const { t, locale } = words
  const offline = useOffline()
  const askedTab = tabOf(search?.get('tab'))
  const lineParam = search?.get('line') ?? null
  const can = (permission: string) => frame.me.permissions.includes(permission)
  const preview = frame.me.preview
  const mayAsk = can('portal.salesOrders.ask')
  const mayApprove = can('portal.approve') || (frame.access ? frame.access.capabilities.includes('portal.approve') : false)
  const readsApprovals = can('portal.approvals.view')
  const readsDocuments = can('portal.customerDocuments.view')
  const readsPayments = can('portal.payments.view')
  const paysHere = can('portal.payments.pay')
  const seesProduction = can('portal.production.view') // F-PR-12a
  const seesPrices = frame.access?.role?.seesPrices ?? false // F-PR-13: a cancel's fee in the impact, only with prices

  const [record, setRecord] = useState<OrderRecord | null>(null)
  // Session 2 PR 4: what is typed on the Lines tab and not asked yet, and how many changes that is.
  const [typedLines, setTypedLines] = useState<Typed>([])
  const [notAsked, setNotAsked] = useState(0)
  // owb-po5.2: Money only for a person who sees prices (the record's own grain); the customer's Designer lands on Overview.
  const tab = askedTab === 'money' && record && !record.seesPrices ? 'overview' : askedTab
  const [state, setState] = useState<OrderRecordViewModel['state'] | 'forbidden'>('loading')
  const [loadedAt, setLoadedAt] = useState<string | null>(null)
  const [revision, setRevision] = useState<OrderRecordViewModel['revision']>({ state: 'loading', page: null })
  const [progress, setProgress] = useState<OrderRecordViewModel['progress']>({ state: 'loading', read: null })
  const [requests, setRequests] = useState<OrderRecordViewModel['requests']>({ state: 'loading', items: [] })
  const [rules, setRules] = useState<Part<ChangeRules>>(loading())
  const [shipments, setShipments] = useState<Part<ShipmentsRead>>(loading())
  const [openItems, setOpenItems] = useState<OpenItems | null>(null)
  const [dialog, setDialog] = useState<DialogState>(null)
  const [notice, setNotice] = useState<OrderRecordViewModel['notice']>(null)
  // owr-s2-19 step 2: "Open big" — the line's own mockup file (owr-s2-9c `mockup.fileId`), read through the files' own walls.
  const mockupBig = useMockupBig(api, (key) => setNotice({ tone: 'danger', key }))
  // owr-s2-where (the Owner's picture; P/ui.js:226 mockViewer): the Overview's stage and strip draw each line's OWN design page (its
  // `mockup.fileId`, the file "Open big" opens) — read on the Overview only, once each.
  // owr-s1-f14b (CHAT 11): "Zoom…" from the Files tab's viewer — the big page window at a line's design page (null: closed).
  const [zoomAt, setZoomAt] = useState<string | null>(null)
  // ---- owr-s1-p1 (FINISH PORTAL H4; P/sheet.js:280-284, core.js designApprove / designChange): the design window. owr-s1-r5-4b: the ONE
  // window's rules (use-design-window, as a Draft / Sent order's): it reads the approval page (its version and whether this person may
  // answer), then answers it: "Yes, the design is right" = APPROVED; "Ask for a change" = the words first, then REFUSED with them. Signed
  // with the typed name (the server's rule). The page reads again after.
  const design = useDesignWindow({
    api,
    requestId: record?.order.designApproval?.requestId ?? null,
    facts: { preview, mayApprove, offline },
    onDone: (decision) => {
      setNotice({ tone: 'success', key: decision === 'APPROVED' ? 'designWindow.done.APPROVED' : 'designWindow.done.REFUSED' })
      frame.refreshTasks()
      void load()
    },
  })
  // "Your order 14 · Race suits 2027", every line of the order with its design page.
  const designFrame = record ? { head: [orderNameOf(record.order, locale, t), record.order.subject?.trim() || null].filter(Boolean).join(' · '), lines: record.lines } : null
  const designOpen = designFrame !== null && design.model({ ...designFrame, sheets: null }) !== null
  // ---- end owr-s1-p1
  const sheets = useMockupSheets(api, [
    ...((tab === 'overview' || designOpen || zoomAt !== null) /* owr-s1-p1: the design window draws them too; owr-s1-f14b: and Zoom… */ && record ? linesToLookAt(record.lines, record.order.approvedDesigns).flatMap((line) => (line.mockup?.fileId ? [line.mockup.fileId] : [])) : []),
    // gh-s1-words (E10): the design request's own files (a picture or a PDF), drawn in its window.
    ...design.askedFiles,
  ])
  const [copied, setCopied] = useState<string | null>(null)
  const [openLine, setOpenLine] = useState<string | null>(lineParam)
  const writeKey = useRef<{ body: string; key: string } | null>(null)
  const keyFor = (body: unknown) => {
    const text = JSON.stringify(body)
    if (writeKey.current?.body !== text) writeKey.current = { body: text, key: newIdempotencyKey() }
    return writeKey.current.key
  }

  // ── reads ──────────────────────────────────────────────────────────────────────────────────────────────────────────
  const load = useCallback(async () => {
    try {
      const next = await fetchOrder(api, id)
      setRecord(next)
      setLoadedAt(next.asOf)
      setState('ready')
    } catch (error) {
      if (isApiError(error) && error.kind === 'not_found') setState('missing')
      else if (isApiError(error) && error.kind === 'forbidden') setState('forbidden')
      else setState('error')
    }
  }, [api, id])

  const loadRevision = useCallback(async (numbers: readonly string[]) => {
    if (!readsApprovals) return setRevision({ state: 'noAccess', page: null })
    // pp-w1: an order without a number of its own yet cannot be named by a revised order (nothing to read).
    if (numbers.length === 0) return setRevision({ state: 'ready', page: null })
    try {
      setRevision({ state: 'ready', page: await findRevision(api, numbers, id) })
    } catch (error) {
      setRevision({ state: isApiError(error) && error.kind === 'forbidden' ? 'noAccess' : 'error', page: null })
    }
  }, [api, readsApprovals, id])

  const loadProgress = useCallback(async () => {
    try {
      setProgress({ state: 'ready', read: await fetchProgress(api, id) })
    } catch (error) {
      // Not shared (C1): no section, no hint.
      setProgress((current) => (isApiError(error) && error.kind === 'not_found' ? { state: 'hidden', read: null } : { state: 'error', read: current.read }))
    }
  }, [api, id])

  // ---- F-PR-12a: the order's production for a person who sees production. Not in production, not one of its orders, or not part
  // of its access (404 / 403): no section and no hint (a section not shared is not drawn).
  const [production, setProduction] = useState<NonNullable<OrderRecordViewModel['production']>>({ state: seesProduction ? 'loading' : 'hidden', read: null })
  // Next round 2026-12-18 (D3): the order read says whether the order has a production part (`hasProduction`): asked only then — a shipped
  // order made without one (an older or seed order) no longer costs a call that answers 404. Before the order is read: wait; an older
  // answer without the fact: ask, as before.
  const hasProduction = record === null ? null : record.hasProduction !== false
  const loadProduction = useCallback(async () => {
    if (!seesProduction || hasProduction === null) return
    if (!hasProduction) return setProduction({ state: 'hidden', read: null })
    try {
      setProduction({ state: 'ready', read: await fetchProductionOrder(api, id) })
    } catch (error) {
      setProduction((current) => (isApiError(error) && (error.kind === 'not_found' || error.kind === 'forbidden') ? { state: 'hidden', read: null } : { state: 'error', read: current.read }))
    }
  }, [api, id, seesProduction, hasProduction])
  useEffect(() => {
    void loadProduction()
  }, [loadProduction])
  // ---- end F-PR-12a
  // ---- F-PR-12b: while + Progress draws the pieces, the order's production is read again every `refreshSeconds` (the API keeps
  // the counts that long), as today's progress card is.
  const productionRefresh = production.state === 'ready' ? (production.read?.progress?.refreshSeconds ?? null) : null
  useEffect(() => {
    if (!productionRefresh) return
    const timer = setInterval(() => void loadProduction(), productionRefresh * 1000)
    return () => clearInterval(timer)
  }, [productionRefresh, loadProduction])
  // ---- end F-PR-12b
  // ---- F-PR-12c: + Quality & photos, asked only at the level that shares it (a lower level costs no call). It is read again with
  // every read of the order's production (its timer, its live events, a reconnect), so both say the same moment. 404 / 403 (not
  // in production, no longer shared, not its order): no section; another failure keeps what was read and says so.
  const [quality, setQuality] = useState<NonNullable<OrderRecordViewModel['quality']>>({ state: 'hidden', read: null })
  const sharesQuality = production.state === 'ready' && qualityShared(production.read)
  const productionAsOf = production.state === 'ready' ? (production.read?.asOf ?? null) : null
  const loadQuality = useCallback(async () => {
    try {
      setQuality({ state: 'ready', read: await fetchProductionQuality(api, id) })
    } catch (error) {
      setQuality((current) => (isApiError(error) && (error.kind === 'not_found' || error.kind === 'forbidden') ? { state: 'hidden', read: null } : { state: 'error', read: current.read }))
    }
  }, [api, id])
  useEffect(() => {
    if (!sharesQuality) {
      // A failed production read keeps the last quality read (as the production read keeps its own); a lower level drops it.
      if (production.state === 'ready' || production.state === 'hidden') setQuality((current) => (current.state === 'hidden' && !current.read ? current : { state: 'hidden', read: null }))
      return
    }
    setQuality((current) => (current.read ? current : { state: 'loading', read: null }))
    void loadQuality()
  }, [sharesQuality, productionAsOf, production.state, loadQuality])
  // ---- end F-PR-12c

  const loadRequests = useCallback(async () => {
    try {
      setRequests({ state: 'ready', items: (await fetchRequests(api, id)).items })
    } catch (error) {
      setRequests({ state: isApiError(error) && error.kind === 'forbidden' ? 'noAccess' : 'error', items: [] })
    }
  }, [api, id])

  const loadRules = useCallback(async () => {
    if (!mayAsk) return
    setRules((current) => ({ state: current.read ? 'ready' : 'loading', read: current.read }))
    try {
      setRules({ state: 'ready', read: await fetchRules(api, id) })
    } catch {
      setRules((current) => ({ state: 'error', read: current.read }))
    }
  }, [api, id, mayAsk])

  const loadShipments = useCallback(async () => {
    try {
      setShipments({ state: 'ready', read: await fetchShipments(api, id) })
    } catch {
      setShipments((current) => ({ state: 'error', read: current.read }))
    }
  }, [api, id])


  // ---- F-PR-24: Report a problem on this order (in production, for a person who writes in its conversation: portal.comment); after it
  // the order's production is read again (its chip: "Waiting on us since …"). pp-w2 (w2.4, O1-B3): no documents read on the Overview —
  // "Order files" went (one home for files: the Files tab).
  const productionWords = useProductionPageWords()
  const mayReport = can('portal.comment') && seesProduction
  const problemDialog = useReportProblem({
    api,
    locale,
    t: productionWords.t,
    writers: productionWords,
    facts: { preview, offline, mayWrite: mayReport, seesFiles: readsDocuments, seesMessages: can('threads.read') },
    onSent: () => void loadProduction(),
  })
  const inProduction = production.state === 'ready' && (production.read?.inProduction ?? false)
  const reportFacts = mayReport && inProduction ? { held: preview ? productionWords.t('problem.held.preview') : offline ? productionWords.t('problem.held.offline') : null } : null
  const openProblem = () => {
    const read = production.read
    if (read && reportFacts && reportFacts.held === null) problemDialog.open([{ id: read.order.id, name: rowName(read.order, locale, productionWords.t) }])
  }
  const productionReady = production.state === 'ready'
  // ---- end F-PR-24

  const loadOpenItems = useCallback(async () => {
    if (!readsPayments) return
    try {
      setOpenItems(await fetchOpenItems(api))
    } catch {
      setOpenItems(null)
    }
  }, [api, readsPayments])

  useEffect(() => {
    void load()
    void loadRequests()
    void loadRules()
  }, [load, loadRequests, loadRules])

  // ---- F-CP-143 (customer page plan C3, D2): the price check on the Lines tab — read only for a price holder (its Buyer, Finance,
  // Admin), again with the order; "Your prices…" for the Buyer and the Admin while the order is open.
  const priceCheck = usePortalPriceCheck({ api, orderId: id, seesPrices, status: record?.order.status ?? null, mayAsk, preview, offline, refreshKey: loadedAt ?? '', t, locale })
  // owr-s2-7 step 1 (R3 § 1 A): "For your customer" — the brand's own book, read only by its own people, never in the office's preview.
  const book = useOrderBook({ api, order: record ? { recordType: 'SalesOrder', recordId: id } : null, enabled: !preview && can('portal.brandCustomers.view') })
  // owr-s2-7 step 2 (R3 § 1 C): the money pages (S4's) — only for a price holder who sees the orders (their own doors check again).
  const moneyPages = record?.seesPrices === true && can('portal.salesOrders.view')
  // ---- end F-CP-143

  const reconfirmNeeded = record?.order.reconfirmNeeded ?? false
  // F-OC fx4: the revised order names this order by the party's own number ("#12"). pp-w1 (13-backend C-1): the only one — the
  // order read carries no office series (`yourNumber.seq` where the page used `number`).
  const ownSeq = record?.order.yourNumber?.seq ?? null
  const revisionNumbers = useMemo(() => orderNumbersOf(ownSeq), [ownSeq])
  useEffect(() => {
    if (reconfirmNeeded) void loadRevision(revisionNumbers)
  }, [revisionNumbers, reconfirmNeeded, loadRevision])

  // F-PR-12b: today's progress read only where the order's production read does not draw the pieces (by level).
  const shared = record !== null && shares(record.productionLevel, 'progress') && !productionOwnsProgress(production)
  useEffect(() => {
    if (!shared) return
    void loadProgress()
  }, [shared, loadProgress])
  // Progress counts refresh at most once a minute (the API's `refreshSeconds`).
  const refreshSeconds = progress.read?.refreshSeconds ?? null
  useEffect(() => {
    if (!shared || !refreshSeconds) return
    const timer = setInterval(() => void loadProgress(), refreshSeconds * 1000)
    return () => clearInterval(timer)
  }, [shared, refreshSeconds, loadProgress])

  const hasOpenDeposit = (record?.deposits ?? []).some((deposit) => deposit.status === 'OPEN')
  useEffect(() => {
    if (hasOpenDeposit) void loadOpenItems()
  }, [hasOpenDeposit, loadOpenItems])

  useEffect(() => {
    if (tab === 'shipments') void loadShipments()
  }, [tab, loadShipments]) // owb-po-lm4: the Files tab draws no documents' versions (owb-po-lm6d: the confirmation is one of its files)
  // ---- F-SA-238: the order's shared files on Files, grouped like the office's Files tab (read again on the live channel's news) ----
  // pp-w1 (w1.3, P0-B15): read on arrival on every tab — the tab strip counts them ("Files 3", 0 too) — and again on every hint.
  const orderFiles = usePortalOrderFiles(api, id, true, record ? orderNameOf(record.order, locale, t) : '')
  useRememberPlace(record ? recordHref(frame.prefix, record.order.id) : null, record ? orderNameOf(record.order, locale, t) : null) // owr-b-59 (row 2): Back says "Your order 14"
  // owb-po-lm4: the Files tab's doors — Add a file… (on the order or one of its lines) and Download all, as the files read's `may` says.
  // owr-s2-31 (look M-40): the frame's ONE task list (its open tasks of this order are read below). PR-20: "Upload for this ask…" on the
  // factory's open ask in the Files tab opens the frame's window for it.
  const frameTasks = usePortalTasks()
  // A design on one line, from its menu (Lines) or the window (Files): the page says it with its Undo, and reads the order again.
  const onDesign = useDesignSaid({
    api,
    lines: record?.lines ?? [],
    reload: () => {
      orderFiles.reload()
      return load()
    },
  })
  const designOn = useCallback(async (lineId: string) => (await fetchOrder(api, id)).lines.find((line) => line.id === lineId)?.mockup?.fileId ?? null, [api, id])
  const filesActs = useFilesTabActs({ api, orderId: id, side: orderFiles.model.portal ?? null, filesOpen: frame.me.filesOpen !== false, held: preview ? t('held.preview') : offline ? t('held.offline') : null, reload: orderFiles.reload, asked: frameTasks, onDesign, designOn })
  // s3-files (N11, N31): the ONE list's own doors — tick boxes, "Removed (n)" and Put back, Remove with Undo, Rename… / Replace… on your
  // own files (the read's `canChange`), the tiles' previews.
  const fileTiles = usePortalFileTiles({ api, orderId: id, read: orderFiles.model.read, reload: orderFiles.reload, held: preview ? t('held.preview') : offline ? t('held.offline') : null })
  // ---- end F-SA-238
  // ---- owr-s1-f14a (FINISH CHAT 11; P dl.js:80 `fileViewer`): a shared order file opens in the ONE viewer, as the office's — walked in the
  // tab's order (its customer face), each file through the files' OWN route only (GET /files/:id/download: the customer's shared files,
  // a priced one only with prices; the server's content wall), its bytes read when it is shown. A library document is not in the walk: it
  // keeps its logged preview / download (F-SA-238).
  const viewerFiles = useMemo(() => {
    const read = orderFiles.model.read
    return read ? orderShownFilesOf(orderSectionsOf(read, 'customer')).filter((file) => !file.documentWords) : null
  }, [orderFiles.model.read])
  const fileViewer = useOrderFileViewer({
    files: viewerFiles,
    open: (fileId, mode) => downloadLink(api, fileId).then(({ download: link }) => ({ mode: mode === 'preview' ? ('inline' as const) : ('download' as const), url: link.url, headers: link.headers ?? {}, expiresAt: link.expiresAt })),
    onProblem: () => setNotice({ tone: 'danger', key: 'docs.downloadFailed' }),
  })
  /** The viewer's Download: the file's bytes through the files route, saved under its own name (as the Files tab saved it before). */
  const downloadOrderFile = (fileId: string) => {
    const file = viewerFiles?.find((entry) => entry.id === fileId)
    if (!file) return
    downloadLink(api, fileId)
      .then(({ download: link }) => readFromStore({ method: 'GET', url: link.url, headers: link.headers ?? {}, expiresAt: link.expiresAt }))
      .then((bytes) => saveBytes(file.name, bytes, file.contentType))
      .catch(() => setNotice({ tone: 'danger', key: 'docs.downloadFailed' }))
  }
  // owr-s1-f14b (CHAT 11): the lines' design pages, in the lines' order — what "Zoom…" may open (a file that IS a line's `mockup.fileId`).
  const linePages = useMemo(() => (record ? record.lines.flatMap((line) => (line.mockup?.fileId ? [{ fileId: line.mockup.fileId, name: line.mockup.name }] : [])) : []), [record])
  /** The big page window's Download: the page's file through the files route, saved under its name (true when it went). */
  const downloadPage = (fileId: string, name: string): Promise<boolean> =>
    downloadLink(api, fileId)
      .then(({ download: link }) => readFromStore({ method: 'GET', url: link.url, headers: link.headers ?? {}, expiresAt: link.expiresAt }))
      .then((bytes) => {
        saveBytes(name, bytes, viewerFiles?.find((file) => file.id === fileId)?.contentType ?? 'application/octet-stream')
        return true
      })
      .catch(() => false)
  // ---- end owr-s1-f14a

  useEffect(() => setOpenLine(lineParam), [lineParam])
  useEffect(() => {
    if (tab !== 'lines' || !openLine) return
    const element = document.getElementById(`line-${openLine}`)
    element?.scrollIntoView({ block: 'center' })
  }, [tab, openLine])
  // pp-w2 (lead 11-25): the orders list's "On the way" lands on `?tab=shipments#shipment-<id>`; the browser's own jump comes before the
  // card exists, so the card is brought into view once the shipments are read (as a line's sizes are above).
  const shipmentsReady = shipments.state === 'ready'
  useEffect(() => {
    if (tab !== 'shipments' || !shipmentsReady || !window.location.hash.startsWith('#shipment-')) return
    document.getElementById(decodeURIComponent(window.location.hash.slice(1)))?.scrollIntoView({ block: 'start' })
  }, [tab, shipmentsReady])

  // A hint on the live channel (the bell's news of an order confirmed, a promise moved, a shipment shipped, an answer): read again.
  usePortalLive({
    onChange: (change) => {
      // A box received elsewhere, or the carrier's news: only the shipments and the order's own figures move.
      if (change.type !== 'partner_notification.created' && shipments.read?.live.events.includes(change.type)) {
        void loadShipments()
        void load()
        return
      }
      pictureSetSeen('portal', change) // N9: another picture was chosen — the small ones read again (the order's read below says by whom)
      const productionEvent = (production.read?.live.events.includes(change.type) ?? false) || (quality.read?.live.events.includes(change.type) ?? false) // F-PR-12a, F-PR-12c
      if (!productionEvent && !record?.live.events.includes(change.type) && change.type !== 'partner_notification.created' && change.type !== 'partner_task.changed') return
      void loadProduction() // F-PR-12a
      void load()
      void loadRequests()
      void loadRules()
      if (tab === 'shipments') void loadShipments()
      orderFiles.reload() // F-SA-238: live on partner_notification.created; pp-w1 (w1.3): the Files count on every tab
    },
    onReconnect: () => {
      void load()
      void loadProduction() // F-PR-12a
      if (tab === 'shipments') void loadShipments()
    },
  })

  // ── J / K: the previous / next order of the list the person came from ──────────────────────────────────────────────
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.key !== 'j' && event.key !== 'k') || event.metaKey || event.ctrlKey || event.altKey) return
      const target = event.target as HTMLElement | null
      if (target && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName) || target.closest('[role="dialog"], [role="menu"], .ag-root'))) return
      let ids: string[] = []
      try {
        ids = JSON.parse(window.sessionStorage.getItem(NAV_KEY) ?? '[]') as string[]
      } catch {
        ids = []
      }
      const next = neighbourOf(ids, id, event.key === 'j' ? 1 : -1)
      if (!next) return
      event.preventDefault()
      router.push(recordHref(frame.prefix, next, tab))
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [id, tab, frame.prefix, router])

  // ── what the band and the parts may do now ──────────────────────────────────────────────────────────────────────────
  const facts = { mayAsk: mayAsk && !preview, preview, offline, busy: false }
  const reconfirmHeldKey = reconfirmHeld(revision.page, { preview, mayApprove, offline })
  const pay = useMemo(() => {
    const out: Record<string, { held: string | null }> = {}
    if (!record || !readsPayments || !openItems) return out
    for (const deposit of openDeposits(record.deposits)) {
      const item = openItems.deposits.find((entry) => entry.depositRequestId === deposit.id)
      if (!item) continue
      const held = payHeld({ preview, mayPay: openItems.mayPay && paysHere, cardAvailable: openItems.card.available, canPay: item.canPay, offline })
      out[deposit.id] = { held: held ? t(held) : null }
    }
    return out
  }, [record, readsPayments, openItems, preview, offline, t, paysHere])
  const fileHeld = preview ? t('held.previewFiles') : offline ? t('held.offline') : null

  // ── the pop-ups ────────────────────────────────────────────────────────────────────────────────────────────────────
  const openCancel = (lineIds: readonly string[] = []) => {
    writeKey.current = null
    setDialog({ kind: 'cancel', draft: { ...EMPTY_CANCEL, lineIds: [...lineIds], scope: lineIds.length > 0 || (rules.read && !rules.read.cancel.possible && cancellableLines(rules.read).length > 0) ? 'LINES' : 'ORDER' }, busy: false, problem: null })
    void loadRules()
  }

  // ---- F-PR-13: the Ask dialog — what, the details of a production ask, what it means before Send ----
  const today = pageDayOf(Date.now())
  // The day they paid is said on the company's clock, as the factory counts its money.
  const payDay = pageDayOf(Date.now())
  const choices = useMemo(() => (rules.read ? askChoicesOf(rules.read, requests.items) : []), [rules.read, requests.items])
  // ---- F-SA-246: a design change's files — from the device through the order's conversation's upload route (who may write there:
  // portal.comment), and the order's own shared files (read when its details open, again before what it means and after a refusal).
  const tc = useT(COMPOSE_NS)
  const mayUpload = can('portal.comment')
  const uploadWords = useMemo(() => ({ network: tc('files.failed.network'), store: tc('files.failed.store'), refused: tc('files.failed.refused'), closed: tc('files.failed.closed') }), [tc]) // glitch hunt C8: + closed
  const designUploads = useDesignUploads(api, id, uploadWords)
  // gh-s1-words (glitch hunt 12-07, E11): the outside uploads' gate, read when "A design change" opens (as New order reads it, B-TH-282) —
  // a closed gate (no virus scanner on the live server) says so before any drop, in the reader's words; before, each file failed on drop
  // with the API's English 503. Unread (a failed read): the area stays open, as before.
  const designAsk = dialog?.kind === 'ask' && dialog.ask === 'DESIGN'
  const [filesGate, setFilesGate] = useState<{ readonly open: boolean; readonly words: string | null } | null>(null)
  useEffect(() => {
    if (!designAsk) return
    const abort = new AbortController()
    fetchRequestsOpen(api, abort.signal)
      .then((answer) => setFilesGate(answer.files ?? null))
      .catch(() => setFilesGate(null))
    return () => abort.abort()
  }, [api, designAsk])
  const loadDesignFiles = (): Promise<void> => {
    setDialog((current) => (current?.kind === 'ask' ? { ...current, orderFiles: { state: 'loading', read: current.orderFiles?.read ?? null } } : current))
    return fetchOrderFiles(api, id)
      .then((read) => {
        setDialog((current) => (current?.kind === 'ask' ? { ...current, orderFiles: { state: 'ready', read } } : current))
        // An upload of ours the scan cleared is listed there now: it goes with the ask.
        designUploads.cleaned(availableIdsOf(read))
      })
      .catch(() => setDialog((current) => (current?.kind === 'ask' ? { ...current, orderFiles: { state: 'error', read: current.orderFiles?.read ?? null } } : current)))
  }
  // ---- end F-SA-246
  /**
   * Opens the dialog at its first step, or at a kind (`?ask=RUSH`, a row's "Ask us"): a production ask at its details. pp-w1 (w1.2):
   * the line ⋯ "Ask for a change on this line" opens the same dialog at Change, at that line (`line`).
   */
  /** pp-fx4 (walk W-05): the Ask at its step 1, a kind already chosen (Back from a change's sizes). */
  const openAsk = (kind: AskKind) => {
    if (kind === 'CHANGE') return router.push(recordHref(frame.prefix, id, 'lines')) // a change is typed in the lines
    if (kind === 'CANCEL') return openCancel()
    writeKey.current = null
    setDialog({ kind: 'ask', ask: kind, draft: EMPTY_ASK, busy: false, problem: null })
    designUploads.clear() // F-SA-246: a new ask starts with no file of the device
    void loadRules()
    void loadRequests()
    if (kind === 'DESIGN') void loadDesignFiles() // F-SA-246
  }
  // `?ask=<KIND>` opens the dialog once at that kind (My production's "Ask us" on a row, a notice's link).
  const askParam = search?.get('ask') ?? null
  const askOpened = useRef(false)
  useEffect(() => {
    if (askOpened.current || !askParam || !isAskKind(askParam) || !mayAsk || preview) return
    askOpened.current = true
    // openAsk reads the rules and the requests itself; it is asked once per visit.
    openAsk(askParam)
  }, [askParam, mayAsk, preview])

  const askFacts = (busy: boolean) => ({ ...facts, busy })
  /** Why an ask as it is typed cannot go, before what it means is looked at. */
  const askOwnHeld = (state: AskState): string | null => {
    const held = askHeld(state.ask, rules.read, choices, askFacts(state.busy))
    if (held || !rules.read) return held
    // F-SA-246: a design change — its lines, their words, at most ten files, none still uploading.
    if (state.ask === 'DESIGN') return designProblem(rules.read, state.draft, { uploaded: goingUploadsOf(designUploads.held), uploading: uploading(designUploads.held) })
    return askProblem(state.ask, rules.read, state.draft, today)
  }
  // ---- F-SA-246: a design change's body (the uploads as they are now: a clean one of ours goes, one held for the scan stays on the order)
  const designBody = (draft: AskDraft) => designBodyOf(rules.read ?? { lines: [] }, draft, sentUploadsOf(designUploads.current()))
  const askBody = (state: AskState): AskBody | null =>
    !rules.read ? null : state.ask === 'DESIGN' ? designBody(state.draft) : askBodyOf(state.ask, rules.read, state.draft)
  // What the ask in the open window means, read while it is filled in: it stands under the form, and the one button sends.
  const typedAsk = ((): AskBody | null => {
    if (dialog?.kind === 'ask') return askOwnHeld({ ...dialog, busy: false }) === null ? askBody(dialog) : null
    if (dialog?.kind === 'cancel') return rules.read && cancelHeld(rules.read, dialog.draft, { ...facts, busy: false }) === null ? cancelBodyOf(rules.read, dialog.draft) : null
    return null
  })()
  const meaning = useLiveImpact({
    body: typedAsk,
    read: (body, signal) =>
      fetchImpact(api, id, body, signal).then((read) =>
        impactViewOf(body.kind, read.impact, { seesPrices, fee: read.cancelFee?.totalFee ?? null, money: (minor) => words.money(minor, read.cancelFee?.currency ?? record?.order.currency ?? null), sizesAsked: false }),
      ),
    // A no to the ask itself (closed, held) is said in the window and the rules are read again; anything else: what it means could not be read.
    // F-SA-246: a design change's file the order does not hold as theirs ("File not found.", 404) is said too, the files read again.
    refused: (error) => {
      const design = typedAsk?.kind === 'DESIGN' ? designAskRefusal(error) : null
      const refusal = design ?? productionAskRefusal(error)
      if (design?.files) void loadDesignFiles()
      if (refusal.reread) void loadRules()
      return isApiError(error) && (error.kind === 'conflict' || error.kind === 'invalid' || design?.files === true) ? refusal.key : null
    },
  })
  const askNextHeld = (state: AskState): string | null => askOwnHeld(state) ?? impactHeld(meaning.impact)
  const cancelNextHeld = (state: CancelState): { key: string; field: 'scope' | 'reason' | 'note' | null } | null => {
    const own = cancelHeld(rules.read, state.draft, { ...facts, busy: state.busy })
    const impact = own ? null : impactHeld(meaning.impact)
    return own ?? (impact ? { key: impact, field: null } : null)
  }
  /** The ask goes; a refusal is said over the form, which stays as typed. */
  const postAsk = (kind: AskKind, body: AskBody) => {
    setDialog((current) => (current?.kind === 'ask' ? { ...current, busy: true, problem: null } : current))
    askRequest(api, id, body, keyFor(body))
      .then(({ request }) => {
        if (kind === 'DESIGN') designUploads.clear()
        sent(request)
      })
      .catch((error: unknown) => {
        const design = kind === 'DESIGN' ? designAskRefusal(error) : null
        const refusal = design ?? productionAskRefusal(error)
        setDialog((current) => (current?.kind === 'ask' ? { ...current, busy: false, problem: refusal.key } : current))
        if (design?.files) void loadDesignFiles()
        if (refusal.reread) readAsks()
      })
  }
  /** "Ask the factory": one page, one press. */
  const sendAsk = async () => {
    if (dialog?.kind !== 'ask' || dialog.busy || askNextHeld(dialog)) return
    if (dialog.ask === 'DESIGN') {
      setDialog({ ...dialog, busy: true, problem: null })
      // The files of the device go up now, not before: one taken off again was never stored.
      if (!(await designUploads.goUp())) return setDialog((current) => (current?.kind === 'ask' ? { ...current, busy: false } : current))
      await loadDesignFiles()
    }
    const body = askBody(dialog)
    if (body) postAsk(dialog.ask, body)
  }
  const openReconfirm = async () => {
    const requestId = revision.page?.request.id
    if (!requestId) return
    writeKey.current = null
    setDialog({ kind: 'reconfirm', state: 'loading', page: revision.page, decision: null, comment: '', busy: false, problem: null, done: null })
    try {
      const page = await fetchApproval(api, requestId)
      setDialog((current) => (current?.kind === 'reconfirm' ? { ...current, state: 'ready', page } : current))
    } catch {
      setDialog((current) => (current?.kind === 'reconfirm' ? { ...current, state: 'error' } : current))
    }
  }
  const openPay = (depositId: string) => {
    const methods = openItems?.card.methods ?? []
    writeKey.current = null
    setDialog({ kind: 'pay', depositId, method: methods[0] ?? null, phase: 'idle', secret: null, intent: null, problem: null })
  }

  const pageT = usePageWords()
  const { doneWithUndo } = useUndo()
  const { toast } = useToast()
  const readAsks = () => {
    void loadRequests()
    void loadRules()
  }
  /**
   * An ask went: said at the foot of the page, and it can be taken back at once (later: "Take it back" on the card). One that took the
   * place of a change that waited is only said: its take-back would take back both.
   */
  const asked = ({ request, made }: { readonly request: ChangeRequest | null; readonly made: readonly { readonly id: string; readonly version: number }[] }) => {
    if (request?.addsToId) toast(pageT('askFactory.asked'), 'success')
    else
      doneWithUndo({
        message: pageT('askFactory.asked'),
        undone: pageT('askFactory.undone'),
        undo: async () => {
          if (request) await withdrawRequest(api, id, request.id, request.version)
          for (const row of made) await withdrawLineAsk(api, id, row)
        },
        onAnswer: () => {
          readAsks()
          void load()
        },
      })
    readAsks()
    void load()
    frame.refreshTasks()
  }
  const sent = (request: ChangeRequest) => {
    setDialog(null)
    writeKey.current = null
    asked({ request, made: [] })
  }

  const postCancel = (body: AskBody) => {
    setDialog((current) => (current?.kind === 'cancel' ? { ...current, busy: true, problem: null } : current))
    askRequest(api, id, body, keyFor(body))
      .then(({ request }) => sent(request))
      .catch((error: unknown) => {
        const refusal = askRefusal(error)
        setDialog((current) => (current?.kind === 'cancel' ? { ...current, busy: false, problem: refusal.key } : current))
        if (refusal.reread) void loadRules()
      })
  }
  /** "Ask to cancel": one page, one press. What is missing is said in its field. */
  const sendCancel = () => {
    if (dialog?.kind !== 'cancel' || !rules.read || dialog.busy) return
    if (cancelHeld(rules.read, dialog.draft, facts)) return setDialog({ ...dialog, draft: { ...dialog.draft, tried: true } })
    if (!cancelNextHeld(dialog)) postCancel(cancelBodyOf(rules.read, dialog.draft))
  }

  const withdraw = (request: ChangeRequest) => {
    withdrawRequest(api, id, request.id, request.version)
      .then(() => {
        setNotice({ tone: 'info', key: 'notice.withdrawn' })
        void loadRequests()
        void loadRules()
      })
      .catch((error: unknown) => setNotice({ tone: 'danger', key: askRefusal(error).key }))
  }

  const sign = (name: string) => {
    if (dialog?.kind !== 'reconfirm' || !dialog.page || dialog.busy) return
    const problem = reconfirmProblem(dialog.decision, dialog.comment)
    if (problem) return setDialog({ ...dialog, problem })
    const body = { decision: dialog.decision!, answer: dialog.comment.trim() || null, typedName: name.trim(), version: dialog.page.request.version, files: dialog.page.files.map((file) => file.id) }
    setDialog({ ...dialog, busy: true, problem: null })
    answerApproval(api, dialog.page.request.id, body, keyFor(body))
      .then((page) => {
        setDialog((current) => (current?.kind === 'reconfirm' ? { ...current, busy: false, page, done: { decision: body.decision, name: body.typedName, at: page.request.answer?.at ?? new Date().toISOString() } } : current))
        writeKey.current = null
        frame.refreshTasks()
        void load()
      })
      .catch((error: unknown) => {
        const key = !isApiError(error)
          ? 'problem.internal'
          : error.kind === 'invalid' && error.issues.some((issue) => /typedName/.test(issuePath(issue)))
            ? 'reconfirm.problem.name'
            : error.kind === 'conflict'
              ? 'reconfirm.problem.changed'
              : error.kind === 'forbidden'
                ? 'problem.forbidden'
                : askRefusal(error).key
        setDialog((current) => (current?.kind === 'reconfirm' ? { ...current, busy: false, problem: key } : current))
      })
  }

  // ---- owr-s1-p2 (FINISH PORTAL H9): "Ask the factory designer" — one press, never twice at once; the server's refusal in its words.
  const designerAsking = useRef(false)
  const helpDesigner = (orderId: string) => {
    if (designerAsking.current) return
    designerAsking.current = true
    askDesignerHelp(api, { kind: 'order', id: orderId })
      .then(() => {
        setNotice({ tone: 'success', key: 'designHelp.done' })
        void load()
      })
      .catch((error: unknown) => setNotice(isApiError(error) && error.kind === 'conflict' && error.message ? { tone: 'warning', key: 'held.verdict', params: { words: error.message } } : { tone: 'danger', key: askRefusal(error).key }))
      .finally(() => {
        designerAsking.current = false
      })
  }
  // ---- end owr-s1-p2
  // The deposit: start at the provider, the FAKE provider's fields, then the page asks until the provider decided.
  const polling = useRef<ReturnType<typeof setTimeout> | null>(null)
  useEffect(() => () => (polling.current ? clearTimeout(polling.current) : undefined), [])
  const poll = useCallback(
    (intentId: string) => {
      if (polling.current) clearTimeout(polling.current)
      polling.current = setTimeout(async () => {
        try {
          const intent = await fetchIntent(api, intentId)
          let keep = true
          setDialog((current) => {
            if (current?.kind !== 'pay' || current.intent?.id !== intentId) {
              keep = false
              return current
            }
            return { ...current, intent }
          })
          if (isFinal(intent)) {
            if (intent.status === 'SUCCEEDED') {
              void load()
              void loadOpenItems()
            }
          } else if (keep) poll(intentId)
        } catch {
          poll(intentId)
        }
      }, POLL_MS)
    },
    [api, load, loadOpenItems],
  )

  const startPay = () => {
    if (dialog?.kind !== 'pay' || !dialog.method) return
    const body = { depositRequestId: dialog.depositId, method: dialog.method }
    setDialog({ ...dialog, phase: 'starting', problem: null, intent: null })
    startDepositPayment(api, body.depositRequestId, body.method, keyFor(body))
      .then((started) => {
        setDialog((current) => (current?.kind === 'pay' ? { ...current, phase: 'ready', secret: started.provider?.clientSecret ?? null, intent: started.intent } : current))
        if (started.intent.status === 'WAITING' && !started.provider) poll(started.intent.id)
      })
      .catch((error: unknown) => {
        const code = isApiError(error) ? error.issues.map((issue) => issuePath(issue).split(/[/.]/).pop() ?? '').find((last) => /^[A-Z_]+$/.test(last)) : null
        setDialog((current) => (current?.kind === 'pay' ? { ...current, phase: 'idle', problem: code ? `pay.problem.${code}` : askRefusal(error).key } : current))
      })
  }

  const scenario = (which: FakeScenario) => {
    if (dialog?.kind !== 'pay' || !dialog.secret || !dialog.intent) return
    const intentId = dialog.intent.id
    setDialog({ ...dialog, phase: 'paying' })
    confirmFake(api, dialog.secret, which)
      .then((answer) => {
        // 3-D Secure asked: the provider's window would open; its fields stay to approve or fail it.
        if (answer.state === 'requires_action') setDialog((current) => (current?.kind === 'pay' ? { ...current, phase: 'ready' } : current))
        poll(intentId)
      })
      .catch((error: unknown) => setDialog((current) => (current?.kind === 'pay' ? { ...current, phase: 'ready', problem: askRefusal(error).key } : current)))
  }

  const download = (file: { fileId: string; name: string }) => {
    openDocument(api, file.fileId, 'download')
      .then((link) => readFromStore({ method: 'GET', url: link.url, headers: link.headers, expiresAt: link.expiresAt }))
      .then((bytes) => saveBytes(file.name, bytes))
      .catch((error: unknown) => setNotice({ tone: 'danger', key: isApiError(error) && error.kind === 'conflict' ? 'docs.withdrawn' : 'docs.downloadFailed' }))
  }

  const previewFile = (file: { fileId: string; title: string }) => {
    setDialog({ kind: 'preview', fileId: file.fileId, title: file.title, state: 'loading', bytes: null })
    openDocument(api, file.fileId, 'preview')
      .then((link) => readFromStore({ method: 'GET', url: link.url, headers: link.headers, expiresAt: link.expiresAt }))
      .then((bytes) => setDialog((current) => (current?.kind === 'preview' && current.fileId === file.fileId ? { ...current, state: 'ready', bytes } : current)))
      .catch(() => setDialog((current) => (current?.kind === 'preview' && current.fileId === file.fileId ? { ...current, state: 'error' } : current)))
  }

  // ---- F-PR-12c: "Open the report" — the inspection's PDF read once from its own route, in the viewer; a download saves those bytes
  // under our own name (the server's names our series). Not issued, or no longer one of its own: said in words, no Try again.
  const openReport = (report: { inspectionId: string; title: string; fileName: string }) => {
    setDialog({ kind: 'report', ...report, state: 'loading', bytes: null, problem: null })
    fetchQualityReport(api, id, report.inspectionId)
      .then((bytes) => setDialog((current) => (current?.kind === 'report' && current.inspectionId === report.inspectionId ? { ...current, state: 'ready', bytes } : current)))
      .catch((error: unknown) => {
        const problem = isApiError(error) && error.kind === 'not_found' ? 'production.quality.finals.reportMissing' : null
        setDialog((current) => (current?.kind === 'report' && current.inspectionId === report.inspectionId ? { ...current, state: 'error', problem } : current))
      })
  }

  // A shared photo full size: its bytes read once through the files route, shown as an object URL (forgotten on close and on leaving).
  const photoUrls = useRef<string[]>([])
  const forgetPhotos = () => {
    for (const url of photoUrls.current) URL.revokeObjectURL(url)
    photoUrls.current = []
  }
  useEffect(() => forgetPhotos, [])
  const showPhoto = (photos: readonly QualityPhoto[], index: number) => {
    const photo = photos[index]
    if (!photo) return
    setDialog({ kind: 'photo', photos, index, state: 'loading', src: null, problem: null })
    qualityPhotoBytes(api, photo.id)
      .then((bytes) => {
        const src = URL.createObjectURL(new Blob([bytes as BlobPart], { type: photo.contentType }))
        photoUrls.current.push(src)
        setDialog((current) => (current?.kind === 'photo' && current.photos[current.index]?.id === photo.id ? { ...current, state: 'ready', src } : current))
      })
      .catch((error: unknown) => {
        // No longer shared with it (or never its own): said, no Try again.
        const problem = isApiError(error) && (error.kind === 'not_found' || error.kind === 'forbidden') ? 'production.quality.photos.gone' : null
        setDialog((current) => (current?.kind === 'photo' && current.photos[current.index]?.id === photo.id ? { ...current, state: 'error', problem } : current))
      })
  }
  // ---- end F-PR-12c

  // FR-3 (R1 found 1): a copy the browser refuses (or no clipboard) says so, with the number itself — before, nothing was said.
  const copy = (text: string) => {
    void tryCopy(text, browserClipboard()).then((outcome) => {
      if (outcome === 'notCopied') {
        setNotice({ tone: 'warning', key: 'shipments.copyNotCopied', params: { number: text } })
        return
      }
      setCopied(text)
      setTimeout(() => setCopied((current) => (current === text ? null : current)), 2000)
    })
  }

  // B-W2b-170: "Copy tracking link" — a new link to the shipment's branded tracking page (its address in this answer only).
  // N22 (session 6): the brand's Admin hides the addresses from this person: a tracking link shows where the goods go.
  const linkHeld = preview ? t('shipments.copyLinkPreview') : record && isHiddenAddress(record.order.shipTo) ? t('shipments.copyLinkHidden') : offline ? t('held.offline') : null
  // FR-3 (R1 CUS-08 + found 2): making the link and copying it are two steps. Only a link NOT made says "not made"; a link made but not
  // copied (the browser refused, or no clipboard) is shown in the notice, so no second link has to be made.
  const copyTrackingLink = (shipmentId: string) => {
    if (linkHeld) return
    makeTrackingLink(api, id, shipmentId, newIdempotencyKey())
      .then((made) => {
        if (!made.url) throw new Error('no link')
        const url = made.url
        void tryCopy(url, browserClipboard()).then((outcome) => {
          if (outcome === 'notCopied') {
            setNotice({ tone: 'warning', key: 'shipments.copyLinkNotCopied', params: { url } })
            return
          }
          setCopied(`link:${shipmentId}`)
          setTimeout(() => setCopied((current) => (current === `link:${shipmentId}` ? null : current)), 2000)
        })
      })
      .catch((error: unknown) => setNotice({ tone: 'danger', key: isApiError(error) && error.kind === 'conflict' ? 'shipments.copyLinkTooMany' : isApiError(error) && error.kind === 'forbidden' ? 'shipments.copyLinkHidden' : 'shipments.copyLinkFailed' }))
  }

  useLater(lines.bring)
  // ── the Lines tab's own (Session 2 PR 4): lines/PortalLines.tsx ────────────────────────────────────────────────────────
  const claimT = useClaimWords() // owr-s2-33 (W-14f): the ONE claim window's words
  // owr-s2-31 (look M-40; P/rec.js waitingOf): the frame's open tasks of THIS order (its own link, or its own number in the label) — one row
  // each in Asks & changes, in place of the generic "We are waiting for you on this order".
  const orderTasks = useMemo(() => (record ? orderTasksOf(frameTasks.model.groups, { id: record.order.id, seq: record.order.yourNumber?.seq ?? null }, locale) : []), [record, frameTasks.model.groups, locale])
  const ownPort = useMemo(() => ownColumnsPort(api, 'portal'), [api])
  usePortalUnsaved('order-line-asks', { dirty: notAsked > 0, what: pageT('lines.unsaved', { count: notAsked }) })
  // owb-po-lm3 (design: "Add a column…" in the Lines answer): the order's own columns, in the ONE window (lib/order-lines).
  const [ownWin, setOwnWin] = useState<{ columns: OwnColumn[] | null; busy: boolean; refused: string | null } | null>(null)
  const mayColumns = !preview && (can('portal.orderDrafts.edit') || can('portal.orderRequests.manage'))
  const ownHeld = offline ? t('held.offline') : null
  const readColumns = () =>
    ownPort
      .list()
      .then((columns) => setOwnWin((now) => (now ? { ...now, columns } : now)))
      .catch(() => setOwnWin((now) => (now ? { ...now, columns: [], refused: pageT('look.columnsFailed') } : now)))
  const openColumns = () => {
    setOwnWin({ columns: null, busy: false, refused: null })
    void readColumns()
  }
  const applyColumns = (columnIds: string[], dropValues: boolean) => {
    setOwnWin((now) => (now ? { ...now, busy: true, refused: null } : now))
    ownPort
      .useOnOrder(id, { columnIds, dropValues })
      .then(() => {
        setOwnWin(null)
        void load()
      })
      .catch(() => setOwnWin((now) => (now ? { ...now, busy: false, refused: pageT('look.columnsFailed') } : now)))
  }
  const createColumn = (input: { name: string; kind: OwnColumnKind; choices: string[] }) => {
    setOwnWin((now) => (now ? { ...now, busy: true, refused: null } : now))
    ownPort
      .create({ name: input.name, kind: input.kind, ...(input.choices.length > 0 ? { choices: input.choices } : {}) })
      .then((column) => applyColumns([...(record?.ownColumns?.used ?? []).map((entry) => entry.id), column.id], false))
      .catch(() => setOwnWin((now) => (now ? { ...now, busy: false, refused: pageT('look.columnsFailed') } : now)))
  }
  const closeColumn = (column: OwnColumn) => {
    setOwnWin((now) => (now ? { ...now, busy: true, refused: null } : now))
    ownPort
      .close(column.id, column.version)
      .then(() => readColumns().then(() => setOwnWin((now) => (now ? { ...now, busy: false } : now))))
      .catch(() => setOwnWin((now) => (now ? { ...now, busy: false, refused: pageT('look.columnsFailed') } : now)))
  }

  // ── owb-po6.2: the money read (price grain) and "I paid: tell the factory…" ───────────────────────────────────────────
  const [money, setMoney] = useState<NonNullable<OrderRecordViewModel['money']>>({ state: 'loading', read: null })
  const loadMoney = useCallback(async () => {
    try {
      setMoney({ state: 'ready', read: await fetchMoney(api, id) })
    } catch (error) {
      // Not built yet, or not this person's (no price grain): the round-1 cards, no problem said.
      setMoney((current) => (isApiError(error) && (error.kind === 'not_found' || error.kind === 'forbidden') ? { state: 'hidden', read: null } : { state: 'error', read: current.read }))
    }
  }, [api, id])
  const seesMoney = record?.seesPrices === true
  useEffect(() => {
    // owr-s1-p3 (FINISH PORTAL H5): the Overview's "Asks & changes" reads it too (the rest of the payment, the payment you told us about).
    if ((tab === 'money' || tab === 'overview') && seesMoney) void loadMoney()
  }, [tab, seesMoney, loadMoney])
  const [noticeWindow, setNoticeWindow] = useState<NoticeWindowModel | null>(null)
  /** "I paid" went: said with its Undo, which takes it back while the factory did not answer. */
  const paidSaid = (noticeId: string) => {
    doneWithUndo({ message: pageT('money.toldSaid'), undone: pageT('money.backSaid'), undo: async (key) => void (await takePaidBack(api, [noticeId], key)), onAnswer: () => void loadMoney() })
    void loadMoney()
  }
  const telling = useRef(false)
  /** The step that is due, paid whole today: one press. */
  const tellStep = (stepId: string) => {
    const step = money.read?.plan.find((entry) => entry.id === stepId)
    if (!step || telling.current) return
    telling.current = true
    const body = noticeBodyOf({ amount: (stepOpen(step) / 100).toFixed(2), paidOn: payDay, method: pageT('money.how.BANK'), note: '' }, step.id)
    sendPaymentNotice(api, id, body, keyFor(body))
      .then((notice) => paidSaid(notice.id))
      .catch(() => {
        setNotice({ tone: 'danger', key: 'money.notSent' })
        void loadMoney()
      })
      .finally(() => {
        telling.current = false
        writeKey.current = null
      })
  }
  const takeNoticeBack = (noticeId: string) =>
    void takePaidBack(api, [noticeId]).then(
      () => {
        toast(pageT('money.backSaid'), 'success')
        void loadMoney()
      },
      (error: unknown) => {
        toast(isApiError(error) && error.message ? error.message : t('money.notSent'), 'danger')
        void loadMoney()
      },
    )
  const copyText = async (text: string) => {
    const outcome = await tryCopy(text, browserClipboard())
    toast(pageT(outcome === 'copied' ? 'money.copied' : 'money.notCopied'), outcome === 'copied' ? 'success' : 'danger')
  }
  /** Another amount, another day or another way: the window. */
  const openNotice = (stepId: string) => {
    const step = money.read?.plan.find((entry) => entry.id === stepId) ?? null
    setNoticeWindow({ step, mode: 'part', draft: { amount: '', paidOn: payDay, method: pageT('money.how.BANK'), note: '' }, problem: null, tried: false, busy: false, failed: null })
  }
  const sendNotice = () => {
    const open = noticeWindow
    if (!open || open.busy) return
    const problem = noticeProblem(open.draft, open.step, payDay)
    if (problem) return setNoticeWindow({ ...open, problem, tried: true })
    setNoticeWindow({ ...open, busy: true, failed: null })
    // owr-s2-17 (look M-53): the design's window sends the notice alone (no proof file).
    const body = noticeBodyOf(open.draft, open.step?.id ?? null)
    sendPaymentNotice(api, id, body, keyFor(body))
      .then((notice) => {
        setNoticeWindow(null)
        paidSaid(notice.id)
      })
      .catch(() => setNoticeWindow((current) => (current ? { ...current, busy: false, failed: pageT('money.sendFailed') } : current)))
  }

  // ── owb-po6.3: the shipping label (S3's warehouse way) and "Report a complaint or a return…" ───────────────────────────
  const [labelBusy, setLabelBusy] = useState<string | null>(null)
  const labelHeld = preview ? t('held.preview') : offline ? t('held.offline') : !can('portal.upload') || !can('portal.comment') ? pageT('warehouse.mayUpload') : null
  const sendLabel = async (shipmentId: string, file: File) => {
    if (labelHeld || labelBusy) return
    setLabelBusy(shipmentId)
    try {
      const bytes = await file.arrayBuffer()
      const contentType = file.type || 'application/pdf'
      const { file: announced, upload: target } = await announceShipmentFile(api, shipmentId, { originalName: file.name, contentType, sizeBytes: file.size, sha256: await sha256Hex(bytes) })
      await putToStore(target, new Blob([bytes], { type: contentType }))
      const done = await completeShipmentFile(api, shipmentId, announced.id)
      const version = shipments.read?.shipments.find((entry) => entry.id === shipmentId)?.version
      await sendShipmentLabel(api, id, shipmentId, { fileId: done.id, ...(version !== undefined ? { version } : {}) })
      setNotice({ tone: 'success', key: 'shipments.labelSent' })
      void loadShipments()
    } catch {
      setNotice({ tone: 'danger', key: 'shipments.labelFailed' })
    } finally {
      setLabelBusy(null)
    }
  }
  // ── the boxes received one by one (lib/box-receipt; the right and what can be done now come with each shipment) ──────────────
  const boxActs = useBoxActs({
    api,
    door: 'portal',
    onBoxes: (boxes) => {
      setShipments((current) => (current.read ? { ...current, read: { ...current.read, shipments: current.read.shipments.map((entry) => (entry.id === boxes.shipmentId ? { ...entry, boxes } : entry)) } } : current))
      // The last box delivered the shipment: its place, the figures above it and the order read again.
      void loadShipments()
      void load()
    },
    onRefused: () => void loadShipments(),
  })
  // ── owr-s2-6 (P7; P/ship.js claimModal): "Report a complaint or a return" — the order's own window (it was a link to the Returns
  // page), on the same commands (POST /portal/complaints, POST /portal/returns); the same door's rule (the returns' reading right).
  const claimDoor = can('portal.returns.view') && pageBuilt('returns')
  type ClaimState = { kind: ClaimKind; pieceKey: string; reasonCode: string; text: string; busy: boolean; failed: string | null; read: Part<ReturnableRead> }
  const [claim, setClaim] = useState<ClaimState | null>(null)
  const claimPhotos = useClaimPhotos()
  const loadClaimPieces = () => {
    setClaim((now) => (now ? { ...now, read: { state: 'loading', read: now.read.read } } : now))
    fetchReturnable(api, id)
      .then((read) => setClaim((now) => (now ? { ...now, read: { state: 'ready', read } } : now)))
      .catch(() => setClaim((now) => (now ? { ...now, read: { state: 'error', read: now.read.read } } : now)))
  }
  const openClaim = () => {
    writeKey.current = null
    claimPhotos.clear()
    setClaim({ kind: 'COMPLAINT', pieceKey: '', reasonCode: '', text: '', busy: false, failed: null, read: { state: 'loading', read: null } })
    loadClaimPieces()
  }
  /** The pieces of THIS order a complaint may name (received) or a return may send back (still returnable). */
  const claimPiecesOf = (state: ClaimState): ReturnableItem[] =>
    (state.read.read?.items ?? []).filter((item) => (item.order === null || item.order.id === id) && (state.kind === 'RETURN' ? item.canReturn > 0 : item.received > 0))
  /** The piece chosen: the only one, or the one picked. */
  const claimPieceOf = (state: ClaimState): ReturnableItem | null => {
    const rows = claimPiecesOf(state)
    return rows.length === 1 ? rows[0]! : (rows.find((item) => item.key === state.pieceKey) ?? null)
  }
  const claimHeld = (state: ClaimState): string | null => {
    if (preview) return t('held.preview')
    if (!can('portal.returns.request')) return pageT('claim.held.mayRequest')
    if (offline) return t('held.offline')
    if (state.busy) return t('held.busy')
    if (state.read.state !== 'ready') return pageT('claim.held.reading')
    if (claimPiecesOf(state).length === 0) return pageT('claim.held.nothing')
    return null
  }
  // owr-s2-17 (look C-P7; P/ship.js claimModal: "Tell the factory" is a filled button at once): what is still to fill is said on the
  // press (the window's line), never a pale button.
  // owr-s2-fl2 (full list row 11, the Owner's yes 2026-12-02; P/ship.js:193 "What is wrong? Say which piece." — no piece list): a
  // COMPLAINT needs no piece — with none it names its order (the server checks it is the customer's own); the office already asks the
  // piece for a return only (claim/model.ts:91). A RETURN keeps its piece and its reason (its line drives the credit, the dock, the report).
  const claimMissing = (state: ClaimState): string | null => {
    if (state.kind === 'RETURN' && !claimPieceOf(state)) return pageT('claim.held.piece')
    if (state.kind === 'RETURN' && !state.reasonCode) return pageT('claim.held.reason')
    if (!state.text.trim()) return pageT('claim.held.text')
    return null
  }
  const sendClaim = () => {
    if (!claim || claimHeld(claim)) return
    const missing = claimMissing(claim)
    if (missing) {
      setClaim({ ...claim, failed: missing })
      return
    }
    const item = claimPieceOf(claim)
    const words = claim.text.trim()
    let written: Promise<{ readonly id: string }>
    const type = claim.kind
    if (claim.kind === 'COMPLAINT') {
      if (!record) return
      setClaim({ ...claim, busy: true, failed: null })
      // owr-s2-fl2 row 11: the piece when one is named, else the order itself
      const body: ComplaintBody = { description: words, ...(item ? { salesOrderLineId: item.salesOrderLineId, size: item.size } : { salesOrderId: record.order.id }) }
      written = reportComplaint(api, body, keyFor(body))
    } else {
      if (!item) return
      setClaim({ ...claim, busy: true, failed: null })
      const body: ReturnRequestBody = { lines: [{ invoiceLineId: item.invoiceLineId, salesOrderLineId: item.salesOrderLineId, size: item.size, quantity: 1, reasonCode: claim.reasonCode, reasonNote: words }] }
      written = requestReturn(api, body, keyFor(body))
    }
    written
      .then(async (made) => {
        writeKey.current = null
        // The photos go to the case that is there now; one that does not go never takes it back.
        const missing = await claimPhotos.send(api, type, made.id)
        setClaim(null)
        setNotice(missing > 0 ? { tone: 'warning', key: 'notice.claimPhotosMissing' } : { tone: 'success', key: 'notice.claimSent' })
        void loadShipments()
      })
      .catch((error: unknown) => setClaim((now) => (now ? { ...now, busy: false, failed: pageT(isApiError(error) && (error.kind === 'invalid' || error.kind === 'conflict') ? 'claim.refused' : 'claim.failed') } : now)))
  }
  const claimModel: ClaimWindowModel | null =
    claim && record
      ? {
          open: true,
          title: orderTitleOf(record.order, locale, t), // owr-s2-36 step 2: "<number> · <subject>", else "· New order" (P/rec.js:80)
          kind: claim.kind,
          pieces: { state: claim.read.state, rows: claimPiecesOf(claim).map((item) => ({ key: item.key, words: [item.description, item.size ? claimT('size', { size: item.size }) : null].filter(Boolean).join(' · ') })) },
          pieceKey: claimPieceOf(claim)?.key ?? '',
          reasons: (claim.read.read?.reasons ?? []).map((reason) => ({ code: reason.code, words: reason.words[locale] })),
          reasonCode: claim.reasonCode,
          text: claim.text,
          photos: mayUpload && claim.read.read?.mayUpload !== false ? (
            <PhotoAdd
              model={{ held: claimPhotos.held, leftOut: claimPhotos.leftOut, closed: frame.me.filesOpen === false ? true : null, heldReason: preview ? t('held.preview') : offline ? t('held.offline') : claim.busy ? t('held.busy') : null }}
              onAdd={claimPhotos.add}
              onRemove={claimPhotos.remove}
            />
          ) : null,
          held: claimHeld(claim),
          busy: claim.busy,
          failed: claim.failed,
        }
      : null

  // ── owb-po5: the picture of the order and All changes ───────────────────────────────────────────────────────────────
  const [pictureOpen, setPictureOpen] = useState(false)
  const [changesOpen, setChangesOpen] = useState(false)
  const [askChangeOpen, setAskChangeOpen] = useState(false) // owr-s2-17 (look S2-6): the band's "Ask for a change" window
  const pictures = useMemo(() => pictureReader(api), [api])
  const changeLog = useMemo(() => orderLogReader(api, orderLogPath('portal', 'order', id)), [api, id])
  const mayPicture = can('portal.orderDrafts.edit') && !preview && record !== null && record.order.status !== 'CANCELLED' && record.order.status !== 'DELIVERED'
  // owr-s2-11 (walk 109; P/oplus.js coverModal): a picture from the computer or phone — uploaded as a file of the order (portal.upload +
  // portal.comment, as the proof of payment), then the window uses it at once.
  const mayUploadPicture = !preview && !offline && can('portal.upload') && can('portal.comment')
  const uploadPicture = async (file: File): Promise<PictureChoice> => {
    const bytes = await file.arrayBuffer()
    const contentType = file.type || 'application/octet-stream'
    const { file: announced, upload: target } = await announceOrderFile(api, id, { originalName: file.name, contentType, sizeBytes: file.size, sha256: await sha256Hex(bytes) })
    await putToStore(target, new Blob([bytes], { type: contentType }))
    const done = await completeOrderFile(api, id, announced.id)
    orderFiles.reload()
    return { fileId: done.id, name: file.name, kind: pictureKindOf({ type: contentType, name: file.name }), small: null }
  }

  // ── N14 · N15 · N32 (owner round 2026-12-17, Session 3 PR 2): the message card, the mark, "Things that wait" and its doors ──────────
  const openChat = () => (record ? frame.ask({ type: 'SalesOrder', id: record.order.id, label: orderNameOf(record.order, locale, t) }) : undefined)
  // A question from the floor: the chat opens at that message (the panel's jump, as a notice's door does).
  const openChatAt = (messageId: string) => {
    if (!record) return
    askJump({ type: 'SalesOrder', id: record.order.id, messageId })
    openChat()
  }
  const acceptId = revision.page?.request.id ?? null
  // Every yes of this person on this order: the same window as on Home and in the list, answered here, with its seconds to take it back.
  const work = useWork(api, { board: seesProduction, approvals: readsApprovals, order: id })
  const answerWords = useAnswerWords()
  const answers = useAnswers({
    held: preview ? t('held.preview') : offline ? t('held.offline') : null,
    onChanged: () => {
      void load()
      void work.reload()
      frame.refreshTasks()
    },
  })
  const yesAsks = useMemo(() => asksOf(work.approvals, locale).filter((ask) => ask.order?.id === id), [work.approvals, locale, id])
  const colleagueAsks = useMemo(() => colleagueAsksOf(work.approvals, locale).filter((ask) => ask.order?.id === id), [work.approvals, locale, id])
  const changedAsks = useMemo(() => changedAsksOf(work.approvals, locale).filter((ask) => ask.order?.id === id), [work.approvals, locale, id])
  const yesTo = (approvalId: string | null | undefined): (() => void) | null => {
    const ask = yesAsks.find((one) => one.id === approvalId)
    return ask ? () => openYes([ask]) : null
  }
  // A press before the list of what waits is there opens the same window a moment later, never the older one without a way back.
  const readYesAsks = async () => {
    const items = await work.waiting()
    return items && asksOf(items, locale).filter((ask) => ask.order?.id === id)
  }
  const readingAsks = useRef<object | null>(null)
  // What a press is still reading: its button says "Reading…", and the window it was pressed in stays until the answer is there. Closed before that,
  // the press is over too: nothing opens by itself later.
  const [readingAsk, setReadingAsk] = useState<ReadingAsk | null>(null)
  const shutWindows = useRef<() => void>(() => undefined)
  const stopReading = () => {
    readingAsks.current = null
    setReadingAsk(null)
  }
  const notReadGoes = () => setNotice((now) => (now && NOT_READ.has(now.key) ? null : now))
  /** The ONE way into the window of every yes: a press that still reads is over, and "could not be read" goes: here it is. */
  const openYes = (asks: Parameters<typeof answers.open>[0]) => {
    stopReading()
    notReadGoes()
    answers.open(asks)
  }
  const doorOf = (what: ReadingAsk['what'], askId: string | null | undefined): YesDoor => ({
    known: yesAsks,
    read: readYesAsks,
    mayRead: readsApprovals,
    reading: readingAsks,
    open: openYes,
    worked: notReadGoes,
    onReading: (reading) => setReadingAsk(reading && askId ? { id: askId, what } : null),
    settled: () => shutWindows.current(),
  })
  const designId = record?.order.designApproval?.requestId
  const openDesign = yesDoor(doorOf('design', designId), designId, design.open, () => setNotice({ tone: 'danger', key: 'designWindow.failed' }))
  const openAccept = yesDoor(doorOf('accept', acceptId), acceptId, () => void openReconfirm(), () => setNotice({ tone: 'danger', key: 'reconfirm.failed' }))
  // One yes for the looks (designs, samples, materials). A changed order, a price and a new date keep a row and a window of their own: what they
  // ask is read before the yes.
  const looks = yesAsks.filter((ask) => isLook(ask.kind))
  const together: YesTogether | null =
    looks.length > 1
      ? {
          ids: new Set(looks.map((ask) => ask.id)),
          words: answerWords.t(`strip.${nounOf(looks.map((ask) => ask.kind))}`, { count: looks.length }),
          under: answerWords.t('strip.waits'),
          act: answerWords.t('strip.lookAll', { count: looks.length }),
          onOpen: () => openYes(looks),
        }
      : null
  const page = usePortalOrderPage({
    kind: 'ORDER',
    id,
    facts: record,
    seen: true,
    search,
    doors: portalWaitDoorsOf({
      tab: (to, anchor) => (to === 'money' && !record?.seesPrices ? null : `${recordHref(frame.prefix, id, to)}${anchor ? `#${anchor}` : ''}`),
      waitingHref: `${frame.prefix}/waiting`,
      readsApprovals,
      yes: yesTo,
      design: { id: designId ?? null, open: openDesign },
      accept: acceptId && openAccept ? { id: acceptId, open: openAccept } : null,
      tasks: orderTasks,
      pay: (depositId) => (pay[depositId] && pay[depositId].held === null ? () => openPay(depositId) : null),
      chat: can('threads.read') ? openChat : null,
      message: can('threads.read') ? openChatAt : null,
      changes: () => setChangesOpen(true),
    }),
    chat: can('threads.read') ? openChat : null,
    together,
    colleagues: colleagueAsks.length + changedAsks.length > 0 ? <><ColleagueAsks asks={colleagueAsks} api={api} held={preview ? t('held.preview') : offline ? t('held.offline') : null} /><ChangedAsks asks={changedAsks} /></> : null,
    onAllChanges: () => setChangesOpen(true),
  })
  shutWindows.current = () => {
    setChangesOpen(false)
    page.waits.onClose()
  }
  const mt = useMessageWords()

  /** What waits for the customer: one thing opens itself, some approvals alone their one window; else the list of them. */
  const openWaits = () => {
    const mine = page.waits.rows?.forYou ?? []
    if (together && mine.every((row) => together.ids.has(row.door.id))) return together.onOpen()
    const act = mine.length === 1 ? waitActOf(page.waits.doors, mine[0]!) : null
    if (!act) return page.waits.onShow()
    if ('run' in act) act.run()
    else router.push(act.href)
  }

  // ── what can be done with this order: the same list as on its card and its row ──────────────────────────────────────────────────────────
  const orderActs = useOrderActs({
    read: work.board,
    nameOf: () => (record ? orderNameOf(record.order, locale, t) : ''),
    draftVersionOf: () => null,
    onChanged: () => {
      void load()
      void loadProduction()
      void loadRules()
      void work.reload()
    },
    onSend: () => undefined,
    onTakeBack: () => undefined,
  })
  const tActs = useT(ACTS_NS)
  const life = record ? lifeOfStatus(record.order.status).life : null
  /** The lines that a design can go on now. */
  const designLines = new Set(record ? designLinesOf(record.lines, lifeOf(record.order.status), record.order.designApproved === true).map((line) => line.id) : [])
  const target: ActTarget | null = record && life ? { id, kind: 'ORDER', life, row: work.board?.items.find((row) => row.id === id) ?? null } : null
  /** What is wrong: in work a problem the factory answers; once it left, a complaint with this order filled in. */
  const mayTell = record !== null && (mayAskChangeOf(record.order.status) ? reportFacts !== null : claimDoor)
  const tellWrong = () => (record && mayAskChangeOf(record.order.status) ? openProblem() : openClaim())
  const onAct = (act: ActId) => {
    if (!target) return
    if (act === 'WAIT') openAsk('HOLD')
    else if (act === 'GO_ON') openAsk('RESUME')
    else if (act === 'WRONG') tellWrong()
    else orderActs.run(act, target)
  }
  const acts = target ? orderActs.actsOf(target).filter((act) => act.id !== 'WRONG' || mayTell) : []
  const onDoor = (door: DoorId) => {
    setAskChangeOpen(false)
    if (door === 'LINE') return // a link: the lines of this order open
    if (door === 'WRONG') tellWrong()
    else if (door === 'CHAT') openChat()
    else if (door === 'DAY' || door === 'ADDRESS') wholeAsk.open(door)
    else if (door === 'CANCEL') openAsk('CANCEL')
    else openAsk(door)
  }
  const wholeAsk = useWholeAsk({
    api,
    orderId: id,
    number: record?.order.yourNumber?.words[locale] ?? record?.order.customerRef ?? '',
    rules,
    choices,
    lines: record?.lines ?? [],
    promise: record?.order.promiseDate ?? null,
    today,
    seesPrices,
    currency: record?.order.currency ?? null,
    onSent: sent,
    onBack: () => setAskChangeOpen(true),
    onReread: readAsks,
  })
  const openAskWindow = () => {
    setAskChangeOpen(true)
    if (mayAsk) {
      void loadRules()
      void loadRequests()
    }
  }
  const [takingBack, setTakingBack] = useState<string | null>(null)
  const takeAskBack = (requestId: string) => {
    const request = requests.items.find((item) => item.id === requestId)
    if (!request || takingBack) return
    setTakingBack(requestId)
    withdrawRequest(api, id, request.id, request.version)
      .catch((error: unknown) => setNotice({ tone: 'danger', key: askRefusal(error).key }))
      .finally(() => {
        setTakingBack(null)
        void loadRequests()
        void loadRules()
      })
  }
  // `?wrong=1` (a card's or a row's "Something is wrong…" on an order that left): the window opens once.
  const wrongAsked = search?.get('wrong') === '1'
  const wrongOpened = useRef(false)
  useEffect(() => {
    if (wrongOpened.current || !wrongAsked || !record || !mayTell || preview) return
    wrongOpened.current = true
    tellWrong()
  }, [wrongAsked, record, mayTell, preview])

  // ── the band ───────────────────────────────────────────────────────────────────────────────────────────────────────
  const ready = state === 'ready' && record
  usePortalBand(
    ready
      ? orderBandOf({
          words,
          record,
          prefix: frame.prefix,
          facts: {
            // pp-w1 (w1.2): the ONE "Ask for a change…" opens the Ask dialog (held: a preview, no right to ask, offline). owr-s2-6 (P2):
            // "Report a problem" is its last choice — so it opens too for a person who may report but not ask (that one choice).
            // owr-s2-17 (look S2-6; P/app.js `askchg`): it opens the design's window of three doors — "Ask a question" (the chat) is
            // every reader's, so only a preview or offline holds the button; a door that is not this person's says why inside.
            ask: { held: preview ? t('held.preview') : offline ? t('held.offline') : null },
            // owb-po-lm6d: Confirm again, Cancel, Pay and the confirmation are where the design shows them (Overview, Ask, Money, Files).
            // pp-w1 (w1.2): the Late chip from the order's production read — only for a person who sees production (PW-O02).
            // owb-po-lm3: no "Made from" (the prototype draws it nowhere — lead decision).
            production: bandProductionOf(production.read, seesProduction),
            today: todayIn(),
          },
          ...(mayAsk || mayTell || preview ? { onAsk: openAskWindow } : {}),
          ...(mayTell ? { onWrong: tellWrong } : {}),
          ...(acts.some((act) => act.id === 'AGAIN') ? { onAgain: () => onAct('AGAIN') } : {}),
          // owb-po5.1: the picture button — the window for who may change it (portal.orderDrafts.edit: ONE right for every portal
          // picture route), a plain picture for anyone else; never in a preview or on a closed order.
          picture: { onOpen: mayPicture ? () => setPictureOpen(true) : null },
          lead: <WaitsButton waits={page.waits.rows} side="portal" other={null} onOpen={openWaits} reading={readingAsk !== null} />,
          more: [
            // On a phone what waits for the customer takes the place of "Ask…": every ask is one press away here.
            ...(mayAskChangeOf(record.order.status) && (page.waits.rows?.forYou.length ?? 0) > 0 && !preview && !offline ? [{ id: 'ASK', label: pageT('askFactory.menu'), icon: <ArrowLeftRight size={16} aria-hidden />, onSelect: openAskWindow }] : []),
            ...actMenuItems(tActs, acts, onAct),
            ...(page.mark && !page.message.model ? [markMenuItem(page, mt)] : []),
          ],
        })
      : { title: state === 'missing' ? t('record.missing') : t('list.title'), back: { href: `${frame.prefix}/orders`, label: t('list.title') } },
  )

  if (state === 'forbidden') return <Closed title={t('list.title')} />

  // owr-s1-p1 (FINISH PORTAL H4): the design window (owr-s1-r5-4b: the ONE window's model, use-design-window) — one window at a time.
  const designModel = designFrame ? design.model({ ...designFrame, sheets }) : null
  const dialogModel: OrderDialog | null = designModel
    ? { kind: 'design', model: designModel }
    : !record || !dialog
    ? null
    : dialog.kind === 'cancel'
        ? {
            kind: 'cancel',
            model: { state: rules.read ? 'ready' : rules.state === 'error' ? 'error' : 'loading', number: orderNameOf(record.order, locale, t), rules: rules.read, draft: dialog.draft, held: cancelNextHeld(dialog), busy: dialog.busy, problem: dialog.problem ?? meaning.impact?.problem ?? null, impact: impactShown(meaning.impact) },
          }
        : dialog.kind === 'ask' // F-PR-13
          ? {
              kind: 'ask',
              model: {
                state: rules.read ? 'ready' : rules.state === 'error' ? 'error' : 'loading',
                number: orderNameOf(record.order, locale, t), // pp-fx4 (walk W-17): the band's name, "Your order 12", in every pop-up
                rules: rules.read,
                kind: dialog.ask,
                draft: dialog.draft,
                held: askNextHeld(dialog),
                impact: impactShown(meaning.impact),
                busy: dialog.busy,
                problem: dialog.problem ?? meaning.impact?.problem ?? null,
                today,
                // F-SA-246: a design change's files (the device's through the order's conversation; the order's own shared ones).
                design:
                  dialog.ask === 'DESIGN'
                    ? {
                        orderFiles: { state: dialog.orderFiles?.state ?? 'loading', files: designFilesOf(dialog.orderFiles?.read ?? null, new Set(designUploads.held.flatMap((file) => (file.fileId ? [file.fileId] : [])))) },
                        upload: {
                          open: filesGate?.open ?? true, // gh-s1-words (E11)
                          closedWords: filesGate && !filesGate.open ? filesGate.words : null,
                          held: designUploads.held,
                          leftOut: designUploads.leftOut,
                          when: 'send',
                          readOnly: preview || offline || !mayUpload,
                          heldReason: preview ? t('held.preview') : !mayUpload ? t('ask.design.deviceHeld') : offline ? t('held.offline') : null,
                        },
                        uploaded: goingUploadsOf(designUploads.held),
                        scanning: scanningUploadsOf(designUploads.held),
                      }
                    : null,
              },
            }
        : dialog.kind === 'reconfirm'
          ? {
              kind: 'reconfirm',
              model: { state: dialog.state, page: dialog.page, number: orderNameOf(record.order, locale, t), decision: dialog.decision, comment: dialog.comment, held: dialog.done ? null : reconfirmHeld(dialog.page, { preview, mayApprove, offline }), problem: dialog.problem, busy: dialog.busy, done: dialog.done },
            }
          : dialog.kind === 'pay'
            ? (() => {
                const deposit = record.deposits.find((entry) => entry.id === dialog.depositId)
                const item = openItems?.deposits.find((entry) => entry.depositRequestId === dialog.depositId)
                const held = pay[dialog.depositId]?.held ?? null
                const failure = dialog.intent?.status === 'FAILED' ? failureWords(dialog.intent.failureCode, locale) : dialog.intent?.status === 'CANCELLED' ? t('pay.cancelled') : null
                return {
                  kind: 'pay' as const,
                  model: {
                    amount: words.money(item?.open ?? deposit?.amount ?? null, deposit?.currency ?? record.order.currency),
                    number: orderNameOf(record.order, locale, t), // pp-fx4 (walk W-17): the band's name, "Your order 12", in every pop-up
                    methods: openItems?.card.methods ?? [],
                    method: dialog.method,
                    state: paymentStateOf(dialog.phase, dialog.intent),
                    fake: openItems?.card.mode === 'FAKE' || openItems?.card.provider === 'PAYMENT_FAKE',
                    held: dialog.phase === 'idle' && !dialog.intent ? held : null,
                    failure,
                    problem: dialog.problem,
                  },
                }
              })()
            : dialog.kind === 'report' // F-PR-12c
              ? { kind: 'preview', model: { title: dialog.title, state: dialog.state, bytes: dialog.bytes, problem: dialog.problem } }
              : dialog.kind === 'photo' // F-PR-12c
                ? { kind: 'photo', model: { photos: dialog.photos, index: dialog.index, state: dialog.state, src: dialog.src, problem: dialog.problem } }
                : { kind: 'preview', model: { title: dialog.title, state: dialog.state, bytes: dialog.bytes } }

  return (
    <ReadingAskProvider value={readingAsk}>
    <OrderRecordView
      model={{
        state,
        record,
        tab,
        prefix: frame.prefix,
        packagesHref: readsPackages(frame) && can('portal.salesOrders.ask') && record?.seesPrices === true && !frame.me.preview ? packagesHrefOf(frame.prefix, { order: id }) : null,
        // B-W2b-194: a line's ⋯ "Reorder this line" opens New order's reorder of this order.
        offlineSince: offline ? loadedAt : null,
        today: todayIn(),
        notice,
        revision,
        reconfirmHeld: reconfirmHeldKey ? t(reconfirmHeldKey) : null,
        mayApprove, // end check (walk T5/T17)
        progress: shared ? progress : { state: 'hidden', read: null },
        requests,
        withdrawHeld: preview ? t('held.preview') : !mayAsk ? t('held.mayAsk') : offline ? t('held.offline') : null,
        pay,
        shipments,
        files: { ...orderFiles.model, ...fileTiles.model, viewer: fileViewer.model }, // F-SA-238; owr-s1-f14a: + the ONE viewer; s3-files: + the list's own
        sheets, // owr-s2-where
        filesActs: filesActs.model, // owb-po-lm4
        fileHeld,
        // Session 2 PR 4 (N10, O1): the order's lines on THE grid.
        lines: record
          ? createElement(lines.Part, {
              api,
              orderId: id,
              record,
              rules,
              typed: typedLines,
              setTyped: setTypedLines,
              onCount: setNotAsked,
              priceCheck,
              may: { ask: mayAsk, own: can('portal.orderDrafts.edit') },
              stopped: preview ? t('held.preview') : offline ? t('held.offline') : null,
              customer: frame.me.party.name,
              ownPort,
              refreshKey: loadedAt ?? '',
              reread: () => Promise.all([load(), loadRules()]),
              onAsked: (key: string) => {
                setNotice({ tone: 'success', key })
                readAsks()
                void load()
              },
              onSent: asked,
              onTakeOutLines: openCancel,
              ...(mayColumns && record.order.status !== 'CANCELLED' ? { onColumns: openColumns } : {}), // Add a column…
              onFiles: () => router.push(recordHref(frame.prefix, id, 'files')),
              onWaiting: () => router.push(waitingHrefOf(frame.prefix)),
              onMockup: mockupBig.open,
              design: filesActs.model.may.add
                ? {
                    takes: (lineId: string) => designLines.has(lineId),
                    goes: (lineId: string) => filesActs.actions.designGoes!(lineId),
                    put: async (lineId: string, file: File) => {
                      const outcome = await filesActs.actions.onDesignNow!(lineId, file)
                      return outcome.state !== 'no' ? null : 'words' in outcome.why ? outcome.why.words : pageT(`filesTab.design.${outcome.why.key}`)
                    },
                  }
                : null,
            })
          : null,
        // B-W2b-374 (XF3:04): the lines' options and the artwork the office shows here.
        options: record ? createElement(PortalLineOptions, { api, orderId: id, fileHeld, refreshKey: loadedAt ?? '' }) : null,
        openLine,
        copied,
        // B-W2b-170
        linkHeld,
        dialog: dialogModel,
        // F-PR-12a: the order's production (hidden: no section) and where "See what waits for you" leads.
        production: seesProduction ? production : { state: 'hidden', read: null },
        waitingHref: waitingHrefOf(frame.prefix),
        // F-PR-12c: + Quality & photos (hidden: not drawn).
        quality: seesProduction ? quality : { state: 'hidden', read: null },
        // F-PR-24: the problems reported on this order (never who answers) and Report a problem; its dialog.
        problem: productionReady && production.read ? { chip: problemChipOf(production.read.problem, productionWords.t, productionWords.day), report: reportFacts } : null,
        report: problemDialog.model,
        priceCheck: priceCheck.model, // F-CP-143
        book: book.model, // owr-s2-7 step 1
        // N22 (session 6): "Designers see" — for who sees private details; a designer reads "Hidden by your Admin" in its place.
        designersSee:
          record && can('portal.privateDetails.view') ? (
            <OrderDesignersSee order={{ recordType: 'SalesOrder', recordId: id }} name={orderNameOf(record.order, locale, t)} customerRef={record.order.customerRef} customer={book.model.customer?.name ?? null} offline={offline} />
          ) : null,
        page, // owner round 2026-12-17 (Session 3 PR 2): the message card
        agreedHref: moneyPages ? `${frame.prefix}/agreed-prices` : null, // owr-s2-7 step 2: Linked records "Agreed prices <year>"
        pricesHref: moneyPages ? `${frame.prefix}/prices` : null, // owr-s2-7 step 2: Price check "Open Prices"
        waitingTasks: orderTasks, // owr-s2-31 (look M-40): the frame's open tasks of this order, one row each
        money: seesMoney ? money : { state: 'hidden', read: null }, // owb-po6.2
        noticeWindow,
        claimDoor, // owb-po6.3 + owr-s2-6 (P7)
        claim: claimModel, // owr-s2-6 (P7)
        // "Ask the factory": every ask that is open now, a door each
        askChange:
          askChangeOpen && record
            ? {
                open: true,
                subtitle: orderTitleOf(record.order, locale, t),
                linesHref: recordHref(frame.prefix, record.order.id, 'lines'),
                state: !mayAsk || rules.read ? 'ready' : rules.state === 'error' ? 'error' : 'loading',
                doors: askDoorsOf({ choices, whole: { day: rules.read !== null && mayAskDay(rules.read, choices), address: rules.read !== null && mayAskAddress(rules.read, choices) }, mayAsk, mayReport: mayTell, mayChat: can('threads.read') }),
                takingBack,
              }
            : null,
        // owr-s2-6 (walks 7 + 119): "Asks & changes" (was "All changes": the log alone) — its foot asks while the order may be asked.
        changes: changesOpen ? { open: true, log: changeLog, ask: mayAsk && !preview && record !== null && mayAskChangeOf(record.order.status) /* owr-s2-36 step 4: P/rec.js:603, never on a Sent order */ } : null,
        labelBusy,
        labelHeld,
        boxActs: { busy: boxActs.busy, failure: boxActs.failure, held: preview ? t('held.preview') : offline ? t('held.offline') : null },
      }}
      actions={{
        priceCheck: priceCheck.actions, // F-CP-143
        onBookPick: book.onPick, // owr-s2-7 step 1
        onRetry: () => {
          setState('loading')
          void load()
        },
        onRetryRevision: () => void loadRevision(revisionNumbers),
        onRetryProgress: () => void loadProgress(),
        onRetryRequests: () => void loadRequests(),
        onRetryShipments: () => {
          setShipments(loading())
          void loadShipments()
        },
        onReconfirm: () => openAccept?.(),
        // owr-s1-p1 (FINISH PORTAL H4): from the notice or the "Asks & changes" row (that window closes when the answer is there: one window at a time).
        ...(design.open ? { onDesign: () => openDesign?.() } : {}),
        onPay: openPay,
        onWithdraw: withdraw,
        onLine: (lineId) => setOpenLine(lineId),
        onCopy: copy,
        // B-W2b-170
        onCopyTrackingLink: copyTrackingLink,
        onPreview: previewFile,
        // ---- F-SA-238: a file of the grouped list — a document of the library opens as today (preview / download, logged); any other
        // shared file through the files route (the content wall again): a PDF in the viewer, anything else saved.
        onOpenOrderFile: (file: { fileId: string; name: string; contentType: string; library: boolean }) => {
          if (file.library) return file.contentType === 'application/pdf' ? previewFile({ fileId: file.fileId, title: file.name }) : download({ fileId: file.fileId, name: file.name })
          downloadLink(api, file.fileId)
            .then(({ download: link }) => readFromStore({ method: 'GET', url: link.url, headers: link.headers ?? {}, expiresAt: link.expiresAt }))
            .then((bytes) => (file.contentType === 'application/pdf' ? setDialog({ kind: 'preview', fileId: file.fileId, title: file.name, state: 'ready', bytes }) : saveBytes(file.name, bytes, file.contentType)))
            .catch(() => setNotice({ tone: 'danger', key: 'docs.downloadFailed' }))
        },
        onRetryFiles: orderFiles.reload,
        fileTiles: fileTiles.actions, // s3-files
        onOrderMessage: (messageId: string) => chatAt({ type: 'SalesOrder', id, label: record ? orderNameOf(record.order, locale, t) : null }, messageId),
        // owr-s1-f14a (CHAT 11): the Files tab's ONE viewer ("Show in the chat" = onOrderMessage above: this order's own chat only).
        onViewerOpen: fileViewer.openAt,
        onViewerIndex: fileViewer.onIndex,
        onViewerClose: fileViewer.onClose,
        onViewerDownload: downloadOrderFile,
        onViewerRetry: fileViewer.onRetry,
        onViewerOpenLocked: fileViewer.onOpenLocked,
        viewerZoomOf: (fileId: string) => linePages.some((page) => page.fileId === fileId), // owr-s1-f14b
        onViewerZoom: setZoomAt,
        // ---- end F-SA-238
        onMockupBig: mockupBig.open, // owr-s2-19 step 2: the Overview's stage and a line's picture
        onDownload: download,
        onDismissNotice: () => setNotice(null),
        onChanges: () => setChangesOpen(true), // owb-po5.3: Asks & changes › All changes
        // ---- owb-po6.2
        onRetryMoney: () => void loadMoney(),
        onNotify: tellStep,
        onNotifyPart: openNotice,
        onNoticeBack: takeNoticeBack,
        onCopyText: (text) => void copyText(text),
        onNoticeDraft: (draft) => setNoticeWindow((current) => (current ? { ...current, draft, problem: noticeProblem(draft, current.step, payDay), failed: null } : current)),
        onNoticeSend: sendNotice,
        // owr-s2-6 (walk 53): this step = its open amount; another amount = typed.
        onNoticeMode: (mode) =>
          setNoticeWindow((current) => {
            if (!current || current.busy) return current
            const draft = mode === 'step' && current.step ? { ...current.draft, amount: (stepOpen(current.step) / 100).toFixed(2) } : current.draft
            return { ...current, mode, draft, problem: noticeProblem(draft, current.step, payDay) }
          }),
        onNoticeClose: () => setNoticeWindow((current) => (current?.busy ? current : null)),
        onSendLabel: (shipmentId, file) => void sendLabel(shipmentId, file), // owb-po6.3
        onBox: boxActs.act,
        // owb-po-lm4: Files › "The picture of the order…" opens the same window; the Files tab's doors (Add a file…, Download all).
        ...(mayPicture ? { onOpenPicture: () => setPictureOpen(true) } : {}),
        ...filesActs.actions,
        ...(mayPicture && frame.me.filesOpen !== false ? { onPicture: () => setPictureOpen(true) } : {}), // owb-po-lm3: the Overview's design without a picture
        // ---- F-PR-12a
        onRetryProduction: () => {
          setProduction({ state: 'loading', read: null })
          void loadProduction()
        },
        // The hold banner's "Ask a question": the order's own conversation, its box focused.
        onAsk: () => (record ? frame.ask({ type: 'SalesOrder', id: record.order.id, label: orderNameOf(record.order, locale, t) }) : undefined),
        // owr-s1-p2 (FINISH PORTAL H9; P core.js designHelp + app.js:224): one press — the customer's designer follows the order, the
        // words go to its chat, the page says so and reads again ("The factory designer helps you…"). Who may write in the chat only.
        ...(record && can('portal.comment') && !preview ? { onDesignerHelp: () => void helpDesigner(record.order.id) } : {}),
        // ---- end F-PR-12a
        // ---- F-PR-12c
        onRetryQuality: () => {
          setQuality((current) => ({ state: 'loading', read: current.read }))
          void loadQuality()
        },
        onReport: openReport,
        onPhoto: showPhoto,
        // ---- end F-PR-12c
        // ---- owr-s2-6 (P7): Report a complaint or a return — the order's window
        onClaim: openClaim,
        onChangesClose: () => {
          stopReading()
          setChangesOpen(false)
        }, // owr-s2-6 (walks 7 + 119)
        onAskChange: () => {
          stopReading()
          setChangesOpen(false)
          openAskWindow() // the same window as the band's
        },
        askChange: {
          onClose: () => setAskChangeOpen(false),
          onDoor,
          onTakeBack: takeAskBack,
          onSuggested: () => {
            setAskChangeOpen(false)
            const suggestion = yesAsks.find((ask) => ask.kind === 'COUNTER_OFFER')
            if (suggestion) openYes([suggestion])
            else router.push(waitingHrefOf(frame.prefix))
          },
          onRetry: () => void loadRules(),
        },
        claim: {
          onKind: (kind) => setClaim((now) => (now && !now.busy ? { ...now, kind, pieceKey: '', failed: null } : now)),
          onPiece: (key) => setClaim((now) => (now ? { ...now, pieceKey: key, failed: null } : now)),
          onReason: (code) => setClaim((now) => (now ? { ...now, reasonCode: code, failed: null } : now)),
          onText: (text) => setClaim((now) => (now ? { ...now, text, failed: null } : now)),
          onSend: sendClaim,
          onRetry: loadClaimPieces,
          onClose: () => setClaim((now) => (now?.busy ? now : null)),
        },
        // ---- F-PR-24
        onReportProblem: openProblem,
        report: problemDialog.actions,
        // ---- end F-PR-24
        dialog: {
          cancel: {
            onDraft: (draft) => setDialog((current) => (current?.kind === 'cancel' ? { ...current, draft, problem: null } : current)),
            onSend: sendCancel,
            onWhat: () => {
              if (dialog?.kind !== 'cancel' || dialog.busy) return
              setDialog(null)
              openAskWindow()
            },
            onRetryImpact: meaning.again,
            onClose: () => setDialog((current) => (current?.kind === 'cancel' && current.busy ? current : null)),
            onRetry: () => void loadRules(),
          },
          // ---- F-PR-13: the Ask dialog
          ask: {
            // Back to every ask.
            onBack: () => {
              if (dialog?.kind !== 'ask' || dialog.busy) return
              setDialog(null)
              openAskWindow()
            },
            onSend: () => void sendAsk(),
            onDraft: (draft) => setDialog((current) => (current?.kind === 'ask' ? { ...current, draft, problem: null } : current)),
            onClose: () => setDialog((current) => (current?.kind === 'ask' && current.busy ? current : null)),
            onRetry: () => {
              void loadRules()
              void loadRequests()
            },
            onRetryImpact: meaning.again,
            // ---- F-SA-246: a design change's files from the device, and the order's files read again
            onUpload: (files) => designUploads.add(files),
            onUploadRemove: (key) => designUploads.remove(key),
            onUploadRetry: () => designUploads.retry(),
            onRetryOrderFiles: () => void loadDesignFiles(),
            // ---- end F-SA-246
          },
          // ---- end F-PR-13
          // owr-s1-p1 (FINISH PORTAL H4); owr-s1-r5-4b: the ONE window's actions (use-design-window)
          design: design.actions,
          reconfirm: {
            onDecision: (decision) => setDialog((current) => (current?.kind === 'reconfirm' ? { ...current, decision, problem: null } : current)),
            onComment: (comment) => setDialog((current) => (current?.kind === 'reconfirm' ? { ...current, comment } : current)),
            onSign: sign,
            onClose: () => {
              setDialog((current) => (current?.kind === 'reconfirm' && current.busy ? current : null))
              void loadRevision(revisionNumbers)
            },
            onRetry: () => void openReconfirm(),
          },
          pay: {
            onMethod: (method) => setDialog((current) => (current?.kind === 'pay' ? { ...current, method } : current)),
            onStart: startPay,
            onScenario: scenario,
            onRetry: () => setDialog((current) => (current?.kind === 'pay' ? { ...current, phase: 'idle', intent: null, secret: null, problem: null } : current)),
            onClose: () => {
              if (polling.current) clearTimeout(polling.current)
              setDialog((current) => (current?.kind === 'pay' && current.phase === 'starting' ? current : null))
            },
          },
          preview: {
            onClose: () => setDialog(null),
            // F-PR-12c: the inspection report shares the PDF viewer: read again from its route, saved from the bytes read.
            onRetry: () => (dialog?.kind === 'preview' ? previewFile({ fileId: dialog.fileId, title: dialog.title }) : dialog?.kind === 'report' ? openReport({ inspectionId: dialog.inspectionId, title: dialog.title, fileName: dialog.fileName }) : undefined),
            onDownload: () => (dialog?.kind === 'preview' ? download({ fileId: dialog.fileId, name: `${dialog.title}.pdf` }) : dialog?.kind === 'report' && dialog.bytes ? saveBytes(dialog.fileName, dialog.bytes, 'application/pdf') : undefined),
          },
          // ---- F-PR-12c
          photo: {
            onIndex: (index) => (dialog?.kind === 'photo' ? showPhoto(dialog.photos, index) : undefined),
            onClose: () => {
              setDialog(null)
              forgetPhotos()
            },
            onRetry: () => (dialog?.kind === 'photo' ? showPhoto(dialog.photos, dialog.index) : undefined),
          },
          // ---- end F-PR-12c
        },
      }}
    >
      {/* owb-po6.4 (lead decision, design § 5d "the chat left the page"): no docked conversation — the band's Chat opens the panel. */}
    </OrderRecordView>
    {/* owb-po5.3 + owr-s2-6 (walks 7 + 119): "Asks & changes" is drawn by the order's view (model.changes): the ONE log is its last section. */}
    {/* owb-po-lm3: "Add a column…" — the order's own columns in the ONE window (lib/order-lines). */}
    {ownWin && record ? (
      <OwnColumnsWindow
        model={{ open: true, door: 'portal', columns: ownWin.columns, used: (record.ownColumns?.used ?? []).map((column) => column.id), values: record.ownColumns?.values ?? {}, busy: ownWin.busy, refused: ownWin.refused, writeHeld: ownHeld }}
        actions={{ onClose: () => setOwnWin(null), onUse: applyColumns, onCreate: createColumn, onCloseColumn: closeColumn }}
      />
    ) : null}
    {/* owr-s2-19 step 2 ("Open big"; P/ui.js:231, rec.js:370): the line's design file in the ONE file viewer; Esc closes, the focus goes back. */}
    {mockupBig.model ? (
      <FileViewer
        files={mockupBig.model.files}
        index={0}
        onIndex={() => undefined}
        onClose={mockupBig.onClose}
        returnFocusTo={mockupBig.model.returnTo}
        onDownload={mockupBig.onDownload}
        onRetry={mockupBig.onRetry}
      />
    ) : null}
    {/* owr-s1-f14b (CHAT 11; P ui.js:245 mockModal): "Zoom…" — the ONE big page window at a line's design page (the viewer closed first). */}
    {zoomAt ? <ZoomPage pages={linePages} fileId={zoomAt} sheets={sheets} download={downloadPage} onClose={() => setZoomAt(null)} /> : null}
    {/* owb-po5.1: "The picture of the order" — the order's own files the customer can open, or back to the first line's design. */}
    {record ? (
      <OrderPictureWindow
        open={pictureOpen}
        onClose={() => setPictureOpen(false)}
        number={orderNameOf(record.order, locale, t)}
        subject={record.order.subject ?? null}
        record={{ source: 'customerOrder', recordId: record.order.id, read: pictures }}
        now={{ fileId: record.picture?.fileId ?? null, version: record.order.version }}
        choices={pictureChoicesOf(orderFiles.model.read)}
        save={orderPictureSaver(api, orderPicturePath('portal', 'order', record.order.id))}
        // owr-s2-11 (walk 109): "Choose an image or a PDF…" on a confirmed order too — today's upload of an order file, then used.
        upload={mayUploadPicture ? uploadPicture : null}
        closed={frame.me.filesOpen === false}
        onSaved={() => void load()}
        changed={pictureChangeOutside(record)}
      />
    ) : null}
    {/* N14 (pictures 08, 09): "Things that wait" — the ONE window of both doors; each row opens the window or tab that exists. */}
    {record ? (
      <WaitsWindow
        model={{ open: page.waits.open, side: 'portal', order: orderNameOf(record.order, locale, t), subject: record.order.subject ?? null, other: null, waits: page.waits.rows }}
        actions={{ onClose: () => { stopReading(); page.waits.onClose() }, doors: page.waits.doors, onAllChanges: page.waits.onAllChanges }}
      />
    ) : null}
    {orderActs.windows}
    {answers.window}
    {wholeAsk.window}
    </ReadingAskProvider>
  )
}
