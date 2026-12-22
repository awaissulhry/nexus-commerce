import { NotFoundError } from '@nexus/factory-domain/core/errors'
import { isUuid, newId } from '@nexus/factory-domain/core/ids'
import { can } from '@nexus/factory-domain/core/permissions'
import { parseInstant, toUtcIso } from '@nexus/factory-domain/core/time'
import { decimalText } from '@nexus/factory-domain/product/units/units'
import { plainWords, saidPlaceOf, withPlace, wordsOfNote, type PlaceLocale, type SaidPlace } from '@nexus/factory-domain/production/calls/place'
import { CALL_LIMITS, CALL_REFUSALS, otherStationCheck, requestRefusal, sentAtOf, stepChange, stepRefusal, type CallKind, type CallStatus, type CallStep } from '@nexus/factory-domain/production/calls/rules'
import { OverrideNeededError, overrideOutcome } from '@nexus/factory-domain/core/overrides'
import { command, StaleVersionError, type CommandCaller, type CommandTools, type CommandTx } from '../../../core/command'
import { actorOf, type FloorContext } from '../../../core/context'
import { passChecks } from '../../../platform/overrides/overrides' // owr-ov-c5 (C52)
import { hasAcknowledgedNotice, scanSubjectFor } from '../settings/subject'
import { bodyIssue, floorOf, refuse } from './access'
import type { SendBody } from './contract'
import { endWaitingInCommand, startWaitingInCommand } from './waiting'
import { carryInCommand, ownOpenCall } from './carry'
import { carryingStations, routedStationOf } from './routed-station' // owr-s5-ov-c1 (C51)
import { callByClientEvent, callPlaceOf, callRecord, lockCall, maybeFromStations, openCallOf, readCall, readType, sendersOf, sentFromNowhereBy, siteOf, stationOf, typesOfSite, typeViews, type CallRow, type SiteRow, type StationRow, type TypeRow } from './store'
// owb-fl3 (S5 server B; settle 2): a phone's call goes to its department pick's station; its words when there is none.
// owr-s5-15: the locked basket's one-tap ask (ASK_ACCESS): it names its basket and its asker; only the team leader answers it.
import { ACCESS_REFUSALS, isAccessAskCode, isFloorAskCode, noStationRefusal } from '@nexus/factory-domain/production/baskets/signals'
// owb-fl-lm4 (S5 LM round): a team leader's ask is sent from the Team card only — never a tile of the station's help screen.
import { isTeamAskCode, TEAM_DAY_REFUSALS } from '@nexus/factory-domain/production/baskets/team-day'

/**
 * The station's side of help calls (B-W2b-35; MES-142, MES-143, MES-145, MES-137; design floor.help SCR-172 "Who do you
 * need?", "Your call", "Who is coming", "Add details", popup help.cancel). Everything runs in the device's FLOOR scope at
 * its own site, with floor.work (every floor role: one tap):
 *
 *   GET  /production/calls/station                 the tiles (the site's active types in their order, each with this
 *                                                  station's open call of it) and the station's open calls, each as one
 *                                                  call: its timeline and who is coming
 *   POST /production/calls/station                 one tap sends the call: the tablet's station (a team leader may name
 *                                                  another station of the site: floor.lead, MES-137 "the lead requests
 *                                                  extra material"; owr-ov-c5, BLOCKS.md C52: anyone else with a reason,
 *                                                  the kit's override/OTHER_STATION, the audit row saying where it was
 *                                                  sent from), its line, the caller where the site names workers;
 *                                                  the same type open at the station answers that call (200, existing),
 *                                                  never a second one (MES-143); its client event id once per device.
 *                                                  owr-s5-2 step 5a (D5; BASE owr-b-8): "the same" is per station + type +
 *                                                  BASKET — another basket's problem is its own call ("Already told for
 *                                                  <its code>" only for the same basket again); a call about no basket keeps
 *                                                  one per station + type. owr-s5-15: the locked basket's ask (ASK_ACCESS) names
 *                                                  its basket, and its asker (the site names workers, else ACCESS_NO_NAME:
 *                                                  nobody to give it to); the same basket asked for by another person of the
 *                                                  station waits for that ask (ACCESS_ASKED), never shown as one's own.
 *                                                  owr-s5-15 (W-19 (2)): an ask of the Ask window names whom the worker picked
 *                                                  (`askTo`: Designer · Team leader), kept on the call once; none: by its code
 *                                                  A sender at no station (an own phone, no department picked) sends at
 *                                                  once: it goes to the team leaders and its words say that the place is
 *                                                  not known (factory-domain calls/place), until the person says it
 *   POST /production/calls/station/:id/details     where the person is (`departmentId`, only for such a call); words added to the open call (call first, explain after); a material
 *                                                  call's reason tile and quantity (B-W2b-81; MES-137), each told once
 *   POST /production/calls/station/:id/solve       "It's solved" by the station itself (the tablet that sent it, or one at
 *   POST /production/calls/station/:id/cancel      its station); nothing else is marked (nobody was seen coming)
 *
 * Who a call names follows the site's floor rules (settings/subject.ts): at a site that records workers the signed-in
 * worker once they acknowledged the notice; else nobody (never a refusal: a call for help always goes out).
 */

