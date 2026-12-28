/**
 * ISR v2 RE-7 — Replenishment › Health, the pure part (boards R18 Health, R18b states, R18P phone). Framework-free (no
 * React): the tests import it in Node.
 *
 * Source: GET /api/fulfillment/replenishment/health (RP-5a, `replenishment-health.service.ts`) — the 11 nightly jobs,
 * each with its gate env flag as the SCHEDULER reads it, scheduled, schedule (UTC), next run, last run, last success,
 * last error. Nothing here guesses: a value the server could not read says "Not known".
 *
 *   whenWords(job)          "02:45 UTC" + "03:45 Rome"; "Mon 04:00 UTC"; "every 15 min"; Outbound job → "Outbound"
 *   jobState(job, now)      ok · partial · failed · running · late · never · off · outbound · unknown
 *   needsLook(rows)         the jobs of the banner "2 of 11 jobs need a look" (failed, partly, late) = the menu's count
 *   failedSkusOf(rows)      "Show the SKUs": what the last run of these jobs failed on, when it named them
 *   lastRunWords(job, now)  "Today 03:45 · 41 s", "Not run since 9 Dec", "Run now 13 Dec 11:02" (Rome clock)
 *   gateWords(job)          "NEXUS_ENABLE_FORECAST_CRON=1", "…_ABC_CRON", "NEXUS_ENABLE_AUTOMATION_RULE_CRON not 1"
 *
 * Forecast quality (the same page, second section) reads the old routes as they answer:
 *   biasRows / biasWords    GET …/forecast-bias?limit=20&minSamples=5 — the sign and the direction as the server gives
 *   accuracyRows            GET …/forecast-accuracy/aggregate?windowDays=30&groupBy=regime — MAPE per method
 *   methodsFrom / pinText   GET …/forecast-methods — the method of each kind of SKU, its pin; testRows: one method against the one of now
 *   seasonalityRows         GET /fulfillment/forecast/seasonality-preview — the month shape per product type
 */

const ROME = 'Europe/Rome'

// ── The health read ──────────────────────────────────────────────────────────────────────────────────────────────

export type RunOutcome = 'ok' | 'partial' | 'failed' | 'running' | 'not_configured'

export interface HealthJob {
  key: string
  label: string
  area: 'replenishment' | 'outbound'
  jobName: string
  gate: { name: string; rule: 'on_unless_0' | 'only_when_1'; raw: string | null; enabled: boolean | null }
  scheduled: boolean | null
  schedule: { expression: string; source: 'default' | 'override'; overrideEnv: string | null; timezone: 'UTC' }
  nextRunAt: string | null
  lastRun: {
    startedAt: string
    finishedAt: string | null
    outcome: RunOutcome
    ok: boolean | null
    summary: string | null
    /** The SKUs this run failed on; null (or absent, an older server): it named none. */
    failedSkus?: { skus: string[]; more: number } | null
    triggeredBy: string
  } | null
  lastSuccessAt: string | null
  lastError: { at: string; status: string; message: string } | null
  unknown?: Array<{ field: string; reason?: string }>
}

export interface HealthAnswer {
  readAt: string
  jobs: HealthJob[]
  counts: { total: number; on: number; off: number; unknown: number }
}

/** The answer when it has the job list; else null (a broken answer is a failed read, never "no job"). */
export function healthFrom(body: unknown): HealthAnswer | null {
  const b = body as HealthAnswer | null
  if (!b || !Array.isArray(b.jobs)) return null
  return b
}

// ── Times ────────────────────────────────────────────────────────────────────────────────────────────────────────

const two = (n: number) => String(n).padStart(2, '0')
const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const

/** "HH:MM" of an instant on the Rome clock. */
export function romeTime(at: Date): string {
  return new Intl.DateTimeFormat('en-GB', { timeZone: ROME, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(at)
}

/** 'YYYY-MM-DD' of an instant on the Rome calendar. */
export function romeDay(at: Date): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: ROME, year: 'numeric', month: '2-digit', day: '2-digit' }).format(at).slice(0, 10)
}

export interface CronWords {
  /** "02:45 UTC", "Mon 04:00 UTC", "every 15 min"; the expression itself when it is none of these. */
  utc: string
  /** "03:45 Rome" (today's offset: CET or CEST); null for an interval or an expression it cannot read. */
  rome: string | null
  /** How often: a day, a week, or minutes between runs (the "late" check uses it). */
  every: { kind: 'day' } | { kind: 'week' } | { kind: 'minutes'; n: number } | null
}

