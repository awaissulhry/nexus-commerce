import type { FactoryClient, Prisma } from '@nexus/factory-db'
import { toUtcIso } from '@nexus/factory-domain/core/time'
import { decimalText } from '@nexus/factory-domain/product/units/units'
import { isPerPersonCode, placeLocaleOf, placeOfStation, placeShown, stationShown, type PlaceLocale } from '@nexus/factory-domain/production/calls/place'
import { comingSince, hereSince, hurtStatus, isOldCall, lifeOf, RING_EVERY_MINUTES } from '@nexus/factory-domain/production/calls/ring'
import { callTimes, isOpenCall, secondsOpen, typeOrder, type CallKind, type CallStatus } from '@nexus/factory-domain/production/calls/rules'
import type { CommandCaller, CommandTx } from '../../../core/command'
import { basketNameOfCode } from '../baskets/name'
import { actorOf } from '../../../core/context'
import { opensHealthOfCall, readsHealthOfCall } from '../../safety/incidents/call-health'
import { withLeft } from './left'
import type { CallContext } from './access'
import { siteNumberOf } from './emergency'
import { noPhoneHas } from './phone-ring/unheard'
import { placeReaderOf } from './place-words'
import type { HeardWords } from './heard'

/**
 * Reading help calls and their types (B-W2b-35), for the office and the floor alike (each reads in its own scope: the
 * floor only its site's rows). A type's words, icon and colour are its code's in the HELP_CALL reason list; its responder
 * group is a team of the site (people.prisma), or the site's team leaders (the leads of the teams of the call's line, else
 * of the site) when it names none.
 *
 * People: a list names nobody but office users (who answered, in the office); the caller and a floor worker who answered
 * are named only inside one call (the floor's card, the office's record), and the caller only where the site's floor
 * records name workers (HelpCall.workerId is set only there). Response times are the call's, never a person's.
 */

export type Reader = FactoryClient | CommandTx

export const CALL_COLUMNS = {
  id: true,
  siteId: true,
  typeId: true,
  stationId: true,
  lineId: true,
  workerId: true,
  workOrderId: true,
  bundleId: true,
  note: true,
  // Where its sender stands, when not at the station (factory-domain calls/place); whose call it is.
  standsElsewhere: true,
  place: true,
  callerPlace: true,
  perPerson: true,
  reasonCode: true,
  requestedQuantity: true,
  status: true,
  sentAt: true,
  createdAt: true,
  seenAt: true,
  seenById: true,
  onTheWayAt: true,
  onTheWayById: true,
  solvedAt: true,
  solvedById: true,
  resolutionCode: true,
  resolutionNote: true,
  cancelledAt: true,
  cancelledById: true,
  escalatedAt: true,
  // A person hurt (factory-domain calls/ring): pressed again, rung again, closed because nobody had; and who comes now (./comers.ts).
  pressedAgainAt: true,
  rungAt: true,
  rungCount: true,
  lapsedAt: true,
  // Erased after its term (platform/privacy/retention/rules/hurt-calls).
  healthErasedAt: true,
  comers: { where: { endedAt: null }, orderBy: { comingAt: 'asc' }, select: { personId: true, comingAt: true, hereAt: true } },
  // owb-fl3: where on the basket picture the problem is (0–8; HelpCall.spot, owb-fl0); never in a list's answer.
  spot: true,
  outcomeRecordType: true,
  outcomeRecordId: true,
  // owr-s5-15: whom the worker asked (the one picked in the Ask window; null: by the type's code).
  askTo: true,
  deviceId: true,
  clientEventId: true,
  version: true,
  type: { select: { id: true, companyId: true, code: true, kind: true, responderTeamId: true, offStandardCodeId: true, active: true } },
  station: { select: { id: true, companyId: true, code: true, name: true } },
  line: { select: { id: true, code: true, name: true } },
  // B-PR-04a: the work order's one customer, for the brand wall (access.ts mayCall); never in an answer.
  workOrder: { select: { id: true, number: true, partyId: true } },
  bundle: { select: { id: true, code: true } },
} as const satisfies Prisma.HelpCallSelect
export type CallRow = Prisma.HelpCallGetPayload<{ select: typeof CALL_COLUMNS }> & { /** ./left.ts. */ readonly leftAt?: Date | null }

/** How the call stands, as every screen says it: for a person hurt who comes is in its rows, not in the status (factory-domain calls/ring). */
export const statusOf = (row: Pick<CallRow, 'perPerson' | 'status' | 'seenAt' | 'comers'>): CallStatus => (row.perPerson ? hurtStatus(row, row.comers) : (row.status as CallStatus))
/** Who is on the way and since when: an open call for a person hurt: the first who comes now. */
export const onTheWayOf = (row: Pick<CallRow, 'perPerson' | 'status' | 'onTheWayAt' | 'onTheWayById' | 'comers'>): { readonly at: Date | null; readonly by: string | null } =>
  row.perPerson && isOpenCall(row.status) ? { at: row.comers[0]?.comingAt ?? null, by: row.comers[0]?.personId ?? null } : { at: row.onTheWayAt, by: row.onTheWayById }

