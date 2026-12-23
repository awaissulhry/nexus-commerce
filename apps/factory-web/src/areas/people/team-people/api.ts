import { z } from 'zod'
import type { ApiClient } from '../../../lib/api/client'

/** A team and who is in it, in one press (apps/factory-api modules/people/teams/people.ts). */

export interface PickedPerson {
  readonly employeeId?: string
  readonly workerId?: string
  readonly leads?: true
}

const team = z.object({
  id: z.string(),
  name: z.string(),
  version: z.number(),
  lead: z.object({ employeeId: z.string(), name: z.string() }).nullable(),
  members: z.array(z.object({ employeeId: z.string(), name: z.string() })),
})
const answer = z.object({ team, came: z.array(z.string()), recordsMade: z.number() })
export type Brought = z.infer<typeof answer>

const seg = encodeURIComponent
export const makeTeam = (api: ApiClient, body: { readonly siteId: string; readonly name: string; readonly people: readonly PickedPerson[] }, idempotencyKey: string) =>
  api.post('/people/teams/with-people', { body, schema: answer, idempotencyKey })
export const bringPeople = (api: ApiClient, teamId: string, people: readonly PickedPerson[], idempotencyKey: string) => api.post(`/people/teams/${seg(teamId)}/people`, { body: { people }, schema: answer, idempotencyKey })

const one = z.object({ team })
export const readTeam = (api: ApiClient, teamId: string) => api.get(`/people/teams/${seg(teamId)}`, { schema: one }).then((read) => read.team)
export const setLead = (api: ApiClient, at: { readonly id: string; readonly version: number }, employeeId: string | null, idempotencyKey: string) =>
  api.request('PUT', `/people/teams/${seg(at.id)}/lead`, { body: { version: at.version, employeeId }, schema: one, idempotencyKey }).then((read) => read.team)
export const putAway = (api: ApiClient, at: { readonly id: string; readonly version: number }, idempotencyKey: string) => api.post(`/people/teams/${seg(at.id)}/archive`, { body: { version: at.version }, schema: one, idempotencyKey })