/** A cron expression in the board's words. `now` decides the Rome offset (winter +1 h, summer +2 h). */
export function cronWords(expression: string, now: Date = new Date()): CronWords {
  const parts = expression.trim().split(/\s+/)
  if (parts.length !== 5) return { utc: expression, rome: null, every: null }
  const [min, hour, dom, mon, dow] = parts
  const step = /^\*\/(\d+)$/.exec(min)
  if (step && hour === '*' && dom === '*' && mon === '*' && dow === '*') {
    const n = Number(step[1])
    return { utc: `every ${n} min`, rome: null, every: { kind: 'minutes', n } }
  }
  if (!/^\d+$/.test(min) || !/^\d+$/.test(hour) || dom !== '*' || mon !== '*') return { utc: expression, rome: null, every: null }
  const h = Number(hour)
  const m = Number(min)
  const at = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), h, m))
  const time = `${two(h)}:${two(m)}`
  if (dow === '*') return { utc: `${time} UTC`, rome: `${romeTime(at)} Rome`, every: { kind: 'day' } }
  if (/^[0-6]$/.test(dow)) {
    const day = WEEKDAYS[Number(dow)]
    return { utc: `${day} ${time} UTC`, rome: `${day} ${romeTime(at)} Rome`, every: { kind: 'week' } }
  }
  return { utc: expression, rome: null, every: null }
}

/** The When cell: the Outbound job says only "Outbound" (it is not this page's to run). */
export function whenWords(job: Pick<HealthJob, 'area' | 'schedule'>, now: Date = new Date()): { main: string; sub: string | null } {
  if (job.area === 'outbound') return { main: 'Outbound', sub: null }
  const w = cronWords(job.schedule.expression, now)
  return { main: w.utc, sub: w.rome }
}

/** "41 s", "6 min", "1 h 12 min"; null when it has not finished or the times are not dates. */
export function durationWords(startedAt: string, finishedAt: string | null): string | null {
  if (!finishedAt) return null
  const ms = new Date(finishedAt).getTime() - new Date(startedAt).getTime()
  if (!Number.isFinite(ms) || ms < 0) return null
  const s = Math.round(ms / 1000)
  if (s < 60) return `${s} s`
  const m = Math.round(s / 60)
  if (m < 60) return `${m} min`
  return `${Math.floor(m / 60)} h ${m % 60} min`
}

const SHORT_DAY = (iso: string) => {
  const d = new Date(`${iso}T12:00:00Z`)
  return new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', day: 'numeric', month: 'short' }).format(d)
}

/** "Today 03:45", "Yesterday 03:45", "9 Dec 03:45" — Rome clock and calendar. */
export function atWords(at: string | Date, now: Date = new Date()): string {
  const d = at instanceof Date ? at : new Date(at)
  if (Number.isNaN(d.getTime())) return '—'
  const day = romeDay(d)
  const today = romeDay(now)
  const yesterday = romeDay(new Date(now.getTime() - 86_400_000))
  const time = romeTime(d)
  if (day === today) return `Today ${time}`
  if (day === yesterday) return `Yesterday ${time}`
  return `${SHORT_DAY(day)} ${time}`
}

// ── A job's state ────────────────────────────────────────────────────────────────────────────────────────────────

export type JobState = 'ok' | 'partial' | 'failed' | 'running' | 'late' | 'never' | 'off' | 'outbound' | 'unknown'

/** How long after a run the next one is overdue: a day's job 26 h, a week's 8 days, an interval 4 × its minutes. */
export function lateAfterMs(every: CronWords['every']): number | null {
  if (!every) return null
  if (every.kind === 'day') return 26 * 3_600_000
  if (every.kind === 'week') return 8 * 86_400_000
  return Math.max(60, every.n * 4) * 60_000
}

/**
 * The job's state. Off and Outbound first (nothing to look at here); then what the last run said; a job that is on but
 * whose last success is older than its rhythm allows is "late". The scheduler's word "not known" stays "unknown".
 */
export function jobState(job: HealthJob, now: Date = new Date()): JobState {
  if (job.area === 'outbound') return 'outbound'
  if (job.gate.enabled === false) return 'off'
  const out = job.lastRun?.outcome
  if (out === 'running') return 'running'
  if (out === 'failed') return 'failed'
  if (out === 'partial') return 'partial'
  if (job.gate.enabled === null) return 'unknown'
  if (!job.lastRun) return 'never'
  const limit = lateAfterMs(cronWords(job.schedule.expression, now).every)
  const success = job.lastSuccessAt ? new Date(job.lastSuccessAt).getTime() : null
  if (limit != null && job.scheduled !== false && (success == null || now.getTime() - success > limit)) return 'late'
  return 'ok'
}

