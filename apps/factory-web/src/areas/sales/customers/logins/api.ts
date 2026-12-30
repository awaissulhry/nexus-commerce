import { z } from 'zod'
import { CAPABILITIES, PARTNER_KINDS } from '@nexus/factory-domain/auth/partners/kinds'
import { LOGIN_STATES } from '@nexus/factory-domain/auth/partners/logins'
import type { ApiClient } from '../../../../lib/api/client'

/** `GET /partners/logins`: who can sign in, organisation by organisation, each person in one state. */

const login = z.object({
  id: z.string(),
  displayName: z.string(),
  email: z.string(),
  phone: z.string().nullable(),
  locale: z.enum(['it', 'en']),
  kind: z.enum(PARTNER_KINDS).nullable(),
  status: z.enum(['INVITED', 'ACTIVE', 'SUSPENDED', 'DEACTIVATED']),
  state: z.enum(LOGIN_STATES),
  roleKey: z.string().nullable(),
  seesPrices: z.boolean(),
  admin: z.boolean(),
  capabilities: z.array(z.enum(CAPABILITIES)),
  /** The first visit; null: never came in. */
  since: z.string().nullable(),
  invitedAt: z.string().nullable(),
  last: z.object({ at: z.string(), device: z.string().nullable(), place: z.string().nullable() }).nullable(),
  link: z.object({ kind: z.enum(['INVITATION', 'PASSWORD']), sentAt: z.string(), by: z.string().nullable(), expiresAt: z.string() }).nullable(),
  askedAt: z.string().nullable(),
  paused: z.object({ since: z.string().nullable(), by: z.string().nullable() }).nullable(),
  accessUntil: z.string().nullable(),
  heldBy: z.enum(['OFFICE', 'OTHER_ORGANISATION', 'FREE']).nullable(),
  way: z.enum(['INVITATION', 'PASSWORD', 'SIGN_IN']).nullable(),
  version: z.number(),
})
export type Login = z.infer<typeof login>

const brand = z.object({
  party: z.object({ id: z.string(), code: z.string(), name: z.string(), country: z.string() }),
  kinds: z.array(z.enum(PARTNER_KINDS)),
  customer: z.boolean(),
  closed: z.boolean(),
  portalOn: z.boolean(),
  settingsVersion: z.number(),
  may: z.object({ invite: z.boolean(), manage: z.boolean(), preview: z.boolean() }),
  /** The company whose missing portal rules keep an invitation back; null: nothing does. */
  rulesMissingAt: z.string().nullable(),
  contact: z.object({ name: z.string(), email: z.string(), phone: z.string().nullable(), language: z.enum(['it', 'en']) }).nullable(),
  /** A supplier or a workshop where nobody gets our orders by e-mail yet, and this person may say who does. */
  nobodyGetsOrders: z.boolean(),
  people: z.array(login),
})
export type LoginBrand = z.infer<typeof brand>

const answer = z.object({
  mailReady: z.boolean(),
  codeUntil: z.string().nullable(),
  /** The companies whose portal rules are not published, for who gives logins there. */
  rulesMissing: z.array(z.object({ company: z.object({ id: z.string(), name: z.string() }), mayPublish: z.boolean(), ask: z.object({ id: z.string(), name: z.string() }).nullable() })),
  brands: z.array(brand),
})
export type Logins = z.infer<typeof answer>

/** Every organisation the reader may see; `partyId`: that one. */
export const readLogins = (api: ApiClient, partyId: string | null, signal?: AbortSignal): Promise<Logins> => api.get('/partners/logins', { query: { partyId: partyId ?? undefined }, schema: answer, signal })
