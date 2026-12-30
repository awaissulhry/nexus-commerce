'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { usePathname, useRouter, useSearchParams } from 'next/navigation'
import { isApiError } from '../../../../lib/api/errors'
// owr-ov-b1 (the override kit; BLOCKS B13, B14, B16): a release held only by stops this person may pass asks why, then goes on.
import type { OverrideInput } from '@nexus/factory-domain/core/overrides'
import { useT } from '../../../../lib/i18n/provider'
import { overrideWarningsOf, type OverrideWarning } from '../../../../lib/window-shell/override'
import { DoItAnywayWindow } from '../../../../lib/window-shell/view/DoItAnywayWindow'
import { useOfficeApi, useOfficeSession } from '../../../../lib/session/context'
import { WithMessages } from '../../../../record-panels/i18n'
import { RecordCustomFields } from '../../../../record-panels/custom-fields/RecordCustomFields' // B-TH-280
import {
  cancelWorkOrder,
  correctCut,
  getBundles,
  getBundleScans,
  getFinalState,
  getPickList,
  getReleaseCheck,
  getTicketPrinters,
  getWorkOrder,
  getWorkOrderWip,
  moveWorkOrder,
  releaseWorkOrder,
  reprintBundle,
  setCells,
  updateWorkOrder,
  type BundleScan,
  type CutLog,
  type FinalState,
  type PickList,
  type ReleaseCheck,
  type TicketPrinters,
  type WorkOrder,
  type WorkOrderBundles,
  type WorkOrderWip,
} from '../../_shared/api'
import { useCoalesced, useLive } from '../../_shared/hooks'
import { olderRead } from '../../../../lib/records/older-read' // fx-11: a read older than the record held is dropped
import { abilitiesOf, cellsBody, liveTouches, readProblem, releaseRefusalCodes, tabOf, writeProblem } from '../../_shared/model'
import { PART_LOADING, type Loaded, type Part, type RecordDialog, type ReprintRun, type WorkOrderRecordModel } from './record-model'
import { newIdempotencyKey } from '../../../../lib/api/client'
import { useStepUp, isStepUpCancelled } from '../../../quality/_shared/hooks'
import { useLabourCost } from '../labour/use-labour'
import { SHIFT_NAMESPACE } from '../every-shift/model'
import { useSplit } from '../every-shift/use-split'
import { useExtra } from '../extra/use-extra'
// B-W2b-245: the frozen spec against the master and Change request.
import { useWorkOrderSpec } from '../spec/use-spec'
import { getAvailability, getFinished, getHold, getReadiness, getScrap, getYield, holdReasons, listHolds, placeHold, releaseHold, reportFinished, reserveHides, splitBundle } from '../daily/api'
// F-PR-05b: the plain production hold (B-PR-21) beside the quality hold — ONE "Put on hold" dialog, the reason decides the kind.
import { liftProductionHold, listProductionHolds, placeProductionHold } from '../daily/api'
import { reverseFinished } from '../daily/api' // owr-s4-ns-s9 (no-stops S9)
import { beforeRelease, DAILY_NAMESPACE, dailyCan, dailyProblem, dailyReadProblem, FINISHABLE, LOADING, NO_DAILY, READINESS_STATUSES, type DailyDialog, type DailyModel } from '../daily/model'
import { overReservedSizes, reserveRefusal, takeBackRefusal, type DailyNotice } from '../daily/model' // owr-s4-ns-s9 (no-stops S9); gh-s4 WO-5b; walk 2 E25
import type { Phrase } from '../../_shared/model' // owr-s4-ns-s9
import { WorkOrderRecordView } from './view/WorkOrderRecordView'
import { pictureReader } from '../../../../lib/record-picture/api' // owr-b-12 (12.4): the band's picture
// B-W2b-130: the cut log with its W2b facts (the hide photo), and Materials › Leather (the one shade lot rule).
import { getCutLogW2b, hidePhotoAddress } from '../cutting/api'
import { getWorkOrderLeather, type WorkOrderLeather } from './leather/api'
// B-W2b-320: Materials › Substitute… opens Warehouse › Picking's "Use a substitute" (B-W2b-298's API).
import { useSubstitute } from '../../../warehouse/picking/substitute/use-substitute'
import { useGiveAll } from '../../../warehouse/stock-now/give-all/use-give-all'
// B-W2b-424: Close work order (planned against actual, a reason, Undo; Reopen) and the variance at close.
import { useClose } from '../close/use-close'
import { useVarianceAtClose } from '../labour/variance/use-variance'
// ---- B-TH-265: the docked thread on the work order (RecordFrame; Activity's tools in its "⋯") and "Order files (n)" ----
import { OfficeRecordThread } from '../../../_shared/record-thread/OfficeRecordThread'
import { pickOf, threadChoices } from './order-files/model'
import { useOrderFiles } from './order-files/use-order-files'
import { WorkOrderThreads } from './view/WorkOrderThreads'
// ---- end B-TH-265
import { useRecordFrame } from '../../../_shared/record-frame/RecordFrame' // F-OP-212: the dock follows an ask's record
import { pendingAskOf } from '../../../_shared/record-frame/model' // F-OP-212
import type { OrderThreadChoice, ThreadPick as OrderFilesPick } from './order-files/model' // F-OP-212
// ---- F-PR-05a: the band's health (each order's, B-PR-35) with Raise to At risk, the Overview's gates, Preview as <customer> ----
import { useBrandHealth } from '../../../../lib/production/health/use-health' // F-SA-235: moved to lib (one card)
import { useOrderGates } from './gates/use-gates'
import { customerFactOf, previewRecord } from './overview/model'
import { partnerProblem, portalAddress } from '../../../admin/users/partners/model'
import { openPreview } from '../../../admin/users/partners/preview'
// ---- end F-PR-05a
// F-PR-21: the band's supervisor fact and its Change… (THE assign dialog over the work order's orders).
import { targetsOfRecord } from '../../../_shared/production-supervisor/model'
import { useAssignSupervisor } from '../../../_shared/production-supervisor/use-assign-supervisor'
// F-PR-22: Ask the supervisor — THE note dialog over this work order (or its sales orders).
import { targetsOfRecord as noteTargetsOfRecord } from '../../_shared/notes/model'
import { useNoteDialog } from '../../_shared/notes/use-note-dialog'
// ---- F-PR-06: Cutting & bundles — the Cut record's recuts (Mark cut) and the cut orders of this work order ----
import { useCutParts } from '../cutting/use-cut-parts'
// ---- end F-PR-06
// F-PR-05b: the Customer card (read while Overview shows; urgency writes behind the page's step-up).
import { useCustomerCard } from './customer/use-customer-card'
// F-SA-245: the work order's waiting work-order changes (its band notice) and their ONE decide window (Home › Approvals' too).
import { doorAddress } from '../../../home/approvals/requests/model'
import { useWorkOrderChangeReview, useWorkOrderChanges } from '../../../home/approvals/work-order-changes/use-work-order-change'
import { bandNoticeOf } from '../../../home/approvals/work-order-changes/model'

