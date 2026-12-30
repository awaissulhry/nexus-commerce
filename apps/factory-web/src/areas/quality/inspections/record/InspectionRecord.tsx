'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { newIdempotencyKey } from '../../../../lib/api/client'
import { isApiError, issueSaid } from '../../../../lib/api/errors'
import type { OverrideInput } from '@nexus/factory-domain/core/overrides'
// owr-ov-d1 (BLOCKS D15) + owr-ov-d2 (D13): the override kit's window — "The papers travel"; labels applied outside Nexus.
import { overrideWarningsOf, type OverrideWarning } from '../../../../lib/window-shell/override'
import { DoItAnywayWindow } from '../../../../lib/window-shell/view/DoItAnywayWindow'
import { formatTime } from '../../../../lib/i18n/format'
import { useLocale, useT } from '../../../../lib/i18n/provider'
import { companyPrefix } from '../../../../lib/session/session'
import { useOfficeApi, useOfficeSession } from '../../../../lib/session/context'
import { isStepUpCancelled, liveMatches, useLive, useRecordTab, useStepUp } from '../../_shared/hooks'
import { failedAgain, failedRead, hasIssue, newNcrAddress, problemKey, qualityCan, ready, reading, refusalLines, type Notice, type Read } from '../../_shared/model'
import { RecordWaiting } from '../../../_shared/record-frame/pattern-m' // owr-b-19 (19.1): the ONE pattern-M parts
import { QUALITY_WAITING } from '../../_shared/parts'
import { PlaceHold, type PlaceHoldPrefill } from '../../holds/place/PlaceHold'
import {
  assignInspections,
  cancelInspection,
  decideInspection,
  getFinalState,
  getInspection,
  getWorkOrderCells,
  defectPhotoName,
  listInspectionPhotos,
  listInspectors,
  listReleases,
  patchInspection,
  photoAddress,
  putDefects,
  readDefectPicker,
  releaseGarments,
  uploadDefectPhoto,
  type DefectBody,
  type FinalState,
  type InspectionPhoto,
  type InspectionRead,
  type Release,
} from '../api'
import {
  answer,
  ncrFromDefectsAddress,
  assigneeBody,
  assigneeValue,
  checklistBody,
  checklistRows,
  defectLineProblems,
  defectLinesOf,
  photosOf,
  planBody,
  planDraftOf,
  RECORD_TABS,
  draftOfNow,
  releaseDraftOf,
  releaseFromThis,
  signDraftOf,
  type AssignState,
  type ChecklistRow,
  type DefectsTabModel,
  type PlanDraft,
  type RecordDialog,
  type ReleaseDraft,
  type SignDraft,
} from '../model'
import { InspectionRecordView } from './view/InspectionRecordView'
// B-W2b-127: the W2b parts — the plan's sheet, Sample & AQL, the causes, the amendments.
import { depthCan, measurementDefect } from '../depth/model'
import { DepthMessages } from '../depth/parts'
import { useAmendments } from '../depth/use-amendments'
import { useFinalDepth } from '../depth/use-final-depth'
import { Alone } from '../../../../lib/alone/Alone'

/**
 * The inspection record's container (`/w/<company>/quality/inspections/<id>?tab=checks|decision`, SCR-076): reads the
 * inspection (with the maker check and whether it is the viewer's), the work order's final state (cells and the release
 * gate per cell for the viewer), the work order's releases and its style; saves the checklist per answer (one PATCH at a
 * time with the version read; a failed check asks for its note), the plan and the defects; signs the result and releases
 * garments (both ask for a fresh code on a 403 `stepUp`; a refused release says every open check in words); cancels.
 * Live events re-read; while a dialog holds work a banner says the record changed instead.
 */
export function InspectionRecord({ inspectionId }: { inspectionId: string }) {
  return (
    <DepthMessages>
      <Container inspectionId={inspectionId} />
    </DepthMessages>
  )
}

const DECISION_EVENTS = ['quality.inspection_', 'quality.garments_released', 'quality.release_reversed', 'quality.release_rule_changed'] as const
/** B-W2b-127: the bench's answers (the sheet) and the corrections (the amendments) move on their own. */
const SHEET_EVENTS = ['final_inspection.recorded'] as const
const AMEND_EVENTS = ['inspection_amendment.'] as const

