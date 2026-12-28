'use client'

/**
 * ISR v2 RE-7 — Replenishment › Health (boards R18 Health, R18b states, R18P phone).
 *
 *   /fulfillment/replenishment/health
 *
 *   Header   "Health" · "Are the nightly jobs fresh, and how good is the forecast" · LiveNote + Refresh ·
 *            "Run the whole pipeline…" (POST …/pipeline/run, 365 days: sales, forecast, accuracy, ABC)
 *   Tabs     Nightly jobs <11> · Forecast quality — on a desktop both sections are on the page and a tab jumps to
 *            its section; on a phone the tab shows its section alone (R18P "Forecast quality" at the bottom)
 *   Jobs     GET …/replenishment/health (RP-5a: the 11 jobs, gate as the scheduler reads it) → JobsSection;
 *            Run now = POST /sync-logs/cron/<job>/trigger (the Admin role: "Manage sync"); auto-PO = Dry run only
 *            (POST …/auto-po/run { dryRun: true }: nothing is created; the switch stays where it is)
 *   Repair   RepairCards (Rebuild sales · Forecast now · Fill old accuracy) + Stockout detector
 *   Quality  QualitySection (bias, accuracy, models, backtest, seasonality)
 *
 * Scheduled On / Off is read only here: the switches live in the scheduler's environment (honest). States (R18b): read
 * failed = one empty state + Try again; refresh failed = one banner; a 409 = one inline banner with the server's
 * sentence + "Load the new numbers"; no permission = buttons drawn and held with the reason.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Play, RefreshCw } from 'lucide-react'
import { EmptyState, Modal, Tabs, ToastProvider, useNarrow, useToast, type DateRange } from '@/design-system/components'
import { LiveNote } from '@/design-system/patterns'
import { Button } from '@/design-system/primitives'
import { useAuth } from '@/lib/auth/AuthProvider'
import { usePolledList } from '@/lib/sync/use-polled-list'
import { windowHref as areaWindowHref } from '../../_area/window/windowParam'
import { ConflictBanner, RefreshFailedBanner } from '../../_ui/AreaStates'
import { SKU_WINDOW } from '../_lib/replParams'
import { REPL_ROOT } from '../_lib/replRoutes'
import { readFailedWords } from '../_plan/planWords'
import { ReplFrame } from '../_shell/ReplShell'
import {
  LIVE_NOTE_EVERY, backfillRange, dryRunWords, healthFrom, pipelineWords, rebuildBody,
  type AccuracyAnswer, type BiasAnswer, type HealthJob, type ModelsAnswer, type SeasonalityAnswer, type StockoutSummaryRead,
} from './healthModel'
import { postCommand, readOnce } from './healthWrite'
import { JobsSection } from './JobsSection'
import { QualitySection } from './QualitySection'
import { RepairCards, type CronCardRead } from './RepairCards'
import s from './health.module.css'

export const HEALTH_PATH = `${REPL_ROOT}/health`
const API = '/api/fulfillment/replenishment'
const TITLE = 'Health'
const SUBTITLE = 'Are the nightly jobs fresh, and how good is the forecast'

export const RUN_HELD = 'You can look, not change: running a job needs the Admin role ("Manage sync").'
export const WRITE_HELD = 'You can look, not change: this needs the "Run replenishment" permission.'
export const FORECAST_HELD = 'You can look, not change: a forecast run needs the "Adjust inventory" permission.'

type Section = 'jobs' | 'quality'
const SECTION_ID: Record<Section, string> = { jobs: 'health-jobs', quality: 'health-quality' }

export function HealthClient() {
  return (
    <ToastProvider>
      <HealthPage />
    </ToastProvider>
  )
}

function HealthPage() {
  const { toast } = useToast()
  const { status, has } = useAuth()
  const authed = status === 'authed'
  const canView = !authed || has('replenishment.view')
  const on = authed && canView
  const narrow = useNarrow()
  const [section, setSection] = useState<Section>('jobs')
  const [busy, setBusy] = useState<ReadonlySet<string>>(new Set())
  const [conflict, setConflict] = useState<string | null>(null)
  const [pipelineOpen, setPipelineOpen] = useState(false)
  const [backtest, setBacktest] = useState<{ body: unknown; error: string | null; running: boolean }>({ body: null, error: null, running: false })
  const [now, setNow] = useState(() => new Date())

  const health = usePolledList<unknown>({ url: on ? `${API}/health` : null, intervalMs: 30_000 })
  const stockStatus = usePolledList<CronCardRead>({ url: on ? `${API}/stockouts/status` : null, intervalMs: 120_000 })
  const stockSummary = usePolledList<StockoutSummaryRead>({ url: on ? `${API}/stockouts/summary?windowDays=30` : null, intervalMs: 300_000 })
  const bias = usePolledList<BiasAnswer>({ url: on ? `${API}/forecast-bias?limit=20&minSamples=5` : null, intervalMs: 600_000 })
  const accuracy = usePolledList<AccuracyAnswer>({ url: on ? `${API}/forecast-accuracy/aggregate?windowDays=30&groupBy=regime` : null, intervalMs: 600_000 })
  const models = usePolledList<ModelsAnswer>({ url: on ? `${API}/forecast-models/active` : null, intervalMs: 600_000 })
  const seasonality = usePolledList<SeasonalityAnswer>({ url: on ? '/api/fulfillment/forecast/seasonality-preview' : null, intervalMs: 3_600_000 })

  const answer = useMemo(() => healthFrom(health.data), [health.data])
  useEffect(() => { setNow(new Date()) }, [health.lastFetchedAt])

  const runHeld = authed && has('sync.manage') ? null : RUN_HELD
  const writeHeld = authed && has('replenishment.run') ? null : WRITE_HELD
  const forecastHeld = authed && has('inventory.adjust') ? null : FORECAST_HELD

  const refreshAll = useCallback(() => {
    health.refetch(); stockStatus.refetch(); stockSummary.refetch(); bias.refetch(); accuracy.refetch(); models.refetch()
  }, [health, stockStatus, stockSummary, bias, accuracy, models])

  // A job started by hand: read the list again shortly, so its row shows "Running" and then its result.
  const later = useRef<ReturnType<typeof setTimeout>[]>([])
  useEffect(() => () => { later.current.forEach(clearTimeout) }, [])
  const rereadSoon = useCallback(() => {
    later.current.push(setTimeout(() => health.refetch(), 3_000), setTimeout(() => health.refetch(), 20_000))
  }, [health])

  /** One command: busy while it runs, a toast with the answer, the 409 as the inline banner. */
  const command = useCallback(async (key: string, name: string, path: string, body: unknown, done: (b: unknown) => string, after?: () => void) => {
    if (busy.has(key)) return
    setBusy(prev => new Set(prev).add(key))
    try {
      const r = await postCommand(name, path, body)
      if (r.kind === 'conflict') { setConflict(r.sentence); return }
      if (r.kind === 'failed') { toast(r.words, 'danger'); return }
      toast(done(r.body), 'success')
      after?.()
    } finally {
      setBusy(prev => { const next = new Set(prev); next.delete(key); return next })
    }
  }, [busy, toast])

  const runJob = useCallback((j: HealthJob) => {
    if (runHeld) return
    void command(j.key, `repl-health-run:${j.jobName}`, `/api/sync-logs/cron/${encodeURIComponent(j.jobName)}/trigger`, {},
      () => `${j.label} started. Its row shows the result when it ends.`, rereadSoon)
  }, [command, runHeld, rereadSoon])

  const dryRun = useCallback((j: HealthJob) => {
    if (writeHeld) return
    void command(j.key, 'repl-health-auto-po-dry-run', `${API}/auto-po/run`, { dryRun: true }, dryRunWords, rereadSoon)
  }, [command, writeHeld, rereadSoon])

  const pipeline = useCallback(() => {
    setPipelineOpen(false)
    if (writeHeld) return
    void (async () => {
      if (busy.has('pipeline')) return
      setBusy(prev => new Set(prev).add('pipeline'))
      try {
        const r = await postCommand('repl-health-pipeline', `${API}/pipeline/run`, { days: 365 })
        if (r.kind === 'conflict') { setConflict(r.sentence); return }
        if (r.kind === 'failed') { toast(r.words, 'danger'); return }
        const w = pipelineWords(r.body)
        toast(`Pipeline: ${w.text}`, w.ok ? 'success' : 'danger')
        refreshAll()
      } finally {
        setBusy(prev => { const next = new Set(prev); next.delete('pipeline'); return next })
      }
    })()
  }, [busy, toast, writeHeld, refreshAll])

  const rebuild = useCallback((range: DateRange) => {
    const b = rebuildBody(range.start, range.end)
    if ('error' in b) { toast(b.error, 'danger'); return }
    void command('rebuild', 'repl-health-rebuild', `${API}/refresh-aggregates`, b, body => {
      const r = body as { daysProcessed?: number; rowsWritten?: number } | null
      return `Sales rebuilt ${b.from} – ${b.to}${r?.rowsWritten != null ? `: ${r.rowsWritten.toLocaleString('en-GB')} rows` : ''}.`
    }, rereadSoon)
  }, [command, toast, rereadSoon])

  const forecastNow = useCallback(() => {
    void command('forecast-run', 'repl-health-forecast', '/api/fulfillment/forecast/run', {}, () => 'Forecast done for every SKU.', () => { rereadSoon(); accuracy.refetch() })
  }, [command, rereadSoon, accuracy])

  const backfill = useCallback((days: number) => {
    void command('backfill', `repl-health-backfill:${days}`, `${API}/forecast-accuracy/backfill`, backfillRange(days), () => `Accuracy filled for the last ${days} days.`, () => { accuracy.refetch(); bias.refetch() })
  }, [command, accuracy, bias])

  const promote = useCallback((modelId: string) => {
    void command(`promote:${modelId}`, `repl-health-promote:${modelId}`, `${API}/forecast-models/promote`, { modelId }, () => `Promoted. Suggestions change at the next 04:30 run.`, () => models.refetch())
  }, [command, models])
  const stopTest = useCallback((modelId: string) => {
    void command(`stop:${modelId}`, `repl-health-stop:${modelId}`, `${API}/forecast-models/rollout`, { challengerModelId: modelId, cohortPercent: 0 }, () => 'Test stopped. Its SKUs are back on the champion.', () => models.refetch())
  }, [command, models])
  const seed = useCallback(() => {
    void command('seed', 'repl-health-seed', `${API}/forecast-models/seed-champions`, {}, () => 'Every SKU without a model now has the champion.', () => models.refetch())
  }, [command, models])

  const runBacktest = useCallback(async () => {
    setBacktest(b => ({ ...b, running: true, error: null }))
    const r = await readOnce<unknown>(`${API}/forecast-backtest?holdout=30`)
    setBacktest(r.ok ? { body: r.body, error: null, running: false } : { body: null, error: r.words, running: false })
  }, [])

  const windowHref = useCallback((sku: string, tab: 'forecast' | 'supplier' = 'forecast') => areaWindowHref(SKU_WINDOW, HEALTH_PATH, sku, undefined, tab), [])

  const go = useCallback((next: string) => {
    const sec = next === 'quality' ? 'quality' : 'jobs'
    setSection(sec)
    if (!narrow && typeof document !== 'undefined') document.getElementById(SECTION_ID[sec])?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }, [narrow])

  if (authed && !canView) {
    return (
      <ReplFrame kind="page" title={TITLE} subtitle={SUBTITLE}>
        <div className={s.page}>
          <EmptyState title="You cannot see Replenishment" description='Ask an owner of this business for the "View replenishment" permission.' />
        </div>
      </ReplFrame>
    )
  }

  const pipelineButton = (
    <Button size="sm" touch={narrow} heldReason={busy.has('pipeline') ? 'Running…' : writeHeld} onClick={() => setPipelineOpen(true)}>
      <Play size={14} aria-hidden /> Run the whole pipeline…
    </Button>
  )
  const live = <LiveNote updatedAt={health.lastFetchedAt} live={false} failed={!!health.error} reading={health.loading} onRefresh={narrow ? undefined : refreshAll} pollSeconds={30} labels={LIVE_NOTE_EVERY} />
  const actions = narrow
    ? <Button size="sm" touch aria-label="Refresh" title="Refresh" onClick={refreshAll} heldReason={health.loading ? 'Reading…' : null}><RefreshCw size={16} aria-hidden /></Button>
    : <span className={s.headActions}>{live}{pipelineButton}</span>

  const showJobs = !narrow || section === 'jobs'
  const showQuality = !narrow || section === 'quality'

  return (
    <ReplFrame kind="page" title={TITLE} subtitle={narrow ? undefined : SUBTITLE} actions={actions}>
      <div className={s.page}>
        <Tabs
          ariaLabel="Health"
          tabs={[{ id: 'jobs', label: 'Nightly jobs', count: answer ? answer.jobs.length : null }, { id: 'quality', label: 'Forecast quality' }]}
          active={section}
          onChange={go}
          size="lg"
          overflow="scroll"
          touch={narrow}
          idBase="health"
        />
        {narrow && <div className={s.liveLine}>{live}</div>}
        {answer && health.error && <RefreshFailedBanner thing="the job status" error={readFailedWords(health.error)} at={health.lastFetchedAt} onRetry={refreshAll} reading={health.loading} />}
        {conflict && <ConflictBanner sentence={conflict} onReload={() => { setConflict(null); refreshAll() }} reading={health.loading} />}

        {showJobs && (
          <section id={SECTION_ID.jobs} className={s.section} aria-label="Nightly jobs">
            <JobsSection
              answer={answer}
              error={health.error}
              reading={health.loading}
              narrow={narrow}
              now={now}
              runHeld={runHeld}
              writeHeld={writeHeld}
              busy={busy}
              onRetry={refreshAll}
              onRun={runJob}
              onDryRun={dryRun}
              onPipeline={() => setPipelineOpen(true)}
              windowHref={windowHref}
            />
            <RepairCards
              narrow={narrow}
              now={now}
              busy={busy}
              writeHeld={writeHeld}
              forecastHeld={forecastHeld}
              onRebuild={rebuild}
              onForecast={forecastNow}
              onBackfill={backfill}
              stockoutStatus={stockStatus.data}
              stockoutSummary={stockSummary.data}
              stockoutFailed={!!stockStatus.error || !!stockSummary.error}
            />
            {narrow && <Button touch variant="secondary" onClick={() => go('quality')}>Forecast quality</Button>}
          </section>
        )}

        {showQuality && (
          <section id={SECTION_ID.quality} className={s.section} aria-label="Forecast quality">
            {!narrow && <h2 className={s.sectionTitle}>Forecast quality</h2>}
            <QualitySection
              narrow={narrow}
              bias={{ data: bias.data, error: bias.error }}
              accuracy={{ data: accuracy.data, error: accuracy.error }}
              models={{ data: models.data, error: models.error }}
              seasonality={{ data: seasonality.data, error: seasonality.error }}
              windowHref={windowHref}
              writeHeld={writeHeld}
              busy={busy}
              onPromote={promote}
              onStopTest={stopTest}
              onSeed={seed}
              backtest={backtest}
              onBacktest={() => void runBacktest()}
            />
            {narrow && <Button touch variant="secondary" onClick={() => go('jobs')}>Nightly jobs</Button>}
          </section>
        )}

        {pipelineOpen && (
          <Modal
            open
            size="sm"
            onClose={() => setPipelineOpen(false)}
            title="Run the whole pipeline now?"
            subtitle="Rebuilds 365 days of sales, then the forecast, its accuracy and the ABC classes — about 8 minutes. Nothing is ordered; suggestions pick it up at the 04:30 run."
            footer={(
              <>
                <Button onClick={() => setPipelineOpen(false)}>Cancel</Button>
                <Button variant="primary" heldReason={writeHeld} onClick={pipeline}>Run the pipeline</Button>
              </>
            )}
          />
        )}
      </div>
    </ReplFrame>
  )
}