const keyOf = (context: FloorContext, clientEventId: string) => `${context.deviceId}.${clientEventId}`

/** The worker a floor record names at the site now: the signed-in worker where the site names workers and they acknowledged the notice. */
export async function namedWorker(tx: Pick<CommandTx, 'productionSettings' | 'workerNoticeAck' | 'site' | 'privacyNotice' | 'worker'>, siteId: string, workerId: string): Promise<{ readonly workerId: string; readonly employeeId: string | null } | null> {
  if ((await scanSubjectFor(tx, siteId)) !== 'WORKER' || !(await hasAcknowledgedNotice(tx, siteId, workerId))) return null
  const worker = await tx.worker.findUnique({ where: { id: workerId }, select: { employeeId: true } })
  return { workerId, employeeId: worker?.employeeId ?? null }
}

/**
 * The station a call goes to and its line, and the site. owb-fl3 (settle 2): the session's department pick first
 * (FloorSession.stationId: a phone), else the device's station (a fixed tablet, unchanged); `deviceStationId` is the tablet's own.
 */
async function placeOf(caller: CommandCaller, context: FloorContext) {
  return caller.withClient(async (db) => {
    const site = await siteOf(db, context.siteId)
    if (!site) throw new NotFoundError('Site not found.')
    return { site, ...(await callPlaceOf(db, context)) }
  })
}

/**
 * The place a call from no station names: the department the phone picked (one with no station at the site), the line of a line's tablet,
 * else not said yet. In the company's language (its people read it). A call for help never waits for this: whatever goes wrong here, it goes out as "not said yet".
 */
export async function knownPlaceOf(caller: CommandCaller, companyId: string, from: { readonly departmentId: string | null; readonly lineId: string | null }): Promise<SaidPlace> {
  try {
    return await caller.withClient(async (db) => {
      const company = await db.company.findUnique({ where: { id: companyId }, select: { locale: true } })
      const locale = company?.locale === 'en' ? 'en' : 'it'
      const department = from.departmentId ? await db.department.findUnique({ where: { id: from.departmentId }, select: { name: true, nameI18n: true } }) : null
      if (department || !from.lineId) return saidPlaceIn(locale, department)
      return { locale, name: (await db.line.findUnique({ where: { id: from.lineId }, select: { name: true } }))?.name ?? null }
    })
  } catch {
    return { name: null, locale: 'it' }
  }
}

/** A department as the place of a call, named in this language. */
function saidPlaceIn(locale: PlaceLocale, department: { readonly name: string; readonly nameI18n: unknown } | null): SaidPlace {
  const names = department?.nameI18n && typeof department.nameI18n === 'object' ? (department.nameI18n as Record<string, unknown>) : {}
  const own = names[locale]
  return { locale, name: department ? (typeof own === 'string' && own.trim() !== '' ? own : department.name) : null }
}

