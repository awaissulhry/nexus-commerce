'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { usePathname, useRouter, useSearchParams } from 'next/navigation'
import { newIdempotencyKey } from '../../../lib/api/client'
import { companyPrefix } from '../../../lib/session/session'
import { useOfficeApi, useOfficeSession } from '../../../lib/session/context'
import { listCompanies } from '../shared/api'
import { adminReads, failed, loaded, loading, problemKey, problemNotice, type Loaded } from '../shared/model'
import { isStepUpCancelled, useStepUp } from '../shared/step-up'
import { runBulk } from '../shared/bulk'
import { useBarTerm } from '../kit/use-bar-term'
import { bulkNotice, type BulkNotice } from '../kit/bulk-model'
import { advanceSeries, closeSeries, createSeries, listSeries, seriesAllocations, setSeriesStart, type Allocation, type Series, type SeriesProof } from './api'
import { draftBody, fiscalRows, hasIssued, legalOf, type CompanyOption, type DocumentsDialog, type DocumentsView as ViewName, type ProofRead, type SeriesDraft } from './model'
import { DocumentsView } from './view/DocumentsView'
import { BrandingSection } from './branding/BrandingSection'
// B-W2b-177: Required documents.
import { RequiredSection } from './required/RequiredSection'
// B-W2b-432: Document templates and E-mail templates.
import { DocTemplatesSection } from './doc-templates/DocTemplatesSection'
import { MailTemplatesSection } from './mail-templates/MailTemplatesSection'


/** The address's dialog: `?series=<id>`, `?numbers=<id>`, `?close=<id>`, `?new=series`. */
function dialogOf(params: URLSearchParams | null): DocumentsDialog | null {
  const series = params?.get('series')
  if (series) return { kind: 'series', seriesId: series }
  const numbers = params?.get('numbers')
  if (numbers) return { kind: 'numbers', seriesId: numbers }
  const close = params?.get('close')
  if (close) return { kind: 'close', seriesId: close }
  if (params?.get('new') === 'series' || params?.get('new') === '1') return { kind: 'new' }
  return null
}

/**
 * `/w/<company>/admin/documents` (SCR-014): the companies (`GET /org/companies`), their number series
 * (`GET /numbering/series`), and for each fiscal series that issued a number its gap proof
 * (`GET /numbering/series/:id/allocations`). The list, the company and the open dialog live in the address
 * (`?view=documents`, `?company=<id>`, `?series=<id>`, `?numbers=<id>`, `?new=series`), so Back closes a dialog and a
 * link opens it. Reads again when the tab comes back into view (no live numbering event yet).
 */
