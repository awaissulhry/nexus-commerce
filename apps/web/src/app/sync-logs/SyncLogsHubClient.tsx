'use client'

/**
 * L.2.0 — /sync-logs hub client.
 *
 * Five sections, top to bottom:
 *
 *   1. KPI strip — 24h sync success rate, 24h errors, queue depth,
 *      audit-log volume, healthy-cron count. Tone-coded so a glance
 *      shows "is anything red right now?".
 *
 *   2. Channel matrix — per ChannelConnection status pill (ok/warn/
 *      fail/inactive), last sync timestamp, 24h error count. Sourced
 *      from /api/dashboard/health.
 *
 *   3. Cron status panel — most-recent run per cron job (status,
 *      duration, summary, age). Stale-RUNNING jobs flagged in red.
 *      Sourced from /api/dashboard/cron-runs.
 *
 *   4. Recent activity — last 15 AuditLog entries (entity type +
 *      action + ID + relative time). Sourced from /api/audit-log/search.
 *
 *   5. Deep-link rail — buttons to /audit-log, /outbound,
 *      /dashboard/sync, /dashboard/health for the dedicated surfaces.
 *
 * Polling: every 30s, mirroring /dashboard/sync's H.13 cadence. Cache
 * headers on the backend keep this sub-cent.
 */

import { useCallback, useEffect, useState } from 'react'
import Link from '@/lib/workspaces/Link'
import {
  Activity,
  AlertCircle,
  Boxes,
  CheckCircle2,
  Clock,
  ExternalLink,
  History,
  Loader2,
  Play,
  RefreshCw,
  Radio,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
  Timer,
} from 'lucide-react'
import { cn } from '@/lib/utils'
import { useToast } from '@/components/ui/Toast'
import { Badge } from '@/components/ui/Badge'
import { Button } from '@/components/ui/Button'
import { EmptyState } from '@/components/ui/EmptyState'
import { getBackendUrl } from '@/lib/backend-url'
import { useTranslations } from '@/lib/i18n/use-translations'
import ListingHealthGrid from './_shared/ListingHealthGrid'
import InFlightSyncBar from './_shared/InFlightSyncBar'
import { CronStatusPill, cronKpiTone, incompleteCronCount } from './_shared/cronStatus'

const POLL_MS = 30_000

// ── Types mirroring backend payloads ─────────────────────────────────

export interface HealthRollup {
  generatedAt: string
  queue: {
    pending: number
    inFlight: number
    failed: number
    total: number
    oldestPending: {
      id: string
      createdAt: string
      targetChannel: string
      ageMs: number
    } | null
  }
  logs24h: {
    successful: number
    failed: number
    total: number
    errorRate: number
  }
  channels: Array<{
    id: string
    channel: string
    marketplace: string | null
    managedBy: string
    isActive: boolean
    displayName: string | null
    lastSyncStatus: string | null
    lastSyncAt: string | null
    lastSyncError: string | null
    errors24h: number
    status: 'ok' | 'warn' | 'fail' | 'inactive'
    /** The account needs a new sign-in: nothing goes out, no orders come in. */
    signInEnded?: boolean
  }>
  recentErrors: Array<{
    id: string
    kind: 'sync-error' | 'sync-log'
    when: string
    channel: string
    type: string
    message: string
    productId: string | null
    context: unknown
  }>
}

export interface CronRunsRollup {
  generatedAt: string
  latest: Array<{
    jobName: string
    startedAt: string
    finishedAt: string | null
    status: string
    errorMessage: string | null
    outputSummary: string | null
    triggeredBy: string
    durationMs: number | null
  }>
  staleRunning: Array<{
    id: string
    jobName: string
    startedAt: string
    triggeredBy: string
  }>
  recentFailures: Array<{
    id: string
    jobName: string
    startedAt: string
    finishedAt: string | null
    errorMessage: string | null
    triggeredBy: string
  }>
}

export interface AuditRollup {
  success: boolean
  items: Array<{
    id: string
    userId: string | null
    ip: string | null
    entityType: string
    entityId: string
    action: string
    createdAt: string
  }>
  nextCursor: string | null
  facets: {
    entityType: Array<{ value: string; count: number }>
    action: Array<{ value: string; count: number }>
  }
}

export interface ApiCallsRollup {
  generatedAt: string
  window: { since: string; until: string }
  stats: {
    total: number
    successful: number
    failed: number
    errorRate: number
    latencyP50Ms: number | null
    latencyP95Ms: number | null
    latencyP99Ms: number | null
  }
  byChannel: Array<{ channel: string; count: number }>
  byOperation: Array<{ operation: string; count: number }>
  errorsByType: Array<{ errorType: string; count: number }>
  statusCodes: Array<{ statusCode: number | null; count: number }>
  recent: Array<{
    id: string
    channel: string
    marketplace: string | null
    operation: string
    statusCode: number | null
    success: boolean
    latencyMs: number
    errorType: string | null
    errorMessage: string | null
    createdAt: string
    triggeredBy: string
  }>
}

export interface ErrorGroupsRollup {
  items: Array<{
    id: string
    channel: string
    operation: string
    count: number
    lastSeen: string
  }>
  nextCursor: string | null
  totals: Array<{ status: string; count: number }>
}

export interface AlertsRollup {
  items: Array<{
    id: string
    ruleId: string
    rule: { id: string; name: string; metric: string }
    value: number
    status: 'TRIGGERED' | 'ACKNOWLEDGED' | 'RESOLVED'
    triggeredAt: string
  }>
}

interface CircuitState {
  /** Worst state any process holds; 'unknown' when the rest are closed but a process is not reporting. */
  state: 'closed' | 'open' | 'half-open' | 'unknown'
  failureCount: number
  openedAt: string | null
  lastError: string | null
  keyCount: number
  complete?: boolean
  unknown?: Array<{ owner: string; reason: string }>
}

interface CircuitBreakersPayload {
  AMAZON: CircuitState
  EBAY: CircuitState
  SHOPIFY: CircuitState
}