/** The health in a call for a person hurt (its words, its answer, who called): once it is closed only the caller reads it here; the safety people open it through their own door (safety/incidents/call-health). */
export const readsHealth = (context: CallContext, row: Pick<CallRow, 'siteId' | 'station' | 'status' | 'workerId' | 'type'>): boolean =>
  readsHealthOfCall(actorOf(context), { typeCode: row.type.code, status: row.status }, context.audience === 'floor' && row.workerId === context.actorId)

/** A call's company and site, for can(). */
export const scopeOfCall = (row: Pick<CallRow, 'siteId' | 'station'>) => ({ companyId: row.station.companyId, siteId: row.siteId })

export async function readCall(db: Reader, id: string): Promise<CallRow | null> {
  const row: CallRow | null = await db.helpCall.findUnique({ where: { id }, select: CALL_COLUMNS })
  return row && (await withLeft(db, [row]))[0]!
}

/** The call row locked for the command. */
export async function lockCall(tx: CommandTx, id: string): Promise<CallRow | null> {
  const locked = await tx.$queryRaw<{ id: string }[]>`SELECT "id" FROM "HelpCall" WHERE "id" = ${id}::uuid FOR UPDATE`
  return locked.length === 0 ? null : readCall(tx, id)
}

/**
 * The open call of a station, type and basket (one at most: the partial unique indexes). owr-s5-2 step 5a (D5, the Owner's yes;
 * BASE owr-b-8): one open call per station + type + BASKET — two damaged baskets in one department are two problems (P/fplus.js:
 * two red cards); a call about no basket (`bundleId` null: the tablet's Help screen) keeps one per station + type.
 */
export async function openCallOf(db: Reader, stationId: string, typeId: string, bundleId: string | null): Promise<CallRow | null> {
  // About no basket only one really sent from the station: a call that hangs there is somebody else's.
  return db.helpCall.findFirst({ where: { stationId, typeId, bundleId, ...(bundleId === null ? FROM_ITS_STATION : {}), status: { in: ['SENT', 'SEEN', 'ON_THE_WAY'] } }, select: CALL_COLUMNS })
}

// ---- where a call was really sent from ------------------------------------------------------------------------------------

/** The calls whose sender stands at the station the call hangs on: every read "of a station" asks this (factory-domain calls/place). */
export const FROM_ITS_STATION: Prisma.HelpCallWhereInput = { standsElsewhere: false }

/** A list's calls of these stations: those whose sender stands there. */
export const ofStations = (stationIds: readonly string[]): Prisma.HelpCallWhereInput => ({ stationId: { in: [...stationIds] }, ...FROM_ITS_STATION })
/**
 * A list's calls of these lines: those from their stations, and those from no station that went to the line's team leaders (nobody knows the
 * place, so whoever looks at the line finds them, with the place they say).
 */
export const ofLines = (lineIds: readonly string[]): Prisma.HelpCallWhereInput => ({ lineId: { in: [...lineIds] } })

/** The station and the line a call's sender stands at; both null: at no station (the call says the place, or that it is not known). */
export const senderOf = (call: { readonly stationId: string; readonly lineId: string | null; readonly standsElsewhere: boolean }): { readonly stationId: string | null; readonly lineId: string | null } =>
  call.standsElsewhere ? { stationId: null, lineId: null } : { stationId: call.stationId, lineId: call.lineId }

/** The language each company reads its places in. */
export async function placeLocalesOf(db: Reader, companyIds: readonly string[]): Promise<(companyId: string) => PlaceLocale> {
  const ids = [...new Set(companyIds)]
  const rows = ids.length === 0 ? [] : await db.company.findMany({ where: { id: { in: ids } }, select: { id: true, locale: true } })
  return (companyId) => placeLocaleOf(rows.find((row) => row.id === companyId)?.locale)
}

/** The call a device sent under this client event id (a resent queued call is answered once). */
export async function callByClientEvent(db: Reader, deviceId: string, clientEventId: string): Promise<CallRow | null> {
  return db.helpCall.findFirst({ where: { deviceId, clientEventId }, select: CALL_COLUMNS })
}

// ---- sites, stations, devices -------------------------------------------------------------------------------------------

export const SITE = { id: true, companyId: true, code: true, name: true, timezone: true } as const
export type SiteRow = Prisma.SiteGetPayload<{ select: typeof SITE }>

export async function siteOf(db: Reader, siteId: string): Promise<SiteRow | null> {
  return db.site.findUnique({ where: { id: siteId }, select: SITE })
}