/** The jobs that need a look (failed, partly, late): the banner's list and the menu's Health count. */
export function needsLook(jobs: readonly HealthJob[], now: Date = new Date()): HealthJob[] {
  return jobs.filter(j => {
    const st = jobState(j, now)
    return st === 'failed' || st === 'partial' || st === 'late'
  })
}

export interface FailedSkusOf { key: string; label: string; skus: string[]; more: number; tab: 'forecast' | 'supplier' }

/** Per job that needs a look: the SKUs its last run failed on, and the tab of the SKU window where a person repairs it. */
export function failedSkusOf(jobs: readonly HealthJob[], now: Date = new Date()): FailedSkusOf[] {
  return needsLook(jobs, now).flatMap(j => {
    const f = j.lastRun?.failedSkus
    return f?.skus.length ? [{ key: j.key, label: j.label, skus: f.skus, more: f.more, tab: j.key === 'autoPo' ? 'supplier' as const : 'forecast' as const }] : []
  })
}

/** "3 SKUs · Forecast", "62 SKUs · Forecast, the first 50 are shown". */
export function failedSkusWords(f: FailedSkusOf): string {
  const n = f.skus.length + f.more
  return `${n} ${n === 1 ? 'SKU' : 'SKUs'} · ${f.label}${f.more ? `, the first ${f.skus.length} are shown` : ''}`
}

/** The menu badge (`healthLate`): how many jobs need a look; null when the read failed (unknown ≠ 0). */
export function healthLateCount(answer: HealthAnswer | null, now: Date = new Date()): number | null {
  return answer ? needsLook(answer.jobs, now).length : null
}

export type PillTone = 'neutral' | 'info' | 'success' | 'warning' | 'danger'

/** The Scheduled cell: On / Off / Outbound, read live from the scheduler; "Not known" when it could not be read. */
export function scheduledWords(job: HealthJob): { word: string; tone: PillTone; title: string } {
  if (job.area === 'outbound') return { word: 'Outbound', tone: 'info', title: 'Switched and run in Outbound › FBA.' }
  if (job.gate.enabled === null) return { word: 'Not known', tone: 'neutral', title: 'The scheduler did not publish its switches.' }
  if (job.gate.enabled === false) return { word: 'Off', tone: 'neutral', title: `${job.gate.name} switches it off in the scheduler.` }
  if (job.scheduled === false) return { word: 'Not registered', tone: 'warning', title: 'Switched on, but the scheduler has not registered it.' }
  return { word: 'On', tone: 'success', title: 'Switched on in the scheduler.' }
}

/** The outcome pill of the last run. */
export const OUTCOME_WORDS: Record<RunOutcome, { word: string; tone: PillTone }> = {
  ok: { word: 'OK', tone: 'info' },
  partial: { word: 'Partly', tone: 'warning' },
  failed: { word: 'Failed', tone: 'danger' },
  running: { word: 'Running', tone: 'info' },
  not_configured: { word: 'Not set up', tone: 'neutral' },
}

/** The Last run cell: "Today 03:45 · 41 s" (with its pill), "Run now 13 Dec 11:02" (by hand), "Not run since 9 Dec". */
export function lastRunWords(job: HealthJob, now: Date = new Date()): { pill: { word: string; tone: PillTone } | null; text: string } {
  if (job.area === 'outbound') return { pill: null, text: '—' }
  const run = job.lastRun
  if (!run) return { pill: null, text: job.gate.enabled === false ? 'Never run' : 'No run yet' }
  const when = atWords(run.startedAt, now)
  if (job.gate.enabled === false) {
    return run.triggeredBy === 'manual'
      ? { pill: null, text: `Run now ${when.replace(/^Today /, 'today ').replace(/^Yesterday /, 'yesterday ')}` }
      : { pill: null, text: `Not run since ${SHORT_DAY(romeDay(new Date(run.startedAt)))}` }
  }
  const took = durationWords(run.startedAt, run.finishedAt)
  const by = run.triggeredBy === 'manual' ? ' · by hand' : ''
  return { pill: OUTCOME_WORDS[run.outcome], text: [when, took].filter(Boolean).join(' · ') + by }
}

/** Fixed words for a job that is switched off on purpose (boards R18 / R18P). */
const OFF_WORDS: Record<string, string> = {
  autoPo: 'Held until a production dry run and the Owner\'s call',
  automationRuleEvaluator: 'Only by hand and after the 04:30 run',
}

/** The "What it did" cell: the run's own summary as the server wrote it; else why there is none. */
export function didWords(job: HealthJob): string {
  if (job.area === 'outbound') return 'Owned by Outbound › FBA'
  if (job.gate.enabled === false && OFF_WORDS[job.key]) return OFF_WORDS[job.key]
  if (job.lastRun?.outcome === 'failed' && job.lastError) return job.lastError.message
  const s = job.lastRun?.summary?.trim()
  if (s) return s
  if (!job.lastRun) return job.gate.enabled === false ? 'Switched off' : 'Waits for its first run'
  return 'No summary written'
}

