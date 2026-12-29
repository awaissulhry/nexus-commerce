'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { usePathname, useRouter, useSearchParams } from 'next/navigation'
import { printPdf } from '../../../../lib/print-pdf'
import { newIdempotencyKey } from '../../../../lib/api/client'
import { isApiError } from '../../../../lib/api/errors'
import { companyPrefix } from '../../../../lib/session/session'
import { UNDO_SECONDS } from '../../../../lib/undo/model'
import { useAskPerson } from '../../../purchasing/buying/ask/use-ask-person'
import { useUndo } from '../../../../lib/undo/use-undo'
import { useOfficeApi, useOfficeSession } from '../../../../lib/session/context'
import { isStepUpCancelled, liveMatches, useLive, useStepUp } from '../../../quality/_shared/hooks'
import { problemKey } from '../../../quality/_shared/model'
import { RecordProblem, RecordSkeleton } from '../../../quality/_shared/parts'
import {
  alterationSheet,
  cancelRepair,
  scrapRepair,
  changeRepair,
  checkRepair,
  getRepair,
  listRepairPhotos,
  makeRepairWorkOrder,
  moveRepair,
  photoAddress,
  previewSourceDdt,
  receiveRepair,
  repairWorkOrderOptions,
  shipRepair,
  takeBackRepair,
  uploadRepairPhoto,
  type Repair,
} from '../api'
import { BLANK_CHECKLIST, checklistBody, checklistProblems, ddtBody, intakeOf, MOVE_OF, onlyOffice, refusalOf, repairPatchOf, returnsCan, companyToday, type ChecklistDraft, type Words } from '../model'
import { isNewer, MERGED_REPAIR_TABS, REPAIR_TABS, tabOfAddress, type PhotoView, type RepairDialog, type RepairModel } from '../view-model'
import { ReturnsMessages, useWords } from '../view/parts'
import { useEstimate } from '../estimate/use-estimate'
import { RepairRecordView } from './view/RepairRecordView'
// ---- B-TH-259: the repair on RecordFrame — the docked thread shared with its customer (B-TH-081), the states before the read in the frame ----
import { OfficeRecordThread } from '../../../_shared/record-thread/OfficeRecordThread'
import { RecordFrame } from '../../../_shared/record-frame/RecordFrame'
import Link from 'next/link'

/**
 * A repair's container (`/w/<company>/sales/returns/repairs/<id>?tab=…`, SCR-112): reads the repair (its steps answered
 * by the API, held in our words) and its photos; runs ONE write at a time with the version read (a stale one reads the
 * repair again and says so). The safety check is an e-signature: the API asks a fresh code after every other check, the
 * DS step-up dialog takes it and the check is sent once more. The way back previews its DDT (Shipping's source DDT) and
 * issues it inside the ship step. Live repair events of this repair read it again, or, while a dialog or an edit is
 * open, say it changed with Reload. `?created=1` says the repair was made. B-W2b-352: the Estimate tab (`useEstimate`: the
 * revisions, autosaved cells, send, the customer's answer), read again with every move of the repair.
 */
export function RepairRecord({ repairId }: { repairId: string }) {
  return (
    <ReturnsMessages>
      <Container repairId={repairId} />
    </ReturnsMessages>
  )
}


/** The last signed check as a draft (a person re-checks from what was found), else a blank one. */
function checklistOf(repair: Repair): ChecklistDraft {
  const list = repair.safety.checklist
  if (!list || repair.safety.state === 'OUTDATED') return BLANK_CHECKLIST
  const point = (value: string) => (value === 'PASS' || value === 'FAIL' || value === 'NOT_APPLICABLE' ? value : '')
  return {
    seams: point(list.seams),
    abrasionZones: point(list.abrasionZones),
    closures: point(list.closures),
    protectors: point(list.protectors.result),
    replaced: list.protectors.replaced,
    lot: list.protectors.lot ?? '',
    level: list.protectors.level === '1' || list.protectors.level === '2' ? list.protectors.level : '',
    certificateCovers: list.certificateCovers,
    note: list.note ?? '',
  }
}

