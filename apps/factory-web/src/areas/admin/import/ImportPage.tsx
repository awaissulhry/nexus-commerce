'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { usePathname, useRouter, useSearchParams } from 'next/navigation'
import { isApiError } from '../../../lib/api/errors'
import { overrideWarningsOf } from '../../../lib/window-shell/override'
import { useLocale } from '../../../lib/i18n/provider'
import { useOfficeApi, useOfficeSession } from '../../../lib/session/context'
import { companyPrefix } from '../../../lib/session/session'
import { StoreError } from '../../../record-panels/store'
import { listUsers } from '../shared/api'
import { failed, loaded, loading, problemKey, type Loaded } from '../shared/model'
import { runBulk } from '../shared/bulk'
import { useBarTerm } from '../kit/use-bar-term' // N33
import { bulkNotice, type BulkNotice } from '../kit/bulk-model'
import { applyImport, cancelImport, getImport, listImporters, listImportPage, listImportRows, uploadSheet, type ImportJob, type Importer, type ImportRow, type NumberFormat } from './api'
import { anywayWarnings, applicable, blankDraft, emptyWizard, importQuery, isMoving, phaseOf, POLL_MS, RECENT_LIMIT, warnedCount, type ImportRights, type ListedImports, type UploadDraft, type WizardModel } from './model'
import { ImportView } from './view/ImportView'
import { markFirstLoadDone, readFirstLoad, type FirstLoad } from './guided/api'
import { firstLoadLoading, reasonProblem, stepNumber, type FirstLoadModel } from './guided/model'
// B-W2b-427: the possible duplicates (the page's list, and the wizard's check and result).
import { TakeBack } from './take-back/TakeBack'
import { ImportDuplicates, PossibleDuplicates } from './duplicates/use-duplicates'

const NONE: Loaded<ImportRow> = { items: [], problem: null }

/** The rows a job's step shows: refused and planned changes for a review, skipped ones for a result. */
async function rowsFor(api: ReturnType<typeof useOfficeApi>, job: ImportJob): Promise<Pick<WizardModel, 'refused' | 'changes' | 'skipped' | 'warned'>> {
  const phase = phaseOf(job)
  const read = (work: () => Promise<ImportRow[]>): Promise<Loaded<ImportRow>> => work().then(loaded, (error: unknown) => failed<ImportRow>(problemKey(error)))
  if (phase === 'planned' || phase === 'applyFailed') {
    const [refused, changes, warned] = await Promise.all([
      job.errorCount > 0 ? read(() => listImportRows(api, job.id, { action: 'ERROR', limit: 50 }).then((answer) => answer.rows)) : Promise.resolve(NONE),
      applicable(job) > 0
        ? read(async () => {
            const [created, updated] = await Promise.all([
              job.createCount > 0 ? listImportRows(api, job.id, { action: 'CREATE', limit: 50 }).then((answer) => answer.rows) : Promise.resolve([]),
              job.updateCount > 0 ? listImportRows(api, job.id, { action: 'UPDATE', limit: 50 }).then((answer) => answer.rows) : Promise.resolve([]),
            ])
            return [...created, ...updated].sort((a, b) => a.rowNumber - b.rowNumber).slice(0, 50)
          })
        : Promise.resolve(NONE),
      // owr-b-67 (A7): the rows "Import anyway…" would add, with their warnings
      warnedCount(job) > 0 ? read(() => listImportRows(api, job.id, { warned: 'true', limit: 100 }).then((answer) => answer.rows)) : Promise.resolve(NONE),
    ])
    return { refused, changes, skipped: NONE, warned }
  }
  if (phase === 'applied' && job.skippedCount > 0) return { refused: NONE, changes: NONE, skipped: await read(() => listImportRows(api, job.id, { outcome: 'SKIPPED', limit: 50 }).then((answer) => answer.rows)) }
  return { refused: NONE, changes: NONE, skipped: NONE }
}

