import { NotFoundError } from '@nexus/factory-domain/core/errors'
import { isUuid, newId } from '@nexus/factory-domain/core/ids'
import { can } from '@nexus/factory-domain/core/permissions'
import { parseInstant, toUtcIso } from '@nexus/factory-domain/core/time'
import { decimalText } from '@nexus/factory-domain/product/units/units'
import { CLOSED_TOLD_MS } from '@nexus/factory-domain/production/calls/closed'
import { WAREHOUSE_PLACE, answersNextPress, isPerPersonCode, placeOfDepartment, placeOfStation, placeText } from '@nexus/factory-domain/production/calls/place'
import { answeredBy } from '@nexus/factory-domain/production/calls/press'
import { calledAgainSince, type EndSaid } from '@nexus/factory-domain/production/calls/ring'
import { CALL_LIMITS, CALL_REFUSALS, isOpenCall, isPressedNow, otherStationCheck, requestRefusal, sentAtOf, stepChange, stepRefusal, type CallKind, type CallStatus, type CallStep, resolutionKept } from '@nexus/factory-domain/production/calls/rules'
import { historyWords } from '@nexus/factory-domain/safety/incidents/hurt-calls'
import { OverrideNeededError, overrideOutcome } from '@nexus/factory-domain/core/overrides'
import { command, StaleVersionError, type CommandCaller, type CommandTools, type CommandTx } from '../../../core/command'
import { actorOf, type FloorContext } from '../../../core/context'
import { passChecks } from '../../../platform/overrides/overrides' // owr-ov-c5 (C52)
import { hasAcknowledgedNotice, scanSubjectFor } from '../settings/subject'
import { bodyIssue, floorOf, refuse } from './access'
import type { SendBody } from './contract'
import { endWaitingInCommand, startWaitingInCommand } from './waiting'
import { answeredSince, closedSafetyOf, isPressersCall, ownOpenCall, safetyCallsOf, shownAsOwn } from './own'
import { isAtPlaceOf, wentFrom, type Pressed } from './press-place'
import { siteNumberOf } from './emergency'
import { closerOfCall, heardWords } from './heard'
import { safetyTypeOf } from './hurt'
import { afterComers, closeComers, pressedAgain, ringOldCalls } from './ring'
import { routedStationOf } from './routed-station' // owr-s5-ov-c1 (C51)
import { callForReceipt, callAfter, callByClientEvent, callRecord, lockCall, openCallOf, placeLocalesOf, readCall, readType, siteOf, stationOf, typesOfSite, typeViews, wasSignedIn, type CallRow, type Reader, type SiteRow, type StationRow, type TypeRow } from './store'
import { placeReaderOf } from './place-words'
import { pickedAt, standsAt as stationOfPerson, whereaboutsOf, type Whereabouts } from './whereabouts'
// owr-s5-15: the locked basket's one-tap ask (ASK_ACCESS): it names its basket and its asker; only the team leader answers it.
import { ACCESS_REFUSALS, isAccessAskCode, isFloorAskCode } from '@nexus/factory-domain/production/baskets/signals'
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
  // Of this site: a call that waited on a device may be of somebody who works at another one now, and it goes out all the same.
  const worker = await tx.worker.findUnique({ where: { id: workerId }, select: { employeeId: true, siteId: true } })
  return worker?.siteId === siteId ? { workerId, employeeId: worker.employeeId } : null
}

/**
 * The site, and where the person stands (./whereabouts.ts): at the tablet's own station, or in the department they picked, which their call
 * says in words.
 */
export async function placeOf(caller: CommandCaller, context: FloorContext) {
  const site = await caller.withClient((db) => siteOf(db, context.siteId))
  if (!site) throw new NotFoundError('Site not found.', 'Stabilimento non trovato.')
  return { site, ...(await whereaboutsOf(caller, context)) }
}

/**
 * The place a call from no station names: the warehouse, the department they picked (with the station they picked in it by hand), the line of a line's
 * tablet, else null, not said yet. In the company's language (its people read it). A call for help never waits for this: whatever goes wrong
 * here, it goes out as "not said yet".
 */
export async function knownPlaceOf(caller: CommandCaller, companyId: string, from: Pick<Whereabouts, 'departmentId' | 'lineId'> & { readonly picked?: Whereabouts['picked'] | undefined; readonly atWarehouse?: boolean | undefined }): Promise<string | null> {
  if (from.departmentId === null && from.lineId === null && !from.atWarehouse) return null
  try {
    return await caller.withClient(async (db) => {
      if (from.atWarehouse) return WAREHOUSE_PLACE.nameI18n[(await placeLocalesOf(db, [companyId]))(companyId)]
      const department = from.departmentId ? await departmentNameOf(db, companyId, from.departmentId) : null
      if (department !== null) return placeOfDepartment(department, from.picked)
      // The line beside a department is only the way to its leaders.
      if (from.departmentId || !from.lineId) return null
      return placeText((await db.line.findUnique({ where: { id: from.lineId }, select: { name: true } }))?.name)
    })
  } catch {
    return null
  }
}

