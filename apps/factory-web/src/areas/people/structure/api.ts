import { z } from 'zod'
import { newIdempotencyKey, type ApiClient } from '../../../lib/api/client'
import type { DepartmentAnswer } from '../../../lib/department/model'
import { pictureSchema } from '../../../lib/people-picture/schema'

/**
 * owb-ss8 (S3 web B; the server Shape of owb-ss5 § units/people/history, FIXED) — People › Factory structure: the tree, a unit's and a
 * person's profile, their history, and the writes (new unit, profile, move, merge, close, ready-made). Answers are checked (zod; unknown
 * fields dropped). A write answers what it answers: the page reads the structure (and the open profile) again after it, so no write's
 * answer is relied on. The leader stays today's `PUT /people/teams/:id/lead`; a person moves with today's `POST /people/teams/moves`; a
 * new person is today's `POST /people/employees`; a person's own fields are today's `PATCH /people/employees/:id`.
 *
 * Privacy: no figure about one person's work in any answer read here (the real app's rule; design § 5zb). A person's phone is read and
 * written only by someone with the personal right (the API checks; the screen offers it only then).
 */

const person = z.object({ employeeId: z.string(), name: z.string() })

export const unitRowSchema = z.object({
  id: z.string(),
  parentId: z.string().nullable(),
  name: z.string(),
  kindWord: z.string().nullable(),
  picture: pictureSchema,
  leader: person.nullable(),
  takesOrders: z.boolean(),
  closed: z.boolean(),
  siteId: z.string(),
  people: z.number().int().min(0),
})
export type UnitRow = z.infer<typeof unitRowSchema>

export const personRowSchema = z.object({
  employeeId: z.string(),
  name: z.string(),
  unitId: z.string().nullable(),
  isLeader: z.boolean(),
  role: z.string().nullable(),
  /** The names of their floor roles, for who may read the workers there. */
  floorRoles: z.array(z.string()).optional(),
  picture: pictureSchema,
})
export type PersonRow = z.infer<typeof personRowSchema>

const structureSchema = z.object({ units: z.array(unitRowSchema), people: z.array(personRowSchema), may: z.object({ manage: z.boolean() }) })
export type Structure = z.infer<typeof structureSchema>

export const getStructure = (api: ApiClient, signal?: AbortSignal) => api.get('/people/structure', { schema: structureSchema, signal })

const unitRecordSchema = unitRowSchema.extend({
  about: z.string().nullable(),
  standIn: z.object({ employeeId: z.string(), name: z.string(), until: z.string().nullable() }).nullable(),
  worksFor: z.array(z.object({ partyId: z.string(), name: z.string() })),
  maxBaskets: z.number().int().nullable(),
  takesNewOrders: z.boolean(),
  ownFacts: z.array(z.object({ label: z.string(), value: z.string() })),
  // owr-s3-fin3 (finish audit row 12; prototype org.js:150): subject, the customer's name, late, the department now, its teams (absent
  // from an older server: the row says what it said before)
  work: z.array(
    z.object({
      orderId: z.string(),
      number: z.string(),
      customerCode: z.string(),
      state: z.string(),
      subject: z.string().nullable().optional(),
      customerName: z.string().optional(),
      late: z.boolean().optional(),
      now: z.string().nullable().optional(),
      teams: z.array(z.object({ name: z.string(), inCharge: z.boolean(), share: z.number().int().nullable() })).optional(),
    }),
  ),
  members: z.array(personRowSchema),
  version: z.number().int(),
  /** owr-s3-fin2 (prototype org.js:158 "It was merged into X."): the unit a closed unit was merged into; absent from an older server. */
  mergedInto: z.object({ id: z.string(), name: z.string() }).nullable().optional(),
  /** owr-s3-fin2 (prototype org.js:140): a team's baskets in work and late orders (the Teams board's own figures; null: none shown). */
  load: z.object({ inWork: z.number().int().nullable(), late: z.number().int().nullable() }).nullable().optional(),
})
export type UnitRecord = z.infer<typeof unitRecordSchema>

const seg = (value: string): string => encodeURIComponent(value)

export const getUnit = (api: ApiClient, unitId: string, signal?: AbortSignal) => api.get(`/people/units/${seg(unitId)}`, { schema: unitRecordSchema, signal })

const historySchema = z.object({ rows: z.array(z.object({ at: z.string(), who: z.string(), whoIt: z.string().optional(), words: z.string(), wordsIt: z.string().optional(), icon: z.string() })) })
export type HistoryRow = z.infer<typeof historySchema>['rows'][number]