export const STATION = { id: true, companyId: true, siteId: true, code: true, name: true, lineId: true, status: true, line: { select: { id: true, code: true, name: true } } } as const
export type StationRow = Prisma.StationGetPayload<{ select: typeof STATION }>

export async function stationOf(db: Reader, stationId: string): Promise<StationRow | null> {
  return db.station.findUnique({ where: { id: stationId }, select: STATION })
}

/** The device's station and line (a LINE or DISPLAY device names a line and no station). */
export async function devicePlaceOf(db: Reader, deviceId: string): Promise<{ readonly stationId: string | null; readonly lineId: string | null }> {
  const device = await db.device.findUnique({ where: { id: deviceId }, select: { stationId: true, lineId: true, station: { select: { lineId: true } } } })
  return { stationId: device?.stationId ?? null, lineId: device?.lineId ?? device?.station?.lineId ?? null }
}

// ── owb-fl3 (S5 server B; `_owb-fl-common.md` settle 2): a phone's "where am I" is its department pick ──
/** Where a call from this device goes: the session's picked station first (a phone), else the device's own station (a tablet). */
export interface CallPlace {
  /** The station a call goes to (null: none, the refusal says what to do). */
  readonly stationId: string | null
  readonly lineId: string | null
  /** The device's own station: a fixed tablet's (the station's waiting books only there). */
  readonly deviceStationId: string | null
  /** The session's department pick (FloorSession.departmentId); null: none. */
  readonly departmentId: string | null
  /**
   * Where they stood in their last session on their own phone, and have not said today (FloorSession.placeToldAt): asked ("Still at Cutting?"),
   * never named as the place of a call. Null: said, or none.
   */
  readonly notSaid: { readonly departmentId: string; readonly stationId: string | null } | null
  /** The device is a PHONE (its words when no station is known). */
  readonly phone: boolean
}

/**
 * The device's current session's department pick (FloorSession.departmentId, .stationId; set by POST /floor/session/department,
 * cleared with the session). Only the session of the worker signed in now counts; none → nulls.
 */
export async function sessionPlaceOf(db: Reader, context: { readonly deviceId: string; readonly actorId: string }): Promise<Pick<CallPlace, 'departmentId' | 'stationId' | 'notSaid' | 'phone'>> {
  const device = await db.device.findUnique({ where: { id: context.deviceId }, select: { mode: true, currentSessionId: true } })
  const phone = device?.mode === 'PHONE'
  const nowhere = { departmentId: null, stationId: null, notSaid: null, phone }
  if (!device?.currentSessionId) return nowhere
  const session = await db.floorSession.findUnique({ where: { id: device.currentSessionId }, select: { workerId: true, endedAt: true, departmentId: true, stationId: true, placeToldAt: true } })
  if (!session || session.workerId !== context.actorId || session.endedAt !== null) return nowhere
  if (session.departmentId !== null && session.placeToldAt === null) return { ...nowhere, notSaid: { departmentId: session.departmentId, stationId: session.stationId } }
  return { departmentId: session.departmentId, stationId: session.stationId, notSaid: null, phone }
}

/** How far a tablet's clock may be off, and a tap before its sign-in was kept, and the sign-in still counts. */
const SIGN_IN_SLACK_MS = 5 * 60_000

/** Was this person signed in on this device at that moment? The name on a call saved with no network is only what the device says. */
export const wasSignedIn = async (db: Reader, who: Parameters<typeof signedInThen>[1]): Promise<boolean> => (await signedInThen(db, who)) !== null

/** The sign-in a person had on a device at a moment (the newest that fits), with the station of the department they picked in it. */
export async function signedInThen(
  db: Reader,
  who: {
    readonly siteId: string
    readonly deviceId: string
    readonly workerId: string
    readonly at: Date
    /** Where they stood is asked: who works on past the end of the shift stands where they stood, until the sign-in is ended. */
    readonly pastShift?: boolean
  },
): Promise<{ readonly stationId: string | null; readonly endedAt: Date | null } | null> {
  const near = await db.floorSession.findMany({
    where: {
      siteId: who.siteId,
      deviceId: who.deviceId,
      workerId: who.workerId,
      startedAt: { lte: new Date(who.at.getTime() + SIGN_IN_SLACK_MS) },
      ...(who.pastShift ? {} : { endsAt: { gte: new Date(who.at.getTime() - SIGN_IN_SLACK_MS) } }),
      OR: [{ endedAt: null }, { endedAt: { gte: new Date(who.at.getTime() - SIGN_IN_SLACK_MS) } }],
    },
    orderBy: { startedAt: 'desc' },
    select: { stationId: true, startedAt: true, endedAt: true },
    take: 5,
  })
  // Two sign-ins a moment apart both fit within the slack of the clocks: the one that holds the moment itself comes first.
  return near.find((session) => session.startedAt <= who.at && (session.endedAt === null || session.endedAt >= who.at)) ?? near[0] ?? null
}