/** A department as the place of a call, named in the language of the company; null: no such department. */
async function departmentNameOf(db: Reader, companyId: string, departmentId: string): Promise<string | null> {
  const department = await db.department.findUnique({ where: { id: departmentId }, select: { name: true, nameI18n: true } })
  if (!department) return null
  const names = department.nameI18n && typeof department.nameI18n === 'object' ? (department.nameI18n as Record<string, unknown>) : {}
  const own = names[(await placeLocalesOf(db, [companyId]))(companyId)]
  return placeText(typeof own === 'string' && own.trim() !== '' ? own : department.name)
}

/** GET /production/calls/station. */
export async function stationState(caller: CommandCaller) {
  const context = floorOf(caller)
  const now = new Date()
  const place = await placeOf(caller, context)
  const said = place.stationId === null ? await knownPlaceOf(caller, place.site.companyId, place) : null
  return caller.withClient(async (db) => {
    const subject = await scanSubjectFor(db, place.site.id)
    const station = place.stationId ? await stationOf(db, place.stationId) : null
    const types = (await typesOfSite(db, place.site.id, { active: true })).filter((type) => !isTeamAskCode(type.code))
    const read = said === null ? null : (await placeReaderOf(db, context, [{ place: said, companyId: place.site.companyId }], await placeLocalesOf(db, [place.site.companyId])))({ place: said, companyId: place.site.companyId }).place
    const tiles = await typeViews(db, types)
    // The open calls of this station and this person's own (./own.ts). One that only hangs here, or another person's SAFETY call, holds no
    // tile: whoever stands here calls for themselves.
    const who = { siteId: place.site.id, deviceId: context.deviceId, workerId: (await namedWorker(db, place.site.id, context.actorId))?.workerId ?? null }
    const closed = await closedSafetyOf(db, who, new Date(now.getTime() - CLOSED_TOLD_MS))
    const open = await db.helpCall.findMany({
      where: shownAsOwn({ ...who, stationId: stationOfPerson(place) }),
      orderBy: [{ sentAt: 'asc' }, { id: 'asc' }],
      select: { id: true },
    })
    const records = await Promise.all(open.map(async ({ id }) => {
      const row = (await readCall(db, id))!
      return callRecord(db, row, context, now, await heardWords(caller, row))
    }))
    return {
      subject,
      /** Said on every card of a person hurt, also when the call could not go out. */
      emergency: await siteNumberOf(db, place.site.id),
      /** The department they stood in last and have not said today: "Still at Cutting?" is asked after a call went out. */
      stoodAt: place.notSaid?.departmentId ?? null,
      station: station ? { id: station.id, code: station.code, name: station.name, line: station.line ? { id: station.line.id, code: station.line.code, name: station.line.name } : null } : null,
      /** At no station: the place a call from here says, in the language of who is signed in; null: not known, it is asked after the call. */
      place: read,
      tiles: tiles.map((tile) => ({
        type: { id: tile.id, code: tile.code, kind: tile.kind, labelIt: tile.labelIt, labelEn: tile.labelEn, labelI18n: tile.labelI18n, icon: tile.icon, colour: tile.colour, sortOrder: tile.sortOrder },
        // A tile is held by the open call that answers its next press; the others are in `open`.
        open: records.findLast((record) => record.type.id === tile.id && !record.old && answersNextPress({ code: tile.code, named: record.caller !== null, sentAt: new Date(record.sentAt) }, now)) ?? null,
      })),
      open: records,
      closedHurt: closed ? { id: closed.id, by: await closerOfCall(caller, closed) } : null,
    }
  })
}

/** A call that came through the device's queue: who pressed it, as the device says, and when by the server's clock (null: it does not say). */
export interface SavedCall {
  /** null: the device does not say, so it is the person signed in now. */
  readonly workerId: string | null
  readonly at: Date | null
}

/** Who pressed, when the device says who and that person really was signed in on it at that moment; else null: nobody knows. */
export async function savedPresser(caller: CommandCaller, context: FloorContext, { workerId, at }: SavedCall): Promise<string | null> {
  if (at === null || workerId === null) return null
  return (await caller.withClient((db) => wasSignedIn(db, { siteId: context.siteId, deviceId: context.deviceId, workerId, at }))) ? workerId : null
}

