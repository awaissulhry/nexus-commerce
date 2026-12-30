import { z } from 'zod'
import { CAPABILITIES, PARTNER_KINDS } from '@nexus/factory-domain/auth/partners/kinds'
import { LIMITS_ASK_KINDS, PRODUCTION_REQUEST_KINDS, type LimitsAskKind } from '@nexus/factory-domain/production-brand/kinds' // F-PR-07; B-SA-005b: + DESIGN
import { PRODUCTION_SHARE_LEVELS, type ProductionShareLevel } from '@nexus/factory-domain/production-brand/levels' // F-PR-07
import type { ApiClient } from '../../../../lib/api/client'

/**
 * The partner organisations' calls (B-W2b-180 on B-W2b-162's API, platform/auth/partners; B-W2b-167's office requests,
 * platform/portal/tasks): one place for the customer's and the supplier's Portal access tab, Admin › Users "Partners" and
 * the user record's Partner organisation. Each answer is checked against its shape; no money anywhere (a role says only
 * whether it sees prices). Only containers call these.
 */

export const PARTNER_STATUSES = ['INVITED', 'ACTIVE', 'SUSPENDED', 'DEACTIVATED'] as const
export type PartnerStatus = (typeof PARTNER_STATUSES)[number]
export type PartnerKind = (typeof PARTNER_KINDS)[number]
export type Capability = (typeof CAPABILITIES)[number]

const capability = z.enum(CAPABILITIES)
const kind = z.enum(PARTNER_KINDS)

const partnerRole = z.object({
  key: z.string(),
  kind,
  name: z.string(),
  description: z.string(),
  seesPrices: z.boolean(),
  admin: z.boolean(),
  capabilities: z.object({ allowed: z.array(capability), byDefault: z.array(capability) }),
  offered: z.boolean(),
  // B-CP-011: (follow-up 15) only the Owner gives it from the office (a guest's role that sees prices — the Accountant).
  // Absent from an older answer: nothing held before the click (the API's 403 stays the wall, partnerProblem says it).
  ownerGives: z.boolean().optional(),
})
export type PartnerRole = z.infer<typeof partnerRole>

const partnerPerson = z.object({
  id: z.string(),
  displayName: z.string(),
  email: z.string(),
  kind: kind.nullable(),
  status: z.enum(PARTNER_STATUSES),
  roleKey: z.string().nullable(),
  roleName: z.string().nullable(),
  seesPrices: z.boolean(),
  admin: z.boolean(),
  capabilities: z.array(capability),
  accessUntil: z.string().nullable(),
  accessEndsSoon: z.boolean(),
  lastSignInAt: z.string().nullable(),
  invitation: z.object({ id: z.string(), expiresAt: z.string() }).nullable(),
  /** Their own admin asked for them at an address somebody else holds (FREE: nobody any more): no mail went, they cannot sign in. */
  heldBy: z.enum(['OFFICE', 'OTHER_ORGANISATION', 'FREE']).nullish(),
  version: z.number(),
})
export type PartnerPerson = z.infer<typeof partnerPerson>

// F-CP-155: + mtmDraftsOn (the API's B-CP-078: a customer may keep made-to-measure lines in its portal drafts; on by default — absent
// from an older answer: on, the column's default).
const settings = z.object({ portalOn: z.boolean(), maxUsers: z.number().nullable(), allowedRoleKeys: z.array(z.string()), mtmDraftsOn: z.boolean().optional(), version: z.number() })
export type PortalSettings = z.infer<typeof settings>
const seats = z.object({ taken: z.number(), max: z.number().nullable() })
export type Seats = z.infer<typeof seats>

const partnerParty = z.object({ id: z.string(), code: z.string(), name: z.string(), /** Absent from an older answer: Italy. */ country: z.string().optional(), roles: z.array(z.string()), status: z.string(), companyId: z.string().nullable() })
export type PartnerParty = z.infer<typeof partnerParty>

