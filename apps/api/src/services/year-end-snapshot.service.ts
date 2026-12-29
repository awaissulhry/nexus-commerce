/**
 * T.8 part 2 — the stock of a year at its end, kept for the accountant (Stock › Valuation › Year-end).
 *
 *   snapshotYearEndValuation(year)   reads the moment (year-end/year-end-moment.ts: the value, the check of the layers against the
 *                                    shelves, the goods at Amazon and everything behind the files, all of ONE view of the database)
 *                                    and keeps it in one row per year
 *   fillYearEndFiles(year)           a year that has its sum but not the rest gets the rest
 *   keepAmazonOwn(year)              Amazon's own numbers of that night, asked some minutes later
 *   readYearEndSnapshot(year)        the kept year; the caller decides what to show when there is none
 *
 * The layers of a past moment cannot be read again. So what was kept when a year ended is never replaced by a later state: `once`
 * refuses it (YearKeptError), for the machine and for a person who presses "Save a snapshot now" in January.
 */
import { workspaceContext, workspaceKey } from '@nexus/database/workspace-context'
import { Prisma } from '@prisma/client'
import prisma from '../db.js'
import { workspaceIdForQuery } from '../lib/workspace-context.js'
import { logger } from '../utils/logger.js'
import { namesOf } from './channel-desk/people.js'
import { businessPlace, startOf } from './numbers/period.js'
import { askAmazonOwn } from './year-end/amazon-own.js'
import { homeRow, type AmazonOwn } from './year-end/amazon-own-rows.js'
import { readYearEndMoment, type YearEdge, type YearEndMoment } from './year-end/year-end-moment.js'
import { computeYearEndValuation, type SavedYear, type YearEndValuation } from './year-end/year-end-sum.js'
import { yearEndSummary, yearEndSummaryNow, type AmazonGoods, type LayerCheck, type YearEndSummary } from './year-end-check.js'

export { computeYearEndValuation, type SavedYear, type YearEndValuation } from './year-end/year-end-sum.js'

/** What stands in `savedBy` when no person pressed. */
export const SAVED_BY_NEXUS = 'system'
const savedByOf = async (by: string | null): Promise<string | null> => (!by || by === SAVED_BY_NEXUS ? by : (await namesOf([by])).get(by) ?? 'A team member')

/** A clock may ring a blink too early, and the database has its own: this much before the end of the year is the end. */
export const BLINK_MS = 60_000
/** Up to here it was saved in time. */
export const IN_TIME_MS = 10 * 60_000

/** When the year ends, by the clock of the place where the business is. */
export async function yearEdge(year: number): Promise<YearEdge> {
  const { timeZone } = await businessPlace()
  return { yearEnds: startOf(`${year + 1}-01-01`, timeZone), timeZone }
}

/** The year was kept when it ended: today's stock must not be put over it. */
export class YearKeptError extends Error {
  readonly statusCode = 409
  constructor(year: number) { super(`${year} is kept already, from the end of the year. Today’s stock would go over it, so nothing was saved.`) }
}

/** The moment, with two more tries: a blink of the database must not cost the year. null = three times no. */
async function moment(year: number, edge: YearEdge, asOf: Date): Promise<YearEndMoment | null> {
  for (let tries = 1; ; tries++) {
    try { return await readYearEndMoment(year, edge, asOf) }
    catch (err) {
      logger.error('year-end: the moment could not be read', { year, tries, error: err instanceof Error ? err.message : String(err) })
      if (tries === 3) return null
      await new Promise((done) => setTimeout(done, tries * 400))
    }
  }
}
const json = (value: unknown) => JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue

/**
 * Keeps the year: one row, written over when it is saved again (what stood there goes into the audit log, whole).
 * `asOf` is only a label, 31 December: the numbers are those of the moment it runs.
 */
