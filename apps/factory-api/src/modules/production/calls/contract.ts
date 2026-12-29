import { inWords } from '@nexus/factory-domain/core/errors'
import { z } from 'zod'
import { businessDate, defineContract, id, input, instant, output, overrideField, quantity } from '@nexus/factory-domain/core/contracts'
import {
  CALL_KINDS,
  CALL_LIMITS,
  CALL_STATUSES,
  CALL_MOVES,
  CALL_TILES,
  CALL_VIEWS,
  isRequestedQuantity,
  MATERIAL_REASONS,
  MAX_REQUESTED_QUANTITY,
  OUTCOME_TYPES,
  RESOLUTION_CODE,
  STATION_CALL_STATES, SAME_PERSON_ANSWERS } from '@nexus/factory-domain/production/calls/rules'
// owb-fl3 (S5 server B): the floor's problem and ask windows, photo and voice on a call.
import { ASK_TO_KINDS, CALL_FILE_LIMITS, CALL_SPOTS, FLOOR_CALL_GROUPS } from '@nexus/factory-domain/production/baskets/signals'
import { SAFETY_CODE, TOLD_PLACES } from '@nexus/factory-domain/production/calls/place'
import { CALL_CLOSERS } from '@nexus/factory-domain/production/calls/closed'
import { heardOut } from './heard-contract'
import { departmentView } from '../baskets/contract'
import { fileView, presignedView } from '../../../platform/files/contract'
import { floorFileView } from '../../../platform/files/floor-view' // owr-f1-wall3
import { FILTER_LIMITS, filterTerm } from '@nexus/factory-domain/views/filters/term' // N33

/**
 * The help calls' routes (B-W2b-35; MES-142 … MES-145, MES-147, MES-137; design floor.help SCR-172, production.calls
 * SCR-142, floor.supervisor "Calls", floor.display "Stations", production.settings "Help-call routing"). No money
 * anywhere. People: `{ kind, name }` — an office user by name in the office; a floor worker (the caller, a team leader
 * who answered) by name only inside one call; lists name nobody else. A call rule's refusal is a 409 with the issues
 * `refusal/<CODE>` (factory-domain production/calls/rules CALL_REFUSALS) and `fix`.
 */

const version = () => z.number().int().min(1)
const csv = <T extends readonly [string, ...string[]]>(values: T) =>
  z
    .string()
    .transform((value) => value.split(',').map((part) => part.trim()).filter((part) => part.length > 0))
    .pipe(z.array(z.enum(values)))
const note = (max: number) => z.string().trim().min(1).max(max)
const words = z.record(z.string(), z.string())
/** What a material call asks (B-W2b-81; MES-137): a tile's code and how much; each told once. */
const request = { reasonCode: z.enum(MATERIAL_REASONS).optional(), requestedQuantity: quantity().refine(isRequestedQuantity, { message: `Expected a quantity above 0, at most ${MAX_REQUESTED_QUANTITY}.` }).optional() }
const place = output({ id: id(), code: z.string(), name: z.string() })
const person = output({ kind: z.enum(['USER', 'WORKER']), name: z.string().nullable() })
const typeWords = { labelIt: z.string(), labelEn: z.string(), labelI18n: words, icon: z.string().nullable(), colour: z.string().nullable() }
const times = output({ responseSeconds: z.number().int().nullable(), onTheWaySeconds: z.number().int().nullable(), resolveSeconds: z.number().int().nullable() })

// ---- views ---------------------------------------------------------------------------------------------------------------