export const portalAccessSchema = z.object({
  party: partnerParty,
  kinds: z.array(kind),
  settings,
  seats,
  roles: z.array(partnerRole),
  people: z.array(partnerPerson),
  termsInForce: z.boolean().nullable(),
  /** The portal rules of the company an invitation is for are not published: who may change that. Null or absent: nothing to say. */
  rulesMissing: z.object({ company: z.object({ id: z.string(), name: z.string() }), mayPublish: z.boolean(), ask: z.object({ id: z.string(), name: z.string() }).nullable() }).nullable().optional(),
  // B-CP-011: (follow-up 15) the reader gives a role only the Owner gives: true only for a live holder of the Owner role (a yes/no).
  mayGivePriceRole: z.boolean().optional(),
  /** Glitch hunt C1: whether a portal mail can go now; false → sign-in links by hand (absent, an older API: it can). */
  mailReady: z.boolean().optional(),
})
export type PortalAccess = z.infer<typeof portalAccessSchema>

const organisation = z.object({
  party: partnerParty,
  kinds: z.array(kind),
  portalOn: z.boolean(),
  maxUsers: z.number().nullable(),
  people: z.object({ active: z.number(), invited: z.number(), suspended: z.number() }),
  accessEndingSoon: z.number(),
})
export type Organisation = z.infer<typeof organisation>
export const organisationsSchema = z.object({
  organisations: z.array(organisation),
  counts: z.object({ organisations: z.number(), people: z.number(), accessEndingSoon: z.number() }),
})
export type Organisations = z.infer<typeof organisationsSchema>

const enc = encodeURIComponent
const party = (partyId: string) => `/partners/${enc(partyId)}`
const person = (partyId: string, userId: string) => `${party(partyId)}/people/${enc(userId)}`

/** GET /partners — the partner organisations, with the counts of Admin › Users ("Partners (n)", "Access ends soon"). */
export const listOrganisations = (api: ApiClient) => api.get('/partners', { schema: organisationsSchema })

/** GET /partners/:partyId — a party's Portal access: its switch and limits, the roles of its portals, its people. */
export const getPortalAccess = (api: ApiClient, partyId: string) => api.get(party(partyId), { schema: portalAccessSchema })

export interface SettingsBody {
  portalOn?: boolean
  maxUsers?: number | null
  allowedRoleKeys?: string[]
  /** F-CP-155: made-to-measure lines in the customer's portal drafts (the same save, the same fresh code). */
  mtmDraftsOn?: boolean
  /** The version read (0: no settings row yet). */
  version: number
}
export const changeSettings = (api: ApiClient, partyId: string, body: SettingsBody, idempotencyKey: string) =>
  api.post(`${party(partyId)}/settings`, { body, idempotencyKey, schema: z.object({ settings, seats }) })