/** The person a saved call names (null: nobody), when somebody else is signed in now: also who is told that it did not go out. */
export async function namedPresser(caller: CommandCaller, context: FloorContext, saved: SavedCall): Promise<string | null> {
  const workerId = await savedPresser(caller, context, saved)
  return workerId === null ? null : ((await caller.withClient((db) => namedWorker(db, context.siteId, workerId)))?.workerId ?? null)
}

/** The open call a second tap shows (./own.ts; about a basket: the station's of the type and basket): the answer is that call (thrown out of the command, which writes nothing). */
export class AlreadyOpen extends Error {
  constructor(readonly call: CallRow) {
    super('already open')
  }
}

// owr-s5-1: exported — the floor chat's @ sends its ask through raiseCallInCommand and settles the same race.
export const isOpenCallClash = (error: unknown): boolean => {
  const found = error as { code?: unknown; message?: unknown; meta?: unknown } | null
  return found?.code === 'P2002' || found?.code === '23505' || /HelpCall_one_open_per_/.test(String(found?.message ?? '')) || /HelpCall_one_open_per_/.test(JSON.stringify(found?.meta ?? null))
}

/** POST /production/calls/station: one tap sends the call (or answers the station's open call of the type). */
export async function sendCall(caller: CommandCaller, body: SendBody, key?: string, saved?: SavedCall | undefined) {
  const context = floorOf(caller)
  // A call kept on the device, pressed by somebody who is not signed in now: it is theirs when they really were signed in here at that
  // moment; else it goes out all the same and names nobody.
  const another = saved !== undefined && saved.workerId !== null && saved.workerId !== context.actorId
  const pressedBy = saved === undefined || !another ? context.actorId : await savedPresser(caller, context, saved)
  const now = new Date()
  const answer = async (row: CallRow, existing: boolean, replayed: boolean) => {
    const heard = await heardWords(caller, row)
    return { call: await caller.withClient((db) => callRecord(db, row, context, now, heard)), existing, replayed }
  }

  // Sent before under this client event id (a queued call sent again): that call, nothing done again.
  const before = await caller.withClient((db) => callByClientEvent(db, context.deviceId, body.clientEventId))
  if (before) return answer(before, false, true)

  const here = await placeOf(caller, context)
  // The department picked on the device is of who is signed in now: another person's call has only the device's own station.
  const place = another ? { ...here, stationId: here.deviceStationId, lineId: here.stationId === here.deviceStationId ? here.lineId : null, departmentId: null, picked: null } : here
  // owr-s5-ov-c1 (BLOCKS.md C51, BUG): a sender with no station (a phone with no department pick, a department with no station, a tablet
  // at no station) is no longer refused: the call goes to the site's team leaders (./routed-station.ts routedStationOf). Only a site with
  // nothing to route to keeps today's words (owb-fl3: the phone's own).
  // Such a call only hangs there (`standsElsewhere`): it never takes the place of the call of who stands at that station. A call from a
  // department says the department and hangs on the station picked there by hand, when one was.
  const basketId = body.bundleId ?? null
  const standsAt = body.stationId ?? place.stationId
  // A person hurt comes by its code: the site has that kind from here on, also when its list lacked it or it was switched off (./hurt.ts).
  const hurt = () => safetyTypeOf(caller, { id: context.siteId, companyId: here.site.companyId }, keyOf(context, body.clientEventId))
  const byId = body.typeId === undefined ? null : isUuid(body.typeId) ? await caller.withClient((db) => readType(db, body.typeId!)) : null
  const type = body.code !== undefined || (byId && byId.siteId === context.siteId && isPerPersonCode(byId.code) && !byId.active) ? await hurt() : byId
  if (!type || type.siteId !== context.siteId) throw new NotFoundError('Help-call type not found at this site.', 'Tipo di chiamata non trovato in questo stabilimento.')
  const stationId = standsAt ?? place.picked?.id ?? (await routedStationOf(caller, context, { bundleId: basketId, typeId: type.id, lineId: place.lineId }))
  const station = await caller.withClient((db) => stationOf(db, stationId))
  if (!station || station.siteId !== context.siteId || station.status !== 'ACTIVE') throw new NotFoundError('Station not found at this site.', 'Postazione non trovata in questo stabilimento.')
  // Another station NAMED by the sender: the team leader's at once (MES-137); a routed call names none. owr-ov-c5 (BLOCKS.md C52; the
  // Owner's override rule): anyone else with a reason — asked before anything is read or sent (the kit's 409 override/OTHER_STATION);
  // the call's audit row says where it was sent from.
  const elsewhere = body.stationId !== undefined && body.stationId !== stationOfPerson(place)
  const otherStation = elsewhere && !can(actorOf(context), 'floor.lead', { companyId: station.companyId, siteId: station.siteId }) ? [otherStationCheck()] : []
  const held = overrideOutcome(otherStation, body.override).refused
  if (held.length > 0) throw new OverrideNeededError(held)
  // owb-fl-lm4: a team ask goes from the Team card (POST /production/baskets/team/ask), which names the team.
  if (isTeamAskCode(type.code)) refuse(TEAM_DAY_REFUSALS.NOT_A_STATION_CALL)
  // owr-s5-15: the locked basket's ask is about one basket.
  const access = isAccessAskCode(type.code)
  if (access && !body.bundleId) refuse(ACCESS_REFUSALS.NO_BASKET)
  // owr-s5-15 (W-19 (2)): only an ask of the Ask window names whom it goes to (the locked basket's ask: the team leader, always).
  if (body.askTo && !isFloorAskCode(type.code) && !(access && body.askTo === 'TEAM_LEADER')) throw bodyIssue('askTo', 'Only an ask of the Ask window names whom it goes to.')
  // A second tap shows the open call, even of a type switched off since it was sent. owr-s5-2 step 5a: of the same basket (or of no
  // basket, for a call about none).
  const occurredAt = body.occurredAt ? parseInstant(body.occurredAt) : null
  // When they pressed, by the server's clock. A press that was kept on the device comes late: it speaks of then, not of now.
  const pressedAt = sentAtOf(saved ? saved.at : occurredAt, now, isPerPersonCode(type.code))
  const late = saved !== undefined && !isPressedNow(saved.at, now)
  const pressedThen = saved !== undefined && late ? saved.at : null
  const nameOnCall = pressedBy === null ? null : await caller.withClient((db) => namedWorker(db, context.siteId, pressedBy))
  const presser = { siteId: context.siteId, type, deviceId: context.deviceId, workerId: nameOnCall?.workerId ?? null, stationId: standsAt, pressedAt }
  const hurts = isPerPersonCode(type.code)
  const stood = standsAt ? station : null
  // Sent from no station: the call says the place it knows, or that nobody knows it yet, never the station it hangs on.
  const known = standsAt ? null : await knownPlaceOf(caller, station.companyId, place)
  // Kept on the phone, and another place picked since: where they stood then nobody knows.
  const pickedSince = pressedThen !== null && hurts && !standsAt && known !== null && ((await pickedAt(caller, context)) ?? pressedThen) > pressedThen
  const at: Pressed = { station: stood, known: pickedSince ? null : known, deviceId: context.deviceId }
  /** A person hurt: the calls of theirs that this press answers (factory-domain calls/press). They may be about another person, so none is closed. */
  const answersNow = async () => {
    const theirs = await caller.withClient((db) => safetyCallsOf(db, presser))
    // They name nobody: after a minute the press may be of somebody else, and "call again" says that it is not.
    const open = presser.workerId !== null || body.again ? theirs : theirs.filter((call) => Math.abs(call.sentAt.getTime() - pressedAt.getTime()) <= CALL_LIMITS.samePressMs)
    // A press kept with no network: who made it saw no card, so nothing asks them if it is another person. Only a call of the very same station answers
    // it (whoever comes there sees both); a department is too big, and where nobody knows the place it may be anybody.
    if (late) return answeredBy(open, { at: pressedAt, another: body.another ?? false }, (call) => stood !== null && !call.standsElsewhere && call.stationId === stood.id)
    return answeredBy(open, { at: pressedAt, another: body.another ?? false, again: body.again }, isAtPlaceOf(at))
  }
  if (hurts) {
    await ringOldCalls(caller, presser)
    const answered = await answersNow()
    if (answered.length > 0) {
      const last = answered.at(-1)!
      let shown = last
      for (const call of answered) {
        // Where who called is since, beside the place of the call: said of now, so not by a press of before. Nothing when they stand at it.
        const here = stood ? placeOfStation(stood) : known
        const walked = late || here === null ? call.callerPlace : (await wentFrom(caller, call, { station: stood, known: here, where: { ...place, stationId: standsAt }, deviceId: context.deviceId })) ? here : null
        const told = walked === call.callerPlace ? null : await tellCaller(caller, call, walked)
        // Everybody hears it again.
        const rung = await pressedAgain(caller, told ?? call, pressedAt, call.id === last.id ? (key ?? keyOf(context, body.clientEventId)) : `${key ?? keyOf(context, body.clientEventId)}:${call.id}`)
        if (call.id === last.id) shown = rung ?? told ?? call
      }
      return answer(shown, true, false)
    }
  }
  const openNow = () =>
    caller.withClient(async (db) => {
      if (basketId !== null) return openCallOf(db, station.id, type.id, basketId)
      // At a station picked by hand also the call of that station: the machine is down once.
      return (await ownOpenCall(db, presser)) ?? (standsAt === null && place.picked ? openCallOf(db, place.picked.id, type.id, null) : null)
    })
  const open = hurts ? null : await openNow()
  // owr-s5-15: another person's ask for this basket is theirs (the answer gives the basket to them): never shown as this phone's own.
  if (open && access && open.workerId !== pressedBy && open.deviceId !== context.deviceId) refuse(ACCESS_REFUSALS.ASKED)
  if (open) {
    // Nobody knew where they are, and now it is known. A late press says where they stood then.
    const told = late || !open.standsElsewhere || open.place !== null ? null : stood ? placeOfStation(stood) : known
    const found = told === null ? null : await tellPlace(caller, open, told)
    return answer(found ?? open, true, false)
  }
  // Another way they called again, and it was solved. Not for a person hurt: that one was perhaps somebody else, a solved call rings nobody, and one alarm
  // too many costs a question.
  if (pressedThen !== null && nameOnCall && !hurts) {
    const press = { siteId: context.siteId, type, bundleId: basketId, workerId: nameOnCall.workerId, station: stood, place: at.known, pressedAt: pressedThen }
    const met = await caller.withClient((db) => answeredSince(db, press))
    if (met[0]) return answer(met[0], true, false)
  }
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
  try {
    const { result, replayed } = await command(
      caller,
      { name: 'production.sendCall', idempotencyKey: key ?? keyOf(context, body.clientEventId), input: body, ...(occurredAt ? { deviceTime: occurredAt } : {}) },
      async (tools: CommandTools) => {
        // owr-ov-c5 (C52): the reason for another station, on every audit row of the act.
        await passChecks(tools, otherStation, body.override)
        // owr-s5-1: the writing itself is raiseCallInCommand (the floor chat's @ sends its ask the same way, in its own command).
        const id = await raiseCallInCommand(tools, { context, ...(another ? { pressedBy } : {}), /* Which call answers it is decided above: here only the second tap is the same call. */ another: hurts, site: place.site, station, ...(standsAt ? {} : { elsewhere: { place: at.known } }), type, deviceStationId: place.deviceStationId, body, occurredAt: saved ? saved.at : occurredAt, ...(elsewhere ? { sentFromStationId: stationOfPerson(place) } : {}) })
        return { call: await callForReceipt(tools.tx, (await readCall(tools.tx, id))!, context, tools.now), existing: false }
      },
    )
    // Who has it is said of now, never kept with the answer; the call is out already, whatever this read does.
    const sent = await caller.withClient((db) => readCall(db, result.call.id)).catch(() => null)
    const shown = await callAfter(caller, context, result)
    return { ...shown, call: { ...shown.call, heard: sent ? await heardWords(caller, sent) : null }, replayed }
  } catch (error) {
    if (error instanceof AlreadyOpen) return answer(error.call, true, false)
    if (!isOpenCallClash(error)) throw error
    // Two taps at the same moment: the same tap sent twice is that call; else the one that was first is the presser's own (or the
    // station's, or the basket's: ./own.ts). Never another person's.
    const same = await caller.withClient((db) => callByClientEvent(db, context.deviceId, body.clientEventId))
    if (same) return answer(same, false, true)
    const won = hurts ? (await answersNow()).at(-1) : await openNow()
    if (won) return answer(won, true, false)
    throw error
  }
}