export const typeOut = output({
  id: id(),
  companyId: id(),
  siteId: id(),
  code: z.string(),
  kind: z.enum(CALL_KINDS),
  ...typeWords,
  /** The code is an active code of the HELP_CALL reason list (else the tile shows the code itself). */
  codeListed: z.boolean(),
  responder: output({
    /** TEAM: the type's team; TEAM_LEADERS: no team named, the site's team leaders answer. */
    kind: z.enum(['TEAM', 'TEAM_LEADERS']),
    team: output({ id: id(), code: z.string(), name: z.string(), active: z.boolean() }).nullable(),
    /** How many answer now ("members count"). */
    members: z.number().int(),
  }),
  escalateAfterMinutes: z.number().int().nullable(),
  /** The off-standard code the station's waiting books to while a call is open (MES-148, B-W2b-29); null: not booked. */
  waitingCode: output({ id: id(), code: z.string(), labelIt: z.string(), labelEn: z.string(), active: z.boolean() }).nullable(),
  sortOrder: z.number().int(),
  active: z.boolean(),
  version: z.number().int(),
  usedCount: z.number().int(),
  openCount: z.number().int(),
})

export const callOut = output({
  id: id(),
  version: z.number().int(),
  siteId: id(),
  status: z.enum(CALL_STATUSES),
  open: z.boolean(),
  /** Closed by the system: nobody had closed it, and its person called anew. */
  lapsed: z.boolean(),
  /** A person hurt: open, and no sign of life for half an hour. It never answers a press of today. */
  old: z.boolean(),
  /** Its last sign of life: a screen with no network counts from it. Null: every other kind. */
  aliveAt: z.string().nullable(),
  /** A person hurt: when they pressed last. A screen that ends the call says back which press it knew. */
  pressedAt: z.string().nullable(),
  type: output({ id: id(), code: z.string(), kind: z.enum(CALL_KINDS), ...typeWords }),
  /** Where it was sent from; a sender who stood at no station: the place they said, or words that it is not known (`saidPlace`). */
  station: place,
  /** null: sent from `station`. Else its sender stood at no station: the place they named since, or null: not said yet. */
  saidPlace: output({ name: z.string().nullable() }).nullable(),
  /** The place of the call alone (its station, or what was said); null: not said yet. */
  where: z.string().nullable(),
  /** The office's list, a person hurt only: who calls, where the site names workers (as the bell says it). Null for every other kind. */
  calledBy: z.string().nullable(),
  /** The office's list, a person hurt only: the emergency number of the country the site stands in. Null for every other kind. */
  emergency: z.string().nullable(),
  /** A person hurt: how often everybody was called anew, when somebody last said "I am coming", whether somebody is there, and whether phones still ring for it. Null: every other kind. */
  ring: output({ count: z.number().int(), comingAt: z.string().nullable(), here: z.boolean(), rings: z.boolean(), noPhone: z.boolean() }).nullable(),
  line: place.nullable(),
  workOrder: output({ id: id(), number: z.string() }).nullable(),
  bundle: output({ id: id(), code: z.string() }).nullable(),
  responderTeam: place.nullable(),
  note: z.string().nullable(),
  /** A closed call for a person hurt: its words, its answer and who called are for safety only (`true`: this reader does not read them). */
  healthHidden: z.boolean(),
  /** The reader may open them through the safety people's door. */
  healthOpens: z.boolean(),
  /** B-W2b-81 (MES-137): what a material call asks: a tile of MATERIAL_REASONS and how much (decimal text, no unit). */
  reasonCode: z.string().nullable(),
  requestedQuantity: z.string().nullable(),
  sentAt: z.string(),
  seenAt: z.string().nullable(),
  onTheWayAt: z.string().nullable(),
  solvedAt: z.string().nullable(),
  cancelledAt: z.string().nullable(),
  escalatedAt: z.string().nullable(),
  /** Whole seconds since it was sent, while open (the elapsed time). */
  openSeconds: z.number().int().nullable(),
  times,
  /** Who saw it first: an office user by name in the office; a floor worker never by name in a list. */
  seenBy: person.nullable(),
  resolutionCode: z.string().nullable(),
  outcome: output({ recordType: z.string(), recordId: id() }).nullable(),
  /** The station's waiting while it was open is booked to off-standard time (MES-148: "Waiting time not counted"). */
  waitingBooked: z.boolean(),
})

