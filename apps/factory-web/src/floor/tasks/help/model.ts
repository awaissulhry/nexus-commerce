import { answersNextPress, isPerPersonCode, SAFETY_CODE } from '@nexus/factory-domain/production/calls/place'
import { LIFE_MS } from '@nexus/factory-domain/production/calls/ring'
import { CALL_LIMITS, MATERIAL_REASON_TILES, MAX_REQUESTED_QUANTITY, type MaterialReason } from '@nexus/factory-domain/production/calls/rules'
import type { FloorTone } from '@nexus/ui/floor'
import { reasonWords } from '../../../lib/line-board/model'
import type { QueueItem } from '../../queue/model'
import type { PickerReason } from '../reasons/model'
import type { CallDetails, CallType, HelpCall, HelpStation } from './api'

/**
 * Call for help's rules (SCR-172; design floor.help, MES-142, -143, -145). Pure, so the tests hold them: a tile's words
 * and tone, one tap never makes a second call (the station's open call, or the call waiting in this tablet's queue), the
 * four steps of "Who is coming", and who the card names (a floor responder by name; an office responder as "the office").
 * B-W2b-81 (MES-137): after the one tap, "Add details" on a material call asks why and how much, one job a screen.
 */

export const CALL_SEND = 'andon.call.send'
export const CALL_ANSWER = 'andon.call.answer'
export const NOTE_MAX = CALL_LIMITS.note
/** The elapsed time turns amber at the office's "waiting" mark, red at twice that. */
export const WARN_AFTER_MS = CALL_LIMITS.waitingMinutes * 60_000
export const DANGER_AFTER_MS = 2 * WARN_AFTER_MS

/** A help-call type's words (the HELP_CALL list: the floor's Urdu for a standard type nobody renamed, owr-a-gh-floor-data-labels). */
export const callWords = (type: Pick<CallType, 'code' | 'labelIt' | 'labelEn' | 'labelI18n'>, locale: string): string => reasonWords(type, locale, 'HELP_CALL')

const COLOUR_TONE: Readonly<Record<string, FloorTone>> = { '#e5484d': 'danger', '#b87503': 'warning', '#ea580c': 'warning', '#1f6fde': 'info', '#6366f1': 'info', '#8b5cf6': 'info', '#059669': 'success' }

/** A tile's tone from its code's colour: never alone (each tile has its icon and word). */
export const callTone = (type: Pick<CallType, 'colour'>): FloorTone => (type.colour ? (COLOUR_TONE[type.colour.toLowerCase()] ?? 'neutral') : 'neutral')

/** A call waiting in this tablet's queue (no answer from the office yet). */
export interface QueuedCall {
  readonly clientEventId: string
  /** The kind it names: the site's type, or the code of a person hurt (`SAFETY`). */
  readonly typeId: string
  readonly at: string
  /** Who pressed (signed in then). */
  readonly workerId: string
}

/** The kind a saved call names: the type's id, or a person hurt by the code. */
const namedKind = (payload: Readonly<Record<string, unknown>>): string | null => (typeof payload.typeId === 'string' ? payload.typeId : payload.code === SAFETY_CODE ? SAFETY_CODE : null)

/** The calls saved on this tablet and not yet recorded (a second tap shows it, never a second call: MES-143). */
export function queuedCalls(items: readonly Pick<QueueItem, 'kind' | 'state' | 'clientEventId' | 'payload' | 'occurredAt' | 'workerId'>[]): QueuedCall[] {
  return items.flatMap((item) => (item.kind === CALL_SEND && item.state === 'waiting' && namedKind(item.payload) !== null ? [{ clientEventId: item.clientEventId, typeId: namedKind(item.payload)!, at: item.occurredAt, workerId: item.workerId }] : []))
}

/**
 * The saved calls this person sees as already sent, as the office decides it (apps/factory-api calls/own.ts): at a station one call for each
 * kind, whoever pressed; SAFETY, and every call from no station, only their own. Another person's never holds their tile.
 */
export function ownQueued(queued: readonly QueuedCall[], station: Pick<HelpStation, 'station' | 'tiles'> | null, workerId: string | null): QueuedCall[] {
  const shared = (typeId: string) => Boolean(station?.station) && !isPerPersonCode(station!.tiles.find((tile) => tile.type.id === typeId)?.type.code ?? typeId)
  return queued.filter((call) => call.workerId === workerId || shared(call.typeId))
}

export type TilePress = { readonly kind: 'open'; readonly callId: string } | { readonly kind: 'queued'; readonly clientEventId: string } | { readonly kind: 'send'; readonly type: CallType }

