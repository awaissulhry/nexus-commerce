'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { usePathname, useRouter, useSearchParams } from 'next/navigation'
import { isApiError } from '../../../../lib/api/errors'
import type { OverrideInput } from '@nexus/factory-domain/core/overrides'
// owr-ov-f1 (the override kit): a stop the person may pass opens the ONE "Do it anyway…" window.
import { overrideWarningsOf, type OverrideWarning } from '../../../../lib/window-shell/override'
import { DoItAnywayWindow } from '../../../../lib/window-shell/view/DoItAnywayWindow'
import { newIdempotencyKey } from '../../../../lib/api/client'
import { useLocale, useT } from '../../../../lib/i18n/provider'
import { useOfficeApi, useOfficeSession } from '../../../../lib/session/context'
import { downloadLink } from '../../../../record-panels/api'
import { WithMessages } from '../../../../record-panels/i18n'
import { PaperMailState } from '../../../../record-panels/PaperMailState'
import { RecordCustomFields } from '../../../../record-panels/custom-fields/RecordCustomFields' // B-TH-280
import { findMaterials, getMaterial } from '../../../_shared/buying/api'
import { useCoalesced, useLive } from '../../../_shared/buying/hooks'
import { olderRead } from '../../../../lib/records/older-read' // fx-11: the one rule of every record page
import { buyingCan, part, PART_LOADING, phrase, readProblem, todayIn, writeProblem, type Loaded, type Part, type Phrase } from '../../../_shared/buying/model'
import { outsideRefusalOf, parseCc, type SendOutside } from '../../../_shared/document-send/model'
import type { DocumentSendModel } from '../../../_shared/document-send/model'
import {
  acceptProposal,
  addLine,
  cancelOrder,
  changeOrder,
  counterPropose,
  editLine,
  endLines,
  getReach,
  getReminders,
  getRevisions,
  moveConfirmBy,
  remind,
  getAnswer,
  getOrder,
  getSupplierView,
  isWaitingSend,
  previewBytes,
  previewHref,
  receiptsOf,
  recordConfirmation,
  refuseProposal,
  removeLine,
  sendCheck,
  sendNewLink,
  sendOrder,
  updateOrder,
  type OrderReceipt,
  type OrderReminders,
  type OrderRevisions,
  type PurchaseOrder,
  type ReachAction,
  type SupplierAnswer,
} from '../api'
import { confirmationBodyOf, sendModelOf, changeWarningsInWords, sendWarningsInWords, tabOf, type LineDraft, type OrderDialog, type OrderRecordModel, type SendCheckState } from '../model'
import { isDailyDialog, type SendExtra } from '../daily-model'
import { detailsOf, OrderRecordView } from './view/OrderRecordView'
// B-W2a-81: the Invoices tab is Finance's (areas/finance/payables/po-tab).
import { PoInvoices } from '../../../finance/payables/po-tab/PoInvoices'
// B-W2b-333: purchase orders in depth on screen (the depth parts read and written beside the order).
import { copyableLines, DEPTH } from '../depth/model'
import { DEPTH_PREFIX, useOrderDepth } from '../depth/use-order-depth'
// ---- B-TH-263: the docked thread on the PO (RecordFrame; Activity's tools in its "⋯") ----
import { OfficeRecordThread } from '../../../_shared/record-thread/OfficeRecordThread'
import { pageTimeZone } from '../../../../lib/i18n/clock'
import { quantityInField, readQuantity } from '../../../../lib/typed-quantity'


/**
 * `/w/<company>/purchasing/orders/<id>` (SCR-059): loads the order (purchasing.view; prices only with the cost grain),
 * the supplier's answer, its receipts (inventory.stock.view), its revisions and reminders, and does what the view asks, one
 * write at a time, each with the order's version as read (a 409 reads it again and says so). Send: the shared send dialog
 * over GET send-check (the PDF is made and frozen at the send: a file of the order, in the docked thread's Files view —
 * B-TH-263). Live: purchase_order.* and inventory.receipt_* events of this order read it again; with a dialog open the page
 * says it changed. B-TH-263: the thread is docked beside every tab (OfficeRecordThread docked, the order's own supplier).
 */
export function OrderRecord({ orderId }: { orderId: string }) {
  return (
    <WithMessages namespaces={['buying', 'purchasing-orders', DEPTH, 'calendar-kit', 'lists', 'records', 'send']}>
      <RecordContainer orderId={orderId} />
    </WithMessages>
  )
}

const NEW_LINE: LineDraft = {
  lineId: null,
  materialQuery: '',
  materials: null,
  material: null,
  materialProblem: null,
  itemColourId: '',
  quantity: '',
  uom: '',
  unitPrice: '',
  needDate: '',
  grade: '',
  thicknessMinMm: '',
  thicknessMaxMm: '',
  oneDyeBatch: true,
  areaTolerancePct: '',
  supplierArticleCode: '',
  supplierColourCode: '',
  note: '',
}