/**
 * `/w/<company>/production/work-orders/<id>` (SCR-070 … SCR-072): loads the work order (workorders.view; the API checks
 * its company and site), and per state the parts its tabs show — a draft's release check; from the release on its
 * WIP, cut log and bundles, the pick list (inventory.issue) and the quality state (quality.inspections.view) — and does
 * what the view asks, one write at a time, each with the work order's version as read (a 409 reads it again and says
 * so). Live: its workorder.* and production.* events read the parts again; with unsaved work the page says it changed.
 * B-W2b-130: the leather's shade lots (GET /production/cutboard/work-orders/:id/leather, every state) and, when a cut entry opens,
 * its hide photo (GET /files/:id/preview).
 */
export function WorkOrderRecord({ workOrderId }: { workOrderId: string }) {
  return (
    <WithMessages namespaces={['production', DAILY_NAMESPACE, SHIFT_NAMESPACE, 'lists', 'records']}>
      <RecordContainer workOrderId={workOrderId} />
    </WithMessages>
  )
}

const part = <T,>(value: T): Part<T> => ({ value, problem: null })

function RecordContainer({ workOrderId }: { workOrderId: string }) {
  const api = useOfficeApi()
  const readPictures = useMemo(() => pictureReader(api), [api]) // owr-b-12 (12.4): the band's picture (the list's walled read, F-SA-283)
  const session = useOfficeSession()
  const router = useRouter()
  const pathname = usePathname()
  const params = useSearchParams()
  const tab = tabOf(params?.get('tab'))
  const atParam = params?.get('at')
  const waitingAt = atParam && /^\d+$/.test(atParam) ? Number(atParam) : null
  const prefix = pathname.replace(/\/production\/work-orders\/[^/]+\/?$/, '')
  const can = useMemo(() => abilitiesOf(session.permissions), [session.permissions])
  const tp = useT('production')
  // owr-ov-b1: the release's passable stops (the server's 409 `override/<CODE>`), with the material reason already given.
  const [anyway, setAnyway] = useState<{ readonly warnings: OverrideWarning[]; readonly materialReason: string | null } | null>(null)
  // owr-ov-b4 (BLOCKS B33): a cancel with pieces already cut — "Cancel anyway" (the cancel's own reason kept for the second press).
  const [cancelAnyway, setCancelAnyway] = useState<{ readonly warnings: OverrideWarning[]; readonly reason: string } | null>(null)

  const [workOrder, setWorkOrder] = useState<Loaded<WorkOrder>>({ status: 'loading' })
  const current = useRef<WorkOrder | null>(null)
  const [check, setCheck] = useState<Part<ReleaseCheck>>(PART_LOADING)
  const [wip, setWip] = useState<Part<WorkOrderWip>>(PART_LOADING)
  const [cutLog, setCutLog] = useState<Part<CutLog>>(PART_LOADING)
  const [bundles, setBundles] = useState<Part<WorkOrderBundles>>(PART_LOADING)
  const [pick, setPick] = useState<Part<PickList> | null>(can.pick ? PART_LOADING : null)
  const [quality, setQuality] = useState<Part<FinalState> | null>(can.quality ? PART_LOADING : null)
  const [printers, setPrinters] = useState<Part<TicketPrinters> | null>(can.bundles ? PART_LOADING : null)
  const [dialog, setDialog] = useState<RecordDialog | null>(null)
  const [reprint, setReprint] = useState<ReprintRun | null>(null)
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState<WorkOrderRecordModel['notice']>(null)
  const [dialogProblem, setDialogProblem] = useState<WorkOrderRecordModel['dialogProblem']>(null)
  const dialogRef = useRef<RecordDialog | null>(null)
  dialogRef.current = dialog
  const [changed, setChanged] = useState<{ at: string } | null>(null)
  const [bundleOpen, setBundleOpen] = useState<{ bundleId: string; scans: Part<BundleScan[]> } | null>(null)
  const [cutOpen, setCutOpen] = useState<string | null>(null)
  // B-W2b-130.
  const [leather, setLeather] = useState<Part<WorkOrderLeather>>(PART_LOADING)
  const [cutPhoto, setCutPhoto] = useState<WorkOrderRecordModel['cutPhoto']>(null)
  const dirty = useRef(new Set<'details' | 'sizes'>())

  // B-W2a-46: the work order every day (holds, finished to stock, yield, scrap and rework, readiness, reserve, split).
  const dcan = useMemo(() => dailyCan(session.permissions), [session.permissions])
  const [daily, setDaily] = useState<DailyModel>(() => ({ ...NO_DAILY(dcan), productionHolds: LOADING /* F-PR-05b */ }))
  const patchDailyNow = useCallback((patch: Partial<DailyModel>) => setDaily((current) => ({ ...current, ...patch })), [])
  const patchDaily = patchDailyNow
  const { stepUp, guard, submitStepUp, cancelStepUp } = useStepUp(api)
  const dailyRef = useRef(daily)
  dailyRef.current = daily

  // fx-11 (end check): the page never goes back to an older version of its work order (olderRead, as the purchase order since fx-10): a live
  // re-read that left before a write and answered after it would put the work order as it was back, and the next write would send that
  // version and be refused as changed (409). Such a read is dropped: the write's own answer is newer, and its event reads it again.
  const setValue = useCallback((next: WorkOrder): boolean => {
    if (olderRead(current.current, next)) return false
    current.current = next
    setWorkOrder({ status: 'ready', value: next })
    return true
  }, [])

  // Each read of the parts has a turn: an answer of an older read (a slow one before a write) never replaces a newer one.
  const dailyTurn = useRef(0)
  const loadDaily = useCallback(
    (wo: WorkOrder) => {
      const turn = ++dailyTurn.current
      const patchDaily = (patch: Partial<DailyModel>) => {
        if (turn === dailyTurn.current) patchDailyNow(patch)
      }
      const fail = (key: keyof DailyModel) => (error: unknown) => patchDaily({ [key]: { value: null, problem: dailyReadProblem(error) } } as Partial<DailyModel>)
      if (dcan.holdsView) {
        listHolds(api, { subjectType: 'WorkOrder', subjectId: wo.id, status: 'ALL' })
          .then((value) => patchDaily({ holds: { value, problem: null } }))
          .catch(fail('holds'))
        if (!beforeRelease(wo))
          listHolds(api, { subjectType: 'Bundle', siteId: wo.siteId })
            .then((value) => patchDaily({ bundleHolds: value }))
            .catch(() => patchDaily({ bundleHolds: null }))
      }
      // F-PR-05b: the work order's plain holds (workorders.view, as the record itself): ours and a customer's accepted pause.
      listProductionHolds(api, wo.id)
        .then((value) => patchDaily({ productionHolds: { value, problem: null } }))
        .catch(fail('productionHolds'))
      if ((dcan.holdsView || dcan.holdsPlace || dcan.productionHold) && !dailyRef.current.reasons)
        holdReasons(api)
          .then((value) => patchDaily({ reasons: value }))
          .catch(() => undefined)
      if (beforeRelease(wo)) return
      if (READINESS_STATUSES.includes(wo.status) && wo.kind !== 'REPAIR') {
        patchDaily({ readiness: LOADING })
        getReadiness(api, [wo.id])
          .then(([row]) => patchDaily({ readiness: { value: row ?? null, problem: null } }))
          .catch(fail('readiness'))
      }
      // gh-s4 (glitch hunt WO-5, WO-5b): a CLOSED or CANCELLED work order keeps its Finished to stock card (what went in, where, what
      // was taken back and why): CLOSED holds Take back… with its door, CANCELLED warns (no door back); another state drops the card
      // it showed before (never a stale card offering Take back…).
      if (FINISHABLE.includes(wo.status) || wo.status === 'ON_HOLD' || wo.status === 'CLOSED' || wo.status === 'CANCELLED') {
        patchDaily({ finished: dailyRef.current.finished?.value ? dailyRef.current.finished : LOADING })
        getFinished(api, wo.id)
          .then((value) => patchDaily({ finished: { value, problem: null } }))
          .catch(fail('finished'))
      } else if (dailyRef.current.finished) patchDaily({ finished: null })
      patchDaily({ yield: dailyRef.current.yield?.value ? dailyRef.current.yield : LOADING })
      getYield(api, wo.id)
        .then((value) => patchDaily({ yield: { value, problem: null } }))
        .catch(fail('yield'))
      if (dcan.scrapView)
        getScrap(api, wo.id)
          .then((value) => patchDaily({ scrap: { value, problem: null } }))
          .catch(fail('scrap'))
    },
    [api, dcan, patchDailyNow],
  )

  const loadParts = useCallback(
    async (wo: WorkOrder) => {
      loadDaily(wo)
      getWorkOrderLeather(api, wo.id)
        .then((value) => setLeather(part(value)))
        .catch((error: unknown) => setLeather({ value: null, problem: readProblem(error) }))
      if (beforeRelease(wo)) {
        getReleaseCheck(api, wo.id)
          .then((value) => setCheck(part(value)))
          .catch((error: unknown) => setCheck({ value: null, problem: readProblem(error) }))
        return
      }
      getWorkOrderWip(api, wo.id)
        .then((value) => setWip(part(value)))
        .catch((error: unknown) => setWip({ value: null, problem: readProblem(error) }))
      getCutLogW2b(api, wo.id)
        .then((value) => setCutLog(part(value)))
        .catch((error: unknown) => setCutLog({ value: null, problem: readProblem(error) }))
      getBundles(api, wo.id)
        .then((value) => setBundles(part(value)))
        .catch((error: unknown) => setBundles({ value: null, problem: readProblem(error) }))
      if (can.pick)
        getPickList(api, wo.id)
          .then((value) => setPick(part(value)))
          .catch((error: unknown) => setPick({ value: null, problem: readProblem(error) }))
      if (can.quality)
        getFinalState(api, wo.id)
          .then((value) => setQuality(part(value)))
          .catch((error: unknown) => setQuality({ value: null, problem: readProblem(error) }))
    },
    [api, can.pick, can.quality, loadDaily],
  )

  const load = useCallback(async () => {
    try {
      const next = await getWorkOrder(api, workOrderId)
      if (!setValue(next)) return // fx-11: an older read than the page holds
      setChanged(null)
      void loadParts(next)
    } catch (error) {
      if (isApiError(error) && error.kind === 'not_found') setWorkOrder({ status: 'not_found' })
      else if (isApiError(error) && error.kind === 'forbidden') setWorkOrder({ status: 'forbidden' })
      else setWorkOrder({ status: 'error', problem: readProblem(error) })
    }
  }, [api, workOrderId, setValue, loadParts])

  useEffect(() => {
    void load()
  }, [load])

  // B-W2b-130: the open cut entry's hide photo, read when the entry opens (a presigned address lives a minute: read again on each open).
  const photoFileId = cutOpen ? ((cutLog.value?.entries.find((entry) => entry.id === cutOpen) as { photoFileId?: string | null } | undefined)?.photoFileId ?? null) : null
  const readsFiles = session.permissions.includes('files.read')
  useEffect(() => {
    if (!cutOpen || !photoFileId) {
      setCutPhoto(null)
      return
    }
    // Without files.read the API refuses the photo: say so without asking it.
    if (!readsFiles) {
      setCutPhoto({ entryId: cutOpen, url: null, problem: 'error.forbidden' })
      return
    }
    let gone = false
    setCutPhoto({ entryId: cutOpen, url: null, problem: null })
    hidePhotoAddress(api, photoFileId)
      .then((url) => !gone && setCutPhoto({ entryId: cutOpen, url, problem: url ? null : 'cutting.photo.notPicture' }))
      .catch((error: unknown) => !gone && setCutPhoto({ entryId: cutOpen, url: null, problem: readProblem(error) }))
    return () => {
      gone = true
    }
  }, [api, cutOpen, photoFileId, readsFiles])

  // The site's label printers, once a reprint is asked (production.bundles).
  useEffect(() => {
    if (dialog?.kind !== 'reprint' || !can.bundles || printers?.value) return
    getTicketPrinters(api, workOrderId)
      .then((value) => setPrinters(part(value)))
      .catch((error: unknown) => setPrinters({ value: null, problem: readProblem(error) }))
  }, [dialog, can.bundles, printers?.value, api, workOrderId])

  // B-W2a-46: what a dialog reads when it opens (the hides of a material; the hold and its release checks).
  const dialogKey = daily.dialog ? JSON.stringify(daily.dialog) : ''
  useEffect(() => {
    const open = dailyRef.current.dialog
    const wo = current.current
    if (!open || !wo) return
    if (open.kind === 'reserve') {
      patchDaily({ availability: LOADING })
      getAvailability(api, { siteId: wo.siteId, itemId: open.itemId, itemColourId: open.itemColourId })
        .then((value) => patchDaily({ availability: { value, problem: null } }))
        .catch((error: unknown) => patchDaily({ availability: { value: null, problem: dailyReadProblem(error) } }))
    }
    if (open.kind === 'releaseHold') {
      patchDaily({ holdRecord: LOADING })
      getHold(api, open.holdId)
        .then((value) => patchDaily({ holdRecord: { value, problem: null } }))
        .catch((error: unknown) => patchDaily({ holdRecord: { value: null, problem: dailyReadProblem(error) } }))
    }
  }, [dialogKey, api, patchDaily])

  /** One W2a write; success closes its dialog, says so and reads the work order again. */
  const dailyWrite = useCallback(
    // owr-s4-ns-s9 (no-stops S9): the notice may follow the answer (a warning beside the success), and a write may say its own
    // refusal (`refused`: null keeps the common words).
    async <T,>(run: () => Promise<T>, success: DailyNotice | ((answer: T) => DailyNotice), refused?: (error: unknown) => Phrase | null) => {
      if (dailyRef.current.busy) return
      patchDaily({ busy: true, problem: null })
      try {
        const answer = await run()
        const said = typeof success === 'function' ? success(answer) : success
        patchDaily({ busy: false, dialog: null, problem: null })
        setNotice({ tone: said.tone ?? 'success', words: { key: `${DAILY_NAMESPACE}:${said.key}`, ...(said.params ? { params: said.params } : {}) } })
        await load()
      } catch (error) {
        if (isStepUpCancelled(error)) patchDaily({ busy: false })
        else {
          patchDaily({ busy: false, problem: refused?.(error) ?? dailyProblem(error) })
          // gh-s4 (glitch hunt WO-2): "the page reads it again" — now it does: the open dialog shows the figures as they are now.
          if (isApiError(error) && error.kind === 'conflict') void load()
        }
      }
    },
    [patchDaily, load],
  )

  // Live: this work order's events read it again (one read for a burst of scans); unsaved work → "changed · Reload".
  const reread = useCoalesced(() => void load(), 700)
  // B-W2b-320: a substitute asked or withdrawn re-reads the work order (its pick list, readiness).
  const substitute = useSubstitute(api, session.permissions, () => reread())
  const giveAll = useGiveAll(api, workOrderId, session.permissions, reread)
  const live = useLive(
    (change) => {
      if (!liveTouches(change, workOrderId)) return
      if (dirty.current.size > 0 || (dialog && dialog.kind !== 'reprint')) void (change.own || setChanged({ at: new Date().toISOString() }))
      else reread()
    },
    () => void load(),
  )

  /** One write; the work order it answers (when it answers one) replaces the page's, then the parts are read again. */
  const write = useCallback(
    /** True: done. */
    async (run: () => Promise<WorkOrder | null>, area: 'workOrder' | 'cut' | 'bundle', success: string | null): Promise<boolean> => {
      if (busy) return false
      setBusy(true)
      setNotice(null)
      setDialogProblem(null)
      try {
        const next = await run()
        if (next) setValue(next)
        setDialog(null)
        if (success) setNotice({ tone: 'success', words: { key: success } })
        await load()
        return true
      } catch (error) {
        const words = writeProblem(error, area)
        if (dialogRef.current) setDialogProblem(words)
        else setNotice({ tone: 'danger', words })
        if (isApiError(error) && error.kind === 'conflict' && area === 'workOrder') void load()
        return false
      } finally {
        setBusy(false)
      }
    },
    [busy, load, setValue],
  )

  const version = () => current.current?.version ?? 1

  // B-W2a-72: the Labour & cost tab reads the work order's cost while it is open.
  const labour = useLabourCost(api, workOrderId, tab === 'labour', session.permissions, workOrder.status === 'ready' ? { status: workOrder.value.status, version: workOrder.value.version } : null)

  // B-W2b-59: Split work order: done, the new draft opens.
  const split = useSplit(api, workOrder.status === 'ready' ? workOrder.value : null, (child) => router.push(`${prefix}/production/work-orders/${child.id}`))

  // B-W2b-82: an unplanned operation: done, the work order's figures are read again.
  const extra = useExtra(api, workOrder.status === 'ready' ? workOrder.value : null, can.extraOps, (words) => {
    setNotice({ tone: 'success', words })
    void load()
  })

  // B-W2b-424: the close (the check of a completed or closed work order, Close, Undo, Reopen); each write answers the work order.
  const close = useClose(api, workOrder.status === 'ready' ? workOrder.value : null, session.permissions, (next, words) => {
    setValue(next)
    setNotice(words ? { tone: 'success', words } : null)
    void load()
  })
  const variance = useVarianceAtClose(api, workOrderId, tab === 'labour', session.permissions, workOrder.status === 'ready' ? { status: workOrder.value.status, version: workOrder.value.version } : null, close.model)

  // B-W2b-245: once released, the spec against the master (read while the Overview shows); the pop-ups read their own parts.
  const spec = useWorkOrderSpec({ api, workOrder: workOrder.status === 'ready' ? workOrder.value : null, permissions: session.permissions, enabled: tab === 'overview' })

  // ---- B-TH-265: the docked thread (ONE at a time, PL1): the work order's own notes — never shareable with a customer (the API's
  // NOT_SHAREABLE), no party, a note may go to the floor with its tick — or, picked beside it, one of its orders' threads (shared with
  // that order's customer), offered only when the order files' route says the reader may read it (agreement T9). With threads.read.
  const value = workOrder.status === 'ready' ? workOrder.value : null
  const orderFiles = useOrderFiles(api, value?.id ?? null)
  const choices = value ? threadChoices(value.orders, orderFiles.model.files) : []
  const threadPick = pickOf(orderFiles.pick, choices) // not `pick`: that is the pick list's part
  const pickedOrder = choices.find((choice) => choice.orderId === threadPick) ?? null
  const readsThreads = session.permissions.includes('threads.read')
  const own = value ? { type: 'WorkOrder', id: value.id, companyId: value.companyId, siteId: value.siteId } : null
  const thread =
    value && own && readsThreads ? (
      <WorkOrderThreads choices={choices} pick={threadPick} onPick={orderFiles.setPick}>
        <FollowFrameAsks workOrderId={value.id} choices={choices} pick={threadPick} onPick={orderFiles.setPick} /* F-OP-212 */ />
        {pickedOrder ? (
          <OfficeRecordThread
            key={`order-${pickedOrder.orderId}`}
            docked
            record={{ type: 'SalesOrder', id: pickedOrder.orderId, companyId: pickedOrder.companyId /* F-PR-25: the order's own company */, siteId: null }}
            title={`${pickedOrder.number} · ${pickedOrder.party.name}`}
            recordLabel={pickedOrder.number}
            party={pickedOrder.party}
            partyRole="customer"
            recordHref={`${prefix}/sales/orders/${encodeURIComponent(pickedOrder.orderId)}`}
          />
        ) : (
          <OfficeRecordThread key="work-order" docked record={own} title={`${value.number} · ${value.style.code}`} recordLabel={value.number} party={null} />
        )}
      </WorkOrderThreads>
    ) : null
  // ---- end B-TH-265
  // ---- F-PR-05a: the health of its own orders (re-read after each change of the work order), its orders' gates while the Overview
  // shows (planning.view), and Preview as <customer> (partners.preview: the portal in a new tab, read-only, recorded) ----
  const health = useBrandHealth(api, value, session.permissions, (words) => setNotice({ tone: 'success', words }))
  const gates = useOrderGates(api, value, session.permissions, tab === 'overview')
  const [previewing, setPreviewing] = useState(false)
  const preview = useCallback(() => {
    const fact = value ? customerFactOf(value) : null
    if (!value || !fact || fact.kind !== 'customer' || previewing) return
    setPreviewing(true)
    openPreview(api, fact.id, portalAddress(fact.code, previewRecord(value)))
      .catch((error: unknown) => setNotice({ tone: 'danger', words: { key: partnerProblem(error) === 'problem.forbidden' ? 'band.previewForbidden' : 'band.previewFailed' } }))
      .finally(() => setPreviewing(false))
  }, [api, value, previewing])
  // ---- end F-PR-05a
  // ---- F-PR-21: Change… sets the work order's orders' own supervisor (or the customer default); a Send reads the work order again
  // (its supervisor by name and, for the supervisor himself, whether he muted it). production.brand.manage, else held in words.
  const assign = useAssignSupervisor(api, () => void load())
  const openAssign = useCallback(() => {
    if (!value || !session.permissions.includes('production.brand.manage')) return
    const targets = targetsOfRecord(value)
    if (targets.length === 0) return
    assign.open(targets, { current: value.supervisor ? { name: value.supervisor.name, from: value.supervisor.from } : null })
  }, [value, session.permissions, assign.open])
  // ---- end F-PR-21
  // ---- F-PR-22: Ask the supervisor writes an office note on this work order (or its sales orders) with each one's supervisor
  // mentioned; threads.post (every office person who may read it), else held in words. ----
  const noteCan = session.permissions.includes('threads.post')
  const note = useNoteDialog(api, { can: noteCan })
  const openNote = useCallback(() => {
    if (!value || !noteCan) return
    note.open(noteTargetsOfRecord(value, session.permissions.includes('parties.view')), 'band')
  }, [value, noteCan, session.permissions, note.open])
  // ---- end F-PR-22
  // ---- B-TH-280: the work order's custom fields at the end of its first tab (Overview & release), as the old panels drew them above
  // theirs: the record frame's slot (the tab bodies stay the production lane's).
  const fields = value && tab === 'overview' ? <RecordCustomFields record={{ type: 'WorkOrder', id: value.id }} title={value.number} /> : null
  // ---- end B-TH-280
  // ---- F-PR-06: what the Cut record read beside the work order's parts, read while Cutting & bundles shows (only this work order's
  // id and number are sent); a recut marked cut says so and reads the work order again.
  const cutParts = useCutParts(api, value, session.permissions, tab === 'cutting', (words) => {
    setNotice({ tone: 'success', words })
    reread()
  })
  // ---- end F-PR-06
  // ---- F-PR-05b: the Customer card — per customer of this work order (its own only) its requests, approvals asked of it, urgency
  // (Set to regular… / Lock / Unlock: production.brand.override, a fresh code through the page's one step-up), problems and limits.
  const customerCard = useCustomerCard(api, value, session.permissions, tab === 'overview', guard, (words) => setNotice({ tone: 'success', words }))
  // ---- end F-PR-05b
  // ---- F-SA-245: the changes an accepted change of its orders proposed for this work order (workorders.view; the API's wall), as ONE
  // band notice, and the decide window on this page (`?open=<change id>`, the page's other words kept: Esc returns to the same tab).
  // Apply or Leave as is: the record says so, reads the work order and its changes again, and the window closes.
  const workOrderChanges = useWorkOrderChanges(api, value, session.permissions)
  const changeHref = useCallback((id: string | null) => `${pathname}${doorAddress(params?.toString() ?? '', id)}`, [pathname, params])
  const openChange = useCallback((id: string | null) => router.replace(changeHref(id), { scroll: false }), [router, changeHref])
  const changeReview = useWorkOrderChangeReview({
    api,
    openId: params?.get('open') || null,
    offline: live === 'offline',
    permissions: session.permissions,
    onDecided: (decided) => {
      const applied = decided.notice.key === 'notice.changeApplied'
      const reprint = applied && (decided.notice.lines?.length ?? 0) > 0
      setNotice({ tone: 'success', words: { key: `${DAILY_NAMESPACE}:changes.${applied ? (reprint ? 'appliedReprint' : 'applied') : 'declined'}`, params: { number: value?.number ?? '' } } })
      openChange(null)
      void load()
      workOrderChanges.reread()
    },
    onReload: () => {
      void load()
      workOrderChanges.reread()
    },
  })
  const changeBand = bandNoticeOf(workOrderChanges.changes)
  // ---- end F-SA-245

  const model: WorkOrderRecordModel = {
    prefix,
    can,
    tab,
    workOrder,
    check,
    wip,
    cutLog,
    bundles,
    pick,
    quality,
    printers,
    live,
    changed,
    notice,
    busy,
    dialog,
    dialogProblem,
    reprint,
    waitingAt,
    bundleOpen,
    cutOpen,
    leather,
    cutPhoto,
    daily: { ...daily, can: dcan, stepUp },
    labour: labour.model,
    extra: extra.model,
    split: split.model,
    // B-W2b-245
    spec: spec.model,
    // B-W2b-320
    substitute: workOrder.status === 'ready' ? { can: substitute.can, status: workOrder.value.status, dialog: substitute.model } : undefined,
    giveAll: giveAll.model,
    // B-W2b-424
    close: close.model,
    variance: variance.model,
    // B-TH-265
    personId: session.user.id,
    orderFiles: orderFiles.model,
    threadChoices: choices,
    // F-PR-05a
    health: health.model,
    gates: gates.part,
    preview: { can: session.permissions.includes('partners.preview'), busy: previewing },
    partiesView: session.permissions.includes('parties.view'),
    // F-PR-21
    supervisor: { can: session.permissions.includes('production.brand.manage'), assign: assign.model },
    // F-PR-22
    note: { can: noteCan, dialog: note.model },
    // F-PR-06
    cut: cutParts.model,
    shareReports: session.permissions.includes('quality.documents.share'),
    // F-PR-05b
    customerCard: customerCard.model,
    // F-SA-245
    changes: { waiting: workOrderChanges.changes, firstHref: changeBand ? changeHref(changeBand.first.id) : null, review: changeReview.model, busy: changeReview.busy },
  }

  /**
   * The release (the dialog's Release, with the material reason when it asked one) and — owr-ov-b1 — "Release anyway" (the override
   * kit's window, with the reason for the stops this person may pass).
   */
  const releaseNow = (materialReason: string | null, override: OverrideInput | null) =>
    void write(
      async () => {
        try {
          const released = await releaseWorkOrder(api, workOrderId, { version: version(), ...(materialReason ? { materialOverride: { reason: materialReason } } : {}), ...(override ? { override } : {}) })
          setAnyway(null)
          setNotice({ tone: 'success', words: { key: 'notice.released', params: { batch: released.batchNumber ?? '—' } } })
          return released
        } catch (error) {
          // owr-ov-b1: only stops this person may pass: "Do it anyway…" asks why (the dialog closes; the window opens).
          const warnings = overrideWarningsOf(error)
          if (warnings) {
            setAnyway({ warnings, materialReason })
            return null
          }
          setAnyway(null)
          // The release's own check found something since the page read it: the page shows the check again.
          const codes = releaseRefusalCodes(error)
          if (codes.length === 0) throw error
          setNotice({ tone: 'danger', words: { key: 'release.refused', params: { count: codes.length } } })
          return null
        }
      },
      'workOrder',
      null,
    )

  /** The cancel (the dialog's Cancel, with its reason) and — owr-ov-b4 (BLOCKS B33) — "Cancel anyway" with the reason for the cut pieces. */
  const cancelNow = (reason: string, override: OverrideInput | null) =>
    void write(
      async () => {
        try {
          const cancelled = await cancelWorkOrder(api, workOrderId, version(), reason, override ?? undefined)
          setCancelAnyway(null)
          setNotice({ tone: 'success', words: { key: 'notice.cancelled' } })
          return cancelled
        } catch (error) {
          // Pieces already cut: "Do it anyway…" asks why (the dialog closes; the window opens).
          const warnings = overrideWarningsOf(error)
          if (warnings) {
            setCancelAnyway({ warnings, reason })
            return null
          }
          setCancelAnyway(null)
          throw error
        }
      },
      'workOrder',
      null,
    )

  return (
    <>
    <WorkOrderRecordView
      model={model}
      thread={thread}
      fields={fields /* B-TH-280 */}
      actions={{
        readPictures, // owr-b-12 (12.4)
        onRetry: () => void load(),
        onRetryLabour: labour.retry,
        onOpenSplit: split.open,
        split: split.actions,
        extra: extra.actions,
        // B-W2b-245
        spec: spec.actions,
        // B-W2b-320
        substitute: { onOpen: () => value && substitute.open({ workOrderId: value.id, number: value.number }), dialog: substitute.actions },
        giveAll: giveAll.actions,
        // B-W2b-424
        close: close.actions,
        onRetryVariance: () => {
          variance.retry()
          close.actions.onRetry?.()
        },
        onRetryPart: () => value && void loadParts(value),
        onReload: () => void load(),
        onDismissNotice: () => setNotice(null),
        onDialog: (next) => {
          setDialog(next)
          setDialogProblem(null)
          if (next?.kind === 'reprint') setReprint(null)
        },
        onRelease: (overrideReason) => releaseNow(overrideReason, null),
        onMove: (move, override) => void write(() => moveWorkOrder(api, workOrderId, move, version(), override), 'workOrder', `notice.${move}`),
        onCancel: (reason) => cancelNow(reason, null), // owr-ov-b4 (B33)
        onSaveDetails: (details) => {
          dirty.current.delete('details')
          return write(() => updateWorkOrder(api, workOrderId, { version: version(), dueDate: details.dueDate, priority: details.priority, rush: details.rush }), 'workOrder', 'notice.saved')
        },
        onSaveSizes: (grid) => {
          dirty.current.delete('sizes')
          const wo = current.current
          if (!wo) return Promise.resolve(false)
          return write(() => setCells(api, workOrderId, { version: version(), cells: cellsBody(wo, grid) }), 'workOrder', 'notice.sizesSaved')
        },
        onDirty: (which, on) => {
          if (on) dirty.current.add(which)
          else dirty.current.delete(which)
        },
        onCorrect: (entryId, reason) =>
          void write(
            async () => {
              await correctCut(api, entryId, reason)
              setCutOpen(null)
              return null
            },
            'cut',
            'notice.corrected',
          ),
        onReprint: (bundleIds, reason, printerId) => {
          void (async () => {
            const results: ReprintRun['results'] = {}
            setReprint({ running: true, done: false, results })
            for (const bundleId of bundleIds) {
              try {
                const answer = await reprintBundle(api, bundleId, { reason, printerId })
                results[bundleId] = { state: 'done', code: answer.bundle.code }
              } catch (error) {
                results[bundleId] = { state: 'failed', words: writeProblem(error, 'bundle') }
              }
              setReprint({ running: true, done: false, results: { ...results } })
            }
            setReprint({ running: false, done: true, results: { ...results } })
            const wo = current.current
            if (wo) void loadParts(wo)
          })()
        },
        onCloseReprint: () => {
          setDialog(null)
          setReprint(null)
        },
        onOpenBundle: (bundleId) => {
          if (!bundleId) {
            setBundleOpen(null)
            return
          }
          setBundleOpen({ bundleId, scans: PART_LOADING })
          getBundleScans(api, workOrderId, bundleId)
            .then((scans) => setBundleOpen((open) => (open && open.bundleId === bundleId ? { bundleId, scans: part(scans) } : open)))
            .catch((error: unknown) => setBundleOpen((open) => (open && open.bundleId === bundleId ? { bundleId, scans: { value: null, problem: readProblem(error) } } : open)))
        },
        onOpenCut: setCutOpen,
        daily: {
          onDialog: (next: DailyDialog | null) => patchDaily({ dialog: next, problem: null }),
          onRetry: () => {
            const wo = current.current
            if (wo) loadDaily(wo)
          },
          // F-PR-05b: the kind the picked reason decides — a quality hold (/quality/holds) or a plain production hold (B-PR-21).
          onPlaceHold: (input) => {
            const key = newIdempotencyKey()
            if (input.kind === 'PRODUCTION')
              void dailyWrite(() => placeProductionHold(api, workOrderId, { reasonCode: input.reasonCode, note: input.reasonNote, brandWords: input.customerWords, version: version() }, key), { key: 'notice.heldProduction' })
            else void dailyWrite(() => placeHold(api, { workOrderIds: input.workOrderIds, reasonCode: input.reasonCode, reasonNote: input.reasonNote }, key), { key: input.workOrderIds.length === 1 ? 'notice.held' : 'notice.heldMany', params: { count: input.workOrderIds.length } })
          },
          onLiftHold: (input) => {
            const key = newIdempotencyKey()
            void dailyWrite(() => liftProductionHold(api, workOrderId, input.holdId, { version: input.version, reason: input.reason }, key), { key: 'notice.holdLifted' })
          },
          onReleaseHold: (input) => {
            const key = newIdempotencyKey()
            void dailyWrite(() => guard('releaseHold.stepUpSentence', () => releaseHold(api, input.holdId, { version: input.version, note: input.note, notMakerStatement: input.notMakerStatement }, key)), { key: 'notice.holdReleased' })
          },
          onReport: (input) => {
            const key = newIdempotencyKey()
            const pieces = input.cells.reduce((sum, cell) => sum + cell.quantity, 0)
            void dailyWrite(() => reportFinished(api, workOrderId, input, key), { key: 'notice.finished', params: { count: pieces } })
          },
          // owr-s4-ns-s9 (no-stops S9): Take back a report, with why; sizes left with more reserved than in stock are named.
          onTakeBack: (input) => {
            const key = newIdempotencyKey()
            void dailyWrite(
              () => reverseFinished(api, workOrderId, input.reportId, input.reason, key),
              (answer): DailyNotice => {
                const sizes = overReservedSizes(answer.finished.reports.find((report) => report.id === input.reportId) ?? null, answer.overReserved)
                return answer.overReserved.length > 0
                  ? { tone: 'warning', key: 'notice.takenBackReserved', params: { count: answer.reversed.pieces, sizes: sizes.join(', ') || '—' } }
                  : { key: 'notice.takenBack', params: { count: answer.reversed.pieces } }
              },
              takeBackRefusal, // gh-s4 (glitch hunt WO-5b): a work order closed meanwhile names its door
            )
          },
          onReserve: (hideIds) => {
            const wo = current.current
            if (!wo) return
            const key = newIdempotencyKey()
            // owr-s5-gh-walk2-hides (walk 2 E25): a refused line says its reason and its hide, not "someone changed it meanwhile".
            const codes = hideIds.map((hideId) => dailyRef.current.availability?.value?.hides.find((hide) => hide.hide.id === hideId)?.hide.code ?? '—')
            void dailyWrite(() => reserveHides(api, { siteId: wo.siteId, workOrderId: wo.id, hideIds }, key), { key: 'notice.reserved', params: { count: hideIds.length } }, (error) => reserveRefusal(error, codes))
          },
          onSplit: (input) => {
            const key = newIdempotencyKey()
            void dailyWrite(() => splitBundle(api, input.bundleId, { quantity: input.quantity, reason: input.reason, note: input.note, printerId: null }, key), { key: 'notice.split', params: { count: input.quantity } })
          },
          onStepUp: (code) => void submitStepUp(code),
          onCancelStepUp: cancelStepUp,
        },
        // B-TH-265
        orderFiles: orderFiles.actions,
        // F-PR-05a
        health: health.actions,
        onRetryGates: gates.retry,
        onPreview: preview,
        // F-PR-21
        supervisor: { ...assign.actions, onOpen: openAssign },
        // F-PR-22
        note: { ...note.actions, onOpen: openNote },
        // F-PR-05b
        customerCard: customerCard.actions,
        // F-SA-245: the decide window (Apply, Leave as is…, Read again) and its door (open another change, or close).
        changes: { ...changeReview.actions, onOpen: openChange },
        // ---- F-PR-06: the recuts' Mark cut; the bundles waiting at an operation are on Cutting & bundles (was ?tab=bundles) ----
        cut: cutParts.actions,
        onWaitingAt: (seq) => {
          const query = new URLSearchParams(params?.toString() ?? '')
          query.set('tab', 'cutting')
          if (seq === null) query.delete('at')
          else query.set('at', String(seq))
          router.replace(`${pathname}?${query.toString()}`)
        },
        // ---- end F-PR-06
      }}
    />
    {/* owr-ov-b1 (the override kit, BLOCKS B13, B14, B16): the release's passable stops, with a reason kept in the history. */}
    <DoItAnywayWindow
      open={anyway !== null}
      onClose={() => setAnyway(null)}
      warnings={anyway?.warnings ?? []}
      act={{ words: tp('release.anyway'), run: (override) => releaseNow(anyway?.materialReason ?? null, override), busy }}
    />
    {/* owr-ov-b4 (the override kit, BLOCKS B33): a cancel with pieces already cut, with a reason kept in the history. */}
    <DoItAnywayWindow
      open={cancelAnyway !== null}
      onClose={() => setCancelAnyway(null)}
      warnings={cancelAnyway?.warnings ?? []}
      act={{ words: tp('cancel.go'), run: (override) => cancelNow(cancelAnyway?.reason ?? '', override), busy }}
    />
    </>
  )
}

// ---- F-OP-212 (order page plan N4; 11-dock §5, D5): an ask of the page (files, Followers…, a door, Answer) names its record — the
// work order's own when the body names none: the dock's pick goes to that record's thread first (the work order's notes, or one of its
// orders' threads the pick offers), which then takes the ask; once per ask. Drawn inside the dock (where the frame's asks are); draws
// nothing.
function FollowFrameAsks({ workOrderId, choices, pick, onPick }: { workOrderId: string; choices: readonly OrderThreadChoice[]; pick: OrderFilesPick; onPick: (pick: OrderFilesPick) => void }) {
  const frame = useRecordFrame()
  const pending = pendingAskOf(frame)
  const record = pending?.record ?? null
  const next: OrderFilesPick | null = !record ? null : record.type === 'WorkOrder' ? (record.id === workOrderId ? 'workOrder' : null) : record.type === 'SalesOrder' && choices.some((choice) => choice.orderId === record.id) ? record.id : null
  const latest = useRef({ pick, onPick })
  latest.current = { pick, onPick }
  useEffect(() => {
    if (next !== null && next !== latest.current.pick) latest.current.onPick(next)
  }, [pending?.ask, next])
  return null
}
// ---- end F-OP-212