const step = z.enum(['SENT', 'SEEN', 'ON_THE_WAY', 'SOLVED', 'CANCELLED'])
export const callRecordOut = callOut.extend({
  /** The caller: only where the site's floor records name workers. */
  caller: person.nullable(),
  timeline: z.array(output({ step, at: z.string(), by: person.nullable() })),
  /** Who is coming (design floor.help "Paolo · maintenance · on the way"), while open. */
  coming: output({ step: z.enum(['SEEN', 'ON_THE_WAY']), by: person.nullable(), team: place.nullable() }).nullable(),
  resolutionNote: z.string().nullable(),
  /** The accident's report made of it. */
  report: output({ id: id(), number: z.string() }).nullable(),
  /** A person hurt: everybody who came, with their times and how it ended. */
  came: z.array(output({ by: person, at: z.string(), here: z.string().nullable(), ended: z.enum(['WITHDREW', 'CLOSED']).nullable(), endedAt: z.string().nullable() })),
  /** A person hurt: everybody who comes, since when, and since when they are there (null: not yet). `me`: the reader. */
  comers: z.array(output({ by: person.nullable(), me: z.boolean(), at: z.string(), here: z.string().nullable() })),
  /** For its caller, while it waits: who has it now (./heard.ts); null: not asked here, or it could not be read. */
  heard: heardOut.nullable(),
  waiting: output({ blockId: id(), code: z.string(), status: z.string(), startedAt: z.string(), endedAt: z.string().nullable() }).nullable(),
  bookWaiting: z.boolean(),
})

// ---- the station (floor.help) ----------------------------------------------------------------------------------------------

const stationOut = output({ id: id(), code: z.string(), name: z.string(), line: place.nullable() })

export const stationStateContract = defineContract({
  response: {
    200: output({
      /** Who a call names at the site: WORKER (the signed-in worker, once they acknowledged the notice) or STATION. */
      subject: z.enum(['WORKER', 'STATION']),
      /** The emergency number of the country the site stands in. */
      emergency: z.string(),
      /** The department the person stood in last on their own phone and has not said today; null: said, or none. */
      stoodAt: id().nullable(),
      station: stationOut.nullable(),
      /** At no station: the place a call from here says (the department picked); null: not known, it is asked after the call. */
      place: z.string().nullable(),
      /** The tiles: the site's active types in their order, each with this station's open call of it. */
      tiles: z.array(output({ type: typeOut.pick({ id: true, code: true, kind: true, labelIt: true, labelEn: true, labelI18n: true, icon: true, colour: true, sortOrder: true }), open: callRecordOut.nullable() })),
      /** This station's open calls (an inactive type's still open call too). */
      open: z.array(callRecordOut),
      /** This person's call for a person hurt that somebody closed a short time ago, and by whom (a role): they may press again. */
      closedHurt: output({ id: id(), by: z.enum(CALL_CLOSERS) }).nullable(),
    }),
  },
})