/** The place a call of this device goes to: `session.stationId ?? the device's station` (fixed tablets unchanged). */
export async function callPlaceOf(db: Reader, context: { readonly deviceId: string; readonly actorId: string }): Promise<CallPlace> {
  const device = await devicePlaceOf(db, context.deviceId)
  const session = await sessionPlaceOf(db, context)
  if (session.stationId) {
    const station = await db.station.findUnique({ where: { id: session.stationId }, select: { lineId: true, status: true } })
    // The office closed that station since: the person stands at none, and their call goes to who hears it all the same.
    if (station?.status === 'ACTIVE') return { stationId: session.stationId, lineId: station?.lineId ?? null, deviceStationId: device.stationId, departmentId: session.departmentId, notSaid: null, phone: session.phone }
  }
  return { stationId: device.stationId, lineId: device.lineId, deviceStationId: device.stationId, departmentId: session.departmentId, notSaid: session.notSaid, phone: session.phone }
}
// ── end owb-fl3 ──

// ---- types --------------------------------------------------------------------------------------------------------------

export const TYPE_COLUMNS = {
  id: true,
  companyId: true,
  siteId: true,
  code: true,
  kind: true,
  responderTeamId: true,
  escalateAfterMinutes: true,
  offStandardCodeId: true,
  sortOrder: true,
  active: true,
  version: true,
  responderTeam: { select: { id: true, code: true, name: true, status: true, lineId: true } },
  offStandardCode: { select: { id: true, code: true, labelIt: true, labelEn: true, active: true } },
} as const satisfies Prisma.HelpCallTypeSelect
export type TypeRow = Prisma.HelpCallTypeGetPayload<{ select: typeof TYPE_COLUMNS }>

export async function readType(db: Reader, id: string): Promise<TypeRow | null> {
  return db.helpCallType.findUnique({ where: { id }, select: TYPE_COLUMNS })
}

export async function lockType(tx: CommandTx, id: string): Promise<TypeRow | null> {
  const locked = await tx.$queryRaw<{ id: string }[]>`SELECT "id" FROM "HelpCallType" WHERE "id" = ${id}::uuid FOR UPDATE`
  return locked.length === 0 ? null : readType(tx, id)
}

export async function typesOfSite(db: Reader, siteId: string, options: { readonly active?: boolean } = {}): Promise<TypeRow[]> {
  return typeOrder(await db.helpCallType.findMany({ where: { siteId, ...(options.active === undefined ? {} : { active: options.active }) }, select: TYPE_COLUMNS }))
}

/** The words, icon and colour of HELP_CALL codes (the tiles), by code. */
export interface CodeWords {
  readonly labelIt: string
  readonly labelEn: string
  readonly labelI18n: Readonly<Record<string, string>>
  readonly icon: string | null
  readonly colour: string | null
  readonly active: boolean
}

export async function codeWordsOf(db: Reader, codes: readonly string[]): Promise<Map<string, CodeWords>> {
  const wanted = [...new Set(codes)]
  if (wanted.length === 0) return new Map()
  const rows = await db.reasonCode.findMany({ where: { list: 'HELP_CALL', code: { in: wanted } }, select: { code: true, labelIt: true, labelEn: true, labelI18n: true, icon: true, colour: true, active: true } })
  return new Map(rows.map((row) => [row.code, { labelIt: row.labelIt, labelEn: row.labelEn, labelI18n: (row.labelI18n ?? {}) as Record<string, string>, icon: row.icon, colour: row.colour, active: row.active }]))
}

/** A code's words, icon and colour (the code itself when the list lacks it). owb-fl3: exported for the floor's tiles. */
export const wordsOf = (code: string, words: ReadonlyMap<string, CodeWords>) => {
  const found = words.get(code)
  return { labelIt: found?.labelIt ?? code, labelEn: found?.labelEn ?? code, labelI18n: found?.labelI18n ?? {}, icon: found?.icon ?? null, colour: found?.colour ?? null }
}

/**
 * Who answers a type's calls at the site: its team's current members, or — no team named — the site's team leaders (the
 * leads of the teams of the line, else of every team of the site). `accounts`: also their office accounts (for the notice;
 * the office and the system only: the floor reads no employee's account).
 */
export async function respondersOf(db: Reader, input: { readonly siteId: string; readonly responderTeamId: string | null; readonly lineId: string | null }, options: { readonly accounts: boolean } = { accounts: false }) {
  const current = { until: null, employee: { status: 'ACTIVE' as const } }
  let rows: { employeeId: string }[]
  if (input.responderTeamId) {
    rows = await db.teamMember.findMany({ where: { teamId: input.responderTeamId, ...current }, select: { employeeId: true } })
  } else {
    const leads = (where: Prisma.TeamWhereInput) => db.teamMember.findMany({ where: { isLead: true, ...current, team: { siteId: input.siteId, status: 'ACTIVE', ...where } }, select: { employeeId: true } })
    rows = input.lineId ? await leads({ lineId: input.lineId }) : []
    if (rows.length === 0) rows = await leads({})
  }
  const employeeIds = [...new Set(rows.map((row) => row.employeeId))]
  const accounts = options.accounts && employeeIds.length > 0 ? await db.employee.findMany({ where: { id: { in: employeeIds }, userId: { not: null } }, select: { userId: true } }) : []
  return { employeeIds, userIds: [...new Set(accounts.map((row) => row.userId).filter((id): id is string => id !== null))] }
}