interface InitialPayload {
  health: HealthRollup | null
  crons: CronRunsRollup | null
  audit: AuditRollup | null
  apiCalls: ApiCallsRollup | null
  errorGroups: ErrorGroupsRollup | null
  alerts: AlertsRollup | null
}

// ── Helpers ──────────────────────────────────────────────────────────

function fmtMs(ms: number): string {
  if (ms < 1000) return `${ms}ms`
  if (ms < 60_000) return `${Math.floor(ms / 1000)}s`
  if (ms < 3_600_000) return `${Math.floor(ms / 60_000)}m`
  if (ms < 86_400_000) return `${Math.floor(ms / 3_600_000)}h`
  return `${Math.floor(ms / 86_400_000)}d`
}

function fmtRelative(iso: string): string {
  return fmtMs(Date.now() - new Date(iso).getTime()) + ' ago'
}

const STATUS_TONE: Record<
  HealthRollup['channels'][number]['status'],
  { dot: string; text: string }
> = {
  ok: { dot: 'bg-emerald-500', text: 'text-emerald-700 dark:text-emerald-400' },
  warn: { dot: 'bg-amber-500', text: 'text-amber-700 dark:text-amber-400' },
  fail: { dot: 'bg-rose-500', text: 'text-rose-700 dark:text-rose-400' },
  inactive: { dot: 'bg-slate-300', text: 'text-slate-500 dark:text-slate-500' },
}

const ACTION_VARIANT: Record<
  string,
  'success' | 'warning' | 'danger' | 'info' | 'default'
> = {
  create: 'success',
  update: 'info',
  delete: 'danger',
  submit: 'warning',
  replicate: 'info',
}

// ── Client ───────────────────────────────────────────────────────────

