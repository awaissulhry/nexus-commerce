import { z } from 'zod'
import { defineContract, id, input, instant, output } from '@nexus/factory-domain/core/contracts'
import { REPAIR_ACTS, REPAIR_FOUND, REPAIR_LIMITS, REPAIR_STATES } from '@nexus/factory-domain/plant/repairs/rules'
import { MACHINE_STATUSES } from '@nexus/factory-domain/plant/rules'
import { PURCHASE_REQUEST_STATUSES } from '@nexus/factory-domain/purchasing/ask-to-buy/ask-to-buy'

/** The repairs in one list (./read.ts) and their presses (./acts.ts). */

const words = (max: number) => z.string().trim().min(1).max(max)
const place = output({ code: z.string(), name: z.string() })
const kind = output({ code: z.string(), labelIt: z.string(), labelEn: z.string() })

export const repairOut = output({
  /** The job's id once there is one, before that the report's, before that the call's. Every older id still finds the repair. */
  id: id(),
  companyId: id(),
  siteId: id(),
  siteCode: z.string(),
  machine: output({ id: id(), assetNumber: z.string(), kind, make: z.string().nullable(), status: z.enum(MACHINE_STATUSES) }).nullable(),
  station: place.nullable(),
  line: place.nullable(),
  workCentre: place.nullable(),
  state: z.enum(REPAIR_STATES),
  /** Marked unsafe and not signed safe: the machine stands until a technician signs. */
  notSafe: z.boolean(),
  /** The machine stands (stopped or locked) since then. */
  standsSince: instant().nullable(),
  /** What is wrong: the symptom of the list, and the words of who reported it. */
  symptom: kind.nullable(),
  words: z.string().nullable(),
  reportedAt: instant(),
  /** Who reported it: an office person by name; a worker by name only where the site may name workers; else the bench. */
  reportedBy: z.string().nullable(),
  workerHidden: z.boolean(),
  /** More reports of the same machine that this repair answers. */
  otherReports: z.number().int(),
  photos: z.array(output({ fileId: id() })),
  /** Who goes there, and since when. */
  who: z.string().nullable(),
  mine: z.boolean(),
  since: instant().nullable(),
  waitsFor: output({ part: z.string().nullable(), asked: output({ status: z.enum(PURCHASE_REQUEST_STATUSES), comesOn: z.string().nullable() }).nullable() }).nullable(),
  done: output({ at: instant(), words: z.string().nullable(), minutes: z.number().int().nullable(), nothingFound: z.boolean() }).nullable(),
  job: output({ id: id(), number: z.string(), version: z.number().int(), dueAt: instant().nullable() }).nullable(),
  requestId: id().nullable(),
  callId: id().nullable(),
  /** A call: the machines at its bench (one: "I go" takes it; more: the person picks). */
  machinesThere: z.array(output({ id: id(), assetNumber: z.string() })),
  /** What this person may press now, the next press first; empty: it waits for maintenance. */
  acts: z.array(z.enum(REPAIR_ACTS)),
})

export const listRepairsContract = defineContract({
  querystring: input({ siteId: id().optional(), doneDays: z.coerce.number().int().min(0).max(90).default(2) }),
  response: {
    200: output({
      asOf: instant(),
      repairs: z.array(repairOut),
      more: z.boolean(),
      tiles: output({ locked: z.number().int(), inWork: z.number().int(), nobodyGoes: z.number().int(), checksDue: z.number().int(), machinesWork: z.number().int(), machines: z.number().int() }),
      /** May this person ask the buyers for a part, and may they report a machine here. */
      may: output({ askToBuy: z.boolean(), report: z.boolean() }),
    }),
  },
})

const params = input({ repairId: id() })
const acted = output({ repairId: id(), machineId: id(), jobNumber: z.string().nullable(), replayed: z.boolean() })

export const goContract = defineContract({ params, body: input({ machineId: id().optional() }), response: { 200: acted } })
export const notGoingContract = defineContract({ params, body: input({}), response: { 200: acted } })
export const waitContract = defineContract({ params, body: input({ part: words(REPAIR_LIMITS.part), partRequestId: id().optional() }), response: { 200: acted } })
export const partHereContract = defineContract({ params, body: input({}), response: { 200: acted } })
export const worksAgainContract = defineContract({
  params,
  body: input({ found: z.enum(REPAIR_FOUND), done: z.string().trim().max(REPAIR_LIMITS.done).optional(), checked: z.string().trim().max(REPAIR_LIMITS.checked).optional() }),
  response: { 200: acted },
})
export const openAgainContract = defineContract({ params, body: input({}), response: { 200: acted } })