/** The env line under the job's name: the full flag with its value when the scheduler has one; else the short name. */
export function gateWords(job: HealthJob): string {
  const { name, rule, raw, enabled } = job.gate
  if (raw != null && raw !== '') return `${name}=${raw}`
  if (rule === 'only_when_1' && enabled === false) return `${name} not 1`
  return `…_${name.replace(/^NEXUS_ENABLE_/, '')}`
}

/** One banner line per job that needs a look: "Forecast: 3 SKUs failed", "FBA restock signal: last success 2 days ago". */
export function lookWords(job: HealthJob, now: Date = new Date()): string {
  const st = jobState(job, now)
  if (st === 'failed') return `${job.label}: failed${job.lastError ? ` — ${job.lastError.message}` : ''}`
  if (st === 'partial') return `${job.label}: ${job.lastRun?.summary?.trim() || 'partly done'}`
  if (!job.lastSuccessAt) return `${job.label}: no successful run yet`
  return `${job.label}: last success ${atWords(job.lastSuccessAt, now).replace(/^Today/, 'today').replace(/^Yesterday/, 'yesterday')}`
}

// ── The list: filters, counts, CSV ───────────────────────────────────────────────────────────────────────────────

export type ScheduledFilter = 'on' | 'off' | 'outbound' | 'unknown'
export type LastRunFilter = 'ok' | 'partial' | 'failed' | 'running' | 'late' | 'never'

export const SCHEDULED_FILTER_WORDS: Record<ScheduledFilter, string> = { on: 'On', off: 'Off', outbound: 'Outbound', unknown: 'Not known' }
export const LAST_RUN_FILTER_WORDS: Record<LastRunFilter, string> = {
  ok: 'OK', partial: 'Partly', failed: 'Failed', running: 'Running', late: 'Late', never: 'No run yet',
}

function scheduledKey(job: HealthJob): ScheduledFilter {
  if (job.area === 'outbound') return 'outbound'
  if (job.gate.enabled === null) return 'unknown'
  return job.gate.enabled ? 'on' : 'off'
}

function lastRunKey(job: HealthJob, now: Date): LastRunFilter | null {
  const st = jobState(job, now)
  if (st === 'ok' || st === 'partial' || st === 'failed' || st === 'running' || st === 'late' || st === 'never') return st
  if (!job.lastRun) return 'never'
  return job.lastRun.outcome === 'not_configured' ? null : (job.lastRun.outcome as LastRunFilter)
}

export interface JobFilter { q: string; scheduled: readonly ScheduledFilter[]; lastRun: readonly LastRunFilter[] }

export function filterJobs(jobs: readonly HealthJob[], f: JobFilter, now: Date = new Date()): HealthJob[] {
  const q = f.q.trim().toLowerCase()
  return jobs.filter(j => {
    if (q && !`${j.label} ${j.gate.name} ${j.jobName}`.toLowerCase().includes(q)) return false
    if (f.scheduled.length && !f.scheduled.includes(scheduledKey(j))) return false
    if (f.lastRun.length) {
      const k = lastRunKey(j, now)
      if (!k || !f.lastRun.includes(k)) return false
    }
    return true
  })
}

/** "11 jobs · 8 on · 2 off · 1 Outbound" (+ "· 1 not known" when the scheduler did not answer for some). */
export function countWords(jobs: readonly HealthJob[]): string {
  const outbound = jobs.filter(j => j.area === 'outbound').length
  const own = jobs.filter(j => j.area !== 'outbound')
  const on = own.filter(j => j.gate.enabled === true).length
  const off = own.filter(j => j.gate.enabled === false).length
  const unknown = own.filter(j => j.gate.enabled === null).length
  return [
    `${jobs.length} ${jobs.length === 1 ? 'job' : 'jobs'}`, `${on} on`, `${off} off`,
    outbound ? `${outbound} Outbound` : null, unknown ? `${unknown} not known` : null,
  ].filter(Boolean).join(' · ')
}

/** The filtered-empty words: "Scheduled: Off · Last run: Failed." */
export function filterWords(f: JobFilter): string {
  const parts: string[] = []
  if (f.q.trim()) parts.push(`Search: "${f.q.trim()}"`)
  if (f.scheduled.length) parts.push(`Scheduled: ${f.scheduled.map(k => SCHEDULED_FILTER_WORDS[k]).join(', ')}`)
  if (f.lastRun.length) parts.push(`Last run: ${f.lastRun.map(k => LAST_RUN_FILTER_WORDS[k]).join(', ')}`)
  return parts.length ? `${parts.join(' · ')}.` : ''
}

