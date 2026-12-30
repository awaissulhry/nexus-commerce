import type { Prisma } from '@nexus/factory-db'
import { faultOf, illnessOf, topicOfJob, type FaultCause, type JobIllness, type JobTopic } from '@nexus/factory-domain/integration-health/jobs'
import { thresholdOf } from '@nexus/factory-domain/alerts/kinds'
import type { Finding } from '@nexus/factory-domain/alerts/rules'
import { backupIll, backupStateOf } from '@nexus/factory-domain/integration-health/backup'
import { updateStateOf } from '@nexus/factory-domain/integration-health/server-update'
import { readBackupNote, readUpdateNote } from '../../local/server-notes'
import { JOB_CATALOGUE, type JobEntry } from './catalogue'

/**
 * How each job of the catalogue is, in one read: when it last ran well, when it last failed and with what, how often it failed since it last ran well.
 * Runs are kept by the hundred thousand, so each question is a few steps of an index: a job's last ones by its tick, and the failures (few) by themselves.
 * Never "the last failure of this job" by its tick: for a job that never failed that reads every run it ever had.
 *
 * Two readers: the jobs page (./jobs.ts), and the rule JOB_FAILING (platform/alerts/evaluators FINDERS), which makes ONE alert for each topic the ill
 * jobs look after. The alert says which part of the factory's work stands, never a job's error: that is on the page it opens.
 */

type Client = Prisma.TransactionClient

export interface JobPast {
  readonly lastGoodAt: Date | null
  readonly lastFailed: { readonly at: Date; readonly error: string; readonly whole: boolean; readonly count: number; readonly cause: FaultCause } | null
  /** Runs that failed one after the other since the last good one (at most FAILS_COUNTED). */
  readonly failsInRow: number
  readonly failingSince: Date | null
}

interface Row {
  readonly jobKey: string
  readonly lastStatus: 'RUNNING' | 'SUCCEEDED' | 'FAILED' | null
  readonly lastStartedAt: Date | null
  readonly lastScheduledAt: Date | null
  readonly goodAt: Date | null
  readonly fails: number
  readonly since: Date | null
}

const FAILS_COUNTED = 100

// CASE, not COALESCE: behind row-level security only an expression the database knows to leak nothing reaches the index, and COALESCE is not one (6,000 rows a
// job were read instead of one, measured on half a million runs).
async function rowsOf(client: Client, keys: readonly string[]): Promise<Row[]> {
  return client.$queryRaw<Row[]>`
    SELECT k."jobKey", l."status"::text AS "lastStatus", l."startedAt" AS "lastStartedAt", s."scheduledAt" AS "lastScheduledAt",
           g."finishedAt" AS "goodAt", n."fails"::int AS "fails", n."since"
    FROM unnest(${[...keys]}::text[]) AS k("jobKey")
    LEFT JOIN LATERAL (SELECT "status", "startedAt" FROM "CronRun" WHERE "jobKey" = k."jobKey" ORDER BY "scheduledAt" DESC, "id" DESC LIMIT 1) l ON true
    LEFT JOIN LATERAL (SELECT "scheduledAt" FROM "CronRun" WHERE "jobKey" = k."jobKey" AND "trigger" = 'SCHEDULE' ORDER BY "scheduledAt" DESC LIMIT 1) s ON true
    LEFT JOIN LATERAL (SELECT "finishedAt", "scheduledAt" FROM "CronRun" WHERE "jobKey" = k."jobKey" AND "status" = 'SUCCEEDED' ORDER BY "scheduledAt" DESC, "id" DESC LIMIT 1) g ON true
    LEFT JOIN LATERAL (
      SELECT count(*) AS "fails", min(r."startedAt") AS "since"
      FROM (SELECT "startedAt" FROM "CronRun" WHERE "jobKey" = k."jobKey" AND "status" = 'FAILED' AND "scheduledAt" > CASE WHEN g."scheduledAt" IS NULL THEN '-infinity'::timestamptz ELSE g."scheduledAt" END ORDER BY "scheduledAt" DESC LIMIT ${FAILS_COUNTED}) r
    ) n ON true`
}

interface FailedRow {
  readonly jobKey: string
  readonly at: Date
  readonly error: string | null
}
/** So many of the latest failures are looked through: a job whose last one is older is said to have none kept. */
const FAILURES_READ = 5000

