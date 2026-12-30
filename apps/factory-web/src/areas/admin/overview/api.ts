import { z } from 'zod'
import { SAFETY_STATES } from '@nexus/factory-domain/production/calls/usual'
import type { ApiClient } from '../../../lib/api/client'
import { departmentsAnswerSchema } from '../../../lib/department/use-departments'
import { address } from '../shared/api'
import { siteEmergencySchema } from '../shared/emergency/emergency'

/**
 * "Get the factory ready" (apps/factory-api platform/admin/setup): `GET /admin/setup` says what the factory has and lacks of the usual
 * things (a part is null when it is not the person's to read), `POST /admin/setup/fill` makes what the person saw in the list and
 * pressed for. Only what is missing is made; a part outside the person's rights comes back in `left`.
 */

/** A help call in the words of the factory's own list. */
const namedCall = z.object({ code: z.string(), labelIt: z.string(), labelEn: z.string() })
export type NamedCall = z.infer<typeof namedCall>

const setupSchema = z.object({
  numbers: z
    .object({
      companies: z.array(
        z.object({
          companyId: z.string(),
          code: z.string(),
          name: z.string(),
          may: z.boolean(),
          needed: z.number(),
          missing: z.array(z.object({ kind: z.string(), fiscal: z.boolean(), pattern: z.string() })),
        }),
      ),
    })
    .nullable(),
  sizes: z.object({ may: z.boolean(), lists: z.number(), missing: z.array(z.object({ code: z.string(), name: z.string() })), look: z.array(z.object({ id: z.string(), name: z.string() })).default([]) }).nullable(),
  departments: z
    .object({
      may: z.boolean(),
      departments: departmentsAnswerSchema.shape.departments,
      missingCentres: z.array(z.object({ siteId: z.string(), siteCode: z.string(), kind: z.string(), /** An older server says none. */ name: z.string().optional() })),
      missingStations: z.array(z.object({ siteId: z.string(), siteCode: z.string(), kind: z.string(), name: z.string() })),
    })
    .nullable(),
  baskets: z.object({ sites: z.array(z.object({ siteId: z.string(), companyId: z.string(), name: z.string(), on: z.boolean(), may: z.boolean() })) }).nullable(),
  places: z.object({ sites: z.array(z.object({ siteId: z.string(), companyId: z.string(), name: z.string(), places: z.number(), missing: z.array(z.object({ kind: z.string(), name: z.string() })), may: z.boolean() })) }).nullable(),
  morningRun: z.object({ usual: z.string(), sites: z.array(z.object({ siteId: z.string(), companyId: z.string(), name: z.string(), at: z.string().nullable(), may: z.boolean() })) }).nullable(),
  helpCalls: z.object({ sites: z.array(z.object({ siteId: z.string(), companyId: z.string(), name: z.string(), calls: z.number(), safety: z.enum(SAFETY_STATES), missing: z.array(namedCall), may: z.boolean() })) }).nullable(),
  addresses: z.object({ sites: z.array(z.object({ siteId: z.string(), companyId: z.string(), name: z.string(), written: z.boolean(), usual: address.nullable(), may: z.boolean() })) }).nullable(),
  shiftEnds: z.object({ sites: z.array(z.object({ siteId: z.string(), companyId: z.string(), name: z.string(), ends: z.array(z.string()), usual: z.array(z.string()), may: z.boolean() })) }).nullable(),
  emergency: z.object({ sites: z.array(siteEmergencySchema.extend({ companyId: z.string(), name: z.string(), may: z.boolean() })) }).nullable(),
  machines: z.object({ may: z.boolean(), types: z.number(), missing: z.number() }).nullable(),
  cartons: z.object({ companies: z.array(z.object({ companyId: z.string(), name: z.string(), boxes: z.number(), missing: z.array(z.object({ name: z.string(), lengthCm: z.number(), widthCm: z.number(), heightCm: z.number(), maxWeightKg: z.number() })), may: z.boolean() })) }).nullable(),
  packages: z.object({ companies: z.array(z.object({ companyId: z.string(), name: z.string(), on: z.boolean(), may: z.boolean() })) }).nullable(),
  // `ready`: the law stops the first print of one of them no more (an older server does not say it).
  products: z
    .object({ may: z.boolean(), count: z.number(), ready: z.boolean().default(true), stopped: z.object({ id: z.string(), name: z.string(), waits: z.enum(['PROTECTION', 'CERTIFICATE']), may: z.boolean() }).nullable().default(null) })
    .nullable(),
  firstBasket: z
    .object({ printed: z.boolean(), alone: z.boolean().default(false), may: z.boolean(), order: z.object({ kind: z.enum(['ORDER', 'REQUEST']), id: z.string(), state: z.enum(['DRAFT', 'SENT', 'WAITS', 'CONFIRMED']) }).nullable() })
    .nullable()
    .default(null),
  prices: z.object({ may: z.boolean(), ready: z.boolean(), draft: z.boolean(), lone: z.object({ id: z.string(), name: z.string() }).nullable().optional() }).nullable(),
  customers: z.object({ may: z.boolean(), count: z.number() }).nullable(),
  teams: z.object({ sites: z.array(z.object({ siteId: z.string(), companyId: z.string(), name: z.string(), teams: z.number(), /** An older server does not say it. */ people: z.number().optional(), may: z.boolean() })) }).nullable(),
  floorNames: z.object({ sites: z.array(z.object({ siteId: z.string(), companyId: z.string(), name: z.string(), state: z.enum(['NAMES', 'STATION', 'NO_BASIS']), inItaly: z.boolean(), may: z.boolean() })) }).nullable(),
  languages: z
    .object({
      sites: z.array(
        z.object({
          siteId: z.string(),
          companyId: z.string(),
          name: z.string(),
          locales: z.array(z.string()),
          waiting: z.array(z.object({ locale: z.string(), workers: z.number(), letter: z.boolean() })),
          may: z.boolean(),
        }),
      ),
    })
    .nullable(),
})
export type SetupAnswer = z.infer<typeof setupSchema>

