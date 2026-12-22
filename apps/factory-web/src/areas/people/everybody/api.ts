import { z } from 'zod'
import { PERSON_ACTS, PERSON_NEEDS, PERSON_STATES } from '@nexus/factory-domain/people/everybody/rules'
import { newIdempotencyKey, type ApiClient } from '../../../lib/api/client'

/**
 * People › Everybody and the acts of its rows (apps/factory-api modules/people/everybody, platform/auth/{floor,users}). A badge code
 * comes in one answer only: it goes to the paper on the screen and nowhere else.
 */

const seg = encodeURIComponent
const ref = z.object({ id: z.string(), name: z.string() })
const department = z.object({ id: z.string(), name: z.string(), nameI18n: z.record(z.string(), z.string()) })

const person = z.object({
  key: z.string(),
  employeeId: z.string().nullable(),
  employeeVersion: z.number().nullable(),
  name: z.string(),
  site: ref.nullable(),
  team: ref.nullable(),
  isLead: z.boolean(),
  leader: z.string().nullable(),
  departments: z.array(department),
  locale: z.string(),
  since: z.string().nullable(),
  leftOn: z.string().nullable(),
  letter: z.enum(['ACKNOWLEDGED', 'MISSING', 'NONE_IN_FORCE']).nullable(),
  leaving: z.object({ caseId: z.string(), version: z.number(), lastWorkingDay: z.string(), openSteps: z.number() }).nullable(),
  /** Added less than a day ago and the reader may take it back: people of one press have the same moment. */
  addedAt: z.string().nullable(),
  cameBack: z.object({ stayId: z.string() }).nullable(),
  state: z.enum(PERSON_STATES),
  needs: z.array(z.enum(PERSON_NEEDS)),
  act: z.enum(PERSON_ACTS).nullable(),
  waitsFor: z.enum(PERSON_ACTS).nullable(),
  lastIn: z.object({ shown: z.boolean(), now: z.boolean(), at: z.string().nullable() }),
  floor: z
    .object({
      workerId: z.string(),
      version: z.number(),
      active: z.boolean(),
      badge: z.object({ hint: z.string(), issuedAt: z.string() }).nullable(),
      pin: z.enum(['CHOSEN', 'OFFICE', 'TO_CHOOSE', 'NONE']),
      /** Signs with the PIN: the office tells one. */
      signs: z.boolean(),
      /** The PIN that stands was chosen with the badge alone: when and where. */
      pinChosen: z.object({ at: z.string(), tablet: z.string().nullable() }).nullable(),
      lockedUntil: z.string().nullable(),
      everIn: z.boolean(),
      roles: z.array(z.object({ key: z.string(), name: z.string() })),
      self: z.boolean(),
    })
    .nullable(),
  otherSites: z.number(),
  office: z
    .object({
      userId: z.string(),
      version: z.number(),
      status: z.enum(['INVITED', 'ACTIVE', 'SUSPENDED', 'DEACTIVATED']),
      email: z.string().nullable(),
      roles: z.array(z.string()),
      codeApp: z.boolean().nullable(),
      ownerOnly: z.boolean(),
      invitedUntil: z.string().nullable(),
      self: z.boolean(),
    })
    .nullable(),
  may: z.object({
    badge: z.boolean(),
    pin: z.boolean(),
    giveFloor: z.boolean(),
    giveOffice: z.boolean(),
    team: z.boolean(),
    departments: z.boolean(),
    language: z.boolean(),
    leaves: z.boolean(),
    comeBack: z.boolean(),
    pause: z.boolean(),
    newPhone: z.boolean(),
  }),
})
export type Person = z.infer<typeof person>

const everybody = z.object({
  people: z.array(person),
  counts: z.object({ all: z.number(), needs: z.number(), office: z.number(), floor: z.number(), left: z.number() }),
  complete: z.boolean(),
  today: z.string(),
  mayAdd: z.object({ records: z.boolean(), floor: z.boolean(), office: z.boolean() }),
})
export type Everybody = z.infer<typeof everybody>
export const readEverybody = (api: ApiClient, siteId: string | null, signal?: AbortSignal) => api.get('/people/everybody', { query: siteId ? { siteId } : {}, schema: everybody, ...(signal ? { signal } : {}) })