/** A call for a person hurt that is old: no sign of life for half an hour, as the office says it, or counted here while there is no network. */
export const isOld = (call: Pick<HelpCall, 'old' | 'aliveAt'>, now: Date): boolean => call.old === true || (typeof call.aliveAt === 'string' && now.getTime() - Date.parse(call.aliveAt) > LIFE_MS)

/**
 * The open call that holds a tile now. A SAFETY call that names nobody holds it only for a moment (a second tap): later whoever presses may
 * be another person, and is never told that their call is out already.
 */
export function heldBy(tile: HelpStation['tiles'][number], now: Date): HelpCall | null {
  return tile.open && !isOld(tile.open, now) && answersNextPress({ code: tile.type.code, named: tile.open.caller !== null, sentAt: new Date(tile.open.sentAt) }, now) ? tile.open : null
}

/** The open calls no tile holds: each has its own way to its card. */
export const looseCalls = (station: Pick<HelpStation, 'tiles' | 'open'>, now: Date): HelpCall[] => {
  const held = new Set(station.tiles.map((tile) => heldBy(tile, now)?.id))
  return station.open.filter((call) => isPerPersonCode(call.type.code) && !held.has(call.id))
}

/** In how many milliseconds a tile that is held only for the moment is free again; null: none is. */
export function freeIn(station: Pick<HelpStation, 'tiles'>, now: Date): number | null {
  const waits = station.tiles.flatMap((tile) => {
    const open = isPerPersonCode(tile.type.code) ? heldBy(tile, now) : null
    return open && open.caller === null ? [Date.parse(open.sentAt) + CALL_LIMITS.samePressMs - now.getTime()] : []
  })
  return waits.length === 0 ? null : Math.max(0, ...waits) + 1
}

/** The call a saved press became, when it is open: never another one of its kind, which may be another person's. */
export function callOfPress(open: readonly HelpCall[], result: QueueItem['result'], typeId: string): HelpCall | null {
  return open.find((call) => (result?.type === 'HelpCall' ? call.id === result.id : isOf(typeId, call.type))) ?? null
}

/** What one tap on a tile does: shows the open call, shows the one still on this tablet, or sends. */
export function tilePress(tile: HelpStation['tiles'][number], queued: readonly QueuedCall[], now: Date): TilePress {
  const open = heldBy(tile, now)
  if (open) return { kind: 'open', callId: open.id }
  const waiting = queued.find((call) => isOf(call.typeId, tile.type))
  return waiting ? { kind: 'queued', clientEventId: waiting.clientEventId } : { kind: 'send', type: tile.type }
}

/** Does a saved press name this kind: by its type, or a person hurt by the code? */
export const isOf = (named: string, type: Pick<CallType, 'id' | 'code'>): boolean => named === type.id || (isPerPersonCode(type.code) && named === type.code)

/**
 * The payload of a queued call: the type alone (station and person are the tablet's). A person hurt goes by the code: the office makes the
 * kind at a site that lacks it, so nothing this device has read or not read can stop the call.
 */
export const sendPayload = (type: Pick<CallType, 'id' | 'code'>): Record<string, unknown> => (isPerPersonCode(type.code) ? { code: type.code } : { typeId: type.id })


/** The payload of a queued close (the station's "It's solved" or "Cancel call"). */
export const closePayload = (call: Pick<HelpCall, 'id' | 'pressedAt'>, step: 'SOLVED' | 'CANCELLED'): Record<string, unknown> => ({ callId: call.id, step, ...sawPress(call) })
/** An end of a call for a person hurt says which press this screen knew last: the office refuses it when they called again since. */
export const sawPress = (call: { readonly pressedAt?: string | null | undefined }): { readonly sawPressAt?: string } => (call.pressedAt ? { sawPressAt: call.pressedAt } : {})

/** Where the person is, is asked AFTER the call went out: only while a call sent from no station does not say it yet. */
export const asksPlace = (call: Pick<HelpCall, 'saidPlace'>): boolean => Boolean(call.saidPlace) && call.saidPlace!.name === null

export const SHOWN_STEPS = ['SENT', 'SEEN', 'ON_THE_WAY', 'SOLVED'] as const
export type ShownStep = (typeof SHOWN_STEPS)[number]

export interface ProgressRow {
  readonly step: ShownStep
  /** When it happened; null: not yet. */
  readonly at: string | null
  /** Who took it, where the card may say (null: nobody named). */
  readonly by: Who | null
}

/** Who the card names: a floor person by name, an office colleague as the office; the team when it is known. */
export interface Who {
  readonly name: string | null
  readonly office: boolean
}

const whoOf = (by: NonNullable<HelpCall['coming']>['by']): Who | null => (by ? { name: by.name, office: by.kind === 'USER' } : null)