const sendFields = input({
  /** The site's call type; a person hurt is sent by its `code` instead. */
  typeId: id().optional(),
  /** The red button: a person is hurt. By its code, so a site that lacks the kind, or a phone that read nothing yet, sends it all the same (./hurt.ts). */
  code: z.literal(SAFETY_CODE).optional(),
  /** The tablet's own id for the call (A1 §3.8): a resent call is made once. */
  clientEventId: z.string().regex(/^[A-Za-z0-9._:-]{1,80}$/, 'A client event id is 1 to 80 letters, digits, dots, colons, underscores or hyphens.'),
  /**
   * Another station of the site: the team leader calls for it (floor.lead). Default: the tablet's station. owr-ov-c5 (BLOCKS.md C52):
   * anyone else too, with a reason — the kit's 409 `override/OTHER_STATION` asks it (`override`); the call's audit row says where it
   * was sent from.
   */
  stationId: id().optional(),
  /** What it is about: a work order (and a bundle of it). A material call names what is missing in `note` (MES-137). */
  workOrderId: id().optional(),
  bundleId: id().optional(),
  note: note(CALL_LIMITS.note).optional(),
  /** B-W2b-81: a material call's reason and quantity, at once; one tap sends none, "Add details" tells them after. */
  ...request,
  /**
   * owr-s5-15 (lead 14's yes, W-19 (2); design P help window: the five needs under BOTH Designer and Team leader): whom the worker
   * asked — the one picked in the Ask window, kept on the call once (HelpCall.askTo). Only an ask of the window names someone (the
   * locked basket's ask: the team leader only); none: by the code.
   */
  askTo: z.enum(ASK_TO_KINDS).optional(),
  /** When it was tapped on the tablet (a queued call sent later); kept when believable. */
  occurredAt: instant().optional(),
  /** A person is hurt, and it is another one than the open calls are about: a call of its own, also at the same place. */
  another: z.boolean().optional(),
  /** "Call again", pressed on the card of the open calls for a person hurt: those ring again, wherever the person is now. */
  again: z.boolean().optional(),
  /** owr-ov-c5 (C52): the reason for a call for another station (codes ['OTHER_STATION']); a team leader needs none. */
  override: overrideField().optional(),
})
const sendBody = sendFields.refine((body) => (body.typeId === undefined) !== (body.code === undefined), { path: ['typeId'], ...inWords('Name the call by its type, or by the code SAFETY.', 'Indica la chiamata con il suo tipo, o con il codice SAFETY.') })
export type SendBody = z.infer<typeof sendBody>

const sendAnswer = output({
  call: callRecordOut,
  /** true: this station's open call of the type (a second tap): nothing new was sent (MES-143). */
  existing: z.boolean(),
  replayed: z.boolean(),
})
export const sendContract = defineContract({ body: sendBody, response: { 201: sendAnswer, 200: sendAnswer } })

// ---- the device alone (./device-call.ts): a person hurt, and nobody is signed in -------------------------------------------------

export const deviceHurtSendContract = defineContract({
  /** `sentAt`: the device's clock at the send, against which `occurredAt` is put right. */
  body: input({ clientEventId: sendFields.shape.clientEventId, occurredAt: instant().optional(), sentAt: instant().optional(), another: z.boolean().optional(), again: z.boolean().optional() }),
  response: { 201: output({ call: output({ id: id() }), existing: z.boolean() }), 200: output({ call: output({ id: id() }), existing: z.boolean() }) },
})
/** Where the person is, told on the device after the call; and the call taken back in its first two minutes. */
export const deviceHurtPlaceContract = defineContract({ body: input({ callId: id(), departmentId: id() }), response: { 200: output({ call: output({ id: id() }), place: z.string() }) } })
export const deviceHurtMistakeContract = defineContract({ body: input({ callId: id() }), response: { 200: output({ call: output({ id: id() }) }) } })
const deviceCall = output({
  id: id(),
  status: z.enum(CALL_STATUSES),
  minutes: z.number().int(),
  heard: z.boolean(),
  comers: z.array(output({ minutes: z.number().int(), here: z.boolean() })),
  place: z.string().nullable(),
  asksPlace: z.boolean(),
  changesPlace: z.boolean(),
  mistake: z.boolean(),
})
export const deviceHurtContract = defineContract({
  response: {
    200: output({
      emergency: z.string(),
      /** The device's newest open call. Nobody is named: who comes is only counted. */
      call: deviceCall.nullable(),
      /** All of them, the oldest first: one for each person hurt. */
      calls: z.array(deviceCall),
      /** The factory's departments, only while a call is open whose place is told here. */
      departments: z.array(departmentView),
      closed: output({ id: id(), by: z.enum(CALL_CLOSERS) }).nullable(),
    }),
  },
})

const callParams = input({ callId: id() })
const callAnswer = output({ call: callRecordOut, replayed: z.boolean() })

