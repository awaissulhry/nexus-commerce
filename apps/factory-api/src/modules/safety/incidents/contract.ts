import { NO_REPORT_REASONS } from '@nexus/factory-domain/safety/incidents/hurt-calls'
import { REFUSED_AWAY_REASONS } from '@nexus/factory-domain/safety/incidents/refused-reports'
import { filterTerm } from '@nexus/factory-domain/views/filters/term'
import { z } from 'zod'
import { businessDate, defineContract, id, input, instant, output } from '@nexus/factory-domain/core/contracts'
import { JOB_TYPES, PRIORITIES } from '@nexus/factory-domain/plant/rules'
import { INAIL_QUESTIONS } from '@nexus/factory-domain/safety/incidents/owed'
import {
  ACTION_LINKS,
  ACTION_STATUSES,
  BODY_PARTS,
  BODY_SIDES,
  FILING_STATES,
  FILING_STATUSES,
  FILING_TYPES,
  INCIDENT_KINDS,
  INCIDENT_LIMITS,
  INCIDENT_SEVERITIES,
  INCIDENT_STATUSES,
  INJURY_NATURES,
  INVOLVEMENTS,
  REPORTED_VIA,
} from '@nexus/factory-domain/safety/incidents/rules'
import { fileView, presignedView } from '../../../platform/files/contract'
import { floorFileView } from '../../../platform/files/floor-view' // owr-f1-wall5

/**
 * Incidents, near misses and hazards (B-W2b-125; QHS-265, QHS-268, QHS-270; design plant.incidents SCR-210: the band's countdown
 * chip, the deadline banner, tiles, the anonymised list, the record's Report / Actions / Authority notice tabs, the pop-ups
 * Report an incident, Record INAIL filing, Close incident; floor.incident SCR-230). Everyone with safety.incidents.view reads
 * the anonymised shapes; the protected ones (people, filings) only come from the …/open routes, after the view is recorded.
 * No money anywhere.
 */

const version = () => z.number().int().min(1)
const words = (longest: number) => z.string().trim().min(1).max(longest)
const codeName = output({ code: z.string(), name: z.string() })
const ref = output({ id: id(), code: z.string(), name: z.string() })

const countdownOut = output({ dueAt: z.string(), minutesLeft: z.number().int(), hoursLeft: z.number().int(), under24h: z.boolean(), late: z.boolean() })
const deadlineOut = output({ id: id(), state: z.enum(FILING_STATES), status: z.enum(FILING_STATUSES), countdown: countdownOut.nullable(), version: z.number().int() })
const whereOut = {
  area: ref.nullable(),
  station: ref.nullable(),
  machine: output({ id: id(), assetNumber: z.string() }).nullable(),
  place: z.string().nullable(),
}
const peopleCount = output({ count: z.number().int(), injured: z.number().int() })

export const listItemOut = output({
  id: id(),
  number: z.string(),
  kind: z.enum(INCIDENT_KINDS),
  companyId: id(),
  siteId: id(),
  site: codeName,
  occurredAt: z.string(),
  reportedAt: z.string(),
  reportedVia: z.enum(REPORTED_VIA),
  anonymous: z.boolean(),
  ...whereOut,
  severity: z.enum(INCIDENT_SEVERITIES).nullable(),
  status: z.enum(INCIDENT_STATUSES),
  seen: z.boolean(),
  actionsOpen: z.number().int(),
  actionsOverdue: z.number().int(),
  people: peopleCount,
  inail: output({ open: z.number().int(), state: z.enum(FILING_STATES).nullable(), countdown: countdownOut.nullable() }),
  photos: z.number().int(),
  version: z.number().int(),
})

export const listContract = defineContract({
  querystring: input({
    companyId: id().optional(),
    siteId: id().optional(),
    /** Rows ▾ (design): Injuries · Near misses · Hazards · INAIL due. */
    rows: z.enum(['INJURY', 'NEAR_MISS', 'HAZARD', 'INAIL_DUE']).optional(),
    /** Default: open and closed (a cancelled one only when asked). */
    status: z.enum([...INCIDENT_STATUSES, 'ALL']).optional(),
    from: businessDate().optional(),
    to: businessDate().optional(),
    q: z.string().trim().min(1).max(40).optional(),
    /** N33: the filter bar. */
    f: filterTerm(),
    cursor: z.string().max(80).optional(),
    limit: z.coerce.number().int().min(1).max(INCIDENT_LIMITS.page).optional(),
  }),
  response: { 200: output({ now: z.string(), incidents: z.array(listItemOut), nextCursor: z.string().nullable(), canReport: z.boolean() }) },
})