/** Nothing to tell any more (seen behind the call's lock): nothing written. */
class NothingToTell extends Error {}

/**
 * Where an open call is, told after it went out (by the question on its card, or by the sender's next tap). Null when that place was told already, or
 * the call was closed meanwhile, or it could not be written: the tap still shows their call.
 */
export const tellPlace = (caller: CommandCaller, call: CallRow, place: string): Promise<CallRow | null> => tell(caller, call, { place })
/** Where who called for a person hurt is since; null: at the place of the call. It never moves the call: they may not be the one who is hurt. */
export const tellCaller = (caller: CommandCaller, call: CallRow, callerPlace: string | null): Promise<CallRow | null> => tell(caller, call, { callerPlace })

async function tell(caller: CommandCaller, call: CallRow, said: { readonly place: string } | { readonly callerPlace: string | null }): Promise<CallRow | null> {
  const same = (row: CallRow) => ('place' in said ? row.place === said.place : row.callerPlace === said.callerPlace)
  try {
    await command(caller, { name: 'production.addCallDetails', idempotencyKey: `call-place:${newId()}`, input: { callId: call.id, ...said } }, async (tools) => {
      const now = await lockCall(tools.tx, call.id)
      if (!now || same(now) || !isOpenCall(now.status)) throw new NothingToTell()
      await tools.tx.helpCall.update({ where: { id: call.id }, data: { ...said, updatedAt: tools.now }, select: { id: true } })
      const scope = { companyId: now.station.companyId, siteId: now.siteId }
      tools.audit({
        recordType: 'HelpCall',
        recordId: call.id,
        ...scope,
        // Where who called is goes with the health of the call after its term: the history, which is never erased, keeps only that it was told.
        ...('place' in said ? { before: { place: now.place }, after: said } : { before: { callerPlace: now.callerPlace === null ? null : 'told' }, after: { callerPlace: said.callerPlace === null ? null : 'told' } }),
      })
      tools.emit({ type: 'help_call.changed', subject: call.id, ...scope, payload: { callId: call.id, stationId: now.stationId, lineId: now.lineId, change: 'DETAILS', outcomeRecordType: null } })
      return { callId: call.id }
    })
    return await caller.withClient((db) => readCall(db, call.id))
  } catch {
    return null
  }
}

