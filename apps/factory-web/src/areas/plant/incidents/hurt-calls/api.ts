import { z } from 'zod'
import type { NoReportReason } from '@nexus/factory-domain/safety/incidents/hurt-calls'
import { INCIDENT_KINDS, INCIDENT_STATUSES } from '@nexus/factory-domain/safety/incidents/rules'
import type { ApiClient } from '../../../../lib/api/client'
import { addressOf, downloadOut } from '../api'

/** The calls for a hurt person that wait for a report (apps/factory-api modules/safety/incidents/hurt-calls.ts): when, where, until when; no name. */
const ref = z.object({ id: z.string(), code: z.string(), name: z.string() })
const hurtCall = z.object({
  id: z.string(),
  companyId: z.string(),
  site: ref,
  calledAt: z.string(),
  closedAt: z.string().nullable(),
  /** Nobody closed it, and no phone rings for it any more: first it is closed here. */
  stillOpen: z.boolean(),
  /** They called twice for one person, and took the last call back. */
  calledTwice: z.boolean(),
  /** Somebody else than the caller said that it was a mistake. */
  calledOff: z.boolean(),
  /** The caller took it back when somebody stood there already. */
  takenBack: z.boolean(),
  /** Said to be a mistake by who called, as far as anybody can tell: the first question is whether it was. (An older API does not say it.) */
  mistake: z.boolean().default(false),
  /** Who called, the words and the files may be opened (each opening is recorded). */
  canOpen: z.boolean(),
  came: z.array(z.object({ name: z.string().nullable(), office: z.boolean(), at: z.string(), here: z.string().nullable(), withdrew: z.boolean() })),
  station: ref.nullable(),
  place: z.string().nullable(),
  dueAt: z.string(),
  law: z.string().nullable(),
  callerKnown: z.boolean(),
  reports: z.array(z.object({ id: z.string(), number: z.string(), kind: z.enum(INCIDENT_KINDS), occurredAt: z.string(), version: z.number().int() })),
  canReport: z.boolean(),
  canAnswer: z.boolean(),
})
export type HurtCall = z.infer<typeof hurtCall>
const listed = z.object({ calls: z.array(hurtCall), more: z.boolean() })
export type HurtCalls = z.infer<typeof listed>

export const readHurtCalls = (api: ApiClient, siteId: string | null) => api.get(`/safety/incidents/calls${siteId ? `?siteId=${encodeURIComponent(siteId)}` : ''}`, { schema: listed })

const seg = (value: string) => encodeURIComponent(value)
export const sayNoReport = (api: ApiClient, callId: string, reason: NoReportReason, idempotencyKey: string) => api.post(`/safety/incidents/calls/${seg(callId)}/no-report`, { body: { reason }, schema: z.object({ callId: z.string() }), idempotencyKey })
/** One that nobody closed is closed; then it asks for its report as every other one. */
export const closeHurtCall = (api: ApiClient, callId: string, idempotencyKey: string) => api.post(`/safety/incidents/calls/${seg(callId)}/close`, { schema: z.object({ callId: z.string() }), idempotencyKey })
export const takeBackNoReport = (api: ApiClient, callId: string, idempotencyKey: string) => api.post(`/safety/incidents/calls/${seg(callId)}/no-report/take-back`, { schema: z.object({ callId: z.string() }), idempotencyKey })

const changed = z.object({ incident: z.object({ id: z.string(), version: z.number().int(), status: z.enum(INCIDENT_STATUSES).optional() }) })
/** The report of that number is the one of this call (null: it is not). */
export const setReportCall = async (api: ApiClient, incidentId: string, body: { version: number; callId: string | null }, idempotencyKey: string) => (await api.post(`/safety/incidents/${seg(incidentId)}/from-call`, { body, schema: changed, idempotencyKey })).incident

const opened = z.object({
  calls: z.array(
    z.object({
      id: z.string(),
      calledAt: z.string(),
      caller: z.string().nullable(),
      words: z.string().nullable(),
      answer: z.string().nullable(),
      files: z.array(z.object({ id: z.string(), name: z.string(), kind: z.string(), contentType: z.string() })),
      erased: z.boolean(),
    }),
  ),
  recorded: z.boolean(),
})
export type OpenedCalls = z.infer<typeof opened>
/** Who called and what was said, every call of the same accident (POST …/calls/:id/open: the opening is recorded first, then the values). */
export const openHurtCall = (api: ApiClient, callId: string) => api.post(`/safety/incidents/calls/${seg(callId)}/open`, { schema: opened })
/** One of its photos or voice notes (a COPY recorded, then an address of 60 seconds). */
export const hurtCallFileAddress = async (api: ApiClient, callId: string, fileId: string) => addressOf((await api.post(`/safety/incidents/calls/${seg(callId)}/files/${seg(fileId)}/open`, { schema: downloadOut })).download.url)