export function DocumentsPage() {
  const api = useOfficeApi()
  const session = useOfficeSession()
  const router = useRouter()
  const pathname = usePathname()
  const params = useSearchParams()
  const held = useMemo(() => new Set(session.permissions), [session.permissions])
  const prefix = companyPrefix(session.company?.code ?? '')
  const can = { manage: held.has('numbering.manage'), documents: held.has('documents.view') }
  const mayListCompanies = held.has('companies.view')
  // gh-b-12: the number series need numbering.view; without it the list says so at once and asks nothing (the read answered 403).
  const mayListSeries = adminReads(held, 'numbering') === 'read'
  const asked = params?.get('view')
  // B-W2b-161: Branding is shown to whoever may see the documents (documents.view), else the page opens on Numbers.
  // B-W2b-432: Documents (the document templates) and E-mails (the e-mail templates) need documents.view too.
  const view: ViewName = asked === 'documents' && can.documents ? 'documents' : asked === 'mail' && can.documents ? 'mail' : asked === 'branding' && can.documents ? 'branding' : asked === 'required' && can.documents ? 'required' : 'numbers'
  const companyId = params?.get('company') ?? 'all'
  const dialog = dialogOf(params)
  const { f, onBar } = useBarTerm() // N33
  const [companies, setCompanies] = useState<Loaded<CompanyOption>>(loading())
  const [series, setSeries] = useState<Loaded<Series>>(loading())
  const [proofs, setProofs] = useState<Record<string, ProofRead>>({})
  const [numbers, setNumbers] = useState<{ seriesId: string; read: Loaded<Allocation>; proof: SeriesProof | null } | null>(null)
  const [asOf, setAsOf] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [dialogProblem, setDialogProblem] = useState<string | null>(null)
  const [notice, setNotice] = useState<BulkNotice | null>(null)
  const [selected, setSelected] = useState<readonly string[]>([])
  const [closeMany, setCloseMany] = useState<readonly string[] | null>(null)
  const { stepUp, guard, submitStepUp, cancelStepUp } = useStepUp(api)
  const createKey = useRef<string | null>(null)

  /** Moves to another list, company or dialog: the address says which (replace: the dialog is not a page of its own). */
  const go = useCallback(
    (change: { view?: ViewName; company?: string; dialog?: DocumentsDialog | null }) => {
      const next = new URLSearchParams()
      const nextView = change.view ?? view
      const nextCompany = change.company ?? companyId
      if (nextView !== 'numbers') next.set('view', nextView)
      if (nextCompany !== 'all') next.set('company', nextCompany)
      if (f && nextView === view) next.set('f', f) // N33: each list has its own filter bar
      const nextDialog = change.dialog === undefined ? dialog : change.dialog
      if (nextDialog?.kind === 'new') next.set('new', 'series')
      else if (nextDialog) next.set(nextDialog.kind, nextDialog.seriesId)
      const query = next.toString()
      router.replace(query ? `${pathname}?${query}` : (pathname ?? ''), { scroll: false })
    },
    [companyId, dialog, f, pathname, router, view],
  )

  const readProof = useCallback(
    async (row: Series) => {
      setProofs((current) => ({ ...current, [row.id]: { state: 'checking' } }))
      try {
        const answer = await seriesAllocations(api, row.id, 1)
        setProofs((current) => ({ ...current, [row.id]: { state: 'ok', proof: answer.summary } }))
      } catch (error) {
        setProofs((current) => ({ ...current, [row.id]: { state: 'failed', problem: problemKey(error) } }))
      }
    },
    [api],
  )

  const load = useCallback(async () => {
    const [companyRead, seriesRead] = await Promise.all([
      // B-W2b-161: the company list needs companies.view; without it nothing is asked (Branding then works in the
      // session's companies).
      !mayListCompanies ? Promise.resolve(failed<CompanyOption>('problem.forbidden')) : listCompanies(api).then(
        (items) =>
          loaded(
            items.map((company) => ({
              id: company.id,
              code: company.code,
              legalName: company.legalName,
              status: company.status,
              ...legalOf(company),
            })),
          ),
        (error: unknown) => failed<CompanyOption>(problemKey(error)),
      ),
      !mayListSeries ? Promise.resolve(failed<Series>('problem.forbidden')) : listSeries(api).then(
        (items) => loaded(items),
        (error: unknown) => failed<Series>(problemKey(error)),
      ),
    ])
    setCompanies(companyRead)
    setSeries(seriesRead)
    setAsOf(new Date().toISOString())
    for (const row of fiscalRows(seriesRead.items ?? []).filter(hasIssued)) void readProof(row)
  }, [api, mayListCompanies, mayListSeries, readProof])

  useEffect(() => {
    void load()
    const onVisible = () => {
      if (document.visibilityState === 'visible') void load()
    }
    document.addEventListener('visibilitychange', onVisible)
    return () => document.removeEventListener('visibilitychange', onVisible)
  }, [load])

  // The "numbers issued" dialog reads its series' last 50 numbers when it opens (and when J / K move it).
  const numbersId = dialog?.kind === 'numbers' ? dialog.seriesId : null
  useEffect(() => {
    if (!numbersId) {
      setNumbers(null)
      return
    }
    if (!mayListSeries) {
      setNumbers({ seriesId: numbersId, read: failed('problem.forbidden'), proof: null })
      return
    }
    let live = true
    setNumbers({ seriesId: numbersId, read: loading(), proof: null })
    seriesAllocations(api, numbersId, 50).then(
      (answer) => live && setNumbers({ seriesId: numbersId, read: loaded(answer.allocations), proof: answer.summary }),
      (error: unknown) => live && setNumbers({ seriesId: numbersId, read: failed(problemKey(error)), proof: null }),
    )
    return () => {
      live = false
    }
  }, [api, numbersId, mayListSeries])

  const replaceRow = (row: Series) => setSeries((current) => (current.items ? loaded(current.items.map((item) => (item.id === row.id ? row : item))) : current))

  /** One write: busy, the step-up dialog when the API asks for it, a notice, the problem in the dialog's words. */
  const write = useCallback(
    async (sentence: string, work: () => Promise<void>) => {
      setBusy(true)
      setDialogProblem(null)
      try {
        await guard(sentence, work)
      } catch (error) {
        if (isStepUpCancelled(error)) return
        const refusal = problemNotice(error)
        setDialogProblem(refusal.key === 'problem.conflict' ? 'docs.problem.conflict' : refusal.key === 'problem.invalid' ? 'docs.problem.invalid' : refusal.key)
        if (refusal.key === 'problem.conflict') void load()
      } finally {
        setBusy(false)
      }
    },
    [guard, load],
  )

  // B-W2b-161: the Branding section has its own container (branding/BrandingSection.tsx).
  // B-W2b-177: Required documents has its own container (required/RequiredSection.tsx).
  if (view === 'required') return <RequiredSection companies={companies} askedCompany={companyId === 'all' ? null : companyId} onView={(next) => go({ view: next, dialog: null })} onCompany={(next) => go({ company: next })} />
  // B-W2b-432: the document templates and the e-mail templates have their own containers.
  if (view === 'documents') return <DocTemplatesSection companies={companies} askedCompany={companyId === 'all' ? null : companyId} onView={(next) => go({ view: next, dialog: null })} onCompany={(next) => go({ company: next })} />
  if (view === 'mail') return <MailTemplatesSection companies={companies} askedCompany={companyId === 'all' ? null : companyId} onView={(next) => go({ view: next, dialog: null })} onCompany={(next) => go({ company: next })} />
  if (view === 'branding') return <BrandingSection companies={companies} askedCompany={companyId === 'all' ? null : companyId} onView={(next) => go({ view: next, dialog: null })} onCompany={(next) => go({ company: next })} />

  return (
    <DocumentsView
      model={{ prefix, view, companies, companyId, series, f, proofs, asOf, can, dialog, numbers, selected, closeMany, notice, busy, dialogProblem, stepUp }}
      actions={{
        onView: (next) => go({ view: next }),
        onCompany: (next) => go({ company: next }),
        onBar, // N33
        onDialog: (next) => {
          setDialogProblem(null)
          if (next?.kind === 'new') createKey.current = newIdempotencyKey()
          go({ dialog: next })
        },
        onDismissNotice: () => setNotice(null),
        onRetry: () => {
          setSeries(loading())
          void load()
        },
        onRetryProof: (seriesId) => {
          const row = series.items?.find((item) => item.id === seriesId)
          if (row) void readProof(row)
        },
        onCreate: (draft: SeriesDraft) =>
          write('stepUp.sentence.default', async () => {
            const row = await createSeries(api, draftBody(draft), createKey.current ?? newIdempotencyKey())
            setSeries((current) => loaded([...(current.items ?? []), row]))
            setNotice({ key: 'docs.done.created', tone: 'success', params: { number: row.nextNumber ?? '' } })
            go({ dialog: null, company: companyId === 'all' ? 'all' : row.companyId })
          }),
        onSetStart: (row, startValue) =>
          write('stepUp.sentence.default', async () => {
            replaceRow(await setSeriesStart(api, row.id, { startValue, version: row.version }))
            setNotice({ key: 'docs.done.start', tone: 'success', params: { value: startValue } })
          }),
        onAdvance: (row, input) =>
          write('stepUp.sentence.default', async () => {
            const after = await advanceSeries(api, row.id, { ...input, version: row.version })
            replaceRow(after)
            setNotice({ key: 'docs.done.advanced', tone: 'success', params: { number: after.nextNumber ?? '' } })
          }),
        onCloseSeries: (row, reason) =>
          write('stepUp.sentence.default', async () => {
            replaceRow(await closeSeries(api, row.id, { version: row.version, ...(reason ? { reason } : {}) }))
            setNotice({ key: 'docs.done.closed', tone: 'success', params: { code: row.code } })
            go({ dialog: null })
          }),
        onSelect: setSelected,
        onCloseMany: (ids) => {
          setDialogProblem(null)
          setCloseMany(ids)
        },
        onCloseManyGo: async (rows, reason) => {
          setBusy(true)
          setDialogProblem(null)
          try {
            // One call per series (the API closes one at a time), each with the version read; a code asked once covers the rest.
            const result = await runBulk(rows, async (row) => replaceRow(await guard('stepUp.sentence.default', () => closeSeries(api, row.id, { version: row.version, ...(reason ? { reason } : {}) }))))
            const done = new Set(result.done.map((row) => row.id))
            setSelected((current) => current.filter((id) => !done.has(id)))
            setNotice(bulkNotice(result, { done: 'docs.bulk.done', partial: 'docs.bulk.partial', failed: 'docs.bulk.failed' }, (row) => row.id))
            setCloseMany(null)
            if (result.refused.some((entry) => entry.problem === 'problem.conflict')) void load()
          } catch (error) {
            // The code dialog was closed: the rest was not tried; read again what was done.
            if (!isStepUpCancelled(error)) setDialogProblem(problemKey(error))
            void load()
          } finally {
            setBusy(false)
          }
        },
        onSubmitStepUp: (code) => void submitStepUp(code),
        onCancelStepUp: cancelStepUp,
      }}
    />
  )
}