/** GET /production/calls/station. */
export async function stationState(caller: CommandCaller) {
  const context = floorOf(caller)
  const now = new Date()
  const place = await placeOf(caller, context)
  return caller.withClient(async (db) => {
    const subject = await scanSubjectFor(db, place.site.id)
    const station = place.stationId ? await stationOf(db, place.stationId) : null
    const types = (await typesOfSite(db, place.site.id, { active: true })).filter((type) => !isTeamAskCode(type.code))
    const tiles = await typeViews(db, types)
    // The open calls sent from this station, and those this person sent from here while it stood at no station: the sender always sees their
    // call. One that only hangs on this station is somebody else's: it holds no tile here.
    const rows = await db.helpCall.findMany({
      where: { OR: [...(station ? [maybeFromStations(place.site.id, [station.id])] : []), sentFromNowhereBy(context.deviceId, context.actorId)], status: { in: ['SENT', 'SEEN', 'ON_THE_WAY'] }, teamId: null },
      orderBy: [{ sentAt: 'asc' }, { id: 'asc' }],
      select: { id: true, siteId: true, stationId: true, lineId: true, note: true },
    })
    const senderOf = await sendersOf(db, rows)
    const open = rows.filter((row) => {
      const { stationId } = senderOf(row)
      // At no station: this person's own (the read asked for no other). A call that names another station of the site is that station's.
      return stationId === null ? saidPlaceOf(row.note)?.station === undefined : stationId === station?.id
    })
    const records = await Promise.all(open.map(async ({ id }) => callRecord(db, (await readCall(db, id))!, context, now)))
    return {
      subject,
      station: station ? { id: station.id, code: station.code, name: station.name, line: station.line ? { id: station.line.id, code: station.line.code, name: station.line.name } : null } : null,
      tiles: tiles.map((tile) => ({
        type: { id: tile.id, code: tile.code, kind: tile.kind, labelIt: tile.labelIt, labelEn: tile.labelEn, labelI18n: tile.labelI18n, icon: tile.icon, colour: tile.colour, sortOrder: tile.sortOrder },
        open: records.find((record) => record.type.id === tile.id) ?? null,
      })),
      open: records,
    }
  })
}

/** The station's open call of the type and basket (a second tap): the answer is that call (thrown out of the command, which writes nothing). */
class AlreadyOpen extends Error {
  constructor(readonly call: CallRow) {
    super('already open')
  }
}

// owr-s5-1: exported — the floor chat's @ sends its ask through raiseCallInCommand and settles the same race.
export const isOpenCallClash = (error: unknown): boolean => {
  const found = error as { code?: unknown; message?: unknown; meta?: unknown } | null
  return found?.code === 'P2002' || found?.code === '23505' || /HelpCall_one_open_per_station_type/.test(String(found?.message ?? '')) || /HelpCall_one_open_per_station_type/.test(JSON.stringify(found?.meta ?? null))
}

/** After a clash with a call sent in the same moment the call is sent again, so often in all. */
const SEND_TRIES = 3

