import { holds } from '@nexus/factory-domain/core/permissions'
import { businessDate, toUtcIso } from '@nexus/factory-domain/core/time'
import { closerOf, type CallCloser } from '@nexus/factory-domain/production/calls/closed'
import { hearersOf, type FloorEar, type Heard, type HeardAt, type HeardCall } from '@nexus/factory-domain/production/calls/hearers'
import { isPerPersonCode, maybeShown, placeOfStation, toldPlaceOf, type ToldPlace } from '@nexus/factory-domain/production/calls/place'
import { comingSince, hereSince, isOldCall } from '@nexus/factory-domain/production/calls/ring'
import { OPEN_CALL_STATUSES, type CallKind, type CallMove, type CallStatus } from '@nexus/factory-domain/production/calls/rules'
import { floorGroupOf, minutesOpen, type FloorCallGroup } from '@nexus/factory-domain/production/baskets/signals'
import { PRODUCTION_CALLS_ANSWER } from '@nexus/factory-domain/production/calls/permissions'
import { isUnanswered, type RangFacts } from '@nexus/factory-domain/production/calls/phone-ring'
import type { CommandCaller } from '../../../core/command'
import { actorOf } from '../../../core/context'
import { basketNameOfCode } from '../baskets/name'
import { basketScopesOf, basketTeamOf } from '../baskets/store'
import { systemView } from '../scans/access'
import { scanSubjectFor } from '../settings/subject'
import { siteTimeZone } from '../scans/store'
import { withLeft } from './left'
import { floorOf, mayCall } from './access'
import { designerHeard } from './designer-asks'
import { placeReaderOf } from './place-words'
import { siteNumberOf } from './emergency'
import { ringingPhones } from './phone-ring/phones'
import { rangFor } from './phone-ring/rang'
import { CALL_COLUMNS, codeWordsOf, placeLocalesOf, readCall, statusOf, wordsOf, type CallRow, type Reader, readsHealth } from './store'

/**
 * Who hears an open help call now (the rule: factory-domain calls/hearers), read from the site's people:
 *
 *   heardOf(db, siteId, calls, now)      for each call the people of the floor whose screen shows it, and who of them is signed in
 *   callsForMe(caller)                   GET /production/calls/for-me: the open calls the person signed in here hears, a person hurt first,
 *                                        then the longest waiting; and those they said they come to, until they are solved
 *   heardWords(caller, call)             what the caller of a call may read of it: who has it (a name only where the site names workers),
 *                                        that nobody on the floor has it now, or that it is on the Design desk
 *
 * Read in the tenant's system view: the floor's own login reads no roles of other people. Nothing of it goes back but the names above. A
 * person is "there" while a session of theirs is open on a device, or while their own phone rings for them in this shift
 * (./ring/phones.ts); nothing about them is kept.
 */

const OPEN = [...OPEN_CALL_STATUSES]
/** The most open calls of a site one screen reads: a person hurt comes first, so none of those is ever cut off. */
const CALLS_MAX = 200

/**
 * The site's first aiders in force today who sign in on its floor (Safety › the organisation: a person of the company, for this site or for all
 * of it). A call for a person hurt is theirs whatever their role answers: they read it, and say that they come and that it is solved.
 */
async function firstAidersOf(db: Reader, siteId: string, day: Date): Promise<{ readonly id: string; readonly employeeId: string | null }[]> {
  const employeeIds = await firstAiderEmployeesOf(db, siteId, day)
  return employeeIds.length === 0 ? [] : db.worker.findMany({ where: { siteId, status: 'ACTIVE', employeeId: { in: employeeIds } }, orderBy: { id: 'asc' }, select: { id: true, employeeId: true } })
}

async function firstAiderEmployeesOf(db: Reader, siteId: string, day: Date): Promise<string[]> {
  const site = await db.site.findUnique({ where: { id: siteId }, select: { companyId: true } })
  if (!site) return []
  const named = await db.safetyAppointment.findMany({
    where: { companyId: site.companyId, role: 'FIRST_AID', employeeId: { not: null }, fromDate: { lte: day }, AND: [{ OR: [{ siteId }, { siteId: null }] }, { OR: [{ untilDate: null }, { untilDate: { gte: day } }] }] },
    select: { employeeId: true },
  })
  return [...new Set(named.flatMap((row) => row.employeeId ?? []))]
}