const deadlineBanner = output({ incidentId: id(), number: z.string(), countdown: countdownOut })

export const countsContract = defineContract({
  // N33: the tiles under the bar and the search; the banner and the chip of a deadline never are.
  querystring: input({ companyId: id().optional(), siteId: id().optional(), q: z.string().trim().min(1).max(40).optional(), f: filterTerm() }),
  response: {
    200: output({
      now: z.string(),
      tiles: output({ openIncidents: z.number().int(), inailOpen: z.number().int(), nearMissesThisMonth: z.number().int(), hazardsOpen: z.number().int(), actionsOverdue: z.number().int() }),
      deadline: deadlineBanner.extend({ more: z.number().int() }).nullable(),
      next: deadlineBanner.nullable(),
      law: z.string(),
    }),
  },
})

const incidentParams = input({ incidentId: id() })

const actionOut = output({
  id: id(),
  seq: z.number().int(),
  title: z.string(),
  owner: output({ id: id(), name: z.string() }).nullable(),
  dueOn: z.string().nullable(),
  status: z.enum(ACTION_STATUSES),
  overdue: z.boolean(),
  doneAt: z.string().nullable(),
  doneBy: z.string().nullable(),
  evidenceNote: z.string().nullable(),
  cancelledAt: z.string().nullable(),
  cancelReason: z.string().nullable(),
  madeInto: z.enum(ACTION_LINKS).nullable(),
  record: output({ type: z.enum(['MaintenanceJob', 'RiskMeasure', 'TrainingSession']), id: id(), label: z.string(), status: z.string() }).nullable(),
  version: z.number().int(),
})

const ruleOut = output({ law: z.string(), statisticalFromDays: z.number().int(), insuranceAboveDays: z.number().int(), hoursAfterCertificate: z.number().int(), hoursAfterFatalAccident: z.number().int(), words: output({ en: z.array(z.string()), it: z.array(z.string()) }) })

export const rulesContract = defineContract({
  response: {
    200: output({
      rule: ruleOut,
      reminders: output({ hoursBefore: z.array(z.number().int()) }),
      floor: output({ anonymousKinds: z.array(z.enum(INCIDENT_KINDS)), photos: z.number().int(), photoMinutes: z.number().int(), emergencyNumbers: z.array(output({ site: z.string(), number: z.string() })) }),
      law: output({ incident: z.string(), people: z.string() }),
    }),
  },
})

const photoOut = output({ id: id(), name: z.string(), contentType: z.string(), sizeBytes: z.number().int(), availableAt: z.string().nullable() })
const byOut = output({ at: z.string(), by: z.string().nullable() })

export const recordContract = defineContract({
  params: incidentParams,
  response: {
    200: output({
      now: z.string(),
      incident: output({
        id: id(),
        number: z.string(),
        kind: z.enum(INCIDENT_KINDS),
        companyId: id(),
        siteId: id(),
        site: codeName,
        occurredAt: z.string(),
        reportedAt: z.string(),
        what: z.string(),
        ...whereOut,
        immediateAction: z.string().nullable(),
        maintenanceRequest: output({ id: id(), status: z.string(), unsafe: z.boolean() }).nullable(),
        /** The call for help it came from: when somebody called. */
        fromCall: output({ id: id(), calledAt: z.string() }).nullable(),
        severity: z.enum(INCIDENT_SEVERITIES).nullable(),
        status: z.enum(INCIDENT_STATUSES),
        reportedVia: z.enum(REPORTED_VIA),
        /** ANONYMOUS (no name stored), WORKER (named only where the site records workers: `hidden` otherwise), USER, SYSTEM (a machine lock). */
        reporter: output({ kind: z.enum(['ANONYMOUS', 'WORKER', 'USER', 'SYSTEM']), name: z.string().nullable(), hidden: z.boolean(), /** Sent from somebody's own phone: its name is the person's, so it is not said. */ ownPhone: z.boolean(), device: output({ id: id(), name: z.string() }).nullable() }),
        seen: byOut.nullable(),
        closed: byOut.nullable(),
        cancelled: byOut.extend({ reason: z.string().nullable() }).nullable(),
        /** `unnamed`: hurt, and still "a colleague, not named yet": they hold the closing. `doubt`: what is written of a person does not fit the
         * severity (only for who may open the people, and never what it is): asked once at the close, it holds nothing. */
    people: peopleCount.extend({ unnamed: z.number().int(), canOpen: z.boolean(), doubt: z.boolean() }),
        actions: z.array(actionOut),
        /** `question`: what is still owed to INAIL and holds the close (factory-domain safety/incidents/owed.ts); never of whom. */
        inail: output({ question: z.enum(INAIL_QUESTIONS).nullable(), deadlines: z.array(deadlineOut), canOpen: z.boolean(), law: z.string(), rule: ruleOut }),
        photos: z.array(photoOut),
        version: z.number().int(),
        canManage: z.boolean(),
        canPeople: z.boolean(),
        canClose: z.boolean(),
        law: output({ incident: z.string(), people: z.string() }),
      }),
    }),
  },
})