/** POST /production/calls/station: one tap sends the call (or answers the station's open call of the type). */
export async function sendCall(caller: CommandCaller, body: SendBody, key?: string) {
  const context = floorOf(caller)
  const now = new Date()
  const answer = async (row: CallRow, existing: boolean, replayed: boolean) => ({ call: await caller.withClient((db) => callRecord(db, row, context, now)), existing, replayed })

  // Sent before under this client event id (a queued call sent again): that call, nothing done again.
  const before = await caller.withClient((db) => callByClientEvent(db, context.deviceId, body.clientEventId))
  if (before) return answer(before, false, true)

  const place = await placeOf(caller, context)
  // owr-s5-ov-c1 (BLOCKS.md C51, BUG): a sender with no station (a phone with no department pick, a department with no station, a tablet
  // at no station) is no longer refused: the call goes to the site's team leaders (./routed-station.ts routedStationOf). Only a site with
  // nothing to route to keeps today's words (owb-fl3: the phone's own).
  // A call about no basket is carried by the first station that is free (./carry.ts, chosen inside the command): each person in need gets
  // an own call, and one that only hangs on a station never takes the place of the call of who stands there.
  const basketId = body.bundleId ?? null
  const standsAt = body.stationId ?? place.stationId
  const stood = standsAt ? await caller.withClient((db) => stationOf(db, standsAt)) : null
  const others = basketId === null ? await carryingStations(caller, context, { bundleId: null, lineId: stood?.lineId }) : []
  const stationId = standsAt ?? (basketId === null ? (others[0] ?? null) : await routedStationOf(caller, context, { bundleId: basketId, typeId: body.typeId }))
  if (!stationId) refuse(noStationRefusal(place, CALL_REFUSALS.NO_STATION))
  const station = stood ?? (await caller.withClient((db) => stationOf(db, stationId!)))
  if (!station || station.siteId !== context.siteId || station.status !== 'ACTIVE') throw new NotFoundError('Station not found at this site.')
  // Another station NAMED by the sender: the team leader's at once (MES-137); a routed call names none. owr-ov-c5 (BLOCKS.md C52; the
  // Owner's override rule): anyone else with a reason — asked before anything is read or sent (the kit's 409 override/OTHER_STATION);
  // the call's audit row says where it was sent from.
  const elsewhere = body.stationId !== undefined && body.stationId !== place.stationId
  const otherStation = elsewhere && !can(actorOf(context), 'floor.lead', { companyId: station.companyId, siteId: station.siteId }) ? [otherStationCheck()] : []
  const held = overrideOutcome(otherStation, body.override).refused
  if (held.length > 0) throw new OverrideNeededError(held)
  const type = isUuid(body.typeId) ? await caller.withClient((db) => readType(db, body.typeId)) : null
  if (!type || type.siteId !== context.siteId) throw new NotFoundError('Help-call type not found at this site.')
  // owb-fl-lm4: a team ask goes from the Team card (POST /production/baskets/team/ask), which names the team.
  if (isTeamAskCode(type.code)) refuse(TEAM_DAY_REFUSALS.NOT_A_STATION_CALL)
  // owr-s5-15: the locked basket's ask is about one basket.
  const access = isAccessAskCode(type.code)
  if (access && !body.bundleId) refuse(ACCESS_REFUSALS.NO_BASKET)
  // owr-s5-15 (W-19 (2)): only an ask of the Ask window names whom it goes to (the locked basket's ask: the team leader, always).
  if (body.askTo && !isFloorAskCode(type.code) && !(access && body.askTo === 'TEAM_LEADER')) throw bodyIssue('askTo', 'Only an ask of the Ask window names whom it goes to.')
  // A second tap shows the open call, even of a type switched off since it was sent. owr-s5-2 step 5a: of the same basket (or of no
  // basket, for a call about none).
  const wanted = { siteId: context.siteId, typeId: type.id, deviceId: context.deviceId, workerId: context.actorId, from: standsAt ? station : null }
  const open = await caller.withClient((db) => (basketId === null ? ownOpenCall(db, wanted) : openCallOf(db, station.id, type.id, basketId)))
  // owr-s5-15: another person's ask for this basket is theirs (the answer gives the basket to them): never shown as this phone's own.
  if (open && access && open.workerId !== context.actorId && open.deviceId !== context.deviceId) refuse(ACCESS_REFUSALS.ASKED)
  if (open) return answer(open, true, false)
  if (!type.active) refuse(CALL_REFUSALS.TYPE_INACTIVE)
  const refused = requestRefusal({ kind: type.kind as CallKind, current: { reasonCode: null, requestedQuantity: null }, reasonCode: body.reasonCode, requestedQuantity: body.requestedQuantity, hasWords: Boolean(body.note) })
  if (refused) refuse(refused)
  if (body.bundleId && !body.workOrderId) throw bodyIssue('workOrderId', 'Name the work order of the bundle.')
  if (body.workOrderId) {
    const workOrder = await caller.withClient((db) => db.workOrder.findUnique({ where: { id: body.workOrderId }, select: { siteId: true } }))
    if (!workOrder || workOrder.siteId !== context.siteId) throw bodyIssue('workOrderId', 'Not a work order of this site.')
  }
  if (body.bundleId) {
    const bundle = await caller.withClient((db) => db.bundle.findUnique({ where: { id: body.bundleId }, select: { workOrderId: true } }))
    if (!bundle || bundle.workOrderId !== body.workOrderId) throw bodyIssue('bundleId', 'Not a bundle of this work order.')
  }
  const occurredAt = body.occurredAt ? parseInstant(body.occurredAt) : null
  // Sent from no station: the call says the place it knows, or that nobody knows it yet, never the station it hangs on.
  const known = await knownPlaceOf(caller, station.companyId, place)

  const send = () =>
    command(
      caller,
      { name: 'production.sendCall', idempotencyKey: key ?? keyOf(context, body.clientEventId), input: body, ...(occurredAt ? { deviceTime: occurredAt } : {}) },
      async (tools: CommandTools) => {
        // owr-ov-c5 (C52): the reason for another station, on every audit row of the act.
        await passChecks(tools, otherStation, body.override)
        // owr-s5-1: the writing itself is raiseCallInCommand (the floor chat's @ sends its ask the same way, in its own command).
        const carried = basketId === null ? await carryInCommand(tools.tx, wanted, others, known.locale) : { station, place: null }
        if ('own' in carried) throw new AlreadyOpen(carried.own)
        const id = await raiseCallInCommand(tools, { context, site: place.site, station: carried.station, ...(wanted.from ? { from: wanted.from } : {}), place: wanted.from ? carried.place : known, type, deviceStationId: place.deviceStationId, body, occurredAt, ...(elsewhere ? { sentFromStationId: place.stationId } : {}) })
        return { call: await callRecord(tools.tx, (await readCall(tools.tx, id))!, context, tools.now), existing: false }
      },
    )

  for (let tries = 1; ; tries++) {
    try {
      const { result, replayed } = await send()
      return { ...result, replayed }
    } catch (error) {
      if (error instanceof AlreadyOpen) return answer(error.call, true, false)
      if (!isOpenCallClash(error)) throw error
      // Two taps at the same moment: the same tap sent twice is that call; two calls about one basket are one problem. Any other one is
      // somebody else's: sent again, on another station.
      const same = await caller.withClient((db) => callByClientEvent(db, context.deviceId, body.clientEventId))
      if (same) return answer(same, false, true)
      const basket = basketId === null ? null : await caller.withClient((db) => openCallOf(db, station.id, type.id, basketId))
      if (basket) return answer(basket, true, false)
      if (tries >= SEND_TRIES) throw error
    }
  }
}