/** The accounts of the first aiders in force at the site who work in the office: their bell rings for a person hurt. */
export async function firstAiderUsersOf(db: Reader, siteId: string, now: Date): Promise<string[]> {
  const employeeIds = await firstAiderEmployeesOf(db, siteId, await dayAt(db, siteId, now))
  if (employeeIds.length === 0) return []
  return (await db.employee.findMany({ where: { id: { in: employeeIds }, status: 'ACTIVE', userId: { not: null } }, select: { userId: true } })).flatMap((row) => row.userId ?? [])
}

const dayAt = async (db: Reader, siteId: string, now: Date): Promise<Date> => new Date(`${businessDate(now, await siteTimeZone(db, siteId))}T00:00:00.000Z`)

/** May this person of the floor answer this call as a first aider: it is for a person hurt at their site, not their own, and never to cancel it. */
export async function answersAsFirstAider(caller: CommandCaller, call: Pick<CallRow, 'siteId' | 'perPerson' | 'workerId'>, step: CallMove): Promise<boolean> {
  const context = caller.factoryContext
  if (context?.audience !== 'floor' || context.siteId !== call.siteId || !call.perPerson || step === 'CANCELLED' || call.workerId === context.actorId) return false
  return systemView(caller).withClient(async (db: Reader) => (await firstAidersOf(db, call.siteId, await dayAt(db, call.siteId, new Date()))).some((worker) => worker.id === context.actorId))
}

/** The same for a step that names its call by the id (a device's queue). */
export async function answersThisAsFirstAider(caller: CommandCaller, callId: string, step: CallMove): Promise<boolean> {
  const call = await caller.withClient((db) => readCall(db, callId))
  return call !== null && answersAsFirstAider(caller, call, step)
}

/** Who closed this call for a person hurt, as its caller reads it: a role (factory-domain calls/closed). */
export async function closerOfCall(caller: CommandCaller, call: Pick<CallRow, 'siteId' | 'workerId' | 'solvedById' | 'cancelledById'>): Promise<CallCloser> {
  const closedById = call.solvedById ?? call.cancelledById
  return systemView(caller).withClient(async (db: Reader) => {
    const worker = closedById ? await db.worker.findUnique({ where: { id: closedById }, select: { roles: { where: { siteId: call.siteId, endedAt: null }, select: { role: { select: { permissions: true } } } } } }) : null
    const firstAider = worker !== null && (await firstAidersOf(db, call.siteId, await dayAt(db, call.siteId, new Date()))).some((aider) => aider.id === closedById)
    return closerOf({ callerId: call.workerId, closedById }, { worker: worker !== null, firstAider, leader: worker?.roles.some(({ role }) => role.permissions.includes('floor.lead')) ?? false })
  })
}