export const unitHistory = (api: ApiClient, unitId: string, signal?: AbortSignal) => api.get(`/people/units/${seg(unitId)}/history`, { schema: historySchema, signal }).then((answer) => answer.rows)
export const personHistory = (api: ApiClient, employeeId: string, signal?: AbortSignal) => api.get(`/people/employees/${seg(employeeId)}/history`, { schema: historySchema, signal }).then((answer) => answer.rows)

/** A unit's profile as the Edit window sends it (model.ts unitBodyOf). */
export interface UnitBody {
  readonly name: string
  readonly kindWord: string | null
  readonly takesOrders: boolean
  readonly pictureKind: 'LETTERS' | 'ICON'
  readonly pictureIcon: string | null
  readonly pictureColour: string
  readonly about: string | null
  readonly standInEmployeeId: string | null
  readonly standInUntil: string | null
  readonly worksForPartyIds: readonly string[]
  readonly maxBaskets: number | null
  readonly takesNewOrders: boolean
}

/**
 * owr-b-44 (S5's look16 (1)): the API answers `{ unit }` (factory-api people/units/contract.ts createUnitContract) — read as `{ id }`, a
 * unit that WAS made said "not saved". The key is the New unit window's own (StructurePage keeps one per open window): a second press
 * sends the same key, so the API replays the first answer and never makes a second unit.
 */
const madeUnitSchema = z.object({ unit: z.object({ id: z.string() }).passthrough() }).passthrough()
export const createUnit = (api: ApiClient, body: UnitBody & { siteId: string; parentId: string | null }, idempotencyKey: string) =>
  api.post('/people/units', { body, schema: madeUnitSchema, idempotencyKey }).then((answer) => answer.unit)
export const patchUnit = (api: ApiClient, unitId: string, body: UnitBody & { version: number }) => api.request('PATCH', `/people/units/${seg(unitId)}`, { body, idempotencyKey: newIdempotencyKey() })
/**
 * owr-b-44: Move… and Close send the unit's version (moveUnitContract, closeUnitContract require it; without it both were refused). The
 * tree's rows carry no version (unitOut), so the unit's record is read first: the window already asked the person what moves or closes.
 */
export const moveUnit = async (api: ApiClient, unitId: string, parentId: string | null) => {
  const { version } = await getUnit(api, unitId)
  return api.post(`/people/units/${seg(unitId)}/move`, { body: { version, parentId }, idempotencyKey: newIdempotencyKey() })
}
export const mergeUnits = (api: ApiClient, body: { keepId: string; mergeIds: readonly string[]; name: string; leaderEmployeeId?: string | null }) =>
  api.post('/people/units/merge', { body, idempotencyKey: newIdempotencyKey() })
export const closeUnit = async (api: ApiClient, unitId: string) => {
  const { version } = await getUnit(api, unitId)
  return api.post(`/people/units/${seg(unitId)}/close`, { body: { version }, idempotencyKey: newIdempotencyKey() })
}

export const READY_MADE = ['OWNER_TEAMS', 'SUPERVISORS', 'GENERAL_MANAGER'] as const
export type ReadyMade = (typeof READY_MADE)[number]

/** The preview's rows are the API's words for each change (through the base's faces), drawn as they come; no row: nothing changes. */
const previewSchema = z.object({ rows: z.array(z.object({ name: z.string(), words: z.string(), wordsIt: z.string().optional() })).catch([]) }).passthrough()
export type ReadyMadePreview = z.infer<typeof previewSchema>

export const previewReadyMade = (api: ApiClient, kind: ReadyMade, siteId: string) => api.post('/people/units/ready-made/preview', { body: { kind, siteId }, schema: previewSchema })
export const applyReadyMade = (api: ApiClient, kind: ReadyMade, siteId: string) => api.post('/people/units/ready-made/apply', { body: { kind, siteId }, idempotencyKey: newIdempotencyKey() })

// ── a person (today's employee routes, only the fields this page shows) ───────────────────────────────────────────────────────