/** Sent → Seen → On the way → Solved, each with its time (MES-145). */
export function progressOf(call: Pick<HelpCall, 'timeline'>): ProgressRow[] {
  return SHOWN_STEPS.map((step) => {
    const row = call.timeline.find((entry) => entry.step === step)
    return { step, at: row?.at ?? null, by: row ? whoOf(row.by) : null }
  })
}

/** Who is coming now ("Paolo · maintenance · on the way"), or null while nobody has seen the call. */
export function comingOf(call: Pick<HelpCall, 'coming'>): { readonly who: Who; readonly team: string | null; readonly step: 'SEEN' | 'ON_THE_WAY' } | null {
  if (!call.coming) return null
  return { who: whoOf(call.coming.by) ?? { name: null, office: false }, team: call.coming.team?.name ?? null, step: call.coming.step }
}

/** The first read in which a call's helper is on the way (the success sound plays once per call). */
export function newlyOnTheWay(before: readonly Pick<HelpCall, 'id' | 'status'>[], after: readonly Pick<HelpCall, 'id' | 'status'>[]): boolean {
  return after.some((call) => call.status === 'ON_THE_WAY' && before.some((known) => known.id === call.id && known.status !== 'ON_THE_WAY'))
}

/** What follows a sent call in the design: the machine's symptom step, or the incident report. */
export function followUpOf(type: Pick<CallType, 'kind' | 'code'>): 'machine' | 'incident' | null {
  if (type.code === 'SAFETY') return 'incident'
  return type.kind === 'MACHINE' || type.kind === 'MAINTENANCE' ? 'machine' : null
}

// ---- what a material call asks (MES-137) ----------------------------------------------------------------------------------

/** "Add details" on a material call: why, then how much, then (only when asked for) words. */
export type AskStage = 'reason' | 'quantity' | 'words'

export interface AskDraft {
  readonly stage: AskStage
  readonly reason: MaterialReason | null
  readonly quantity: number | null
  /** Each is told once: what the call already says is not asked again. */
  readonly askQuantity: boolean
}

export const QUANTITY_BOUNDS = { min: 0.01, max: MAX_REQUESTED_QUANTITY, decimals: 2 } as const

/** Where "Add details" opens: a material call that has not said why or how much asks that first; any other call asks for words. */
export function askOf(call: Pick<HelpCall, 'type' | 'reasonCode' | 'requestedQuantity'>): AskDraft | null {
  if (call.type.kind !== 'MATERIAL') return null
  const askQuantity = call.requestedQuantity === null
  if (call.reasonCode === null) return { stage: 'reason', reason: null, quantity: null, askQuantity }
  return askQuantity ? { stage: 'quantity', reason: null, quantity: null, askQuantity } : null
}

/** A tile picked moves on: how much, unless the call says that already. */
export const reasonPicked = (ask: AskDraft, reason: MaterialReason): AskDraft => ({ ...ask, reason, stage: ask.askQuantity ? 'quantity' : 'words' })

/** The material tiles, as the one picker draws them. */
export const askReasons = (): PickerReason[] => MATERIAL_REASON_TILES.map((tile, index) => ({ id: tile.code, list: 'MATERIAL_ASK', code: tile.code, labelIt: tile.labelIt, labelEn: tile.labelEn, labelI18n: {}, icon: tile.icon, colour: tile.colour, photo: null, needsDetail: false, sortOrder: index }))

const needsWords = (ask: AskDraft | null | undefined): boolean => MATERIAL_REASON_TILES.find((tile) => tile.code === ask?.reason)?.needsDetail ?? false

/** What "Add to the call" sends: only what was told. */
export function detailsOf(words: string, ask: AskDraft | null | undefined): CallDetails {
  const note = words.trim()
  return { ...(note ? { note } : {}), ...(ask?.reason ? { reasonCode: ask.reason } : {}), ...(ask?.quantity ? { requestedQuantity: String(ask.quantity) } : {}) }
}

/** Why "Add to the call" cannot send now, or null. `told`: the call has words already (the tile that asks for them). */
export function detailsHeld(words: string, online: boolean, ask?: AskDraft | null, told = false): 'offline' | 'empty' | 'needsWords' | null {
  if (!online) return 'offline'
  if (needsWords(ask) && words.trim() === '' && !told) return 'needsWords'
  return Object.keys(detailsOf(words, ask)).length === 0 ? 'empty' : null
}

/** The refusals this screen has its own words for; any other shows the API's. */
export const KNOWN_REFUSALS = ['NO_STATION', 'OTHER_STATION', 'TYPE_INACTIVE', 'NOT_THIS_STATION', 'SOLVED', 'CANCELLED', 'CALLED_AGAIN', 'REQUEST_SET', 'REQUEST_WORDS'] as const
export const isKnownRefusal = (code: string): boolean => (KNOWN_REFUSALS as readonly string[]).includes(code)