/** The people of the site who may answer calls, and its first aiders, with their teams today and whether they are signed in now. */
async function earsOf(db: Reader, siteId: string, day: Date, now: Date): Promise<FloorEar[]> {
  const roles = await db.workerRole.findMany({
    where: { siteId, endedAt: null, role: { audience: 'FLOOR', permissions: { has: PRODUCTION_CALLS_ANSWER } }, worker: { siteId, status: 'ACTIVE' } },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    select: { workerId: true, worker: { select: { employeeId: true } }, role: { select: { permissions: true } } },
  })
  const people = new Map<string, { employeeId: string | null; permissions: Set<string> }>()
  for (const row of roles) {
    const person = people.get(row.workerId) ?? { employeeId: row.worker.employeeId, permissions: new Set<string>() }
    for (const permission of row.role.permissions) person.permissions.add(permission)
    people.set(row.workerId, person)
  }
  const answering = new Set(people.keys())
  const aiders = await firstAidersOf(db, siteId, day)
  for (const aider of aiders) if (!people.has(aider.id)) people.set(aider.id, { employeeId: aider.employeeId, permissions: new Set() })
  if (people.size === 0) return []
  const employeeIds = [...people.values()].flatMap((person) => (person.employeeId ? [person.employeeId] : []))
  const members = employeeIds.length === 0
    ? []
    : await db.teamMember.findMany({ where: { siteId, employeeId: { in: employeeIds }, since: { lte: day }, OR: [{ until: null }, { until: { gte: day } }], team: { status: 'ACTIVE' } }, select: { employeeId: true, teamId: true, isLead: true } })
  const live = new Set((await db.floorSession.findMany({ where: { siteId, workerId: { in: [...people.keys()] }, endedAt: null, endsAt: { gt: now }, idleExpiresAt: { gt: now } }, select: { workerId: true } })).map((row) => row.workerId))
  const ringing = new Set((await ringingPhones(db, siteId, now, [...people.keys()])).map((phone) => phone.workerId))
  return [...people].map(([workerId, person]) => {
    const own = members.filter((member) => member.employeeId === person.employeeId)
    return {
      workerId,
      answers: answering.has(workerId),
      firstAider: aiders.some((aider) => aider.id === workerId),
      on: live.has(workerId),
      rings: ringing.has(workerId),
      leader: person.permissions.has('floor.lead'),
      inspector: person.permissions.has('quality.inspections.record'),
      technician: person.permissions.has('plant.jobs.work'),
      teamIds: own.map((member) => member.teamId),
      leads: own.filter((member) => member.isLead).map((member) => member.teamId),
    }
  })
}

/** The people of the site who can be called at all: whose role answers calls, and the first aiders in force today. */
export async function calledPeople(db: Reader, siteId: string, now: Date): Promise<string[]> {
  return (await earsOf(db, siteId, await dayAt(db, siteId, now), now)).map((ear) => ear.workerId)
}

type HeardRow = Pick<CallRow, 'id' | 'workerId' | 'deviceId' | 'lineId' | 'askTo' | 'escalatedAt'> & { readonly type: Pick<CallRow['type'], 'code' | 'kind' | 'responderTeamId'>; readonly bundle: { readonly id: string } | null; } & Pick<CallRow, 'sentAt' | 'createdAt' | 'pressedAgainAt' | 'comers'>

/** Who hears a call, and whose own phone rings for it besides those who have it on a screen. */
export type HeardNow = Heard & { readonly ringing: readonly string[] }

