import { NotFoundError } from '@nexus/factory-domain/core/errors'
import { BUSINESS_TIME_ZONE, businessDate } from '@nexus/factory-domain/core/time'
import { DEFAULT_SERIES_CODE, isFiscalKind, NO_RESET_SCOPE } from '@nexus/factory-domain/numbering/kinds'
import { missingStartKinds, usualPattern, usualReset } from '@nexus/factory-domain/numbering/start'
import { command, type CommandCaller, type CommandTools } from '../../core/command'
import type { SeriesView } from './contract'
import { insertSeries, mayManage } from './series'

/**
 * The missing number series of a company in one command (POST /numbering/series/missing; also inside "Fill in the usual things",
 * platform/admin/setup, and for a new factory's first company, platform/admin/first-company): the kinds one order needs
 * (factory-domain numbering/start) that the company has NO series of. A series that exists, open or closed, whatever its code, is
 * never touched and its kind is never made again. A fiscal kind (DDT, invoice) needs its start number in `starts`: it is a person's
 * choice (a paper booklet or another program may have used the first ones) and fixed after the first paper, so it is never guessed.
 */

export interface StartNumber {
  readonly kind: string
  readonly startValue: number
}

/** The missing series, made in the caller's command; the caller has asked numbering.manage for the company. */
export async function missingSeriesInCommand(tools: CommandTools, companyId: string, starts: readonly StartNumber[] = []): Promise<SeriesView[]> {
  const { tx, now } = tools
  // One press at a time for a company: two at once would both see the same kinds missing.
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(concat_ws('|', 'factory.number-start', ${companyId}::text), 0))`
  const missing = missingStartKinds(await tx.numberSeries.findMany({ where: { companyId }, select: { kind: true } }))
  const year = businessDate(now, BUSINESS_TIME_ZONE).slice(0, 4)
  const made: SeriesView[] = []
  for (const kind of missing) {
    const start = starts.find((entry) => entry.kind === kind)?.startValue
    if (isFiscalKind(kind) && start === undefined) continue
    const reset = usualReset(kind)
    made.push(await insertSeries(tools, { companyId, kind, code: DEFAULT_SERIES_CODE, scopeKey: reset === 'NEVER' ? NO_RESET_SCOPE : year, reset, pattern: usualPattern(kind), startValue: start ?? 1 }))
  }
  return made
}

/** numbering.makeMissing: see the header. */
export async function makeMissingSeries(caller: CommandCaller, input: { readonly companyId: string; readonly starts?: readonly StartNumber[] | undefined }, idempotencyKey?: string): Promise<{ made: SeriesView[] }> {
  mayManage(caller, input.companyId)
  const { result } = await command(caller, { name: 'numbering.makeMissing', idempotencyKey, input }, async (tools) => {
    const company = await tools.tx.company.findUnique({ where: { id: input.companyId }, select: { id: true } })
    if (!company) throw new NotFoundError('Company not found.')
    const made = await missingSeriesInCommand(tools, input.companyId, input.starts)
    tools.audit({ recordType: 'Company', recordId: company.id, companyId: company.id, after: { numberSeriesMade: made.map((row) => row.kind) } })
    return { made }
  })
  return result
}
