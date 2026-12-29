'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Send, Undo2 } from 'lucide-react' // owb-po-lm5: the primary's icon (design `orderBand('portal')`)
import { useRouter, useSearchParams } from 'next/navigation'
import { newIdempotencyKey } from '../../../lib/api/client'
import { isApiError } from '../../../lib/api/errors' // owr-s1-p2
import { askDesignerHelp } from './api' // owr-s1-p2 (FINISH PORTAL H9)
import { orderLogPath, orderLogReader } from '../../../lib/change-log/api'
import { reviewDraftOf } from '../../../lib/order-draft/review-send'
import type { DraftRecord } from '../../../lib/order-draft/schema'
import { ReviewSendWindow } from '../../../lib/order-draft/view/ReviewSendWindow'
import { orderPicturePath, orderPictureSaver, pictureReader } from '../../../lib/record-picture/api'
import { OrderPictureWindow } from '../../../lib/record-picture/OrderPictureWindow'
import { draftPictureUpload } from '../../../lib/record-picture/upload-ports' // owr-s2-11 (walk 113)
import { readFromStore } from '../../../record-panels/store'
import { WithMessages } from '../../../record-panels/i18n'
import { Button } from '@nexus/ui/primitives'
import { NotSavedWindow } from '../../../lib/lines-grid/draft/NotSavedWindow'
import { useLeaveLines, useSettledLines } from '../../../lib/lines-grid/draft/use-settled-lines'
import { putDraftFile } from '../../../lib/order-draft/send-files'
import { usePortalApi, usePortalBand, usePortalFrame, usePortalLive } from '../../shell/frame'
import { portalDraftPort, sendDraft, takeTodaysPrices } from '../neworder/api'
import { fetchColleagues } from '../neworder/api' // owr-s2-6 (P6): who may order, named to the Designer
import { whoMayOrder } from '../neworder/model'
import { CustomerRequestRecordPage } from '../requests/RequestPage'
import { isEmailKind } from '../requests/model' // FR-10 (R2 #3): `?k=email`
import { NS, recordHref } from './model'
import { ORDER_PAGE_NS, usePageWords } from './page-words'
import { pictureChoicesOfDraft } from './picture'
import { changesStageOf, fetchRequestRecord, readRequestRoute, requestFrameOf, requestTabOf, takeBackRefusal, takeBackRequest } from './request-record' // next round B12: readRequestRoute
import { RequestOrderView, type RequestOrderViewModel } from './view/RequestOrderView'
import { saveBytes, useOffline } from './hooks'
// ---- owr-portal-fb (PORTAL.md H7 · H8 · L12 · L31): the confirmed order's body on the request's reads, its parts reused
import { actionKeyOf, type LogRow } from '../../../lib/change-log/model'
import { downloadLink } from '../../../record-panels/api'
import { orderSectionsOf, orderShownFilesOf } from '../../../lib/record-thread/files-view/model'
import { useOrderFileViewer } from '../../../lib/record-thread/files-view/use-order-file-viewer'
import { FileViewer } from '../../../lib/record-thread/popups/view/FileViewer'
import { useOrderBook } from './book-doors'
import { asksOf, NS as ANSWERS_NS } from '../answers/model'
import { useAnswers } from '../answers/use-answers'
import { yesDoor } from '../answers/yes-door'
import { ReadingAskProvider, type ReadingAsk } from '../../../lib/order-waits/reading'
import { NS as HOME_NS } from '../home/model'
import { useWork } from './use-work'
import { OrderDesignersSee } from '../designers/OrderDesignersSee' // N22 (session 6)
import { useFilesTabActs, type FilesTabPort, type PortalFilesSide } from './files-tab'
import { useDesignSaid } from './line-design'
import { usePortalFileTiles } from './files-tiles' // s3-files (Session 3 PR 1): the ONE list's acts on a Draft / Sent order too
import { useMockupBig } from '../../../lib/order-lines/mockup-big' // owr-s4-f2b: moved to lib
import { useMockupSheets } from './mockup-sheets'
import { useDesignWindow } from './use-design-window' // owr-s1-r5-4: the confirmed order's ONE design window, on the request's waiting artwork
import { askOnRequest, downloadRequestFilesZip, fetchRequestAsks, mayAddRequestFile, requestDeliveryOf, requestFilesReadOf, requestFilesSideOf, requestLinesOf, requestMaterialsOf, requestRemovedFilesOf, requestStepsOf, requestWaitRowsOf } from './request-look'
import { offerAskOf, quoteHrefOf, requestAgreedOf, requestPriceToSet, requestWaitingLinesOf } from './request-look' // owr-s1-p4 (FINISH PORTAL H5 + H6)
import { AsksChangesWindow } from './view/AsksChangesWindow'
import { useOrderWords } from './words'
import { BOOK_NS } from '../book/model'
// ---- end owr-portal-fb
import { RequestLines } from './lines/RequestLines' // Session 2 PR 4
import { useLocale } from '../../../lib/i18n/provider' // owb-f1d
// ---- owner round 2026-12-17, Session 3 PR 2: the message card (N32), "Things that wait" (N14), not read (N15), who chose the picture (N9)
import { pictureChangeOutside } from '../../../lib/order-message/model'
import { useMessageWords } from '../../../lib/order-message/words'
import { WaitsButton } from '../../../lib/order-waits/view/WaitsButton'
import { WaitsWindow } from '../../../lib/order-waits/view/WaitsWindow'
import { pictureSetSeen } from '../../../lib/record-picture/changed'
import { markMenuItem } from './mark-item'
import { waitsOf } from './asks-count' // N14
import { portalWaitDoorsOf, usePortalOrderPage } from './use-order-page'
// ---- end Session 3 PR 2

