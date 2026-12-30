import { NotFoundError } from '@nexus/factory-domain/core/errors'
import { addDays } from '@nexus/factory-domain/production/labour/rules'
import { STANDARD_REVIEW } from '@nexus/factory-domain/people/efficiency/rules'
import { businessDate } from '@nexus/factory-domain/core/time'
import type { Permission } from '@nexus/factory-domain/core/permissions'
import { actorOf, type OfficeContext } from '../../../core/context'
import { assertEveryParty } from '../../production/work-orders/scope'
import { siteFor } from '../attendance/access'
import { refusePersonKeys } from '../privacy/groups'
import type { DayRange, Reader, SiteLines } from './store'

/**
 * What every efficiency read asks first. A person key never reaches a figures read (Owner answer W1; Statuto dei Lavoratori
 * art. 4): 400 in words. A line of another site is not found.
 */

export interface PersonKeys {
  readonly employeeId?: string | undefined
  readonly workerId?: string | undefined
  readonly groupBy?: string | undefined
}

export function refuseAnyPerson(query: PersonKeys): void {
  refusePersonKeys({ filters: [...(query.employeeId !== undefined ? ['employeeId'] : []), ...(query.workerId !== undefined ? ['workerId'] : [])], groupBy: query.groupBy ? [query.groupBy] : [] })
}

export function requireLine(setup: SiteLines, lineId: string | undefined): void {
  if (lineId !== undefined && !setup.lines.has(lineId)) throw new NotFoundError('Production line not found.')
}

/**
 * The site of what names its products by style (planned against actual by operation, the standard review and its decision): it mixes the customers'
 * products, so it is for who reaches every customer there; anyone else is refused in the words of every such view.
 */
export async function siteOfEveryCustomer(db: Reader, context: OfficeContext, siteId: string, permission: Permission) {
  const site = await siteFor(db, context, siteId, [permission])
  assertEveryParty(actorOf(context), permission, { companyId: site.companyId, siteId: site.id })
  return site
}

/** The days the standard review looks at, up to today in the site's zone. */
export function reviewWindow(timeZone: string, now: Date): DayRange {
  const to = businessDate(now, timeZone)
  return { from: addDays(to, 1 - STANDARD_REVIEW.windowDays), to }
}