export interface InviteBody {
  email: string
  displayName: string
  locale?: 'it' | 'en'
  kind?: PartnerKind
  roleKey: string
  capabilities?: Capability[]
  accessUntil?: string | null
  /** The portal is off and had people: this invitation switches it on for all of them (said in the window). */
  openPortal?: boolean
  /** This address has an open invitation: this one takes its place, the old link stops (said in the window). */
  replace?: boolean
  /** A supplier's person: our orders go to this address too. */
  getsOrders?: boolean
}
const invited = z.object({
  invitation: z.object({ id: z.string(), userId: z.string(), email: z.string(), expiresAt: z.string(), roleKeys: z.array(z.string()), accessUntil: z.string().nullable(), version: z.number().optional() }),
  /** `not_sent` (no mail went); `link` (no mail can go) / `link_given` (a repeat). `link`: the first visit's own link, answered once. */
  delivery: z.enum(['sent', 'not_sent', 'link', 'already_sent', 'link_given']),
  link: z.string().optional(),
})
export type Invited = z.infer<typeof invited>
export const invitePartner = (api: ApiClient, partyId: string, body: InviteBody, idempotencyKey: string) => api.post(`${party(partyId)}/people`, { body, idempotencyKey, schema: invited })
export const resendInvitation = (api: ApiClient, partyId: string, userId: string, openPortal = false) => api.post(`${person(partyId, userId)}/invitation`, { body: openPortal ? { openPortal } : {}, schema: invited })
/** Glitch hunt C1: POST …/sign-in-link — a portal sign-in link by hand while no mail can go (once; 15 minutes, one use). */
const handLink = z.object({ userId: z.string(), expiresAt: z.string(), delivery: z.enum(['link', 'link_given']), link: z.string().optional() })
export type HandLink = z.infer<typeof handLink>
export const portalSignInLink = (api: ApiClient, partyId: string, userId: string, idempotencyKey: string) => api.post(`${person(partyId, userId)}/sign-in-link`, { body: {}, idempotencyKey, schema: handLink })
/** POST …/password-link — a link for a NEW password for a customer's person who was here before, while no mail can go (once; 7 days, one use). */
export const portalPasswordLink = (api: ApiClient, partyId: string, userId: string, idempotencyKey: string) => api.post(`${person(partyId, userId)}/password-link`, { body: {}, idempotencyKey, schema: handLink })
export const stopPasswordLink = (api: ApiClient, partyId: string, userId: string) => api.post(`${person(partyId, userId)}/password-link/stop`, { body: {}, schema: z.object({ stopped: z.number() }) })
const changed = z.object({ id: z.string(), status: z.enum(PARTNER_STATUSES), version: z.number() })
export const revokeInvitation = (api: ApiClient, partyId: string, userId: string, version: number) => api.post(`${person(partyId, userId)}/invitation/revoke`, { body: { version }, schema: changed })

export interface ChangeBody {
  roleKey?: string
  capabilities?: Capability[]
  accessUntil?: string | null
  version: number
}
export const changePartnerPerson = (api: ApiClient, partyId: string, userId: string, body: ChangeBody, idempotencyKey: string) =>
  api.request('PATCH', person(partyId, userId), { body, idempotencyKey, schema: z.object({ id: z.string(), roleKeys: z.array(z.string()), accessUntil: z.string().nullable() }) })

export const PERSON_ACTIONS = ['suspend', 'reactivate', 'deactivate'] as const
export type PersonAction = (typeof PERSON_ACTIONS)[number]
export const changePartnerStatus = (api: ApiClient, partyId: string, userId: string, action: PersonAction, body: { version: number; reason?: string }) =>
  api.post(`${person(partyId, userId)}/${action}`, { body, schema: changed.extend({ sessionsEnded: z.number() }) })

/** POST /partners/:partyId/preview — the party's portal, read-only, in this browser (the portal cookie; at most an hour). */
export const startPreview = (api: ApiClient, partyId: string) =>
  api.post(`${party(partyId)}/preview`, {
    body: {},
    schema: z.object({ csrfToken: z.string(), party: z.object({ id: z.string(), name: z.string() }), company: z.object({ id: z.string(), code: z.string(), name: z.string() }), expiresAt: z.string() }),
  })

// ---- the party's requests (B-W2b-167, office side) ----------------------------------------------------------------------

const words = z.object({ it: z.string(), en: z.string() })
const request = z.object({
  id: z.string(),
  kind: z.string(),
  verb: words,
  words,
  record: z.object({ type: z.string(), id: z.string(), label: z.string() }),
  companyId: z.string(),
  dueAt: z.string().nullable(),
  due: z.enum(['OVERDUE', 'TODAY', 'SOON', 'LATER', 'NONE']),
  askedBy: z.string().nullable(),
  status: z.enum(['OPEN', 'DONE', 'CANCELLED']),
  closedAt: z.string().nullable(),
  version: z.number(),
  createdAt: z.string(),
})
export type PartnerRequest = z.infer<typeof request>

/** GET /partners/:partyId/tasks — what we asked of the party and still waits (status OPEN). */
export const listRequests = (api: ApiClient, partyId: string) =>
  api.get(`${party(partyId)}/tasks`, { query: { status: 'OPEN' }, schema: z.object({ asOf: z.string(), items: z.array(request), complete: z.boolean() }) })