/**
 * `/p/<party>/orders/requests/<id>` (owb-po5.2, lead settle 2): ONE route for both kinds of request. A Draft or Sent order (a
 * `PortalOrderRequest`, its draft record) draws the order's frame — the band (back · picture · "Your order · <subject>" · their PO ·
 * the life chip · ONE primary: Draft "Review and send…" (A's ReviewSendWindow) · Sent "Take it back") and the five tabs; an e-mail
 * request (an `Inquiry`, whose id the draft read does not know: 404) keeps its own page (B-TH-222). An accepted request sends the
 * person to the order it became. Who opens it: a customer who reads orders or keeps drafts (the brand's Designer starts drafts).
 * FR-10 (R2 #3): the address says it is an e-mail request (`?k=email`, a door that knows the row's kind): its page at once, no draft
 * read first (request-record.ts readRequestRoute `email`).
 */
export function CustomerRequestRoute({ id }: { id: string }) {
  const frame = usePortalFrame()
  const api = usePortalApi()
  const email = isEmailKind(useSearchParams().get('k')) // FR-10 (R2 #3)
  const [kind, setKind] = useState<'reading' | 'draft' | 'email' | 'noAccess'>('reading')
  const [record, setRecord] = useState<DraftRecord | null>(null)
  const [failed, setFailed] = useState(false)
  const mayDraft = frame.me.permissions.includes('portal.orderDrafts.edit')
  const reads = frame.me.permissions.includes('portal.salesOrders.view')
  const read = useCallback(async () => {
    try {
      // Next round 2026-12-18 (B12, Owner D5 = A): the draft read only with the drafts right; without it, an e-mail request or "not part of
      // your access" (request-record.ts readRequestRoute) — never "could not be read · Try again".
      const route = await readRequestRoute(api, id, { mayDraft, reads, email })
      const answer = route.kind === 'draft' ? route.record : null
      // A read that started before a save is answered after it: what the save left stands.
      setRecord((now) => (now && answer && answer.request.version < now.request.version ? now : answer))
      setKind(route.kind)
      setFailed(false)
    } catch {
      setFailed(true)
      setKind('draft')
    }
  }, [api, id, mayDraft, reads, email])
  useEffect(() => {
    void read()
  }, [read])
  if (kind === 'email') return <CustomerRequestRecordPage id={id} />
  if (kind === 'noAccess')
    return (
      <WithMessages namespaces={[NS, ORDER_PAGE_NS, 'ds-words']}>
        <RequestNoAccess />
      </WithMessages>
    )
  return (
    <WithMessages namespaces={[NS, ORDER_PAGE_NS, 'ds-words', 'lists', 'order-draft', 'request-compose' /* no file can come now */, ANSWERS_NS, HOME_NS /* the one window of a yes */, BOOK_NS /* owr-portal-fb: For your customer's talk links (S3's words) */]}>
      <RequestOrderContainer id={id} record={record} reading={kind === 'reading'} failed={failed} onRead={read} onRecord={setRecord} />
    </WithMessages>
  )
}

/**
 * Next round 2026-12-18 (B12, Owner D5 = A): a Draft or Sent order this person may not open (no drafts right): the band "Your order" with
 * Back to Orders, and the view's honest "not part of your access" — who to ask, and the way back to the orders; no Try again.
 */
function RequestNoAccess() {
  const frame = usePortalFrame()
  const t = usePageWords()
  usePortalBand({ title: t('request.name'), back: { href: `${frame.prefix}/orders`, label: t('band.back') } })
  const model: RequestOrderViewModel = { state: 'noAccess', frame: null, tab: 'overview', href: `${frame.prefix}/orders`, prefix: frame.prefix, notice: null, look: null, admins: (frame.access?.admins ?? []).map((admin) => admin.displayName) }
  return <RequestOrderView model={model} />
}

