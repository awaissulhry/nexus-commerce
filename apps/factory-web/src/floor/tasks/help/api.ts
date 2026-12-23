import { SEND_LIMIT_MS } from '../../queue/model'
import { z } from 'zod'
import { CALL_CLOSERS } from '@nexus/factory-domain/production/calls/closed'
import { SAFETY_CODE } from '@nexus/factory-domain/production/calls/place'
import { CALL_KINDS, CALL_STATUSES } from '@nexus/factory-domain/production/calls/rules'
import type { ApiClient } from '../../../lib/api/client'
import { heardSchema } from '../../calls/heard'
import { floorRead, floorWrite, seg, type TaskOutcome } from '../shared/task-api'

/**
 * Call for help's calls (B-W2b-70 on the API of B-W2b-35, apps/factory-api modules/production/calls; design floor.help
 * SCR-172): the tablet's station with its tiles and open calls, and the details added to an open call (words; a material
 * call's reason and quantity, B-W2b-81). Sending a call and closing one go through the tablet's queue (`andon.call.send`,
 * `andon.call.answer`: saved here first, so they work offline); details have no queued kind and wait for the network. Each answer is checked against the fields the
 * screen reads. No money; the caller and a floor responder by name only inside this one call; an office responder comes
 * with no name (the floor reads no user table).
 */

const words = z.record(z.string(), z.string())
const place = z.object({ id: z.string(), code: z.string(), name: z.string() })
const typeWords = { code: z.string(), labelIt: z.string(), labelEn: z.string(), labelI18n: words, icon: z.string().nullable(), colour: z.string().nullable() }
const person = z.object({ kind: z.enum(['USER', 'WORKER']), name: z.string().nullable() })

export const CALL_PROGRESS = ['SENT', 'SEEN', 'ON_THE_WAY', 'SOLVED', 'CANCELLED'] as const

export const callSchema = z.object({
  id: z.string(),
  version: z.number(),
  status: z.enum(CALL_STATUSES),
  open: z.boolean(),
  type: z.object({ id: z.string(), kind: z.enum(CALL_KINDS), ...typeWords }),
  station: place,
  /** null: sent from `station`. Else its sender stood at no station: the place they said since, or null: not said yet. */
  saidPlace: z.object({ name: z.string().nullable() }).nullable().optional(),
  /** The place of the call alone (its station, or what was said); null: not said yet. */
  where: z.string().nullable().optional(),
  line: place.nullable(),
  responderTeam: place.nullable(),
  note: z.string().nullable(),
  /** B-W2b-81 (MES-137): what a material call asks. */
  reasonCode: z.string().nullable(),
  requestedQuantity: z.string().nullable(),
  sentAt: z.string(),
  /** Who called; null: the call names nobody (the site records stations, or they have not read the notice). */
  caller: person.nullable().optional(),
  timeline: z.array(z.object({ step: z.enum(CALL_PROGRESS), at: z.string(), by: person.nullable() })),
  coming: z.object({ step: z.enum(['SEEN', 'ON_THE_WAY']), by: person.nullable(), team: place.nullable() }).nullable(),
  /** A person hurt: everybody who comes, since when, and since when they are there. */
  comers: z.array(z.object({ by: person.nullable(), at: z.string(), here: z.string().nullable() })).optional(),
  /** A person hurt: an old open call that nobody closed. It never answers the press of today: the next one is a new call. */
  old: z.boolean().optional(),
  aliveAt: z.string().nullable().optional(),
  /** A person hurt: when they pressed last, as this screen knows it. */
  pressedAt: z.string().nullable().optional(),
  /** Who has it on a screen now (floor/calls/heard.ts). */
  heard: heardSchema.nullable().optional(),
})
export type HelpCall = z.infer<typeof callSchema>
export type CallType = HelpCall['type']

const stationState = z.object({
  /** The emergency number of the country the site stands in. */
  emergency: z.string().optional(),
  station: z.object({ ...place.shape, line: place.nullable() }).nullable(),
  /** At no station: the place a call from here says (the department picked); null: not known, it is asked after the call. */
  place: z.string().nullable().optional(),
  tiles: z.array(z.object({ type: z.object({ id: z.string(), kind: z.enum(CALL_KINDS), ...typeWords }), open: callSchema.nullable() })),
  open: z.array(callSchema),
  /** The department they stood in last on their own phone and have not said today: "Still at Cutting?". */
  stoodAt: z.string().nullable().optional(),
  /** This person's call for a person hurt that somebody closed a short time ago. */
  closedHurt: z.object({ id: z.string(), by: z.enum(CALL_CLOSERS) }).nullable().optional(),
})
export type HelpStation = z.infer<typeof stationState>

const callAnswer = z.object({ call: callSchema, replayed: z.boolean() })

/**
 * The tile of a person hurt: every floor has it, first and red. A site whose list lacks the kind gets it with the first call (the office makes
 * it), so until then the tile names the kind by its code.
 */
export const HURT_TILE: HelpStation['tiles'][number] = Object.freeze({
  type: { id: SAFETY_CODE, kind: 'OTHER' as const, code: SAFETY_CODE, labelIt: 'Sicurezza', labelEn: 'Safety', labelI18n: {}, icon: 'shield', colour: '#e5484d' },
  open: null,
})
export const hurtFirst = (station: HelpStation): HelpStation => ({
  ...station,
  tiles: [station.tiles.find((tile) => tile.type.code === SAFETY_CODE) ?? HURT_TILE, ...station.tiles.filter((tile) => tile.type.code !== SAFETY_CODE)],
})

/** The tablet's station, its tiles (the site's active call types, each with this station's open call; a person hurt first) and its open calls. */
export const readHelpStation = (api: ApiClient): Promise<TaskOutcome<HelpStation>> =>
  floorRead(api, '/production/calls/station', { schema: stationState, limitMs: SEND_LIMIT_MS }).then((answer) => (answer.ok ? { ok: true as const, value: hurtFirst(answer.value) } : answer))

/** What the red button sends, before or after any read (help/model sendPayload: the same from its tile). */
export const HURT_PAYLOAD: Readonly<Record<string, unknown>> = Object.freeze({ code: SAFETY_CODE })

/** A person hurt, sent at once and not through the queue: only when the device could not keep the call. */
export const sendHurtNow = (api: ApiClient, clientEventId: string, payload: Readonly<Record<string, unknown>> = HURT_PAYLOAD): Promise<TaskOutcome<unknown>> =>
  floorWrite(api, 'POST', '/production/calls/station', { body: { ...payload, clientEventId }, schema: z.unknown(), idempotencyKey: clientEventId, limitMs: SEND_LIMIT_MS })

/** What "Add details" sends: words, and on a material call its reason and quantity; where the person is, on a call sent from no station. */
export interface CallDetails {
  readonly departmentId?: string
  readonly note?: string
  readonly reasonCode?: string
  /** A decimal string, as the API keeps quantities. */
  readonly requestedQuantity?: string
}

/** Details on the open call ("call first, explain after"), from the tablet that sent it or a tablet at its station. */
export const addDetails = (api: ApiClient, call: Pick<HelpCall, 'id'>, details: CallDetails, key: string): Promise<TaskOutcome<HelpCall>> =>
  floorWrite(api, 'POST', `/production/calls/station/${seg(call.id)}/details`, { body: details, schema: callAnswer, idempotencyKey: key, limitMs: SEND_LIMIT_MS }).then((answer) => (answer.ok ? { ok: true as const, value: answer.value.call } : answer))
