import type { FactoryClient } from '@nexus/factory-db'
import { emergencyNumberOf, emergencyStart } from '@nexus/factory-domain/safety/incidents/emergency'
import type { CommandTx } from '../../../core/command'

/**
 * A site's emergency number (FloorSettings.emergencyNumber; factory-domain safety/incidents/emergency): the floor's red page shows it before
 * anything else, also with no network, so it travels with the device's and the person's own answer (GET /floor/device, /floor/me). The
 * office says once that it is right (PUT /auth/floor/sites/:siteId/emergency), or types another one.
 */

const SITE = { id: true, address: true, company: { select: { country: true } } } as const

export interface SiteEmergency {
  readonly siteId: string
  /** The number the floor shows now. */
  readonly number: string
  /** What the site starts with, by its country. */
  readonly start: string
  /** Someone of the office said that it is right. */
  readonly confirmed: boolean
}

const countryOf = (site: { readonly address: unknown; readonly company: { readonly country: string } }): string => {
  const own = site.address && typeof site.address === 'object' ? (site.address as { country?: unknown }).country : null
  return typeof own === 'string' && own.trim() !== '' ? own : site.company.country
}

/** The numbers of these sites. */
export async function emergencyOf(client: FactoryClient | CommandTx, siteIds: readonly string[]): Promise<Map<string, SiteEmergency>> {
  if (siteIds.length === 0) return new Map()
  const [sites, settings] = await Promise.all([
    client.site.findMany({ where: { id: { in: [...siteIds] } }, select: SITE }),
    client.floorSettings.findMany({ where: { id: { in: [...siteIds] } }, select: { id: true, emergencyNumber: true, emergencyConfirmedAt: true } }),
  ])
  const own = new Map(settings.map((row) => [row.id, row]))
  return new Map(
    sites.map((site) => {
      const row = own.get(site.id)
      const country = countryOf(site)
      return [site.id, { siteId: site.id, number: emergencyNumberOf(row?.emergencyNumber, country), start: emergencyStart(country), confirmed: Boolean(row?.emergencyConfirmedAt) }]
    }),
  )
}

/** The number of one site, for its floor. */
export const siteEmergencyNumber = async (client: FactoryClient | CommandTx, siteId: string): Promise<string> => (await emergencyOf(client, [siteId])).get(siteId)?.number ?? emergencyStart(null)