// ---- owr-s5-1 (the floor chat's @, one path): the call written inside a command ---------------------------------------------------

export interface RaiseInput {
  /** The device that sends it (the floor's face of the answer; its client event id once per device). */
  readonly context: FloorContext
  readonly site: SiteRow
  /** The station that carries the call. */
  readonly station: StationRow
  /** The station its sender stands at, when another one carries it (absent: `station`). */
  readonly from?: StationRow | undefined
  /** The place its words say, when the sender does not stand at `station`; null or absent: they do. */
  readonly place?: SaidPlace | null | undefined
  readonly type: TypeRow
  /** The device's own station (a fixed tablet): only there does a call book the station's waiting (MES-148). */
  readonly deviceStationId: string | null
  readonly body: Pick<SendBody, 'clientEventId' | 'workOrderId' | 'bundleId' | 'note' | 'reasonCode' | 'requestedQuantity' | 'askTo'>
  readonly occurredAt: Date | null
  /** owr-ov-c5 (C52): a call for another station than the sender's — where it was sent from (the sender's station; null: none). */
  readonly sentFromStationId?: string | null | undefined
}

/**
 * Writes one help call inside the caller's command (POST /production/calls/station's writing, and the floor chat's @ on a basket's
 * chat in the message's own command): the station's open call of the type and basket is refused as AlreadyOpen (the answer is that call), the
 * caller named where the site names workers, the row, its audit row, help_call.raised (by the FLOOR), the station's waiting for a
 * fixed tablet. The caller has made the floor's checks (the station, the type, the work order and bundle of the site).
 */
