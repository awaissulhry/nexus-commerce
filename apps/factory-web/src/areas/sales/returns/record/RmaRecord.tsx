'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { usePathname, useRouter, useSearchParams } from 'next/navigation'
import { newIdempotencyKey } from '../../../../lib/api/client'
import { companyPrefix } from '../../../../lib/session/session'
import { useOfficeApi, useOfficeSession } from '../../../../lib/session/context'
import { useLocale } from '../../../../lib/i18n/provider'
import { liveMatches, useLive } from '../../../quality/_shared/hooks'
import { problemKey } from '../../../quality/_shared/model'
import { RecordProblem, RecordSkeleton } from '../../../quality/_shared/parts'
import {
  addReturnLines,
  cancelReturn,
  authoriseReturn, // owr-buildc-ns8
  rejectReturn, // owr-buildc-ns8
  changeReturnLine,
  createRepair,
  decideReturn,
  getReturn,
  gradeReturn,
  issueSourceDdt,
  listPeople,
  listRepairs,
  listReturnable,
  listReturnReasons,
  makeReplacementOrder,
  previewDecisions,
  previewRepair,
  previewSourceDdt,
  receiveReturn,
  removeReturnLine,
  returnCreditNotes,
  type CreditNotes,
  type Person,
  type ReasonOption,
  type RepairRow,
  type Rma,
} from '../api'
import {
  addLinesBody,
  addLinesProblems,
  BLANK_REPAIR,
  ddtBody,
  decisionLinesOf,
  garmentOf,
  newRepairBody,
  receiptBody,
  refusalOf,
  repairHref,
  returnsCan,
  companyToday,
  type DecisionDraft,
  type Words,
} from '../model'
import { useWhichGarment } from './use-which-garment'
import { gradesOf, changedByOthers, gradesStillOpen, MERGED_RMA_TABS, RMA_TABS, tabOfAddress, type AddLinesModel, type CloseModel, type NewRepairModel, type RmaDialog, type RmaModel } from '../view-model'
import { ReturnsMessages, useWords } from '../view/parts'
import { finishReturn } from '../depth/api'
import { finishOptionsOf } from '../depth/model'
import { useRmaDepth } from '../depth/use-rma-depth'
// B-W2b-398: the return labels of the Shipments tab.
import { ReturnLabels } from './return-label/ReturnLabels'
// B-W2b-368 (XF1:03): a remake as a return outcome (the unit, its revision, Make the remake order).
import { useRemakeOutcome } from '../outcome-remake/use-remake-outcome'
import { LinePhotos } from './LinePhotos'
import { RmaRecordView } from './view/RmaRecordView'
// ---- B-TH-259: the return on RecordFrame — the docked thread (Activity's tools in its "⋯"); the states before the read in the frame ----
import { OfficeRecordThread } from '../../../_shared/record-thread/OfficeRecordThread'
import { RecordFrame } from '../../../_shared/record-frame/RecordFrame'
import Link from 'next/link'

/**
 * A return's container (`/w/<company>/sales/returns/<id>?tab=…`, SCR-112): reads the RMA (its steps answered by the API,
 * held in our words), the return reasons, the office people, its credit notes (invoices.view) and the repairs of its
 * lines (sales.repairs.view); runs ONE write at a time with the version read (a stale one reads the RMA again and says
 * so); a line's cell edits queue so each carries the previous answer's version. Live return events of this RMA read it
 * again, or, while a dialog is open, say it changed with Reload. `?do=receive` opens Receive goods; `?created=1` says the
 * RMA was made. B-TH-259: the return's thread is docked beside every tab (RecordFrame; Activity went to its "⋯"). B-W2b-352: the W2b parts (`useRmaDepth`: the
 * return in depth and its outcomes, the fees of the drafted decisions, a credit without the goods, the policy, split, the
 * papers) and the close through `POST …/finish` with the outcomes' reasons.
 */
export function RmaRecord({ returnId }: { returnId: string }) {
  return (
    <ReturnsMessages>
      <Container returnId={returnId} />
    </ReturnsMessages>
  )
}