const NO_DEFECTS: DefectsTabModel = { lines: [], saving: 'idle', library: reading(), photos: reading(), photoSrc: {} }

function Container({ inspectionId }: { inspectionId: string }) {
  const api = useOfficeApi()
  const session = useOfficeSession()
  const router = useRouter()
  const t = useT('quality')
  const locale = useLocale()
  const can = useMemo(() => qualityCan(session.permissions), [session.permissions])
  const depthRights = useMemo(() => depthCan(session.permissions), [session.permissions])
  const prefix = companyPrefix(session.company?.code ?? '')
  const tab = useRecordTab(RECORD_TABS)
  const [chartFrom, setChartFrom] = useState(1)
  const [chartSize, setChartSize] = useState<string | null>(null)
  const [read, setRead] = useState<Read<InspectionRead>>(reading())
  const [checklist, setChecklist] = useState<ChecklistRow[]>([])
  const [saving, setSaving] = useState<Record<string, 'saving' | 'saved' | 'failed'>>({})
  const [final, setFinal] = useState<Read<FinalState>>(reading())
  const [releases, setReleases] = useState<Read<readonly Release[]>>(reading())
  const [style, setStyle] = useState<Read<{ code: string; name: string }> | null>(null)
  const [asOf, setAsOf] = useState<string | null>(null)
  const [notice, setNotice] = useState<Notice | null>(null)
  const [dialog, setDialog] = useState<RecordDialog | null>(null)
  const [busy, setBusy] = useState(false)
  const [dialogProblem, setDialogProblem] = useState<string | null>(null)
  const [dialogLines, setDialogLines] = useState<readonly string[]>([])
  const [signDraft, setSignDraft] = useState<SignDraft | undefined>(undefined)
  const [releaseDraft, setReleaseDraft] = useState<ReleaseDraft | undefined>(undefined)
  const [releaseAsk, setReleaseAsk] = useState<readonly OverrideWarning[] | null>(null)
  const [planAsk, setPlanAsk] = useState<readonly OverrideWarning[] | null>(null)
  const [planDraft, setPlanDraft] = useState<PlanDraft | undefined>(undefined)
  const [cancelReason, setCancelReason] = useState('')
  // W2a (B-W2a-67): Defects & photos, Assign inspector, Place hold, Create NCR (opens B-W2a-68's New NCR).
  const [defects, setDefects] = useState<DefectsTabModel>(NO_DEFECTS)
  const [assign, setAssign] = useState<AssignState | null>(null)
  const [hold, setHold] = useState<PlaceHoldPrefill | null>(null)
  const assignKey = useRef<string | null>(null)
  const [stale, setStale] = useState<string | null>(null)
  const { stepUp, guard, submitStepUp, cancelStepUp } = useStepUp(api)
  const version = useRef<number | null>(null)
  // B-W2b-127: the plan's sheet and the amendments read beside the record (the sheet's writes share its version).
  const onPlan = read.value?.inspection.planVersion != null
  const signedNow = read.value ? read.value.inspection.status === 'PASSED' || read.value.inspection.status === 'FAILED' : false
  const depthFinal = useFinalDepth({ api, inspectionId, onPlan, tab, language: locale, canDefects: can.defectsView, canAql: depthRights.aqlView, companyId: read.value?.inspection.companyId ?? null, version })
  const amendments = useAmendments({ api, kind: 'Inspection', id: inspectionId, enabled: signedNow, guard, onSigned: () => void load() })
  const pending = useRef<ChecklistRow[] | null>(null)
  const savingNow = useRef(false)
  const signKey = useRef<string | null>(null)
  const releaseKey = useRef<string | null>(null)

  const load = useCallback(async () => {
    if (!can.inspectionsView) return
    try {
      const answerRead = await getInspection(api, inspectionId)
      setRead(ready(answerRead))
      setChecklist(checklistRows(answerRead.inspection, answerRead.packagingAsked))
      setDefects((current) => ({ ...current, lines: defectLinesOf(answerRead.inspection), saving: current.saving === 'saving' ? 'saving' : 'idle' }))
      version.current = answerRead.inspection.version
      setAsOf(new Date().toISOString())
      setStale(null)
      const workOrderId = answerRead.inspection.workOrderId
      getFinalState(api, workOrderId, inspectionId)
        .then((state) => setFinal(ready(state)))
        .catch((error: unknown) => setFinal(failedAgain(problemKey(error))))
      listReleases(api, { workOrderId, limit: 200 })
        .then((list) => setReleases(ready(list)))
        .catch((error: unknown) => setReleases(failedAgain(problemKey(error))))
      if (can.workOrdersView) {
        getWorkOrderCells(api, workOrderId)
          .then((workOrder) => setStyle(ready({ code: workOrder.style.code, name: workOrder.style.name })))
          .catch(() => setStyle(null))
      }
    } catch (error) {
      setRead(failedAgain(problemKey(error)))
    }
  }, [api, can.inspectionsView, can.workOrdersView, inspectionId])

  useEffect(() => {
    void load()
  }, [load])

  // ---- Defects & photos: the library's picker and the inspection's photos, read when the tab opens ----
  const loadPhotos = useCallback(async () => {
    if (!can.filesRead) {
      setDefects((current) => ({ ...current, photos: failedRead('problem.forbidden') }))
      return
    }
    try {
      const photos = await listInspectionPhotos(api, inspectionId)
      setDefects((current) => ({ ...current, photos: ready(photos) }))
      for (const photo of photos) {
        photoAddress(api, photo.id)
          .then((src) => setDefects((current) => ({ ...current, photoSrc: { ...current.photoSrc, [photo.id]: src } })))
          .catch(() => undefined)
      }
    } catch (error) {
      setDefects((current) => ({ ...current, photos: failedRead(problemKey(error)) }))
    }
  }, [api, can.filesRead, inspectionId])

  useEffect(() => {
    if (tab !== 'defects') return
    readDefectPicker(api)
      .then((library) => setDefects((current) => ({ ...current, library: ready(library) })))
      .catch((error: unknown) => setDefects((current) => ({ ...current, library: failedRead(problemKey(error)) })))
    void loadPhotos()
  }, [api, loadPhotos, tab])

  const live = useLive(
    (change) => {
      if (liveMatches(change, SHEET_EVENTS)) void depthFinal.loadSheet()
      if (liveMatches(change, AMEND_EVENTS)) void amendments.load()
      if (!liveMatches(change, DECISION_EVENTS)) return
      if (dialog) void (change.own || setStale(formatTime(new Date(), { locale }))) // owr-b-6b: the record's keys are the frame's (no keys dialog of its own)
      else void load()
    },
    () => {
      void load()
      void depthFinal.loadSheet()
      void amendments.load()
    },
  )

  // ---- the checklist: one PATCH at a time with the newest version; answers typed meanwhile wait and go next ----
  const flush = useCallback(async () => {
    if (savingNow.current || !pending.current || version.current === null) return
    const rows = pending.current
    pending.current = null
    savingNow.current = true
    const codes = rows.filter((row) => row.answered).map((row) => row.code)
    try {
      const inspection = await patchInspection(api, inspectionId, { version: version.current, checklist: checklistBody(rows) })
      version.current = inspection.version
      setRead((current) => (current.value ? ready({ ...current.value, inspection }) : current))
      setSaving((current) => Object.fromEntries(Object.entries(current).map(([code, state]) => [code, state === 'saving' && codes.includes(code) ? 'saved' : state])))
    } catch (error) {
      setSaving((current) => Object.fromEntries(Object.entries(current).map(([code, state]) => [code, state === 'saving' ? 'failed' : state])))
      setNotice({ key: isApiError(error) && error.kind === 'conflict' ? 'problem.conflict' : problemKey(error), tone: 'warning' })
      if (isApiError(error) && error.kind === 'conflict') void load()
    } finally {
      savingNow.current = false
      if (pending.current) void flush()
    }
  }, [api, inspectionId, load])

  const onAnswer = useCallback(
    (code: string, change: { ok?: boolean | null; note?: string | null }) => {
      setChecklist((current) => {
        const next = answer(current, code, change)
        const row = next.find((entry) => entry.code === code)!
        // A failed check waits for its note (the API refuses a failed check without one).
        if (row.ok === false && !(row.note ?? '').trim()) {
          setSaving((states) => ({ ...states, [code]: 'failed' }))
          setNotice({ key: 'checklist.needNote', tone: 'info' })
          return next
        }
        setSaving((states) => ({ ...states, [code]: 'saving' }))
        pending.current = next
        void flush()
        return next
      })
    },
    [flush],
  )

  // ---- dialogs ----
  const openDialog = (next: RecordDialog | null) => {
    setDialogProblem(null)
    setDialogLines([])
    const inspection = read.value?.inspection
    if (next?.kind === 'sign' && inspection) {
      setSignDraft(signDraftOf({ ...inspection, checklist: checklistBody(checklist) }))
      signKey.current = null
    }
    if (next?.kind === 'release' && final.value) {
      // owr-ov-d (BLOCKS D9): an OPEN or FAILED inspection's cell starts at its room worked out here (who may release before it passes).
      const cells = (inspection ? releaseFromThis(final.value, inspection, can)?.cells : null) ?? final.value.cells
      const cell = cells.find((entry) => entry.workOrderSizeId === next.workOrderSizeId)
      if (cell) setReleaseDraft(releaseDraftOf(cell))
      releaseKey.current = null
    }
    if (next?.kind === 'plan' && inspection) setPlanDraft(planDraftOf(inspection))
    if (next?.kind === 'cancel') setCancelReason('')
    setDialog(next)
    if (next === null && stale) void load()
  }

  const sign = useCallback(async () => {
    const value = read.value
    if (!value || !signDraft || version.current === null) return
    setBusy(true)
    setDialogProblem(null)
    setDialogLines([])
    signKey.current ??= newIdempotencyKey()
    const key = signKey.current
    try {
      const inspection = await guard('stepUp.sentence.sign', () =>
        decideInspection(
          api,
          inspectionId,
          {
            version: version.current!,
            result: signDraft.result,
            // B-W2b-127: on a plan none is sent (the API writes it from the results, 409 PLAN_CHECKS otherwise).
            ...(value.inspection.planVersion ? {} : { checklist: checklistBody(checklist) }),
            ...(value.statementNeeded ? { notMakerStatement: signDraft.statement } : {}),
            overrideReason: signDraft.overrideReason.trim() || null,
            note: signDraft.note.trim() || null,
          },
          key,
        ),
      )
      signKey.current = null
      version.current = inspection.version
      setDialog(null)
      setNotice({ key: inspection.status === 'PASSED' ? 'sign.donePass' : 'sign.doneFail', tone: inspection.status === 'PASSED' ? 'success' : 'warning' })
      void load()
      router.replace(`${prefix}/quality/inspections/${encodeURIComponent(inspectionId)}?tab=decision`, { scroll: false })
    } catch (error) {
      if (isStepUpCancelled(error)) setDialogProblem('stepUp.cancelled')
      else {
        signKey.current = null
        setDialogProblem(hasIssue(error, 'maker') ? 'sign.problem.maker' : isApiError(error) && (error.kind === 'invalid' || error.kind === 'conflict') ? 'sign.problem.refused' : problemKey(error))
        if (isApiError(error)) setDialogLines(error.issues.map(issueSaid).filter(Boolean))
      }
    } finally {
      setBusy(false)
    }
  }, [api, checklist, guard, inspectionId, load, prefix, read.value, router, signDraft])

  const release = useCallback(async (override?: OverrideInput) => {
    if (!releaseDraft || dialog?.kind !== 'release') return
    const cellId = dialog.workOrderSizeId
    setBusy(true)
    setDialogProblem(null)
    setDialogLines([])
    releaseKey.current ??= newIdempotencyKey()
    const key = releaseKey.current
    try {
      const answerRelease = await guard('stepUp.sentence.release', () =>
        releaseGarments(
          api,
          { inspectionId, workOrderSizeId: cellId, quantity: Number(releaseDraft.quantity), ...(releaseDraft.serialIds.length > 0 ? { serialIds: releaseDraft.serialIds } : {}), note: releaseDraft.note.trim() || null, ...(override ? { override } : {}) },
          key,
        ),
      )
      releaseKey.current = null
      setReleaseAsk(null)
      setDialog(null)
      setNotice({ key: 'release.done', tone: 'success', params: { count: answerRelease.release.quantity, number: answerRelease.release.releaseNumber ?? answerRelease.release.number } })
      void load()
    } catch (error) {
      const papers = isStepUpCancelled(error) ? null : overrideWarningsOf(error) // owr-ov-d1/d2 (BLOCKS D15, D13): warnings passed with a reason
      if (isStepUpCancelled(error)) setDialogProblem('stepUp.cancelled')
      else if (papers) {
        releaseKey.current = null
        setReleaseAsk(papers)
      } else {
        releaseKey.current = null
        const lines = refusalLines(error, 'checks')
        setDialogProblem(lines.length > 0 ? 'release.problem.gate' : hasIssue(error, 'maker') ? 'release.problem.maker' : problemKey(error))
        setDialogLines(lines.length > 0 ? lines.map((line) => `${t(`gate.${line.code}`)}: ${line.message}${line.fix ? ` → ${line.fix}` : ''}`) : isApiError(error) ? error.issues.map(issueSaid).filter(Boolean) : [])
        getFinalState(api, read.value?.inspection.workOrderId ?? '', inspectionId)
          .then((state) => {
            setFinal(ready(state))
            setReleaseDraft((draft) => draft && draftOfNow(draft, state.cells.find((cell) => cell.workOrderSizeId === cellId)))
          })
          .catch(() => undefined)
      }
    } finally {
      setBusy(false)
    }
  }, [api, dialog, guard, inspectionId, load, read.value, releaseDraft, t])

  const savePlan = useCallback(async (override?: OverrideInput) => {
    if (!planDraft || version.current === null) return
    setBusy(true)
    setDialogProblem(null)
    try {
      const inspection = await patchInspection(api, inspectionId, { version: version.current, ...planBody(planDraft), ...(override ? { override } : {}) })
      version.current = inspection.version
      setRead((current) => (current.value ? ready({ ...current.value, inspection }) : current))
      setPlanAsk(null)
      setDialog(null)
      setNotice({ key: 'plan.saved', tone: 'success' })
    } catch (error) {
      // owr-ov-d2 (BLOCKS D2): a new lot above the garments scanned as finished — "Do it anyway…" asks why, then saves it.
      const warnings = overrideWarningsOf(error)
      if (warnings) return void setPlanAsk(warnings)
      setDialogProblem(isApiError(error) && error.kind === 'invalid' ? 'plan.problem.refused' : problemKey(error))
      if (isApiError(error) && error.kind === 'conflict') void load()
    } finally {
      setBusy(false)
    }
  }, [api, inspectionId, load, planDraft])

  /** One change of the defects: the whole list saved (PUT) with the version read; the answer is what the screen shows. */
  const saveLines = useCallback(
    async (next: readonly DefectBody[]): Promise<boolean> => {
      const inspection = read.value?.inspection
      if (!inspection || version.current === null) return false
      const problems = defectLineProblems(next, inspection.plan.sampleSize)
      if (problems.length > 0) {
        setDefects((current) => ({ ...current, problem: problems[0]!, lines_refused: [] }))
        return false
      }
      setDefects((current) => ({ ...current, lines: [...next], saving: 'saving', problem: null, lines_refused: [] }))
      try {
        const saved = await putDefects(api, inspectionId, { version: version.current, defects: next })
        version.current = saved.version
        setRead((current) => (current.value ? ready({ ...current.value, inspection: saved }) : current))
        setDefects((current) => ({ ...current, lines: defectLinesOf(saved), saving: 'saved' }))
        return true
      } catch (error) {
        setDefects((current) => ({
          ...current,
          lines: defectLinesOf(inspection),
          saving: 'failed',
          problem: isApiError(error) && error.kind === 'invalid' ? 'defects.problem.refused' : problemKey(error),
          lines_refused: isApiError(error) ? error.issues.map(issueSaid).filter(Boolean) : [],
        }))
        if (isApiError(error) && error.kind === 'conflict') void load()
        return false
      }
    },
    [api, inspectionId, load, read.value],
  )

  /** A defect's photo with its marks: the marked copy is uploaded under the line's code, then the photos are read again. */
  const savePhoto = useCallback(
    async (index: number, photo: Blob) => {
      const inspection = read.value?.inspection
      const line = defects.lines[index]
      if (!inspection || !line) return
      setDefects((current) => ({ ...current, uploading: line.code, problem: null }))
      try {
        const count = photosOf(defects.photos.value ?? ([] as InspectionPhoto[]), line.code).length
        await uploadDefectPhoto(api, { id: inspection.id, companyId: inspection.companyId }, photo, defectPhotoName(line.code, count + 1))
        setDialog(null)
        setNotice({ key: 'defects.photoSaved', tone: 'success', params: { code: line.code } })
        await loadPhotos()
      } catch (error) {
        setDefects((current) => ({ ...current, problem: problemKey(error) }))
      } finally {
        setDefects((current) => ({ ...current, uploading: null }))
      }
    },
    [api, defects.lines, defects.photos.value, loadPhotos, read.value],
  )

  // ---- Assign inspector (qi-assign) ----
  const openAssign = useCallback(() => {
    const inspection = read.value?.inspection
    if (!inspection) return
    assignKey.current = null
    setAssign({ ids: [inspection.id], siteId: inspection.siteId, people: reading(), value: assigneeValue(inspection.assigned), busy: false, problem: null, lines: [] })
    listInspectors(api, inspection.siteId, [inspection.workOrderId])
      .then((people) => setAssign((current) => (current ? { ...current, people: ready(people) } : current)))
      .catch((error: unknown) => setAssign((current) => (current ? { ...current, people: failedRead(problemKey(error)) } : current)))
  }, [api, read.value])

  const saveAssign = useCallback(async () => {
    const inspection = read.value?.inspection
    if (!assign || !inspection || version.current === null) return
    setAssign({ ...assign, busy: true, problem: null, lines: [] })
    assignKey.current ??= newIdempotencyKey()
    try {
      await assignInspections(api, { inspections: [{ id: inspection.id, version: version.current }], ...assigneeBody(assign.value) }, assignKey.current)
      assignKey.current = null
      setAssign(null)
      setNotice({ key: assign.value ? 'assign.done' : 'assign.cleared', tone: 'success', params: { count: 1 } })
      void load()
    } catch (error) {
      if (!isApiError(error) || error.kind !== 'conflict') assignKey.current = null
      setAssign((current) => (current ? { ...current, busy: false, problem: isApiError(error) && error.kind === 'conflict' ? 'assign.problem.refused' : problemKey(error), lines: isApiError(error) ? error.issues.map(issueSaid).filter(Boolean) : [] } : current))
    }
  }, [api, assign, load, read.value])

  const cancel = useCallback(async () => {
    if (version.current === null) return
    setBusy(true)
    setDialogProblem(null)
    try {
      await cancelInspection(api, inspectionId, { version: version.current, reason: cancelReason.trim() })
      setDialog(null)
      setNotice({ key: 'cancel.done', tone: 'info' })
      void load()
    } catch (error) {
      setDialogProblem(problemKey(error))
    } finally {
      setBusy(false)
    }
  }, [api, cancelReason, inspectionId, load])

  // owr-b-6b (D12, R1): before the record is read — no right, failed or missing, loading — the same design band (the way back, the
  // state's title) and today's state card in the body.
  const back = { href: `${prefix}/quality/inspections`, label: t('record.back') }
  if (!can.inspectionsView) return <RecordWaiting look={QUALITY_WAITING} recordType="Inspection" back={back} problem="problem.forbidden" />
  if (read.problem) return <RecordWaiting look={QUALITY_WAITING} recordType="Inspection" back={back} problem={read.problem} onRetry={() => void load()} />
  if (!read.value) return <RecordWaiting look={QUALITY_WAITING} recordType="Inspection" back={back} />

  return (
    <>
    <InspectionRecordView
      model={{
        prefix,
        me: session.user.id,
        can,
        tab,
        read: read.value,
        checklist,
        saving,
        final,
        releases,
        style,
        asOf,
        live,
        notice,
        dialog,
        busy,
        dialogProblem,
        dialogLines,
        signDraft,
        releaseDraft,
        planDraft,
        cancelReason,
        stale,
        defects,
        assign,
        depth: { can: depthRights, final: depthFinal.state, amendments: amendments.state, chartFrom, chartSize },
      }}
      stepUp={stepUp}
      amendAlone={amendments.state.read?.value?.alone ? <Alone says={amendments.state.read.value.alone} companyId={amendments.state.read.value.record.companyId} onSwitched={() => void amendments.load()} /> : undefined}
      alone={(read.value.alone ?? final.value?.alone) ? <Alone says={read.value.alone ?? final.value?.alone} companyId={read.value.inspection.companyId} onSwitched={() => void load()} /> : undefined}
      actions={{
        onDialog: openDialog,
        onAnswer,
        onSignDraft: setSignDraft,
        onSign: () => void sign(),
        onReleaseDraft: setReleaseDraft,
        onRelease: () => void release(),
        onPlanDraft: setPlanDraft,
        onSavePlan: () => void savePlan(),
        onLines: saveLines,
        onPhoto: (index, photo) => void savePhoto(index, photo),
        onRetryDefects: () => {
          void loadPhotos()
          readDefectPicker(api)
            .then((library) => setDefects((current) => ({ ...current, library: ready(library) })))
            .catch((error: unknown) => setDefects((current) => ({ ...current, library: failedRead(problemKey(error)) })))
        },
        onDismissDefects: () => setDefects((current) => ({ ...current, problem: null, lines_refused: [] })),
        onAssign: openAssign,
        onAssignValue: (value) => setAssign((current) => (current ? { ...current, value } : current)),
        onAssignSave: () => void saveAssign(),
        onAssignClose: () => setAssign(null),
        onPlaceHold: () => {
          const value = read.value
          if (!value) return
          setHold({ subjectType: 'WorkOrder', subjectIds: [value.workOrder.id], sourceType: 'Inspection', sourceId: value.inspection.id, fromLabel: value.inspection.label })
        },
        onRaiseNcr: () => {
          const value = read.value
          if (value) router.push(newNcrAddress(prefix, 'Inspection', value.inspection.id))
        },
        // B-W2b-17: the picked defect lines, and New NCR from them (`&defects=`: the NCR prefill reads only those lines).
        onPickDefects: (keys) => setDefects((current) => ({ ...current, selected: [...keys] })),
        onRaiseNcrFrom: (defectIds) => {
          const value = read.value
          if (value && defectIds.length > 0) router.push(ncrFromDefectsAddress(newNcrAddress(prefix, 'Inspection', value.inspection.id), defectIds))
        },
        onCancelReason: setCancelReason,
        onCancel: () => void cancel(),
        onReload: () => void load(),
        onRetryFinal: () => void load(),
        onDismissNotice: () => setNotice(null),
        onStepUpSubmit: (code) => void submitStepUp(code),
        onStepUpCancel: cancelStepUp,
        depth: {
          onUnit: depthFinal.setUnit,
          onAnswerResult: (body) => void depthFinal.answer(body),
          onMeasure: depthFinal.measure,
          onChartPage: setChartFrom,
          onChartSize: setChartSize,
          onCreateDefect: (point, _unit, words) => {
            void saveLines(measurementDefect(defects.lines, point, words))
            setNotice({ key: 'defects.saved', tone: 'success' })
          },
          onRetrySheet: () => void depthFinal.loadSheet(),
          onRetryAql: () => void depthFinal.loadAql(),
          onOpenProfile: depthFinal.openProfile,
          onProfileDraft: depthFinal.setProfileDraft,
          onSaveProfile: () => void depthFinal.saveProfile(),
          onOpen: amendments.open,
          onDraft: amendments.setDraft,
          onRefuseReason: amendments.setRefuseReason,
          onRequest: () => void amendments.request(),
          onSign: (id) => void amendments.sign(id),
          onRefuse: () => void amendments.refuse(),
          onRetry: () => void amendments.load(),
          onDismiss: amendments.dismiss,
        },
      }}
    />
    <DoItAnywayWindow
      open={releaseAsk !== null}
      onClose={() => setReleaseAsk(null)}
      warnings={releaseAsk ?? []}
      act={{ words: t('release.confirm', { count: Number(releaseDraft?.quantity) || 0 }), run: (override) => void release(override), busy }}
    />
    <DoItAnywayWindow
      open={planAsk !== null}
      onClose={() => setPlanAsk(null)}
      warnings={planAsk ?? []}
      act={{ words: t('plan.save'), run: (override) => void savePlan(override), busy }}
    />
    <PlaceHold
      open={hold !== null}
      prefill={hold}
      onClose={() => setHold(null)}
      onPlaced={(placed) => {
        setHold(null)
        setNotice({ key: placed.workOrdersHeld > 0 ? 'hold.placedWorkOrder' : 'hold.placed', tone: 'success' })
        void load()
      }}
    />
    </>
  )
}
