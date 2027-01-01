'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useToast } from '@nexus/ui/components'
import { useMailNow } from '../../../../lib/mail-now/context'
import { usePathname, useSearchParams } from 'next/navigation'
import { newIdempotencyKey } from '../../../../lib/api/client'
import { isApiError } from '../../../../lib/api/errors'
import type { OverrideInput } from '@nexus/factory-domain/core/overrides'
import { useLocale, useT } from '../../../../lib/i18n/provider'
// owr-ov-d1 (BLOCKS D15, D41): the override kit's window — warnings that may be passed, the act sent again with the reason.
import { overrideWarningsOf, type OverrideWarning } from '../../../../lib/window-shell/override'
import { DoItAnywayWindow } from '../../../../lib/window-shell/view/DoItAnywayWindow'
import { useOfficeApi, useOfficeSession } from '../../../../lib/session/context'
import { WithMessages } from '../../../../record-panels/i18n'
import {
  addLines,
  addParcel,
  annulDdt,
  attachDocuments,
  buyLabels,
  cancelShipment,
  changeLine,
  changeParcel,
  ddtPdfLink,
  fileLink,
  getDdt,
  getDocuments,
  getLabels,
  getShipment,
  getTracking,
  issueDdt,
  listDdts,
  makePackingList,
  markPacked,
  voidLabel,
  placeLine,
  previewDdt,
  previewDdtPdf,
  printDdtAgain,
  printLabels,
  readyToShip,
  removeLine,
  removeParcel,
  sendDocumentLink,
  shipShipment,
  unpack,
  updateShipment,
  // B-W2a-71
  completeEvidence,
  filePaper,
  getEvidence,
  listPackingLists,
  orderBackorder,
  reopenEvidence,
  setEvidenceNeeded,
  setFreight,
  voidLabels,
  type Backorder,
  type Evidence,
  type PackingListVersion,
  type Voided,
  type VoidedOne,
  type Bought,
  type Ddt,
  type DdtPreview,
  type DdtRow,
  type Documents,
  type Labels,
  type ReadyOrder,
  type SentLinks,
  type Shipment,
  type Tracking,
  // F-OP-130 (order page N6)
  orderCandidates,
  type OrderCandidates,
  // owr-b-69 (BLOCKS D44, D47)
  readUndo,
  undoDelivered,
  undoShipped,
  type UndoRead,
} from '../api'
import { openPresigned, presignedBytes } from '../files'
import { useCoalesced, useLive } from '../hooks'
import { olderRead } from '../../../../lib/records/older-read' // fx-11: a read older than the record held is dropped
import { abilitiesOf, ddtFormFor, ddtRequestOf, hasLeft, knownIds, liveTouches, readProblem, tabOf, writeProblem, type DdtForm, type RecordTab } from '../model'
import { shipmentOrders } from '../model' // F-OP-130 (order page N6)
// F-OS-203 (order SHIPMENTS tab): an order off a shared DRAFT in ONE command; hand over at a time.
import { takeOffOrder } from '../queue/move/api'
import { handOverBody } from './hand-over'
import { voidPlan } from '../daily-model' // owr-b-68 (D42): the labels voided after leaving
import { PART_LOADING, type Loaded, type Part, type PdfPart, type RecordDialog, type ShipmentRecordModel } from './record-model'
import { ShipmentRecordView } from './view/ShipmentRecordView'
// B-W2b-170
import { TrackingLinkCard } from '../tracking-link/TrackingLinkCard'
import { BoxesCard } from '../boxes/BoxesCard' // box labels with a QR: each box received, on Carrier & tracking
// B-W2b-410
import { useRecordDepth } from '../queue/record-depth'
import type { Passed } from '../../leaving/door'
import { LEAVING_NS } from '../../leaving/model'
import { useDoor } from '../../leaving/use-door'
import { readPapers, type Papers } from '../../papers-needed/api'
import { PAPERS_NS } from '../../papers-needed/model'
import { useAskForPaper } from '../../papers-needed/use-ask'
import { PapersList } from '../../papers-needed/view/PapersList'
import { openPdfWhenMade } from '../../box-labels/open-pdf'
import { papersOf, takeBackPack } from '../../pack-window/api'
import { PaperBackWindow } from '../../pack-window/PaperBackWindow'
import { packProblem, PACK_NS } from '../../pack-window/model'
import { PAGE_NS } from '../page/model'
import { OnePageView } from '../page/view/OnePageView'
import { ShipmentWindow } from '../window/ShipmentWindow'
import { pictureReader } from '../../../../lib/record-picture/api'
import { SentPieces } from '../../send-pieces/SentPieces'
import { useLeaving } from '../../leaving/use-leaving'
import { PackWindow } from '../../pack-window/PackWindow'
import { DEPTH_NS } from '../queue/shared/depth'
import { CREDIT_NS } from '../holds/view/CreditYes'
import { DOOR_NS } from '../queue/shared/door-words' // F-OS-203
// ---- B-TH-264: the docked thread on the shipment (RecordFrame; Activity's tools in its "⋯") ----
import { OfficeRecordThread } from '../../../_shared/record-thread/OfficeRecordThread'
// ---- owb-ss3 step 3.3: to our warehouse first (the SAME marks and window as the order's Shipments tab) and the payment warning ----
import { LegActWindow } from '../../../sales/orders/record/shipments/legs/LegActWindow'
import { legActsOf, legByShipment, shipRightsOf, type LegAct } from '../../../sales/orders/record/shipments/legs/model'
import { useOrderLegs } from '../../../sales/orders/record/shipments/legs/use-legs'
import { newLabelsPdf } from '../../../sales/orders/record/shipments/legs/api'
import { LegBanner } from '../../../sales/orders/record/shipments/legs/view/LegBanner'
import { withLegReason } from './doors'
import { undoAsked, undoDoneKey, undoGoKey, type UndoKind } from './doors' // owr-b-69 (BLOCKS D44, D47)