/** True when no job of this business has ever run (the board's "No job has run yet" state). */
export function noRunYet(jobs: readonly HealthJob[]): boolean {
  return jobs.length > 0 && jobs.every(j => j.area === 'outbound' || !j.lastRun)
}

/** The first run time of the night for the empty state: the earliest daily job that is on ("02:45 UTC"). */
export function firstRunWords(jobs: readonly HealthJob[], now: Date = new Date()): string | null {
  const daily = jobs
    .filter(j => j.area !== 'outbound' && j.gate.enabled !== false)
    .map(j => ({ j, w: cronWords(j.schedule.expression, now) }))
    .filter(x => x.w.every?.kind === 'day')
    .sort((a, b) => a.w.utc.localeCompare(b.w.utc))
  return daily[0]?.w.utc ?? null
}

/** What the row's button does. Off auto-PO: only a dry run. The Outbound job: a link to Outbound › FBA. */
export type JobAction = { kind: 'run' } | { kind: 'dry-run' } | { kind: 'open'; href: string }

export const OUTBOUND_FBA_HREF = '/fulfillment/outbound/fba'

/**
 * Stock › Stockouts as it is on disk today. Stock's new Insights page (`/stock/insights?view=stockouts`) is not built yet;
 * when it is, the Stock move redirects this address there (a link to a page that does not exist answers 404).
 */
export const STOCKOUTS_HREF = '/fulfillment/stock/insights'

/** A poll interval in words for the live note: 30 → "30 s", 600 → "10 min", 3600 → "1 h". */
export function everyWords(seconds: number): string {
  if (seconds < 60 || seconds % 60 !== 0) return `${seconds} s`
  const m = seconds / 60
  if (m < 60 || m % 60 !== 0) return `${m} min`
  return `${m / 60} h`
}

/** The DS LiveNote's words with the interval in minutes when it is whole minutes ("checking every 10 min"). */
export const LIVE_NOTE_EVERY = {
  polling: (seconds: number) => `checking every ${everyWords(seconds)}`,
  pollingTitle: (seconds: number) => `Live updates are off for now: the page checks every ${everyWords(seconds)} until they come back`,
  liveTitle: (seconds: number) => `Live: changes arrive on their own (events), with a ${everyWords(seconds)} check and a refresh when you come back to the tab`,
}

export function jobAction(job: HealthJob): JobAction {
  if (job.area === 'outbound') return { kind: 'open', href: OUTBOUND_FBA_HREF }
  if (job.key === 'autoPo') return { kind: 'dry-run' }
  return { kind: 'run' }
}