export default function SyncLogsHubClient({
  initial,
}: {
  initial: InitialPayload
}) {
  const [health, setHealth] = useState<HealthRollup | null>(initial.health)
  const [crons, setCrons] = useState<CronRunsRollup | null>(initial.crons)
  const [audit, setAudit] = useState<AuditRollup | null>(initial.audit)
  const [circuits, setCircuits] = useState<CircuitBreakersPayload | null>(null)
  const [resettingCircuit, setResettingCircuit] = useState<string | null>(null)
  const [apiCalls, setApiCalls] = useState<ApiCallsRollup | null>(
    initial.apiCalls,
  )
  const [errorGroups, setErrorGroups] = useState<ErrorGroupsRollup | null>(
    initial.errorGroups,
  )
  const [alerts, setAlerts] = useState<AlertsRollup | null>(initial.alerts)
  const [refreshing, setRefreshing] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [triggeringJob, setTriggeringJob] = useState<string | null>(null)
  const [knownCrons, setKnownCrons] = useState<Set<string>>(new Set())
  const { toast } = useToast()
  const { t } = useTranslations()

  // Circuits live in each process (API, worker, scheduler); after a reset, show what they now report.
  const reloadCircuits = useCallback(async () => {
    try {
      const res = await fetch(`${getBackendUrl()}/api/dashboard/circuit-breakers`, { cache: 'no-store' })
      if (res.ok) setCircuits(await res.json())
    } catch {
      // keep the last answer; the next refresh retries
    }
  }, [])

  const refresh = useCallback(async () => {
    setRefreshing(true)
    setError(null)
    try {
      const backend = getBackendUrl()
      const since = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString()
      const [hRes, cRes, aRes, apiRes, egRes, alRes, cbRes] = await Promise.all([
        fetch(`${backend}/api/dashboard/health`, { cache: 'no-store' }),
        fetch(`${backend}/api/dashboard/cron-runs`, { cache: 'no-store' }),
        fetch(
          `${backend}/api/audit-log/search?limit=15&since=${encodeURIComponent(since)}`,
          { cache: 'no-store' },
        ),
        fetch(
          `${backend}/api/sync-logs/api-calls?since=${encodeURIComponent(since)}`,
          { cache: 'no-store' },
        ),
        fetch(
          `${backend}/api/sync-logs/error-groups?status=ACTIVE&limit=1`,
          { cache: 'no-store' },
        ),
        fetch(
          `${backend}/api/sync-logs/alerts/events?status=TRIGGERED&limit=10`,
          { cache: 'no-store' },
        ),
        fetch(`${backend}/api/dashboard/circuit-breakers`, { cache: 'no-store' }),
      ])
      if (hRes.ok) setHealth(await hRes.json())
      if (cRes.ok) setCrons(await cRes.json())
      if (aRes.ok) setAudit(await aRes.json())
      if (apiRes.ok) setApiCalls(await apiRes.json())
      if (egRes.ok) setErrorGroups(await egRes.json())
      if (alRes.ok) setAlerts(await alRes.json())
      if (cbRes.ok) setCircuits(await cbRes.json())
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setRefreshing(false)
    }
  }, [])

  // L.14.0 — fetch the cron registry once so the Trigger button only
  // shows for jobs the backend can actually invoke (jobs that aren't
  // in the registry, e.g. wizard-cleanup with its 4-step pipeline,
  // hide the button rather than 404 on click).
  useEffect(() => {
    const ctrl = new AbortController()
    fetch(`${getBackendUrl()}/api/sync-logs/cron/registry`, {
      signal: ctrl.signal,
      cache: 'no-store',
    })
      .then((r) => (r.ok ? r.json() : null))
      .then((j: { jobs: string[] } | null) => {
        if (j) setKnownCrons(new Set(j.jobs))
      })
      .catch(() => {})
    return () => ctrl.abort()
  }, [])

  const triggerCron = useCallback(
    async (jobName: string) => {
      setTriggeringJob(jobName)
      try {
        const res = await fetch(
          `${getBackendUrl()}/api/sync-logs/cron/${encodeURIComponent(jobName)}/trigger`,
          { method: 'POST' },
        )
        if (!res.ok) {
          const body = await res.json().catch(() => ({}))
          throw new Error(body.error ?? `HTTP ${res.status}`)
        }
        toast.success(t('syncLogs.hub.cron.triggered', { jobName }))
        // Wait a tick then refresh so the operator sees status='RUNNING'.
        setTimeout(() => void refresh(), 500)
      } catch (e) {
        toast.error(e instanceof Error ? e.message : String(e))
      } finally {
        setTriggeringJob(null)
      }
    },
    [refresh, toast, t],
  )

  useEffect(() => {
    const id = setInterval(() => void refresh(), POLL_MS)
    return () => clearInterval(id)
  }, [refresh])

  const errorRatePct = health ? health.logs24h.errorRate * 100 : 0
  const cronJobs = crons?.latest ?? []
  const cronHealthy = cronJobs.filter((j) => j.status === 'SUCCESS').length
  const cronUnhealthy = cronJobs.filter((j) => j.status === 'FAILED').length
  const cronStale = crons?.staleRunning.length ?? 0
  const cronIncomplete = incompleteCronCount(cronJobs)

  const apiStats = apiCalls?.stats
  const apiErrorRatePct = apiStats ? apiStats.errorRate * 100 : 0

  const hasNoData = !health && !crons && !audit && !apiCalls

  return (
    <div className="space-y-5">
      {/* Header bar with refresh + deep-links */}
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <div className="flex items-center gap-2 flex-wrap">
          <Link href="/audit-log">
            <Button variant="secondary" size="sm">
              <History className="w-3.5 h-3.5" />
              {t('syncLogs.hub.deepLink.auditLog')}
            </Button>
          </Link>
          <Link href="/sync-logs/outbound-queue">
            <Button variant="secondary" size="sm">
              <Boxes className="w-3.5 h-3.5" />
              {t('syncLogs.hub.deepLink.outboundQueue')}
            </Button>
          </Link>
          <Link href="/sync-logs/errors">
            <Button variant="secondary" size="sm">
              <AlertCircle className="w-3.5 h-3.5" />
              {t('syncLogs.hub.deepLink.errorGroups')}
            </Button>
          </Link>
          <Link href="/sync-logs/webhooks">
            <Button variant="secondary" size="sm">
              <History className="w-3.5 h-3.5" />
              {t('syncLogs.hub.deepLink.webhooks')}
            </Button>
          </Link>
          {/* RT.19 — live SSE tail. Operator can watch every event
              flow in real-time, filter by type, copy JSON. The
              "tail -f" of the sync pipeline. */}
          <Link href="/sync-logs/live">
            <Button variant="secondary" size="sm">
              <Radio className="w-3.5 h-3.5" />
              Live activity
            </Button>
          </Link>
          <Link href="/sync-logs/alerts">
            <Button variant="secondary" size="sm">
              <AlertCircle className="w-3.5 h-3.5" />
              {t('syncLogs.hub.deepLink.alerts')}
            </Button>
          </Link>
          <Link href="/dashboard/health">
            <Button variant="secondary" size="sm">
              <Activity className="w-3.5 h-3.5" />
              {t('syncLogs.hub.deepLink.syncHealthDetail')}
            </Button>
          </Link>
        </div>
        <Button
          variant="secondary"
          size="sm"
          onClick={() => void refresh()}
          disabled={refreshing}
        >
          {refreshing ? (
            <Loader2 className="w-3.5 h-3.5 animate-spin" />
          ) : (
            <RefreshCw className="w-3.5 h-3.5" />
          )}
          {t('syncLogs.hub.refresh')}
        </Button>
      </div>

      {error && (
        <div className="border border-rose-200 dark:border-rose-900 bg-rose-50 dark:bg-rose-950/40 rounded-md px-3 py-2 text-base text-rose-800 dark:text-rose-300 flex items-center gap-2">
          <AlertCircle className="w-3.5 h-3.5" />
          {error}
        </div>
      )}

      {/* PIM E.2 — in-flight sync activity (auto-hides when idle). */}
      <InFlightSyncBar />

      {/* PIM E.1 — Listing health rollup per (channel × marketplace). */}
      <ListingHealthGrid refreshKey={refreshing ? 1 : 0} />

      {hasNoData ? (
        <EmptyState
          icon={Activity}
          title={t('syncLogs.hub.empty.title')}
          description={t('syncLogs.hub.empty.description')}
        />
      ) : (
        <>
          {/* ── KPI strip ───────────────────────────────────────── */}
          {/* Reads OutboundApiCallLog (apiStats) — populated once L.3.2/L.3.3
              instrumentation reaches production. Falls back to SyncLog-based
              health.logs24h until then. */}
          <section
            className={`border rounded-md px-4 py-3 grid grid-cols-2 md:grid-cols-5 gap-3 ${
              apiErrorRatePct >= 5 || errorRatePct >= 5
                ? 'border-rose-200 dark:border-rose-900 bg-rose-50/40 dark:bg-rose-950/40'
                : apiErrorRatePct >= 1 || errorRatePct >= 1
                  ? 'border-amber-200 dark:border-amber-900 bg-amber-50/40 dark:bg-amber-950/40'
                  : 'border-emerald-200 dark:border-emerald-900 bg-emerald-50/40 dark:bg-emerald-950/40'
            }`}
          >
            <Kpi
              label={t('syncLogs.hub.kpi.apiCalls')}
              value={apiStats?.total ?? health?.logs24h.total ?? 0}
              tone="default"
            />
            <Kpi
              label={t('syncLogs.hub.kpi.errors')}
              value={apiStats?.failed ?? health?.logs24h.failed ?? 0}
              tone={
                (apiStats?.failed ?? health?.logs24h.failed ?? 0) === 0
                  ? 'good'
                  : 'bad'
              }
            />
            <Kpi
              label={t('syncLogs.hub.kpi.latencyP95')}
              value={
                apiStats?.latencyP95Ms !== null &&
                apiStats?.latencyP95Ms !== undefined
                  ? `${apiStats.latencyP95Ms}ms`
                  : '—'
              }
              hint={
                apiStats?.latencyP99Ms !== null &&
                apiStats?.latencyP99Ms !== undefined
                  ? t('syncLogs.hub.kpi.latency.p99', { n: apiStats.latencyP99Ms })
                  : undefined
              }
              tone={
                apiStats?.latencyP95Ms == null
                  ? 'default'
                  : apiStats.latencyP95Ms > 5000
                    ? 'bad'
                    : apiStats.latencyP95Ms > 2000
                      ? 'warn'
                      : 'good'
              }
            />
            <Kpi
              label={t('syncLogs.hub.kpi.queueDepth')}
              value={health?.queue.total ?? 0}
              hint={
                health?.queue.failed
                  ? t('syncLogs.hub.kpi.queue.failed', { n: health.queue.failed })
                  : health?.queue.pending
                    ? t('syncLogs.hub.kpi.queue.pending', { n: health.queue.pending })
                    : undefined
              }
              tone={
                (health?.queue.failed ?? 0) > 0
                  ? 'bad'
                  : (health?.queue.pending ?? 0) > 0
                    ? 'warn'
                    : 'good'
              }
            />
            <Kpi
              label={t('syncLogs.hub.kpi.cronJobs')}
              value={cronJobs.length}
              hint={
                cronStale > 0
                  ? t('syncLogs.hub.kpi.cron.stuck', { n: cronStale })
                  : cronUnhealthy > 0
                    ? t('syncLogs.hub.kpi.cron.failed', { n: cronUnhealthy })
                    : cronIncomplete > 0
                      ? t('syncLogs.hub.kpi.cron.incomplete', { n: cronIncomplete })
                      : t('syncLogs.hub.kpi.cron.healthy', { n: cronHealthy })
              }
              tone={cronKpiTone(cronJobs, cronStale)}
            />
          </section>

          {/* P3.3 — Circuit breaker state row */}
          {circuits && (
            <CircuitBreakerRow
              circuits={circuits}
              resetting={resettingCircuit}
              onReset={async (channel) => {
                setResettingCircuit(channel)
                try {
                  // No optimistic "closed": the worker and the scheduler apply a reset on their next
                  // heartbeat, so the row shows what every process reports afterwards.
                  await fetch(
                    `${getBackendUrl()}/api/dashboard/circuit-breakers/${channel}/reset`,
                    { method: 'POST' },
                  )
                  await reloadCircuits()
                } finally {
                  setResettingCircuit(null)
                }
              }}
            />
          )}

          {/* L.16.2 — firing alerts banner. Pulses while there's an
              unresolved triggered event. Distinct from the error-group
              banner: an alert can fire for non-error metrics too
              (latency p95, queue depth, stale crons). */}
          {alerts && alerts.items.length > 0 && (
            <Link
              href="/sync-logs/alerts"
              className="block border border-rose-300 dark:border-rose-800 bg-rose-100 dark:bg-rose-950/60 rounded-md px-4 py-2 hover:bg-rose-200 dark:hover:bg-rose-950 transition-colors"
            >
              <div className="flex items-center gap-3">
                <span className="relative flex h-3 w-3 flex-shrink-0">
                  <span className="absolute inline-flex h-full w-full rounded-full bg-rose-400 opacity-75 animate-ping"></span>
                  <span className="relative inline-flex rounded-full h-3 w-3 bg-rose-600"></span>
                </span>
                <div className="flex-1 min-w-0">
                  <div className="text-base font-semibold text-rose-900 dark:text-rose-100">
                    {alerts.items.length === 1
                      ? t('syncLogs.hub.alertsBanner.firing.singular', { n: alerts.items.length })
                      : t('syncLogs.hub.alertsBanner.firing.plural', { n: alerts.items.length })}
                  </div>
                  <div className="text-xs text-rose-800 dark:text-rose-300 mt-0.5 truncate font-mono">
                    {alerts.items
                      .slice(0, 3)
                      .map((a) => a.rule.name)
                      .join(' · ')}
                    {alerts.items.length > 3 &&
                      t('syncLogs.hub.alertsBanner.more', { n: alerts.items.length - 3 })}
                  </div>
                </div>
                <ExternalLink className="w-3.5 h-3.5 text-rose-700 dark:text-rose-300 flex-shrink-0" />
              </div>
            </Link>
          )}

          {/* L.13.1 — active error-group banner. Distinct from "24h errors"
              (which counts occurrences) — this is the count of unique
              error CLASSES the operator hasn't yet acknowledged. */}
          {errorGroups &&
            (() => {
              const activeCount =
                errorGroups.totals.find((t) => t.status === 'ACTIVE')?.count ??
                0
              if (activeCount === 0) return null
              return (
                <Link
                  href="/sync-logs/errors"
                  className="block border border-rose-200 dark:border-rose-900 bg-rose-50 dark:bg-rose-950/40 rounded-md px-4 py-2 hover:bg-rose-100 dark:hover:bg-rose-950/60 transition-colors"
                >
                  <div className="flex items-center gap-3">
                    <AlertCircle className="w-4 h-4 text-rose-600 dark:text-rose-400 flex-shrink-0" />
                    <div className="flex-1 min-w-0">
                      <div className="text-base font-semibold text-rose-900 dark:text-rose-200">
                        {activeCount === 1
                          ? t('syncLogs.hub.errorBanner.singular', { n: activeCount })
                          : t('syncLogs.hub.errorBanner.plural', { n: activeCount })}
                      </div>
                      <div className="text-xs text-rose-700 dark:text-rose-400 mt-0.5">
                        {t('syncLogs.hub.errorBanner.description')}
                      </div>
                    </div>
                    <ExternalLink className="w-3.5 h-3.5 text-rose-600 dark:text-rose-400 flex-shrink-0" />
                  </div>
                </Link>
              )
            })()}

          {/* ── Two-column body: channels + crons ────────────────── */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <section className="border border-default dark:border-slate-800 rounded-md bg-white dark:bg-slate-900">
              <header className="px-3 py-2 border-b border-subtle dark:border-slate-800 flex items-center justify-between">
                <h2 className="text-sm font-semibold text-slate-700 dark:text-slate-300 uppercase tracking-wider inline-flex items-center gap-1.5">
                  <Activity className="w-3 h-3" /> {t('syncLogs.hub.section.channels')}
                </h2>
                <Link
                  href="/dashboard/health"
                  className="text-xs text-slate-500 dark:text-slate-500 hover:text-slate-900 dark:hover:text-slate-100 inline-flex items-center gap-1"
                >
                  {t('syncLogs.hub.section.detail')} <ExternalLink className="w-3 h-3" />
                </Link>
              </header>
              {!health || health.channels.length === 0 ? (
                <div className="p-4 text-base text-tertiary dark:text-slate-500 italic text-center">
                  {t('syncLogs.hub.empty.channels')}
                </div>
              ) : (
                <ul className="divide-y divide-slate-100 dark:divide-slate-800">
                  {health.channels.map((c) => {
                    const tone = STATUS_TONE[c.status]
                    // L.14.1 — clicking the row drills into the API
                    // calls list scoped to this channel. Channel
                    // identifier matches the value recorded by
                    // recordApiCall (uppercase enum name).
                    return (
                      <li key={c.id}>
                        <Link
                          href={`/sync-logs/api-calls?channel=${encodeURIComponent(c.channel)}`}
                          className="px-3 py-2 flex items-center gap-3 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors"
                        >
                        <span
                          className={`w-2 h-2 rounded-full flex-shrink-0 ${tone.dot}`}
                          aria-hidden
                        />
                        <div className="min-w-0 flex-1">
                          <div className="text-base font-medium text-slate-900 dark:text-slate-100 truncate">
                            {c.channel}
                            {c.marketplace ? ` · ${c.marketplace}` : ''}
                            {c.displayName && (
                              <span className="ml-2 text-xs text-slate-500 dark:text-slate-500 font-normal">
                                {c.displayName}
                              </span>
                            )}
                          </div>
                          <div className="text-xs text-slate-500 dark:text-slate-500 mt-0.5 flex items-center gap-2 flex-wrap">
                            <span className={tone.text}>
                              {c.signInEnded ? t('syncLogs.hub.row.signInEnded') : c.status.toUpperCase()}
                            </span>
                            {c.lastSyncAt && (
                              <>
                                <span className="text-slate-300">·</span>
                                <span>
                                  {t('syncLogs.hub.row.lastSync', { when: fmtRelative(c.lastSyncAt) })}
                                </span>
                              </>
                            )}
                            {c.errors24h > 0 && (
                              <>
                                <span className="text-slate-300">·</span>
                                <span className="text-rose-700 dark:text-rose-400">
                                  {c.errors24h === 1
                                    ? t('syncLogs.hub.row.errors24hSingular', { n: c.errors24h })
                                    : t('syncLogs.hub.row.errors24hPlural', { n: c.errors24h })}
                                </span>
                              </>
                            )}
                          </div>
                          {c.lastSyncError && (
                            <div
                              className="text-xs text-rose-700 dark:text-rose-400 mt-0.5 truncate"
                              title={c.lastSyncError}
                            >
                              {c.lastSyncError}
                            </div>
                          )}
                        </div>
                        <ExternalLink
                          className="w-3 h-3 text-slate-300 dark:text-slate-600 flex-shrink-0"
                          aria-hidden
                        />
                        </Link>
                      </li>
                    )
                  })}
                </ul>
              )}
            </section>

            <section className="border border-default dark:border-slate-800 rounded-md bg-white dark:bg-slate-900">
              <header className="px-3 py-2 border-b border-subtle dark:border-slate-800 flex items-center justify-between">
                <h2 className="text-sm font-semibold text-slate-700 dark:text-slate-300 uppercase tracking-wider inline-flex items-center gap-1.5">
                  <Timer className="w-3 h-3" /> {t('syncLogs.hub.section.crons')}
                </h2>
                <span className="text-xs text-slate-500 dark:text-slate-500">
                  {t('syncLogs.hub.section.cronCount', { n: cronJobs.length })}
                  {cronStale > 0 && (
                    <span className="ml-2 text-rose-700 dark:text-rose-400 font-medium">
                      {t('syncLogs.hub.section.cronStuck', { n: cronStale })}
                    </span>
                  )}
                </span>
              </header>
              {cronJobs.length === 0 ? (
                <div className="p-4 text-base text-tertiary dark:text-slate-500 italic text-center">
                  {t('syncLogs.hub.empty.crons')}
                </div>
              ) : (
                <ul className="divide-y divide-slate-100 dark:divide-slate-800 max-h-[420px] overflow-y-auto">
                  {cronJobs.map((j) => (
                    <li
                      key={j.jobName}
                      className="px-3 py-2 flex items-center gap-3"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="text-base font-mono text-slate-900 dark:text-slate-100 truncate">
                            {j.jobName}
                          </span>
                          <CronStatusPill status={j.status} />
                          {j.triggeredBy === 'manual' && (
                            <Badge variant="info" size="sm">
                              {t('syncLogs.hub.cron.manual')}
                            </Badge>
                          )}
                        </div>
                        <div className="text-xs text-slate-500 dark:text-slate-500 mt-0.5 flex items-center gap-2 flex-wrap">
                          <span>{fmtRelative(j.startedAt)}</span>
                          {j.durationMs !== null && (
                            <>
                              <span className="text-slate-300">·</span>
                              <span>
                                <Clock className="inline w-3 h-3 mr-0.5" />
                                {fmtMs(j.durationMs)}
                              </span>
                            </>
                          )}
                        </div>
                        {/* PARTIAL / NOT_CONFIGURED (P1.8 contract run) completed without proving everything:
                            a warning pill above, and their summary says what is missing — whole, on hover. */}
                        {j.outputSummary && (j.status === 'SUCCESS' || j.status === 'PARTIAL' || j.status === 'NOT_CONFIGURED') && (
                          <div className="text-xs text-slate-500 dark:text-slate-500 mt-0.5 truncate font-mono" title={j.outputSummary}>
                            {j.outputSummary}
                          </div>
                        )}
                        {j.errorMessage && (
                          <div
                            className="text-xs text-rose-700 dark:text-rose-400 mt-0.5 truncate"
                            title={j.errorMessage}
                          >
                            {j.errorMessage}
                          </div>
                        )}
                      </div>
                      {/* L.14.0 — manual trigger button. Hidden if
                          the registry doesn't expose this job. */}
                      {knownCrons.has(j.jobName) && (
                        <button
                          type="button"
                          onClick={() => void triggerCron(j.jobName)}
                          disabled={
                            triggeringJob === j.jobName || j.status === 'RUNNING'
                          }
                          title={
                            j.status === 'RUNNING'
                              ? t('syncLogs.hub.cron.alreadyRunning')
                              : t('syncLogs.hub.cron.triggerNow')
                          }
                          className="flex-shrink-0 h-6 px-2 text-xs font-medium rounded border border-default dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 hover:border-slate-300 dark:hover:border-slate-600 hover:bg-slate-50 dark:hover:bg-slate-800 inline-flex items-center gap-1 disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
                        >
                          {triggeringJob === j.jobName ? (
                            <Loader2 className="w-3 h-3 animate-spin" />
                          ) : (
                            <Play className="w-3 h-3" />
                          )}
                          {t('syncLogs.hub.cron.run')}
                        </button>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </div>

          {/* ── API calls ─────────────────────────────────────────── */}
          {apiCalls && apiCalls.stats.total > 0 && (
            <section className="border border-default dark:border-slate-800 rounded-md bg-white dark:bg-slate-900">
              <header className="px-3 py-2 border-b border-subtle dark:border-slate-800 flex items-center justify-between gap-2 flex-wrap">
                <h2 className="text-sm font-semibold text-slate-700 dark:text-slate-300 uppercase tracking-wider inline-flex items-center gap-1.5">
                  <Activity className="w-3 h-3" /> {t('syncLogs.hub.section.apiCalls')}
                </h2>
                <div className="flex items-center gap-3 text-xs text-slate-500 dark:text-slate-500">
                  <span>
                    {t('syncLogs.hub.row.totalLine', {
                      total: apiCalls.stats.total.toLocaleString(),
                      failed: apiCalls.stats.failed.toLocaleString(),
                      rate: (apiCalls.stats.errorRate * 100).toFixed(2),
                    })}
                  </span>
                  <Link
                    href="/sync-logs/api-calls"
                    className="text-slate-500 dark:text-slate-500 hover:text-slate-900 dark:hover:text-slate-100 inline-flex items-center gap-1"
                  >
                    {t('syncLogs.hub.section.drillDown')} <ExternalLink className="w-3 h-3" />
                  </Link>
                </div>
              </header>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-0 divide-x divide-slate-100 dark:divide-slate-800 border-b border-subtle dark:border-slate-800">
                {/* By channel */}
                <div className="px-3 py-2">
                  <div className="text-xs text-slate-500 dark:text-slate-500 uppercase tracking-wider mb-1.5">
                    {t('syncLogs.hub.section.byChannel')}
                  </div>
                  {apiCalls.byChannel.length === 0 ? (
                    <div className="text-sm text-tertiary dark:text-slate-500 italic">{t('syncLogs.hub.section.none')}</div>
                  ) : (
                    <ul className="space-y-1">
                      {apiCalls.byChannel.map((c) => (
                        <li key={c.channel}>
                          <Link
                            href={`/sync-logs/api-calls?channel=${encodeURIComponent(c.channel)}`}
                            className="text-sm flex justify-between hover:bg-slate-50 dark:hover:bg-slate-800 -mx-1 px-1 rounded transition-colors"
                          >
                            <span className="font-medium text-slate-700 dark:text-slate-300">
                              {c.channel}
                            </span>
                            <span className="font-mono text-slate-500 dark:text-slate-500">
                              {c.count.toLocaleString()}
                            </span>
                          </Link>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>

                {/* By operation (top 5) */}
                <div className="px-3 py-2">
                  <div className="text-xs text-slate-500 dark:text-slate-500 uppercase tracking-wider mb-1.5">
                    {t('syncLogs.hub.section.topOperations')}
                  </div>
                  {apiCalls.byOperation.length === 0 ? (
                    <div className="text-sm text-tertiary dark:text-slate-500 italic">{t('syncLogs.hub.section.none')}</div>
                  ) : (
                    <ul className="space-y-1">
                      {apiCalls.byOperation.slice(0, 5).map((o) => (
                        <li key={o.operation}>
                          <Link
                            href={`/sync-logs/api-calls?operation=${encodeURIComponent(o.operation)}`}
                            className="text-sm flex justify-between gap-2 hover:bg-slate-50 dark:hover:bg-slate-800 -mx-1 px-1 rounded transition-colors"
                          >
                            <span className="font-mono text-slate-700 dark:text-slate-300 truncate">
                              {o.operation}
                            </span>
                            <span className="font-mono text-slate-500 dark:text-slate-500 whitespace-nowrap">
                              {o.count.toLocaleString()}
                            </span>
                          </Link>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>

                {/* Errors by type */}
                <div className="px-3 py-2">
                  <div className="text-xs text-slate-500 dark:text-slate-500 uppercase tracking-wider mb-1.5">
                    {t('syncLogs.hub.section.errorsByType')}
                  </div>
                  {apiCalls.errorsByType.length === 0 ? (
                    <div className="text-sm text-tertiary dark:text-slate-500 italic">
                      <CheckCircle2 className="inline w-3 h-3 text-emerald-500 mr-1" />
                      {t('syncLogs.hub.section.noFailures')}
                    </div>
                  ) : (
                    <ul className="space-y-1">
                      {apiCalls.errorsByType.map((e) => (
                        <li
                          key={e.errorType}
                          className="text-sm flex justify-between"
                        >
                          <Badge
                            variant={
                              e.errorType === 'AUTHENTICATION'
                                ? 'danger'
                                : e.errorType === 'RATE_LIMIT'
                                  ? 'warning'
                                  : e.errorType === 'SERVER'
                                    ? 'danger'
                                    : 'default'
                            }
                            size="sm"
                          >
                            {e.errorType}
                          </Badge>
                          <span className="font-mono text-rose-700 dark:text-rose-400">
                            {e.count.toLocaleString()}
                          </span>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </div>

              {/* Recent calls */}
              {apiCalls.recent.length > 0 && (
                <ul className="divide-y divide-slate-100 dark:divide-slate-800 max-h-[360px] overflow-y-auto">
                  {apiCalls.recent.map((c) => (
                    <li
                      key={c.id}
                      className="px-3 py-1.5 flex items-center gap-3 text-sm"
                    >
                      <span
                        className={`w-1.5 h-1.5 rounded-full flex-shrink-0 ${
                          c.success ? 'bg-emerald-500' : 'bg-rose-500'
                        }`}
                        aria-hidden
                      />
                      <span className="text-xs text-slate-500 dark:text-slate-500 w-16 flex-shrink-0">
                        {fmtRelative(c.createdAt)}
                      </span>
                      <span className="font-semibold text-slate-700 dark:text-slate-300 w-16 flex-shrink-0">
                        {c.channel}
                      </span>
                      <span className="font-mono text-slate-700 dark:text-slate-300 w-48 flex-shrink-0 truncate">
                        {c.operation}
                      </span>
                      <span className="font-mono text-xs text-slate-500 dark:text-slate-500 w-12 flex-shrink-0">
                        {c.statusCode ?? '—'}
                      </span>
                      <span className="font-mono text-xs text-slate-500 dark:text-slate-500 w-14 flex-shrink-0 text-right">
                        {c.latencyMs}ms
                      </span>
                      {c.errorMessage && (
                        <span
                          className="text-xs text-rose-700 dark:text-rose-400 truncate flex-1"
                          title={c.errorMessage}
                        >
                          {c.errorMessage}
                        </span>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </section>
          )}

          {/* ── Recent activity ──────────────────────────────────── */}
          <section className="border border-default dark:border-slate-800 rounded-md bg-white dark:bg-slate-900">
            <header className="px-3 py-2 border-b border-subtle dark:border-slate-800 flex items-center justify-between">
              <h2 className="text-sm font-semibold text-slate-700 dark:text-slate-300 uppercase tracking-wider inline-flex items-center gap-1.5">
                <History className="w-3 h-3" /> {t('syncLogs.hub.section.recentActivity')}
              </h2>
              <Link
                href="/audit-log"
                className="text-xs text-slate-500 dark:text-slate-500 hover:text-slate-900 dark:hover:text-slate-100 inline-flex items-center gap-1"
              >
                {t('syncLogs.hub.section.fullAuditLog')} <ExternalLink className="w-3 h-3" />
              </Link>
            </header>
            {!audit || audit.items.length === 0 ? (
              <div className="p-6 text-center text-base text-slate-500 dark:text-slate-500">
                <CheckCircle2 className="w-5 h-5 mx-auto text-emerald-500 mb-1.5" />
                {t('syncLogs.hub.empty.audit')}
              </div>
            ) : (
              <ul className="divide-y divide-slate-100 dark:divide-slate-800">
                {audit.items.slice(0, 15).map((e) => (
                  <li
                    key={e.id}
                    className="px-3 py-2 flex items-center gap-3"
                  >
                    <Badge
                      variant={ACTION_VARIANT[e.action] ?? 'default'}
                      size="sm"
                    >
                      {e.action}
                    </Badge>
                    <span className="text-base font-medium text-slate-900 dark:text-slate-100">
                      {e.entityType}
                    </span>
                    <span className="font-mono text-sm text-slate-500 dark:text-slate-500 truncate">
                      {e.entityId.slice(0, 16)}
                      {e.entityId.length > 16 && '…'}
                    </span>
                    <span className="ml-auto text-xs text-slate-500 dark:text-slate-500 whitespace-nowrap">
                      {fmtRelative(e.createdAt)}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </section>

          {/* ── Recent errors (sync layer) ───────────────────────── */}
          {health && health.recentErrors.length > 0 && (
            <section className="border border-rose-200 dark:border-rose-900 rounded-md bg-white dark:bg-slate-900">
              <header className="px-3 py-2 border-b border-rose-100 dark:border-rose-900 flex items-center justify-between">
                <h2 className="text-sm font-semibold text-rose-700 dark:text-rose-400 uppercase tracking-wider inline-flex items-center gap-1.5">
                  <AlertCircle className="w-3 h-3" /> {t('syncLogs.hub.section.recentErrors')}
                </h2>
                <span className="text-xs text-slate-500 dark:text-slate-500">
                  {t('syncLogs.hub.section.shown', { n: health.recentErrors.length })}
                </span>
              </header>
              <ul className="divide-y divide-slate-100 dark:divide-slate-800">
                {health.recentErrors.slice(0, 10).map((e) => (
                  <li
                    key={e.id}
                    className="px-3 py-2 flex items-center gap-3"
                  >
                    <span className="text-xs text-slate-500 dark:text-slate-500 w-16 flex-shrink-0">
                      {fmtRelative(e.when)}
                    </span>
                    <span className="text-sm font-semibold text-slate-700 dark:text-slate-300 w-20 flex-shrink-0">
                      {e.channel}
                    </span>
                    <span className="text-xs text-slate-500 dark:text-slate-500 font-mono w-32 flex-shrink-0 truncate">
                      {e.type}
                    </span>
                    <span
                      className="text-sm text-slate-700 dark:text-slate-300 truncate flex-1"
                      title={e.message}
                    >
                      {e.message}
                    </span>
                  </li>
                ))}
              </ul>
            </section>
          )}

          <div className="text-xs text-slate-500 dark:text-slate-500 text-center pt-2">
            {t('syncLogs.hub.footer.generated', {
              time: health?.generatedAt
                ? new Date(health.generatedAt).toLocaleTimeString()
                : '—',
            })}
          </div>
        </>
      )}
    </div>
  )
}

// ── Small KPI tile ───────────────────────────────────────────────────

function Kpi({
  label,
  value,
  hint,
  tone = 'default',
}: {
  label: string
  value: string | number
  hint?: string
  tone?: 'good' | 'warn' | 'bad' | 'default'
}) {
  const valueClass =
    tone === 'good'
      ? 'text-emerald-700 dark:text-emerald-400'
      : tone === 'warn'
        ? 'text-amber-700 dark:text-amber-400'
        : tone === 'bad'
          ? 'text-rose-700 dark:text-rose-400'
          : 'text-slate-900 dark:text-slate-100'
  return (
    <div>
      <div className="text-xs text-slate-500 dark:text-slate-500 uppercase tracking-wider">
        {label}
      </div>
      <div className={`text-[20px] font-semibold tabular-nums ${valueClass}`}>
        {typeof value === 'number' ? value.toLocaleString() : value}
      </div>
      {hint && <div className="text-xs text-slate-500 dark:text-slate-500 mt-0.5">{hint}</div>}
    </div>
  )
}

// ── P3.3 — Circuit breaker row ────────────────────────────────────────

function fmtRelativeShort(iso: string | null): string {
  if (!iso) return ''
  const diff = Date.now() - new Date(iso).getTime()
  if (diff < 60_000) return `${Math.floor(diff / 1000)}s ago`
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)}m ago`
  return `${Math.floor(diff / 3_600_000)}h ago`
}

function CircuitBreakerRow({
  circuits,
  resetting,
  onReset,
}: {
  circuits: CircuitBreakersPayload
  resetting: string | null
  onReset: (channel: string) => Promise<void>
}) {
  const channels = ['AMAZON', 'EBAY', 'SHOPIFY'] as const
  const anyOpen = channels.some((ch) => circuits[ch].state !== 'closed')

  return (
    <section className={cn(
      'rounded-md border px-4 py-3',
      anyOpen
        ? 'border-amber-200 dark:border-amber-800 bg-amber-50/60 dark:bg-amber-950/20'
        : 'border-default dark:border-slate-700 bg-white dark:bg-slate-900',
    )}>
      <div className="flex items-center gap-2 mb-2.5">
        {anyOpen
          ? <ShieldAlert className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400 flex-shrink-0" />
          : <ShieldCheck className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 flex-shrink-0" />}
        <span className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
          Circuit Breakers
        </span>
      </div>
      <div className="grid grid-cols-3 gap-3">
        {channels.map((ch) => {
          const s = circuits[ch]
          const isOpen = s.state === 'open'
          const isHalf = s.state === 'half-open'
          const isClosed = s.state === 'closed'
          const isUnknown = s.state === 'unknown'
          const notReporting = (s.unknown ?? []).map((u) => u.owner).join(', ')

          return (
            <div
              key={ch}
              className={cn(
                'rounded-lg border px-3 py-2 flex items-start justify-between gap-2',
                isOpen && 'border-amber-300 dark:border-amber-700 bg-amber-50 dark:bg-amber-950/30',
                (isHalf || isUnknown) && 'border-amber-200 dark:border-amber-800 bg-amber-50/50 dark:bg-amber-950/20',
                isClosed && 'border-default dark:border-slate-700 bg-white dark:bg-slate-900',
              )}
            >
              <div className="min-w-0">
                <div className="flex items-center gap-1.5 mb-0.5">
                  <span className={cn(
                    'w-2 h-2 rounded-full flex-shrink-0',
                    isOpen && 'bg-amber-500',
                    (isHalf || isUnknown) && 'bg-amber-400',
                    isClosed && 'bg-emerald-500',
                  )} />
                  <span className="text-xs font-semibold text-slate-700 dark:text-slate-300">{ch}</span>
                  <span className={cn(
                    'text-[10px] font-medium',
                    isOpen && 'text-amber-700 dark:text-amber-400',
                    (isHalf || isUnknown) && 'text-amber-600 dark:text-amber-400',
                    isClosed && 'text-emerald-600 dark:text-emerald-400',
                  )}>
                    {s.state.toUpperCase()}
                  </span>
                </div>
                {isClosed || isUnknown ? (
                  <div
                    className="text-[10px] text-tertiary dark:text-slate-500"
                    title={isUnknown ? (s.unknown ?? []).map((u) => u.reason).join('\n') : undefined}
                  >
                    {isUnknown
                      ? `Not reporting: ${notReporting}`
                      : s.failureCount === 0 ? 'No failures' : `${s.failureCount} failure${s.failureCount !== 1 ? 's' : ''} (window)`}
                  </div>
                ) : (
                  <>
                    <div className="text-[10px] text-amber-700 dark:text-amber-400">
                      {s.failureCount} failure{s.failureCount !== 1 ? 's' : ''} · {fmtRelativeShort(s.openedAt)}
                    </div>
                    {s.lastError && (
                      <div className="text-[10px] text-slate-500 dark:text-slate-500 truncate mt-0.5 font-mono" title={s.lastError}>
                        {s.lastError.slice(0, 40)}{s.lastError.length > 40 ? '…' : ''}
                      </div>
                    )}
                  </>
                )}
              </div>
              {(isOpen || isHalf) && (
                <button
                  type="button"
                  title={`Force reset ${ch} circuit`}
                  onClick={() => void onReset(ch)}
                  disabled={resetting === ch}
                  className="flex-shrink-0 p-1 rounded text-amber-600 dark:text-amber-400 hover:bg-amber-100 dark:hover:bg-amber-900/40 disabled:opacity-40 transition-colors"
                >
                  {resetting === ch
                    ? <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    : <RotateCcw className="w-3.5 h-3.5" />}
                </button>
              )}
            </div>
          )
        })}
      </div>
    </section>
  )
}