/** Who hears each of these open calls of the site. */
export async function heardOf(db: Reader, siteId: string, calls: readonly HeardRow[], now: Date): Promise<Map<string, HeardNow>> {
  if (calls.length === 0) return new Map()
  const day = await dayAt(db, siteId, now)
  const ears = await earsOf(db, siteId, day, now)
  // Whose call it is, for their team: the person it names; it names nobody: the one whose own phone sent it.
  const phones = new Map(
    (await db.device.findMany({ where: { id: { in: [...new Set(calls.flatMap((call) => (call.workerId === null && call.deviceId ? [call.deviceId] : [])))] }, personalWorkerId: { not: null } }, select: { id: true, personalWorkerId: true } })).map((device) => [device.id, device.personalWorkerId]),
  )
  const callerOf = (call: HeardRow): string | null => call.workerId ?? (call.deviceId ? (phones.get(call.deviceId) ?? null) : null)
  const callerIds = [...new Set(calls.flatMap((call) => callerOf(call) ?? []))]
  const callers = callerIds.length === 0 ? [] : await db.worker.findMany({ where: { id: { in: callerIds } }, select: { id: true, employeeId: true } })
  const memberRows = callers.length === 0
    ? []
    : await db.teamMember.findMany({ where: { employeeId: { in: callers.flatMap((worker) => (worker.employeeId ? [worker.employeeId] : [])) }, since: { lte: day }, OR: [{ until: null }, { until: { gte: day } }] }, orderBy: [{ since: 'desc' }, { id: 'asc' }], select: { employeeId: true, teamId: true } })
  const teamOfCaller = (callerId: string | null): string | null => {
    const employeeId = callers.find((worker) => worker.id === callerId)?.employeeId
    return employeeId ? (memberRows.find((row) => row.employeeId === employeeId)?.teamId ?? null) : null
  }
  const lineIds = [...new Set(calls.flatMap((call) => call.lineId ?? []))]
  const lineTeams = lineIds.length === 0 ? [] : await db.team.findMany({ where: { siteId, lineId: { in: lineIds }, status: 'ACTIVE' }, select: { id: true, lineId: true } })
  const bundleIds = [...new Set(calls.flatMap((call) => call.bundle?.id ?? []))]
  const bundles = bundleIds.length === 0 ? [] : await db.bundle.findMany({ where: { id: { in: bundleIds } }, select: { id: true, workOrderSizeId: true } })
  const scopes = await basketScopesOf(db, bundles)
  const cells = new Set((bundles.length === 0 ? [] : await db.workOrderSize.findMany({ where: { id: { in: bundles.map((bundle) => bundle.workOrderSizeId) }, salesOrderLineId: { not: null } }, select: { id: true } })).map((cell) => cell.id))
  const ordered = new Set(bundles.filter((bundle) => cells.has(bundle.workOrderSizeId)).map((bundle) => bundle.id))
  return new Map(
    calls.map((call) => {
      const callerId = callerOf(call)
      const facts: HeardCall = {
        code: call.type.code,
        kind: call.type.kind as CallKind,
        chosen: call.askTo,
        onOrder: call.bundle !== null && ordered.has(call.bundle.id),
        callerId,
        responderTeamId: call.type.responderTeamId,
        callerTeamId: teamOfCaller(callerId),
        basketTeamId: call.bundle ? basketTeamOf(scopes.get(call.bundle.id)?.teams ?? [], call.bundle.id) : null,
        placeTeamIds: lineTeams.filter((team) => team.lineId === call.lineId).map((team) => team.id),
        escalated: call.escalatedAt !== null,
        unanswered: isPerPersonCode(call.type.code) && isUnanswered(call, now),
      }
      const heard = hearersOf(facts, ears)
      return [call.id, { ...heard, ringing: heard.workerIds.filter((id) => !heard.now.includes(id) && ears.some((ear) => ear.workerId === id && ear.rings)) }] as const
    }),
  )
}

export interface CallForMe {
  readonly id: string
  readonly status: CallStatus
  readonly type: { readonly code: string; readonly kind: CallKind } & ReturnType<typeof wordsOf>
  /** PROBLEM or ASK of a basket's page; null: a call for help. */
  readonly group: FloorCallGroup | null
  /** A person is hurt. */
  readonly hurt: boolean
  /** `maybe`: where who called is since, a line of its own under the place. */
  readonly place: { readonly told: ToldPlace; readonly name: string | null; readonly maybe: string | null }
  readonly basket: { readonly id: string; readonly code: string; readonly name: string } | null
  readonly note: string | null
  /** Who calls, where the site names workers. */
  readonly by: string | null
  /** A person hurt whose call names nobody: the device it came from, so they can be found. */
  readonly device: string | null
  readonly sentAt: string
  readonly minutes: number
  /** Nobody came in its minutes. */
  readonly escalated: boolean
  /** The person signed in here said that they come. */
  readonly mine: boolean
  /** A person hurt: the reader is there; who else comes; how often it was rung again. */
  readonly here: boolean
  readonly comers: { readonly name: string | null; readonly office: boolean; readonly minutes: number; readonly here: boolean }[]
  readonly rung: number
  /** When they pressed last. */
  readonly pressedAt: string | null
  /** The reader said "I am here", and the person called again since: they say it anew. */
  readonly again: boolean
  /** Who called said that it is the same person, who is in another place now (./same.ts): where the reader was coming to. */
  readonly before: string | null
  /** The reader was on the way, and somebody else closed it a moment ago: who (a role). */
  readonly closed: CallCloser | null
  /** A person hurt: the number to call at the site of the call. Null: another kind of call. */
  readonly emergency: string | null
}