export const detailsContract = defineContract({
  params: callParams,
  /**
   * Words, a material call's reason and quantity (B-W2b-81), or both; the words replace, the reason and quantity are told once.
   * `departmentId`: where the person is, for a call sent from no station (`saidPlace`): said after the call went out, never before.
   */
  body: input({ version: version().optional(), note: note(CALL_LIMITS.note).optional(), departmentId: id().optional(), ...request }).refine((body) => body.departmentId !== undefined || body.note !== undefined || body.reasonCode !== undefined || body.requestedQuantity !== undefined, { message: 'Say something: words, a reason, a quantity or where you are.' }),
  response: { 200: callAnswer },
})

/** The last press for a person hurt that the screen knew when its person said that the call is over (factory-domain calls/ring calledAgainSince). */
const sawPressAt = () => instant().optional()
const stationClose = input({ version: version().optional(), occurredAt: instant().optional(), sawPressAt: sawPressAt() })
export const stationSolveContract = defineContract({ params: callParams, body: stationClose, response: { 200: callAnswer } })
export const stationCancelContract = defineContract({ params: callParams, body: stationClose, response: { 200: callAnswer } })
/** Two open calls for a person hurt of one caller (./same.ts): the same person, and where they are; and the way back. */
export const samePersonContract = defineContract({
  params: callParams,
  body: input({ earlierId: id(), answer: z.enum(SAME_PERSON_ANSWERS) }),
  response: { 200: output({ call: callRecordOut, closedId: id(), replayed: z.boolean() }) },
})
export const callAgainForContract = defineContract({ params: callParams, body: input({ clientEventId: sendFields.shape.clientEventId }), response: { 200: callAnswer } })

// ---- the calls for me (./heard.ts) -----------------------------------------------------------------------------------------

export const forMeContract = defineContract({
  response: {
    200: output({
      calls: z.array(
        output({
          id: id(),
          status: z.enum(CALL_STATUSES),
          type: output({ code: z.string(), kind: z.enum(CALL_KINDS), ...typeWords }),
          group: z.enum(FLOOR_CALL_GROUPS).nullable(),
          hurt: z.boolean(),
          /** Where to go; `name` in the words it was said in. */
          place: output({ told: z.enum(TOLD_PLACES), name: z.string().nullable(), maybe: z.string().nullable() }),
          basket: output({ id: id(), code: z.string(), name: z.string() }).nullable(),
          note: z.string().nullable(),
          /** Who calls: only where the site names workers. */
          by: z.string().nullable(),
          /** A person hurt whose call names nobody: the device it came from. */
          device: z.string().nullable(),
          sentAt: z.string(),
          minutes: z.number().int(),
          escalated: z.boolean(),
          mine: z.boolean(),
          /** A person hurt: the reader is there; who else comes; how often it was rung again (a new ring sounds again). */
          here: z.boolean(),
          comers: z.array(output({ name: z.string().nullable(), office: z.boolean(), minutes: z.number().int(), here: z.boolean() })),
          rung: z.number().int(),
          /** A person hurt: when they pressed last (null: another kind of call). */
          pressedAt: z.string().nullable(),
          /** The reader said "I am here", and the person called again since: they say it anew. */
          again: z.boolean(),
          /** The person called again from another place: where they were when the reader was coming. */
          before: z.string().nullable(),
          /** The reader was on the way, and somebody else closed it a moment ago: who (a role). Null: it is open. */
          closed: z.enum(CALL_CLOSERS).nullable(),
          /** A person hurt: the number to call at the site of the call, so every phone that hears it shows the same one. Null: another kind of call. */
          emergency: z.string().nullable(),
        }),
      ),
      /** The reader's own open calls for a person hurt, with who has them and who comes (./own-hurt.ts). */
      own: z.array(output({ id: id(), status: z.enum(CALL_STATUSES), sentAt: z.string(), place: z.string().nullable(), heard: heardOut.nullable(), seenBy: z.string().nullable(), comers: z.array(output({ by: person.nullable(), at: z.string(), here: z.string().nullable() })) })),
      /** Their last one, that somebody else closed a moment ago: who, as a role. Null: none, or another one is open. */
      ownClosed: output({ id: id(), by: z.enum(CALL_CLOSERS) }).nullable(),
    }),
  },
})