/**
 * How many answer each type now (team members, or the site's team leaders), by type id. gh-s4 (speed sweep S7): the
 * respondersOf rule for every type at once — the named teams' current members in one read, the sites' current team leads
 * in one read — not one or two reads per type.
 */
async function responderCounts(db: Reader, types: readonly TypeRow[]): Promise<Map<string, number>> {
  const current = { until: null, employee: { status: 'ACTIVE' as const } }
  const teamIds = [...new Set(types.flatMap((type) => (type.responderTeamId ? [type.responderTeamId] : [])))]
  const siteIds = [...new Set(types.filter((type) => !type.responderTeamId).map((type) => type.siteId))]
  const members = teamIds.length === 0 ? [] : await db.teamMember.findMany({ where: { teamId: { in: teamIds }, ...current }, select: { teamId: true, employeeId: true } })
  const leads = siteIds.length === 0 ? [] : await db.teamMember.findMany({ where: { isLead: true, ...current, team: { siteId: { in: siteIds }, status: 'ACTIVE' } }, select: { employeeId: true, team: { select: { siteId: true, lineId: true } } } })
  const counts = new Map<string, number>()
  for (const type of types) {
    let rows: { employeeId: string }[]
    if (type.responderTeamId) {
      rows = members.filter((row) => row.teamId === type.responderTeamId)
    } else {
      const lineId = type.responderTeam?.lineId ?? null
      const ofSite = leads.filter((row) => row.team.siteId === type.siteId)
      rows = lineId ? ofSite.filter((row) => row.team.lineId === lineId) : []
      if (rows.length === 0) rows = ofSite
    }
    counts.set(type.id, new Set(rows.map((row) => row.employeeId)).size)
  }
  return counts
}

/**
 * The routing grid and "Who is called" (design production.settings "Help-call routing", production.calls "Who is called").
 * B-PR-04a: `wall` (access.ts callWall) — the office's counts of a type's calls count only the calls the reader reaches.
 */
export async function typeViews(db: Reader, types: readonly TypeRow[], wall: Prisma.HelpCallWhereInput = {}) {
  const words = await codeWordsOf(db, types.map((type) => type.code))
  const members = await responderCounts(db, types)
  const ids = types.map((type) => type.id)
  const used = ids.length === 0 ? [] : await db.helpCall.groupBy({ by: ['typeId'], where: { AND: [{ typeId: { in: ids } }, wall] }, _count: { _all: true } })
  const open = ids.length === 0 ? [] : await db.helpCall.groupBy({ by: ['typeId'], where: { AND: [{ typeId: { in: ids }, status: { in: ['SENT', 'SEEN', 'ON_THE_WAY'] } }, wall] }, _count: { _all: true } })
  const countOf = (rows: { typeId: string; _count: { _all: number } }[], id: string) => rows.find((row) => row.typeId === id)?._count._all ?? 0
  return types.map((type) => ({
    id: type.id,
    companyId: type.companyId,
    siteId: type.siteId,
    code: type.code,
    kind: type.kind as CallKind,
    ...wordsOf(type.code, words),
    codeListed: words.get(type.code)?.active ?? false,
    responder: type.responderTeam
      ? { kind: 'TEAM' as const, team: { id: type.responderTeam.id, code: type.responderTeam.code, name: type.responderTeam.name, active: type.responderTeam.status === 'ACTIVE' }, members: members.get(type.id) ?? 0 }
      : { kind: 'TEAM_LEADERS' as const, team: null, members: members.get(type.id) ?? 0 },
    // A person hurt: fixed, whatever the row says (factory-domain calls/ring).
    escalateAfterMinutes: isPerPersonCode(type.code) ? RING_EVERY_MINUTES : type.escalateAfterMinutes,
    waitingCode: type.offStandardCode ? { id: type.offStandardCode.id, code: type.offStandardCode.code, labelIt: type.offStandardCode.labelIt, labelEn: type.offStandardCode.labelEn, active: type.offStandardCode.active } : null,
    sortOrder: type.sortOrder,
    active: type.active,
    version: type.version,
    usedCount: countOf(used, type.id),
    openCount: countOf(open, type.id),
  }))
}

// ---- people --------------------------------------------------------------------------------------------------------------

export type Person = { readonly kind: 'USER' | 'WORKER'; readonly name: string | null }