function csvCell(v: unknown): string {
  const s = v == null ? '' : String(v)
  return /[",\n;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
}

/** The Export CSV of the jobs on screen (times as the server gave them: ISO, UTC). */
export function jobsCsv(jobs: readonly HealthJob[]): string {
  const head = ['Job', 'Env flag', 'Flag value', 'Scheduled', 'Schedule (UTC)', 'Next run', 'Last run', 'Outcome', 'What it did', 'Last success', 'Last error']
  const rows = jobs.map(j => [
    j.label, j.gate.name, j.gate.raw ?? '', scheduledWords(j).word, j.schedule.expression, j.nextRunAt ?? '',
    j.lastRun?.startedAt ?? '', j.lastRun ? OUTCOME_WORDS[j.lastRun.outcome].word : '', didWords(j), j.lastSuccessAt ?? '',
    j.lastError?.message ?? '',
  ])
  return [head, ...rows].map(r => r.map(csvCell).join(',')).join('\n')
}

// ── Rebuild and repair ───────────────────────────────────────────────────────────────────────────────────────────

/** "Fill old accuracy" ranges: the day span to back-fill, ending yesterday (Rome calendar). */
export const BACKFILL_DAYS = [30, 90, 365] as const

export function backfillRange(days: number, now: Date = new Date()): { fromDay: string; toDay: string } {
  const today = new Date(`${romeDay(now)}T12:00:00Z`)
  const to = new Date(today.getTime() - 86_400_000)
  const from = new Date(to.getTime() - (days - 1) * 86_400_000)
  return { fromDay: from.toISOString().slice(0, 10), toDay: to.toISOString().slice(0, 10) }
}

/** A date range for "Rebuild sales": the two days as 'YYYY-MM-DD' (the server caps a call at 365 days). */
export function rebuildBody(start: Date, end: Date): { from: string; to: string } | { error: string } {
  const a = romeDay(start)
  const b = romeDay(end)
  if (a > b) return { error: 'The start is after the end.' }
  const days = Math.round((new Date(`${b}T12:00:00Z`).getTime() - new Date(`${a}T12:00:00Z`).getTime()) / 86_400_000) + 1
  if (days > 365) return { error: `That is ${days} days; one rebuild covers 365 days at most.` }
  return { from: a, to: b }
}

/** The answer of POST …/pipeline/run in one line: "4 of 4 steps done in 3 min" / "forecast failed: …". */
export function pipelineWords(body: unknown): { ok: boolean; text: string } {
  const b = body as { ok?: boolean; totalDurationMs?: number; steps?: Array<{ step: string; ok: boolean; error?: string }> } | null
  if (!b || !Array.isArray(b.steps)) return { ok: false, text: 'Nexus did not say what ran.' }
  const done = b.steps.filter(s => s.ok).length
  const took = typeof b.totalDurationMs === 'number' ? durationWords(new Date(0).toISOString(), new Date(b.totalDurationMs).toISOString()) : null
  const failed = b.steps.filter(s => !s.ok)
  if (!failed.length) return { ok: true, text: `${done} of ${b.steps.length} steps done${took ? ` in ${took}` : ''}.` }
  return { ok: false, text: `${done} of ${b.steps.length} steps done. ${failed.map(s => `${s.step} failed${s.error ? `: ${s.error}` : ''}`).join('; ')}.` }
}

/** The answer of the auto-PO dry run: "Dry run: 4 POs would be made (212 units). Nothing was created." */
export function dryRunWords(body: unknown): string {
  const b = body as { eligibleCount?: number; posCreated?: number; totalUnitsCreated?: number; notes?: string[] } | null
  if (!b || typeof b.posCreated !== 'number') return 'Dry run done. Nothing was created.'
  const pos = `${b.posCreated} ${b.posCreated === 1 ? 'PO' : 'POs'}`
  const units = typeof b.totalUnitsCreated === 'number' ? ` (${b.totalUnitsCreated.toLocaleString('en-GB')} units)` : ''
  return `Dry run: ${pos} would be made${units} from ${b.eligibleCount ?? 0} eligible SKUs. Nothing was created.`
}

// ── Stockout detector ────────────────────────────────────────────────────────────────────────────────────────────

export interface StockoutSummaryRead {
  openCount: number
  eventsInWindow: number
  totalLostRevenueCents: number
  totalLostUnits: number
}

/** "≈ €1,240 (estimate)"; nothing measured yet → "Not measured yet". */
export function lostSalesWords(s: StockoutSummaryRead | null): string {
  if (!s) return '—'
  if (!s.eventsInWindow && !s.openCount && !s.totalLostRevenueCents) return 'Not measured yet'
  return `≈ €${Math.round(s.totalLostRevenueCents / 100).toLocaleString('en-GB')} (estimate)`
}

// ── Forecast quality ─────────────────────────────────────────────────────────────────────────────────────────────

export interface BiasSku {
  sku: string
  samples: number
  biasPercent: number
  mapePercent: number | null
  withinBandRate: number | null
  direction: 'OVERFORECAST' | 'UNDERFORECAST' | 'CALIBRATED'
  lastEvaluatedDay: string | null
}

export interface BiasAnswer {
  params: { windowDays: number; minSamples: number; limit: number }
  totals: { skusEvaluated: number; overforecast: number; underforecast: number; calibrated: number }
  skus: BiasSku[]
}

export type BiasSide = 'low' | 'high' | 'both'

/** The server's direction in words: OVERFORECAST = forecast above what sold = "forecast too high". */
export const DIRECTION_WORDS: Record<BiasSku['direction'], string> = {
  OVERFORECAST: 'forecast too high',
  UNDERFORECAST: 'forecast too low',
  CALIBRATED: 'on target (within ±5 %)',
}

export function biasRows(answer: BiasAnswer | null, side: BiasSide): BiasSku[] {
  if (!answer || !Array.isArray(answer.skus)) return []
  if (side === 'both') return answer.skus
  return answer.skus.filter(s => (side === 'low' ? s.direction === 'UNDERFORECAST' : s.direction === 'OVERFORECAST'))
}

/** A percent as the server gave it, with a real minus: "+18 %", "−24 %", "0 %". */
export function signedPercent(n: number | null | undefined): string {
  if (n == null || !Number.isFinite(n)) return '—'
  const v = Math.round(n)
  if (v === 0) return '0 %'
  return `${v > 0 ? '+' : '−'}${Math.abs(v)} %`
}

/** "22 %"; unknown → "—". */
export function percent(n: number | null | undefined): string {
  if (n == null || !Number.isFinite(n)) return '—'
  return `${Math.round(n)} %`
}

export interface AccuracyStats { sampleCount: number; mape: number | null; mae: number | null; bandCalibration: number | null }
export interface AccuracyAnswer { windowDays: number; overall: AccuracyStats; groups: Array<{ key: string } & AccuracyStats> }

/** The forecast methods in words. HOLT_WINTERS never ran (it needs more than a year of days): until 28 December 2026 Croston, SBA
 *  and every seasonal forecast were counted under its name. */
const REGIME_WORDS: Record<string, string> = {
  HOLT_LINEAR: 'Level and trend (Holt)',
  CROSTON: 'Croston',
  SBA: 'Croston, corrected (SBA)',
  TRAILING_MEAN: 'Average of the days',
  TRAILING_MEAN_FALLBACK: 'Average of the days',
  COLD_START: 'New, only a few days',
  HOLT_WINTERS: 'Not told apart (before 28 Dec)',
}

export function regimeWords(key: string): string {
  return REGIME_WORDS[key] ?? key.toLowerCase().replace(/_/g, ' ').replace(/^./, c => c.toUpperCase())
}

/** One bar per regime: MAPE as the server measured it; a group with no MAPE says "Not measured yet". */
export function accuracyRows(answer: AccuracyAnswer | null): Array<{ id: string; label: string; sub: string; value: number | null; valueText?: string }> {
  if (!answer || !Array.isArray(answer.groups)) return []
  return answer.groups.map(g => ({
    id: g.key,
    label: regimeWords(g.key),
    sub: `${g.sampleCount.toLocaleString('en-GB')} ${g.sampleCount === 1 ? 'sample' : 'samples'}`,
    value: g.mape,
    ...(g.mape == null ? { valueText: 'Not measured yet' } : {}),
  }))
}

/** "Overall 24 % over 30 days · 81 % inside the forecast band." */
export function accuracyOverallWords(answer: AccuracyAnswer | null): string {
  if (!answer?.overall || !answer.overall.sampleCount) return 'Not measured yet: the 04:00 accuracy job scores yesterday\'s forecasts once there are sales.'
  const o = answer.overall
  const band = o.bandCalibration == null ? '' : ` · ${Math.round(o.bandCalibration)} % inside the forecast band`
  return `Overall ${percent(o.mape)} over ${answer.windowDays} days${band}.`
}

// ── The method of each kind of SKU (forecast-methods.service.ts) ─────────────────────────────────────────────────────

export type SkuKind = 'STEADY' | 'NOW_AND_THEN' | 'UNEVEN'
export type PinMethod = 'HOLT_LINEAR' | 'CROSTON' | 'SBA' | 'TRAILING_MEAN'
export interface KindRow {
  kind: SkuKind
  skus: number
  method: PinMethod
  /** What Nexus takes without a pin. */
  automatic: PinMethod
  pin: { by: string | null; at: string } | null
  errorPercent: number | null
  samples: number
}
export interface MethodsAnswer { kinds: KindRow[]; forecastAt: string | null }

/** null = not this answer (a broken read is never an empty table). */
export const methodsFrom = (body: unknown): MethodsAnswer | null => {
  const b = body as Partial<MethodsAnswer> | null
  return b && Array.isArray(b.kinds) && b.kinds.length ? (b as MethodsAnswer) : null
}

export const KIND_WORDS: Record<SkuKind, { name: string; means: string }> = {
  STEADY: { name: 'Sells on most days', means: 'less than 1.3 days from one sale to the next' },
  NOW_AND_THEN: { name: 'Sells now and then', means: 'longer gaps, about as many pieces each time' },
  UNEVEN: { name: 'Sells now and then, unevenly', means: 'longer gaps, sometimes one piece, sometimes many' },
}
export const KINDS = Object.keys(KIND_WORDS) as SkuKind[]
/** The closed list: the methods Nexus has. */
export const METHODS: readonly PinMethod[] = ['HOLT_LINEAR', 'CROSTON', 'SBA', 'TRAILING_MEAN']
export const methodWords = (m: PinMethod): string => REGIME_WORDS[m]!

/** "Nexus picks it" / "pinned by Anna, 28 Dec". */
export function pinnedWords(k: Pick<KindRow, 'pin'>): string {
  if (!k.pin) return 'Nexus picks it'
  const day = new Intl.DateTimeFormat('en-GB', { timeZone: ROME, day: 'numeric', month: 'short' }).format(new Date(k.pin.at))
  return `pinned ${k.pin.by ? `by ${k.pin.by}, ` : 'on '}${day}`
}

/** What a pin changes, asked before it. `to` null = Nexus picks again. */
export function pinText(k: KindRow, to: PinMethod | null): { title: string; text: string; button: string } {
  const next = to ?? k.automatic
  const who = `${k.skus.toLocaleString('en-GB')} ${k.skus === 1 ? 'SKU' : 'SKUs'}`
  const text = next === k.method
    ? `The method stays ${methodWords(next)}. ${to ? 'With the pin it also stays when Nexus would pick another one.' : 'Only the pin goes.'}`
    : `At the next forecast run ${who} of this kind ${k.skus === 1 ? 'is' : 'are'} forecast with ${methodWords(next)}, not with ${methodWords(k.method)}. What Nexus suggests to order changes after it.`
  return to
    ? { title: `Pin ${methodWords(to)}?`, text, button: 'Pin it' }
    : { title: 'Let Nexus pick again?', text, button: 'Take the pin away' }
}

export interface MethodTest {
  kind: SkuKind; method: PinMethod; now: PinMethod; from: string | null; to: string | null; series: number; more: boolean; sold: number
  errorNow: number | null; errorTested: number | null; biasNow: number | null; biasTested: number | null; better: number; worse: number
}
const plainDay = (d: string) => new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', day: 'numeric', month: 'short' }).format(new Date(`${d}T12:00:00Z`))

/** The answer of a test: a verdict in one line, the numbers side by side, and what was compared. */
export function testView(t: MethodTest): { tone: 'success' | 'neutral' | 'warning'; verdict: string; rows: Array<{ id: string; label: string; now: string; tested: string }>; note: string } {
  const span = t.from && t.to ? `${plainDay(t.from)} to ${plainDay(t.to)}` : 'the last 30 days'
  if (!t.series || t.errorNow == null || t.errorTested == null) return { tone: 'neutral', verdict: 'Nothing to compare', rows: [], note: `No SKU of this kind sold from ${span}.` }
  const gain = t.errorNow - t.errorTested
  const size = `${percent(Math.abs(gain))} of the pieces`
  return {
    tone: gain >= 1 ? 'success' : gain <= -1 ? 'warning' : 'neutral',
    verdict: gain >= 1 ? `${methodWords(t.method)} was closer: ${size}` : gain <= -1 ? `${methodWords(t.method)} was further off: ${size}` : 'No real difference',
    rows: [
      { id: 'error', label: 'Off by, of what sold', now: percent(t.errorNow), tested: percent(t.errorTested) },
      { id: 'bias', label: 'Too high (+) or too low (−)', now: signedPercent(t.biasNow), tested: signedPercent(t.biasTested) },
    ],
    note: `${t.series.toLocaleString('en-GB')} SKUs × markets of this kind${t.more ? ', the ones that sell most' : ''}: ${t.sold.toLocaleString('en-GB')} pieces from ${span}. Closer for ${t.better.toLocaleString('en-GB')}, further off for ${t.worse.toLocaleString('en-GB')}. Compared without season and events. Nothing was saved.`,
  }
}

export interface SeasonalityAnswer {
  months: string[]
  indices: Array<{ productType: string; applied: boolean; totalUnits: number; monthsWithData: number; monthly: number[]; peakMonth?: string; troughMonth?: string }>
}

/** The month bars of one product type: "×1.1"; a type the forecaster does not apply says so. */
export function seasonalityRows(answer: SeasonalityAnswer | null, productType: string | null): Array<{ id: string; label: string; value: number; valueText: string }> {
  const idx = answer?.indices?.find(i => i.productType === productType)
  if (!answer || !idx) return []
  return answer.months.map((m, i) => ({ id: m, label: m, value: idx.monthly[i] ?? 0, valueText: `×${(idx.monthly[i] ?? 0).toFixed(1)}` }))
}

/** The backtest's numbers as the server gives them: bias 1.04 = forecast 4 % above what sold. */
export function backtestWords(body: unknown): Array<{ label: string; value: string }> | null {
  const b = body as {
    holdout?: number; skusEvaluated?: number; skusWithSales?: number
    constrained?: { overallBias: number | null }; unconstrained?: { overallBias: number | null; mape: number | null }
  } | null
  if (!b || typeof b.skusEvaluated !== 'number') return null
  const ratio = (r: number | null | undefined) => (r == null ? '—' : signedPercent((r - 1) * 100))
  return [
    { label: 'Held out', value: `${b.holdout ?? '—'} days` },
    { label: 'SKUs', value: `${b.skusEvaluated.toLocaleString('en-GB')} · ${(b.skusWithSales ?? 0).toLocaleString('en-GB')} with sales` },
    { label: 'Error (MAPE)', value: b.unconstrained?.mape == null ? 'Not measured yet' : percent(b.unconstrained.mape * 100) },
    { label: 'Bias, base forecast', value: ratio(b.unconstrained?.overallBias) },
    { label: 'Bias, with stock-outs', value: ratio(b.constrained?.overallBias) },
  ]
}