/** The last failure of each job, out of the latest failures of the business. */
async function lastFailures(client: Client): Promise<Map<string, FailedRow>> {
  const rows = await client.$queryRaw<FailedRow[]>`
    SELECT DISTINCT ON (r."jobKey") r."jobKey", r."finishedAt" AS "at", r."error"
    FROM (SELECT "jobKey", "startedAt", "finishedAt", "error" FROM "CronRun" WHERE "status" = 'FAILED' ORDER BY "startedAt" DESC LIMIT ${FAILURES_READ}) r
    ORDER BY r."jobKey", r."startedAt" DESC`
  return new Map(rows.map((row) => [row.jobKey, row]))
}

const pastOf = (row: Row | undefined, failed: FailedRow | undefined): JobPast => ({
  lastGoodAt: row?.goodAt ?? null,
  lastFailed: failed ? { at: failed.at, error: failed.error ?? '', ...faultOf(failed.error ?? '') } : null,
  failsInRow: row?.fails ?? 0,
  failingSince: row?.since ?? null,
})

/** The past of these jobs, by key. */
export async function jobPasts(client: Client, keys: readonly string[]): Promise<(key: string) => JobPast> {
  if (keys.length === 0) return () => pastOf(undefined, undefined)
  const [rows, failures] = await Promise.all([rowsOf(client, keys), lastFailures(client)])
  const byKey = new Map(rows.map((row) => [row.jobKey, row]))
  return (key) => pastOf(byKey.get(key), failures.get(key))
}

export interface IllJob {
  readonly entry: JobEntry
  readonly illness: JobIllness
}

/** The jobs somebody must hear of: `fails` failures one after the other, late by twice its time, or hanging. */
export async function illJobs(client: Client, now: Date, fails: number): Promise<IllJob[]> {
  const rows = new Map((await rowsOf(client, JOB_CATALOGUE.map((entry) => entry.key))).map((row) => [row.jobKey, row]))
  return JOB_CATALOGUE.flatMap((entry) => {
    const row = rows.get(entry.key)
    if (!row?.lastStatus || !row.lastStartedAt) return []
    const illness = illnessOf({ schedule: entry.schedule, timeZone: entry.timeZone, last: { status: row.lastStatus, startedAt: row.lastStartedAt }, lastScheduledAt: row.lastScheduledAt, failsInRow: row.fails, failingSince: row.since, fails, now })
    return illness ? [{ entry, illness }] : []
  })
}

/** The name an alert of the whole business carries: the same word in both languages. */
const LABEL = 'Nexus'

/** JOB_FAILING's finder: one finding for each topic with an ill job. A rule of one company or site finds nothing: jobs are the whole business's. */
export async function jobsFailingFindings(tx: Client, rule: { readonly companyId: string | null; readonly siteId: string | null; readonly threshold: unknown }, now: Date): Promise<Finding[]> {
  if (rule.companyId || rule.siteId) return []
  const { fails } = thresholdOf('JOB_FAILING', rule.threshold) as { fails: number }
  const ill = await illJobs(tx, now, fails)
  // The nightly copy and the updates are no jobs of the app: the server's scripts leave a note of each.
  const note = await readBackupNote()
  const backup = note && backupIll(backupStateOf(note, now)) ? backupStateOf(note, now) : null
  const auto = await readUpdateNote()
  const stopped = auto && !['ok', 'off'].includes(updateStateOf(auto, now)) ? auto : null
  if (ill.length === 0 && !backup && !stopped) return []
  const tenant = await tx.tenant.findFirstOrThrow({ select: { id: true } })
  const topics = new Map<JobTopic, IllJob[]>()
  for (const job of ill) topics.set(topicOfJob(job.entry.key), [...(topics.get(topicOfJob(job.entry.key)) ?? []), job])
  const finding = (topic: JobTopic, facts: Finding['facts']): Finding => ({ recordType: 'Tenant', recordId: tenant.id, subKey: topic, label: LABEL, scope: { companyId: null, siteId: null, partyId: null }, facts })
  const found = [...topics].map(([topic, jobs]) => finding(topic, { topic, jobs: jobs.map((job) => job.entry.key).join(' '), late: jobs.filter((job) => job.illness === 'late').length }))
  if (backup) found.push(finding('BACKUP', { topic: 'BACKUP', state: backup }))
  if (stopped) found.push(finding('UPDATE', { topic: 'UPDATE', code: updateStateOf(stopped, now), free: stopped.trouble?.free ?? null, need: stopped.trouble?.need ?? null }))
  return found
}