// ---- reporting -----------------------------------------------------------------------------------------------------------

const injury = {
  involvement: z.enum(INVOLVEMENTS),
  bodyParts: z.array(z.enum(BODY_PARTS)).max(BODY_PARTS.length).optional(),
  bodySide: z.enum(BODY_SIDES).nullable().optional(),
  nature: z.enum(INJURY_NATURES).nullable().optional(),
  firstAidGiven: z.boolean().optional(),
  sentToHospital: z.boolean().optional(),
}
/** `colleague` with an outsideName: one of the factory without a staff record here (or not named yet); without it: from outside. */
const personIn = input({ ...injury, employeeId: id().optional(), outsideName: words(INCIDENT_LIMITS.outsideName).optional(), colleague: z.boolean().optional() })

const reportOut = output({ incident: output({ id: id(), number: z.string(), kind: z.enum(INCIDENT_KINDS), status: z.literal('OPEN'), anonymous: z.boolean(), version: z.number().int() }), replayed: z.boolean() })

export const reportContract = defineContract({
  body: input({
    companyId: id(),
    siteId: id(),
    kind: z.enum(INCIDENT_KINDS),
    occurredAt: instant(),
    what: words(INCIDENT_LIMITS.what),
    areaId: id().optional(),
    stationId: id().optional(),
    machineId: id().optional(),
    place: words(INCIDENT_LIMITS.place).optional(),
    immediateAction: words(INCIDENT_LIMITS.immediateAction).optional(),
    maintenanceRequestId: id().optional(),
    people: z.array(personIn).max(INCIDENT_LIMITS.people).optional(),
    /** The call for a hurt person it is made of, and whether the one who called is the one who was hurt. */
    helpCallId: id().optional(),
    callerHurt: z.boolean().optional(),
  }),
  response: { 200: reportOut, 201: reportOut },
})

// ---- the calls for a hurt person that wait for a report (./hurt-calls.ts) ------------------------------------------------

export const hurtCallsContract = defineContract({
  querystring: input({ companyId: id().optional(), siteId: id().optional() }),
  response: {
    200: output({
      calls: z.array(
        output({
          id: id(),
          companyId: id(),
          site: ref,
          calledAt: z.string(),
          closedAt: z.string().nullable(),
          /** Nobody closed it, and no phone rings for it any more: first it is closed here. */
          stillOpen: z.boolean(),
          /** They called twice for one person, and took the last call back. */
          calledTwice: z.boolean(),
          calledOff: z.boolean(),
          /** The caller took it back when somebody stood there already. */
          takenBack: z.boolean(),
          mistake: z.boolean(),
          /** The reader may open who called, the words and the files (safety.incidents.people; each opening recorded). */
          canOpen: z.boolean(),
          /** Everybody who came, with their times; a floor worker by name only where the site names who does what. */
          came: z.array(output({ name: z.string().nullable(), office: z.boolean(), at: z.string(), here: z.string().nullable(), withdrew: z.boolean() })),
          station: ref.nullable(),
          place: z.string().nullable(),
          dueAt: z.string(),
          /** The law behind the time; null: the factory's own rule. */
          law: z.string().nullable(),
          callerKnown: z.boolean(),
          /** Reports made near that time: it may be one of them. */
          reports: z.array(output({ id: id(), number: z.string(), kind: z.enum(INCIDENT_KINDS), occurredAt: z.string(), version: z.number().int() })),
          canReport: z.boolean(),
          canAnswer: z.boolean(),
        }),
      ),
      more: z.boolean(),
    }),
  },
})
const callParams = input({ callId: id() })
export const noReportContract = defineContract({ params: callParams, body: input({ reason: z.enum(NO_REPORT_REASONS) }), response: { 200: output({ callId: id(), reason: z.enum(NO_REPORT_REASONS), replayed: z.boolean() }) } })
export const closeForgottenContract = defineContract({ params: callParams, response: { 200: output({ callId: id(), closed: z.boolean(), replayed: z.boolean() }) } })
export const noReportBackContract = defineContract({ params: callParams, response: { 200: output({ callId: id(), waits: z.boolean(), replayed: z.boolean() }) } })