/**
 * Who took a step, from an actor id (an office user or a floor worker). The office reads users by name; the floor reads
 * no user table, so an office responder shows there as an office user with their team (design floor.help "who is coming").
 * `named`: a floor worker's name may show (inside one call only).
 */
export async function peopleOf(db: Reader, context: CallContext, ids: readonly (string | null)[], named: boolean): Promise<Map<string, Person>> {
  const wanted = [...new Set(ids.filter((id): id is string => id !== null))]
  const people = new Map<string, Person>()
  if (wanted.length === 0) return people
  const workers = await db.worker.findMany({ where: { id: { in: wanted } }, select: { id: true, displayName: true } })
  for (const worker of workers) people.set(worker.id, { kind: 'WORKER', name: named ? worker.displayName : null })
  const rest = wanted.filter((id) => !people.has(id))
  if (rest.length > 0 && context.audience === 'office') {
    for (const user of await db.user.findMany({ where: { id: { in: rest } }, select: { id: true, displayName: true } })) people.set(user.id, { kind: 'USER', name: user.displayName })
  }
  for (const id of rest) if (!people.has(id)) people.set(id, { kind: 'USER', name: null })
  return people
}

// ---- call views ----------------------------------------------------------------------------------------------------------

const iso = (at: Date | null) => (at ? toUtcIso(at) : null)

/** Calls with a booked waiting block (MES-148: "Waiting time not counted" on the row). */
async function waitingOf(db: Reader, callIds: readonly string[]): Promise<Map<string, { id: string; status: string; startedAt: Date; endedAt: Date | null; code: string }>> {
  if (callIds.length === 0) return new Map()
  const blocks = await db.offStandardEntry.findMany({ where: { helpCallId: { in: [...callIds] } }, orderBy: [{ startedAt: 'asc' }, { id: 'asc' }], select: { id: true, helpCallId: true, status: true, startedAt: true, endedAt: true, code: { select: { code: true } } } })
  return new Map(blocks.map((block) => [block.helpCallId!, { id: block.id, status: block.status, startedAt: block.startedAt, endedAt: block.endedAt, code: block.code.code }]))
}