/** A failed start in the wizard's words. */
function startProblem(error: unknown): string {
  if (error instanceof StoreError) return 'imp.problem.store'
  if (error instanceof TypeError && !isApiError(error)) return 'imp.problem.fileType'
  return problemKey(error)
}

/**
 * `/w/<company>/admin/import` (SCR-017): the importers this person may use (`GET /imports/importers`), the import jobs
 * (`GET /imports`), the people who started them (`GET /auth/users`, users.view). `?importer=<key>` opens the wizard on
 * that importer, `?new=1` on the picker, `?job=<id>` on a job. While a job moves (the worker reads the sheet or applies
 * it) the wizard asks for it every 2 s; no live event reaches this page yet.
 */
export function ImportPage() {
  const api = useOfficeApi()
  const session = useOfficeSession()
  const locale = useLocale()
  const router = useRouter()
  const pathname = usePathname()
  const params = useSearchParams()
  const held = useMemo(() => new Set(session.permissions), [session.permissions])
  const can: ImportRights = useMemo(
    () => ({ view: held.has('imports.view'), run: held.has('imports.run') && held.has('files.upload'), apply: held.has('imports.apply'), people: held.has('users.view') }),
    [held],
  )
  const prefix = companyPrefix(session.company?.code ?? '')
  const companies = useMemo(() => session.companies.map((company) => ({ id: company.id, name: company.name })), [session.companies])
  const [importers, setImporters] = useState<Loaded<Importer>>(loading())
  const [jobs, setJobs] = useState<Loaded<ImportJob>>(loading())
  // N33: Recent imports under the bar; `jobs` stays the newest ones, for the cards' "last import".
  const { f, onBar } = useBarTerm()
  const [listed, setListed] = useState<ListedImports>({ ...loading<ImportJob>(), more: null })
  const reading = useRef(0)
  const [people, setPeople] = useState<Record<string, string>>({})
  const [asOf, setAsOf] = useState<string | null>(null)
  const [wizard, setWizard] = useState<WizardModel | null>(null)
  const [notice, setNotice] = useState<BulkNotice | null>(null)
  const [selected, setSelected] = useState<readonly string[]>([])
  const [cancelMany, setCancelMany] = useState<readonly string[] | null>(null)
  const [bulkBusy, setBulkBusy] = useState(false)
  const file = useRef<File | null>(null)
  const [templatesOpen, setTemplatesOpen] = useState(false)
  // The guided first load (B-W2a-41): of the address's company, or the one picked in the section.
  const [firstLoad, setFirstLoad] = useState<FirstLoadModel | null>(() => {
    const id = session.company?.id ?? companies[0]?.id
    return id ? firstLoadLoading(id) : null
  })
  const firstCompany = firstLoad?.companyId ?? null
  const patchFirst = (next: Partial<FirstLoadModel>) => setFirstLoad((current) => (current ? { ...current, ...next } : current))
  const shownFirst = (answer: FirstLoad): Partial<FirstLoadModel> => ({ steps: answer.steps, complete: answer.complete, problem: null })

  const loadFirst = useCallback(async () => {
    if (!can.view || !firstCompany) return
    try {
      const answer = await readFirstLoad(api, firstCompany)
      setFirstLoad((current) => (current && current.companyId === answer.companyId ? { ...current, ...shownFirst(answer) } : current))
    } catch (error) {
      setFirstLoad((current) => (current && current.companyId === firstCompany ? { ...current, steps: null, problem: problemKey(error) } : current))
    }
  }, [api, can.view, firstCompany])
  useEffect(() => {
    void loadFirst()
  }, [loadFirst])

  const draftFor = useCallback(
    (importerKey: string | null): UploadDraft => blankDraft(importerKey ?? '', session.company?.id ?? (companies.length === 1 ? companies[0]!.id : ''), locale as NumberFormat),
    [companies, locale, session.company?.id],
  )

  const loadJobs = useCallback(async () => {
    const mine = ++reading.current
    try {
      const [shown, newest] = await Promise.all([listImportPage(api, { f, limit: RECENT_LIMIT }), f ? listImportPage(api, { limit: RECENT_LIMIT }) : null])
      if (mine !== reading.current) return
      setListed({ ...loaded(shown.jobs), more: shown.nextBefore })
      setJobs(loaded((newest ?? shown).jobs))
      setAsOf(new Date().toISOString())
    } catch (error) {
      if (mine !== reading.current) return
      setListed({ ...failed<ImportJob>(problemKey(error)), more: null })
      setJobs(failed(problemKey(error)))
    }
  }, [api, f])
  const moreJobs = async () => {
    if (!listed.more || listed.loadingMore) return
    const mine = reading.current
    setListed((current) => ({ ...current, loadingMore: true }))
    try {
      const page = await listImportPage(api, { f, before: listed.more, limit: RECENT_LIMIT })
      if (mine === reading.current) setListed((current) => ({ items: [...(current.items ?? []), ...page.jobs], problem: null, more: page.nextBefore }))
    } catch (error) {
      if (mine !== reading.current) return
      setListed((current) => ({ ...current, loadingMore: false }))
      setNotice({ key: problemKey(error), tone: 'warning' })
    }
  }

  const loadBase = useCallback(async () => {
    if (!can.view) return
    await Promise.all([
      listImporters(api).then(
        (items) => setImporters(loaded(items)),
        (error: unknown) => setImporters(failed(problemKey(error))),
      ),
      can.people ? listUsers(api).then((users) => setPeople(Object.fromEntries(users.map((user) => [user.id, user.displayName]))), () => setPeople({})) : Promise.resolve(),
    ])
  }, [api, can.people, can.view])
  useEffect(() => {
    void loadBase()
  }, [loadBase])
  useEffect(() => {
    if (!can.view) return
    setListed({ ...loading<ImportJob>(), more: null })
    void loadJobs()
  }, [can.view, loadJobs])

  /** Shows a job in the wizard and reads the rows its step shows. */
  const showJob = useCallback(
    async (job: ImportJob, draft?: UploadDraft) => {
      setWizard((current) => ({ ...emptyWizard(draft ?? current?.draft ?? blankDraft(job.importerKey, job.companyId ?? '', job.numberFormat), job), confirmCancel: false }))
      const rows = await rowsFor(api, job)
      setWizard((current) => (current?.job?.id === job.id ? { ...current, ...rows } : current))
    },
    [api],
  )

  // The address opens the wizard: ?job=<id>, ?importer=<key>, ?new=1.
  const asked = { job: params?.get('job') ?? null, importer: params?.get('importer') ?? null, fresh: params?.get('new') ?? null }
  useEffect(() => {
    if (!can.view) return
    if (asked.job) {
      if (wizard?.job?.id === asked.job) return
      getImport(api, asked.job).then(
        (job) => void showJob(job),
        (error: unknown) => {
          setNotice({ key: problemKey(error), tone: 'warning' })
          router.replace(`${pathname ?? ''}${importQuery(f)}`)
        },
      )
    } else if (asked.importer !== null || asked.fresh) {
      if (wizard && !wizard.job) return
      file.current = null
      setWizard(emptyWizard(draftFor(asked.importer)))
    } else if (wizard) setWizard(null)
    // Only the address decides; the wizard's own moves keep it in step.
  }, [asked.job, asked.importer, asked.fresh, can.view])

  // While the job moves, ask again; a move to another state reads its rows and the list.
  const moving = wizard?.job && isMoving(wizard.job) ? wizard.job : null
  useEffect(() => {
    if (!moving) return
    const timer = window.setInterval(() => {
      getImport(api, moving.id)
        .then((job) => {
          if (job.status !== moving.status || job.version !== moving.version) {
            if (isMoving(job)) setWizard((current) => (current?.job?.id === job.id ? { ...current, job } : current))
            else {
              void showJob(job)
              void loadJobs()
            }
          }
        })
        .catch(() => undefined)
    }, POLL_MS)
    return () => window.clearInterval(timer)
  }, [api, moving, showJob, loadJobs])

  const open = (terms: Readonly<Record<string, string>>) => router.push(`${pathname ?? ''}${importQuery(f, terms)}`)
  const close = () => {
    setWizard(null)
    file.current = null
    router.replace(`${pathname ?? ''}${importQuery(f)}`)
    void loadJobs()
    void loadFirst()
  }
  const patch = (next: Partial<WizardModel>) => setWizard((current) => (current ? { ...current, ...next } : current))

  return (
    <ImportView
      slots={{ duplicates: can.view ? <PossibleDuplicates /> : null, wizardDuplicates: wizard?.job ? <ImportDuplicates job={wizard.job} /> : null, wizardTakeBack: wizard?.job ? <TakeBack job={wizard.job} onJob={(job) => { setWizard((current) => (current?.job?.id === job.id ? { ...current, job } : current)); void loadJobs() }} /> : null }}
      model={{ prefix, can, importers, jobs, listed, f, companies, people, asOf, wizard, selected, cancelMany, bulkBusy, notice, firstLoad: can.view ? firstLoad : null, templatesOpen }}
      actions={{
        onTemplates: setTemplatesOpen,
        firstLoad: {
          onCompany: (companyId) => setFirstLoad(firstLoadLoading(companyId)),
          onRetry: () => {
            patchFirst({ problem: null, steps: null })
            void loadFirst()
          },
          onAsk: (step, nothing) => patchFirst({ confirm: { step, nothing, reason: '' }, notice: null }),
          onReason: (reason) => setFirstLoad((current) => (current?.confirm ? { ...current, confirm: { ...current.confirm, reason } } : current)),
          onCancel: () => patchFirst({ confirm: null }),
          onDismissNotice: () => patchFirst({ notice: null }),
          onConfirm: () => {
            const current = firstLoad
            const confirm = current?.confirm
            if (!current || !confirm || current.busy) return
            if (confirm.nothing && reasonProblem(confirm.reason)) return
            const step = current.steps?.find((item) => item.step === confirm.step)
            patchFirst({ busy: true })
            markFirstLoadDone(api, confirm.step, {
              companyId: current.companyId,
              ...(confirm.nothing ? { nothing: true, reason: confirm.reason.trim() } : step?.job ? { jobId: step.job.id } : {}),
            })
              .then((answer) => patchFirst({ ...shownFirst(answer), busy: false, confirm: null, notice: { key: confirm.nothing ? 'imp.first.notice.nothing' : 'imp.first.notice.done', tone: 'success', params: { n: stepNumber(confirm.step) } } }))
              .catch((error: unknown) => {
                // A refusal (an earlier step, a difference): the steps read again say why in the page's words.
                patchFirst({ busy: false, confirm: null, notice: { key: isApiError(error) && error.kind === 'conflict' ? 'imp.first.notice.refused' : problemKey(error), tone: 'warning' } })
                void loadFirst()
              })
          },
        },
        onNew: (key) => open(key ? { importer: key } : { new: '1' }),
        onBar, // N33
        onMore: () => void moreJobs(),
        onRetry: () => {
          setImporters(loading())
          setJobs(loading())
          setListed({ ...loading<ImportJob>(), more: null })
          void loadBase()
          void loadJobs()
        },
        onApplyAgain: (job) => open({ job: job.id }),
        onOpenJob: (job) => open({ job: job.id }),
        onSelect: setSelected,
        onCancelMany: setCancelMany,
        onCancelManyGo: async (chosen) => {
          setBulkBusy(true)
          // One call per job (the API cancels one at a time), each with the version read.
          const result = await runBulk(chosen, (job) => cancelImport(api, job.id, { version: job.version }))
          const done = new Set(result.done.map((job) => job.id))
          setSelected((current) => current.filter((id) => !done.has(id)))
          setNotice(bulkNotice(result, { done: 'imp.bulk.done', partial: 'imp.bulk.partial', failed: 'imp.bulk.failed' }, (job) => job.id))
          setCancelMany(null)
          setBulkBusy(false)
          void loadJobs()
        },
        onDismissNotice: () => setNotice(null),
        onClose: close,
        onDraft: (next) => setWizard((current) => (current ? { ...current, problem: null, draft: { ...current.draft, ...next } } : current)),
        onFile: (picked) => {
          file.current = picked
          setWizard((current) => (current ? { ...current, problem: null, draft: { ...current.draft, file: picked ? { name: picked.name, size: picked.size } : null } } : current))
        },
        onStart: () => {
          const current = wizard
          if (!current || !file.current) return
          const draft = current.draft
          patch({ busy: true, problem: null })
          uploadSheet(api, { importerKey: draft.importerKey, companyId: draft.companyId || null, numberFormat: draft.numberFormat, sheetName: draft.sheetName.trim() || null }, file.current)
            .then((job) => {
              file.current = null
              setWizard({ ...emptyWizard(draft, job) })
              router.replace(`${pathname ?? ''}${importQuery(f, { job: job.id })}`)
              void loadJobs()
            })
            .catch((error: unknown) => patch({ busy: false, problem: startProblem(error) }))
        },
        onApply: () => {
          const job = wizard?.job
          if (!job) return
          patch({ busy: true, problem: null })
          applyImport(api, job.id, job.version)
            .then((next) => {
              setWizard((current) => (current ? { ...current, job: next, busy: false } : current))
              void loadJobs()
            })
            .catch(async (error: unknown) => {
              const fresh = await getImport(api, job.id).catch(() => null)
              setWizard((current) => (current ? { ...current, ...(fresh ? { job: fresh } : {}), busy: false, problem: problemKey(error) } : current))
            })
        },
        // owr-b-67 (BLOCKS.md A7): "Import anyway…" — the warnings of the rows read; the apply sent with the override
        onAnywayAsk: (show) => patch({ anyway: show ? anywayWarnings(wizard?.warned?.items ?? []) : null, problem: null }),
        onApplyAnyway: (override) => {
          const job = wizard?.job
          if (!job) return
          patch({ busy: true, problem: null })
          applyImport(api, job.id, job.version, override)
            .then((next) => {
              setWizard((current) => (current ? { ...current, job: next, busy: false, anyway: null } : current))
              void loadJobs()
            })
            .catch(async (error: unknown) => {
              // a warning the window did not list (a row beyond those read): the window stays open with the API's list
              const more = overrideWarningsOf(error)
              const fresh = await getImport(api, job.id).catch(() => null)
              setWizard((current) => (current ? { ...current, ...(fresh ? { job: fresh } : {}), busy: false, ...(more ? { anyway: more } : { anyway: null, problem: problemKey(error) }) } : current))
            })
        },
        onCancelAsk: (show) => patch({ confirmCancel: show }),
        onCancelConfirm: () => {
          const job = wizard?.job
          if (!job) return
          patch({ busy: true, problem: null })
          cancelImport(api, job.id, { version: job.version })
            .then((next) => {
              setWizard((current) => (current ? { ...current, job: next, busy: false, confirmCancel: false } : current))
              setNotice({ key: 'imp.notice.cancelled', tone: 'info', params: { file: next.fileName } })
              void loadJobs()
            })
            .catch((error: unknown) => patch({ busy: false, confirmCancel: false, problem: problemKey(error) }))
        },
        onRestart: () => {
          const draft = wizard?.draft ?? draftFor(wizard?.job?.importerKey ?? null)
          const key = wizard?.job?.importerKey ?? draft.importerKey
          file.current = null
          setWizard(emptyWizard({ ...draft, importerKey: key, companyId: wizard?.job?.companyId ?? draft.companyId, file: null }))
          router.replace(`${pathname ?? ''}?importer=${encodeURIComponent(key)}`)
        },
      }}
    />
  )
}
