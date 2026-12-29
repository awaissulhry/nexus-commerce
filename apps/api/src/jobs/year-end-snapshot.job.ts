/**
 * The end of the year, kept by Nexus itself: a person has nothing to do on 31 December (Stock › Valuation › Year-end).
 *
 * WHEN: at midnight where the business is, on the first minute of the new year: 00:00 in Rome is 23:00 on 31 December on the server.
 * The cost layers of a past moment cannot be read again, so what moves after midnight would already be missing in the old year. (It ran
 * at midnight UTC, 01:00 in Rome, until 2026.)
 *
 * WHAT: the value, what each product costs, the pieces per place, the open cost layers, the goods at Amazon and on the way, and the
 * check of the layers against the shelves, all of one view of the database (services/year-end/year-end-moment.ts). At the next look,
 * five minutes later, Amazon's own numbers of that night (services/year-end/amazon-own.ts). For each business by itself.
 *
 * HOW: it looks every 5 minutes on the last evening and on the first three days (catchUpYearEnd). It saves only when the year is over
 * where the business is and nobody saved it since. So a deploy in that one minute, or a lease that nobody got, costs five minutes and
 * not the year; and two looks never save it twice. What a look could not keep (a part of the read failed, Amazon did not answer), a
 * later look adds. Saved later than some minutes after the end, the page says so, and how many movements were booked in between.
 *
 * Default-on; opt out via NEXUS_ENABLE_YEAR_END_SNAPSHOT_CRON=0. NEXUS_YEAR_END_SNAPSHOT_CRON_SCHEDULE replaces the looks of the
 * last evening.
 */

import prisma from '../db.js'
import cron from '../lib/cron/clustered.js'
import { workspaceIdForQuery } from '../lib/workspace-context.js'
import { logger } from '../utils/logger.js'
import { businessPlace, dayOf, startOf } from '../services/numbers/period.js'
import { BLINK_MS, fillYearEndFiles, IN_TIME_MS, keepAmazonOwn, snapshotYearEndValuation, yearEndKept, YearKeptError } from '../services/year-end-snapshot.service.js'
import { recordCronRun } from '../utils/cron-observability.js'

let scheduledTask: ReturnType<typeof cron.schedule> | null = null
let secondLook: ReturnType<typeof cron.schedule> | null = null
let lastRunAt: Date | null = null
let lastSnapshottedYear: number | null = null

export async function runYearEndSnapshotOnce(targetYear?: number, notes = targetYear == null ? 'cron-fired' : `manual replay for ${targetYear}`): Promise<void> {
  if (process.env.NEXUS_ENABLE_YEAR_END_SNAPSHOT_CRON === '0') {
    logger.info('year-end-snapshot cron: disabled via NEXUS_ENABLE_YEAR_END_SNAPSHOT_CRON=0')
    return
  }
  // Without a year: the one that ended last, where the business is.
  const year = targetYear ?? Number(dayOf(new Date(), (await businessPlace()).timeZone).slice(0, 4)) - 1
  try {
    await recordCronRun('year-end-snapshot', async () => {
      const r = await snapshotYearEndValuation(year, { notes, once: true }).catch((err: unknown) => { if (err instanceof YearKeptError) return null; throw err })
      // Another scheduler or a person was first, in the same minute: the year is kept, once.
      if (!r) return `year=${year} kept already`
      lastRunAt = new Date()
      lastSnapshottedYear = year
      logger.info('year-end-snapshot cron: completed', {
        year,
        totalUnits: r.total.units,
        totalValueEurCents: r.total.valueEurCents,
        layerCount: r.layerCount,
      })
      return `year=${year} units=${r.total.units} valueEurCents=${r.total.valueEurCents} layers=${r.layerCount}`
    })
  } catch (err) {
    logger.error('year-end-snapshot cron: failure', {
      year,
      error: err instanceof Error ? err.message : String(err),
    })
  }
}

/** Later than this nobody saves the old year by itself: it would be the stock of another week. */
const LOOKS_FOR_MS = 4 * 86_400_000

/** Saves the year that ended, when nobody did since. A business that began after it has no such year. True: it was saved now. */
export async function catchUpYearEnd(now = new Date()): Promise<boolean> {
  if (process.env.NEXUS_ENABLE_YEAR_END_SNAPSHOT_CRON === '0') return false
  const { timeZone } = await businessPlace()
  const year = Number(dayOf(new Date(now.getTime() + BLINK_MS), timeZone).slice(0, 4)) - 1
  const ended = startOf(`${year + 1}-01-01`, timeZone).getTime()
  // On the last evening this is the end of the year BEFORE: today's stock must never be saved under that one.
  if (now.getTime() - ended > LOOKS_FOR_MS) return false
  const [kept, business] = await Promise.all([yearEndKept(year), prisma.workspace.findUnique({ where: { id: workspaceIdForQuery() }, select: { createdAt: true } })])
  if (!business || business.createdAt.getTime() >= ended) return false
  // The database says when it was saved, by its own clock: a minute before the end is in time too.
  if (kept && kept.at.getTime() >= ended - BLINK_MS) {
    const whole = kept.files || await fillYearEndFiles(year)
    if (whole && !kept.amazonOwn) await keepAmazonOwn(year)
    return false
  }
  const late = now.getTime() - ended > IN_TIME_MS
  if (late) logger.warn('year-end-snapshot cron: the year was not saved when it ended, saving it now', { year })
  // Amazon is asked at the next look: it can take a minute, and the next business waits for its midnight.
  await runYearEndSnapshotOnce(year, late ? 'cron-fired, late' : 'cron-fired')
  return true
}

export function startYearEndSnapshotCron(): void {
  if (scheduledTask) {
    logger.warn('year-end-snapshot cron already started — skipping')
    return
  }
  const schedule = process.env.NEXUS_YEAR_END_SNAPSHOT_CRON_SCHEDULE ?? '*/5 10-23 31 12 *'
  if (!cron.validate(schedule)) {
    logger.error('year-end-snapshot cron: invalid schedule', { schedule })
    return
  }
  const look = async () => {
    await catchUpYearEnd().catch((err) => logger.error('year-end-snapshot cron: the look failed', { error: err instanceof Error ? err.message : String(err) }))
  }
  scheduledTask = cron.schedule(schedule, look)
  secondLook = cron.schedule('*/5 * 1-3 1 *', look)
  logger.info('year-end-snapshot cron: scheduled', { schedule })
}

export function stopYearEndSnapshotCron(): void {
  if (scheduledTask) {
    scheduledTask.stop()
    scheduledTask = null
    secondLook?.stop()
    secondLook = null
  }
}

export function getYearEndSnapshotCronStatus() {
  return { scheduled: scheduledTask !== null, lastRunAt, lastSnapshottedYear }
}
