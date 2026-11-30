'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import { Send, Undo2 } from 'lucide-react' // owb-po-lm5: the primary's icon (design `orderBand('portal')`)
import { useRouter, useSearchParams } from 'next/navigation'
import { newIdempotencyKey } from '../../../lib/api/client'
import { orderLogPath, orderLogReader } from '../../../lib/change-log/api'
import { reviewDraftOf } from '../../../lib/order-draft/review-send'
import type { DraftRecord } from '../../../lib/order-draft/schema'
import { ReviewSendWindow } from '../../../lib/order-draft/view/ReviewSendWindow'
import { orderPicturePath, orderPictureSaver, pictureReader } from '../../../lib/record-picture/api'
import { OrderPictureWindow } from '../../../lib/record-picture/OrderPictureWindow'
import { pictureKindOf, type PictureChoice } from '../../../lib/record-picture/order-picture' // owr-s2-11 (walk 113)
import { putToStore, sha256Hex } from '../../../record-panels/store'
import { WithMessages } from '../../../record-panels/i18n'
// ---- owb-po6.1: the ONE lines table (web A's), mounted
import { Button } from '@nexus/ui/primitives'
import { OrderLinesTable } from '../../../lib/order-lines'
import { usePortalApi, usePortalBand, usePortalFrame, usePortalLive } from '../../shell/frame'
import { portalDraftPort, sendDraft } from '../neworder/api'
import { fetchColleagues } from '../neworder/api' // owr-s2-6 (P6): who may order, named to the Designer
import { whoMayOrder } from '../neworder/model'
import { CustomerRequestRecordPage } from '../requests/RequestPage'
import { NS } from './model'
import { ORDER_PAGE_NS, usePageWords } from './page-words'
import { pictureChoicesOfDraft } from './picture'
import { fetchRequestRecord, requestFilesOf, requestFrameOf, requestTabOf, takeBackRefusal, takeBackRequest } from './request-record'
import { AllChangesWindow } from './view/AllChangesWindow'
import { RequestOrderView, type RequestOrderViewModel } from './view/RequestOrderView'
import { useOffline } from './hooks'
import { useRequestLines } from './request-lines' // owb-f1d
import { useLocale } from '../../../lib/i18n/provider' // owb-f1d
import { textCardOf } from '../../../lib/order-draft/written' // owr-s2-6 (P3): the ONE model of both doors

/**
 * `/p/<party>/orders/requests/<id>` (owb-po5.2, lead settle 2): ONE route for both kinds of request. A Draft or Sent order (a
 * `PortalOrderRequest`, its draft record) draws the order's frame — the band (back · picture · "Your order · <subject>" · their PO ·
 * the life chip · ONE primary: Draft "Review and send…" (A's ReviewSendWindow) · Sent "Take it back") and the five tabs; an e-mail
 * request (an `Inquiry`, whose id the draft read does not know: 404) keeps its own page (B-TH-222). An accepted request sends the
 * person to the order it became. Who opens it: a customer who reads orders or keeps drafts (the brand's Designer starts drafts).
 */
