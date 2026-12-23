import { z } from 'zod'
import type { RefusedAwayReason } from '@nexus/factory-domain/safety/incidents/refused-reports'
import { INCIDENT_KINDS, INVOLVEMENTS } from '@nexus/factory-domain/safety/incidents/rules'
import type { ApiClient } from '../../../../lib/api/client'

/** The reports that were refused on their way from the floor (apps/factory-api modules/safety/incidents/refused-reports.ts): when, where, which kind; no name. */
const refusedReport = z.object({
  id: z.string(),
  companyId: z.string(),
  site: z.object({ id: z.string(), code: z.string(), name: z.string() }),
  kind: z.enum(INCIDENT_KINDS),
  sentAt: z.string(),
  /** Somebody is named in it, or somebody was hurt. */
  hurt: z.boolean(),
  fromOwnPhone: z.boolean(),
  /** It was thrown off the device: nobody of the safety people read it all the same. */
  thrownAway: z.boolean(),
  canReport: z.boolean(),
})
export type RefusedReport = z.infer<typeof refusedReport>
const listed = z.object({ reports: z.array(refusedReport), more: z.boolean() })
export type RefusedReports = z.infer<typeof listed>

const seg = (value: string) => encodeURIComponent(value)
export const readRefusedReports = (api: ApiClient, siteId: string | null) => api.get(`/safety/incidents/refused${siteId ? `?siteId=${seg(siteId)}` : ''}`, { schema: listed })

const opened = z.object({
  report: z.object({
    id: z.string(),
    kind: z.enum(INCIDENT_KINDS),
    sentAt: z.string(),
    sender: z.string().nullable(),
    where: z.string(),
    what: z.string().nullable(),
    people: z.array(z.object({ name: z.string(), unnamed: z.boolean(), fromOutside: z.boolean(), involvement: z.enum(INVOLVEMENTS) })),
    why: z.string(),
  }),
  recorded: z.boolean(),
})
export type OpenedRefused = z.infer<typeof opened>['report']
/** The report itself (the opening is recorded first, then the values). */
export const openRefusedReport = async (api: ApiClient, id: string) => (await api.post(`/safety/incidents/refused/${seg(id)}/open`, { schema: opened })).report

/** The incident is made of it, with everything the device sent that still holds. */
export const reportFromRefused = async (api: ApiClient, id: string, idempotencyKey: string) =>
  (await api.post(`/safety/incidents/refused/${seg(id)}/report`, { schema: z.object({ incident: z.object({ id: z.string(), number: z.string() }) }), idempotencyKey })).incident

const waits = z.object({ refusedId: z.string(), waits: z.boolean() })
export const putRefusedAway = (api: ApiClient, id: string, reason: RefusedAwayReason, idempotencyKey: string) => api.post(`/safety/incidents/refused/${seg(id)}/put-away`, { body: { reason }, schema: waits, idempotencyKey })
export const bringRefusedBack = (api: ApiClient, id: string, idempotencyKey: string) => api.post(`/safety/incidents/refused/${seg(id)}/bring-back`, { schema: waits, idempotencyKey })
