import { z } from 'zod'
import type { ApiClient } from '../../../lib/api/client'
import { lateSchema } from '../../../lib/production/late'

/** GET /production/now/teams: every person of the site with the basket they have now, and the baskets nobody has (who has what, never how much). */

const personSchema = z.object({
  workerId: z.string(),
  employeeId: z.string().nullable(),
  name: z.string(),
  teamIds: z.array(z.string()),
  departmentIds: z.array(z.string()),
  works: z.array(z.object({ bundleId: z.string(), name: z.string(), since: z.string(), paused: z.boolean() })),
  given: z.array(z.object({ bundleId: z.string(), name: z.string() })),
  elsewhere: z.boolean(),
  free: z.boolean(),
})
export type PersonNow = z.infer<typeof personSchema>

const waitingSchema = z.object({
  bundleId: z.string(),
  code: z.string(),
  size: z.string(),
  label: z.string().nullable(),
  number: z.string(),
  departmentId: z.string().nullable(),
  since: z.string().nullable(),
  due: z.string().nullable(),
  late: lateSchema.nullable(),
  first: z.boolean(),
  teams: z.array(z.object({ id: z.string(), name: z.string() })),
})
export type Waiting = z.infer<typeof waitingSchema>

export const teamsNowSchema = z.object({ named: z.boolean(), asOf: z.string(), people: z.array(personSchema), waiting: z.array(waitingSchema) })
export type TeamsNow = z.infer<typeof teamsNowSchema>

export const readTeamsNow = (api: ApiClient, siteId: string, signal?: AbortSignal): Promise<TeamsNow> => api.get('/production/now/teams', { query: { siteId }, schema: teamsNowSchema, signal })

/** "Ask for a new team…": one card on the Today of a person who may make one. */
export const askForTeam = (api: ApiClient, body: { readonly siteId: string; readonly title: string }, key: string) =>
  api.post('/production/now/ask-team', { body, schema: z.object({ task: z.object({ id: z.string(), version: z.number() }), asked: z.string().nullable() }), idempotencyKey: key })
