import { z } from 'zod'
import { businessDate, defineContract, id, input, instant, output } from '@nexus/factory-domain/core/contracts'
import { ADD_PEOPLE_LIMIT, PERSON_ACTS, PERSON_NEEDS, PERSON_STATES } from '@nexus/factory-domain/people/everybody/rules'
import { EMPLOYEE_LIMITS, LOCALE } from '@nexus/factory-domain/people/employees/rules'

/**
 * People › Everybody (./everybody.ts reads, ./add.ts, ./comeback.ts and ./badges.ts write). Names, how the sign-in stands and what is
 * missing: no pay, no health, no attendance, no figure about one person's work. A badge code appears in one answer only, for the paper.
 */

const ref = output({ id: id(), name: z.string() })
const version = () => z.number().int().min(1)

const floorOut = output({
  workerId: id(),
  version: z.number().int(),
  active: z.boolean(),
  badge: output({ hint: z.string(), issuedAt: instant() }).nullable(),
  /** CHOSEN: the worker's own. OFFICE: a PIN the office gave, to be changed. TO_CHOOSE: the badge chooses it at the next scan. */
  pin: z.enum(['CHOSEN', 'OFFICE', 'TO_CHOOSE', 'NONE']),
  /** A role signs with the PIN: the office tells one, the badge alone chooses none. */
  signs: z.boolean(),
  /** The PIN that stands was chosen with the badge alone: when, and at which tablet. */
  pinChosen: output({ at: instant(), tablet: z.string().nullable() }).nullable(),
  lockedUntil: instant().nullable(),
  everIn: z.boolean(),
  roles: z.array(output({ key: z.string(), name: z.string() })),
  /** The worker is the person who reads: another administrator keeps their badge and PIN. */
  self: z.boolean(),
})

const officeOut = output({
  userId: id(),
  version: z.number().int(),
  status: z.enum(['INVITED', 'ACTIVE', 'SUSPENDED', 'DEACTIVATED']),
  /** Only for who may see the office logins; null otherwise. */
  email: z.string().nullable(),
  roles: z.array(z.string()),
  codeApp: z.boolean().nullable(),
  /** They see money the reader does not see: only the Owner gives them a new phone. */
  ownerOnly: z.boolean(),
  invitedUntil: instant().nullable(),
  self: z.boolean(),
})

