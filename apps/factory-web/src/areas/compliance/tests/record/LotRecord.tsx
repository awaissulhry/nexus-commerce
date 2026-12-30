'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { usePathname, useRouter, useSearchParams } from 'next/navigation'
import { isApiError, issuePath, issueSaid } from '../../../../lib/api/errors'
import type { OverrideInput } from '@nexus/factory-domain/core/overrides'
import { useT } from '../../../../lib/i18n/provider'
// owr-ov-f2 (the override kit, BLOCKS F25): a release over the incoming inspection still open asks why in the ONE window.
import { overrideWarningsOf, type OverrideWarning } from '../../../../lib/window-shell/override'
import { DoItAnywayWindow } from '../../../../lib/window-shell/view/DoItAnywayWindow'
import { useOfficeApi, useOfficeSession } from '../../../../lib/session/context'
import { companyPrefix } from '../../../../lib/session/session'
import { StoreError } from '../../../../record-panels/store'
import { liveMatches, useLive } from '../../../quality/_shared/hooks'
import { failedAgain, problemKey, qualityCan, reading, ready, refusalLines, type Notice, type Read } from '../../../quality/_shared/model'
import { attachDocument, decideLot, downloadAddress, getLot, pickedFile, recordResult, type LotDecision, type LotDetail, type PickedFile, type RecordAnswer, type WorkOrderUse } from '../api'
import { blankDocument, blankResult, decimalText, recordResultHeld, tabOf, type DocumentDraft, type RecordDialog, type ResultDraft } from '../model'
import { LabMessages } from '../view/parts'
import { WhatLeather } from '../../../products/materials/quick/WhatLeather'
import { LotRecordView } from './view/LotRecordView'
// B-W2b-288 (FU2:03): the lab's price of a result (the cost grain).
import { holdsCostGrain, labCostBody } from '../lab-cost/lab-cost'
// ---- B-TH-267: the lot on RecordFrame (its ONE thread docked beside both tabs — the same as Warehouse › Lots'; Activity's tools in its "⋯") ----
import { OfficeRecordThread } from '../../../_shared/record-thread/OfficeRecordThread'
import { pageDayOf } from '../../../../lib/i18n/clock'
import { Alone } from '../../../../lib/alone/Alone'

/**
 * The lot record container (`/w/<company>/compliance/tests/<lotId>?tab=results|release`, SCR-054; B-TH-267: an old `?tab=documents`
 * lands on Documents & release, `?tab=activity` on Results & limits with the docked thread opened):
 * reads the lot (`GET /quality/lots/:lotId`: its results, documents, the rule in force and the release checklist for the
 * viewer), records a Cr VI result with its report (announce → the store → record), attaches a supplier document, takes
 * the decisions with the lot's version (release and reject with the typed code), and re-reads on the lot's live events.
 * `?act=result|release|reject|…` opens that dialog once the lot is read (the list's row verbs link here). The release
 * after a passing result is a second step that still asks for the typed code: nothing is ever released without it.
 */
export function LotRecord({ lotId }: { lotId: string }) {
  return (
    <LabMessages>
      <LotRecordContainer lotId={lotId} />
    </LabMessages>
  )
}

const today = (): string => pageDayOf(new Date())
const ACTS: readonly string[] = ['result', 'document', 'release', 'reject', 'block', 'unblock', 'clearHold']

/** The API's sentences of a refused result or document (`body/<field>`): data lines under our words. */
const issueLines = (error: unknown): string[] => (isApiError(error) ? error.issues.map(issueSaid).filter((line) => line !== '') : [])