export async function raiseCallInCommand(tools: CommandTools, input: RaiseInput): Promise<string> {
  const { tx } = tools
  const { context, site, station, type, body, occurredAt } = input
  const from = input.from ?? station
  const note = input.place ? withPlace(body.note ?? null, input.place, CALL_LIMITS.note) : plainWords(body.note ?? null)
  // owr-s5-2 step 5a (D5): the open call of the same station, type and BASKET; one about no basket has found its free station (./carry.ts).
  const clash = body.bundleId ? await openCallOf(tx, station.id, type.id, body.bundleId) : null
  if (clash) throw new AlreadyOpen(clash)
  const named = await namedWorker(tx, station.siteId, context.actorId)
  // owr-s5-15: the locked basket's ask needs its asker named — the answer gives the basket to them.
  if (isAccessAskCode(type.code) && !named) refuse(ACCESS_REFUSALS.NO_NAME)
  const id = newId()
  const sentAt = sentAtOf(occurredAt, tools.now)
  // owr-s5-15 (W-19 (2)): whom the worker picked, kept once (HelpCall.askTo; its own guard keeps it); only an ask of the window.
  const askTo = isFloorAskCode(type.code) ? (body.askTo ?? null) : null
  await tx.helpCall.create({
    data: {
      id,
      siteId: station.siteId,
      typeId: type.id,
      stationId: station.id,
      lineId: station.lineId,
      workerId: named?.workerId ?? null,
      employeeId: named?.employeeId ?? null,
      workOrderId: body.workOrderId ?? null,
      bundleId: body.bundleId ?? null,
      note,
      reasonCode: body.reasonCode ?? null,
      requestedQuantity: body.requestedQuantity ?? null,
      askTo,
      status: 'SENT',
      sentAt,
      deviceId: context.deviceId,
      clientEventId: body.clientEventId,
      deviceTime: occurredAt,
      createdAt: tools.now,
      updatedAt: tools.now,
      createdById: named?.workerId ?? null,
    },
    select: { id: true },
  })
  const scope = { companyId: station.companyId, siteId: station.siteId }
  tools.audit({
    recordType: 'HelpCall',
    recordId: id,
    ...scope,
    after: { typeId: type.id, code: type.code, stationId: station.id, lineId: station.lineId, workerId: named?.workerId ?? null, workOrderId: body.workOrderId ?? null, bundleId: body.bundleId ?? null, note, ...(from.id === station.id ? {} : { standsAtStationId: from.id }), reasonCode: body.reasonCode ?? null, requestedQuantity: body.requestedQuantity ?? null, askTo, sentAt: toUtcIso(sentAt), deviceId: context.deviceId, ...(input.sentFromStationId !== undefined ? { sentFromStationId: input.sentFromStationId } : {}) },
  })
  tools.emit({
    type: 'help_call.raised',
    subject: id,
    ...scope,
    payload: { callId: id, typeId: type.id, code: type.code, kind: type.kind as CallKind, stationId: from.id, lineId: from.lineId, responderTeamId: type.responderTeamId, workOrderId: body.workOrderId ?? null, bundleId: body.bundleId ?? null, by: 'FLOOR' },
  })
  // MES-148: the station's waiting books to the type's off-standard code while the call is open (B-W2b-29's writes).
  // owb-fl3: only a fixed tablet's own station books it; a phone's department pick is no work place (no pay time moves).
  if (type.offStandardCodeId && from.id === input.deviceStationId) {
    await startWaitingInCommand(tools, { tenantId: context.tenantId, site, station: from, codeId: type.offStandardCodeId, named, callId: id, workOrderId: body.workOrderId ?? null, at: sentAt, deviceId: context.deviceId })
  }
  return id
}

/** The station's open call of the type, or a new one (inside the caller's command): `existing` true when it was open already. */
export async function openOrRaiseCallInCommand(tools: CommandTools, input: RaiseInput): Promise<{ readonly callId: string; readonly existing: boolean }> {
  try {
    return { callId: await raiseCallInCommand(tools, input), existing: false }
  } catch (error) {
    if (error instanceof AlreadyOpen) return { callId: error.call.id, existing: true }
    throw error
  }
}
// ---- end owr-s5-1

/** Sent from this device, or from the station it answers for now (never one that only hangs on that station). */
export async function isSendersCall(caller: CommandCaller, context: FloorContext, call: CallRow): Promise<boolean> {
  if (call.deviceId === context.deviceId) return true
  return caller.withClient(async (db) => {
    const { stationId } = (await sendersOf(db, [call]))(call)
    return stationId !== null && stationId === (await callPlaceOf(db, context)).stationId
  })
}