export const personRow = output({
  /** The row's own key: the staff record, else the floor worker, else the office login. */
  key: z.string(),
  employeeId: id().nullable(),
  employeeVersion: z.number().int().nullable(),
  name: z.string(),
  site: ref.nullable(),
  team: ref.nullable(),
  isLead: z.boolean(),
  leader: z.string().nullable(),
  departments: z.array(output({ id: id(), name: z.string(), nameI18n: z.record(z.string(), z.string()) })),
  locale: z.string(),
  since: z.string().nullable(),
  leftOn: z.string().nullable(),
  /** The letter to the workers in force: read, not read yet, none; null: not on the floor. */
  letter: z.enum(['ACKNOWLEDGED', 'MISSING', 'NONE_IN_FORCE']).nullable(),
  leaving: output({ caseId: id(), version: z.number().int(), lastWorkingDay: z.string(), openSteps: z.number().int() }).nullable(),
  /** Added less than a day ago, and the reader may take it back; people of one press have the same moment. */
  addedAt: instant().nullable(),
  /** The last coming back, while it can still be taken back. */
  cameBack: output({ stayId: id() }).nullable(),
  state: z.enum(PERSON_STATES),
  needs: z.array(z.enum(PERSON_NEEDS)),
  /** The row's own button (the reader may press it); null: none. */
  act: z.enum(PERSON_ACTS).nullable(),
  /** What somebody else has to do: the reader may not. */
  waitsFor: z.enum(PERSON_ACTS).nullable(),
  /** `shown` false: this site keeps the times of its workers to itself. */
  lastIn: output({ shown: z.boolean(), now: z.boolean(), at: instant().nullable() }),
  floor: floorOut.nullable(),
  /** Floor sign-ins at other sites. */
  otherSites: z.number().int(),
  office: officeOut.nullable(),
  may: output({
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
export type PersonRow = z.infer<typeof personRow>

export const everybodyContract = defineContract({
  querystring: input({ siteId: id().optional(), companyId: id().optional() }),
  response: {
    200: output({
      people: z.array(personRow),
      counts: output({ all: z.number().int(), needs: z.number().int(), office: z.number().int(), floor: z.number().int(), left: z.number().int() }),
      /** False: more people than one list holds; the page says so. */
      complete: z.boolean(),
      today: z.string(),
      /** What the reader may add here. */
      mayAdd: output({ records: z.boolean(), floor: z.boolean(), office: z.boolean() }),
    }),
  },
})

export const addOptionsContract = defineContract({
  response: {
    200: output({
      sites: z.array(output({ id: id(), name: z.string(), languages: z.array(z.string()), records: z.boolean(), floor: z.boolean(), teams: z.array(ref) })),
      departments: z.array(output({ id: id(), name: z.string(), nameI18n: z.record(z.string(), z.string()), companyId: id().nullable() })),
      floorRoles: z.array(output({ id: id(), key: z.string(), name: z.string() })),
    }),
  },
})

const badgeOut = output({
  workerId: id(),
  name: z.string(),
  place: z.string(),
  hint: z.string(),
  /** The sign-in code of the badge, once, for the paper (null on a repeat of the same press: print a new one). */
  code: z.string().nullable(),
  printed: z.string().nullable(),
})
export type BadgePaper = z.infer<typeof badgeOut>

/** Who signs with the PIN gets one told, once: they change it at the first sign-in (null on a repeat of the press). */
const pinOut = output({ workerId: id(), name: z.string(), pin: z.string().nullable() })
export type PinToTell = z.infer<typeof pinOut>

export const addPeopleContract = defineContract({
  body: input({
    siteId: id(),
    people: z
      .array(input({ firstName: z.string().trim().min(1).max(EMPLOYEE_LIMITS.name), lastName: z.string().trim().max(EMPLOYEE_LIMITS.name) }))
      .min(1)
      .max(ADD_PEOPLE_LIMIT),
    departmentId: id().nullable().optional(),
    teamId: id().nullable().optional(),
    floorRoleId: id(),
    locale: z.string().regex(LOCALE),
  }),
  response: {
    201: output({
      people: z.array(output({ name: z.string(), employeeId: id().nullable(), workerId: id().nullable() })),
      badges: z.array(badgeOut),
      pins: z.array(pinOut),
      records: z.boolean(),
      signIns: z.boolean(),
    }),
  },
})

export const takeBackAddedContract = defineContract({
  /** `theOthers`: who cannot be taken back (they signed in already) stays, the others go; else one of them refuses all, by name. */
  body: input({ employeeIds: z.array(id()).max(ADD_PEOPLE_LIMIT), workerIds: z.array(id()).max(ADD_PEOPLE_LIMIT), theOthers: z.boolean().optional() }),
  response: { 200: output({ takenBack: z.number().int(), stayed: z.array(output({ name: z.string(), why: z.enum(['SIGNED_IN', 'TOO_LATE', 'LEAVING', 'IN_USE']) })) }) },
})

export const giveFloorSignInContract = defineContract({
  params: input({ employeeId: id() }),
  body: input({ floorRoleId: id() }),
  response: { 200: output({ badges: z.array(badgeOut), pins: z.array(pinOut) }) },
})

export const newBadgesContract = defineContract({
  body: input({ workerIds: z.array(id()).min(1).max(ADD_PEOPLE_LIMIT) }),
  response: { 200: output({ badges: z.array(badgeOut), pins: z.array(pinOut) }) },
})

export const comeBackContract = defineContract({
  params: input({ employeeId: id() }),
  body: input({ version: version(), firstDay: businessDate(), teamId: id().nullable().optional(), contractEnd: businessDate().nullable().optional() }),
  response: {
    200: output({
      stayId: id(),
      badges: z.array(badgeOut),
      pins: z.array(pinOut),
      /** OPENED: the floor sign-in works again. NEEDED: somebody who keeps the badges opens it. NONE: the person had none. */
      floor: z.enum(['OPENED', 'NEEDED', 'NONE']),
      /** The office login is still closed: "Open again" gives its roles back. */
      officeClosed: z.boolean(),
    }),
  },
})

export const takeBackComeBackContract = defineContract({
  params: input({ employeeId: id() }),
  body: input({ stayId: id() }),
  response: { 200: output({ employeeId: id(), leftOn: z.string() }) },
})
