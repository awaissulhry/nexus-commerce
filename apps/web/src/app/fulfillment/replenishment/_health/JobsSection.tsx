'use client'

/**
 * Health › Nightly jobs (boards R18, R18b, R18P).
 *
 *   Banner   "2 of 11 jobs need a look" (failed, partly, late) with one line per job; danger when one failed;
 *            "Show the SKUs" lists what the last run failed on, each opens its window
 *   List     Job (name + its env flag) · When (UTC, Rome in grey) · Scheduled (On / Off / Outbound, read live from the
 *            scheduler — read only here) · Last run (pill + Rome time + duration) · What it did (the run's own summary)
 *            · Run now / Dry run (auto-PO) / Open (Outbound › FBA)
 *            toolbar = count · search · Scheduled · Last run · Export CSV; the shared area footer with the board's words
 *   Phone    one card per job, the same words; Run now 44 px
 *   States   loading · no run yet (Run the whole pipeline…) · filtered empty (Clear filters) · read failed (Try again)
 */
import { useMemo, useState } from 'react'
import { AlertTriangle, Clock, Filter, Info, Play, Search, XCircle } from 'lucide-react'
import { Banner, Card, EmptyState, Modal } from '@/design-system/components'
import { GridCard, csvFileName, downloadCsv } from '@/design-system/grid'
import { DataGrid, type Column } from '@/design-system/grid/datagrid'
import { FilterBar, GridToolbar } from '@/design-system/patterns'
import { Button, Input, Pill, Skeleton } from '@/design-system/primitives'
import Link from '@/lib/workspaces/Link'
import { ReadError } from '../../_ui/ReadError'
import { PlanFooter } from '../_plan/PlanFooter'
import { readFailedWords } from '../_plan/planWords'
import {
  LAST_RUN_FILTER_WORDS, SCHEDULED_FILTER_WORDS, countWords, didWords, failedSkusOf, failedSkusWords, filterJobs, filterWords, firstRunWords, gateWords,
  jobAction, jobState, jobsCsv, lastRunWords, lookWords, needsLook, noRunYet, scheduledWords, whenWords,
  type HealthAnswer, type HealthJob, type LastRunFilter, type ScheduledFilter,
} from './healthModel'
import s from './health.module.css'

export const NO_SKUS = 'The last run named no SKU: look at the job, not at one product'

export interface JobsSectionProps {
  answer: HealthAnswer | null
  error: string | null
  reading: boolean
  narrow: boolean
  now: Date
  /** Why Run now is held (no "Manage sync" / Admin role), or null. */
  runHeld: string | null
  /** Why a replenishment write (dry run, pipeline) is held, or null. */
  writeHeld: string | null
  busy: ReadonlySet<string>
  onRetry: () => void
  onRun: (job: HealthJob) => void
  onDryRun: (job: HealthJob) => void
  onPipeline: () => void
  /** The SKU window on a tab, over this page. */
  windowHref: (sku: string, tab: 'forecast' | 'supplier') => string
}