/** The kinds the office asks by hand (factory-domain portal/tasks ASKABLE_KINDS). */
export const ASKABLE = ['UPLOAD_DOCUMENT', 'ANSWER_MESSAGE', 'SEND_MEASUREMENTS', 'REPORT_PROGRESS'] as const
export type Askable = (typeof ASKABLE)[number]
export const askPartner = (api: ApiClient, partyId: string, body: { kind: Askable; recordType: string; recordId: string; dueAt: string | null; companyId?: string }, idempotencyKey: string) =>
  api.post(`${party(partyId)}/tasks`, { body, idempotencyKey, schema: z.object({ task: request, made: z.boolean() }) })
export const cancelRequest = (api: ApiClient, taskId: string, version: number, idempotencyKey: string) =>
  api.post(`/partner-tasks/${enc(taskId)}/cancel`, { body: { version }, idempotencyKey, schema: z.object({ task: request }) })

// ── F-PR-07: a customer's production limits (the limits card on Customer › Portal access; B-PR-14's own route) ─────────────

const limitWords = z.object({ it: z.string(), en: z.string() })
/** An office person named on the card (supervisor, backup) or the customer's approver: the name, and still active or not. */
const namedPerson = z.object({ id: z.string(), name: z.string(), active: z.boolean() })

export const productionLimitsSchema = z.object({
  party: partnerParty,
  production: z.object({
    /** What the customer sees of its orders in production (each level adds to the one before). */
    level: z.enum(PRODUCTION_SHARE_LEVELS),
    urgency: z.object({ on: z.boolean(), max: z.number(), now: z.number(), dormant: limitWords.nullable(), overQuota: limitWords.nullable() }),
    askKinds: z.array(z.enum(LIMITS_ASK_KINDS)), // B-SA-005b: the production asks and the design change DESIGN
    openAsks: z.array(z.enum(PRODUCTION_REQUEST_KINDS)),
    approver: namedPerson.nullable(),
    overrideFourEyes: z.boolean(),
    /** Office only: read here, saved through PUT /production/brands/:partyId/supervisor (production.brand.manage). */
    supervisor: namedPerson.nullable(),
    backup: namedPerson.nullable(),
    productionRoleOffered: z.boolean(),
    productionRoleWords: limitWords.nullable(),
    /** The portal settings' version (0: no row yet; the supervisor's route shares it). */
    version: z.number(),
  }),
  /** partners.production.manage over this customer (the write asks a fresh code). */
  mayManage: z.boolean(),
})
export type ProductionLimits = z.infer<typeof productionLimitsSchema>
export type ProductionLimitsView = ProductionLimits['production']

export interface ProductionLimitsBody {
  /** "Production partner": Progress, urgency on (quota 3), every production ask; a field the body names wins. */
  preset?: 'PRODUCTION_PARTNER'
  productionLevel?: ProductionShareLevel
  productionUrgencyOn?: boolean
  productionUrgentMax?: number
  productionAskKinds?: LimitsAskKind[] // B-SA-005b: + DESIGN
  /** An active portal person of this customer; null: anyone with the approve right. */
  productionApproverId?: string | null
  overrideFourEyes?: boolean
  /** The version read (0: no settings row yet). */
  version: number
}

/** GET /partners/:partyId/production — the customer's limits card (partners.view over it; another customer's: 404). */
export const getProductionLimits = (api: ApiClient, partyId: string) => api.get(`${party(partyId)}/production`, { schema: productionLimitsSchema })

/** PUT /partners/:partyId/production — partners.production.manage over the customer, after a fresh code when asked. */
export const changeProductionLimits = (api: ApiClient, partyId: string, body: ProductionLimitsBody, idempotencyKey: string) =>
  api.request('PUT', `${party(partyId)}/production`, { body, idempotencyKey, schema: productionLimitsSchema })
// ── end F-PR-07 ──