/**
 * `/w/<company>/warehouse/shipments/<id>` (SCR-067): loads the shipment (shipping.view; the API checks its company,
 * site and party) and the parts its tabs show by the person's rights — its DDTs (the live one in full, its PDF from the
 * fiscal archive with files.read; while none is live, the draft the server would issue: every DPR 472/1996 field, its
 * problems, the number it would take, and the draft's PDF with the SAMPLE banner), the carrier labels (shipping.pack),
 * the tracking, the documents that travel (the DoC and user information per style, the customer's links) — and does
 * what the view asks, one write at a time, each with the shipment's version as read (a 409 reads it again and says so).
 * Live: an event that names the shipment, its parcels or lines reads it again. B-W2a-71: the order's lines on this
 * shipment and its backorder, the packing list's versions, the intra-EU transport evidence; void every label, the freight
 * charged (by hand or back to the rule), the evidence papers (announce, send the bytes, confirm), complete / reopen /
 * needed.
 */
export function ShipmentRecord({ shipmentId }: { shipmentId: string }) {
  return (
    <WithMessages namespaces={['shipments', 'lists', 'records', DEPTH_NS, DOOR_NS /* F-OS-203: the dialogs it shares with the order's Shipments tab */, 'ship-ways' /* owb-ss3 */, 'order-life' /* owb-ss3: the At our warehouse chip */, LEAVING_NS, PAPERS_NS, PAGE_NS, PACK_NS, CREDIT_NS]}>
      <RecordContainer shipmentId={shipmentId} />
    </WithMessages>
  )
}

const part = <T,>(value: T): Part<T> => ({ value, problem: null })

/** The number to follow it by, and the courier's page when it says one. */
const numberOnIt = (shipment: Shipment, tracking: Tracking | null): { readonly number: string; readonly url: string | null } | null => {
  const parcel = tracking?.parcels.find((entry) => entry.trackingNumber)
  const number = parcel?.trackingNumber ?? shipment.parcels.find((entry) => entry.trackingNumber)?.trackingNumber ?? shipment.typedTrackingNumbers?.[0] ?? null
  return number ? { number, url: parcel?.trackingUrl ?? null } : null
}