export function JobsSection({ answer, error, reading, narrow, now, runHeld, writeHeld, busy, onRetry, onRun, onDryRun, onPipeline, windowHref }: JobsSectionProps) {
  const [q, setQ] = useState('')
  const [scheduled, setScheduled] = useState<ScheduledFilter[]>([])
  const [lastRun, setLastRun] = useState<LastRunFilter[]>([])
  const [offset, setOffset] = useState(0)
  const [pageSize, setPageSize] = useState(narrow ? 25 : 50)

  const jobs = useMemo(() => answer?.jobs ?? [], [answer])
  const filter = { q, scheduled, lastRun }
  const shown = useMemo(() => filterJobs(jobs, { q, scheduled, lastRun }, now), [jobs, q, scheduled, lastRun, now])
  const page = shown.slice(offset, offset + pageSize)
  const filtered = !!(q.trim() || scheduled.length || lastRun.length)
  const look = useMemo(() => needsLook(jobs, now), [jobs, now])
  const failedSkus = useMemo(() => failedSkusOf(jobs, now), [jobs, now])
  const [skusOpen, setSkusOpen] = useState(false)
  const clear = () => { setQ(''); setScheduled([]); setLastRun([]); setOffset(0) }

  const action = (j: HealthJob) => {
    const a = jobAction(j)
    if (a.kind === 'open') return <Button size="sm" variant="link" touch={narrow} asChild><Link href={a.href}>Open</Link></Button>
    const running = busy.has(j.key) || j.lastRun?.outcome === 'running'
    const held = running ? 'Running…' : a.kind === 'dry-run' ? writeHeld : runHeld
    return a.kind === 'dry-run'
      ? <Button size="sm" touch={narrow} heldReason={held} onClick={() => onDryRun(j)}><Play size={13} aria-hidden /> Dry run</Button>
      : <Button size="sm" touch={narrow} heldReason={held} onClick={() => onRun(j)}><Play size={13} aria-hidden /> Run now</Button>
  }

  const lastRunCell = (j: HealthJob) => {
    const w = lastRunWords(j, now)
    return (
      <span className={s.row}>
        {w.pill && <Pill tone={w.pill.tone} dot>{w.pill.word}</Pill>}
        <span>{w.text}</span>
      </span>
    )
  }

  const columns: Column<HealthJob>[] = [
    {
      key: 'job', label: 'Job', render: j => (
        <span className={s.cellStack}>
          <strong>{j.label}</strong>
          <span className={s.mono}>{gateWords(j)}</span>
        </span>
      ),
    },
    {
      key: 'when', label: 'When', render: j => {
        const w = whenWords(j, now)
        return (
          <span className={s.cellStack}>
            <span className={s.num}>{w.main}</span>
            {w.sub && <span className={s.cellSub}>{w.sub}</span>}
          </span>
        )
      },
    },
    {
      key: 'scheduled', label: 'Scheduled', render: j => {
        const w = scheduledWords(j)
        return <Pill tone={w.tone} title={w.title}>{w.word}</Pill>
      },
    },
    { key: 'lastRun', label: 'Last run', render: lastRunCell },
    { key: 'did', label: 'What it did', render: j => <span title={j.lastError?.message ?? undefined}>{didWords(j)}</span> },
    { key: 'action', label: '', render: action },
  ]

  // ── States (R18b) ──
  const readFailed = !answer && !!error
  let body
  if (readFailed) {
    body = <ReadError thing="the job status" error={readFailedWords(error)} shown={false} onRetry={onRetry} reading={reading} />
  } else if (!answer) {
    body = <div className={s.skeleton} aria-busy="true" aria-label="Nightly jobs · loading">{[0, 1, 2, 3, 4].map(i => <Skeleton key={i} height={28} />)}</div>
  } else if (noRunYet(jobs)) {
    const first = firstRunWords(jobs, now)
    body = (
      <EmptyState
        icon={<Clock size={20} aria-hidden />}
        title="No job has run yet"
        description={`${first ? `The first run is tonight at ${first}.` : 'The first run is tonight.'} Or run the pipeline now.`}
        action={<Button heldReason={writeHeld} touch={narrow} onClick={onPipeline}><Play size={14} aria-hidden /> Run the whole pipeline…</Button>}
      />
    )
  } else if (shown.length === 0) {
    body = (
      <EmptyState
        icon={<Filter size={20} aria-hidden />}
        title="No job matches"
        description={filterWords(filter)}
        action={<Button size="sm" touch={narrow} onClick={clear}>Clear filters</Button>}
      />
    )
  } else if (narrow) {
    body = (
      <div className={s.cards}>
        {page.map(j => {
          const sch = scheduledWords(j)
          const w = lastRunWords(j, now)
          const when = whenWords(j, now)
          const st = jobState(j, now)
          const pill = st === 'partial' || st === 'failed' ? w.pill! : sch
          return (
            <Card key={j.key} padded>
              <div className={s.cardBody}>
                <div className={s.cardHead}>
                  <h3 className={s.cardName}>{j.label}</h3>
                  <Pill tone={pill.tone} dot={pill === w.pill}>{pill.word}</Pill>
                </div>
                <span className={s.cellSub}>{[when.sub ?? when.main, w.text].filter(t => t && t !== '—').join(' · ')}</span>
                <span>{didWords(j)}</span>
                {jobAction(j).kind !== 'dry-run' && <span>{action(j)}</span>}
              </div>
            </Card>
          )
        })}
      </div>
    )
  } else {
    body = <DataGrid<HealthJob> ariaLabel="Nightly jobs" size="md" columns={columns} rows={page} rowKey={j => j.key} />
  }

  const failedOne = look.some(j => jobState(j, now) === 'failed')

  return (
    <>
      {answer && look.length > 0 && (
        <Banner
          tone={failedOne ? 'danger' : 'warning'}
          icon={failedOne ? <XCircle size={16} aria-hidden /> : <AlertTriangle size={16} aria-hidden />}
          title={`${look.length} of ${jobs.length} jobs need a look`}
          action={<Button size="sm" touch={narrow} heldReason={failedSkus.length ? null : NO_SKUS} onClick={() => setSkusOpen(true)}>Show the SKUs</Button>}
        >
          {look.map(j => lookWords(j, now)).join('. ')}.
        </Banner>
      )}

      <GridCard
        toolbar={(
          <GridToolbar
            count={answer ? countWords(jobs) : error ? 'Not read' : 'Reading…'}
            right={<Button size="sm" heldReason={shown.length ? null : 'No rows to export'} onClick={() => downloadCsv(csvFileName('replenishment-jobs', { filtered }), jobsCsv(shown))}>Export CSV</Button>}
          >
            <span className={s.toolbarSearch}>
              <Input size="sm" type="search" aria-label="Search a job" placeholder="Search a job" leadingIcon={<Search size={13} aria-hidden />} value={q} onChange={e => { setQ(e.target.value); setOffset(0) }} />
            </span>
            <FilterBar
              layout="chips"
              dimensions={[
                {
                  key: 'scheduled', label: 'Scheduled', kind: 'multiselect', allLabel: 'Any', value: scheduled,
                  options: (Object.keys(SCHEDULED_FILTER_WORDS) as ScheduledFilter[]).map(k => ({ value: k, label: SCHEDULED_FILTER_WORDS[k] })),
                  onChange: next => { setScheduled(next as ScheduledFilter[]); setOffset(0) },
                },
                {
                  key: 'lastRun', label: 'Last run', kind: 'multiselect', allLabel: 'Any', value: lastRun,
                  options: (Object.keys(LAST_RUN_FILTER_WORDS) as LastRunFilter[]).map(k => ({ value: k, label: LAST_RUN_FILTER_WORDS[k] })),
                  onChange: next => { setLastRun(next as LastRunFilter[]); setOffset(0) },
                },
              ]}
              onClear={filtered ? clear : undefined}
              activeCount={(q.trim() ? 1 : 0) + scheduled.length + lastRun.length}
            />
          </GridToolbar>
        )}
        footer={answer && shown.length > 0 ? (
          <PlanFooter
            offset={offset}
            pageSize={pageSize}
            total={shown.length}
            noun={shown.length === 1 ? 'job' : 'jobs'}
            note={narrow ? 'times in Rome' : 'times of the server (UTC), Italian time in grey · a job is switched on or off on the server'}
            onPage={setOffset}
            onPageSize={n => { setPageSize(n); setOffset(0) }}
          />
        ) : undefined}
      >
        {body}
      </GridCard>
      {skusOpen && failedSkus.length > 0 && (
        <Modal open size="sm" onClose={() => setSkusOpen(false)} title="The SKUs the last run failed on" subtitle="What the run could not do for them stays as it was. Open one to see what is wrong." footer={<Button onClick={() => setSkusOpen(false)}>Close</Button>}>
          <div className={s.cardBody}>
            {failedSkus.map(f => (
              <section key={f.key} className={s.cellStack} aria-label={failedSkusWords(f)}>
                <strong>{failedSkusWords(f)}</strong>
                {f.skus.map(sku => <span key={sku}><Button size="sm" variant="link" touch={narrow} asChild><Link href={windowHref(sku, f.tab)} scroll={false} onClick={() => setSkusOpen(false)}>{sku}</Link></Button></span>)}
              </section>
            ))}
          </div>
        </Modal>
      )}
      {narrow && answer && <span className={s.phoneFoot}><Info size={13} aria-hidden /> Times in Rome.</span>}
    </>
  )
}