const employeeSchema = z.object({
  id: z.string(),
  name: z.string(),
  site: z.object({ id: z.string() }),
  jobRole: z.string().nullable(),
  locale: z.string(),
  startDate: z.string(),
  /** Personal: sent only to someone with the personal right (absent otherwise). */
  phone: z.string().nullable().optional(),
  /** owr-s3-14 (look B-25; prototype personBand `left`): LEFT once the leaver steps closed (the band's "left" flag); anything else reads as ACTIVE. */
  status: z.enum(['ACTIVE', 'LEFT']).catch('ACTIVE'),
  /** owr-s3-fin1 (prototype org.js:168 `floor`): the person's floor sign-ins (a worker of the floor); absent: none. Only the count is read. */
  floor: z.object({ signIns: z.number().int() }).optional(),
  version: z.number().int(),
})
/**
 * owr-s3-14 (look B-25; prototype personBand `on loan`, teams.js:35 loanOf): the same answer carries the person's loans — only each loan's
 * state is kept (no reason, no who), and the profile keeps one fact: a loan runs now. A missing or unknown list reads as none.
 */
const employeeRecordSchema = z.object({ employee: employeeSchema, loans: z.array(z.object({ state: z.string() })).catch([]) })
/** `onFloor` (owr-s3-fin1; prototype org.js:168, :176 "This person does not work on the floor."): the person signs in on the floor. */
export type EmployeeFacts = Omit<z.infer<typeof employeeSchema>, 'floor'> & { readonly onLoan: boolean; readonly onFloor: boolean }

/**
 * owr-s3-fin3 (finish audit row 6, Way B; prototype org.js:176-177 "Can work in", :328): the departments a person can work in — their own
 * fact (`GET /people/employees/:id/departments`, people.view), never the skills. For a reader who may change them
 * (people.employees.manage) the read also offers every open department, and `PUT` sets the ones in force from now.
 */
const departmentRowSchema = z.object({ id: z.string(), number: z.number().int(), name: z.string(), shortName: z.string().nullable().optional(), nameI18n: z.record(z.string(), z.string()).nullable().optional(), tone: z.string(), icon: z.string() })
const employeeDepartmentsSchema = z.object({ departments: z.array(departmentRowSchema), offered: z.array(departmentRowSchema).nullable().catch(null), may: z.object({ change: z.boolean() }).catch({ change: false }) })
export type EmployeeDepartments = { readonly departments: readonly DepartmentAnswer[]; readonly offered: readonly DepartmentAnswer[] | null; readonly may: { readonly change: boolean } }
export const getEmployeeDepartments = (api: ApiClient, employeeId: string, signal?: AbortSignal): Promise<EmployeeDepartments> =>
  api.get(`/people/employees/${seg(employeeId)}/departments`, { schema: employeeDepartmentsSchema, signal })
export const putEmployeeDepartments = (api: ApiClient, employeeId: string, departmentIds: readonly string[]): Promise<EmployeeDepartments> =>
  api.request('PUT', `/people/employees/${seg(employeeId)}/departments`, { body: { departmentIds }, schema: employeeDepartmentsSchema, idempotencyKey: newIdempotencyKey() })
/** The departments in force only (the unit's At a glance and People tab, one read a member). */
export const getEmployeeCanWorkIn = (api: ApiClient, employeeId: string, signal?: AbortSignal): Promise<readonly DepartmentAnswer[]> => getEmployeeDepartments(api, employeeId, signal).then((answer) => answer.departments)

export const getEmployeeFacts = (api: ApiClient, employeeId: string, signal?: AbortSignal): Promise<EmployeeFacts> =>
  api
    .get(`/people/employees/${seg(employeeId)}`, { schema: employeeRecordSchema, signal })
    .then(({ employee: { floor, ...employee }, loans }) => ({ ...employee, onLoan: loans.some((loan) => loan.state === 'RUNNING'), onFloor: (floor?.signIns ?? 0) > 0 }))

/**
 * owr-s3-5 step 4 (R6 B8; server owr-s3-4): a person's own facts as the profile's Facts rows — `GET /people/employees/:id/facts`
 * (people.view; ownFactsOf: the EMPLOYEE fields this reader sees, as words; a NUMBER or MONEY field never: no figure about one person's work).
 */
const ownFactsSchema = z.object({ facts: z.array(z.object({ label: z.string(), value: z.string() })), mayEdit: z.boolean() })
export const getOwnFacts = (api: ApiClient, employeeId: string, signal?: AbortSignal) => api.get(`/people/employees/${seg(employeeId)}/facts`, { schema: ownFactsSchema, signal })

export const patchEmployee = (api: ApiClient, employeeId: string, body: { version: number; jobRole?: string | null; locale?: string; startDate?: string; phone?: string | null }) =>
  api.request('PATCH', `/people/employees/${seg(employeeId)}`, { body, idempotencyKey: newIdempotencyKey() })
