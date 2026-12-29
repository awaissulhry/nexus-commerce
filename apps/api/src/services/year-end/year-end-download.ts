/**
 * The one download of Stock › Valuation › Year-end (GET /api/stock/year-end-valuation/files?year=): the ZIP of year-end-files.ts, made of what was
 * kept when the year ended. The year that runs gives a try of this moment, named so, to look at before the end of the year.
 */
import { workspaceKey } from '@nexus/database/workspace-context'
import prisma from '../../db.js'
import { workspaceIdForQuery } from '../../lib/workspace-context.js'
import { dayOf } from '../numbers/period.js'
import type { AmazonGoods, LayerCheck } from '../year-end-check.js'
import { readYearEndSnapshot, SAVED_BY_NEXUS, yearEdge } from '../year-end-snapshot.service.js'
import { yearEndZip, type YearEndZip } from './year-end-files.js'
import { readYearEndMoment, type YearEndFiles } from './year-end-moment.js'

export class NothingKeptError extends Error { constructor(words: string, readonly statusCode: 400 | 404) { super(words) } }

/** What the machine writes as a note is no note for the accountant. */
const noteOf = (notes: string | null | undefined): string | null => (notes && !/^(cron-fired|manual replay)/.test(notes) ? notes : null)
/** So long after midnight the year may still be on its way into the database. */
const SOON_MS = 20 * 60_000

export async function yearEndDownload(year: number, now = new Date()): Promise<YearEndZip> {
  const { yearEnds, timeZone } = await yearEdge(year)
  const running = Number(dayOf(now, timeZone).slice(0, 4))
  if (year > running) throw new NothingKeptError(`${year} did not begin yet.`, 400)
  const business = (await prisma.workspace.findUnique({ where: { id: workspaceIdForQuery() }, select: { name: true } }))?.name ?? ''
  const same = { year, business, timeZone, yearEnds: yearEnds.toISOString() }
  if (year === running) {
    const { valuation, layerCheck, amazonFba, files } = await readYearEndMoment(year, { yearEnds, timeZone }, now)
    return yearEndZip({ ...same, source: 'NOW', savedAt: files.keptAt, savedBy: 'nobody: it is a try', notes: null, valuation, layerCheck, amazonFba, files })
  }
  const valuation = await readYearEndSnapshot(year)
  if (!valuation?.saved) {
    throw new NothingKeptError(now.getTime() - yearEnds.getTime() < SOON_MS ? `Nexus keeps ${year} in these minutes. Try again in ten minutes.` : `Nothing was kept for ${year}, so there are no files.`, 404)
  }
  const row = await prisma.yearEndSnapshot.findUniqueOrThrow({ where: { workspace_year: workspaceKey({ year }) }, select: { layerCheck: true, amazonFba: true, files: true } })
  const by = valuation.saved.by
  return yearEndZip({
    ...same, source: 'KEPT', savedAt: valuation.saved.at, savedBy: by === SAVED_BY_NEXUS ? 'Nexus, by itself' : by, notes: noteOf(valuation.notes), valuation,
    layerCheck: row.layerCheck as unknown as LayerCheck | null, amazonFba: row.amazonFba as unknown as AmazonGoods | null, files: row.files as unknown as YearEndFiles | null,
  })
}
