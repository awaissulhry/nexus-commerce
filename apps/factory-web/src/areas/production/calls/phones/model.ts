import { z } from 'zod'
import { PHONE_READINESS, type PhoneReadiness } from '@nexus/factory-domain/production/calls/phone-ring'
import type { ApiClient } from '../../../../lib/api/client'

/** Which phones of the floor can ring when somebody calls for help, of one site or of all the reader's (GET /production/calls/phones, production.calls.manage). */

const phone = z.object({ deviceId: z.string(), deviceName: z.string(), person: z.string(), called: z.boolean(), readiness: z.enum(PHONE_READINESS), lastSeenAt: z.string().nullable(), lastShownAt: z.string().nullable() })
export type CallPhone = z.infer<typeof phone>
const phones = z.object({ ready: z.boolean(), sites: z.array(z.object({ site: z.object({ id: z.string(), code: z.string(), name: z.string() }), phones: z.array(phone), withoutPhone: z.number(), ringNow: z.number() })) })
export type CallPhonesAnswer = z.infer<typeof phones>

export const readPhones = (api: ApiClient, siteId: string | null): Promise<CallPhonesAnswer> => api.get('/production/calls/phones', { query: { siteId }, schema: phones })

/** The most names the first line says. */
export const NAMES_MAX = 3

export interface PhonesLine {
  /** The phones of the people whom calls for help go to. */
  readonly count: number
  readonly broken: number
  readonly names: readonly string[]
  readonly more: number
  readonly withoutPhone: number
  readonly ringNow: number
  /** Every phone: first those that cannot ring, then those that can, then the ones no call goes to. */
  readonly phones: readonly CallPhone[]
}

const rings = (readiness: PhoneReadiness): boolean => readiness === 'READY'

export function phonesLineOf(answer: CallPhonesAnswer): PhonesLine {
  const all = answer.sites.flatMap((site) => site.phones)
  const called = all.filter((one) => one.called)
  const broken = called.filter((one) => !rings(one.readiness))
  return {
    count: called.length,
    broken: broken.length,
    names: broken.slice(0, NAMES_MAX).map((one) => one.person),
    more: Math.max(0, broken.length - NAMES_MAX),
    withoutPhone: answer.sites.reduce((sum, site) => sum + site.withoutPhone, 0),
    ringNow: answer.sites.reduce((sum, site) => sum + site.ringNow, 0),
    phones: [...broken, ...called.filter((one) => rings(one.readiness)), ...all.filter((one) => !one.called)],
  }
}

/** This device of the office person: does it ring for them, and what a press led to. */
export type MineState = 'hidden' | 'off' | 'on' | 'busy' | 'rang' | 'silent' | 'denied' | 'browser' | 'failed'