function RecordContainer({ orderId }: { orderId: string }) {
  const t = useT('buying')
  const td = useT('purchasing-orders')
  const api = useOfficeApi()
  const session = useOfficeSession()
  const router = useRouter()
  const pathname = usePathname()
  const params = useSearchParams()
  const tab = tabOf(params?.get('tab'))
  const prefix = pathname.replace(/\/purchasing\/orders\/[^/]+\/?$/, '')
  const can = useMemo(() => buyingCan(session.permissions), [session.permissions])

  const [order, setOrder] = useState<Loaded<PurchaseOrder>>({ status: 'loading' })
  const current = useRef<PurchaseOrder | null>(null)
  const [answer, setAnswer] = useState<Part<SupplierAnswer>>(PART_LOADING)
  const [receipts, setReceipts] = useState<Part<OrderReceipt[]> | null>(can.stockView ? PART_LOADING : null)
  // B-W2a-69: the revisions (in the person's language: the draft's change words) and the reminders.
  const locale = useLocale()
  const [revisions, setRevisions] = useState<Part<OrderRevisions>>(PART_LOADING)
  const [reminders, setReminders] = useState<Part<OrderReminders>>(PART_LOADING)
  const [sendExtra, setSendExtra] = useState<SendExtra>({ confirmBy: '', changeNote: '' })
  /** One Idempotency-Key per daily dialog (a retry of the same dialog is the same request). */
  const dailyKey = useRef<string>(newIdempotencyKey())
  const [dialog, setDialog] = useState<OrderDialog | null>(null)
  const dialogRef = useRef<OrderDialog | null>(null)
  dialogRef.current = dialog
  const [dialogProblem, setDialogProblem] = useState<Phrase | null>(null)
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState<OrderRecordModel['notice']>(null)
  const [changed, setChanged] = useState<{ at: string } | null>(null)
  const [check, setCheck] = useState<SendCheckState>({ status: 'loading' })
  const [fields, setFields] = useState({ cc: '', subject: '', message: '' })
  const [sending, setSending] = useState(false)
  const [sendProblem, setSendProblem] = useState<string | null>(null)
  // B-TH-202 (the brand wall): the recipient rule held an address back; the person's recorded "Send outside this customer".
  const [sendOutside, setSendOutside] = useState<SendOutside | null>(null)
  const [sendResult, setSendResult] = useState<DocumentSendModel['result']>(null)
  // owr-ov-f1 (BLOCKS F6–F9): the send's stops this person may pass with a reason, and whether it is "Mark as sent (outside the app)".
  // owr-ov-fweb (BLOCKS F12): or Change once goods came (`change`).
  const [override, setOverride] = useState<{ warnings: OverrideWarning[]; outside: boolean; change?: true } | null>(null)
  const [preview, setPreview] = useState<{ src: Uint8Array | null; problem: string | null }>({ src: null, problem: null })
  const sendKey = useRef<string | null>(null)
  const today = todayIn(pageTimeZone())

  // fx-10 (end check): the page never goes back to an older version of its order (olderRead). A live re-read that left
  // before a write and answered after it put the order as it was back (GitHub run 44446419997, the browser flow's 08-buy:
  // the re-read left 8 ms after line 10's save, read version 2 and answered after the save's version 3), so line 20's save
  // sent version 2 and was refused as changed (409). On a slow network a person hits it the same way. Such a read is dropped:
  // the write's own answer is newer, and its event reads the order again.
  const setValue = useCallback((next: PurchaseOrder): boolean => {
    if (olderRead(current.current, next)) return false
    current.current = next
    setOrder({ status: 'ready', value: next })
    return true
  }, [])

  const loadParts = useCallback(() => {
    getAnswer(api, orderId)
      .then((value) => setAnswer(part(value)))
      .catch((error: unknown) => setAnswer({ value: null, problem: readProblem(error) }))
    getRevisions(api, orderId, locale)
      .then((value) => setRevisions(part(value)))
      .catch((error: unknown) => setRevisions({ value: null, problem: readProblem(error) }))
    getReminders(api, orderId)
      .then((value) => setReminders(part(value)))
      .catch((error: unknown) => setReminders({ value: null, problem: readProblem(error) }))
    if (can.stockView)
      receiptsOf(api, orderId)
        .then((value) => setReceipts(part(value)))
        .catch((error: unknown) => setReceipts({ value: null, problem: readProblem(error) }))
  }, [api, orderId, can.stockView, locale])

  const load = useCallback(async () => {
    try {
      const next = await getOrder(api, orderId)
      if (!setValue(next)) return // fx-10: an older read than the page holds
      setChanged(null)
      loadParts()
    } catch (error) {
      if (isApiError(error) && error.kind === 'not_found') setOrder({ status: 'not_found' })
      else if (isApiError(error) && error.kind === 'forbidden') setOrder({ status: 'forbidden' })
      else setOrder({ status: 'error', problem: readProblem(error) })
    }
  }, [api, orderId, setValue, loadParts])

  useEffect(() => {
    void load()
  }, [load])

  // Live: this order's events (and receipts against it) read it again; a dialog open → "changed · Reload".
  const reread = useCoalesced(() => void load(), 700)
  // B-W2b-333: a depth dialog (or the chase) open keeps what it read: the page says it changed, as for its own dialogs.
  const depthOpen = useRef(false)
  const live = useLive(
    (change) => {
      const mine = change.fields.purchaseOrderId === orderId
      if (!mine || !(change.type.startsWith('purchase_order.') || change.type.startsWith('inventory.receipt_'))) return
      if ((dialogRef.current && dialogRef.current.kind !== 'supplierView') || depthOpen.current) void (change.own || setChanged({ at: new Date().toISOString() }))
      else reread()
    },
    () => void load(),
  )

  const version = () => current.current?.version ?? 1

  // B-W2b-333: the depth parts follow the order's version (every write moves it) and read it again after their own writes.
  const depthPart = useOrderDepth({
    api,
    orderId,
    order: order.status === 'ready' ? order.value : null,
    permissions: session.permissions,
    prefix,
    tab,
    today,
    onChanged: () => void load(),
    onNotice: (words) => setNotice({ tone: 'success', words }),
  })
  const sayDepth = useT(DEPTH)
  depthOpen.current = depthPart.model.dialog !== null || depthPart.model.chase !== null

  /** One write; the order it answers replaces the page's, then the parts are read again. */
  const write = useCallback(
    async (run: () => Promise<PurchaseOrder | null>, success: Phrase | null, pathWords?: Parameters<typeof writeProblem>[1]) => {
      if (busy) return false
      setBusy(true)
      setNotice(null)
      setDialogProblem(null)
      try {
        const next = await run()
        if (next) setValue(next)
        setDialog(null)
        if (success) setNotice({ tone: 'success', words: success })
        loadParts()
        return true
      } catch (error) {
        const words = writeProblem(error, pathWords)
        if (dialogRef.current) setDialogProblem(words)
        else setNotice({ tone: 'danger', words })
        if (isApiError(error) && error.kind === 'conflict') void load()
        return false
      } finally {
        setBusy(false)
      }
    },
    [busy, load, loadParts, setValue],
  )

  // ---- the send dialog ---------------------------------------------------------------------------------------------------

  const openSend = useCallback(() => {
    setDialog({ kind: 'send' })
    setSendExtra({ confirmBy: '', changeNote: '' })
    setSendResult(null)
    setSendProblem(null)
    sendKey.current = newIdempotencyKey()
    setCheck({ status: 'loading' })
    setPreview({ src: null, problem: can.cost ? null : t('po.send.previewNeedsCost') })
    sendCheck(api, orderId)
      .then((value) => {
        setCheck({ status: 'ready', value })
        setFields((current) => ({ ...current, subject: current.subject || value.subject }))
        // The PDF as it would leave, in the supplier's language (it prints the prices: only with the cost grain).
        if (can.cost)
          previewBytes(api, orderId, value.language)
            .then((src) => setPreview({ src, problem: null }))
            .catch((error: unknown) => setPreview({ src: null, problem: t(isApiError(error) && error.kind === 'conflict' ? 'po.send.previewNeeds' : readProblem(error)) }))
      })
      .catch((error: unknown) => setCheck({ status: 'error', problem: t(readProblem(error)) }))
  }, [api, orderId, t, can.cost])

  const send = useCallback(async (options: { override?: OverrideInput; outside?: boolean } = {}) => {
    const loaded = current.current
    if (!loaded || sending || check.status !== 'ready') return
    setSending(true)
    setSendProblem(null)
    try {
      const cc = parseCc(fields.cc).valid
      // B-W2a-69: the confirm-by chosen (else the API's default: 48 h, longer by the supplier's closed days) and a later revision's note.
      const confirmBy = sendExtra.confirmBy && sendExtra.confirmBy !== check.value.confirmBy ? sendExtra.confirmBy : null
      const changeNote = loaded.revision > 1 && sendExtra.changeNote.trim() ? sendExtra.changeNote.trim() : null
      const answer = await sendOrder(
        api,
        orderId,
        {
          version: loaded.version,
          ...(cc.length ? { cc } : {}),
          subject: fields.subject.trim() || null,
          message: fields.message.trim() || null,
          ...(confirmBy ? { confirmBy } : {}),
          ...(changeNote ? { changeNote } : {}),
          ...(sendOutside?.checked ? { sendOutside: true as const } : {}),
          // owr-ov-f1: "Mark as sent (outside the app)" and the stops passed with a reason.
          ...(options.outside ? { outside: true as const } : {}),
          ...(options.override ? { override: options.override } : {}),
        },
        sendKey.current ?? newIdempotencyKey(),
      )
      setValue(answer.order)
      setOverride(null)
      // B-W2b-333: 202 — a switched-on approval rule asked a yes first; nothing was sent (the record's banner names who decides).
      if (isWaitingSend(answer)) {
        setDialog(null)
        setNotice({ tone: 'info', words: phrase(`${DEPTH_PREFIX}approval.asked`, { approver: answer.approval.approver?.name ?? '' }) })
        depthPart.reload()
        loadParts()
        return
      }
      // owr-ov-f1 (BLOCKS F6): marked sent outside the app: nothing was mailed; the record says so.
      if (answer.sent.outside) {
        setDialog(null)
        setNotice({ tone: 'success', words: phrase('po.outside.done', { number: answer.order.number }) })
        loadParts()
        return
      }
      setSendResult({ delivery: answer.delivery, to: answer.sent.to ?? '', at: answer.sent.sentAt, linkUntil: answer.sent.link?.expiresAt ?? null })
      loadParts()
    } catch (error) {
      // owr-ov-f1 (the override kit): stops this person may pass: the "Do it anyway…" window asks why (a new key: a new try).
      const warnings = overrideWarningsOf(error)
      if (warnings) {
        setOverride({ warnings: sendWarningsInWords(warnings, (key) => t(key)), outside: options.outside === true })
        sendKey.current = newIdempotencyKey()
        return
      }
      setOverride(null)
      // B-TH-202: an address of another customer or supplier: the dialog asks "Send outside this customer" (a new key: a new try).
      const outside = outsideRefusalOf(error)
      if (outside && !outside.hidden) {
        setSendOutside({ lines: outside.lines, checked: false })
        sendKey.current = newIdempotencyKey()
        return
      }
      const words = writeProblem(error, (paths, info) => (paths.some((path) => path.includes('confirmBy')) ? phrase('purchasing-orders:send.confirmByRefused') : info.kind === 'conflict' ? phrase('po.send.refused') : null))
      setSendProblem(words.key.startsWith('purchasing-orders:') ? td(words.key.slice('purchasing-orders:'.length), words.params) : t(words.key, words.params))
      sendKey.current = newIdempotencyKey()
      if (isApiError(error) && error.kind === 'conflict') {
        void load()
        sendCheck(api, orderId)
          .then((value) => setCheck({ status: 'ready', value }))
          .catch(() => undefined)
      }
    } finally {
      setSending(false)
    }
  }, [api, orderId, sending, check, fields, sendExtra, setValue, loadParts, load, t, td, depthPart])

  const recordHref = `${prefix}/purchasing/orders/${orderId}`
  const sendModel: DocumentSendModel | null =
    dialog?.kind === 'send' && order.status === 'ready'
      ? sendModelOf(
          {
            order: order.value,
            check,
            fields,
            sending,
            problem: sendProblem,
            outside: sendOutside,
            result: sendResult,
            canSend: can.poSend,
            recordHref,
            timeZone: pageTimeZone(),
            preview: { src: preview.src, problem: preview.problem, openHref: can.cost && check.status === 'ready' ? previewHref(orderId, check.value.language) : null },
            depthWords: (key) => sayDepth(key),
          },
          t,
        )
      : null

  // ---- lines -------------------------------------------------------------------------------------------------------------

  const searchMaterials = useCallback(
    (text: string) => {
      setDialog((open) => (open?.kind === 'line' ? { kind: 'line', draft: { ...open.draft, materialQuery: text, materials: null, materialProblem: null } } : open))
      findMaterials(api, text)
        .then((materials) => setDialog((open) => (open?.kind === 'line' && open.draft.materialQuery === text ? { kind: 'line', draft: { ...open.draft, materials } } : open)))
        .catch((error: unknown) => setDialog((open) => (open?.kind === 'line' && open.draft.materialQuery === text ? { kind: 'line', draft: { ...open.draft, materials: [], materialProblem: readProblem(error) } } : open)))
    },
    [api],
  )

  const pickMaterial = useCallback(
    async (id: string | null) => {
      if (!id) {
        setDialog((open) => (open?.kind === 'line' ? { kind: 'line', draft: { ...open.draft, material: null, itemColourId: '' } } : open))
        return
      }
      try {
        const material = await getMaterial(api, id)
        setDialog((open) =>
          open?.kind === 'line'
            ? {
                kind: 'line',
                draft: {
                  ...open.draft,
                  material,
                  uom: material.purchaseUom,
                  itemColourId: material.colours.filter((colour) => colour.status === 'ACTIVE').length === 1 ? material.colours.find((colour) => colour.status === 'ACTIVE')!.id : '',
                  oneDyeBatch: material.kind === 'LEATHER',
                  needDate: open.draft.needDate || current.current?.requestedDate || '',
                },
              }
            : open,
        )
      } catch (error) {
        setDialog((open) => (open?.kind === 'line' ? { kind: 'line', draft: { ...open.draft, materialProblem: readProblem(error) } } : open))
      }
    },
    [api],
  )

  const editLineDialog = useCallback(
    async (lineId: string) => {
      const line = current.current?.lines.find((entry) => entry.id === lineId)
      if (!line) return
      const draft: LineDraft = {
        ...NEW_LINE,
        lineId,
        materials: [],
        itemColourId: line.itemColourId ?? '',
        quantity: quantityInField(line.quantity, locale),
        uom: line.uom,
        unitPrice: quantityInField(line.unitPrice, locale),
        needDate: line.needDate,
        grade: line.grade ?? '',
        thicknessMinMm: line.thicknessMinMm ?? '',
        thicknessMaxMm: line.thicknessMaxMm ?? '',
        oneDyeBatch: line.oneDyeBatch,
        areaTolerancePct: line.areaTolerancePct ?? '',
        supplierArticleCode: line.supplierArticleCode ?? '',
        supplierColourCode: line.supplierColourCode ?? '',
        note: line.note ?? '',
      }
      setDialogProblem(null)
      setDialog({ kind: 'line', draft })
      try {
        const material = await getMaterial(api, line.itemId)
        setDialog((open) => (open?.kind === 'line' && open.draft.lineId === lineId ? { kind: 'line', draft: { ...open.draft, material } } : open))
      } catch (error) {
        setDialog((open) => (open?.kind === 'line' ? { kind: 'line', draft: { ...open.draft, materialProblem: readProblem(error) } } : open))
      }
    },
    [api, locale],
  )

  const saveLine = useCallback(async () => {
    if (dialog?.kind !== 'line' || !dialog.draft.material) return
    const draft = dialog.draft
    const material = draft.material!
    const leather = material.kind === 'LEATHER'
    const text = (value: string) => (value.trim() ? value.trim() : null)
    const fields = {
      uom: draft.uom || undefined,
      ...(can.cost && draft.unitPrice.trim() ? { unitPrice: readQuantity(draft.unitPrice, 6) ?? '' } : {}),
      supplierArticleCode: text(draft.supplierArticleCode),
      supplierColourCode: text(draft.supplierColourCode),
      note: text(draft.note),
      ...(leather ? { grade: text(draft.grade), thicknessMinMm: text(draft.thicknessMinMm), thicknessMaxMm: text(draft.thicknessMaxMm), oneDyeBatch: draft.oneDyeBatch, areaTolerancePct: text(draft.areaTolerancePct) } : {}),
    }
    const pathWords: Parameters<typeof writeProblem>[1] = (paths) => {
      if (paths.some((path) => path.includes('quantity'))) return phrase('po.lineForm.badQuantity')
      if (paths.some((path) => path.includes('needDate'))) return phrase('po.lineForm.badDate')
      if (paths.some((path) => path.includes('thickness') || path.includes('Tolerance') || path.includes('grade') || path.includes('oneDyeBatch'))) return phrase('po.lineForm.badLeather')
      if (paths.some((path) => path.includes('unitPrice'))) return phrase('po.lineForm.badPrice')
      return null
    }
    if (draft.lineId) {
      await write(() => editLine(api, orderId, draft.lineId!, version(), { ...fields, quantity: readQuantity(draft.quantity) ?? '', needDate: draft.needDate }), phrase('po.notice.lineSaved'), pathWords)
    } else {
      await write(() => addLine(api, orderId, version(), { itemId: material.id, quantity: readQuantity(draft.quantity) ?? '', needDate: draft.needDate, ...(draft.itemColourId ? { itemColourId: draft.itemColourId } : {}), ...fields }), phrase('po.notice.lineAdded'), pathWords)
    }
  }, [api, can.cost, dialog, orderId, write])

  const removeLines = useCallback(async () => {
    if (dialog?.kind !== 'removeLines') return
    const ids = dialog.lineIds
    await write(
      async () => {
        let latest: PurchaseOrder | null = current.current
        for (const id of ids) {
          latest = await removeLine(api, orderId, id, latest?.version ?? version())
          current.current = latest
        }
        return latest
      },
      phrase('po.notice.linesRemoved', { count: ids.length }),
      (_paths, info) => (info.kind === 'conflict' ? phrase('po.remove.planRefused') : null),
    )
  }, [api, dialog, orderId, write])

  // ---- header, link, cancel, proposal ---------------------------------------------------------------------------------------

  const saveDetails = useCallback(async () => {
    if (dialog?.kind !== 'details' || !current.current) return
    const draft = dialog.draft
    const before = detailsOf(current.current)
    const text = (value: string) => (value.trim() ? value.trim() : null)
    const draftOrder = current.current.status === 'DRAFT'
    const fields = {
      ...(draftOrder && draft.requestedDate !== before.requestedDate ? { requestedDate: draft.requestedDate || null } : {}),
      ...(draftOrder && draft.incoterms !== before.incoterms ? { incoterms: text(draft.incoterms) } : {}),
      ...(draftOrder && draft.paymentTerms !== before.paymentTerms ? { paymentTerms: text(draft.paymentTerms) } : {}),
      ...(draftOrder && draft.note !== before.note ? { note: text(draft.note) } : {}),
      ...(draft.internalNote !== before.internalNote ? { internalNote: text(draft.internalNote) } : {}),
    }
    if (Object.keys(fields).length === 0) {
      setDialog(null)
      return
    }
    await write(() => updateOrder(api, orderId, version(), fields), phrase('po.notice.detailsSaved'))
  }, [api, dialog, orderId, write])

  const newLink = useCallback(async () => {
    const message = dialog?.kind === 'newLink' ? dialog.message : ''
    await write(
      async () => (await sendNewLink(api, orderId, { version: version(), message: message.trim() || null })).order,
      phrase('po.notice.linkSent', { email: current.current?.contact?.email ?? '' }),
      (_paths, info) => (info.kind === 'conflict' ? phrase('po.newLink.refused') : null),
    )
  }, [api, dialog, orderId, write])

  // ---- B-W2a-69: the changes after the send ---------------------------------------------------------------------------------

  /** The reach of a cancel or a close short, read into the open dialog (never drawn as allowed before it is there). */
  const readReach = useCallback(
    (action: ReachAction, lineIds: string[]) => {
      getReach(api, orderId, action, lineIds)
        .then((value) =>
          setDialog((open) => (open && (open.kind === 'cancelOrder' || open.kind === 'endLines') ? { ...open, reach: { status: 'ready', value } } : open)),
        )
        .catch((error: unknown) => setDialog((open) => (open && (open.kind === 'cancelOrder' || open.kind === 'endLines') ? { ...open, reach: { status: 'error', problem: readProblem(error) } } : open)))
    },
    [api, orderId],
  )

  const openDaily = useCallback((next: OrderDialog) => {
    dailyKey.current = newIdempotencyKey()
    setDialogProblem(null)
    setDialog(next)
  }, [])

  const openCancel = useCallback(() => {
    openDaily({ kind: 'cancelOrder', reason: '', message: '', reach: { status: 'loading' } })
    readReach('CANCEL_ORDER', [])
  }, [openDaily, readReach])

  const openEnd = useCallback(
    (action: 'CANCEL_LINES' | 'CLOSE_SHORT', lineIds: string[]) => {
      openDaily({ kind: 'endLines', action, lineIds, reason: '', message: '', reach: { status: 'loading' } })
      readReach(action, lineIds)
    },
    [openDaily, readReach],
  )

  const dailyRefusal: Parameters<typeof writeProblem>[1] = (paths, info) => {
    if (paths.some((path) => path.includes('confirmBy'))) return phrase('purchasing-orders:confirmBy.refused')
    if (paths.some((path) => path.startsWith('body/reason'))) return phrase('po.cancel.reasonNeeded')
    if (info.kind === 'conflict') return phrase('purchasing-orders:refused.changed')
    return null
  }

  const confirmCancel = useCallback(async () => {
    if (dialog?.kind !== 'cancelOrder') return
    const { reason, message } = dialog
    await write(
      async () => (await cancelOrder(api, orderId, { version: version(), reason: reason.trim(), message: message.trim() || null })).order,
      phrase(current.current?.status === 'DRAFT' ? 'po.notice.cancelledDraft' : 'po.notice.cancelled'),
      dailyRefusal,
    )
  }, [api, dialog, orderId, write])

  const confirmEnd = useCallback(async () => {
    if (dialog?.kind !== 'endLines') return
    const { action, lineIds, reason, message } = dialog
    const count = lineIds.length
    await write(
      async () => (await endLines(api, orderId, action === 'CLOSE_SHORT' ? 'close-short' : 'cancel', { version: version(), lineIds, reason: reason.trim(), message: message.trim() || null }, dailyKey.current)).order,
      phrase(action === 'CLOSE_SHORT' ? 'purchasing-orders:notice.closedShort' : 'purchasing-orders:notice.linesCancelled', { count }),
      dailyRefusal,
    )
  }, [api, dialog, orderId, write])

  const startChange = useCallback(async (passed?: OverrideInput) => {
    if (dialog?.kind !== 'change' && dialog?.kind !== 'counter') return
    const counter = dialog.kind === 'counter'
    const note = dialog.note.trim() || null
    // owr-ov-fweb (BLOCKS F12, the override kit): once goods came the API asks why (409 override/CHANGE_AFTER_GOODS): the
    // "Do it anyway…" window opens over the dialog, and its reason sends Change again (a new key: a new try).
    const caught: { warnings: OverrideWarning[] | null } = { warnings: null }
    const done = await write(
      async () => {
        try {
          return counter
            ? (await counterPropose(api, orderId, { version: version(), note }, dailyKey.current)).order
            : (await changeOrder(api, orderId, { version: version(), note, ...(passed ? { override: passed } : {}) }, dailyKey.current)).order
        } catch (error) {
          if (!counter) caught.warnings = overrideWarningsOf(error)
          throw error
        }
      },
      phrase(counter ? 'purchasing-orders:notice.countered' : 'purchasing-orders:notice.changed', { revision: (current.current?.revision ?? 1) + 1 }),
      dailyRefusal,
    )
    if (caught.warnings) {
      setDialogProblem(null)
      dailyKey.current = newIdempotencyKey()
      setOverride({ warnings: changeWarningsInWords(caught.warnings, (key) => t(key)), outside: false, change: true })
      return
    }
    if (done) setOverride(null)
    router.replace(`${recordHref}?tab=lines`)
  }, [api, dialog, orderId, write, router, recordHref, t])

  const moveDeadline = useCallback(async () => {
    if (dialog?.kind !== 'confirmBy' || !dialog.confirmBy) return
    const confirmBy = dialog.confirmBy
    await write(async () => moveConfirmBy(api, orderId, version(), confirmBy), phrase('purchasing-orders:notice.confirmByMoved'), dailyRefusal)
  }, [api, dialog, orderId, write])

  const remindNow = useCallback(async () => {
    if (dialog?.kind !== 'remind') return
    const message = dialog.message.trim() || null
    await write(async () => (await remind(api, orderId, { version: version(), message }, dailyKey.current)).order, phrase('purchasing-orders:notice.reminded', { email: current.current?.contact?.email ?? '' }), dailyRefusal)
  }, [api, dialog, orderId, write])

  const accept = useCallback(async () => {
    if (dialog?.kind !== 'accept') return
    const message = dialog.message
    await write(async () => (await acceptProposal(api, orderId, version(), message)).order, phrase('po.notice.accepted'), (_paths, info) => (info.kind === 'conflict' ? phrase('po.review.refused') : null))
  }, [api, dialog, orderId, write])

  const refuse = useCallback(async () => {
    if (dialog?.kind !== 'refuse') return
    const note = dialog.note
    await write(async () => (await refuseProposal(api, orderId, version(), note)).order, phrase('po.notice.refused'), (_paths, info) => (info.kind === 'conflict' ? phrase('po.review.refused') : null))
  }, [api, dialog, orderId, write])

  // owr-ov-f1 (BLOCKS F15): the supplier's confirmation by e-mail, PDF or phone, recorded by the office (one key per dialog).
  const confirmByOffice = useCallback(async () => {
    const loaded = current.current
    if (dialog?.kind !== 'confirmation' || !loaded) return
    const body = confirmationBodyOf(loaded, dialog.draft)
    await write(async () => (await recordConfirmation(api, orderId, body, dailyKey.current)).order, phrase('po.confirmOffice.done'), (_paths, info) => (info.kind === 'conflict' ? phrase('po.confirmOffice.refused') : null))
  }, [api, dialog, orderId, write])

  const openSupplierView = useCallback(() => {
    setDialog({ kind: 'supplierView', view: { status: 'loading' } })
    getSupplierView(api, orderId)
      .then((view) => setDialog((open) => (open?.kind === 'supplierView' ? { kind: 'supplierView', view: { status: 'ready', value: view } } : open)))
      .catch((error: unknown) => setDialog((open) => (open?.kind === 'supplierView' ? { kind: 'supplierView', view: { status: 'error', problem: readProblem(error) } } : open)))
  }, [api, orderId])

  const download = useCallback(
    async (fileId: string) => {
      try {
        const answer = await downloadLink(api, fileId)
        window.open(answer.download.url, '_blank', 'noopener')
      } catch (error) {
        setNotice({ tone: 'danger', words: phrase(readProblem(error)) })
      }
    },
    [api],
  )

  // ?tab=lines&edit=details (a send check's Fix link): the details dialog, once the order is there; ?cancel=1 (the list's
  // row verb Cancel): the cancel dialog with its reach.
  useEffect(() => {
    if (params?.get('edit') === 'details' && order.status === 'ready' && !dialog) setDialog({ kind: 'details', draft: detailsOf(order.value) })
    if (params?.get('cancel') === '1' && order.status === 'ready' && !dialog) openCancel()
    // B-W2b-333: the list's row verbs (Resend link, Duplicate, Chase) and a send check's Fix link (the rate at order).
    if (params?.get('newLink') === '1' && order.status === 'ready' && !dialog && order.value.status === 'SENT') setDialog({ kind: 'newLink', message: '' })
    if (params?.get('duplicate') === '1' && order.status === 'ready' && !depthPart.model.dialog) depthPart.actions.onDialog?.({ kind: 'duplicate', draft: { lineIds: copyableLines(order.value).map((line) => line.id), needDate: '' } })
    if (params?.get('chase') === '1' && order.status === 'ready' && !depthPart.model.chase) depthPart.actions.chase?.onOpen?.()
    if (params?.get('edit') === 'rate' && order.status === 'ready' && !depthPart.model.dialog && depthPart.model.depth.value?.currency.takesRate) depthPart.actions.onDialog?.({ kind: 'rate', rate: depthPart.model.depth.value.currency.rateAtOrder ?? '' })
    const copiedFrom = params?.get('copiedFrom')
    if (copiedFrom && order.status === 'ready') {
      setNotice({ tone: 'success', words: phrase(`${DEPTH_PREFIX}notice.copied`, { number: copiedFrom }) })
      router.replace(`${recordHref}?tab=${tab}`)
    }
  }, [params, order.status, depthPart.model.depth.value?.currency.takesRate])

  const model: OrderRecordModel = {
    prefix,
    can,
    tab,
    order,
    answer,
    receipts,
    revisions,
    reminders,
    sendExtra: dialog?.kind === 'send' ? sendExtra : null,
    sendFacts: dialog?.kind === 'send' && check.status === 'ready' ? { confirmBy: check.value.confirmBy ?? null, changes: check.value.changes ?? null } : null,
    now: new Date().toISOString(),
    send: sendModel,
    previewHref: can.cost && order.status === 'ready' && order.value.status === 'DRAFT' ? previewHref(orderId) : null,
    live,
    personId: session.user.id, // B-TH-263
    changed,
    notice,
    busy,
    dialog,
    dialogProblem,
    timeZone: pageTimeZone(),
    today,
    depth: depthPart.model,
  }

  // B-TH-263: the docked thread (Head with Activity's doors, files line — the frozen PDFs among the order's files —, Files view, feed,
  // box), the order's own supplier only.
  const value = order.status === 'ready' ? order.value : null
  const record = value ? { type: 'PurchaseOrder', id: value.id, companyId: value.companyId, siteId: value.siteId } : null
  const title = value ? `${value.number} · ${value.supplier.name}` : ''

  return (
    <>
      <OrderRecordView
        model={model}
        thread={value && record ? <OfficeRecordThread docked record={record} title={title} recordLabel={value.number} party={{ id: value.partyId, name: value.supplier.name }} partyRole="supplier" /> : null}
        mailState={value ? <PaperMailState record={{ type: 'PurchaseOrder', id: value.id }} /> : null}
        // B-TH-280: the order's custom fields at the end of its first tab (Lines), as the old panels drew them above theirs.
        fields={value && tab === 'lines' ? <RecordCustomFields record={{ type: 'PurchaseOrder', id: value.id }} title={value.number} /> : null}
        invoices={order.status === 'ready' && session.permissions.includes('payables.view') ? <PoInvoices orderId={order.value.id} prefix={prefix} /> : null}
        actions={{
          onRetry: () => void load(),
          onReload: () => void load(),
          onDialog: (next) => {
            setDialogProblem(null)
            if (next?.kind === 'send') openSend()
            else setDialog(next)
            // owr-ov-f1 (BLOCKS F15): a new confirmation dialog writes with its own key.
            if (next?.kind === 'confirmation' && dialog?.kind !== 'confirmation') dailyKey.current = newIdempotencyKey()
            if (next === null && (params?.get('edit') || params?.get('cancel') || params?.get('newLink'))) router.replace(`${recordHref}?tab=${tab}`)
            if (next && isDailyDialog(next) && (!dialog || dialog.kind !== next.kind)) dailyKey.current = newIdempotencyKey()
            if (next?.kind === 'review' && !answer.value) loadParts()
          },
          onDismissNotice: () => setNotice(null),
          onSend: {
            onField: (field, value) => {
              setFields((current) => ({ ...current, [field]: value }))
              // B-TH-202: a changed copy line asks the recipient rule again.
              if (field === 'cc') setSendOutside(null)
            },
            onSendOutside: (checked) => setSendOutside((current) => (current ? { ...current, checked } : current)),
            onSend: () => void send(),
            // owr-ov-f1 (BLOCKS F6): the first press names the warnings (409); the window asks how it was placed.
            onMarkOutside: () => void send({ outside: true }),
            onRetryChecks: openSend,
            onNewLink: () => setDialog({ kind: 'newLink', message: '' }),
          },
          onNewLink: () => void newLink(),
          onAccept: () => void accept(),
          onRefuse: () => void refuse(),
          onRecordConfirmation: () => void confirmByOffice(),
          onSaveDetails: () => void saveDetails(),
          onDetails: (draft) => setDialog({ kind: 'details', draft }),
          line: {
            onChange: (draft) => setDialog({ kind: 'line', draft }),
            onMaterialQuery: searchMaterials,
            onMaterial: (id) => void pickMaterial(id),
            onSave: () => void saveLine(),
          },
          depth: {
            ...depthPart.actions,
            // The list's address terms are dropped once the dialog they opened closes.
            onDialog: (next) => {
              depthPart.actions.onDialog?.(next)
              if (next === null && (params?.get('duplicate') || params?.get('edit') === 'rate')) router.replace(`${recordHref}?tab=${tab}`)
            },
            chase: {
              ...depthPart.actions.chase,
              onClose: () => {
                depthPart.actions.chase?.onClose?.()
                if (params?.get('chase')) router.replace(`${recordHref}?tab=${tab}`)
              },
            },
          },
          onRemoveLines: () => void removeLines(),
          onEditLine: (lineId) => void editLineDialog(lineId),
          onAddLine: () => {
            setDialogProblem(null)
            setDialog({ kind: 'line', draft: { ...NEW_LINE } })
            searchMaterials('')
          },
          onSupplierView: openSupplierView,
          onRetryPart: () => loadParts(),
          daily: {
            onSendExtra: setSendExtra,
            onChange: () => void startChange(),
            onCounter: () => void startChange(),
            onCancelOrder: openCancel,
            onConfirmCancel: () => void confirmCancel(),
            onEndLines: openEnd,
            onConfirmEnd: () => void confirmEnd(),
            onConfirmBy: () => void moveDeadline(),
            onRemind: () => void remindNow(),
            onOpenRevision: (fileId) => void download(fileId),
          },
        }}
      />
      {/* owr-ov-f1 (the override kit, BLOCKS F6–F9): the send's stops this person may pass, with a reason kept in the history;
          owr-ov-fweb (BLOCKS F12): and Change once goods came. */}
      <DoItAnywayWindow
        open={override !== null}
        onClose={() => setOverride(null)}
        warnings={override?.warnings ?? []}
        act={
          override?.change
            ? { words: t('po.override.change'), run: (passed) => void startChange(passed), busy }
            : { words: t(override?.outside ? 'po.outside.act' : 'po.override.send'), run: (passed) => void send({ override: passed, outside: override?.outside === true }), busy: sending }
        }
      />
    </>
  )
}
