import { z } from 'zod'
import { REPAIR_ACTS, REPAIR_STATES, type RepairFound } from '@nexus/factory-domain/plant/repairs/rules'
import type { ApiClient } from '../../../lib/api/client'
import { MACHINE_STATUSES } from '../_shared/api'

/** Machines & safety › Repairs (apps/factory-api modules/plant/repairs): the list and one route for each press. */

const seg = encodeURIComponent
const place = z.object({ code: z.string(), name: z.string() })
const kind = z.object({ code: z.string(), labelIt: z.string(), labelEn: z.string() })
export const ASKED = ['OPEN', 'PENDING_APPROVAL', 'CONVERTED', 'REJECTED', 'CANCELLED'] as const

const repair = z.object({
  id: z.string(),
  siteId: z.string(),
  siteCode: z.string(),
  machine: z.object({ id: z.string(), assetNumber: z.string(), kind, make: z.string().nullable(), status: z.enum(MACHINE_STATUSES) }).nullable(),
  station: place.nullable(),
  line: place.nullable(),
  workCentre: place.nullable(),
  state: z.enum(REPAIR_STATES),
  notSafe: z.boolean(),
  standsSince: z.string().nullable(),
  symptom: kind.nullable(),
  words: z.string().nullable(),
  reportedAt: z.string(),
  reportedBy: z.string().nullable(),
  workerHidden: z.boolean(),
  otherReports: z.number(),
  photos: z.array(z.object({ fileId: z.string() })),
  who: z.string().nullable(),
  mine: z.boolean(),
  since: z.string().nullable(),
  waitsFor: z.object({ part: z.string().nullable(), asked: z.object({ status: z.enum(ASKED), comesOn: z.string().nullable() }).nullable() }).nullable(),
  done: z.object({ at: z.string(), words: z.string().nullable(), minutes: z.number().nullable(), nothingFound: z.boolean() }).nullable(),
  job: z.object({ id: z.string(), number: z.string(), version: z.number(), dueAt: z.string().nullable() }).nullable(),
  requestId: z.string().nullable(),
  callId: z.string().nullable(),
  machinesThere: z.array(z.object({ id: z.string(), assetNumber: z.string() })),
  acts: z.array(z.enum(REPAIR_ACTS)),
})
export type Repair = z.infer<typeof repair>

export const repairsSchema = z.object({
  asOf: z.string(),
  repairs: z.array(repair),
  more: z.boolean(),
  tiles: z.object({ locked: z.number(), inWork: z.number(), nobodyGoes: z.number(), checksDue: z.number(), machinesWork: z.number(), machines: z.number() }),
  may: z.object({ askToBuy: z.boolean(), report: z.boolean() }),
})
export type Repairs = z.infer<typeof repairsSchema>

const acted = z.object({ repairId: z.string(), machineId: z.string(), jobNumber: z.string().nullable() })
export type Acted = z.infer<typeof acted>

export const readRepairs = (api: ApiClient, siteId: string | null, signal?: AbortSignal) => api.get('/plant/repairs', { query: { siteId: siteId ?? undefined }, schema: repairsSchema, signal })

const press = (api: ApiClient, repairId: string, act: string, body: Record<string, unknown>, idempotencyKey: string) => api.post(`/plant/repairs/${seg(repairId)}/${act}`, { body, schema: acted, idempotencyKey })

export const go = (api: ApiClient, id: string, machineId: string | null, key: string) => press(api, id, 'go', machineId ? { machineId } : {}, key)
export const notGoing = (api: ApiClient, id: string, key: string) => press(api, id, 'not-going', {}, key)
export const waits = (api: ApiClient, id: string, body: { part: string; partRequestId?: string }, key: string) => press(api, id, 'wait', body, key)
export const partHere = (api: ApiClient, id: string, key: string) => press(api, id, 'part-here', {}, key)
export const worksAgain = (api: ApiClient, id: string, body: { found: RepairFound; done?: string; checked?: string }, key: string) => press(api, id, 'works-again', body, key)
export const openAgain = (api: ApiClient, id: string, key: string) => press(api, id, 'open-again', {}, key)
/** A technician's hand-back that the office closes (the job's own route). */
export const closeRepair = (api: ApiClient, job: { readonly id: string; readonly version: number }, key: string) => api.post(`/plant/jobs/${seg(job.id)}/close`, { body: { version: job.version }, schema: z.object({ job: z.object({ id: z.string() }) }), idempotencyKey: key })
