import { z } from 'zod'
import { emergencyText } from '@nexus/factory-domain/safety/incidents/emergency'
import type { ApiClient } from '../../../../lib/api/client'

/**
 * The number to call when someone is badly hurt, per site (platform/auth/floor/emergency.ts): the floor shows it on its red page, before
 * anything else and also with no network. A site starts with the number of its country; the office says once that it is right ("Get the
 * factory ready"), or types another one. Both are the same press: PUT /auth/floor/sites/:siteId/emergency { number }.
 */
export const siteEmergencySchema = z.object({ siteId: z.string(), number: z.string(), start: z.string(), confirmed: z.boolean() })
export type SiteEmergency = z.infer<typeof siteEmergencySchema>

/** A site's number as the setup read names it: whose it is, and whether the reader may answer. */
export interface EmergencySite extends SiteEmergency {
  readonly name: string
  readonly may: boolean
}

export const putEmergency = (api: ApiClient, siteId: string, number: string): Promise<SiteEmergency> =>
  api.request('PUT', `/auth/floor/sites/${encodeURIComponent(siteId)}/emergency`, { body: { number }, schema: siteEmergencySchema })

/** Why the typed number cannot be saved (a key of `factory-setup`), or null. */
export const numberHeld = (typed: string): string | null => (emergencyText(typed) === null ? 'emergency.bad' : null)

/** The site the point speaks of: the first one nobody said yes for, one the reader may answer before the others. */
export const askedSite = <Site extends EmergencySite>(sites: readonly Site[]): Site | null => {
  const open = sites.filter((site) => !site.confirmed)
  return open.find((site) => site.may) ?? open[0] ?? null
}