// ---- the reports that were refused on their way from the floor (./refused-reports.ts) ---------------------------------------

export const refusedReportsContract = defineContract({
  querystring: input({ companyId: id().optional(), siteId: id().optional() }),
  response: {
    200: output({
      reports: z.array(
        output({
          id: id(),
          companyId: id(),
          site: ref,
          kind: z.enum(INCIDENT_KINDS),
          sentAt: z.string(),
          /** Somebody is named in it, or somebody was hurt. */
          hurt: z.boolean(),
          fromOwnPhone: z.boolean(),
          /** It was thrown off the device: nobody of the safety people read it all the same. */
          thrownAway: z.boolean(),
          canReport: z.boolean(),
        }),
      ),
      more: z.boolean(),
    }),
  },
})
const refusedParams = input({ refusedId: id() })
export const openRefusedContract = defineContract({
  params: refusedParams,
  response: {
    200: output({
      report: output({
        id: id(),
        kind: z.enum(INCIDENT_KINDS),
        sentAt: z.string(),
        sender: z.string().nullable(),
        where: z.string(),
        what: z.string().nullable(),
        people: z.array(output({ name: z.string(), unnamed: z.boolean(), fromOutside: z.boolean(), involvement: z.enum(INVOLVEMENTS) })),
        /** Why the server did not take it, in its words. */
        why: z.string(),
      }),
      recorded: z.boolean(),
    }),
  },
})
const madeOfRefused = output({ incident: output({ id: id(), number: z.string(), version: z.number().int() }), replayed: z.boolean() })
export const reportFromRefusedContract = defineContract({ params: refusedParams, response: { 200: madeOfRefused, 201: madeOfRefused } })
const refusedWaits = output({ refusedId: id(), waits: z.boolean(), replayed: z.boolean() })
export const putRefusedAwayContract = defineContract({ params: refusedParams, body: input({ reason: z.enum(REFUSED_AWAY_REASONS) }), response: { 200: refusedWaits } })
export const bringRefusedBackContract = defineContract({ params: refusedParams, response: { 200: refusedWaits } })

/** The tablet's report: kind, where, optional words and people; or without a name (a near miss or a hazard, nobody named). */
export const floorReportBody = input({
  kind: z.enum(INCIDENT_KINDS),
  occurredAt: instant().optional(),
  what: words(INCIDENT_LIMITS.what).optional(),
  language: z.enum(['en', 'it']).optional(),
  here: z.boolean().optional(),
  areaId: id().optional(),
  stationId: id().optional(),
  machineId: id().optional(),
  place: words(INCIDENT_LIMITS.place).optional(),
  immediateAction: words(INCIDENT_LIMITS.immediateAction).optional(),
  anonymous: z.boolean().optional(),
  people: z.array(input({ ...injury, who: z.enum(['ME', 'WORKER', 'COLLEAGUE', 'OUTSIDE']), workerId: id().optional(), outsideName: words(INCIDENT_LIMITS.outsideName).optional() })).max(INCIDENT_LIMITS.people).optional(),
})

export const floorReportContract = defineContract({ body: floorReportBody, response: { 200: reportOut, 201: reportOut } })

