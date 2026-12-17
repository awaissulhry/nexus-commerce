import { z } from 'zod'
import type { ApiClient } from '../../../lib/api/client'
import type { HandRequest } from '../../../lib/team-hand/requests'
import { departmentSchema } from '../baskets/api'

/**
 * S5 N25 in the office (apps/factory-api production/baskets/hands-contract.ts): who has what — a team's people and their baskets
 * (`teamId`: the person window of Production › Teams), or the people of a basket's site with their state (`bundleId`: the basket window's
 * "Give it to"). The same shape as the leader's phone reads, so lib/team-hand draws both. The acts themselves are lib/team-hand/requests.
 */

const picture = z
  .object({ fileId: z.string(), src: z.string().nullable() })
  .nullable()
  .transform((ref) => (ref?.src ? { fileId: ref.fileId, src: ref.src } : null))

const givenTo = z.object({ name: z.string(), mine: z.boolean(), assignmentId: z.string(), version: z.number().int(), wholeStep: z.boolean(), at: z.string().nullable(), by: z.string().nullable() })

const department = departmentSchema.nullable().transform((row) => (row ? { ...row, shortName: row.shortName ?? null, nameI18n: row.nameI18n ?? null, status: row.status ?? null } : null))

const basketRow = z.object({
  bundleId: z.string(),
  code: z.string(),
  picture,
  label: z.string().nullable(),
  pieces: z.number().int().nullable(),
  step: z.object({ operationId: z.string().nullable(), department }),
  state: z.enum(['WAITING', 'WORKING', 'PAUSED']),
  givenTo: givenTo.nullable(),
})
export type OfficeHandBasket = z.infer<typeof basketRow>

const person = z.object({
  key: z.string(),
  employeeId: z.string().nullable(),
  name: z.string().nullable(),
  holds: z.object({ bundleId: z.string(), code: z.string() }).nullable(),
  elsewhere: z.boolean(),
  working: z.array(z.string()),
  given: z.array(z.string()),
  otherGiven: z.boolean(),
  signedIn: z.boolean().nullable(),
  signedInAt: z.string().nullable(),
})
export type OfficeHandPerson = z.infer<typeof person>

export const officeHandsSchema = z.object({
  team: z.object({ id: z.string(), name: z.string() }).nullable(),
  named: z.boolean(),
  orders: z.array(z.object({ salesOrderId: z.string().nullable(), customerCode: z.string().nullable(), picture, baskets: z.array(basketRow), subject: z.string().nullable(), number: z.string().nullable(), due: z.string().nullable() })),
  people: z.array(person),
  more: z.boolean(),
})
export type OfficeHands = z.infer<typeof officeHandsSchema>

export const readHands = (api: ApiClient, about: { readonly teamId: string } | { readonly bundleId: string }, signal?: AbortSignal): Promise<OfficeHands> =>
  api.get('/production/baskets/hands', { query: { ...about }, schema: officeHandsSchema, signal })

/** One hand act through the office's client (lib/team-hand/requests: the same paths and bodies as the phone). */
export const sendHand = <T>(api: ApiClient, request: HandRequest<T>): Promise<T> => api.request(request.method, request.path, { body: request.body ?? {}, schema: request.schema, ...(request.idempotencyKey ? { idempotencyKey: request.idempotencyKey } : {}) })
