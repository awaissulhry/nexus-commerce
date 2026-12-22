import { z } from 'zod'
import { defineContract, id, input, output } from '@nexus/factory-domain/core/contracts'
import { PUSH_LIMITS } from '@nexus/factory-domain/notifications/preferences/push'
import { PHONE_READINESS, PHONE_TELLS } from '@nexus/factory-domain/production/calls/phone-ring'
import { CALL_STATUSES } from '@nexus/factory-domain/production/calls/rules'

/** The alarm of a person's own phone (./phone.ts), which phones can ring (./phones-list.ts), and a phone's own answer (./shown.ts). */

const phone = output({
  ready: z.boolean(),
  publicKey: z.string().nullable(),
  own: z.boolean(),
  called: z.boolean(),
  alarm: output({ state: z.enum(['ON', 'LOST', ...PHONE_TELLS]), turnedOnAt: z.string().nullable(), lastSentAt: z.string().nullable(), lastShownAt: z.string().nullable() }).nullable(),
})
const test = output({ outcome: z.enum(['SENT', 'GONE', 'FAILED']), sentAt: z.string() })

export const phoneContract = defineContract({ response: { 200: phone } })
export const phoneOnContract = defineContract({
  body: input({
    endpoint: z.string().max(PUSH_LIMITS.endpoint),
    keys: input({ p256dh: z.string().max(200), auth: z.string().max(100) }),
    /** Ring it at once, so that the person hears it. */
    test: z.boolean(),
  }),
  response: { 200: phone.extend({ test: test.nullable() }) },
})
export const phoneStateContract = defineContract({ body: input({ state: z.enum(PHONE_TELLS) }), response: { 200: phone } })
export const phoneTestContract = defineContract({ response: { 200: phone.extend({ test }) } })
export const phoneOpenedContract = defineContract({
  params: input({ callId: id() }),
  response: { 200: output({ call: output({ id: id(), status: z.enum(CALL_STATUSES), hurt: z.boolean(), replaced: z.boolean(), place: z.string().nullable(), comes: z.string().nullable(), mine: z.boolean() }).nullable() }) },
})
export const phoneShownContract = defineContract({ body: input({ shown: z.string().min(1).max(300) }), response: { 200: output({ thanks: z.literal(true) }) } })

export const phonesContract = defineContract({
  querystring: input({ siteId: id().optional() }),
  response: {
    200: output({
      ready: z.boolean(),
      sites: z.array(
        output({
          site: output({ id: id(), code: z.string(), name: z.string() }),
          phones: z.array(output({ deviceId: id(), deviceName: z.string(), person: z.string(), called: z.boolean(), readiness: z.enum(PHONE_READINESS), lastSeenAt: z.string().nullable(), lastShownAt: z.string().nullable() })),
          withoutPhone: z.number().int(),
          ringNow: z.number().int(),
        }),
      ),
    }),
  },
})