// ---- answering (the line view, the office) --------------------------------------------------------------------------------

const answerBody = { version: version().optional(), occurredAt: instant().optional(), sawPressAt: sawPressAt() }
export const seenContract = defineContract({ params: callParams, body: input(answerBody), response: { 200: callAnswer } })
export const onTheWayContract = defineContract({ params: callParams, body: input(answerBody), response: { 200: callAnswer } })
/** A person hurt: who comes says that they are there, or that they cannot come after all. */
export const hereContract = defineContract({ params: callParams, body: input(answerBody), response: { 200: callAnswer } })
export const notComingContract = defineContract({ params: callParams, body: input(answerBody), response: { 200: callAnswer } })
export const solveContract = defineContract({
  params: callParams,
  body: input({
    ...answerBody,
    /** How it was solved (BROUGHT, FIXED, ADJUSTED…). */
    resolutionCode: z.string().trim().regex(RESOLUTION_CODE, 'A resolution code is 2 to 40 upper-case letters, digits and underscores, starting with a letter.').optional(),
    resolutionNote: note(CALL_LIMITS.resolutionNote).optional(),
  }),
  response: { 200: callAnswer },
})
export const cancelContract = defineContract({
  params: callParams,
  body: input({ ...answerBody, reason: note(CALL_LIMITS.reason) }),
  response: { 200: callAnswer },
})
/**
 * owr-s5-7 step 2 (prototype office.js:91, the Design desk's red card "Design not clear" → "It is clear now"): the floor's UNCLEAR
 * problem solved with CLEAR_NOW and no words (./asks.ts clearDesignProblem); any other call → 409 refusal/NOT_UNCLEAR.
 */
export const clearNowContract = defineContract({ params: callParams, body: input({ version: version().optional() }), response: { 200: callAnswer } })
export const outcomeContract = defineContract({
  params: callParams,
  body: input({ version: version().optional(), recordType: z.enum(OUTCOME_TYPES), recordId: id() }),
  response: { 200: callAnswer },
})

/** A step of a call queued on a tablet (floor-sync `andon.call.answer`): a responder's, or the station's own close. */
export const queuedAnswerBody = input({
  callId: id(),
  step: z.enum(CALL_MOVES),
  version: version().optional(),
  occurredAt: instant().optional(),
  sawPressAt: sawPressAt(),
  resolutionCode: z.string().trim().regex(RESOLUTION_CODE).optional(),
  resolutionNote: note(CALL_LIMITS.resolutionNote).optional(),
  reason: note(CALL_LIMITS.reason).optional(),
})

// ---- the office -----------------------------------------------------------------------------------------------------------

export const listCallsContract = defineContract({
  querystring: input({
    siteId: id().optional(),
    lineId: id().optional(),
    stationId: id().optional(),
    typeId: id().optional(),
    kind: csv(CALL_KINDS).optional(),
    status: csv(CALL_STATUSES).optional(),
    /** open (default: the inbox, a person who is hurt first, then the newest), closed or all (newest first). */
    view: z.enum(CALL_VIEWS).default('open'),
    tile: z.enum(CALL_TILES).optional(),
    /** Sent on or after / before these days of the site (inclusive). */
    from: businessDate().optional(),
    to: businessDate().optional(),
    /** B-PR-04a: only the calls on one customer's work orders (inside the caller's reach: another customer's gives none). */
    partyId: id().optional(),
    /** N33: the filter bar's term (factory-domain views/filters, CALL_FILTERS). */
    f: filterTerm(),
    /** N33: what a person types: the type's words, the station, the line, the work order, the bundle or the team (it searched only the rows on the screen). */
    q: z.string().trim().min(1).max(FILTER_LIMITS.search).optional(),
    cursor: id().optional(),
    limit: z.coerce.number().int().min(1).max(200).default(50),
  }),
  response: { 200: output({ calls: z.array(callOut), nextCursor: id().nullable() }) },
})

