import { emergencyStart } from '@nexus/factory-domain/safety/incidents/emergency'
import type { Reader } from './store'

/** The number to call for a person who is badly hurt, by the country the site stands in (its address, else its company). */
export async function siteNumberOf(db: Reader, siteId: string): Promise<string> {
  const site = await db.site.findUnique({ where: { id: siteId }, select: { address: true, company: { select: { country: true } } } })
  const own = site?.address && typeof site.address === 'object' ? (site.address as { country?: unknown }).country : null
  return emergencyStart(typeof own === 'string' && own.trim() !== '' ? own : site?.company.country)
}