/** The rows of a list (the office's inbox, the line's open calls): nobody named but office users who answered. */
export async function callViews(db: Reader, found: readonly CallRow[], context: CallContext, now: Date, options: { /** The office's list: a call for a person hurt says who calls, so two people hurt at one station are read as two. */ readonly callers?: boolean } = {}) {
  const rows = await withLeft<CallRow>(db, found)
  const words = await codeWordsOf(db, rows.map((row) => row.type.code))
  const teamIds = [...new Set(rows.map((row) => row.type.responderTeamId).filter((id): id is string => id !== null))]
  const teams = new Map((teamIds.length === 0 ? [] : await db.team.findMany({ where: { id: { in: teamIds } }, select: { id: true, code: true, name: true } })).map((team) => [team.id, team]))
  const people = await peopleOf(db, context, rows.map((row) => row.seenById), false)
  const callers = options.callers ? await peopleOf(db, context, rows.map((row) => (row.perPerson ? row.workerId : null)), true) : null
  const numbers = new Map(options.callers ? await Promise.all([...new Set(rows.flatMap((row) => (row.perPerson ? [row.siteId] : [])))].map(async (siteId) => [siteId, await siteNumberOf(db, siteId)] as const)) : [])
  // The office's own read: the floor's role reads nothing of the alarms.
  const ringing = new Set(options.callers ? (await db.callAlarm.findMany({ where: { callId: { in: rows.flatMap((row) => (row.perPerson ? [row.id] : [])) }, endedAt: null, nextRoundAt: { not: null } }, select: { callId: true } })).map((alarm) => alarm.callId) : [])
  const noPhone = options.callers ? await noPhoneHas(db, rows.filter((row) => row.perPerson && isOpenCall(row.status) && row.comers.length === 0), now) : new Set<string>()
  const waiting = await waitingOf(db, rows.map((row) => row.id))
  const elsewhere = rows.filter((row) => row.standsElsewhere || row.callerPlace !== null)
  const readPlace = await placeReaderOf(db, context, elsewhere.map((row) => ({ place: row.place ?? row.callerPlace, companyId: row.station.companyId })), await placeLocalesOf(db, elsewhere.map((row) => row.station.companyId)))
  return rows.map((row) => {
    // In the language of who reads it.
    const said = row.standsElsewhere ? readPlace({ place: row.place, companyId: row.station.companyId }) : null
    const caller = row.callerPlace === null ? null : readPlace({ place: row.callerPlace, companyId: row.station.companyId })
    const team = row.type.responderTeamId ? (teams.get(row.type.responderTeamId) ?? null) : null
    const seenBy = row.seenById ? (people.get(row.seenById) ?? null) : null
    const health = readsHealth(context, row)
    const withCaller = (place: { readonly code: string; readonly name: string }) => (caller && health ? { ...place, name: stationShown(place.name, caller.place, caller.locale) } : place)
    return {
      id: row.id,
      version: row.version,
      siteId: row.siteId,
      status: statusOf(row),
      open: isOpenCall(row.status),
      /** Closed by the system: nobody had, and its person called anew. */
      lapsed: row.lapsedAt !== null,
      /** A person hurt: an old open call, with no sign of life for half an hour. It never answers the press of today. */
      old: row.perPerson && isOldCall(row, row.comers, now),
      /** The last sign of life of a call for a person hurt: of the caller, or of who saw it or comes. */
      aliveAt: row.perPerson ? toUtcIso(lifeOf(row, row.comers)) : null,
      /** When they pressed last. */
      pressedAt: row.perPerson ? toUtcIso(row.pressedAgainAt ?? row.sentAt) : null,
      type: { id: row.type.id, code: row.type.code, kind: row.type.kind as CallKind, ...wordsOf(row.type.code, words) },
      // Where its sender stood: at this station, or (it only hangs here) the place its words say, or that nobody knows it yet. Where who called for a
      // person hurt is since is told as their words are.
      station: { id: row.station.id, ...withCaller(said ? placeShown(said.place, said.locale, row.bundle ? basketNameOfCode(row.bundle.code) : null) : { code: row.station.code, name: row.station.name }) },
      saidPlace: said ? { name: said.place } : null,
      /** The place of the call alone, in the reader's language: its station, or what was said; null: not said yet. */
      where: said ? said.place : placeOfStation(row.station),
      calledBy: callers && health && row.perPerson && row.workerId ? (callers.get(row.workerId)?.name ?? null) : null,
      emergency: row.perPerson ? (numbers.get(row.siteId) ?? null) : null,
      ring: row.perPerson ? { count: row.rungCount, comingAt: iso(row.comers.at(-1)?.comingAt ?? null), here: row.comers.some((comer) => hereSince(row, comer) !== null), rings: ringing.has(row.id), noPhone: noPhone.has(row.id) } : null,
      line: row.line && !row.standsElsewhere ? { id: row.line.id, code: row.line.code, name: row.line.name } : null,
      workOrder: row.workOrder ? { id: row.workOrder.id, number: row.workOrder.number } : null,
      bundle: row.bundle ? { id: row.bundle.id, code: row.bundle.code } : null,
      responderTeam: team ? { id: team.id, code: team.code, name: team.name } : null,
      note: health ? row.note : null,
      /** A closed call for a person hurt keeps words this reader does not read: only the safety people do. */
      healthHidden: !health && row.healthErasedAt === null,
      /** This reader may open them there: who called and what was said, each opening recorded (POST /safety/incidents/calls/:callId/open). */
      healthOpens: !health && row.healthErasedAt === null && opensHealthOfCall(actorOf(context), scopeOfCall(row)),
      reasonCode: row.reasonCode,
      requestedQuantity: row.requestedQuantity === null ? null : decimalText(row.requestedQuantity.toString()),
      sentAt: toUtcIso(row.sentAt),
      seenAt: iso(row.seenAt),
      onTheWayAt: iso(onTheWayOf(row).at),
      solvedAt: iso(row.solvedAt),
      cancelledAt: iso(row.cancelledAt),
      escalatedAt: iso(row.escalatedAt),
      openSeconds: isOpenCall(row.status) ? secondsOpen(row.sentAt, now) : null,
      times: callTimes({ ...row, onTheWayAt: onTheWayOf(row).at }),
      seenBy: seenBy ? { kind: seenBy.kind, name: seenBy.kind === 'USER' && context.audience === 'office' ? seenBy.name : null } : null,
      resolutionCode: row.resolutionCode,
      outcome: row.outcomeRecordType && row.outcomeRecordId ? { recordType: row.outcomeRecordType, recordId: row.outcomeRecordId } : null,
      waitingBooked: waiting.has(row.id),
    }
  })
}

const TIMELINE = [
  ['SENT', 'sentAt', null],
  ['SEEN', 'seenAt', 'seenById'],
  ['ON_THE_WAY', 'onTheWayAt', 'onTheWayById'],
  ['SOLVED', 'solvedAt', 'solvedById'],
  ['CANCELLED', 'cancelledAt', 'cancelledById'],
] as const

/** Everybody who said they come to a person hurt, in the order they said it; with how it ended (they cannot come, or the call closed). */
export const cameOf = (db: Reader, callId: string) => db.helpCallComer.findMany({ where: { callId }, orderBy: [{ comingAt: 'asc' }, { id: 'asc' }], select: { personId: true, comingAt: true, hereAt: true, ended: true, endedAt: true } })

/**
 * One call (the office's DetailModal, the floor's "Your call" card): its timeline with who took each step, the caller
 * where the site names workers, who is coming ("Seed Worker · Line 1 team · on the way"), the waiting block.
 */
