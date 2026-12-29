import type { FactoryClient } from '@nexus/factory-db'
import type { BusinessDate } from '@nexus/factory-domain/core/time'
import { previewNumber } from '@nexus/factory-domain/numbering/format'
import { DEFAULT_SERIES_CODE, NO_RESET_SCOPE, yearOfScope, type DocumentKind, type NumberKind } from '@nexus/factory-domain/numbering/kinds'
import { makesItself, usualPattern, usualReset } from '@nexus/factory-domain/numbering/start'
import type { CommandTools, CommandTx } from '../../core/command'
import { serverClock } from '../../core/time'
import { companyDay } from '../../core/zones'
import { insertSeries } from './series'

/**
 * The first use of a paper makes its number series. A new factory has series for the papers of one order and of buying ("Fill in the usual things"); the
 * first return, the first complaint, the first delivery a supplier announces and the report of the first accident must not be refused for want of one.
 *
 *   when   the company has NO series of the kind at all. One that a person closed stays closed, and another code (a sezionale) is never guessed.
 *   which  every document kind but the papers of the law and the PPE register (factory-domain numbering/start makesItself).
 *   shape  the one of the button and of the "New series" window: MAIN, the kind's own prefix, a new count every year, from 1; with its audit row.
 *
 * Also for a page that says before the press whether a number is there: canNumber, and firstNumberShown for the number it would be.
 */

type Reader = FactoryClient | CommandTx

/** Two first papers at once, or one beside the button, make one series: the second waits here, then reads the first one's. */
export const waitForTheOther = (tx: CommandTx, companyId: string): Promise<number> =>
  tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(concat_ws('|', 'factory.number-start', ${companyId}::text), 0))`

const seriesOf = (db: Reader, companyId: string, kind: NumberKind): Promise<number> => db.numberSeries.count({ where: { companyId, kind } })

/** Makes the company's first series of this kind in the caller's command; false: it is not one of ours to make (a law's paper, or the company has one). */
export async function makeFirstSeries(tools: Pick<CommandTools, 'tx' | 'audit' | 'now' | 'context'>, companyId: string, kind: NumberKind, date: BusinessDate): Promise<boolean> {
  if (!makesItself(kind) || (await seriesOf(tools.tx, companyId, kind)) > 0) return false
  await waitForTheOther(tools.tx, companyId)
  if ((await seriesOf(tools.tx, companyId, kind)) > 0) return true
  const reset = usualReset(kind)
  // A paper dated next year begins today's year too: else the next one dated today would find no year of its own.
  const today = await companyDay(tools.tx, companyId, tools.now)
  const year = (date < today ? date : today).slice(0, 4)
  await insertSeries(tools, { companyId, kind, code: DEFAULT_SERIES_CODE, scopeKey: reset === 'NEVER' ? NO_RESET_SCOPE : year, reset, pattern: usualPattern(kind), startValue: 1 })
  return true
}

/** Whether a paper of this kind gets a number now: an active series, or none at all where the first use makes it. */
export async function canNumber(db: Reader, companyId: string, kind: NumberKind): Promise<boolean> {
  return (await companiesThatNumber(db, [companyId], kind)).has(companyId)
}

/** The same for several companies in one read. */
export async function companiesThatNumber(db: Reader, companyIds: readonly string[], kind: NumberKind): Promise<Set<string>> {
  const rows = await db.numberSeries.findMany({ where: { companyId: { in: [...companyIds] }, kind }, select: { companyId: true, status: true } })
  const active = new Set(rows.filter((row) => row.status === 'ACTIVE').map((row) => row.companyId))
  if (!makesItself(kind)) return active
  const any = new Set(rows.map((row) => row.companyId))
  return new Set(companyIds.filter((id) => active.has(id) || !any.has(id)))
}

/** The number the first paper of this kind gets, as printed, while the company has no series of it; null: it has one, or a person makes it. */
export async function firstNumberShown(db: Reader, companyId: string, kind: DocumentKind, today?: string): Promise<string | null> {
  if (!makesItself(kind) || (await seriesOf(db, companyId, kind)) > 0) return null
  const day = today ?? (await companyDay(db, companyId, serverClock.now()))
  return previewNumber(usualPattern(kind), { value: 1, year: usualReset(kind) === 'NEVER' ? null : yearOfScope(day.slice(0, 4)) })
}