/** The call, as the station sees it: of this site, sent from this tablet or from its station; else the station's refusal. */
async function stationsCall(caller: CommandCaller, context: FloorContext, callId: string): Promise<CallRow> {
  const call = isUuid(callId) ? await caller.withClient((db) => readCall(db, callId)) : null
  if (!call || call.siteId !== context.siteId) throw new NotFoundError('Call not found.')
  // owb-fl3: a phone answers for its department pick's station as a tablet for its own.
  if (!(await isSendersCall(caller, context, call))) refuse(CALL_REFUSALS.NOT_THIS_STATION)
  return call
}

const requestOf = (call: Pick<CallRow, 'reasonCode' | 'requestedQuantity'>) => ({ reasonCode: call.reasonCode, requestedQuantity: call.requestedQuantity === null ? null : decimalText(call.requestedQuantity.toString()) })

/** POST /production/calls/station/:callId/details: words added to the open call, a material call's reason and quantity. */
export async function addDetails(caller: CommandCaller, callId: string, body: { readonly version?: number | undefined; readonly note?: string | undefined; readonly reasonCode?: string | undefined; readonly requestedQuantity?: string | undefined; readonly departmentId?: string | undefined }, key?: string) {
  const context = floorOf(caller)
  const known = await stationsCall(caller, context, callId)
  // Where the person is: only a call sent from no station asks it (one from a station says it already).
  const sentFrom = saidPlaceOf(known.note)
  const department = body.departmentId && sentFrom && sentFrom.station === undefined ? await caller.withClient((db) => db.department.findUnique({ where: { id: body.departmentId! }, select: { name: true, nameI18n: true } })) : null
  if (body.departmentId && !department) throw bodyIssue('departmentId', sentFrom && sentFrom.station === undefined ? 'Not a department of the factory.' : 'This call says where it was sent from already.')
  const judge = (call: CallRow) => stepRefusal({ status: call.status as CallStatus, sentAt: call.sentAt, seenAt: call.seenAt, onTheWayAt: call.onTheWayAt }, 'CANCELLED') ?? requestRefusal({ kind: call.type.kind as CallKind, current: requestOf(call), reasonCode: body.reasonCode, requestedQuantity: body.requestedQuantity, hasWords: Boolean(body.note ?? wordsOfNote(call.note)) })
  const refusal = judge(known)
  if (refusal) refuse(refusal)
  const { result, replayed } = await command(caller, { name: 'production.addCallDetails', idempotencyKey: key, input: { callId, ...body }, record: { type: 'HelpCall', id: callId, ...(body.version !== undefined ? { expectedVersion: body.version } : {}) } }, async (tools) => {
    const { tx, now } = tools
    const call = (await lockCall(tx, callId))!
    const again = judge(call)
    if (again) refuse(again)
    // The place stays the first line of the words, whatever is told after it.
    const at = department ? saidPlaceIn(saidPlaceOf(call.note)?.locale ?? 'it', department) : saidPlaceOf(call.note)
    const note = at && (department || body.note !== undefined) ? withPlace(body.note ?? wordsOfNote(call.note), at, CALL_LIMITS.note) : body.note === undefined ? undefined : plainWords(body.note)
    const change = { ...(note === undefined ? {} : { note }), ...(body.reasonCode === undefined ? {} : { reasonCode: body.reasonCode }), ...(body.requestedQuantity === undefined ? {} : { requestedQuantity: body.requestedQuantity }) }
    await tx.helpCall.update({ where: { id: callId }, data: { ...change, updatedAt: now }, select: { id: true } })
    const scope = { companyId: call.station.companyId, siteId: call.siteId }
    tools.audit({ recordType: 'HelpCall', recordId: callId, ...scope, before: { note: call.note, ...requestOf(call) }, after: change })
    tools.emit({ type: 'help_call.changed', subject: callId, ...scope, payload: { callId, stationId: call.stationId, lineId: call.lineId, change: 'DETAILS', outcomeRecordType: null } })
    return { call: await callRecord(tx, (await readCall(tx, callId))!, context, now) }
  })
  return { ...result, replayed }
}