export async function snapshotYearEndValuation(
  year: number,
  /** `by`: the person who pressed; left out = Nexus by itself. `once`: never over a year that was kept at its end or later. */
  opts: { asOf?: Date; notes?: string | null; by?: string | null; once?: boolean } = {},
): Promise<YearEndValuation> {
  const asOf = opts.asOf ?? new Date(Date.UTC(year, 11, 31, 23, 59, 59))
  const edge = await yearEdge(year)
  // The rest fails: the sum is kept all the same, and the next look fills the rest (fillYearEndFiles).
  const read = await moment(year, edge, asOf)
  const computed = read?.valuation ?? await computeYearEndValuation({ year, asOf })

  const where = { workspace_year: workspaceKey({ year: year }) }
  const saved = {
    asOf,
    totalUnits: computed.total.units,
    totalValueEurCents: computed.total.valueEurCents,
    layerCount: computed.layerCount,
    byLocation: computed.byLocation as any,
    byMethod: computed.byMethod as any,
    byCurrency: computed.byCurrency as any,
    vatTreatment: computed.vatTreatment as any,
    notes: opts.notes ?? null,
    savedBy: opts.by === undefined ? SAVED_BY_NEXUS : opts.by,
    // Beside the sum, never instead of it. null when they could not be read: those of an earlier save belong to another sum.
    layerCheck: read ? json(read.layerCheck) : Prisma.DbNull,
    amazonFba: read ? json(read.amazonFba) : Prisma.DbNull,
    files: read ? json(read.files) : Prisma.DbNull,
    // The moment of the numbers, not of the writing.
    snapshotAt: read ? new Date(read.files.keptAt) : new Date(),
  }
  const kept = await prisma.$transaction(async (tx) => {
    // Two at once, for example a second scheduler or a person at midnight: one after the other.
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${JSON.stringify(['year-end', workspaceIdForQuery(), year])}, 0))`
    // The layers of a past moment cannot be read again: a second save, for example in January, would lose the right numbers for
    // good. So the row that is replaced goes into the audit log first, whole, and the two writes stand or fall together.
    const before = await tx.yearEndSnapshot.findUnique({ where })
    if (before && opts.once && before.snapshotAt.getTime() >= edge.yearEnds.getTime() - BLINK_MS) return false
    if (before) {
      // The words a person wrote for the accountant stay when Nexus saves the year at its end.
      if (opts.by === undefined && before.savedBy && before.savedBy !== SAVED_BY_NEXUS && before.notes) saved.notes = before.notes
      await tx.auditLog.create({ data: {
        userId: workspaceContext()?.actorUserId ?? null, entityType: 'YearEndSnapshot', entityId: before.id, action: 'replaced',
        before: JSON.parse(JSON.stringify(before)), after: { year, totalUnits: saved.totalUnits, totalValueEurCents: saved.totalValueEurCents, notes: saved.notes },
      } })
    }
    await tx.yearEndSnapshot.upsert({ where, create: { year, ...saved }, update: saved })
    return true
  }, { maxWait: 10_000, timeout: 30_000 })
  if (!kept) throw new YearKeptError(year)
  if (read) {
    logger.info('year-end: kept', {
      year, products: read.files.products.length, tooMany: read.layerCheck.tooMany.units, missing: read.layerCheck.missing.units, amazon: read.amazonFba.units, movedSince: read.files.movedSince,
    })
  } else logger.error('year-end: only the sum is saved, not what stands beside it', { year })

  return { ...computed, source: 'snapshot', notes: saved.notes }
}

/** What of a year is kept; null = nothing. `files`: everything behind the sum too. `amazonOwn`: Amazon's own numbers of that night too. */
export interface KeptState { at: Date; files: boolean; amazonOwn: boolean }
export async function yearEndKept(year: number): Promise<KeptState | null> {
  const [row] = await prisma.$queryRaw<KeptState[]>`
    SELECT "snapshotAt" AS at, "files" IS NOT NULL AS files, ("files" -> 'amazonOwn') IS NOT NULL AS "amazonOwn" FROM "YearEndSnapshot" WHERE "year" = ${year}`
  return row ?? null
}

/** The sum of this year is kept and the rest is not (the read failed at midnight, or an older version saved it): the rest, of this moment. */
export async function fillYearEndFiles(year: number): Promise<boolean> {
  const read = await moment(year, await yearEdge(year), new Date(Date.UTC(year, 11, 31, 23, 59, 59)))
  if (!read) return false
  const done = await prisma.$executeRaw`
    UPDATE "YearEndSnapshot" SET "files" = ${JSON.stringify(read.files)}::jsonb,
           "layerCheck" = COALESCE("layerCheck", ${JSON.stringify(read.layerCheck)}::jsonb), "amazonFba" = COALESCE("amazonFba", ${JSON.stringify(read.amazonFba)}::jsonb)
     WHERE "year" = ${year} AND "files" IS NULL`
  if (done) logger.warn('year-end: the files of the year were filled after its sum', { year, keptAt: read.files.keptAt })
  return done > 0
}

/** Asks Amazon for its own numbers and keeps them beside the year. It only reads at Amazon. false = nobody answered, or there is nothing to put them beside. */
export async function keepAmazonOwn(year: number): Promise<boolean> {
  const own = await askAmazonOwn()
  if (!own?.markets.length) return false
  return (await prisma.$executeRaw`UPDATE "YearEndSnapshot" SET "files" = jsonb_set("files", '{amazonOwn}', ${JSON.stringify(own)}::jsonb) WHERE "year" = ${year} AND "files" IS NOT NULL`) > 0
}

/** What the page says about the files of a kept year. `withoutCost`: pieces that count as 0 in the value, because nobody knows what they cost. */
export interface FilesState { keptAt: string; movedSince: number | null; amazonAsked: string | null; withoutCost: number }

/**
 * What stands beside the sum on the page: the layers against the shelves, and the goods at Amazon. Of a saved year what was kept
 * with it (null when nothing was); of the year that runs, this moment.
 */
export async function yearEndBeside(valuation: YearEndValuation): Promise<YearEndSummary & { files: FilesState | null }> {
  if (valuation.source === 'live') return { ...await yearEndSummaryNow(), files: null }
  const [row] = await prisma.$queryRaw<Array<{ layerCheck: unknown; amazonFba: unknown; keptAt: string | null; movedSince: number | null; own: unknown; withoutCost: number }>>`
    SELECT "layerCheck", "amazonFba", "files" ->> 'keptAt' AS "keptAt", ("files" ->> 'movedSince')::int AS "movedSince", "files" -> 'amazonOwn' AS own,
           (SELECT COALESCE(SUM((l ->> 'units')::int), 0) FROM jsonb_array_elements("files" -> 'layers') l WHERE (l ->> 'unitEur')::numeric = 0)::int AS "withoutCost"
      FROM "YearEndSnapshot" WHERE "year" = ${valuation.year}`
  const own = (row?.own ?? null) as AmazonOwn | null
  return {
    ...yearEndSummary({ layerCheck: (row?.layerCheck ?? null) as LayerCheck | null, amazonFba: (row?.amazonFba ?? null) as AmazonGoods | null }, homeRow(own)),
    files: row?.keptAt ? { keptAt: row.keptAt, movedSince: row.movedSince, amazonAsked: own?.markets[0]?.readAt ?? null, withoutCost: row.withoutCost } : null,
  }
}

/** When a year was saved last, and its sum: the page says it beside the numbers of now. */
export async function yearEndSaved(year: number): Promise<SavedYear | null> {
  const row = await prisma.yearEndSnapshot.findUnique({ where: { workspace_year: workspaceKey({ year }) }, select: { snapshotAt: true, totalValueEurCents: true, savedBy: true } })
  return row ? { at: row.snapshotAt.toISOString(), valueEurCents: row.totalValueEurCents, by: await savedByOf(row.savedBy) } : null
}

/**
 * Read a persisted snapshot. Returns null when no snapshot exists for
 * the requested year — the caller decides whether to fall back to a
 * live compute or surface the absence.
 */
export async function readYearEndSnapshot(year: number): Promise<YearEndValuation | null> {
  const row = await prisma.yearEndSnapshot.findUnique({ where: { workspace_year: workspaceKey({ year: year }) }, omit: { files: true } })
  if (!row) return null
  return {
    year: row.year,
    asOf: row.asOf.toISOString(),
    scope: { all: true },
    total: { units: row.totalUnits, valueEurCents: row.totalValueEurCents },
    saved: { at: row.snapshotAt.toISOString(), valueEurCents: row.totalValueEurCents, by: await savedByOf(row.savedBy) },
    onTopEurCents: (row.layerCheck as unknown as LayerCheck | null)?.onTopEurCents ?? null,
    byLocation: row.byLocation as YearEndValuation['byLocation'],
    byMethod: row.byMethod as YearEndValuation['byMethod'],
    byCurrency: row.byCurrency as YearEndValuation['byCurrency'],
    vatTreatment: row.vatTreatment as YearEndValuation['vatTreatment'],
    layerCount: row.layerCount,
    source: 'snapshot',
    notes: row.notes,
  }
}