export const floorStartContract = defineContract({
  response: {
    200: output({
      emergency: output({ number: z.string(), firstAiders: z.array(output({ name: z.string(), shift: z.string().nullable() })) }),
      here: output({ station: ref, machines: z.array(output({ id: id(), assetNumber: z.string() })) }).nullable(),
      areas: z.array(ref),
      /** The people of the site, to say who of them was hurt or there; empty where the site keeps no names. */
      colleagues: z.array(output({ id: id(), name: z.string() })),
      anonymousKinds: z.array(z.enum(INCIDENT_KINDS)),
    }),
  },
})

export const floorIncidentContract = defineContract({
  params: incidentParams,
  response: { 200: output({ incident: output({ id: id(), number: z.string(), kind: z.enum(INCIDENT_KINDS), seenAt: z.string().nullable(), closed: z.boolean() }) }) },
})

// ---- the incident's own writes -----------------------------------------------------------------------------------------

const changedOut = output({ incident: output({ id: id(), version: z.number().int(), status: z.enum(INCIDENT_STATUSES).optional() }), replayed: z.boolean() })
/** null: it did not come from that call. */
export const fromCallContract = defineContract({ params: incidentParams, body: input({ version: version(), callId: id().nullable() }), response: { 200: changedOut } })

export const editContract = defineContract({
  params: incidentParams,
  body: input({
    version: version(),
    kind: z.enum(INCIDENT_KINDS).optional(),
    occurredAt: instant().optional(),
    what: words(INCIDENT_LIMITS.what).optional(),
    areaId: id().nullable().optional(),
    stationId: id().nullable().optional(),
    machineId: id().nullable().optional(),
    place: z.string().trim().max(INCIDENT_LIMITS.place).nullable().optional(),
    immediateAction: z.string().trim().max(INCIDENT_LIMITS.immediateAction).nullable().optional(),
    maintenanceRequestId: id().nullable().optional(),
    severity: z.enum(INCIDENT_SEVERITIES).nullable().optional(),
  }),
  response: { 200: changedOut },
})

export const seenContract = defineContract({
  params: incidentParams,
  response: { 200: output({ incident: output({ id: id(), version: z.number().int(), seenAt: z.string(), first: z.boolean() }), replayed: z.boolean() }) },
})

export const versionContract = defineContract({ params: incidentParams, body: input({ version: version() }), response: { 200: changedOut } })
export const cancelContract = defineContract({ params: incidentParams, body: input({ version: version(), reason: words(INCIDENT_LIMITS.reason) }), response: { 200: changedOut } })

// ---- people (protected) --------------------------------------------------------------------------------------------------

const personParams = input({ incidentId: id(), personId: id() })
const personWriteOut = output({ person: output({ id: id(), version: z.number().int() }), replayed: z.boolean() })
const personAwayOut = output({ person: output({ id: id(), removed: z.boolean() }), replayed: z.boolean() })

export const addPersonContract = defineContract({ params: incidentParams, body: personIn, response: { 200: personWriteOut, 201: personWriteOut } })
export const editPersonContract = defineContract({ params: personParams, body: personIn.extend({ version: version() }), response: { 200: personWriteOut } })
/** One hurt person of ours: INAIL needs no report by days for them; and the way back. */
export const answerDaysContract = defineContract({ params: personParams, body: input({ version: version() }), response: { 200: personWriteOut } })
export const removePersonContract = defineContract({ params: personParams, body: input({ version: version() }), response: { 200: personAwayOut } })

const personOut = output({
  id: id(),
  involvement: z.enum(INVOLVEMENTS),
  employee: output({ id: id(), name: z.string() }).nullable(),
  outsideName: z.string().nullable(),
  /** Somebody of the factory, named by hand or not named yet; false with an outsideName: from outside. */
  colleague: z.boolean(),
  bodyParts: z.array(z.enum(BODY_PARTS)),
  bodySide: z.enum(BODY_SIDES).nullable(),
  nature: z.enum(INJURY_NATURES).nullable(),
  firstAidGiven: z.boolean(),
  sentToHospital: z.boolean(),
  noDaysReport: z.boolean(),
  filings: z.number().int(),
  version: z.number().int(),
})

export const openPeopleContract = defineContract({
  params: incidentParams,
  response: { 200: output({ incident: output({ id: id(), number: z.string() }), people: z.array(personOut), recorded: z.boolean(), law: z.string() }) },
})