export function CustomerRequestRoute({ id }: { id: string }) {
  const frame = usePortalFrame()
  const api = usePortalApi()
  const [kind, setKind] = useState<'reading' | 'draft' | 'email'>('reading')
  const [record, setRecord] = useState<DraftRecord | null>(null)
  const [failed, setFailed] = useState(false)
  const mayDraft = frame.me.permissions.includes('portal.orderDrafts.edit')
  const reads = frame.me.permissions.includes('portal.salesOrders.view')
  const read = useCallback(async () => {
    try {
      const answer = mayDraft || reads ? await fetchRequestRecord(api, id) : null
      setRecord(answer)
      setKind(answer ? 'draft' : 'email')
      setFailed(false)
    } catch {
      setFailed(true)
      setKind('draft')
    }
  }, [api, id, mayDraft, reads])
  useEffect(() => {
    void read()
  }, [read])
  if (kind === 'email') return <CustomerRequestRecordPage id={id} />
  return (
    <WithMessages namespaces={[NS, ORDER_PAGE_NS, 'ds-words', 'lists', 'order-draft']}>
      <RequestOrderContainer id={id} record={record} reading={kind === 'reading'} failed={failed} onRead={read} onRecord={setRecord} />
    </WithMessages>
  )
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
  const tab = requestTabOf(search?.get('tab'), shown?.seesPrices ?? false)
  const href = `${frame.prefix}/orders/requests/${encodeURIComponent(id)}`
  const [notice, setNotice] = useState<RequestOrderViewModel['notice']>(null)
  const [changesOpen, setChangesOpen] = useState(false)
  const [pictureOpen, setPictureOpen] = useState(false)
  const [review, setReview] = useState<{ busy: boolean } | null>(null)
  const [takingBack, setTakingBack] = useState(false)
  const pictures = useMemo(() => pictureReader(api), [api])
  const log = useMemo(() => orderLogReader(api, orderLogPath('portal', 'request', id)), [api, id])

  // An accepted request is an order now: its own page (the number is the order's).
  useEffect(() => {
    if (shown?.orderId) router.replace(`${frame.prefix}/orders/${encodeURIComponent(shown.orderId)}`)
  }, [shown?.orderId, frame.prefix, router])

  // The live channel: a change of this request (the office's, a colleague's) reads it again.
  usePortalLive({
    onChange: (change) => {
      if (change.type.startsWith('portal_order_request.') && change.fields.requestId === id) void onRead()
    },
    onReconnect: () => void onRead(),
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
    } catch {
      setReview({ busy: false })
      setNotice({ tone: 'danger', text: t('send.failed') })
    }
  }

  const held = preview ? t('held.preview') : offline ? t('held.offline') : null
  // owr-s2-11 (walks 108 / 113; P/oplus.js coverModal): a picture from the computer or phone goes up as a file of the request (a reference,
  // the New order window's own upload), then the window uses it at once.
  const uploadPicture = async (file: File): Promise<PictureChoice> => {
    const contentType = file.type || 'application/octet-stream'
    const bytes = await file.arrayBuffer()
    const { file: announced, upload } = await portalDraftPort(api).announceFile(id, { part: 'REFERENCE', originalName: file.name, contentType, sizeBytes: file.size, sha256: await sha256Hex(bytes) }, newIdempotencyKey())
    await putToStore(upload, new Blob([bytes], { type: contentType }))
    await portalDraftPort(api).completeFile(id, announced.id, newIdempotencyKey())
    void onRead()
    return { fileId: announced.id, name: file.name, kind: pictureKindOf({ type: contentType, name: file.name }), small: null }
  }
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
  // owb-f1d (lead F1 item 2): a Draft's lines change in place — A's ONE table through the draft's port; the New order window stays a door.
  const draftPort = useMemo(() => portalDraftPort(api), [api])
  const mayDraft = can('portal.orderDrafts.edit')
  const windowHref = `${frame.prefix}/orders/new?draft=${encodeURIComponent(id)}`
  const requestLines = useRequestLines({
    api,
    port: draftPort,
    record,
    locale,
    enabled: mayDraft && shown?.status === 'DRAFT',
    held: held ?? (mayDraft ? null : t('lines.draftHeld')),
    onRecord,
    onRead,
    onFailed: () => setNotice({ tone: 'danger', text: t('lines.saveFailed') }),
    openWindow: () => router.push(windowHref),
  })
  const primary =
    shown?.primary === 'send'
      ? { id: 'send', label: t('band.send'), variant: 'primary' as const, size: 'lg' as const, phone: 'band' as const, icon: <Send size={16} aria-hidden />, heldReason: held /* owr-s2-6 (P6): pressable for the Designer too */, onClick: () => setReview({ busy: false }) }
      : shown?.primary === 'takeBack'
        ? { id: 'take-back', label: t('band.takeBack'), variant: 'primary' as const, size: 'lg' as const, phone: 'band' as const, icon: <Undo2 size={16} aria-hidden />, heldReason: held ?? (takingBack ? t('held.busy') : shown.may.takeBack ? null : t('held.takeBack')), onClick: () => void takeBack() }
        : null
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
    files: record ? requestFilesOf(record) : [],
    notice,
    // A's New order window still opens on this address (its ?draft=); the order band's own window comes with it.
    draftHref: shown?.status === 'DRAFT' ? `${frame.prefix}/orders/new?draft=${encodeURIComponent(id)}` : null,
    // owr-s2-6 (P3, P/ui.js orderTextCard): the order as the customer wrote it — the office's ONE card model, read from the draft.
    written: record ? textCardOf(record.request) : null,
    // owb-po6.1 + owb-f1d: the ONE lines table — a Draft changes here in place (owb-f1d) and in the order window (A's, still a door);
    // a sent order reads ("take it back to change it": the table's own words). The Your price column only for a price holder.
    lines:
      requestLines.model && shown ? (
        <div className="fw-pord-tab">
          <OrderLinesTable model={requestLines.model} {...(requestLines.actions ? { actions: requestLines.actions } : {})} />
          {shown.status === 'DRAFT' ? (
            <Button asChild size="sm" variant="quiet">
              <a href={windowHref}>{t('request.lines.open')}</a>
            </Button>
          ) : null}
        </div>
      ) : undefined,
  }

  return (
    <>
      <RequestOrderView model={model} actions={{ onRetry: () => void onRead(), onChanges: () => setChangesOpen(true), onDismissNotice: () => setNotice(null) }} />
      <AllChangesWindow open={changesOpen} onClose={() => setChangesOpen(false)} name={shown?.title ?? ''} read={log} />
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
          onSaved={() => void onRead()}
        />
      ) : null}
      {record && shown && review ? (
        <ReviewSendWindow
          model={{ open: true, drafts: [reviewDraftOf(record, shown.title)], currency: record.request.currency, note: '', noteDoor: false, held: held ?? noSendWords, busy: review.busy, results: null }}
          actions={{ onClose: () => setReview(null), onSend: () => void send() }}
        />
      ) : null}
    </>
  )
}