export async function callRecord(db: Reader, row: CallRow, context: CallContext, now: Date, heard: HeardWords | null = null) {
  const [view] = await callViews(db, [row], context, now)
  const people = await peopleOf(db, context, [row.workerId, row.seenById, row.onTheWayById, row.solvedById, row.cancelledById, ...row.comers.map((comer) => comer.personId)], true)
  const personOf = (id: string | null) => (id ? (people.get(id) ?? { kind: 'USER' as const, name: null }) : null)
  const block = (await waitingOf(db, [row.id])).get(row.id) ?? null
  // A person hurt: the first who comes stands in the timeline as the one taker of every other kind does.
  const way = onTheWayOf(row)
  const shown = { ...row, onTheWayAt: way.at, onTheWayById: way.by }
  const health = readsHealth(context, row)
  // Who closed their own call for a person hurt is that person: named only to who reads the rest of it.
  const stepBy = (id: string | null) => (row.perPerson && !health && id !== null && id === row.workerId ? { kind: 'WORKER' as const, name: null } : personOf(id))
  const timeline = TIMELINE.filter(([, at]) => shown[at] !== null).map(([step, at, by]) => ({ step, at: toUtcIso(shown[at]!), by: by ? stepBy(shown[by]) : null }))
  const comingId = way.by ?? row.seenById
  // A person hurt: everybody who came, also who came no more and who was on the way when it closed (`comers` holds who comes now).
  const everybody = row.perPerson ? await cameOf(db, row.id) : []
  const names = everybody.length > 0 ? await peopleOf(db, context, everybody.map((one) => one.personId), true) : people
  const came = everybody.map((one) => ({ by: names.get(one.personId) ?? { kind: 'USER' as const, name: null }, at: toUtcIso(one.comingAt), here: iso(one.hereAt), ended: one.ended, endedAt: iso(one.endedAt) }))
  return {
    ...view!,
    caller: row.workerId && health ? personOf(row.workerId) : null,
    timeline,
    /** A person hurt: everybody who comes, since when, and who is there. `me`: the reader. */
    comers: row.comers.map((comer) => ({ by: personOf(comer.personId), me: comer.personId === context.actorId, at: toUtcIso(comingSince(row, row.comers, comer)), here: iso(hereSince(row, comer)) })),
    coming: isOpenCall(row.status) && (way.at || row.seenAt) ? { step: way.at ? ('ON_THE_WAY' as const) : ('SEEN' as const), by: personOf(comingId), team: view!.responderTeam } : null,
    resolutionNote: health ? row.resolutionNote : null,
    /** The accident's report that was made of it (the office: the floor reads no report). */
    report: context.audience === 'office' && row.perPerson ? await db.incident.findFirst({ where: { helpCallId: row.id }, select: { id: true, number: true } }) : null,
    came,
    heard,
    // The booked time says whose it is: no way from a closed call for a person hurt to their name.
    waiting: block && health ? { blockId: block.id, code: block.code, status: block.status, startedAt: toUtcIso(block.startedAt), endedAt: iso(block.endedAt) } : null,
    bookWaiting: row.type.offStandardCodeId !== null,
  }
}

/**
 * The record as a command answers it. A command keeps its answer for a press that comes again (its receipt, which nobody erases): so the
 * health of a call for a person hurt never goes into it; the reader gets it from a read after the command (`callAfter`).
 */
export async function callForReceipt(tx: CommandTx, row: CallRow, context: CallContext, now: Date): ReturnType<typeof callRecord> {
  const record = await callRecord(tx, row, context, now)
  if (!row.perPerson) return record
  return { ...record, note: null, calledBy: null, caller: null, resolutionNote: null, waiting: null, timeline: record.timeline.map((step) => ({ ...step, by: step.by && { ...step.by, name: null } })) }
}

/** The answer of a command with the call as this reader sees it now; a read that fails leaves what the command said. */
export async function callAfter<Answer extends { readonly call: Awaited<ReturnType<typeof callRecord>> }>(caller: CommandCaller, context: CallContext, answer: Answer): Promise<Answer> {
  if (!isPerPersonCode(answer.call.type.code)) return answer
  try {
    const call = await caller.withClient(async (db) => {
      const row = await readCall(db, answer.call.id)
      return row ? callRecord(db, row, context, new Date()) : null
    })
    return call ? { ...answer, call } : answer
  } catch {
    return answer
  }
}

/** The day's response figures of the calls given (sent today): per call, never per person. */
export function answeredOf(rows: readonly Pick<CallRow, 'sentAt' | 'seenAt'>[]): number[] {
  return rows.flatMap((row) => {
    const seconds = callTimes({ sentAt: row.sentAt, seenAt: row.seenAt, onTheWayAt: null, solvedAt: null }).responseSeconds
    return seconds === null ? [] : [seconds]
  })
}