/** POST …/calls/:callId/open: what was said and shown in the calls of one accident, the first one first. */
export const openCallContract = defineContract({
  params: input({ callId: id() }),
  response: {
    200: output({
      calls: z.array(
        output({
          id: id(),
          calledAt: instant(),
          /** null: nobody was signed in, or the site does not keep who. */
          caller: z.string().nullable(),
          words: z.string().nullable(),
          answer: z.string().nullable(),
          files: z.array(output({ id: id(), name: z.string(), kind: z.string(), contentType: z.string() })),
          /** Its health went for good after its term: nothing is left to read. */
          erased: z.boolean(),
        }),
      ),
      recorded: z.boolean(),
      law: z.string(),
    }),
  },
})

export const showPeopleContract = defineContract({
  body: input({ incidentIds: z.array(id()).min(1).max(INCIDENT_LIMITS.peopleList) }),
  response: { 200: output({ incidents: z.array(output({ id: id(), people: z.array(personOut) })), recorded: z.boolean() }) },
})

export const openFilingsContract = defineContract({
  params: incidentParams,
  response: {
    200: output({
      incident: output({ id: id(), number: z.string(), occurredAt: z.string() }),
      now: z.string(),
      filings: z.array(
        output({
          id: id(),
          personId: id(),
          person: output({ employeeId: id().nullable(), name: z.string() }),
          type: z.enum(FILING_TYPES),
          status: z.enum(FILING_STATUSES),
          state: z.enum(FILING_STATES),
          expectedAbsenceDays: z.number().int().nullable(),
          actualAbsenceDays: z.number().int().nullable(),
          certificateReference: z.string().nullable(),
          certificateReceivedAt: z.string().nullable(),
          dueAt: z.string().nullable(),
          countdown: countdownOut.nullable(),
          filedAt: z.string().nullable(),
          filedBy: z.string().nullable(),
          protocolNumber: z.string().nullable(),
          notNeededAt: z.string().nullable(),
          notNeededBy: z.string().nullable(),
          receipt: output({ fileId: id(), name: z.string() }).nullable(),
          version: z.number().int(),
        }),
      ),
      recorded: z.boolean(),
      rule: output({ law: z.string(), statisticalFromDays: z.number().int(), insuranceAboveDays: z.number().int(), hoursAfterCertificate: z.number().int(), hoursAfterFatalAccident: z.number().int(), words: output({ en: z.array(z.string()), it: z.array(z.string()) }) }),
    }),
  },
})

// ---- INAIL filings -------------------------------------------------------------------------------------------------------

const filingParams = input({ incidentId: id(), filingId: id() })
const absence = () => z.number().int().min(0).max(INCIDENT_LIMITS.absenceDays)
const filingStateOut = output({ id: id(), version: z.number().int(), status: z.enum(FILING_STATUSES), dueAt: z.string().nullable() })

export const addFilingContract = defineContract({
  params: incidentParams,
  // B-W2b-GF2: `fatal` true: a fatal or presumed fatal accident (type FATAL, due 24 hours after it; no absence, no certificate).
  body: input({ incidentPersonId: id(), expectedAbsenceDays: absence().optional(), fatal: z.boolean().optional(), certificateReference: words(INCIDENT_LIMITS.certificate).optional(), certificateReceivedAt: instant().optional() }),
  response: { 200: output({ filings: z.array(filingStateOut), replayed: z.boolean() }), 201: output({ filings: z.array(filingStateOut), replayed: z.boolean() }) },
})

export const editFilingContract = defineContract({
  params: filingParams,
  body: input({ version: version(), expectedAbsenceDays: absence().nullable().optional(), actualAbsenceDays: absence().nullable().optional(), certificateReference: z.string().trim().max(INCIDENT_LIMITS.certificate).nullable().optional(), certificateReceivedAt: instant().optional() }),
  response: { 200: output({ filing: filingStateOut, added: z.array(filingStateOut), replayed: z.boolean() }) },
})

export const fileFilingContract = defineContract({
  params: filingParams,
  body: input({ version: version(), filedAt: instant(), protocolNumber: words(INCIDENT_LIMITS.protocol) }),
  response: { 200: output({ filing: filingStateOut, replayed: z.boolean() }) },
})

export const neededContract = defineContract({ params: filingParams, body: input({ version: version() }), response: { 200: output({ filing: filingStateOut, replayed: z.boolean() }) } })

// ---- actions -------------------------------------------------------------------------------------------------------------