function Container({ repairId }: { repairId: string }) {
  const api = useOfficeApi()
  const session = useOfficeSession()
  const router = useRouter()
  const pathname = usePathname()
  const params = useSearchParams()
  const t = useWords()
  const can = useMemo(() => returnsCan(session.permissions), [session.permissions])
  const prefix = companyPrefix(session.company?.code ?? '')
  // B-TH-259 (R-8): an old `?tab=activity` lands on Intake & photos (the frame opens the thread).
  const tab = tabOfAddress(REPAIR_TABS, MERGED_REPAIR_TABS, params?.get('tab'))
  const today = companyToday()
  const [offline, setOffline] = useState(false)
  useEffect(() => {
    const update = () => setOffline(typeof navigator !== 'undefined' && navigator.onLine === false)
    update()
    window.addEventListener('online', update)
    window.addEventListener('offline', update)
    return () => {
      window.removeEventListener('online', update)
      window.removeEventListener('offline', update)
    }
  }, [])

  const [repair, setRepair] = useState<Repair | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const [changedAt, setChangedAt] = useState<string | null>(null)
  const [receipt, setReceipt] = useState<RepairModel['receipt']>(null)
  const [edit, setEdit] = useState<RepairModel['edit']>(null)
  const [photos, setPhotos] = useState<PhotoView[]>([])
  const [photosUnread, setPhotosUnread] = useState(false)
  const [uploading, setUploading] = useState(false)
  const [checklist, setChecklist] = useState<ChecklistDraft>(BLANK_CHECKLIST)
  const [checkBusy, setCheckBusy] = useState(false)
  const [checkProblem, setCheckProblem] = useState<Words | null>(null)
  const [showCheckProblems, setShowCheckProblems] = useState(false)
  const [dialog, setDialog] = useState<RepairDialog | null>(null)
  const [dialogBusy, setDialogBusy] = useState(false)
  const [dialogProblem, setDialogProblem] = useState<Words | null>(null)
  const { stepUp, guard, submitStepUp, cancelStepUp } = useStepUp(api)
  const latest = useRef<Repair | null>(null)
  latest.current = repair
  const quiet = useRef(false)
  const estimateOpen = useRef(false)
  quiet.current = dialog !== null || edit !== null || checkBusy || estimateOpen.current
  const busyNow = useRef(false)
  busyNow.current = dialogBusy || checkBusy
  const estimateReload = useRef<() => void>(() => undefined)
  const dialogKey = useRef<string>(newIdempotencyKey())
  const { doneWithUndo } = useUndo()
  const person = useAskPerson({ api })

  const load = useCallback(async () => {
    try {
      const next = await getRepair(api, repairId)
      setRepair(next)
      setProblem(null)
      setChangedAt(null)
      return next
    } catch (error) {
      setProblem(problemKey(error))
      return null
    }
  }, [api, repairId])

  const loadPhotos = useCallback(async () => {
    if (!can.filesRead) return
    let files: Awaited<ReturnType<typeof listRepairPhotos>>
    try {
      files = await listRepairPhotos(api, repairId)
      setPhotosUnread(false)
    } catch {
      return setPhotosUnread(true)
    }
    setPhotos(files.map((file) => ({ id: file.id, name: file.originalName, src: null })))
    for (const file of files) {
      photoAddress(api, file.id)
        .then((src) => setPhotos((current) => current.map((entry) => (entry.id === file.id ? { ...entry, src } : entry))))
        .catch(() => undefined)
    }
  }, [api, can.filesRead, repairId])

  useEffect(() => {
    void load()
    void loadPhotos()
  }, [load, loadPhotos])
  // The checklist starts from the last signed one when the record (re)arrives with a new check.
  const checkedAt = repair?.safety.checkedAt ?? null
  useEffect(() => {
    if (repair) setChecklist(checklistOf(repair))
  }, [repair?.id, checkedAt, repair?.repairedAt])

  /** Is there something newer than what this page read last (its work order too)? While a press of one's own runs, its answer reads the page again anyway. */
  const changedByOthers = useCallback(async () => {
    if (busyNow.current) return
    const next = await getRepair(api, repairId).catch(() => null)
    const seen = latest.current
    if (!busyNow.current && next && seen && (isNewer(next, seen) || next.workOrder?.status !== seen.workOrder?.status)) setChangedAt(new Date().toISOString())
  }, [api, repairId])

  // owr-b-5b (D12, W12): the band shows no Live word; the live changes still reload the record.
  useLive(
    (change) => {
      if (!liveMatches(change, ['repair.', 'repair_estimate.', 'workorder.']) ) return
      if ((change.type.startsWith('repair.') || change.type.startsWith('repair_estimate.')) && change.fields.repairId !== repairId) return
      if (change.type.startsWith('repair_estimate.')) return void estimateReload.current()
      if (change.type.startsWith('workorder.') && change.fields.workOrderId !== latest.current?.workOrder?.id) return
      // Behind an open window the page stays as it is, and says so when somebody ELSE changed it: never after one's own press.
      if (quiet.current) void changedByOthers()
      else void load()
    },
    () => void load(),
  )

  const estimate = useEstimate({ api, repairId, repairVersion: repair?.version ?? null, can, today, reloadRepair: load, onDone: (words, tone = 'success') => setReceipt({ tone, words }) })
  estimateReload.current = estimate.reload
  estimateOpen.current = estimate.model.dialog !== null

  const created = params?.get('created') === '1'
  useEffect(() => {
    if (!repair || !created) return
    setReceipt({ tone: 'success', words: { key: 'done.repairCreated', params: { number: repair.number } } })
    router.replace(pathname, { scroll: false })
  }, [repair?.id, created])

  // The work order's options when its dialog opens (Production's routing steps).
  const wantOptions = dialog?.kind === 'workOrder' && dialog.options === null && dialog.problem === null
  useEffect(() => {
    if (!wantOptions || !repair) return
    repairWorkOrderOptions(api, repair.id)
      .then((options) => setDialog((open) => (open?.kind === 'workOrder' ? { ...open, options, seqs: options.steps.filter((step) => step.available).length === 1 ? options.steps.filter((step) => step.available).map((step) => step.seq) : open.seqs } : open)))
      .catch((error) => setDialog((open) => (open?.kind === 'workOrder' ? { ...open, problem: `quality:${problemKey(error)}` } : open)))
  }, [api, wantOptions, repair?.id])

  const openDialog = (next: RepairDialog | null) => {
    if (next && (dialog === null || dialog.kind !== next.kind)) {
      dialogKey.current = newIdempotencyKey()
      setDialogProblem(null)
    }
    setDialog(next)
  }

  const previewShip = async () => {
    const current = latest.current
    if (!current || dialog?.kind !== 'ship' || dialog.useLive) return
    setDialog({ ...dialog, previewing: true })
    try {
      const preview = await previewSourceDdt(api, 'RepairOrder', current, ddtBody(dialog.draft, 'REPAIR'))
      setDialog((open) => (open?.kind === 'ship' ? { ...open, preview, previewing: false } : open))
    } catch (error) {
      setDialog((open) => (open?.kind === 'ship' ? { ...open, previewing: false } : open))
      setDialogProblem(refusalOf(error))
    }
  }

  const done = async (words: Words, href?: string) => {
    setReceipt({ tone: 'success', words, ...(href ? { href } : {}) })
    await load()
  }

  const submitDialog = async () => {
    const current = latest.current
    if (!current || !dialog || dialogBusy) return
    setDialogBusy(true)
    setDialogProblem(null)
    try {
      switch (dialog.kind) {
        case 'receive':
          await receiveRepair(api, current, { inboundDdtNumber: dialog.ddtNumber.trim() || null, inboundDdtDate: dialog.ddtDate || null, note: dialog.note.trim() || null }, dialogKey.current)
          setDialog(null)
          await done({ key: 'done.repairReceived', params: { number: current.number } })
          break
        case 'move': {
          const next = await moveRepair(api, current, MOVE_OF[dialog.action], dialog.note.trim() || null, dialogKey.current)
          setDialog(null)
          setRepair(next)
          setReceipt({ tone: 'success', words: { key: 'done.moved', params: { stage: `stagePill.${next.stage}` } } })
          break
        }
        case 'workOrder': {
          const order = await makeRepairWorkOrder(api, current, [...dialog.seqs], dialogKey.current)
          setDialog(null)
          await done({ key: 'done.workOrder', params: { number: order.number } }, `${prefix}/production/work-orders/${encodeURIComponent(order.id)}`)
          break
        }
        case 'ship': {
          const answer = await shipRepair(api, current, { note: dialog.note.trim() || null, ...(dialog.useLive ? {} : { ddt: ddtBody(dialog.draft, 'REPAIR') }) }, dialogKey.current)
          setDialog(null)
          setRepair(answer.repair)
          // Unrepaired and unchecked: that line stays on the page, it asks for a letter.
          setReceipt(answer.warnings.length > 0 ? { tone: 'warning', words: { key: 'done.shippedWarning', params: { number: answer.ddt.number } } } : null)
          const told = answer.repair.party.legalName
          doneWithUndo({
            message: t((current.hearsOfIt?.people ?? 0) > 0 ? 'done.shippedTold' : 'done.shipped', { number: answer.ddt.number, customer: told, seconds: UNDO_SECONDS }),
            undo: async (key) => {
              const back = await takeBackRepair(api, answer.repair, t('takeBack.mistake'), key)
              setReceipt(null)
              setRepair(back.repair)
            },
            // The printed paper is in the box: out with it.
            undone: answer.repair.backNote?.annulled ? t('takeBack.doneNote', { number: answer.repair.backNote.number }) : t('takeBack.done'),
            refusal: (error) => {
              const words = refusalOf(error)
              return words.key === 'takeBack.invoiced' ? t(words.key, words.params) : null
            },
            onAnswer: () => void load(),
          })
          break
        }
        case 'sheet': {
          const sheet = await alterationSheet(api, current.id, { language: dialog.language, ...(dialog.words.trim() ? { words: dialog.words.trim() } : {}) }, newIdempotencyKey())
          setDialog(null)
          setReceipt({ tone: 'success', words: { key: 'done.sheet' } })
          await printPdf(sheet)
          break
        }
        case 'takeBack': {
          const answer = await takeBackRepair(api, current, dialog.reason.trim(), dialogKey.current)
          setDialog(null)
          setRepair(answer.repair)
          setReceipt({ tone: 'success', words: answer.note ? { key: answer.note.annulled ? 'takeBack.doneNote' : 'takeBack.doneNoteStays', params: { number: answer.note.number } } : { key: 'takeBack.done' } })
          break
        }
        case 'cancel': {
          const answer = await cancelRepair(api, current, dialog.reason.trim())
          setDialog(null)
          setRepair(answer.repair)
          setReceipt({ tone: answer.warnings.length > 0 ? 'warning' : 'success', words: { key: answer.warnings.length > 0 ? 'done.repairCancelledHere' : 'done.repairCancelled', params: { number: current.number } } })
          break
        }
        // B-W2b-GF5 (G513): scrapped, never returned unsafe; the customer is told in writing (the answer's warning).
        case 'scrap': {
          const answer = await scrapRepair(api, current, dialog.reason.trim())
          setDialog(null)
          setRepair(answer.repair)
          setReceipt({ tone: 'warning', words: { key: 'done.repairScrapped', params: { number: current.number } } })
          break
        }
      }
    } catch (error) {
      setDialogProblem(refusalOf(error))
      void load()
    } finally {
      setDialogBusy(false)
    }
  }

  const sign = async () => {
    const current = latest.current
    if (!current || checkBusy) return
    if (checklistProblems(checklist).length > 0) {
      setShowCheckProblems(true)
      return
    }
    setCheckBusy(true)
    setCheckProblem(null)
    const key = newIdempotencyKey()
    try {
      // The API asks the fresh code after every other check: the dialog opens only when the check itself may be signed.
      const answer = await guard('stepUp.sentence.sign', () => checkRepair(api, latest.current ?? current, checklistBody(checklist), key))
      setRepair(answer.repair)
      setShowCheckProblems(false)
      setReceipt({ tone: answer.result === 'PASS' ? 'success' : 'warning', words: { key: answer.result === 'PASS' ? 'done.checkPassed' : 'done.checkFailed', params: { number: current.number } } })
    } catch (error) {
      if (isStepUpCancelled(error)) setCheckProblem({ key: 'quality:stepUp.cancelled' })
      else setCheckProblem(refusalOf(error))
      if (!isStepUpCancelled(error) && isApiError(error)) void load()
    } finally {
      setCheckBusy(false)
    }
  }

  const saveEdit = async () => {
    const current = latest.current
    if (!current || !edit || edit.busy) return
    const patch = repairPatchOf(edit.draft, current)
    if (Object.keys(patch).length === 0) return setEdit(null)
    if (!edit.draft.problem.trim() && !onlyOffice(current)) return setEdit({ ...edit, problem: { key: 'newRepair.problem.problem' } })
    setEdit({ ...edit, busy: true, problem: null })
    try {
      const answer = await changeRepair(api, current, patch)
      setRepair(answer.repair)
      setEdit(null)
      setReceipt({ tone: 'success', words: { key: 'done.saved' } })
    } catch (error) {
      setEdit((open) => (open ? { ...open, busy: false, problem: refusalOf(error) } : open))
      void load()
    }
  }

  const addPhotos = async (files: readonly File[]) => {
    const current = latest.current
    if (!current || files.length === 0) return
    setUploading(true)
    try {
      for (const file of files) await uploadRepairPhoto(api, current, file)
      setReceipt({ tone: 'success', words: { key: 'done.photos', params: { count: files.length } } })
    } catch (error) {
      setReceipt({ tone: 'danger', words: refusalOf(error) })
    } finally {
      setUploading(false)
      void loadPhotos()
    }
  }

  // B-TH-259: a failed read and the first read sit in the frame with the way back and no thread.
  if (!repair)
    return (
      // owr-b-5b (plan § 3 D12; brief owr-b-5 R1): the states before the read draw the same design band (no jump once the repair is read).
      <RecordFrame recordType="RepairOrder" personId={session.user.id} band={{ back: <Link href={`${prefix}/sales/returns`}>{t('record.back')}</Link>, title: t('record.repairTitle'), moreLabel: t('record.more'), design: true }} thread={null} threadLabel={t('record.dockLabel')}>
        {problem ? <RecordProblem problem={problem} back={<Link className="fw-q-link" href={`${prefix}/sales/returns`}>{t('record.back')}</Link>} onRetry={() => void load()} /> : <RecordSkeleton />}
      </RecordFrame>
    )

  // ---- B-TH-259: the repair's thread docked beside every tab (its Head holds Activity's doors, R-ACT), with threads.read — shared with
  // its customer since B-TH-081 (the portal repair page reads the same thread); owr-s2-25 (research A6): no print address, no print form.
  // Brand wall (W08, W14, W20, W25, W34): the repair's own customer only.
  const record = { type: 'RepairOrder', id: repair.id, companyId: repair.companyId, siteId: repair.site.id }
  const party = { id: repair.party.id, name: repair.party.legalName }
  const thread = can.threadsRead ? <OfficeRecordThread docked record={record} title={`${repair.number} · ${repair.party.legalName}`} recordLabel={repair.number} party={party} partyRole="customer" /> : null
  // ---- end B-TH-259

  const model: RepairModel = {
    prefix,
    can,
    me: session.user.id,
    tab,
    repair,
    offline,
    today,
    receipt,
    changedAt,
    edit,
    photos,
    photosUnread,
    uploading,
    checklist,
    checkProblem,
    checkBusy,
    showCheckProblems,
    stepUp,
    dialog,
    dialogBusy,
    dialogProblem,
    personId: session.user.id, // B-TH-259
    estimate: estimate.model,
  }

  return (
    <>
      <RepairRecordView
        model={model}
        thread={thread}
        actions={{
          ...estimate.actions,
          onReload: () => void load(),
          onPhotosRetry: () => void loadPhotos(),
          onDismissReceipt: () => setReceipt(null),
          onEdit: () => setEdit({ draft: intakeOf(repair), busy: false, problem: null }),
          onEditDraft: (patch) => setEdit((open) => (open ? { ...open, draft: { ...open.draft, ...patch } } : open)),
          onEditSave: () => void saveEdit(),
          onEditCancel: () => setEdit(null),
          onPhotos: (files) => void addPhotos(files),
          onChecklist: (patch) => setChecklist((current) => ({ ...current, ...patch })),
          onSign: () => void sign(),
          onStepUpSubmit: (code) => void submitStepUp(code),
          onStepUpCancel: cancelStepUp,
          onDialog: openDialog,
          onDialogSubmit: () => void submitDialog(),
          onAsk: (act) => person.open({ act, companyId: repair.companyId, siteId: repair.site.id, record: { type: 'RepairOrder', id: repair.id }, words: t(act === 'REPAIR_PRICE' ? 'ask.words.REPAIR_PRICE' : 'ask.words.REPAIR_SEND', { number: repair.number, customer: repair.party.legalName }) }),
          onShipPreview: () => void previewShip(),
          onCopy: (text) => {
            void navigator.clipboard?.writeText(text).then(
              () => setReceipt({ tone: 'success', words: { key: 'done.copied' } }),
              () => undefined,
            )
          },
        }}
      />
      {person.element}
    </>
  )
}