export const readSetup = (api: ApiClient): Promise<SetupAnswer> => api.get('/admin/setup', { schema: setupSchema })

export interface FillBody {
  numbers?: { companyId: string; starts: { kind: string; startValue: number }[] }[]
  sizes?: boolean
  addresses?: string[]
  departments?: number[]
  workCentres?: boolean
  stations?: boolean
  baskets?: string[]
  places?: string[]
  morningRun?: string[]
  shiftEnds?: { siteId: string; ends: string[] }[]
  helpCalls?: string[]
  machines?: boolean
  cartons?: string[]
}

const fillAnswer = z.object({
  made: z.object({ addresses: z.number(), numbers: z.number(), sizes: z.number(), departments: z.number(), workCentres: z.number(), stations: z.number(), baskets: z.number(), places: z.number(), morningRun: z.number(), shiftEnds: z.number(), helpCalls: z.number(), machines: z.number(), cartons: z.number() }),
  helpCalls: z.array(z.object({ siteId: z.string(), name: z.string(), added: z.array(namedCall), safetyOn: z.boolean() })),
  left: z.array(z.string()),
})
export type FillAnswer = z.infer<typeof fillAnswer>

export const fillIn = (api: ApiClient, body: FillBody, idempotencyKey: string): Promise<FillAnswer> => api.post('/admin/setup/fill', { body, schema: fillAnswer, idempotencyKey })

/** Whether the customers of a company can ask for a package in the portal: the switch of Carriers & shipping (shipping.settings.manage). */
export const switchPackages = (api: ApiClient, companyId: string, on: boolean, idempotencyKey: string): Promise<void> =>
  api.request('PUT', '/shipping/package-rules', { body: { companyId, portalOn: on }, schema: z.object({ company: z.object({ portalOn: z.boolean() }) }), idempotencyKey }).then(() => undefined)