export const countsContract = defineContract({
  // B-PR-04a: partyId = the calls on one customer's work orders (inside the caller's reach).
  querystring: input({ siteId: id().optional(), lineId: id().optional(), partyId: id().optional(), /* N33: the filter bar and the search, as the list */ f: filterTerm(), q: z.string().trim().min(1).max(FILTER_LIMITS.search).optional() }),
  response: {
    200: output({
      tiles: output({ OPEN: z.number().int(), WAITING: z.number().int(), ANSWERED_TODAY: z.number().int() }),
      /** The median of today's calls' response times (sent → seen), per site and line: never per person. */
      medianResponseSeconds: z.number().int().nullable(),
      waitingMinutes: z.number().int(),
    }),
  },
})

export const byHourContract = defineContract({
  querystring: input({ siteId: id(), date: businessDate().optional(), lineId: id().optional() }),
  response: {
    200: output({
      date: z.string(),
      timeZone: z.string(),
      hours: z.array(output({ hour: z.number().int(), calls: z.number().int(), byKind: z.record(z.string(), z.number().int()), byLine: z.array(output({ lineId: id().nullable(), count: z.number().int() })) })),
      byKind: z.array(output({ kind: z.enum(CALL_KINDS), calls: z.number().int(), answered: z.number().int(), medianResponseSeconds: z.number().int().nullable() })),
      lines: z.array(place),
    }),
  },
})

export const callRecordContract = defineContract({
  params: callParams,
  response: { 200: output({ call: callRecordOut, canAnswer: z.boolean(), canNameOutcome: z.boolean() }) },
})

export const boardContract = defineContract({
  querystring: input({ lineId: id().optional() }),
  response: {
    200: output({
      line: place,
      asOf: z.string(),
      /** Each station of the line: its call state (no names, no output per station: Owner answer F2). */
      stations: z.array(
        output({
          id: id(),
          code: z.string(),
          name: z.string(),
          state: z.enum(STATION_CALL_STATES),
          /** An open MATERIAL call: "waiting for material". */
          material: z.boolean(),
          calls: z.array(output({ id: id(), kind: z.enum(CALL_KINDS), code: z.string(), status: z.enum(CALL_STATUSES), sentAt: z.string(), openSeconds: z.number().int() })),
        }),
      ),
      /** The line's open calls, oldest first, to answer (the line view's "Calls"). */
      calls: z.array(callOut),
      canAnswer: z.boolean(),
    }),
  },
})

// ---- the types (Floor rules & codes › Help-call routing) -------------------------------------------------------------------

export const listTypesContract = defineContract({
  querystring: input({ siteId: id(), active: z.enum(['true', 'false']).transform((value) => value === 'true').optional() }),
  response: { 200: output({ site: place, types: z.array(typeOut), canManage: z.boolean() }) },
})

const routing = {
  responderTeamId: id().nullable().optional(),
  escalateAfterMinutes: z.number().int().nullable().optional(),
  offStandardCodeId: id().nullable().optional(),
  sortOrder: z.number().int().optional(),
}
export const createTypeContract = defineContract({
  body: input({ siteId: id(), code: z.string().trim().min(2).max(40), kind: z.enum(CALL_KINDS), ...routing }),
  response: { 201: output({ type: typeOut, replayed: z.boolean() }), 200: output({ type: typeOut, replayed: z.boolean() }) },
})
export const updateTypeContract = defineContract({
  params: input({ typeId: id() }),
  body: input({ version: version(), kind: z.enum(CALL_KINDS).optional(), active: z.boolean().optional(), ...routing }),
  response: { 200: output({ type: typeOut, replayed: z.boolean() }) },
})


// ── owb-fl3 (S5 server B; `_owb-fl-common.md` § 2 settles 2–5, § 3 "fl3"): problems and asks on a phone ─────────────────────────
// Problems and asks are help-call types by code (factory-domain production/baskets/signals): the floor's windows read the site's
// active types of their codes; a call is sent with today's POST /production/calls/station (the session's station on a phone); a
// photo or a voice note rides on the caller's own open call; the basket's calls are read with their state and the answer.