function RequestOrderContainer({ id, record, reading, failed, onRead, onRecord }: { id: string; record: DraftRecord | null; reading: boolean; failed: boolean; onRead: () => Promise<void>; onRecord: (record: DraftRecord) => void }) {
  const frame = usePortalFrame()
  const api = usePortalApi()
  const router = useRouter()
  const search = useSearchParams()
  const t = usePageWords()
  const offline = useOffline()
  const can = (permission: string) => frame.me.permissions.includes(permission)
  const preview = frame.me.preview
  const locale = useLocale() // owb-f1d; owr-s2-22: also the language of the sent order's own number in the title
  const shown = useMemo(() => (record ? requestFrameOf(record, { orderName: t('request.name'), locale }, { mayOrder: can('portal.orderRequests.manage'), mayDraft: can('portal.orderDrafts.edit'), preview }) : null), [record, t, locale, preview, frame.me.permissions])
  const tab = requestTabOf(search?.get('tab'), shown?.seesPrices ?? false, shown?.closed != null)
  const href = `${frame.prefix}/orders/requests/${encodeURIComponent(id)}`
  const [notice, setNotice] = useState<RequestOrderViewModel['notice']>(null)
  const [changesOpen, setChangesOpen] = useState(false)
  const [pictureOpen, setPictureOpen] = useState(false)
  const [review, setReview] = useState<{ busy: boolean; refused?: unknown; pricesRefused?: unknown } | null>(null)
  const [takingBack, setTakingBack] = useState(false)
  const pictures = useMemo(() => pictureReader(api), [api])
  const log = useMemo(() => orderLogReader(api, orderLogPath('portal', 'request', id)), [api, id])
  // ---- owr-portal-fb (H7 · H8): the request's file asks (the server's owr-s2-2: Asks & changes' rows, Files › Waiting for files)
  const words = useOrderWords()
  const mayAdd = record ? mayAddRequestFile(record, { mayDraft: can('portal.orderDrafts.edit'), mayUpload: can('portal.upload'), preview }) : false
  const [asked, setAsked] = useState<Awaited<ReturnType<typeof fetchRequestAsks>> | null>(null)
  const asksTurn = useRef(0)
  const readAsks = useCallback(() => {
    const mine = ++asksTurn.current
    fetchRequestAsks(api, id)
      .then((answer) => mine === asksTurn.current && setAsked(answer))
      .catch(() => undefined) // a failed read keeps the rows read before (none on the first): the next hint reads again
  }, [api, id])
  const hasRecord = record !== null
  useEffect(() => {
    if (hasRecord) readAsks()
  }, [hasRecord, readAsks])
  const side: PortalFilesSide = useMemo(() => requestFilesSideOf(asked, mayAdd), [asked, mayAdd])
  // ---- end owr-portal-fb

  // An accepted request is an order now: its own page (the number is the order's).
  useEffect(() => {
    if (shown?.orderId) router.replace(`${frame.prefix}/orders/${encodeURIComponent(shown.orderId)}`)
  }, [shown?.orderId, frame.prefix, router])

  // The live channel: a change of this request (the office's, a colleague's) reads it again.
  usePortalLive({
    onChange: (change) => {
      pictureSetSeen('portal', change) // N9: another picture was chosen — the small ones read again (the read below says by whom)
      if (change.type.startsWith('portal_order_request.') && change.fields.requestId === id) {
        void onRead()
        readAsks()
      } else if (change.type === 'partner_notification.created') readAsks() // owr-portal-fb: the factory answered a file ask (the bell's news), as the confirmed order's Files
    },
    onReconnect: () => {
      void onRead()
      readAsks()
    },
  })

  const takeBack = async () => {
    if (!shown || takingBack) return
    setTakingBack(true)
    try {
      onRecord(await takeBackRequest(api, id, shown.version, newIdempotencyKey()))
      setNotice({ tone: 'success', text: t('takeBack.done') })
    } catch (error) {
      setNotice({ tone: 'warning', text: t(takeBackRefusal(error)) })
      void onRead()
    } finally {
      setTakingBack(false)
    }
  }

  const send = async () => {
    if (!record || !shown || review?.busy) return
    setReview({ busy: true })
    try {
      onRecord(await sendDraft(api, id, shown.version, newIdempotencyKey()))
      setReview(null)
      setNotice({ tone: 'success', text: t('send.done') })
    } catch (error) {
      // Why is said in the window, where the person looks; what it is now is read again.
      setReview({ busy: false, refused: error })
      void onRead()
    }
  }
  // A price changed since it was shown: today's are taken here, and it can be sent.
  const takePrices = async () => {
    if (!record || !shown || review?.busy) return
    setReview({ busy: true })
    try {
      onRecord(await takeTodaysPrices(api, id, shown.version))
      setReview({ busy: false })
    } catch (error) {
      setReview({ busy: false, pricesRefused: error })
      void onRead()
    }
  }
  // It is no draft any more: it went although no answer came, or a colleague sent it. The page behind the window says how it stands.
  const over = record !== null && record.request.status !== 'DRAFT'
  const sending = review?.busy === true
  useEffect(() => {
    if (over && !sending) setReview(null)
  }, [over, sending])

  // owr-s1-p2 (FINISH PORTAL H9; P core.js designHelp + app.js:224): one press — the customer's designer follows this Draft / Sent order,
  // the words go to its chat; the page says so and reads again. The server's refusal (no designer yet) in its own words.
  const designerAsking = useRef(false)
  const helpDesigner = async () => {
    if (designerAsking.current) return
    designerAsking.current = true
    try {
      await askDesignerHelp(api, { kind: 'request', id })
      setNotice({ tone: 'success', text: words.t('designHelp.done') })
      void onRead()
    } catch (error) {
      setNotice(isApiError(error) && error.kind === 'conflict' && error.message ? { tone: 'warning', text: error.message } : { tone: 'danger', text: words.t('problem.internal') })
    } finally {
      designerAsking.current = false
    }
  }

  const held = preview ? t('held.preview') : offline ? t('held.offline') : null
  // owr-s2-11 (walks 108 / 113; P/oplus.js coverModal): a picture from the computer or phone goes up as a file of the request (a reference,
  // the New order window's own upload), then the window uses it at once.
  const draftPort = useMemo(() => portalDraftPort(api), [api])
  const uploadPicture = draftPictureUpload(draftPort, id, () => void onRead())
  // ---- owr-s2-6 (P6; plan.md wins over R5): the customer's Designer presses "Review and send…" too (the design's band: ONE primary for
  // everyone, P/rec.js:79); the window then says who sends it (P/sheet.js sendModal: "Ask Bianca Brand."), its Send waiting.
  const noSend = shown?.primary === 'send' && !shown.may.send && !preview
  const [orderers, setOrderers] = useState<string[] | null>(null)
  useEffect(() => {
    if (!noSend || orderers !== null) return
    const admins = (frame.access?.admins ?? []).map((admin) => admin.displayName)
    if (!can('portal.colleagues.view')) {
      setOrderers(whoMayOrder(null, frame.me.user.id, admins))
      return
    }
    fetchColleagues(api)
      .then((answer) => setOrderers(whoMayOrder(answer.people, answer.me, admins)))
      .catch(() => setOrderers(whoMayOrder(null, frame.me.user.id, admins)))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [noSend, orderers, api])
  const noSendWords = noSend ? (orderers && orderers.length > 0 ? t('send.noSend', { names: orderers.join(', ') }) : t('send.noSendNone')) : null
  // ---- end owr-s2-6
  // Session 2 PR 4: the lines on THE grid (lines/RequestLines). What is typed there gets its answer before the order is sent or left.
  const mayDraft = can('portal.orderDrafts.edit')
  const windowHref = `${frame.prefix}/orders/new?draft=${encodeURIComponent(id)}`
  const linesDoor = useSettledLines()
  useLeaveLines(linesDoor, (to) => router.push(to, { scroll: false }))
  const primary =
    shown?.primary === 'send'
      ? { id: 'send', label: t('band.send'), variant: 'primary' as const, size: 'lg' as const, phone: 'band' as const, icon: <Send size={16} aria-hidden />, heldReason: held /* owr-s2-6 (P6): pressable for the Designer too */, onClick: () => void linesDoor.settled('send').then((go) => (go ? setReview({ busy: false }) : undefined)) }
      : shown?.primary === 'takeBack'
        ? { id: 'take-back', label: t('band.takeBack'), variant: 'primary' as const, size: 'lg' as const, phone: 'band' as const, icon: <Undo2 size={16} aria-hidden />, heldReason: held ?? (takingBack ? t('held.busy') : shown.may.takeBack ? null : t('held.takeBack')), onClick: () => void takeBack() }
        : null
  // ---- owr-portal-fb (PORTAL.md H7 · H8 · L12 · L31; P/rec.js:83-138): the order body of a Draft / Sent order is the confirmed order's —
  // its parts and hooks (the stage's design pages, Open big, the brand's book, the Files tab's doors, the ONE viewer), on the request's reads.
  const orderLines = useMemo(() => (record ? requestLinesOf(record, locale) : []), [record, locale])
  const filesRead = useMemo(() => (record && shown ? requestFilesReadOf(record, shown.name, (key) => t(`filesTab.files.group.${key}`)) : null), [record, shown, t])
  // The lines' design pages drawn on the Overview's stage (read on the Overview only, once each), and "Open big" in the ONE file viewer.
  // ---- owr-s1-r5-4 (no-stops row 5; P/rec.js:90, :510, sheet.js:280-284): the design that waits for you — the confirmed order's window and
  // rules (use-design-window), its receipt the confirmed order's words; the page reads again (the row and the notice go).
  const mayApprove = can('portal.approve') || (frame.access ? frame.access.capabilities.includes('portal.approve') : false)
  const designApproval = record?.request.designApproval ?? null
  const design = useDesignWindow({
    api,
    requestId: designApproval?.requestId ?? null,
    facts: { preview, mayApprove, offline },
    onDone: (decision) => {
      setNotice({ tone: 'success', text: words.t(decision === 'APPROVED' ? 'designWindow.done.APPROVED' : 'designWindow.done.REFUSED') })
      frame.refreshTasks()
      void onRead()
    },
  })
  // The yes to a design has ONE window, as on Home, in the list and on the confirmed order: the whole file, every page of it, one press, and Undo. Who
  // may not answer here reads the design in the old one, which says why.
  const readsApprovals = can('portal.approvals.view')
  const work = useWork(api, { board: false, approvals: readsApprovals && designApproval !== null, order: id })
  const answers = useAnswers({
    held: preview ? t('held.preview') : offline ? t('held.offline') : null,
    onChanged: () => {
      void onRead()
      void work.reload()
      frame.refreshTasks()
    },
  })
  const yesAsks = useMemo(() => asksOf(work.approvals, locale), [work.approvals, locale])
  const readYesAsks = async () => {
    const items = await work.waiting()
    return items && asksOf(items, locale)
  }
  const readingAsks = useRef<object | null>(null)
  // As on the confirmed order: the button says "Reading…", and the window it was pressed in stays until the answer is there.
  const [readingAsk, setReadingAsk] = useState<ReadingAsk | null>(null)
  const shutWindows = useRef<() => void>(() => undefined)
  const stopReading = () => {
    readingAsks.current = null
    setReadingAsk(null)
  }
  const door = {
    known: yesAsks,
    read: readYesAsks,
    mayRead: readsApprovals,
    reading: readingAsks,
    open: answers.open,
    worked: () => setNotice((now) => (now?.text === words.t('designWindow.failed') ? null : now)),
    onReading: (reading: boolean) => setReadingAsk(reading && designApproval ? { id: designApproval.requestId, what: 'design' } : null),
    settled: () => shutWindows.current(),
  }
  const openDesign = yesDoor(door, designApproval?.requestId, design.open, () => setNotice({ tone: 'danger', text: words.t('designWindow.failed') }))
  const designFrame = { head: shown?.title ?? '', lines: orderLines }
  const designOpen = design.model({ ...designFrame, sheets: null }) !== null
  // ---- end owr-s1-r5-4
  const sheets = useMockupSheets(api, [...(tab === 'overview' || designOpen /* owr-s1-r5-4: the design window draws them too */ ? orderLines.flatMap((line) => (line.mockup?.fileId ? [line.mockup.fileId] : [])) : []), ...design.askedFiles])
  const mockupBig = useMockupBig(api, (key) => setNotice({ tone: 'danger', text: words.t(key) }))
  // "For your customer": the brand's own book reads a Draft / Sent order too (never in the office's preview).
  const book = useOrderBook({ api, order: record ? { recordType: 'PortalOrderRequest', recordId: id } : null, enabled: !preview && can('portal.brandCustomers.view') })
  // H8: the Files tab's doors on the request's own routes — "Ask the factory for a file…" (its file asks), "Add a file…" (a reference on the
  // draft or on one of its lines, the New order window's two steps), "Download all" (ONE zip of what the tab lists).
  const filesPort: FilesTabPort = useMemo(
    () => ({
      ask: (body, key) => askOnRequest(api, id, body, key),
      // owr-s1-p4 (FINISH PORTAL H6): "Attach a mockup" files the line's LOGO (its mockup on the page: request-look mockupsOf).
      add: (file, place, name) => putDraftFile(draftPort, id, file, { part: place.mockup && place.lineId ? 'LOGO' : 'REFERENCE', lineId: place.lineId, name }), // s3-files: its status (on the order, or held by the virus check)
      zip: () => downloadRequestFilesZip(api, id),
    }),
    [api, id, draftPort],
  )
  const reloadFiles = useCallback(() => {
    void onRead()
    readAsks()
  }, [onRead, readAsks])
  const onDesign = useDesignSaid({
    api,
    lines: orderLines,
    reload: () => {
      readAsks()
      return onRead()
    },
  })
  const designOn = useCallback(async (lineId: string) => {
    const read = await fetchRequestRecord(api, id)
    return (read ? requestLinesOf(read, locale) : []).find((line) => line.id === lineId)?.mockup?.fileId ?? null
  }, [api, id, locale])
  const filesActs = useFilesTabActs({ api, orderId: id, side, filesOpen: frame.me.filesOpen !== false, held, reload: reloadFiles, port: filesPort, onDesign, designOn })
  // s3-files: Rename… · Replace… · Remove (Undo) where the request read's `canChange` says yes; "Removed (n)" from its own `removedFiles`.
  const removedFiles = useMemo(() => (record ? requestRemovedFilesOf(record) : []), [record])
  const fileTiles = usePortalFileTiles({ api, orderId: id, read: filesRead, reload: reloadFiles, held, removedFiles })
  // H8 (P/dl.js fileViewer): a file opens in the ONE viewer (← / → over every file, Download); a card's download saves it.
  const listed = useMemo(() => (filesRead ? orderShownFilesOf(orderSectionsOf(filesRead, 'customer')) : null), [filesRead])
  const openFile = useCallback(async (fileId: string, mode: 'preview' | 'download') => {
    const { download } = await downloadLink(api, fileId)
    return { mode: mode === 'preview' ? ('inline' as const) : ('download' as const), url: download.url, headers: download.headers, expiresAt: download.expiresAt }
  }, [api])
  const viewer = useOrderFileViewer({ files: listed, open: openFile, onProblem: () => setNotice({ tone: 'danger', text: words.t('docs.downloadFailed') }) })
  const downloadFile = (fileId: string) => {
    const file = listed?.find((one) => one.id === fileId)
    if (!file) return
    openFile(fileId, 'download')
      .then((link) => readFromStore({ method: 'GET', url: link.url, headers: { ...link.headers }, expiresAt: link.expiresAt }))
      .then((bytes) => saveBytes(file.name, bytes, file.contentType))
      .catch(() => setNotice({ tone: 'danger', text: words.t('docs.downloadFailed') }))
  }
  // L12 (P/rec.js changesWindow › Your agreement: "Your order · Sent by <name> · <when>"): the newest Send of the ONE log, read when it opens.
  const [sentRow, setSentRow] = useState<LogRow | null>(null)
  const sentNow = shown?.status === 'SENT'
  useEffect(() => {
    if (!changesOpen || !sentNow) return
    const controller = new AbortController()
    log(null, controller.signal)
      .then((page) => setSentRow(page.rows.find((row) => actionKeyOf(row.action) === 'SENT') ?? null))
      .catch(() => setSentRow(null))
    return () => controller.abort()
  }, [changesOpen, sentNow, log])
  const designerHelps = record?.request.designerHelps ?? false // owr-s1-p2 (FINISH PORTAL H9)
  const designerAsked = record?.request.designerAsked ?? false
  // owr-s1-p4 (FINISH PORTAL H5 + H6): the lines that wait for a mockup or the sizes; a Sent order's line with no price (a price holder).
  const waitingLines = useMemo(() => (record ? requestWaitingLinesOf(record, orderLines) : []), [record, orderLines])
  const priceToSet = (shown?.seesPrices ?? false) && record !== null && requestPriceToSet(record)
  const designWaits = designApproval !== null // owr-s1-r5-4
  const waiting = useMemo(() => (shown ? requestWaitRowsOf({ offer: offerAskOf(shown, frame.prefix), status: shown.status, asks: side.asks, filesHref: `${href}?tab=files`, designerHelps, designerAsked, waitingLines: waitingLines.length, priceToSet, designWaits }, words) : { you: [], factory: [] }), [shown, side, href, words, designerHelps, designerAsked, waitingLines, priceToSet, designWaits])
  const moneyPages = (shown?.seesPrices ?? false) && can('portal.salesOrders.view') // the confirmed order's rule: Agreed prices, Prices
  const remake = record?.request.remakeOf ? { href: recordHref(frame.prefix, record.request.remakeOf.id, 'overview'), name: record.request.remakeOf.yourNumber.words[locale] } : null
  // ---- end owr-portal-fb

  // ── N14 · N15 · N32 (owner round 2026-12-17, Session 3 PR 2): the message card, the mark, "Things that wait" and its doors ──────────
  const openChat = () => (shown ? frame.ask({ type: 'PortalOrderRequest', id, label: shown.title }) : undefined)
  const chat = can('threads.read') ? openChat : null
  const page = usePortalOrderPage({
    kind: 'REQUEST',
    id,
    facts: record?.request ?? null,
    seen: shown?.status === 'SENT', // a draft nobody sent is nobody's news
    search,
    doors: portalWaitDoorsOf({
      tab: (to, anchor) => (to === 'money' && !shown?.seesPrices ? null : `${href}?tab=${to}${anchor ? `#${anchor}` : ''}`),
      waitingHref: `${frame.prefix}/waiting`,
      readsApprovals: can('portal.approvals.view'),
      design: { id: designApproval?.requestId ?? null, open: openDesign },
      accept: null,
      tasks: [],
      pay: () => null,
      quote: (quoteId) => quoteHrefOf(frame.prefix, quoteId),
      chat,
      message: null, // a question from the floor waits on an order in work, never on a Draft or Sent one
      changes: () => setChangesOpen(true),
    }),
    chat,
    onAllChanges: () => setChangesOpen(true),
  })
  shutWindows.current = () => {
    setChangesOpen(false)
    page.waits.onClose()
  }
  const mt = useMessageWords()

  usePortalBand(
    shown
      ? {
          title: shown.title,
          back: { href: `${frame.prefix}/orders`, label: t('band.back') },
          // owr-s2-28 step 8 (lead 04; the design's band has no ref): no "Your ref. X" — their PO stays in Order facts › Your reference.
          refs: null,
          // The shared StateChip draws the life's own words (the label is only the plain pill's, never drawn with a life).
          status: { label: '', tone: 'neutral', life: shown.life, note: shown.note },
          picture: { recordId: id, number: shown.title, source: 'customerRequest', onOpen: shown.may.picture ? () => setPictureOpen(true) : null },
          actions: primary ? [primary] : [],
          face: { lead: <WaitsButton waits={page.waits.rows} side="portal" other={null} onOpen={page.waits.onShow} /> },
          more: page.mark && !page.message.model ? [markMenuItem(page, mt)] : [],
          // owb-po-f4b (S1's golden stop cp-portal-draft; design `orderBand('portal')`: Chat on every order's band, a draft's too): the
          // request's conversation (PortalOrderRequest — "Ask <name>, factory designer" in its box) opens from the band's Chat in the top
          // bar's Chat panel, as the order's (owb-po6.4); its "Ask a question" is that same Chat (no second door in the ⋯).
          chat: { type: 'PortalOrderRequest', id, label: shown.title },
          ask: { type: 'PortalOrderRequest', id, label: shown.title },
        }
      : { title: t('request.name'), back: { href: `${frame.prefix}/orders`, label: t('band.back') } },
  )

  const model: RequestOrderViewModel = {
    state: reading ? 'loading' : failed || !shown ? 'error' : 'ready',
    frame: shown,
    tab,
    href,
    prefix: frame.prefix,
    notice,
    page, // owner round 2026-12-17 (Session 3 PR 2): the message card
    // The lines (Session 2 PR 4): a Draft changes here and in the New order window (still a door); a Sent order reads.
    lines:
      record && shown ? (
        <div className="fw-pord-tab">
          <RequestLines
            api={api}
            port={draftPort}
            record={record}
            mayDraft={mayDraft}
            mayAsk={can('portal.salesOrders.ask')}
            stopped={held}
            onRecord={onRecord}
            onRead={onRead}
            onSaid={(tone, text) => setNotice({ tone, text })}
            openWindow={() => void linesDoor.settled('leave').then((go) => (go ? router.push(windowHref) : undefined))}
            onDoor={linesDoor.onDoor}
          />
          {shown.status === 'DRAFT' ? (
            <Button asChild size="sm" variant="quiet">
              <a href={windowHref}>{t('request.lines.open')}</a>
            </Button>
          ) : null}
        </div>
      ) : undefined,
    // owr-portal-fb (H7 · H8 · L31): the order body's facts of the request (request-look.ts), the confirmed order's parts draw them.
    look:
      record && shown && filesRead
        ? {
            lines: orderLines,
            steps: requestStepsOf(shown.status, shown.pieces, words),
            waiting,
            materials: requestMaterialsOf(orderLines, words.t('look.facts.notDecided')),
            delivery: requestDeliveryOf(record),
            deliveryHidden: record.addressesHidden === true, // N22 (session 6)
            // N22: "Designers see" — for who sees private details, as on the confirmed order.
            designersSee: can('portal.privateDetails.view') ? (
              <OrderDesignersSee order={{ recordType: 'PortalOrderRequest', recordId: id }} name={shown.name} customerRef={shown.customerRef} customer={book.model.customer?.name ?? null} offline={offline} />
            ) : null,
            currency: record.request.currency,
            agreed: requestAgreedOf(record),
            remake,
            designerHelps, // owr-s1-p2
            designerAsked,
            designWaits, // owr-s1-r5-4
            waitingLines, // owr-s1-p4
            ...(record.request.productionLevel ? { productionLevel: record.request.productionLevel } : {}), // owr-s1-p4
            agreedHref: moneyPages ? `${frame.prefix}/agreed-prices` : null,
            pricesHref: moneyPages ? `${frame.prefix}/prices` : null,
            sheets,
            book: book.model,
            held,
            newOrderHref: shown.closed && !preview && (can('portal.orderRequests.manage') || can('portal.orderDrafts.edit')) ? `${frame.prefix}/orders/new` : null, // the Orders page's own rule
            files: { read: filesRead, asks: side.asks, acts: filesActs.model, viewer: viewer.model, picture: shown.may.picture, tiles: fileTiles.model },
          }
        : null,
    design: design.model({ ...designFrame, sheets }), // owr-s1-r5-4
  }

  return (
    <ReadingAskProvider value={readingAsk}>
      <RequestOrderView
        model={model}
        actions={{
          onRetry: () => void onRead(),
          onChanges: () => setChangesOpen(true),
          onDismissNotice: () => setNotice(null),
          // owr-portal-fb (H7 · H8): the confirmed order's doors on the request — the picture window, Open big, the request's chat (H9 is S2's),
          // the brand's book, the Files tab's doors and the ONE viewer.
          ...(shown?.may.picture && frame.me.filesOpen !== false ? { onPicture: () => setPictureOpen(true) } : {}),
          onMockupBig: mockupBig.open,
          ...(shown?.closed && chat && !preview ? { onWrite: chat } : {}),
          onAsk: () => (shown ? frame.ask({ type: 'PortalOrderRequest', id, label: shown.title }) : undefined),
          // owr-s1-p2 (FINISH PORTAL H9): "Ask the factory designer" — one press on a Draft / Sent order (who may write in the chat).
          ...(shown && (shown.status === 'DRAFT' || shown.status === 'SENT') && can('portal.comment') && !preview ? { onDesignerHelp: () => void helpDesigner() } : {}),
          onBookPick: book.onPick,
          // owr-s1-r5-4: "Look at the design" from the notice or the Asks row (the changes window closes when the answer is there: one window at a time).
          ...(openDesign ? { onDesign: openDesign } : {}),
          design: design.actions,
          ...filesActs.actions,
          files: {
            ...fileTiles.actions, // s3-files: + the chosen tiles' "Download N", each file as its Download
            onOrderBulk: (bulk: 'download' | 'whoCanSee' | 'delete', ids: readonly string[]) => (bulk === 'download' ? ids.forEach((fileId) => downloadFile(fileId)) : undefined),
            onOrderOpen: (fileId, mode, opener) => (mode === 'preview' ? viewer.openAt(fileId, opener ?? null) : downloadFile(fileId)),
            onViewerIndex: viewer.onIndex,
            onViewerClose: viewer.onClose,
            onViewerRetry: viewer.onRetry,
            onViewerOpenLocked: viewer.onOpenLocked,
            onViewerDownload: downloadFile,
          },
        }}
      />
      {/* owr-portal-fb (L12; P/app.js `ochanges` → rec.js changesWindow): "All changes" opens the confirmed order's four-part window — Waiting ·
          Can it still change? (until the factory answers: take it back, change it, send it again) · Your agreement (Not confirmed yet · Your order · Sent by …) · What
          changed (the request's ONE log). No "Ask for a change…" before Confirm. */}
      {changesOpen && shown ? (
        <AsksChangesWindow
          model={{
            open: true,
            title: shown.title,
            record: { seesPrices: shown.seesPrices, milestones: [], order: { status: 'REQUESTED', reconfirmNeeded: false, design: null, orderDate: record?.request.createdAt ?? '' } },
            stage: changesStageOf(shown, record?.request.designStarted === true),
            sent: sentNow && sentRow ? { at: sentRow.at, who: sentRow.who } : null,
            you: waiting.you,
            factory: waiting.factory,
            waits: waitsOf(page), // N14
            requests: null,
            items: [],
            log,
            ask: false,
          }}
          onClose={() => {
            stopReading()
            setChangesOpen(false)
          }}
          {...(openDesign ? { actions: { onDesign: openDesign } } : {}) /* owr-s1-r5-4: the design row's door */}
        />
      ) : null}
      {/* owr-portal-fb (H7; P/ui.js mockViewer "Open it big"): a line's design file in the ONE file viewer, as on the confirmed order. */}
      {mockupBig.model ? <FileViewer files={mockupBig.model.files} index={0} onIndex={() => undefined} onClose={mockupBig.onClose} returnFocusTo={mockupBig.model.returnTo} onDownload={mockupBig.onDownload} onRetry={mockupBig.onRetry} /> : null}
      {record && shown ? (
        <OrderPictureWindow
          open={pictureOpen}
          onClose={() => setPictureOpen(false)}
          number={shown.title}
          subject={shown.subject}
          record={{ source: 'customerRequest', recordId: id, read: pictures }}
          now={{ fileId: shown.picture?.fileId ?? null, version: shown.version }}
          choices={pictureChoicesOfDraft(record)}
          save={orderPictureSaver(api, orderPicturePath('portal', 'request', id))}
          // owr-s2-11 (walks 108 / 113): "Choose an image or a PDF…" — a file of the draft (a reference), as the New order window does.
          upload={shown.may.picture && !held ? uploadPicture : null}
          closed={frame.me.filesOpen === false}
          onSaved={() => void onRead()}
          changed={pictureChangeOutside(record.request)}
        />
      ) : null}
      {/* N14 (pictures 08, 09): "Things that wait" — the ONE window of both doors; each row opens the window or tab that exists. */}
      {shown ? (
        <WaitsWindow
          model={{ open: page.waits.open, side: 'portal', order: shown.name, subject: shown.subject, other: null, waits: page.waits.rows }}
          actions={{ onClose: () => { stopReading(); page.waits.onClose() }, doors: page.waits.doors, onAllChanges: page.waits.onAllChanges }}
        />
      ) : null}
      <NotSavedWindow ask={linesDoor.ask} />
      {answers.window}
      {record && shown && review ? (
        <ReviewSendWindow
          model={{ open: true, drafts: [reviewDraftOf(record, shown.title, locale)], currency: record.request.currency, note: '', noteDoor: false, held: held ?? noSendWords, busy: review.busy, results: null, refused: review.refused, pricesRefused: review.pricesRefused }}
          actions={{ onClose: () => setReview(null), onSend: () => void send(), onTakePrices: () => void takePrices() }}
        />
      ) : null}
    </ReadingAskProvider>
  )
}