const options = z.object({
  sites: z.array(z.object({ id: z.string(), name: z.string(), languages: z.array(z.string()), records: z.boolean(), floor: z.boolean(), teams: z.array(ref) })),
  departments: z.array(department.extend({ companyId: z.string().nullable() })),
  floorRoles: z.array(z.object({ id: z.string(), key: z.string(), name: z.string() })),
})
export type AddOptions = z.infer<typeof options>
export const readAddOptions = (api: ApiClient) => api.get('/people/everybody/add', { schema: options })

const badge = z.object({ workerId: z.string(), name: z.string(), place: z.string(), hint: z.string(), code: z.string().nullable(), printed: z.string().nullable() })
export type BadgePaper = z.infer<typeof badge>
/** Who signs with the PIN gets one told, once; the others choose theirs with the badge. */
const toTell = z.object({ workerId: z.string(), name: z.string(), pin: z.string().nullable() })
export type PinToTell = Pick<z.infer<typeof toTell>, 'name' | 'pin'>
const badges = z.object({ badges: z.array(badge), pins: z.array(toTell) })

export interface AddBody {
  readonly siteId: string
  readonly people: readonly { readonly firstName: string; readonly lastName: string }[]
  readonly departmentId: string | null
  readonly teamId: string | null
  readonly floorRoleId: string
  readonly locale: string
}
const added = z.object({ people: z.array(z.object({ name: z.string(), employeeId: z.string().nullable(), workerId: z.string().nullable() })), badges: z.array(badge), pins: z.array(toTell), records: z.boolean(), signIns: z.boolean() })
export type Added = z.infer<typeof added>
export const addPeople = (api: ApiClient, body: AddBody, idempotencyKey: string) => api.post('/people/everybody/add', { body, schema: added, idempotencyKey })
/** `theOthers`: who signed in already stays, the others go; else one of them refuses all. */
export const takeBackAdded = (api: ApiClient, people: readonly { readonly employeeId: string | null; readonly workerId: string | null }[], theOthers: boolean, idempotencyKey: string) =>
  api.post('/people/everybody/add/take-back', {
    body: { employeeIds: people.flatMap((one) => (one.employeeId ? [one.employeeId] : [])), workerIds: people.flatMap((one) => (one.workerId ? [one.workerId] : [])), ...(theOthers ? { theOthers } : {}) },
    schema: z.object({ takenBack: z.number(), stayed: z.array(z.object({ name: z.string(), why: z.string() })) }),
    idempotencyKey,
  })

export const printBadges = (api: ApiClient, workerIds: readonly string[], idempotencyKey: string) => api.post('/people/everybody/badges', { body: { workerIds }, schema: badges, idempotencyKey })
export const giveFloorSignIn = (api: ApiClient, employeeId: string, floorRoleId: string, idempotencyKey: string) =>
  api.post(`/people/employees/${seg(employeeId)}/floor-sign-in`, { body: { floorRoleId }, schema: badges, idempotencyKey })
/** A PIN for one sign-in, told by the office. `stopBadge`: the badge is lost too, and opens nothing any more. */
export const tellPin = (api: ApiClient, workerId: string, stopBadge: boolean, idempotencyKey: string) =>
  api.post(`/auth/floor/workers/${seg(workerId)}/pin-reset`, { body: stopBadge ? { stopBadge } : {}, schema: z.object({ pin: z.string().nullable() }), idempotencyKey })
/** The old PIN stops; the worker chooses a new one with the badge. */
export const letChoosePin = (api: ApiClient, workerId: string, idempotencyKey: string) => api.post(`/auth/floor/workers/${seg(workerId)}/pin-choose`, { body: {}, schema: z.object({ choosesPin: z.literal(true) }), idempotencyKey })

const back = badges.extend({ stayId: z.string(), floor: z.enum(['OPENED', 'NEEDED', 'NONE']), officeClosed: z.boolean() })
export type CameBack = z.infer<typeof back>
export const comeBack = (api: ApiClient, employeeId: string, body: { version: number; firstDay: string; teamId: string | null }, idempotencyKey: string) =>
  api.post(`/people/employees/${seg(employeeId)}/came-back`, { body, schema: back, idempotencyKey })