const callWords = { labelIt: z.string(), labelEn: z.string(), labelI18n: words, icon: z.string().nullable(), colour: z.string().nullable() }

export const floorTypesContract = defineContract({
  querystring: input({ for: z.enum(FLOOR_CALL_GROUPS) }),
  response: {
    200: output({
      for: z.enum(FLOOR_CALL_GROUPS),
      /** The site's ACTIVE types of the window's codes, in the site's order (a code the site lacks is not there). */
      types: z.array(
        output({
          id: id(),
          code: z.string(),
          kind: z.enum(CALL_KINDS),
          active: z.boolean(),
          escalateAfterMinutes: z.number().int().nullable(),
          /** Who answers an ask (fixed by its code); null for a problem (its type's team, or the site's team leaders). */
          to: z.enum(ASK_TO_KINDS).nullable(),
          ...callWords,
        }),
      ),
      /** The sentence the window shows when the site has none of these codes (never an empty box); null when it has some. */
      none: z.string().nullable(),
    }),
  },
})

const callFileParams = input({ callId: id() })
export const callFileAnnounceContract = defineContract({
  params: callFileParams,
  body: input({
    originalName: z.string().min(1).max(500),
    /** A picture (image/…) is a PHOTO, a sound (audio/…) a voice note. */
    contentType: z.string().min(1).max(200),
    sizeBytes: z.number().int().min(1),
    sha256: z.string(),
    /** A voice note's length by the phone: required for a sound, at most CALL_FILE_LIMITS.voiceSeconds; owr-s5-9: kept on the file in whole seconds. */
    durationSeconds: z.number().min(0).max(CALL_FILE_LIMITS.voiceSeconds).optional(),
  }),
  response: { 201: output({ file: fileView, upload: presignedView }) },
})
// owr-f1-wall3: the floor's view of the file (platform/files/floor-view.ts; a floor-only route).
export const callFileCompleteContract = defineContract({ params: input({ callId: id(), fileId: id() }), response: { 200: output({ file: floorFileView }) } })

export const callSpotContract = defineContract({
  params: callFileParams,
  body: input({ spot: z.number().int().min(0).max(CALL_SPOTS - 1) }),
  response: { 200: output({ callId: id(), spot: z.number().int(), replayed: z.boolean() }) },
})

/** One call of a basket as the floor and the office read it: no person, no office note beyond the answer the worker reads. */
export const basketCallView = output({
  id: id(),
  typeCode: z.string(),
  /** The basket page's window (PROBLEM, ASK) or null for any other call type. */
  group: z.enum(FLOOR_CALL_GROUPS).nullable(),
  to: z.enum(ASK_TO_KINDS).nullable(),
  state: z.enum(CALL_STATUSES),
  open: z.boolean(),
  sentAt: z.string(),
  /** Whole minutes open (the red card's "12 min"), while open. */
  minutes: z.number().int().nullable(),
  /** Past its type's minutes and told to the office ("It is at the office now"). */
  escalated: z.boolean(),
  /** "An answer for you": the words of the one who solved it (resolutionNote); null until then. */
  answer: z.string().nullable(),
  answeredAt: z.string().nullable(),
  /** Where on the basket picture (0–8); null: not said. */
  spot: z.number().int().nullable(),
  /** The photos and voice notes on it (ids only; the files' own routes open them). */
  files: z.array(output({ id: id(), kind: z.enum(['PHOTO', 'AUDIO']) })),
})

export const basketCallsContract = defineContract({
  /** The basket's code (as scanned) or its id. */
  params: input({ code: z.string().trim().min(1).max(80) }),
  response: { 200: output({ basket: output({ id: id(), code: z.string() }), calls: z.array(basketCallView) }) },
})
// ── end owb-fl3 ──