// ---- owr-s5-1 (the floor chat's @, one path): the call written inside a command ---------------------------------------------------

export interface RaiseInput {
  /** The device that sends it (the floor's face of the answer; its client event id once per device). */
  readonly context: Pick<FloorContext, 'tenantId' | 'siteId' | 'deviceId' | 'actorId'>
  /** Who pressed, when not the person signed in now; null: not known, the call names nobody. Absent: the person signed in now. */
  readonly pressedBy?: string | null | undefined
  readonly site: SiteRow
  /** The station the call hangs on. */
  readonly station: StationRow
  /** Its sender does not stand there: the place they said, null: not known yet. Absent: they do. */
  readonly elsewhere?: { readonly place: string | null } | undefined
  readonly type: TypeRow
  /** The device's own station (a fixed tablet): only there does a call book the station's waiting (MES-148). */
  readonly deviceStationId: string | null
  readonly body: Pick<SendBody, 'clientEventId' | 'workOrderId' | 'bundleId' | 'note' | 'reasonCode' | 'requestedQuantity' | 'askTo'>
  readonly occurredAt: Date | null
  /** For another person than the open calls': its own call, also within the minute. */
  readonly another?: boolean | undefined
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
  const { context, site, station, type, occurredAt } = input
  const { body } = input
  const pressedBy = input.pressedBy === undefined ? context.actorId : input.pressedBy
  const named = pressedBy === null ? null : await namedWorker(tx, station.siteId, pressedBy)
  const sentAt = sentAtOf(occurredAt, tools.now, isPerPersonCode(type.code))
  // owr-s5-2 step 5a (D5): the open call of the same station, type and BASKET; about none (or SAFETY) the presser's own (./own.ts).
  const clash = body.bundleId && !isPerPersonCode(type.code)
    ? await openCallOf(tx, station.id, type.id, body.bundleId)
    : await ownOpenCall(tx, { siteId: station.siteId, type, deviceId: context.deviceId, workerId: named?.workerId ?? null, stationId: input.elsewhere ? null : station.id, pressedAt: sentAt, another: input.another })
  if (clash) throw new AlreadyOpen(clash)
  // owr-s5-15: the locked basket's ask needs its asker named — the answer gives the basket to them.
  if (isAccessAskCode(type.code) && !named) refuse(ACCESS_REFUSALS.NO_NAME)
  const id = newId()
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
      note: body.note ?? null,
      standsElsewhere: input.elsewhere !== undefined,
      place: input.elsewhere?.place ?? null,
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
    after: { typeId: type.id, code: type.code, stationId: station.id, lineId: station.lineId, ...(isPerPersonCode(type.code) ? { named: named !== null } : { workerId: named?.workerId ?? null }), workOrderId: body.workOrderId ?? null, bundleId: body.bundleId ?? null, note: historyWords(isPerPersonCode(type.code), body.note), ...(input.elsewhere ? { standsElsewhere: true, place: input.elsewhere.place } : {}), ...(input.pressedBy === undefined ? {} : { savedByAnother: true }), reasonCode: body.reasonCode ?? null, requestedQuantity: body.requestedQuantity ?? null, askTo, sentAt: toUtcIso(sentAt), ...(isPerPersonCode(type.code) ? {} : { deviceId: context.deviceId }), ...(input.sentFromStationId !== undefined ? { sentFromStationId: input.sentFromStationId } : {}) },
  })
  tools.emit({
    type: 'help_call.raised',
    subject: id,
    ...scope,
    payload: { callId: id, typeId: type.id, code: type.code, kind: type.kind as CallKind, stationId: station.id, lineId: station.lineId, responderTeamId: type.responderTeamId, workOrderId: body.workOrderId ?? null, bundleId: body.bundleId ?? null, by: 'FLOOR' },
  })
  // MES-148: the station's waiting books to the type's off-standard code while the call is open (B-W2b-29's writes).
  // owb-fl3: only a fixed tablet's own station books it; a phone's department pick is no work place (no pay time moves).
  if (type.offStandardCodeId && !input.elsewhere && station.id === input.deviceStationId) {
    await startWaitingInCommand(tools, { tenantId: context.tenantId, site, station, codeId: type.offStandardCodeId, named, callId: id, workOrderId: body.workOrderId ?? null, at: sentAt, deviceId: context.deviceId })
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

/** The presser's own call, or one of the station they answer for now (./own.ts; never one that only hangs there). */
export async function isSendersCall(caller: CommandCaller, context: FloorContext, call: CallRow): Promise<boolean> {
  return isPressersCall(call, { deviceId: context.deviceId, workerId: context.actorId, stationId: stationOfPerson(await whereaboutsOf(caller, context)) })
}

/** The call, as the station sees it: of this site, sent from this tablet or from its station; else the station's refusal. */
async function stationsCall(caller: CommandCaller, context: FloorContext, callId: string): Promise<CallRow> {
  const call = isUuid(callId) ? await caller.withClient((db) => readCall(db, callId)) : null
  if (!call || call.siteId !== context.siteId) throw new NotFoundError('Call not found.', 'Chiamata non trovata.')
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
  const department = body.departmentId && known.standsElsewhere ? await caller.withClient((db) => departmentNameOf(db, known.station.companyId, body.departmentId!)) : null
  if (body.departmentId && department === null) throw bodyIssue('departmentId', known.standsElsewhere ? 'Not a department of the factory.' : 'This call says where it was sent from already.')
  const judge = (call: CallRow) => stepRefusal({ status: call.status as CallStatus, sentAt: call.sentAt, seenAt: call.seenAt, onTheWayAt: call.onTheWayAt }, 'CANCELLED') ?? requestRefusal({ kind: call.type.kind as CallKind, current: requestOf(call), reasonCode: body.reasonCode, requestedQuantity: body.requestedQuantity, hasWords: Boolean(body.note ?? call.note) })
  const refusal = judge(known)
  if (refusal) refuse(refusal)
  const { result, replayed } = await command(caller, { name: 'production.addCallDetails', idempotencyKey: key, input: { callId, ...body }, record: { type: 'HelpCall', id: callId, ...(body.version !== undefined ? { expectedVersion: body.version } : {}) } }, async (tools) => {
    const { tx, now } = tools
    const call = (await lockCall(tx, callId))!
    const again = judge(call)
    if (again) refuse(again)
    const change = { ...(body.note === undefined ? {} : { note: body.note }), ...(department === null ? {} : { place: department }), ...(body.reasonCode === undefined ? {} : { reasonCode: body.reasonCode }), ...(body.requestedQuantity === undefined ? {} : { requestedQuantity: body.requestedQuantity }) }
    await tx.helpCall.update({ where: { id: callId }, data: { ...change, updatedAt: now }, select: { id: true } })
    const scope = { companyId: call.station.companyId, siteId: call.siteId }
    tools.audit({ recordType: 'HelpCall', recordId: callId, ...scope, before: { note: historyWords(call.perPerson, call.note), ...(department === null ? {} : { place: call.place }), ...requestOf(call) }, after: { ...change, ...(body.note === undefined ? {} : { note: historyWords(call.perPerson, body.note) }) } })
    tools.emit({ type: 'help_call.changed', subject: callId, ...scope, payload: { callId, stationId: call.stationId, lineId: call.lineId, change: 'DETAILS', outcomeRecordType: null } })
    return { call: await callForReceipt(tx, (await readCall(tx, callId))!, context, now) }
  })
  return { ...(await callAfter(caller, context, result)), replayed }
}

/**
 * A step of a call inside a command (the station's own close, or a responder's step): the row locked, the version, the
 * rule, the change, its audit row and event. `takerId`: who took it (null where nobody is named).
 */
export async function stepInCommand(
  tools: CommandTools,
  callId: string,
  step: CallStep,
  input: { readonly expectedVersion?: number | undefined; /** A person hurt: when the end was said, and the last press its screen knew. */ readonly said?: EndSaid | undefined; readonly at: Date; readonly takerId: string | null; readonly actor: 'RESPONDER' | 'STATION'; readonly resolutionCode?: string | undefined; readonly resolutionNote?: string | undefined; readonly reason?: string | undefined },
): Promise<CallRow> {
  const { tx, now, context } = tools
  const call = (await lockCall(tx, callId))!
  const state = { status: call.status as CallStatus, sentAt: call.sentAt, seenAt: call.seenAt, onTheWayAt: call.onTheWayAt }
  const refusal = stepRefusal(state, step)
  if (refusal) refuse(refusal)
  if (call.perPerson && (step === 'SOLVED' || step === 'CANCELLED') && calledAgainSince(call, input.said ?? {})) refuse(CALL_REFUSALS.CALLED_AGAIN)
  if (input.expectedVersion !== undefined && input.expectedVersion !== call.version) throw new StaleVersionError('HelpCall', call.id, call.version, input.expectedVersion)
  const change = stepChange(state, step, { at: afterComers(call, input.at), takerId: input.takerId, actor: input.actor, resolutionCode: resolutionKept(call.perPerson, input.resolutionCode), resolutionNote: input.resolutionNote ?? null })
  // A person hurt: the first who came is written to the call's own times when it closes (./comers.ts).
  const ends = change.solvedAt ?? change.cancelledAt ?? null
  const first = call.perPerson && ends && call.onTheWayAt === null ? call.comers[0] : undefined
  // Why such a call was taken back is said nowhere else once the history does not keep it: it joins the call's own words.
  const why = call.perPerson && input.reason ? { note: [call.note, input.reason].filter(Boolean).join(' · ').slice(0, CALL_LIMITS.note) } : {}
  await tx.helpCall.update({ where: { id: callId }, data: { ...change, ...why, ...(first ? { onTheWayAt: first.comingAt, onTheWayById: first.personId } : {}), version: { increment: 1 }, updatedAt: now }, select: { id: true } })
  if (ends) await closeComers(tx, call, ends, now)
  const scope = { companyId: call.station.companyId, siteId: call.siteId }
  const shown = (value: unknown) => (value instanceof Date ? toUtcIso(value) : value)
  tools.audit({
    recordType: 'HelpCall',
    recordId: callId,
    ...scope,
    before: { status: call.status },
    // A person hurt: that words were written, never which (the call keeps them for who may read them, and for their term); nor that who closed
    // it is the person who called.
    after: Object.fromEntries(Object.entries({ ...change, ...(change.resolutionNote ? { resolutionNote: historyWords(call.perPerson, change.resolutionNote) } : {}), actor: input.actor }).filter(([, value]) => !(call.perPerson && call.workerId !== null && value === call.workerId)).map(([field, value]) => [field, shown(value)])),
    ...(input.reason ? { reason: historyWords(call.perPerson, input.reason)! } : {}),
  })
  tools.emit({
    type: 'help_call.answered',
    subject: callId,
    ...scope,
    payload: { callId, typeId: call.typeId, kind: call.type.kind as CallKind, stationId: call.stationId, lineId: call.lineId, step, status: change.status, actor: input.actor, by: context.audience === 'floor' ? 'FLOOR' : 'OFFICE' },
  })
  // MES-148: a solved or cancelled call ends the station's waiting it booked.
  if (ends) await endWaitingInCommand(tools, { tenantId: (context as { readonly tenantId: string }).tenantId, callId, at: ends })
  return (await readCall(tx, callId))!
}

/** POST /production/calls/station/:callId/solve | cancel: the station closes its own call. */
export async function closeAtStation(caller: CommandCaller, callId: string, step: 'SOLVED' | 'CANCELLED', body: { readonly version?: number | undefined; readonly occurredAt?: string | undefined; readonly sawPressAt?: string | undefined }, key?: string, saidAt: Date | null = null) {
  const context = floorOf(caller)
  const known = await stationsCall(caller, context, callId)
  const early = stepRefusal({ status: known.status as CallStatus, sentAt: known.sentAt, seenAt: known.seenAt, onTheWayAt: known.onTheWayAt }, step)
  if (early) refuse(early)
  // owr-s5-15: the locked basket's ask is answered by the team leader only (the answer gives the basket); the asker may still cancel it.
  if (step === 'SOLVED' && isAccessAskCode(known.type.code)) refuse(ACCESS_REFUSALS.LEADER_ONLY)
  const occurredAt = body.occurredAt ? parseInstant(body.occurredAt) : null
  const { result, replayed } = await command(caller, { name: step === 'SOLVED' ? 'production.solveCallAtStation' : 'production.cancelCallAtStation', idempotencyKey: key, input: { callId, ...body }, ...(occurredAt ? { deviceTime: occurredAt } : {}) }, async (tools) => {
    const named = await namedWorker(tools.tx, known.siteId, context.actorId)
    const after = await stepInCommand(tools, callId, step, { expectedVersion: body.version, said: { at: saidAt, sawPressAt: body.sawPressAt ? parseInstant(body.sawPressAt) : null }, at: sentAtOf(saidAt ?? occurredAt, tools.now), takerId: named?.workerId ?? null, actor: 'STATION' })
    return { call: await callForReceipt(tools.tx, after, context, tools.now) }
  })
  return { ...(await callAfter(caller, context, result)), replayed }
}