function LotRecordContainer({ lotId }: { lotId: string }) {
  const api = useOfficeApi()
  const session = useOfficeSession()
  const router = useRouter()
  const pathname = usePathname()
  const params = useSearchParams()
  const can = useMemo(() => qualityCan(session.permissions), [session.permissions])
  const prefix = companyPrefix(session.company?.code ?? '')
  const tab = tabOf(params?.get('tab')) // B-TH-267: every old ?tab= lands (MERGED_TABS)
  const [detail, setDetail] = useState<Read<LotDetail>>(reading())
  const [asOf, setAsOf] = useState<string | null>(null)
  const [notice, setNotice] = useState<Notice | null>(null)
  const [dialog, setDialog] = useState<RecordDialog | null>(null)
  const [resultDraft, setResultDraft] = useState<ResultDraft>(() => blankResult(today()))
  const [documentDraft, setDocumentDraft] = useState<DocumentDraft>(blankDocument())
  const [decideDraft, setDecideDraft] = useState({ code: '', reason: '' })
  const [busy, setBusy] = useState(false)
  const [dialogProblem, setDialogProblem] = useState<string | null>(null)
  const [dialogLines, setDialogLines] = useState<readonly string[]>([])
  const [answer, setAnswer] = useState<Pick<RecordAnswer, 'effect' | 'trace'> | null>(null)
  // owr-ov-f2 (BLOCKS F25): the decision waiting for its reason, with the warnings it may pass.
  const [override, setOverride] = useState<{ decision: LotDecision; warnings: OverrideWarning[] } | null>(null)
  const t = useT('lab')
  const [blocked, setBlocked] = useState<readonly WorkOrderUse[] | null>(null)
  const [blockedOthers, setBlockedOthers] = useState(false) // FR-1f
  const resultFile = useRef<PickedFile | null>(null)
  const documentFile = useRef<PickedFile | null>(null)
  const acted = useRef(false)

  const load = useCallback(async () => {
    if (!can.lotsView) return
    try {
      const read = await getLot(api, lotId)
      setDetail(ready(read))
      setAsOf(new Date().toISOString())
    } catch (error) {
      setDetail(failedAgain(problemKey(error)))
    }
  }, [api, can.lotsView, lotId])

  useEffect(() => {
    void load()
  }, [load])

  const live = useLive(
    (change) => {
      if (liveMatches(change, ['lot.']) && change.fields.lotId === lotId && !dialog) void load()
    },
    () => void load(),
  )

  const openDialog = useCallback((next: RecordDialog | null) => {
    setDialog(next)
    setDialogProblem(null)
    setDialogLines([])
    if (next?.kind === 'result') {
      setResultDraft(blankResult(today()))
      resultFile.current = null
    }
    if (next?.kind === 'document') {
      setDocumentDraft(blankDocument())
      documentFile.current = null
    }
    if (next?.kind === 'decide') setDecideDraft({ code: '', reason: '' })
  }, [])

  // `?act=` from the list's row verbs: open that dialog once, when the lot is read and the person may.
  const value = detail.value
  useEffect(() => {
    if (acted.current || !value) return
    const act = params?.get('act') ?? ''
    if (!ACTS.includes(act)) return
    acted.current = true
    if (act === 'result') {
      if (recordResultHeld(value.lot, can) === null) openDialog({ kind: 'result' })
    } else if (act === 'document') openDialog({ kind: 'document' })
    // A held decision opens too: its dialog says why in words (the open checks, the receiver).
    else openDialog({ kind: 'decide', decision: act as LotDecision })
    const search = new URLSearchParams(params?.toString() ?? '')
    search.delete('act')
    router.replace(`${pathname}${search.toString() ? `?${search}` : ''}`, { scroll: false })
  }, [can, openDialog, params, pathname, router, value])

  const saveResult = async () => {
    const lot = value?.lot
    const file = resultFile.current
    if (!lot || !file) return
    setBusy(true)
    setDialogProblem(null)
    setDialogLines([])
    const draft = resultDraft
    try {
      const done = await recordResult(
        api,
        lot.id,
        lot.version,
        {
          method: draft.method,
          valueMgKg: draft.belowDetectionLimit ? null : decimalText(draft.valueMgKg),
          belowDetectionLimit: draft.belowDetectionLimit,
          detectionLimitMgKg: draft.belowDetectionLimit ? decimalText(draft.detectionLimitMgKg) : null,
          lab: draft.lab.trim(),
          reportNumber: draft.reportNumber.trim() || null,
          testedOn: draft.testedOn,
          evidence: draft.evidence,
          article: draft.article.trim() || null,
          periodFrom: draft.periodFrom || null,
          periodTo: draft.periodTo || null,
          note: draft.note.trim() || null,
          // B-W2b-288 (FU2:03): the lab's price, typed by a person with the cost grain.
          cost: holdsCostGrain(session.permissions) ? labCostBody(draft.labCost) : null,
        },
        file,
      )
      setAnswer(done.trace ? { effect: done.effect, trace: done.trace } : null)
      setNotice({ key: done.result.verdict === 'PASS' ? 'done.resultPass' : done.trace ? 'done.resultLaterFail' : 'done.resultFail', params: { code: lot.code }, tone: done.result.verdict === 'PASS' ? 'success' : 'danger' })
      await load()
      if (draft.thenRelease && done.result.verdict === 'PASS' && done.lot.qualityStatus === 'QUARANTINE') openDialog({ kind: 'decide', decision: 'release' })
      else setDialog(null)
    } catch (error) {
      if (error instanceof StoreError) setDialogProblem('result.problem.upload')
      else if (isApiError(error) && error.kind === 'invalid') {
        setDialogProblem('result.problem.refused')
        setDialogLines(issueLines(error))
      } else if (isApiError(error) && error.kind === 'conflict') {
        setDialogProblem('result.problem.conflict')
        setDialogLines(issueLines(error))
        void load()
      } else setDialogProblem(problemFor(error))
    } finally {
      setBusy(false)
    }
  }

  const saveDocument = async () => {
    const lot = value?.lot
    const file = documentFile.current
    if (!lot || !file) return
    setBusy(true)
    setDialogProblem(null)
    try {
      await attachDocument(api, lot.id, { kind: documentDraft.kind, validTo: documentDraft.validTo || null, note: documentDraft.note.trim() || null }, file)
      setNotice({ key: 'done.document', params: { code: lot.code }, tone: 'success' })
      setDialog(null)
      await load()
    } catch (error) {
      if (error instanceof StoreError) setDialogProblem('result.problem.upload')
      else if (isApiError(error) && error.kind === 'invalid') setDialogProblem('document.problem.refused')
      else setDialogProblem(problemFor(error))
    } finally {
      setBusy(false)
    }
  }

  const decide = async (decision: LotDecision, passed?: OverrideInput) => {
    const lot = value?.lot
    if (!lot) return
    setBusy(true)
    setDialogProblem(null)
    setDialogLines([])
    try {
      const done = await decideLot(api, lot.id, decision, { version: lot.version, confirmCode: decideDraft.code.trim(), reason: decideDraft.reason.trim(), ...(passed ? { override: passed } : {}) })
      setOverride(null)
      setBlocked(decision === 'block' ? (done.trace?.workOrders ?? []) : null)
      setBlockedOthers(decision === 'block' && done.trace?.otherCustomers === true)
      setNotice({ key: `done.${decision}`, params: { code: lot.code }, tone: decision === 'reject' || decision === 'block' ? 'warning' : 'success' })
      setDialog(null)
      await load()
    } catch (error) {
      // owr-ov-f2 (BLOCKS F25): only stops the person may pass (the inspection still open): the window asks why, in our words.
      const warnings = overrideWarningsOf(error)
      if (warnings) {
        setOverride({ decision, warnings: warnings.map((warning) => (warning.code === 'LOT_INCOMING_OPEN' ? { ...warning, words: t('override.LOT_INCOMING_OPEN') } : warning)) })
        return
      }
      setOverride(null)
      const checks = refusalLines(error, 'checks')
      if (checks.length > 0) {
        setDialogProblem('decide.problem.checks')
        setDialogLines(checks.map((line) => line.message))
        void load()
      } else if (isApiError(error) && error.kind === 'invalid') {
        setDialogProblem(error.issues.some((issue) => issuePath(issue).endsWith('confirmCode')) ? 'decide.problem.codeRefused' : 'decide.problem.refused')
        setDialogLines(issueLines(error))
      } else if (isApiError(error) && error.kind === 'conflict') {
        setDialogProblem('decide.problem.conflict')
        setDialogLines(issueLines(error))
        void load()
      } else setDialogProblem(problemFor(error))
    } finally {
      setBusy(false)
    }
  }

  const download = async (fileId: string) => {
    try {
      const href = await downloadAddress(api, fileId)
      const link = document.createElement('a')
      link.href = href
      link.rel = 'noopener'
      document.body.append(link)
      link.click()
      link.remove()
    } catch {
      setNotice({ key: 'done.downloadFailed', tone: 'warning' })
    }
  }

  const copy = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text)
      setNotice({ key: 'done.copied', params: { code: text }, tone: 'success' })
    } catch {
      setNotice({ key: 'done.copyFailed', tone: 'warning' })
    }
  }

  const lot = value?.lot ?? null

  // ---- B-TH-267: the lot's ONE thread, docked beside both tabs — the same conversation as Warehouse › Lots (the Lot record), whose
  // supplier is the only party it may reach; the lab's lot read names it (TH-6 part B), a lot without a supplier has the office's
  // notes only.
  const lotRef = lot ? { type: 'Lot', id: lot.id, companyId: lot.companyId, siteId: lot.siteId } : null
  const party = value?.supplier && value.supplier.id === lot?.supplierId ? value.supplier : null
  const thread =
    lot && lotRef && can.threadsRead ? (
      <OfficeRecordThread
        docked
        record={lotRef}
        title={party ? `${lot.code} · ${party.name}` : lot.code}
        recordLabel={lot.code}
        party={party}
        partyRole="supplier"
      />
    ) : null
  // ---- end B-TH-267

  return (
    <>
      <LotRecordView
        model={{
          mayInvite: session.permissions.includes('users.invite'),
          prefix,
          tab,
          detail,
          can,
          me: session.user.id,
          today: today(),
          asOf,
          live,
          notice,
          dialog,
          resultDraft,
          documentDraft,
          decideDraft,
          busy,
          dialogProblem,
          dialogLines,
          answer,
          blocked,
          blockedOthers,
          personId: session.user.id /* B-TH-267 */,
          // B-W2b-288 (FU2:03)
          costGrain: holdsCostGrain(session.permissions),
        }}
        thread={thread}
        alone={detail.value?.alone ? <Alone says={detail.value.alone} companyId={detail.value.lot.companyId} onSwitched={() => void load()} /> : undefined}
        asks={detail.value && (detail.value.leatherMissing ?? []).length > 0 ? <WhatLeather key={detail.value.leatherMissing!.join()} materialId={detail.value.lot.item.id} onSaved={() => void load()} /> : null}
        actions={{
          onDialog: openDialog,
          onResultDraft: setResultDraft,
          onResultFile: (file) =>
            void pickedFile(file).then((picked) => {
              resultFile.current = picked
              setResultDraft((current) => ({ ...current, fileName: picked.name }))
            }),
          onSaveResult: () => void saveResult(),
          onDocumentDraft: setDocumentDraft,
          onDocumentFile: (file) =>
            void pickedFile(file).then((picked) => {
              documentFile.current = picked
              setDocumentDraft((current) => ({ ...current, fileName: picked.name }))
            }),
          onSaveDocument: () => void saveDocument(),
          onDecideDraft: setDecideDraft,
          onDecide: (decision) => void decide(decision),
          onDownload: (fileId) => void download(fileId),
          onCopy: (text) => void copy(text),
          onRetry: () => void load(),
          onDismissNotice: () => setNotice(null),
        }}
      />
      {/* owr-ov-f2 (the override kit, BLOCKS F25): released under concession while the incoming inspection is open. */}
      <DoItAnywayWindow
        open={override !== null}
        onClose={() => setOverride(null)}
        warnings={override?.warnings ?? []}
        act={{ words: t(override?.decision === 'unblock' ? 'decide.unblock.confirm' : 'decide.release.confirm', { code: value?.lot.code ?? '' }), run: (passed) => void decide(override?.decision ?? 'release', passed), busy }}
      />
    </>
  )
}

/** A failed write in the lab's words: the common kinds. */
function problemFor(error: unknown): string {
  if (!isApiError(error)) return 'write.problem.unavailable'
  switch (error.kind) {
    case 'forbidden':
      return 'write.problem.forbidden'
    case 'not_found':
      return 'write.problem.notFound'
    case 'signed_out':
      return 'write.problem.signedOut'
    case 'rate_limited':
      return 'write.problem.rateLimited'
    default:
      return 'write.problem.unavailable'
  }
}