function RecordContainer({ shipmentId }: { shipmentId: string }) {
  const api = useOfficeApi()
  const session = useOfficeSession()
  const pathname = usePathname()
  const params = useSearchParams()
  const tab = tabOf(params?.get('tab'))
  const prefix = pathname.replace(/\/warehouse\/shipments\/[^/]+\/?$/, '')
  const can = useMemo(() => abilitiesOf(session.permissions), [session.permissions])

  const [shipment, setShipment] = useState<Loaded<Shipment>>({ status: 'loading' })
  const current = useRef<Shipment | null>(null)
  const [ddts, setDdts] = useState<Part<DdtRow[]>>(PART_LOADING)
  const [ddt, setDdt] = useState<Part<Ddt> | null>(null)
  const [pdf, setPdf] = useState<PdfPart | null>(null)
  const [preview, setPreview] = useState<Part<DdtPreview> | null>(null)
  const [labels, setLabels] = useState<Part<Labels> | null>(can.pack ? PART_LOADING : null)
  const [tracking, setTracking] = useState<Part<Tracking> | null>(null)
  const [documents, setDocuments] = useState<Part<Documents>>(PART_LOADING)
  const [ready, setReady] = useState<Part<ReadyOrder[]> | null>(null)
  const [backorder, setBackorder] = useState<Part<Backorder[]>>(PART_LOADING)
  // F-OP-130 (order page N6): the orders that may join this DRAFT, and the one chosen with what it can still put on it.
  const [candidates, setCandidates] = useState<Part<OrderCandidates> | null>(null)
  const [picked, setPicked] = useState<ShipmentRecordModel['picked']>(null)
  const pickedRef = useRef<string | null>(null)
  const [packingLists, setPackingLists] = useState<Part<PackingListVersion[]>>(PART_LOADING)
  const [evidence, setEvidence] = useState<Part<Evidence>>(PART_LOADING)
  const [voided, setVoided] = useState<Voided | null>(null)
  const [undo, setUndo] = useState<UndoRead | null>(null) // owr-b-69 (BLOCKS D44, D47): the undo doors as the API reads them
  const [dialog, setDialog] = useState<RecordDialog | null>(null)
  const dialogRef = useRef<RecordDialog | null>(null)
  dialogRef.current = dialog
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState<ShipmentRecordModel['notice']>(null)
  const { toast } = useToast()
  // A refusal stands on top of a long page and its button may be far below: it is said where the person looks too.
  useEffect(() => {
    if (notice?.tone === 'danger') toast([t(notice.words.key, notice.words.params), notice.detail].filter(Boolean).join(' '), 'danger')
  }, [notice]) // once for each notice
  const [dialogProblem, setDialogProblem] = useState<ShipmentRecordModel['dialogProblem']>(null)
  const [changed, setChanged] = useState<{ at: string } | null>(null)
  const [ddtForm, setDdtForm] = useState<DdtForm | null>(null)
  const [bought, setBought] = useState<Bought | null>(null)
  const [sent, setSent] = useState<SentLinks | null>(null)
  // owb-ss3: the leg's window (It arrived at the warehouse · Send on to the customer) and the hand-over's warnings once refused.
  const [legAct, setLegAct] = useState<LegAct | null>(null)
  // owr-ov-d1 (BLOCKS D15 "The papers travel", D41 "Buy anyway, the carrier decides"): the act refused with warnings that may be
  // passed opens "Do it anyway…"; its press sends the act again with the reason.
  const locale = useLocale()
  const t = useT('shipments')
  const [overrideAsk, setOverrideAsk] = useState<{ readonly warnings: readonly OverrideWarning[]; readonly words: string; readonly run: (override: OverrideInput) => void } | null>(null)
  const askOverride = (words: string, run: (override: OverrideInput) => void) => (error: unknown): boolean => {
    const warnings = overrideWarningsOf(error)
    if (!warnings) return false
    setOverrideAsk({ warnings, words, run })
    return true
  }
  const packs = can.pack && can.manage
  // The one page: no part's address is open. Its papers are read with it, and again after every change.
  const onPage = params?.get('tab') == null
  const [papers, setPapers] = useState<Papers | null>(null)
  const pictures = useMemo(() => pictureReader(api), [api])
  const [packing, setPacking] = useState(false)
  const keys = useRef<Record<string, string>>({})
  const keyOf = (name: string) => (keys.current[name] ??= newIdempotencyKey())
  const dropKey = (name: string) => delete keys.current[name]

  // ---- the parts ------------------------------------------------------------------------------------------------------

  const loadPdf = useCallback(
    async (live: DdtRow | null, value: Shipment, form: DdtForm | null) => {
      if (live) {
        if (!can.readFiles) return setPdf({ data: null, problem: 'docs.pdf.noFiles', sample: false })
        if (!live.fileId) return setPdf({ data: null, problem: 'docs.pdf.missing', sample: false })
        setPdf({ data: null, problem: null, sample: false })
        try {
          setPdf({ data: await presignedBytes(await ddtPdfLink(api, live.id)), problem: null, sample: false })
        } catch (error) {
          setPdf({ data: null, problem: readProblem(error), sample: false })
        }
        return
      }
      if (value.status !== 'PACKED' && !(value.status === 'SHIPPED' && value.ddtRequired)) return setPdf(null)
      setPdf({ data: null, problem: null, sample: true })
      try {
        setPdf({ data: await previewDdtPdf(api, value.id, form ? ddtRequestOf(form, value.transportBy) : {}), problem: null, sample: true })
      } catch (error) {
        setPdf({ data: null, problem: isApiError(error) && (error.kind === 'invalid' || error.kind === 'conflict') ? 'docs.pdf.draftHeld' : readProblem(error), sample: true })
      }
    },
    [api, can.readFiles],
  )

  const loadPreview = useCallback(
    async (value: Shipment, form: DdtForm | null): Promise<DdtPreview | null> => {
      setPreview((known) => known ?? PART_LOADING)
      try {
        const answer = await previewDdt(api, value.id, form ? ddtRequestOf(form, value.transportBy) : {})
        setPreview(part(answer))
        return answer
      } catch (error) {
        setPreview({ value: null, problem: readProblem(error) })
        return null
      }
    },
    [api],
  )

  const loadDdts = useCallback(
    async (value: Shipment) => {
      try {
        const rows = await listDdts(api, value.id)
        setDdts(part(rows))
        const live = rows.find((row) => row.status === 'LIVE') ?? null
        if (live) {
          setPreview(null)
          getDdt(api, live.id)
            .then((answer) => setDdt(part(answer)))
            .catch((error: unknown) => setDdt({ value: null, problem: readProblem(error) }))
        } else {
          setDdt(null)
          // F-OP-123 (N5): a shipment made elsewhere gets no Nexus DDT: no draft and no SAMPLE PDF are read for it.
          if (value.origin === 'ELSEWHERE') {
            setPreview(null)
            setPdf(null)
            return
          }
          if (value.status === 'PACKED' || (value.status === 'SHIPPED' && value.ddtRequired) || value.status === 'DRAFT') {
            const answer = await loadPreview(value, null)
            setDdtForm((known) => known ?? ddtFormFor(value, answer))
          } else setPreview(null)
        }
        void loadPdf(live, value, null)
      } catch (error) {
        setDdts({ value: null, problem: readProblem(error) })
      }
    },
    [api, loadPdf, loadPreview],
  )

  const loadLabels = useCallback(
    (value: Shipment) => {
      if (!can.pack) return
      getLabels(api, value.id)
        .then((answer) => setLabels(part(answer)))
        .catch((error: unknown) => setLabels({ value: null, problem: readProblem(error) }))
    },
    [api, can.pack],
  )

  const loadTracking = useCallback(
    (value: Shipment) => {
      if (!hasLeft(value.status) && !value.parcels.some((parcel) => parcel.trackingNumber)) return setTracking(null)
      setTracking((known) => known ?? PART_LOADING)
      getTracking(api, value.id)
        .then((answer) => setTracking(part(answer)))
        .catch((error: unknown) => setTracking({ value: null, problem: readProblem(error) }))
    },
    [api],
  )

  const loadDocuments = useCallback(
    (value: Shipment) => {
      getDocuments(api, value.id)
        .then((answer) => setDocuments(part(answer)))
        .catch((error: unknown) => setDocuments({ value: null, problem: readProblem(error) }))
    },
    [api],
  )

  // F-OP-130 (order page N6, R-5): what EVERY order it carries can still put on it (its lines' orders, the first first): one read
  // per order (B-OP-047: several since the N6 switch).
  const loadReady = useCallback(
    (value: Shipment) => {
      if (value.status !== 'DRAFT' || !can.manage) return setReady(null)
      setReady((known) => known ?? PART_LOADING)
      Promise.all(shipmentOrders(value).map((order) => readyToShip(api, { salesOrderId: order.id }).then((orders) => orders.find((entry) => entry.salesOrderId === order.id) ?? null)))
        .then((orders) => setReady(part(orders.filter((order): order is ReadyOrder => order !== null))))
        .catch((error: unknown) => setReady({ value: null, problem: readProblem(error) }))
    },
    [api, can.manage],
  )

  // F-OP-130 (N6, R-5): each carried order's lines on this shipment and its backorder (they also say whose each line is).
  const loadBackorder = useCallback(
    (value: Shipment) => {
      Promise.all(shipmentOrders(value).map((order) => orderBackorder(api, order.id, value.id)))
        .then((answers) => setBackorder(part(answers)))
        .catch((error: unknown) => setBackorder({ value: null, problem: readProblem(error) }))
    },
    [api],
  )

  // F-OP-130 (N6): "Add an order's garments…" reads the customer's other open orders with their verdicts when it opens.
  const loadCandidates = useCallback(
    (value: Shipment) => {
      setCandidates(PART_LOADING)
      orderCandidates(api, value.id)
        .then((answer) => setCandidates(part(answer)))
        .catch((error: unknown) => setCandidates({ value: null, problem: readProblem(error) }))
    },
    [api],
  )

  // F-OP-130: the order chosen to join, and what it can still put on this DRAFT (a later choice wins over an earlier answer).
  const pickOrder = useCallback(
    (salesOrderId: string | null) => {
      pickedRef.current = salesOrderId
      if (!salesOrderId) return setPicked(null)
      setPicked({ salesOrderId, ready: PART_LOADING })
      readyToShip(api, { salesOrderId })
        .then((orders) => pickedRef.current === salesOrderId && setPicked({ salesOrderId, ready: part(orders.find((order) => order.salesOrderId === salesOrderId) ?? null) }))
        .catch((error: unknown) => pickedRef.current === salesOrderId && setPicked({ salesOrderId, ready: { value: null, problem: readProblem(error) } }))
    },
    [api],
  )

  const loadPackingLists = useCallback(
    (value: Shipment) => {
      listPackingLists(api, value.id)
        .then((answer) => setPackingLists(part(answer)))
        .catch((error: unknown) => setPackingLists({ value: null, problem: readProblem(error) }))
    },
    [api],
  )

  const loadEvidence = useCallback(
    (value: Shipment) => {
      getEvidence(api, value.id)
        .then((answer) => setEvidence(part(answer)))
        .catch((error: unknown) => setEvidence({ value: null, problem: readProblem(error) }))
    },
    [api],
  )

  // B-W2a-71: the backorder, the packing list's versions and the evidence are read with the tab that shows them (and again
  // after a write while it is open): a record's first read stays as small as W1's.
  const tabRef = useRef(tab)
  tabRef.current = tab
  const loadTabPart = useCallback(
    (value: Shipment, which: RecordTab) => {
      if (which === 'lines') loadBackorder(value)
      if (which === 'documents') loadPackingLists(value)
      if (which === 'export') loadEvidence(value)
    },
    [loadBackorder, loadPackingLists, loadEvidence],
  )

  // owr-b-69 (BLOCKS D44, D47): the undo doors (GET …/undo) of a shipment that left, with the other parts (and again after each write). A
  // read that fails offers no undo door (the act's own stops are the API's: it never runs on a guess).
  const loadUndo = useCallback(
    (value: Shipment) => {
      if (!undoAsked(value.status)) return setUndo(null)
      readUndo(api, value.id)
        .then((answer) => setUndo(answer))
        .catch(() => setUndo(null))
    },
    [api],
  )

  const loadParts = useCallback(
    (value: Shipment) => {
      void loadDdts(value)
      loadLabels(value)
      loadTracking(value)
      loadDocuments(value)
      loadReady(value)
      loadTabPart(value, tabRef.current)
      loadUndo(value) // owr-b-69
    },
    [loadDdts, loadLabels, loadTracking, loadDocuments, loadReady, loadTabPart, loadUndo],
  )

  // fx-11 (end check): the page never goes back to an older version of its shipment (olderRead, as the purchase order since fx-10): a live
  // re-read that left before a write and answered after it would put the shipment as it was back, and the next write would send that
  // version and be refused as changed (409). Such a read is dropped: the write's own answer is newer, and its event reads it again.
  const setValue = useCallback((next: Shipment): boolean => {
    if (olderRead(current.current, next)) return false
    current.current = next
    setShipment({ status: 'ready', value: next })
    return true
  }, [])

  const load = useCallback(async () => {
    try {
      const next = await getShipment(api, shipmentId)
      if (!setValue(next)) return // fx-11: an older read than the page holds
      setChanged(null)
      loadParts(next)
    } catch (error) {
      if (isApiError(error) && error.kind === 'not_found') setShipment({ status: 'not_found' })
      else if (isApiError(error) && error.kind === 'forbidden') setShipment({ status: 'forbidden' })
      else setShipment({ status: 'error', problem: readProblem(error) })
    }
  }, [api, shipmentId, setValue, loadParts])

  useEffect(() => {
    void load()
  }, [load])

  const leaving = useLeaving({ onDone: () => void load() })
  const [opening, setOpening] = useState(false)
  /** "Mark delivered" was pressed: the shipment window does it, and shows itself only when something is asked. */
  const [arriving, setArriving] = useState(false)
  const readVersion = shipment.status === 'ready' ? shipment.value.version : null
  const loadPapers = useCallback(() => {
    readPapers(api, shipmentId).then(setPapers, () => setPapers((known) => known))
  }, [api, shipmentId])
  useEffect(() => {
    if (onPage && readVersion !== null) loadPapers()
  }, [onPage, readVersion, loadPapers])
  const asking = useAskForPaper({ shipmentId }, loadPapers)

  // A tab opened later reads its own part (the first read did the tab it opened on).
  const seenTab = useRef<RecordTab | null>(null)
  useEffect(() => {
    if (seenTab.current === null) {
      seenTab.current = tab
      return
    }
    if (seenTab.current === tab) return
    seenTab.current = tab
    if (current.current) loadTabPart(current.current, tab)
  }, [tab, loadTabPart])

  // Live: an event that names this shipment, a parcel or a line; a dialog with typed work open → "changed · Reload".
  const reread = useCoalesced(() => void load(), 700)
  const known = shipment.status === 'ready' ? knownIds(shipment.value, [...(ddts.value ?? []).map((row) => row.id)]) : null
  const knownRef = useRef(known)
  knownRef.current = known
  // B-TH-264: the tab's live state shows in the shell's band (beside the record's band); here only the re-reads.
  useLive(
    (change) => {
      if (!knownRef.current || !liveTouches(change, knownRef.current)) return
      const open = dialogRef.current
      const typed = ['issueDdt', 'annulDdt', 'cancel', 'delivery', 'parcel', 'sendLink', 'voidLabels', 'freight', 'evidenceFile', 'evidenceComplete', 'evidenceReopen', 'evidenceNeed']
      if (open && typed.includes(open.kind)) void (change.own || setChanged({ at: new Date().toISOString() }))
      else reread()
    },
    () => void load(),
  )

  /**
   * One write; then the shipment and its parts are read again (a write answers the packing view or a part, not the record). owb-ss3:
   * `onRefused` may take a refusal of its own (the hand-over's 409 WARNINGS) — true: handled, the dialog stays without a problem line.
   */
  const write = useCallback(
    async (run: () => Promise<void | Shipment>, success: string | null, options: { keepDialog?: boolean; key?: string; onRefused?: (error: unknown) => boolean } = {}) => {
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
        if (options.key) dropKey(options.key)
        if (!options.keepDialog) setDialog(null)
        if (success) setNotice({ tone: 'success', words: { key: success } })
      } catch (error) {
        if (options.onRefused?.(error)) return
        const problem = writeProblem(error, locale)
        if (dialogRef.current) setDialogProblem({ words: { key: problem.key }, detail: problem.detail ?? null })
        else setNotice({ tone: 'danger', words: { key: problem.key }, detail: problem.detail ?? null })
        if (problem.reload) void load()
      } finally {
        setBusy(false)
      }
    },
    [busy, load, loadParts, setValue],
  )

  const version = () => current.current?.version ?? 1
  const value = shipment.status === 'ready' ? shipment.value : null
  const handOverAsks = value?.leavingAsks && value.leavingAsks.length > 0 ? value.leavingAsks : null
  const liveDdt = ddts.value?.find((row) => row.status === 'LIVE') ?? null

  // ---- owb-ss3 step 3.3: the shipment's leg (GET /shipping/warehouse-legs of its order, read again with each version) ----
  const rights = useMemo(() => shipRightsOf(session.permissions), [session.permissions])
  // The new labels that did not come out at our warehouse, as a PDF; then the red line goes.
  const newLabel = () => {
    if (!value) return
    openPdfWhenMade(() => newLabelsPdf(api, value.id), `${value.number}.pdf`)
      .then(() => void load())
      .catch((error: unknown) => setNotice({ tone: 'danger', words: { key: 'notice.printFailed' }, detail: packProblem(error, locale).detail ?? null }))
  }
  const legs = useOrderLegs(api, value?.salesOrderId ?? null, value ? `${value.status}:${value.version}` : null)
  const leg = value ? (legByShipment(legs.legs).get(value.id) ?? null) : null
  // The first leg travels as a TRANSFER (preset, read only); after it arrived, the usual SALE. The draft is read again with it.
  const liveId = liveDdt?.id ?? null
  useEffect(() => {
    if (!value || !ddtForm) return
    const next = withLegReason(ddtForm, leg, liveId !== null)
    if (next === ddtForm) return
    setDdtForm(next)
    void loadPreview(value, next)
    // Only the leg's arrival, the live DDT and the form's reason change the reason (the form's other fields are the person's).
  }, [leg?.shipmentId, leg?.arrivedAt, liveId, ddtForm?.reason])

  const onItsWay = value?.status === 'SHIPPED' && can.manage
  const model: ShipmentRecordModel = {
    prefix,
    can,
    // Not while it goes to our warehouse, or lies there: from there it is sent on first.
    arrives: onItsWay && legs.legs !== null && (leg === null || (leg.state === 'SENT_ON' && (leg.gone ?? 0) === 0)),
    mayArrive: onItsWay && legs.legs === null && legs.problem === null,
    tab,
    shipment,
    ddts,
    ddt,
    pdf,
    preview,
    labels,
    tracking,
    documents,
    ready,
    personId: session.user.id, // B-TH-264
    changed,
    notice,
    busy: busy || leaving.busy,
    packs,
    dialog,
    dialogProblem,
    ddtForm,
    bought,
    sent,
    backorder,
    packingLists,
    evidence,
    voided,
    candidates, // F-OP-130
    picked, // F-OP-130
    handOverWarnings: handOverAsks,
    undo, // owr-b-69
  }

  // B-W2b-410: the parts in depth, each its own container; the cartons card lends W1's carton dialogs and writes.
  const packingList = () =>
    void write(async () => {
      const answer = await makePackingList(api, shipmentId)
      setNotice({ tone: 'success', words: { key: answer.reused ? 'notice.packingListSame' : 'notice.packingListVersion', params: { number: answer.number, version: answer.version } } })
    }, null)
  const openDialog = (next: RecordDialog) => {
    setDialog(next)
    setDialogProblem(null)
  }
  const depth = useRecordDepth({
    shipment: value,
    prefix,
    tab,
    busy,
    expectedAt: tracking?.value?.shipment.expectedDeliveryAt ?? null,
    returnedAt: value?.returnedAt ?? null,
    onAddCarton: () => openDialog({ kind: 'parcel', parcelId: null }),
    onWeigh: (parcelId) => openDialog({ kind: 'parcel', parcelId }),
    onRemoveCarton: (parcelId) => void write(async () => void (await removeParcel(api, shipmentId, parcelId, version())), 'notice.parcelRemoved'),
    onPackingList: packingList,
    onReload: () => void load(),
  })

  /** owr-ov-d2 (BLOCKS D23): a line's garments; overs (above what the order line ordered) ask why, then go. */
  const lineQuantity = (lineId: string, quantity: number, override?: OverrideInput) => {
    const was = current.current?.lines.find((line) => line.id === lineId)?.quantity ?? 0
    void write(
      async () => {
        const changed = await changeLine(api, shipmentId, lineId, version(), quantity, override)
        setOverrideAsk(null)
        return changed
      },
      null,
      { onRefused: askOverride(t('addLines.go', { count: Math.max(1, quantity - was) }), (next) => lineQuantity(lineId, quantity, next)) },
    )
  }

  /**
   * Void labels (B-W2a-71): before the goods leave, every labelled parcel at once. owr-b-68 (BLOCKS D42): after they left, parcel by
   * parcel (only a label the carrier never scanned), with the reason; the API asks why ("Do it anyway…"), the refund is the carrier's.
   */
  const voidThem = (reason: string, override?: OverrideInput) => {
    const shipment = current.current
    if (shipment?.status !== 'SHIPPED') {
      const key = keyOf('voidLabels')
      void write(
        async () => {
          setVoided(await voidLabels(api, shipmentId, version(), reason, key))
        },
        null,
        { keepDialog: true, key: 'voidLabels' },
      )
      return
    }
    const plan = voidPlan(shipment, tracking?.value ?? null)
    void write(
      async () => {
        let at = version()
        let last: VoidedOne | null = null
        const outcomes: Voided['outcomes'] = []
        for (const parcel of plan.toVoid) {
          last = await voidLabel(api, shipmentId, parcel.id, at, reason, override, newIdempotencyKey())
          at = last.shipment.version
          outcomes.push({ parcelId: last.voided.parcelId, seq: last.voided.seq, ok: true, carrier: last.voided.carrier, problem: null })
        }
        setOverrideAsk(null)
        if (last) setVoided({ labelPrinterId: last.labelPrinterId, testMode: last.testMode, cutOff: last.cutOff, toLabel: last.toLabel, parcels: last.parcels, outcomes, problem: null })
      },
      null,
      { keepDialog: true, onRefused: askOverride(t('void.go', { count: plan.toVoid.length }), (next) => voidThem(reason, next)) },
    )
  }

  /** owr-b-68 (BLOCKS D26, D27): Pack; parcels not weighed (our van, the customer collecting) or carton marks not current ask why, then go. */
  const pack = (override?: OverrideInput) =>
    void write(
      async () => {
        await markPacked(api, shipmentId, version(), override)
        setOverrideAsk(null)
      },
      'notice.packed',
      { onRefused: askOverride(t('step.pack'), (next) => pack(next)) },
    )

  /** owr-ov-d2 (BLOCKS D23): garments added; overs ask why, then go. */
  const addTheLines = (lines: { workOrderSizeId: string; quantity: number }[], override?: OverrideInput) =>
    void write(
      async () => {
        const added = await addLines(api, shipmentId, version(), lines, override)
        setOverrideAsk(null)
        return added
      },
      'notice.linesAdded',
      { onRefused: askOverride(t('addLines.go', { count: lines.reduce((sum, line) => sum + line.quantity, 0) }), (next) => addTheLines(lines, next)) },
    )

  /** Buy the carrier labels (the dialog stays with what was bought). owr-ov-d1 (BLOCKS D41): our pre-check's warnings are passed with a reason. */
  const buy = (override?: OverrideInput) => {
    const key = keyOf('buyLabels')
    const count = current.current?.parcels.filter((parcel) => !parcel.trackingNumber).length ?? 1
    void write(
      async () => {
        setBought(await buyLabels(api, shipmentId, version(), key, override))
        setOverrideAsk(null)
      },
      null,
      // owr-gh-s2-test-carrier (glitch hunt C7): in test mode the window says what was pressed, "Make N test labels" (CarrierTab, the step).
      { keepDialog: true, key: 'buyLabels', onRefused: askOverride(t(labels?.value?.testMode ? 'step.buyLabelsTest' : 'step.buyLabels', { count }), (next) => buy(next)) },
    )
  }

  /**
   * F-OS-203 (B-OS-014) + owb-ss3 (settle L2): a payment due before shipping answers 409 WARNINGS — the dialog stays and says it
   * in words; the same press again ("Ship it anyway") sends the warnings read as `overrides`. owr-ov-d1 (BLOCKS D15): PPE papers
   * not on file open "Do it anyway…" for who may pass them ("The papers travel"), sent again with the reason.
   */
  // No mail can carry the link to the papers: after the goods left, the window that makes it opens at once (it said so before the press).
  const mailNow = useMailNow()
  const byHand = mailNow !== null && !mailNow.ready
  const [giveLink, setGiveLink] = useState(false)
  const documentsRead = documents.value !== null
  useEffect(() => {
    if (!giveLink || dialog !== null || value?.status !== 'SHIPPED' || !documentsRead) return
    setGiveLink(false)
    setDialog({ kind: 'sendLink' })
  }, [giveLink, dialog, value?.status, documentsRead])

  const door = useDoor({ busy, reload: load })
  // What is open about it was read before the press (the dialog says it), so the press passes it on.
  const handOver = (at: Parameters<typeof handOverBody>[0], passed: Passed = handOverAsks ? { overrides: handOverAsks } : {}) => {
    void write(
      async () => {
        const shipped = await shipShipment(api, shipmentId, version(), { ...handOverBody(at), ...passed })
        door.close()
        setGiveLink(byHand)
        return shipped
      },
      'notice.shipped',
      {
        onRefused: (error) => {
          if (door.ask(error, { id: shipmentId, number: current.current?.number ?? '', customer: current.current?.party.legalName }, (next) => handOver(at, next), passed)) return true
          door.close()
          return false
        },
      },
    )
  }

  /**
   * owr-b-69 (BLOCKS D44, D47): Undo shipped… (back to packed) · Undo delivered… / Undo returned… (on its way again) — sent at once, without a
   * reason; the API's 409 override/SHIP_UNDO or override/DELIVERY_UNDO opens "Do it anyway…" with the act's own words, whose press sends it
   * again with the reason. A hard stop (made elsewhere, another day, an invoiced DDT, a carrier's scan, a signed day's sheet, a received
   * return, a locked month) is the page's refusal, as any. A new key for each send.
   */
  const undoIt = (kind: UndoKind, override?: OverrideInput) =>
    void write(
      async () => {
        const answer = kind === 'shipped' ? await undoShipped(api, shipmentId, version(), override, newIdempotencyKey()) : await undoDelivered(api, shipmentId, version(), override, newIdempotencyKey())
        setOverrideAsk(null)
        setNotice({ tone: 'success', words: { key: undoDoneKey(kind), params: { number: answer.shipment.number } } })
      },
      null,
      { onRefused: askOverride(t(undoGoKey(kind, current.current?.status ?? null)), (next) => undoIt(kind, next)) },
    )

  return (
    <>
    <ShipmentRecordView
      model={model}
      depth={depth}
      // B-TH-264: the docked thread (Head with Activity's doors, files line, Files view, feed, box) — "Reply to" reaches this shipment's
      // customer only, the files are this shipment's.
      thread={
        value ? (
          <OfficeRecordThread
            docked
            record={{ type: 'Shipment', id: value.id, companyId: value.companyId, siteId: value.siteId }}
            title={`${value.number} · ${value.party.legalName}`}
            recordLabel={value.number}
            party={{ id: value.partyId, name: value.party.legalName }}
            partyRole="customer"
          />
        ) : null
      }
      partsOpen={!onPage}
      onePage={
        onPage && value ? (
          <OnePageView
            model={{
              shipment: value,
              prefix,
              stops: papers?.stops ?? 0,
              notes: (ddts.value ?? []).map((row) => ({ number: row.number, at: row.issuedAt, annulledAt: row.cancelledAt })),
              tracking: numberOnIt(value, tracking?.value ?? null),
              expectedAt: tracking?.value?.shipment.expectedDeliveryAt ?? null,
              papers: papers ? <PapersList papers={papers} prefix={prefix} shipmentId={value.id} busy={asking.busy} onAsk={asking.ask} /> : null,
              mayPrint: can.pack && value.status !== 'DRAFT' && value.status !== 'CANCELLED' && value.origin !== 'ELSEWHERE',
              mayChange: can.manage && liveDdt === null && (value.status === 'DRAFT' || value.status === 'PACKED'),
              busy: busy || leaving.busy,
              pictures,
              sentOn: leg?.state === 'SENT_ON' && leg.goesTo && leg.forwardedAt ? { to: leg.goesTo, from: leg.warehouse.name, at: leg.forwardedAt } : null,
              pieces: leg ? <SentPieces shipmentId={value.id} onChanged={() => void load()} /> : null,
            }}
            actions={{
              onChange: () => openDialog({ kind: 'delivery' }),
              onPrint: () => {
                openPdfWhenMade(() => papersOf(api, [value.id]), `${value.number}.pdf`).catch((error: unknown) => {
                  const said = packProblem(error, locale)
                  setNotice({ tone: 'danger', words: { key: 'notice.printFailed' }, detail: said.detail ?? null })
                })
              },
            }}
          />
        ) : undefined
      }
      // B-W2b-170: the customer's tracking page (links.tracking) on Carrier & tracking.
      trackingLink={value ? <><BoxesCard shipmentId={value.id} version={value.version} onChanged={() => void load()} /><TrackingLinkCard shipmentId={value.id} /></> : null}
      // owb-ss3 step 3.3: to our warehouse first — where it is, and It arrived at the warehouse / Send on to the customer (the
      // server's `may` and pack and send), in the SAME window as the order's Shipments tab.
      leg={
        value && leg ? (
          <>
            <LegBanner leg={leg} status={value.status} acts={legActsOf(leg, rights)} onAct={setLegAct} {...(can.pack ? { onNewLabel: newLabel } : {})} />
            {legAct ? <LegActWindow open act={legAct} salesOrderId={value.salesOrderId} shipmentId={value.id} onClose={() => setLegAct(null)} onDone={() => (legs.reload(), void load())} /> : null}
          </>
        ) : null
      }
      actions={{
        onRetry: () => void load(),
        onRetryPart: (which) => {
          if (!value) return
          if (which === 'ddts' || which === 'preview') void loadDdts(value)
          if (which === 'pdf') void loadPdf(liveDdt, value, ddtForm)
          if (which === 'labels') loadLabels(value)
          if (which === 'tracking') loadTracking(value)
          if (which === 'documents') loadDocuments(value)
          if (which === 'ready') loadReady(value)
          if (which === 'backorder') loadBackorder(value)
          if (which === 'packingLists') loadPackingLists(value)
          if (which === 'evidence') loadEvidence(value)
          if (which === 'candidates') loadCandidates(value) // F-OP-130
        },
        onReload: () => void load(),
        onDismissNotice: () => setNotice(null),
        onDialog: (next) => {
          setDialog(next)
          setDialogProblem(null)
          setBought(null)
          setSent(null)
          setVoided(null)
          if (next?.kind === 'issueDdt' && value && !ddtForm) setDdtForm(withLegReason(ddtFormFor(value, preview?.value ?? null), leg, liveDdt !== null))
          // F-OP-130 (N6): "Add an order's garments…" opens on the list of the customer's orders that may join.
          if (next?.kind === 'addOrder' && value) {
            pickOrder(null)
            loadCandidates(value)
          }
        },
        // Lines & cartons
        onPack: () => pack(),
        onPackWindow: () => setPacking(true),
        onLeft: () => (value ? leaving.left([{ id: value.id, number: value.number, version: version(), noWayBack: value.invoiceTravels === true, noteDay: value.noteDay ?? null, customer: value.party.legalName }]) : undefined),
        onDelivered: () => setArriving(true),
        onTakeBackPack: () => setOpening(true),
        onUnpack: () => void write(async () => void (await unpack(api, shipmentId, version())), 'notice.unpacked'),
        onLineQuantity: (lineId, quantity) => lineQuantity(lineId, quantity),
        onRemoveLine: (lineId) => void write(() => removeLine(api, shipmentId, lineId, version()), 'notice.lineRemoved'),
        // F-OP-130 (N6): the garments of another order of the customer go on through the same lines route (the API refuses them
        // in words while several orders in one shipment are held off); then every carried order's parts are read again.
        onAddLines: (lines) => addTheLines(lines),
        onPickOrder: (salesOrderId) => pickOrder(salesOrderId),
        // F-OP-130 (N6) → F-OS-203 (B-OS-013, X1-B2): an order other than the first leaves in ONE command — every line of it, all or
        // nothing, with the office's reason (no more line-by-line loop that could stop half way).
        onTakeOff: (salesOrderId, reason) => {
          if (!value || salesOrderId === value.salesOrderId) return
          const key = keyOf(`takeOff:${salesOrderId}`)
          void write(async () => void (await takeOffOrder(api, shipmentId, salesOrderId, version(), reason, key)), 'notice.takenOff', { key: `takeOff:${salesOrderId}` })
        },
        onPlaceLine: (lineId, parcelId) => void write(async () => void (await placeLine(api, shipmentId, lineId, version(), parcelId)), null),
        onSaveParcel: (parcelId, measures) => {
          const clean = (text: string) => (text.trim() === '' ? null : text.trim().replace(',', '.'))
          const body = { grossWeightKg: clean(measures.grossWeightKg), lengthCm: clean(measures.lengthCm), widthCm: clean(measures.widthCm), heightCm: clean(measures.heightCm) }
          void write(async () => {
            if (parcelId) await changeParcel(api, shipmentId, parcelId, version(), body)
            else await addParcel(api, shipmentId, version(), Object.fromEntries(Object.entries(body).filter(([, entry]) => entry !== null)))
          }, parcelId ? 'notice.parcelSaved' : 'notice.parcelAdded')
        },
        onRemoveParcel: (parcelId) => void write(async () => void (await removeParcel(api, shipmentId, parcelId, version())), 'notice.parcelRemoved'),
        onPackingList: packingList,
        // Documents
        onDdtForm: (form) => setDdtForm(form),
        onPreview: () => {
          if (!value) return
          void loadPreview(value, ddtForm)
          void loadPdf(null, value, ddtForm)
        },
        onIssueDdt: () => {
          if (!value || !ddtForm) return
          // With "it leaves now" the door asks here too.
          const issue = (passed: Passed = {}) =>
            void write(
              async () => {
                const answer = await issueDdt(api, shipmentId, { ...ddtRequestOf(ddtForm, value.transportBy, version()), ...passed }, keyOf('issueDdt'))
                door.close()
                if (answer.pdfProblem) setNotice({ tone: 'warning', words: { key: 'notice.ddtNoPdf', params: { number: answer.ddt.number } } })
              },
              ddtForm.ship ? 'notice.ddtShipped' : 'notice.ddtIssued',
              {
                key: 'issueDdt',
                onRefused: (error) => {
                  if (!door.ask(error, { id: shipmentId, number: value.number, customer: value.party.legalName }, issue, passed)) return false
                  dropKey('issueDdt')
                  return true
                },
              },
            )
          issue(ddtForm.ship && handOverAsks ? { overrides: handOverAsks } : {})
        },
        onAnnulDdt: (ddtId, reason) => void write(async () => void (await annulDdt(api, ddtId, version(), reason)), 'notice.ddtAnnulled'),
        onDownloadDdt: (ddtId) =>
          void write(async () => {
            openPresigned(await ddtPdfLink(api, ddtId))
            // The paper comes from here: a print of it that is lost is not asked about at the door. Reading the page's own preview says nothing of that.
            void printDdtAgain(api, ddtId).catch(() => undefined)
          }, null),
        onPrintDdtAgain: (ddtId) => void write(async () => void (await printDdtAgain(api, ddtId)), 'notice.ddtPdf'),
        onAttach: () => void write(async () => void (await attachDocuments(api, shipmentId)), 'notice.attached'),
        onSendLink: (picked, expiresInDays) => {
          const contactIds = picked.length > 0 ? picked : undefined // nobody has an address: one link, given by hand
          const key = keyOf('sendLink')
          void write(
            async () => {
              setSent(await sendDocumentLink(api, shipmentId, { ...(contactIds ? { contactIds } : {}), expiresInDays }, key))
            },
            null,
            { keepDialog: true, key: 'sendLink' },
          )
        },
        onOpenFile: (fileId) => void write(async () => openPresigned(await fileLink(api, fileId)), null),
        // Carrier & tracking
        onDelivery: (next) =>
          void write(
            () =>
              updateShipment(api, shipmentId, {
                version: version(),
                transportBy: next.transportBy,
                ...(next.transportBy === 'CARRIER' ? { carrierCode: next.carrierCode.trim() || null, serviceCode: next.serviceCode.trim() || null } : { carrierCode: null, serviceCode: null }),
              }),
            'notice.delivery',
          ),
        onBuyLabels: () => buy(),
        onPrintLabels: () => void write(async () => void (await printLabels(api, shipmentId)), 'notice.labelsPrinted'),
        onHandOver: (at) => handOver(at), // F-OS-203 + owb-ss3 + owr-ov-d1: see handOver above
        onCancel: (reason) => void write(() => cancelShipment(api, shipmentId, version(), reason), 'notice.cancelled'),
        // B-W2a-71 (every day)
        onVoidLabels: (reason) => voidThem(reason),
        onFreight: (charge) => {
          const key = keyOf('freight')
          void write(async () => void (await setFreight(api, shipmentId, version(), charge, key)), charge === null ? 'notice.freightRule' : 'notice.freightTyped', { key: 'freight' })
        },
        onFilePaper: (kind, file) => {
          const key = keyOf('filePaper')
          void write(async () => void setEvidence(part(await filePaper(api, shipmentId, kind, file, key))), 'notice.paperFiled', { key: 'filePaper' })
        },
        onCompleteEvidence: (note) => void write(async () => void setEvidence(part(await completeEvidence(api, shipmentId, evidence.value?.version ?? version(), note.trim() || null))), 'notice.evidenceComplete'),
        onReopenEvidence: (reason) => void write(async () => void setEvidence(part(await reopenEvidence(api, shipmentId, evidence.value?.version ?? version(), reason))), 'notice.evidenceReopened'),
        onEvidenceNeeded: (needed, reason) => void write(async () => void setEvidence(part(await setEvidenceNeeded(api, shipmentId, evidence.value?.version ?? version(), needed, reason))), needed ? 'notice.evidenceNeeded' : 'notice.evidenceNotNeeded'),
        // A leaving is taken back in the one window of every page (../../leaving); a delivery asks its reason here (owr-b-69, BLOCKS D47).
        onUndo: (kind) => (kind === 'shipped' && value ? leaving.takeBack({ id: value.id, number: value.number, version: version() }) : undoIt(kind)),
      }}
    />
    {leaving.windows}
    {arriving ? <ShipmentWindow open shipmentId={shipmentId} deliverAtOnce onChanged={() => void load()} onClose={() => setArriving(false)} /> : null}
    {opening && value ? (
      <PaperBackWindow
        number={value.number}
        note={liveDdt?.number ?? null}
        label={value.parcels.some((parcel) => parcel.trackingNumber)}
        busy={busy}
        onClose={() => setOpening(false)}
        onGo={() => {
          setOpening(false)
          const key = keyOf('takeBackPack')
          void write(async () => void (await takeBackPack(api, shipmentId, {}, key)), 'notice.packTakenBack', { key: 'takeBackPack' })
        }}
      />
    ) : null}
    {packing && value ? <PackWindow target={{ kind: 'shipment', shipmentId, name: value.number }} onClose={() => setPacking(false)} onDone={() => void load()} /> : null}
    {door.window}
    <DoItAnywayWindow
      open={overrideAsk !== null}
      onClose={() => setOverrideAsk(null)}
      warnings={overrideAsk?.warnings ?? []}
      act={{ words: overrideAsk?.words ?? '', run: (override) => overrideAsk?.run(override), busy }}
    />
    </>
  )
}