/** Who was on the way reads this long that the call was closed, so they know why its card is gone and may still go and look. */
const CLOSED_TO_COMERS_MS = 5 * 60_000

/** The calls for a person hurt that this person was coming to and that somebody else closed a moment ago. */
const closedOnTheWay = (db: Reader, siteId: string, personId: string, now: Date): Promise<CallRow[]> =>
  db.helpCall.findMany({
    where: {
      siteId,
      perPerson: true,
      status: { in: ['SOLVED', 'CANCELLED'] },
      // One the system closed gave way to a new call: that one is on the screen.
      lapsedAt: null,
      comers: { some: { personId, ended: 'CLOSED', endedAt: { gte: new Date(now.getTime() - CLOSED_TO_COMERS_MS) } } },
      AND: [{ OR: [{ solvedById: null }, { solvedById: { not: personId } }] }, { OR: [{ cancelledById: null }, { cancelledById: { not: personId } }] }],
    },
    orderBy: [{ sentAt: 'asc' }, { id: 'asc' }],
    take: 5,
    select: CALL_COLUMNS,
  })

/** GET /production/calls/for-me. */
export async function callsForMe(caller: CommandCaller): Promise<{ readonly calls: CallForMe[] }> {
  const context = floorOf(caller)
  const now = new Date()
  // Whose role answers no call can only be a first aider: they read the calls for a person hurt, and mostly there is none.
  const answers = holds(actorOf(context), PRODUCTION_CALLS_ANSWER)
  const found = await caller.withClient((db) => db.helpCall.findMany({ where: { siteId: context.siteId, teamId: null, status: { in: OPEN }, ...(answers ? {} : { perPerson: true }) }, orderBy: [{ perPerson: 'desc' }, { sentAt: 'asc' }, { id: 'asc' }], take: CALLS_MAX, select: CALL_COLUMNS }))
  const rows = await caller.withClient((db: Reader) => withLeft<CallRow>(db, found, now))
  const closed = await caller.withClient((db) => closedOnTheWay(db, context.siteId, context.actorId, now))
  if (rows.length === 0 && closed.length === 0) return { calls: [] }
  return systemView(caller).withClient(async (db: Reader) => {
    if (!answers && !(await firstAidersOf(db, context.siteId, await dayAt(db, context.siteId, now))).some((worker) => worker.id === context.actorId)) return { calls: [] }
    const heard = await heardOf(db, context.siteId, rows, now)
    const comes = (row: CallRow) => (row.perPerson ? row.comers.some((comer) => comer.personId === context.actorId) : row.status === 'ON_THE_WAY' && row.onTheWayById === context.actorId)
    const hears = (row: CallRow) => heard.get(row.id)?.workerIds.includes(context.actorId) ?? false
    // A person hurt stays with everybody who hears it until it is solved, whoever comes; every other call is with the one who took it.
    const open = rows.filter((row) => (!answers || row.perPerson || mayCall(context, PRODUCTION_CALLS_ANSWER, row)) && (row.perPerson ? comes(row) || hears(row) : row.status === 'ON_THE_WAY' ? comes(row) : hears(row)))
    // An open call for a person hurt stands before one that is over, and both before one of long ago that nobody closed: nothing hides the call of now.
    const old = (row: CallRow) => row.perPerson && isOldCall(row, row.comers, now)
    const mine = [...open.filter((row) => row.perPerson && !old(row)), ...closed, ...open.filter(old), ...open.filter((row) => !row.perPerson)]
    if (mine.length === 0) return { calls: [] }
    const words = await codeWordsOf(db, mine.map((row) => row.type.code))
    // The place in the language of who goes there.
    const readPlace = await placeReaderOf(db, context, mine.map((row) => ({ place: row.place ?? row.callerPlace, companyId: row.station.companyId })), await placeLocalesOf(db, mine.map((row) => row.station.companyId)))
    const names = (await scanSubjectFor(db, context.siteId)) === 'WORKER' ? await namesOf(db, mine.flatMap((row) => [...(row.workerId ? [row.workerId] : []), ...row.comers.map((comer) => comer.personId)])) : new Map<string, string>()
    const floorIds = new Set((await db.worker.findMany({ where: { id: { in: mine.flatMap((row) => row.comers.map((comer) => comer.personId)) } }, select: { id: true } })).map((worker) => worker.id))
    const alone = mine.flatMap((row) => (row.perPerson && row.deviceId ? [row.deviceId] : []))
    const devices = new Map((alone.length === 0 ? [] : await db.device.findMany({ where: { id: { in: alone } }, select: { id: true, name: true } })).map((device) => [device.id, device.name]))
    const left = await db.helpCall.findMany({
      where: { siteId: context.siteId, outcomeRecordType: 'HelpCall', outcomeRecordId: { in: mine.filter((row) => row.perPerson).map((row) => row.id) }, comers: { some: { personId: context.actorId, ended: 'CLOSED' } } },
      select: { outcomeRecordId: true, standsElsewhere: true, place: true, station: { select: { code: true, name: true, companyId: true } } },
    })
    // Where they were then, when it is not where they are now.
    const readLeft = await placeReaderOf(db, context, left.map((row) => ({ place: row.place, companyId: row.station.companyId })), await placeLocalesOf(db, left.map((row) => row.station.companyId)))
    const wordsOfPlace = (row: { readonly standsElsewhere: boolean; readonly place: string | null; readonly station: { readonly code: string; readonly name: string; readonly companyId: string } }, read: typeof readLeft) =>
      row.standsElsewhere ? (row.place === null ? null : read({ place: row.place, companyId: row.station.companyId }).place) : placeOfStation(row.station)
    const nowAt = new Map(mine.map((row) => [row.id, wordsOfPlace(row, readPlace)]))
    const before = new Map(left.flatMap((row) => {
      const [then, now] = [wordsOfPlace(row, readLeft), nowAt.get(row.outcomeRecordId!) ?? null]
      return then !== null && now !== null && then !== now ? [[row.outcomeRecordId!, then] as const] : []
    }))
    const closers = new Map(await Promise.all(closed.map(async (row) => [row.id, await closerOfCall(caller, row)] as const)))
    // A restricted order's basket is named to team leaders only: anybody else reads that a basket is meant, and asks the person.
    const bundleIds = holds(actorOf(context), 'floor.lead') ? [] : mine.flatMap((row) => row.bundle?.id ?? [])
    const scopes = await basketScopesOf(db, bundleIds.length === 0 ? [] : await db.bundle.findMany({ where: { id: { in: bundleIds } }, select: { id: true, workOrderSizeId: true } }))
    const emergency = mine.some((row) => isPerPersonCode(row.type.code)) ? await siteNumberOf(db, context.siteId) : null
    return {
      calls: mine.map((row) => {
        const basket = row.bundle && !scopes.get(row.bundle.id)?.restricted ? { id: row.bundle.id, code: row.bundle.code, name: basketNameOfCode(row.bundle.code) } : null
        const said = readPlace({ place: row.place, companyId: row.station.companyId })
        const caller = row.callerPlace === null ? null : readPlace({ place: row.callerPlace, companyId: row.station.companyId }).place
        const place = toldPlaceOf({ standsElsewhere: row.standsElsewhere, place: row.place, stationCode: row.station.code, basket: basket?.name ?? null, team: null }, said.locale)
        return {
          id: row.id,
          status: statusOf(row),
          type: { code: row.type.code, kind: row.type.kind as CallKind, ...wordsOf(row.type.code, words) },
          group: floorGroupOf(row.type.code),
          hurt: isPerPersonCode(row.type.code),
          place: { told: place.told, name: place.told === 'STATION' ? placeOfStation(row.station) : place.told === 'NEAR' ? said.place : null, maybe: maybeShown(caller, said.locale) },
          basket,
          // Closed a moment ago for who was coming: its words and the name are for safety from now on.
          note: readsHealth(context, row) ? row.note : null,
          by: row.workerId && readsHealth(context, row) ? (names.get(row.workerId) ?? null) : null,
          device: row.perPerson && row.deviceId && readsHealth(context, row) && !(row.workerId && names.has(row.workerId)) ? (devices.get(row.deviceId) ?? null) : null,
          sentAt: toUtcIso(row.sentAt),
          minutes: minutesOpen(row.sentAt, now),
          escalated: row.escalatedAt !== null,
          mine: comes(row),
          here: row.comers.some((comer) => comer.personId === context.actorId && hereSince(row, comer) !== null),
          again: row.comers.some((comer) => comer.personId === context.actorId && comer.hereAt !== null && hereSince(row, comer) === null),
          before: before.get(row.id) ?? null,
          comers: row.comers
            .filter((comer) => comer.personId !== context.actorId)
            .map((comer) => ({ name: names.get(comer.personId) ?? null, office: !floorIds.has(comer.personId), minutes: minutesOpen(comingSince(row, row.comers, comer), now), here: hereSince(row, comer) !== null })),
          rung: row.rungCount,
          pressedAt: row.perPerson ? toUtcIso(row.pressedAgainAt ?? row.sentAt) : null,
          closed: closers.get(row.id) ?? null,
          emergency: isPerPersonCode(row.type.code) ? emergency : null,
        }
      }),
    }
  })
}

