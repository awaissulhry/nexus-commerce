import type { BusinessDate } from '@nexus/factory-domain/core/time'
import { ForbiddenError, NotFoundError, UnauthenticatedError } from '@nexus/factory-domain/core/errors'
import { isUuid } from '@nexus/factory-domain/core/ids'
import type { ScopeFilter, Viewer } from '@nexus/factory-domain/insights/attention'
import type { CommandCaller } from '../../core/command'
import { actorOf, type OfficeContext } from '../../core/context'
import { serverClock } from '../../core/time'
import { dayToSay, groupToday, sitesToday, zoneToSay, type GroupToday } from '../../core/today'

/**
 * Who Today is for (B-W1-52): an office person, at this moment. Floor, portal and link sessions are refused by the
 * manifest's audience; the system never calls these routes.
 */
export function officeContextOf(caller: Pick<CommandCaller, 'factoryContext'>): OfficeContext {
  const context = caller.factoryContext
  if (!context) throw new UnauthenticatedError()
  if (context.audience !== 'office') throw new ForbiddenError()
  return context
}

/** The person with the clocks of what they read: a row is late on the day of ITS company, work on that of its plant; `today` and `zone` are the ones all companies share. */
export interface OfficeViewer extends Viewer {
  readonly zone: string
  readonly days: GroupToday
  readonly sites: GroupToday
}

export async function viewerOf(caller: CommandCaller): Promise<OfficeViewer> {
  const context = caller.factoryContext
  if (!context) throw new UnauthenticatedError()
  if (context.audience !== 'office') throw new ForbiddenError()
  const now = serverClock.now()
  const { days, sites } = await caller.withClient(async (db) => ({ days: await groupToday(db, now), sites: await sitesToday(db, now) }))
  return { actor: actorOf(context), personId: context.actorId, today: dayToSay(days), zone: zoneToSay(days), days, sites, now }
}

/** Today at the plant or the company a figure is asked for; without one, the day all of them share. */
export const placeToday = (caller: CommandCaller, place: { readonly companyId?: string | null | undefined; readonly siteId?: string | null | undefined }): Promise<BusinessDate> =>
  caller.withClient(async (db) => (place.siteId ? dayToSay(await sitesToday(db, serverClock.now()), place.siteId) : dayToSay(await groupToday(db, serverClock.now()), place.companyId)))

/** The page's company and site filters; a site is read for its company (a site of another tenant is not found). */
export async function scopeFilterOf(caller: CommandCaller, query: { readonly companyId?: string | undefined; readonly siteId?: string | undefined }): Promise<ScopeFilter> {
  if (!query.siteId) return { companyId: query.companyId }
  const siteId = query.siteId
  const site = isUuid(siteId) ? await caller.withClient((db) => db.site.findUnique({ where: { id: siteId }, select: { id: true, companyId: true } })) : null
  if (!site) throw new NotFoundError('Site not found.')
  return { companyId: query.companyId, site }
}