const makeIn = z.discriminatedUnion('into', [
  input({ into: z.literal('MAINTENANCE_JOB'), machineId: id().optional(), type: z.enum(JOB_TYPES).optional(), priority: z.enum(PRIORITIES).optional(), problem: words(1000).optional(), assigneeId: id().optional(), assigneeWorkerId: id().optional() }),
  input({ into: z.literal('RISK_MEASURE'), assessmentId: id().optional(), risk: words(500).optional() }),
  input({
    into: z.literal('TRAINING_SESSION'),
    courseId: id(),
    heldOn: businessDate(),
    hours: z.string().regex(/^(?:[0-9]|1[0-9]|2[0-4])(?:\.[0-9]{1,2})?$/, 'Hours above 0, at most 24 (up to two decimals).').refine((value) => Number(value) > 0, 'Hours above 0.'),
    language: z.string().regex(/^[a-z]{2}$/, 'A two-letter language (ISO 639-1).'),
    trainerEmployeeId: id().optional(),
    trainerName: words(200).optional(),
    location: words(200).optional(),
  }),
])

const actionParams = input({ incidentId: id(), actionId: id() })
const actionWriteOut = output({ action: output({ id: id(), version: z.number().int(), madeInto: z.enum(ACTION_LINKS).nullable().optional(), recordId: id().nullable().optional(), status: z.enum(ACTION_STATUSES).optional() }), replayed: z.boolean() })

export const addActionContract = defineContract({
  params: incidentParams,
  body: input({ title: words(INCIDENT_LIMITS.title), ownerId: id().optional(), dueOn: businessDate().optional(), make: makeIn.optional() }),
  response: { 200: actionWriteOut, 201: actionWriteOut },
})
export const makeActionContract = defineContract({ params: actionParams, body: input({ version: version(), make: makeIn }), response: { 200: actionWriteOut } })
export const editActionContract = defineContract({
  params: actionParams,
  body: input({ version: version(), title: words(INCIDENT_LIMITS.title).optional(), ownerId: id().nullable().optional(), dueOn: businessDate().nullable().optional(), evidenceNote: z.string().trim().max(INCIDENT_LIMITS.evidence).nullable().optional() }),
  response: { 200: actionWriteOut },
})
export const doneActionContract = defineContract({ params: actionParams, body: input({ version: version(), evidenceNote: words(INCIDENT_LIMITS.evidence).optional() }), response: { 200: actionWriteOut } })
export const cancelActionContract = defineContract({ params: actionParams, body: input({ version: version(), reason: words(INCIDENT_LIMITS.reason) }), response: { 200: actionWriteOut } })

// ---- files ---------------------------------------------------------------------------------------------------------------

const announceIn = input({ originalName: words(500), contentType: z.string().trim().min(1).max(200), sizeBytes: z.number().int().min(1), sha256: z.string() })
const uploadOut = output({ file: fileView, upload: presignedView })
const fileOut = output({ file: fileView })
const downloadOut = output({ download: presignedView })

export const announcePhotoContract = defineContract({ params: incidentParams, body: announceIn, response: { 201: uploadOut } })
export const completePhotoContract = defineContract({ params: input({ incidentId: id(), fileId: id() }), response: { 200: fileOut } })
/** owr-f1-wall5: the tablet's confirm answers the floor's view of its own photo (no price-named key, none of the office's columns). */
export const completeFloorPhotoContract = defineContract({ params: input({ incidentId: id(), fileId: id() }), response: { 200: output({ file: floorFileView }) } })
export const downloadPhotoContract = defineContract({ params: input({ incidentId: id(), fileId: id() }), response: { 200: downloadOut } })
export const announceReceiptContract = defineContract({ params: filingParams, body: announceIn, response: { 201: uploadOut } })
export const completeReceiptContract = defineContract({ params: input({ incidentId: id(), filingId: id(), fileId: id() }), response: { 200: fileOut } })
export const openReceiptContract = defineContract({ params: input({ incidentId: id(), filingId: id(), fileId: id() }), response: { 200: downloadOut } })
/** POST …/calls/:callId/files/:fileId/open: a photo or a voice note of such a call (a COPY recorded). */
export const openCallFileContract = defineContract({ params: input({ callId: id(), fileId: id() }), response: { 200: downloadOut } })