function Container({ returnId }: { returnId: string }) {
  const api = useOfficeApi()
  const session = useOfficeSession()
  const router = useRouter()
  const pathname = usePathname()
  const params = useSearchParams()
  const t = useWords()
  const locale = useLocale()
  const can = useMemo(() => returnsCan(session.permissions), [session.permissions])
  const prefix = companyPrefix(session.company?.code ?? '')
  // B-TH-259 (R-8): an old `?tab=activity` lands on Lines (the frame opens the thread).
  const tab = tabOfAddress(RMA_TABS, MERGED_RMA_TABS, params?.get('tab'))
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

  const [rma, setRma] = useState<Rma | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const [changedAt, setChangedAt] = useState<string | null>(null)
  const [receipt, setReceipt] = useState<RmaModel['receipt']>(null)
  const [people, setPeople] = useState<Person[]>([])
  const [reasons, setReasons] = useState<ReasonOption[] | null>(null)
  const [marks, setMarks] = useState<RmaModel['marks']>({})
  const [decisions, setDecisions] = useState<Record<string, DecisionDraft>>({})
  const [decisionPreview, setDecisionPreview] = useState<RmaModel['decisionPreview']>(null)
  const [decisionPreviewing, setDecisionPreviewing] = useState(false)
  const [credit, setCredit] = useState<{ value: CreditNotes | null; problem: string | null }>({ value: null, problem: null })
  const [repairs, setRepairs] = useState<{ items: RepairRow[] | null; problem: string | null }>({ items: null, problem: null })
  const [dialog, setDialog] = useState<RmaDialog | null>(null)
  const [dialogBusy, setDialogBusy] = useState(false)
  const [dialogProblem, setDialogProblem] = useState<Words | null>(null)
  const [close, setClose] = useState<CloseModel | null>(null)
  const [newRepair, setNewRepair] = useState<NewRepairModel | null>(null)
  const [addLines, setAddLines] = useState<AddLinesModel | null>(null)
  const latest = useRef<Rma | null>(null)
  latest.current = rma
  const depthReload = useRef<() => void>(() => undefined)
  const quiet = useRef(false)
  quiet.current = dialog !== null || close !== null || newRepair !== null || addLines !== null
  const busyNow = useRef(false)
  busyNow.current = dialogBusy || close?.busy === true || newRepair?.busy === true || addLines?.busy === true
  const dialogKey = useRef<string>(newIdempotencyKey())
  // A row's cell edits wait for each other, so each carries the version the previous answer gave.
  const chain = useRef<Promise<unknown>>(Promise.resolve())

  const load = useCallback(async () => {
    try {
      const next = await getReturn(api, returnId)
      setRma(next)
      setProblem(null)
      setChangedAt(null)
      return next
    } catch (error) {
      setProblem(problemKey(error))
      return null
    }
  }, [api, returnId])

  const newsBehindWindow = useCallback(async () => {
    if (await changedByOthers({ busy: () => busyNow.current, page: () => latest.current, read: () => getReturn(api, returnId) })) setChangedAt(new Date().toISOString())
  }, [api, returnId])

  const loadCredit = useCallback(async () => {
    if (!can.invoicesView) return
    try {
      setCredit({ value: await returnCreditNotes(api, returnId), problem: null })
    } catch (error) {
      setCredit({ value: null, problem: `quality:${problemKey(error)}` })
    }
  }, [api, can.invoicesView, returnId])

  const loadRepairs = useCallback(async () => {
    if (!can.repairsView) return
    try {
      const answer = await listRepairs(api, { view: 'all', returnId })
      setRepairs({ items: answer.repairs, problem: null })
      setPeople((current) => [...current, ...answer.people.filter((person) => !current.some((known) => known.id === person.id))])
    } catch (error) {
      setRepairs({ items: null, problem: `quality:${problemKey(error)}` })
    }
  }, [api, can.repairsView, returnId])

  useEffect(() => {
    void load()
    void loadCredit()
    void loadRepairs()
  }, [load, loadCredit, loadRepairs])
  useEffect(() => {
    listReturnReasons(api)
      .then(setReasons)
      .catch(() => setReasons(null))
    if (can.people)
      listPeople(api)
        .then((list) => setPeople((current) => [...list, ...current.filter((person) => !list.some((known) => known.id === person.id))]))
        .catch(() => undefined)
  }, [api, can.people])
  // owr-b-5b (D12, W12): the band shows no Live word; the live changes still reload the record.
  useLive(
    (change) => {
      if (!liveMatches(change, ['return.', 'invoice.return_credit_drafted', 'invoice.sdi_status_changed', 'repair.'])) return
      if (change.type.startsWith('return.') && change.fields.returnId !== returnId) return
      if (change.type.startsWith('invoice.')) return void loadCredit()
      if (change.type.startsWith('repair.')) return void loadRepairs()
      // Behind an open window the page stays as it is, and says so when somebody ELSE changed it: never after one's own press, whose news
      // comes some moments later, often into the next window.
      if (quiet.current) void newsBehindWindow()
      else void load()
      // A credit without the goods said yes to elsewhere may leave the RMA's version as it was.
      depthReload.current()
    },
    () => void load(),
  )

  // `?created=1` says the RMA was made; `?do=receive` opens Receive goods once the RMA is read. Then the address forgets them.
  const askedDo = params?.get('do') ?? null
  const created = params?.get('created') === '1'
  useEffect(() => {
    if (!rma || (!askedDo && !created)) return
    if (created) setReceipt({ tone: 'success', words: { key: 'done.created', params: { number: rma.number } } })
    if (askedDo === 'receive') openDialog({ kind: 'receive', draft: { parcels: '1', condition: 'INTACT', carrierName: '', trackingNumber: '', ddtNumber: '', ddtDate: '', note: '', lines: Object.fromEntries(rma.lines.filter((line) => line.grade === null && line.receivedQuantity < line.quantity).map((line) => [line.id, String(line.quantity - line.receivedQuantity)])) } })
    router.replace(`${pathname}${tab === 'lines' ? '' : `?tab=${tab}`}`, { scroll: false })
    // Once, when the record arrives.
  }, [rma?.id, askedDo, created])

  const openDialog = (next: RmaDialog | null) => {
    if (next && (dialog === null || dialog.kind !== next.kind)) {
      dialogKey.current = newIdempotencyKey()
      setDialogProblem(null)
    }
    setDialog(next)
  }

  // The decision preview while the drafts change (debounced): the effect in words and the held outcomes.
  const decisionsKey = JSON.stringify(decisions)
  useEffect(() => {
    const current = latest.current
    if (!current || !can.decide) return
    const lines = decisionLinesOf(decisions, current.lines.filter((line) => line.disposition === null), can.price)
    if (lines.length === 0) {
      setDecisionPreview(null)
      return
    }
    const controller = new AbortController()
    const timer = window.setTimeout(() => {
      setDecisionPreviewing(true)
      previewDecisions(api, current, lines, controller.signal)
        .then((preview) => setDecisionPreview(preview))
        .catch(() => setDecisionPreview(null))
        .finally(() => setDecisionPreviewing(false))
    }, 300)
    return () => {
      window.clearTimeout(timer)
      controller.abort()
    }
  }, [api, can.decide, can.price, decisionsKey, rma?.version])

  // B-W2b-352: the W2b parts, read again whenever the RMA's version moves; the drafted decisions' fees.
  const decisionLines = useMemo(() => (rma ? decisionLinesOf(decisions, rma.lines.filter((line) => line.disposition === null), can.price) : []), [decisionsKey, rma?.version, can.price])
  const depth = useRmaDepth({
    api,
    returnId,
    version: rma?.version ?? null,
    can,
    latest: () => latest.current,
    reload: load,
    decisionLines,
    language: locale,
    onDone: (words, tone = 'success') => setReceipt({ tone, words }),
  })
  depthReload.current = depth.reload
  const which = useWhichGarment({
    api,
    rma,
    may: can.manage,
    latest: () => latest.current,
    onAnswer: (next) => {
      latest.current = next
      setRma(next)
    },
    onRefused: () => void load(),
    onDone: (words) => setReceipt({ tone: 'success', words }),
  })
  // B-W2b-368: the remake part, read while a line is decided or drafted Remake.
  const remakeLines = rma ? rma.lines.filter((line) => (line.disposition ?? decisions[line.id]?.disposition) === 'REMAKE').length : 0
  const remake = useRemakeOutcome({ api, returnId, version: rma?.version ?? null, remakeLines, permissions: session.permissions, offline, prefix, reload: () => void load() })

  // The DDT preview of unchanged goods going back (debounced).
  const ddtKey = dialog?.kind === 'ddt' ? JSON.stringify(dialog.draft) : ''
  useEffect(() => {
    const current = latest.current
    if (!ddtKey || !current || dialog?.kind !== 'ddt') return
    const draft = dialog.draft
    const controller = new AbortController()
    const timer = window.setTimeout(() => {
      setDialog((open) => (open?.kind === 'ddt' ? { ...open, previewing: true } : open))
      previewSourceDdt(api, 'ReturnAuthorisation', current, ddtBody(draft, 'RETURN'), controller.signal)
        .then((preview) => setDialog((open) => (open?.kind === 'ddt' ? { ...open, preview, previewing: false } : open)))
        .catch(() => setDialog((open) => (open?.kind === 'ddt' ? { ...open, previewing: false } : open)))
    }, 400)
    return () => {
      window.clearTimeout(timer)
      controller.abort()
    }
  }, [api, ddtKey])

  const after = async (words: Words, href?: string) => {
    setReceipt({ tone: 'success', words, ...(href ? { href } : {}) })
    await load()
  }

  // ---- the lines' cells (autosaved) ----------------------------------------------------------------------------------------
  const saveCell = (lineId: string, field: 'quantity' | 'reasonCode', patch: Parameters<typeof changeReturnLine>[3]) => {
    setMarks((current) => ({ ...current, [`${lineId}:${field}`]: { state: 'saving' } }))
    chain.current = chain.current.then(async () => {
      const current = latest.current
      if (!current) return
      try {
        const next = await changeReturnLine(api, current, lineId, patch)
        latest.current = next
        setRma(next)
        setMarks((marks) => ({ ...marks, [`${lineId}:${field}`]: { state: 'saved' } }))
      } catch (error) {
        setMarks((marks) => ({ ...marks, [`${lineId}:${field}`]: { state: 'refused', words: refusalOf(error) } }))
        await load()
      }
    })
  }

  // ---- the dialogs' writes -------------------------------------------------------------------------------------------------
  /** A garment that somebody graded or decided since the grade window opened goes out of it, and is named. True: there was one. */
  const leaveOut = (now: Rma): boolean => {
    if (dialog?.kind !== 'grade') return false
    const still = gradesStillOpen(dialog.lines, now.lines)
    if (still.gone.length === 0) return false
    setDialog(still.lines.length > 0 ? { ...dialog, lines: still.lines } : null)
    setDialogProblem({ key: 'grade.gone', params: { count: still.gone.length, lines: still.gone.map((id) => now.lines.find((line) => line.id === id)?.seq ?? '?').join(', ') } })
    return true
  }

  const submitDialog = async () => {
    const current = latest.current
    if (!current || !dialog || dialogBusy) return
    // The page may have read itself again behind the window (a connection that was lost): then the server would take the press.
    if (leaveOut(current)) return
    setDialogBusy(true)
    setDialogProblem(null)
    try {
      switch (dialog.kind) {
        case 'receive':
          await receiveReturn(api, current, receiptBody(dialog.draft), dialogKey.current)
          setDialog(null)
          await after({ key: 'done.received', params: { number: current.number } })
          break
        case 'grade':
          await gradeReturn(api, current, gradesOf(dialog.lines))
          setDialog(null)
          await after({ key: 'done.graded', params: { count: gradesOf(dialog.lines).length } })
          break
        case 'replacement': {
          const answer = await makeReplacementOrder(api, current, { internalNote: dialog.note.trim() || null }, dialogKey.current)
          setDialog(null)
          await after({ key: 'done.replacement', params: { number: answer.order.number } }, `${prefix}/sales/orders/${encodeURIComponent(answer.order.id)}`)
          break
        }
        case 'ddt': {
          const answer = await issueSourceDdt(api, 'ReturnAuthorisation', current, ddtBody(dialog.draft, 'RETURN'), dialogKey.current)
          setDialog(null)
          await after({ key: 'done.ddt', params: { number: answer.ddt.number } })
          break
        }
        case 'cancel':
          await cancelReturn(api, current, dialog.reason.trim())
          setDialog(null)
          await after({ key: 'done.cancelled', params: { number: current.number } })
          break
        // owr-buildc-ns8 (no-stops S8): the customer's ask, authorised or rejected (ONE key per window: a repeat sends it once).
        case 'authorise':
          await authoriseReturn(api, current, dialogKey.current)
          setDialog(null)
          await after({ key: 'done.authorised', params: { number: current.number } })
          break
        case 'reject':
          await rejectReturn(api, current, dialog.reason.trim(), dialogKey.current)
          setDialog(null)
          await after({ key: 'done.rejected', params: { number: current.number } })
          break
        case 'decide':
          break
      }
    } catch (error) {
      setDialogProblem(refusalOf(error))
      const now = await load()
      if (now) leaveOut(now)
    } finally {
      setDialogBusy(false)
    }
  }

  const decide = async (lineIds: readonly string[]) => {
    const current = latest.current
    if (!current || dialogBusy) return
    const lines = decisionLinesOf(
      Object.fromEntries(Object.entries(decisions).filter(([id]) => lineIds.includes(id))),
      current.lines,
      can.price,
    )
    if (lines.length === 0) return
    setDialogBusy(true)
    setDialogProblem(null)
    try {
      const next = await decideReturn(api, current, lines, newIdempotencyKey())
      setRma(next)
      setDecisions((drafts) => Object.fromEntries(Object.entries(drafts).filter(([id]) => !lineIds.includes(id))))
      setDecisionPreview(null)
      setReceipt({ tone: 'success', words: { key: 'done.decided', params: { count: lines.length } } })
      void loadCredit()
    } catch (error) {
      setDialogProblem(refusalOf(error))
      void load()
    } finally {
      setDialogBusy(false)
    }
  }

  // ---- Make repair order from a line decided Repair (the New repair dialog with the line) -----------------------------------
  const repairKey = useRef<string>(newIdempotencyKey())
  const openRepair = async (lineId: string) => {
    const current = latest.current
    const line = current?.lines.find((entry) => entry.id === lineId)
    if (!current || !line) return
    repairKey.current = newIdempotencyKey()
    const draft = { ...BLANK_REPAIR, returnLineId: lineId }
    const model: NewRepairModel = { draft, fromLine: { returnNumber: current.number, seq: line.seq, garment: garmentOf(line) }, customers: { items: [], problem: null }, preview: null, previewing: true, showProblems: false, busy: false, problem: null, today }
    setNewRepair(model)
    await lookUpRepair(draft)
  }
  const lookUpRepair = async (draft: NewRepairModel['draft']) => {
    const current = latest.current
    if (!current) return
    const preview = await previewRepair(api, newRepairBody(draft, current.companyId)).catch(() => null)
    setNewRepair((open) => (open ? { ...open, preview, previewing: false, previewUnread: !preview } : open))
  }
  // The preview again while the dialog's words change (debounced): its problems stay true to what would be sent.
  const repairDraftKey = newRepair ? JSON.stringify(newRepair.draft) : ''
  useEffect(() => {
    const rmaNow = latest.current
    if (!repairDraftKey || !rmaNow || !newRepair) return
    const body = newRepairBody(newRepair.draft, rmaNow.companyId)
    const controller = new AbortController()
    const timer = window.setTimeout(() => {
      previewRepair(api, body, controller.signal)
        .then((preview) => setNewRepair((open) => (open ? { ...open, preview, previewing: false, previewUnread: false } : open)))
        .catch(() => !controller.signal.aborted && setNewRepair((open) => (open ? { ...open, preview: null, previewing: false, previewUnread: true } : open)))
    }, 400)
    return () => {
      window.clearTimeout(timer)
      controller.abort()
    }
  }, [api, repairDraftKey])

  const submitRepair = async () => {
    const current = newRepair
    const rmaNow = latest.current
    if (!current || !rmaNow || current.busy) return
    if (current.preview && !current.preview.ok) return setNewRepair({ ...current, showProblems: true })
    setNewRepair({ ...current, busy: true, problem: null })
    try {
      const answer = await createRepair(api, newRepairBody(current.draft, rmaNow.companyId), repairKey.current)
      setNewRepair(null)
      setReceipt({ tone: 'success', words: { key: 'done.repair', params: { number: answer.repair.number } }, href: repairHref(prefix, answer.repair.id) })
      void loadRepairs()
    } catch (error) {
      setNewRepair((open) => (open ? { ...open, busy: false, problem: refusalOf(error) } : open))
    }
  }

  // ---- Add lines (B-W2b-16): what may still come back, picked; one POST at the version read ------------------------------
  const addKey = useRef<string>(newIdempotencyKey())
  const openAddLines = async () => {
    const current = latest.current
    if (!current) return
    addKey.current = newIdempotencyKey()
    setAddLines({ lines: {}, returnable: { value: null, loading: true, problem: null }, showProblems: false, busy: false, problem: null })
    try {
      const value = await listReturnable(api, { companyId: current.companyId, partyId: current.partyId })
      setAddLines((open) => (open ? { ...open, returnable: { value, loading: false, problem: null } } : open))
    } catch (error) {
      setAddLines((open) => (open ? { ...open, returnable: { value: null, loading: false, problem: `quality:${problemKey(error)}` } } : open))
    }
  }
  const submitAddLines = async () => {
    const current = latest.current
    const open = addLines
    if (!current || !open || open.busy) return
    const returnable = open.returnable.value?.lines ?? []
    if (addLinesProblems(open.lines, returnable).length > 0) {
      setAddLines({ ...open, showProblems: true })
      return
    }
    setAddLines({ ...open, busy: true, problem: null, showProblems: true })
    try {
      const answer = await addReturnLines(api, current, addLinesBody(open.lines, returnable), addKey.current)
      setRma(answer.return)
      setAddLines(null)
      setReceipt({ tone: 'success', words: { key: 'addLines.done', params: { count: answer.lineIds.length } } })
    } catch (error) {
      setAddLines((latestOpen) => (latestOpen ? { ...latestOpen, busy: false, problem: refusalOf(error) } : latestOpen))
      addKey.current = newIdempotencyKey()
    }
  }

  // ---- Close --------------------------------------------------------------------------------------------------------------
  const closeKey = useRef<string>(newIdempotencyKey())
  const submitClose = async () => {
    const current = latest.current
    if (!current || !close || close.busy || !close.reason) return
    setClose({ ...close, busy: true, problem: null })
    try {
      const answer = await finishReturn(api, current, { finishReason: close.reason, reason: close.note.trim() || null }, closeKey.current)
      setClose({ ...close, busy: false, warnings: answer.warnings.length })
      await load()
    } catch (error) {
      setClose((open) => (open ? { ...open, busy: false, problem: refusalOf(error) } : open))
    }
  }

  // B-TH-259: a failed read and the first read sit in the frame with the way back and no thread.
  if (!rma)
    return (
      // owr-b-5b (plan § 3 D12; brief owr-b-5 R1): the states before the read draw the same design band (no jump once the return is read).
      <RecordFrame recordType="ReturnAuthorisation" personId={session.user.id} band={{ back: <Link href={`${prefix}/sales/returns`}>{t('record.back')}</Link>, title: t('record.title'), moreLabel: t('record.more'), design: true }} thread={null} threadLabel={t('record.dockLabel')}>
        {problem ? <RecordProblem problem={problem} back={<Link className="fw-q-link" href={`${prefix}/sales/returns`}>{t('record.back')}</Link>} onRetry={() => void load()} /> : <RecordSkeleton />}
      </RecordFrame>
    )

  // ---- B-TH-259: the return's thread docked beside every tab (its Head holds Activity's doors, R-ACT), with threads.read; owr-s2-25
  // (research A6): no print address, no print form of it. Brand wall (W08, W14, W20, W25, W34): the return's own customer only.
  const record = { type: 'ReturnAuthorisation', id: rma.id, companyId: rma.companyId, siteId: rma.siteId }
  const party = rma.party ? { id: rma.party.id, name: rma.party.legalName } : null
  const thread = can.threadsRead ? <OfficeRecordThread docked record={record} title={rma.party ? `${rma.number} · ${rma.party.legalName}` : rma.number} recordLabel={rma.number} party={party} partyRole="customer" /> : null
  // ---- end B-TH-259

  const model: RmaModel = {
    prefix,
    can,
    me: session.user.id,
    tab,
    rma,
    people,
    reasons,
    offline,
    today,
    receipt,
    changedAt,
    marks,
    decisions,
    decisionPreview,
    decisionPreviewing,
    credit,
    repairs,
    dialog,
    dialogBusy,
    dialogProblem,
    close,
    newRepair,
    addLines,
    personId: session.user.id, // B-TH-259
    depth: depth.model,
    remakeLine: remake.lineOf, // B-W2b-368
    which: which.model,
    photosOf: (line) => <LinePhotos api={api} returnId={rma.id} lineId={line?.id ?? null} count={line ? line.photos : null} what={line ? garmentOf(line) || line.description : rma.number} />,
  }

  return (
    <RmaRecordView
      model={model}
      thread={thread}
      returnLabels={<ReturnLabels returnId={rma.id} prefix={prefix} />}
      actions={{
        onReload: () => void load(),
        ...depth.actions,
        onDismissReceipt: () => setReceipt(null),
        onQuantity: (lineId, value) => {
          const line = latest.current?.lines.find((entry) => entry.id === lineId)
          const quantity = Number(value.trim())
          if (!line || !/^\d{1,6}$/.test(value.trim()) || quantity < 1) {
            setMarks((current) => ({ ...current, [`${lineId}:quantity`]: { state: 'refused', words: { key: 'refusal.quantityNumber' } } }))
            return
          }
          if (quantity === line.quantity) return
          saveCell(lineId, 'quantity', { quantity })
        },
        onReason: (lineId, code) => saveCell(lineId, 'reasonCode', { reasonCode: code }),
        onRemoveLine: (lineId) => {
          const current = latest.current
          if (!current) return
          chain.current = chain.current.then(async () => {
            try {
              const next = await removeReturnLine(api, latest.current ?? current, lineId)
              latest.current = next
              setRma(next)
              setReceipt({ tone: 'success', words: { key: 'done.lineRemoved' } })
            } catch (error) {
              setReceipt({ tone: 'danger', words: refusalOf(error) })
              await load()
            }
          })
        },
        onDialog: openDialog,
        onDialogSubmit: () => void submitDialog(),
        onDecision: (lineId, patch) => setDecisions((current) => ({ ...current, [lineId]: { ...(current[lineId] ?? { disposition: '', outcome: '', credit: '' }), ...patch } })),
        onDecide: (lineIds) => void decide(lineIds),
        onWhichGarment: which.onWhichGarment,
        onProtective: which.onProtective,
        onWhichAgain: which.onWhichAgain,
        onMakeRepair: (lineId) => void openRepair(lineId),
        onNewRepairDraft: (patch) => setNewRepair((current) => (current ? { ...current, draft: { ...current.draft, ...patch } } : current)),
        onNewRepairLookUp: () => newRepair && void lookUpRepair(newRepair.draft),
        onNewRepairSubmit: () => void submitRepair(),
        onNewRepairClose: () => setNewRepair(null),
        onCloseOpen: () => {
          closeKey.current = newIdempotencyKey()
          const outcomes = depth.model.outcomes.value
          const options = outcomes ? finishOptionsOf(outcomes, rma) : null
          const suggested = options?.find((option) => option.reason === outcomes?.finish.suggested && option.held === null)?.reason ?? ''
          setClose({ number: rma.number, reason: suggested, note: '', busy: false, problem: null, warnings: null, pending: rma.closeWarnings, options })
        },
        onCloseDraft: (patch) => setClose((current) => (current ? { ...current, ...patch } : current)),
        onCloseSubmit: () => void submitClose(),
        onCloseDismiss: () => setClose(null),
        onAddLinesOpen: () => void openAddLines(),
        onAddLinesLine: (key, patch) => setAddLines((open) => (open ? { ...open, lines: { ...open.lines, [key]: { ...(open.lines[key] ?? { quantity: '', reasonCode: '', note: '' }), ...patch } } } : open)),
        onAddLinesSubmit: () => void submitAddLines(),
        onAddLinesClose: () => setAddLines(null),
        onCopy: (text) => {
          void navigator.clipboard?.writeText(text).then(
            () => setReceipt({ tone: 'success', words: { key: 'done.copied' } }),
            () => undefined,
          )
        },
      }}
    />
  )
}