export const takeBackComeBack = (api: ApiClient, employeeId: string, stayId: string, idempotencyKey: string) =>
  api.post(`/people/employees/${seg(employeeId)}/came-back/take-back`, { body: { stayId }, schema: z.object({ employeeId: z.string(), leftOn: z.string() }), idempotencyKey })

// ---- the last day ----------------------------------------------------------------------------------------------------------------------

const leavingFacts = z.object({
  steps: z.array(z.object({ kind: z.string() })),
  consequences: z.object({ floorSignIns: z.number(), officeAccount: z.boolean(), openTasks: z.number(), openMaintenanceJobs: z.number(), shiftsAfter: z.number(), openBaskets: z.number().nullable() }),
  refusal: z.object({ code: z.string(), message: z.string() }).nullable(),
})
export type LeavingFacts = z.infer<typeof leavingFacts>
export const readLeaving = (api: ApiClient, employeeId: string, lastWorkingDay: string) =>
  api.get(`/people/employees/${seg(employeeId)}/leaving/preview`, { query: { lastWorkingDay, onlyNeeded: 'true' }, schema: leavingFacts })
const leaver = z.object({ leaver: z.object({ id: z.string(), version: z.number() }) })
export const saveLastDay = (api: ApiClient, employeeId: string, lastWorkingDay: string, idempotencyKey = newIdempotencyKey()) =>
  api.post(`/people/employees/${seg(employeeId)}/leaving`, { body: { lastWorkingDay, onlyNeeded: true }, schema: leaver, idempotencyKey }).then((answer) => answer.leaver)
export const stays = (api: ApiClient, leaving: { readonly caseId: string; readonly version: number }, reason: string, idempotencyKey = newIdempotencyKey()) =>
  api.post(`/people/leavers/${seg(leaving.caseId)}/cancel`, { body: { version: leaving.version, reason }, schema: leaver, idempotencyKey })

// ---- the record and the languages --------------------------------------------------------------------------------------------------------

export const setDepartments = (api: ApiClient, employeeId: string, departmentIds: readonly string[], idempotencyKey = newIdempotencyKey()) =>
  api.request('PUT', `/people/employees/${seg(employeeId)}/departments`, { body: { departmentIds }, schema: z.object({ departments: z.array(z.object({ id: z.string() }).passthrough()) }), idempotencyKey })
export const setRecordLanguage = (api: ApiClient, employeeId: string, version: number, locale: string) =>
  api.request('PATCH', `/people/employees/${seg(employeeId)}`, { body: { version, locale }, schema: z.object({}).passthrough(), idempotencyKey: newIdempotencyKey() })
export const makeRecord = (api: ApiClient, body: { workerId: string; firstName: string; lastName: string; startDate: string }, idempotencyKey: string) =>
  api.post('/people/employees/from-worker', { body, schema: z.object({ employee: z.object({ id: z.string() }).passthrough() }), idempotencyKey })
export const linkRecord = (api: ApiClient, employeeId: string, version: number, workerId: string, idempotencyKey: string) =>
  api.post(`/people/employees/${seg(employeeId)}/workers`, { body: { version, workerId }, schema: z.object({}).passthrough(), idempotencyKey })

// ---- the office login --------------------------------------------------------------------------------------------------------------------

const link = z.object({ delivery: z.enum(['sent', 'not_sent', 'link', 'already_sent', 'link_given']), link: z.string().optional(), code: z.string().optional(), codeGone: z.boolean().optional() })
export type LinkAnswer = z.infer<typeof link>
export const newPhone = (api: ApiClient, userId: string, idempotencyKey: string) => api.post(`/auth/users/${seg(userId)}/new-phone`, { body: {}, schema: link, idempotencyKey })
export const openLoginAgain = (api: ApiClient, userId: string, idempotencyKey: string) =>
  api.post(`/auth/users/${seg(userId)}/open-again`, { body: {}, schema: link.extend({ rolesBack: z.number(), rolesLeft: z.array(z.string()) }), idempotencyKey })