const namesOf = async (db: Reader, ids: readonly string[]): Promise<Map<string, string>> =>
  new Map((ids.length === 0 ? [] : await db.worker.findMany({ where: { id: { in: [...new Set(ids)] } }, select: { id: true, displayName: true } })).map((worker) => [worker.id, worker.displayName]))

/** What the caller reads of who has their call. */
export interface HeardWords {
  readonly at: HeardAt
  /** Somebody of the floor who is signed in now has it on their screen. (That it was sent to a phone in a pocket is `phones`.) */
  readonly now: boolean
  /** Whom it went to, by name where the site names workers (else none): who has it on a screen first, then whose phone rings; and how many more. */
  readonly names: string[]
  readonly more: number
  /** What its alarm did on the phones; absent: it did not ring (it is of a kind that waits on the screen, or no phone here can ring yet). */
  readonly phones?: RangFacts
}

const NAMES_MAX = 3

/**
 * Who has an open call now, for its caller. Never in the way of the call: when it cannot be read it is null, and the screen says only that the
 * call went out.
 */
export async function heardWords(caller: CommandCaller, call: Pick<CallRow, 'siteId' | 'status'> & HeardRow): Promise<HeardWords | null> {
  if (!(OPEN as readonly string[]).includes(call.status)) return null
  try {
    return await systemView(caller).withClient(async (db: Reader) => {
      const heard = (await heardOf(db, call.siteId, [call], new Date())).get(call.id)!
      // A question to the designer: by name to who is on the order, else it is at the office (./designer-asks.ts).
      if (heard.at === 'DESIGN_DESK') return designerHeard(db, call.bundle?.id ?? null, new Date())
      const to = [...new Set([...heard.now, ...heard.ringing])]
      const named = to.length > 0 && (await scanSubjectFor(db, call.siteId)) === 'WORKER' ? await namesOf(db, to.slice(0, NAMES_MAX)) : new Map<string, string>()
      const names = to.slice(0, NAMES_MAX).flatMap((id) => named.get(id) ?? [])
      const phones = await rangFor(db, call.siteId, call.id)
      return { at: heard.at, now: heard.now.length > 0, names, more: names.length === 0 ? 0 : to.length - names.length, ...(phones ? { phones } : {}) }
    })
  } catch {
    return null
  }
}

/** The same of a call by its id (a basket's page). */
export async function heardOfCall(caller: CommandCaller, callId: string): Promise<HeardWords | null> {
  const call = await caller.withClient((db) => readCall(db, callId)).catch(() => null)
  return call ? heardWords(caller, call) : null
}

/** Is anybody of the floor signed in who has this call? (the office's bell of an ask: ./notices.ts.) */
export const heardNow = async (db: Reader, siteId: string, call: HeardRow, now: Date): Promise<boolean> => {
  const heard = (await heardOf(db, siteId, [call], now)).get(call.id)!
  return heard.at !== 'FLOOR' || heard.now.length > 0
}