/**
 * A step of a call inside a command (the station's own close, or a responder's step): the row locked, the version, the
 * rule, the change, its audit row and event. `takerId`: who took it (null where nobody is named).
 */
export async function stepInCommand(
  tools: CommandTools,
  callId: string,
  step: CallStep,
  input: { readonly expectedVersion?: number | undefined; readonly at: Date; readonly takerId: string | null; readonly actor: 'RESPONDER' | 'STATION'; readonly resolutionCode?: string | undefined; readonly resolutionNote?: string | undefined; readonly reason?: string | undefined },
): Promise<CallRow> {
  const { tx, now, context } = tools
  const call = (await lockCall(tx, callId))!
  const state = { status: call.status as CallStatus, sentAt: call.sentAt, seenAt: call.seenAt, onTheWayAt: call.onTheWayAt }
  const refusal = stepRefusal(state, step)
  if (refusal) refuse(refusal)
  if (input.expectedVersion !== undefined && input.expectedVersion !== call.version) throw new StaleVersionError('HelpCall', call.id, call.version, input.expectedVersion)
  const change = stepChange(state, step, { at: input.at, takerId: input.takerId, actor: input.actor, resolutionCode: input.resolutionCode ?? null, resolutionNote: input.resolutionNote ?? null })
  await tx.helpCall.update({ where: { id: callId }, data: { ...change, version: { increment: 1 }, updatedAt: now }, select: { id: true } })
  const scope = { companyId: call.station.companyId, siteId: call.siteId }
  const shown = (value: unknown) => (value instanceof Date ? toUtcIso(value) : value)
  tools.audit({
    recordType: 'HelpCall',
    recordId: callId,
    ...scope,
    before: { status: call.status },
    after: Object.fromEntries(Object.entries({ ...change, actor: input.actor }).map(([field, value]) => [field, shown(value)])),
    ...(input.reason ? { reason: input.reason } : {}),
  })
  tools.emit({
    type: 'help_call.answered',
    subject: callId,
    ...scope,
    payload: { callId, typeId: call.typeId, kind: call.type.kind as CallKind, stationId: call.stationId, lineId: call.lineId, step, status: change.status, actor: input.actor, by: context.audience === 'floor' ? 'FLOOR' : 'OFFICE' },
  })
  // MES-148: a solved or cancelled call ends the station's waiting it booked.
  const ended = change.solvedAt ?? change.cancelledAt
  if (ended) await endWaitingInCommand(tools, { tenantId: (context as { readonly tenantId: string }).tenantId, callId, at: ended })
  return (await readCall(tx, callId))!
}

/** POST /production/calls/station/:callId/solve | cancel: the station closes its own call. */
export async function closeAtStation(caller: CommandCaller, callId: string, step: 'SOLVED' | 'CANCELLED', body: { readonly version?: number | undefined; readonly occurredAt?: string | undefined }, key?: string) {
  const context = floorOf(caller)
  const known = await stationsCall(caller, context, callId)
  const early = stepRefusal({ status: known.status as CallStatus, sentAt: known.sentAt, seenAt: known.seenAt, onTheWayAt: known.onTheWayAt }, step)
  if (early) refuse(early)
  // owr-s5-15: the locked basket's ask is answered by the team leader only (the answer gives the basket); the asker may still cancel it.
  if (step === 'SOLVED' && isAccessAskCode(known.type.code)) refuse(ACCESS_REFUSALS.LEADER_ONLY)
  const occurredAt = body.occurredAt ? parseInstant(body.occurredAt) : null
  const { result, replayed } = await command(caller, { name: step === 'SOLVED' ? 'production.solveCallAtStation' : 'production.cancelCallAtStation', idempotencyKey: key, input: { callId, ...body }, ...(occurredAt ? { deviceTime: occurredAt } : {}) }, async (tools) => {
    const named = await namedWorker(tools.tx, known.siteId, context.actorId)
    const after = await stepInCommand(tools, callId, step, { expectedVersion: body.version, at: sentAtOf(occurredAt, tools.now), takerId: named?.workerId ?? null, actor: 'STATION' })
    return { call: await callRecord(tools.tx, after, context, tools.now) }
  })
  return { ...result, replayed }
}

