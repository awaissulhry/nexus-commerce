import { NotFoundError } from '@nexus/factory-domain/core/errors'
import { newId } from '@nexus/factory-domain/core/ids'
import { parseInstant, toUtcIso, businessDate } from '@nexus/factory-domain/core/time'
import { noStationRefusal } from '@nexus/factory-domain/production/baskets/signals'
import { TEAM_ASK_CODE, TEAM_ASK_CODES, TEAM_DAY_REFUSALS, teamAskKindOf, type TeamAskKind } from '@nexus/factory-domain/production/baskets/team-day'
import { PRODUCTION_CALLS_ANSWER, PRODUCTION_CALLS_VIEW } from '@nexus/factory-domain/production/calls/permissions'
import { withPlace } from '@nexus/factory-domain/production/calls/place'
import { CALL_LIMITS, CALL_REFUSALS, OPEN_CALL_STATUSES, sentAtOf, type CallKind } from '@nexus/factory-domain/production/calls/rules'
import { command, type CommandCaller, type CommandTools } from '../../../core/command'
import type { FloorContext } from '../../../core/context'
import { serverClock } from '../../../core/time'
import { may, officeOf, refuse } from '../calls/access'
import { knownPlaceOf, namedWorker } from '../calls/station'
import { callByClientEvent, callPlaceOf, peopleOf, stationOf, type CallRow } from '../calls/store'
import { carryingStations } from '../calls/routed-station' // owr-s5-ov-c1 (C51)
import { floorOf, systemView } from '../scans/access'
import { scanSubjectFor } from '../settings/subject'
import { leaderTeam } from './team'
import type { AskBody, MissingBody } from './team-day-contract'

/**
 * The team leader's Team card writes and the office's line of them (owb- order workflow, S5 LM round, owb-fl-lm4; lead 88's yes,
 * LF/shared-asks.md 18:30; design prototype teams.js leaderTeamCard, teamShort, teamAsk, teamsPage "Asked by a team leader"):
 *
 *   POST /production/baskets/team/missing   { missing 0..9, clientEventId }: today's "People missing today" of the team the signed-in
 *                                           worker leads at the device's site (floor.lead) — one row per team and day, the last tap
 *                                           stands (TeamDayMissing). A number of the team, never who.
 *   POST /production/baskets/team/ask       { kind PEOPLE|TEAM|LESS, clientEventId }: ONE help call of the team ask type
 *                                           (TEAM_PEOPLE, TEAM_OTHER_TEAM, TEAM_LESS_WORK) at the phone's station (the department
 *                                           pick's, else the device's, else the first active station of the team's line), naming
 *                                           the team. One open ask per team: a second while one is open → 409 "The office is told."
 *                                           The production manager is told at once (calls/notices.ts); never escalated.
 *   GET  /production/baskets/team-asks      the office (production.calls.view): the open asks of the sites it reaches, oldest
 *                                           first — team, kind, when, who asked (a name only where the site names workers), and
 *                                           whether the reader may say Done (today's POST /production/calls/:callId/solve,
 *                                           production.calls.answer).
 *
 * Both writes go through the offline queue too (factory-domain floor-sync production.team.missing / production.team.ask), each in
 * ONE command keyed `<device>.<clientEventId>`: a resent tap changes nothing. The team and the site's day are read in the tenant's
 * system view after the floor's checks (the floor role reads no Team or TeamMember); the rows are written in the floor's scope.
 */

const keyOf = (context: FloorContext, clientEventId: string) => `${context.deviceId}.${clientEventId}`

/** The team the signed-in worker leads at the device's site today and the site's business day; else the NO_TEAM refusal. */
async function leaderToday(caller: CommandCaller, context: FloorContext, now: Date) {
  const found = await systemView(caller).withClient(async (db) => {
    const team = await leaderTeam(db, context, now)
    if (!team) return null
    const site = await db.site.findUnique({ where: { id: context.siteId }, select: { timezone: true } })
    return { team, today: businessDate(now, site?.timezone) }
  })
  if (!found) refuse(TEAM_DAY_REFUSALS.NO_TEAM)
  return found!
}

/** POST /production/baskets/team/missing, or the offline queue (production.team.missing). */
export async function setMissing(caller: CommandCaller, body: MissingBody, key?: string) {
  const context = floorOf(caller)
  const { team, today } = await leaderToday(caller, context, serverClock.now())
  const deviceTime = body.occurredAt ? parseInstant(body.occurredAt) : null
  const { result, replayed } = await command(
    caller,
    { name: 'production.setTeamMissing', idempotencyKey: key ?? keyOf(context, body.clientEventId), input: body, ...(deviceTime ? { deviceTime } : {}) },
    async (tools: CommandTools) => {
      const { tx, now } = tools
      const day = new Date(`${today}T00:00:00.000Z`)
      // Today's row of the team, locked: a second tap at the same moment waits, then changes the same row.
      await tx.$queryRaw`SELECT "id" FROM "TeamDayMissing" WHERE "teamId" = ${team.id}::uuid AND "day" = ${today}::date FOR UPDATE`
      const before = await tx.teamDayMissing.findFirst({ where: { teamId: team.id, day }, select: { id: true, missing: true } })
      const named = await namedWorker(tx, context.siteId, context.actorId)
      const who = { setByWorkerId: named?.workerId ?? null, employeeId: named?.employeeId ?? null, setByUserId: null, deviceId: context.deviceId, clientEventId: body.clientEventId }
      const id = before?.id ?? newId()
      if (before) {
        await tx.teamDayMissing.update({ where: { id }, data: { missing: body.missing, ...who, version: { increment: 1 }, updatedAt: now }, select: { id: true } })
      } else {
        await tx.teamDayMissing.create({ data: { id, companyId: team.companyId, siteId: team.siteId, teamId: team.id, day, missing: body.missing, ...who, createdAt: now, updatedAt: now }, select: { id: true } })
      }
      tools.audit({
        action: 'production.setTeamMissing',
        recordType: 'TeamDayMissing',
        recordId: id,
        companyId: team.companyId,
        siteId: team.siteId,
        before: before ? { missing: before.missing } : null,
        after: { teamId: team.id, day: today, missing: body.missing, workerId: named?.workerId ?? null, deviceId: context.deviceId },
      })
      return { id, teamId: team.id, day: today, missing: body.missing, missingSet: true }
    },
  )
  return { ...result, replayed }
}

/** An ask as the answer says it. */
const askOf = (call: Pick<CallRow, 'id' | 'sentAt'> & { readonly type: { readonly code: string } }): { callId: string; kind: TeamAskKind; at: string } | null => {
  const kind = teamAskKindOf(call.type.code)
  return kind ? { callId: call.id, kind, at: toUtcIso(call.sentAt) } : null
}

/**
 * The station a team's ask goes to: the phone's (department pick, else the device's), else the first active one of the team's line.
 * owr-s5-ov-c1 (BLOCKS.md C51): none of those → routed as any call with no station (calls/routed-station routedStationOf); the ask
 * names its team and tells the office whatever station carries it. A station that carries the open ask of another team is passed over:
 * two teams that ask the same are two asks. `own`: the leader stands there; else the ask says its team in the place of a station.
 */
async function askStationOf(caller: CommandCaller, context: FloorContext, lineId: string | null, typeId: string) {
  const found = await caller.withClient(async (db) => {
    const place = await callPlaceOf(db, context)
    const carrying = await db.helpCall.findMany({ where: { siteId: context.siteId, typeId, bundleId: null, status: { in: [...OPEN_CALL_STATUSES] } }, select: { stationId: true } })
    return { place, taken: new Set(carrying.map((call) => call.stationId)) }
  })
  const others = await carryingStations(caller, context, { bundleId: null, lineId })
  const own = found.place.stationId
  const stationId = [...(own ? [own] : []), ...others].find((id) => !found.taken.has(id)) ?? own ?? others[0] ?? null
  if (!stationId) refuse(noStationRefusal(found.place, CALL_REFUSALS.NO_STATION))
  return caller.withClient(async (db) => {
    const station = await stationOf(db, stationId!)
    if (!station || station.siteId !== context.siteId || station.status !== 'ACTIVE') throw new NotFoundError('Station not found at this site.')
    return { station, own: station.id === own }
  })
}

/** Two asks at one station of one type at the same moment (the station's partial unique): the office is told already. */
const isOpenCallClash = (error: unknown): boolean => {
  const found = error as { code?: unknown; message?: unknown; meta?: unknown } | null
  return found?.code === 'P2002' || found?.code === '23505' || /HelpCall_one_open_per_station_type/.test(String(found?.message ?? '')) || /HelpCall_one_open_per_station_type/.test(JSON.stringify(found?.meta ?? null))
}

/** POST /production/baskets/team/ask, or the offline queue (production.team.ask). */
export async function askOffice(caller: CommandCaller, body: AskBody, key?: string) {
  const context = floorOf(caller)
  // Sent before under this client event id (a queued ask sent again): that ask, nothing done again.
  const sent = await caller.withClient((db) => callByClientEvent(db, context.deviceId, body.clientEventId))
  const sentAsk = sent ? askOf(sent) : null
  if (sentAsk) return { ask: sentAsk, replayed: true }

  const { team } = await leaderToday(caller, context, serverClock.now())
  const code = TEAM_ASK_CODE[body.kind]
  const type = await caller.withClient((db) => db.helpCallType.findFirst({ where: { siteId: context.siteId, code }, select: { id: true, code: true, kind: true, active: true, responderTeamId: true } }))
  if (!type || !type.active) refuse(TEAM_DAY_REFUSALS.ASK_TYPE_MISSING)
  const { station, own } = await askStationOf(caller, context, team.lineId, type!.id)
  const { locale } = await knownPlaceOf(caller, station.companyId, { departmentId: null, lineId: null })
  const occurredAt = body.occurredAt ? parseInstant(body.occurredAt) : null

  try {
    const { result, replayed } = await command(
      caller,
      { name: 'production.askOfficeForTeam', idempotencyKey: key ?? keyOf(context, body.clientEventId), input: body, ...(occurredAt ? { deviceTime: occurredAt } : {}) },
      async (tools: CommandTools) => {
        const { tx } = tools
        // The team's open asks, locked: one at a time, until the office says Done.
        await tx.$queryRaw`SELECT "id" FROM "HelpCall" WHERE "teamId" = ${team.id}::uuid AND "status"::text IN ('SENT', 'SEEN', 'ON_THE_WAY') FOR UPDATE`
        const open = await tx.helpCall.findFirst({ where: { teamId: team.id, status: { in: [...OPEN_CALL_STATUSES] }, type: { code: { in: [...TEAM_ASK_CODES] } } }, select: { id: true } })
        if (open) refuse(TEAM_DAY_REFUSALS.ASK_OPEN)
        const named = await namedWorker(tx, station.siteId, context.actorId)
        const id = newId()
        const sentAt = sentAtOf(occurredAt, tools.now)
        await tx.helpCall.create({
          data: {
            id,
            siteId: station.siteId,
            typeId: type!.id,
            stationId: station.id,
            lineId: station.lineId,
            teamId: team.id,
            note: own ? null : withPlace(null, { name: team.name, locale }, CALL_LIMITS.note),
            workerId: named?.workerId ?? null,
            employeeId: named?.employeeId ?? null,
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
          after: { typeId: type!.id, code, kind: body.kind, teamId: team.id, stationId: station.id, lineId: station.lineId, workerId: named?.workerId ?? null, sentAt: toUtcIso(sentAt), deviceId: context.deviceId },
        })
        // The office is told by the call's own notice (calls/notices.ts: a team ask goes to the production manager).
        tools.emit({
          type: 'help_call.raised',
          subject: id,
          ...scope,
          payload: { callId: id, typeId: type!.id, code, kind: type!.kind as CallKind, stationId: station.id, lineId: station.lineId, responderTeamId: type!.responderTeamId, workOrderId: null, bundleId: null, by: 'FLOOR' },
        })
        return { ask: { callId: id, kind: body.kind, at: toUtcIso(sentAt) } }
      },
    )
    return { ...result, replayed }
  } catch (error) {
    // The same ask open at this station for another team at the same moment: the office is told already.
    if (isOpenCallClash(error)) refuse(TEAM_DAY_REFUSALS.ASK_OPEN)
    throw error
  }
}

/** GET /production/baskets/team-asks: the office's "Asked by a team leader". */
export async function teamAsks(caller: CommandCaller, query: { readonly siteId?: string | undefined }) {
  const context = officeOf(caller)
  const limit = 100
  return caller.withClient(async (db) => {
    const rows = await db.helpCall.findMany({
      where: { teamId: { not: null }, status: { in: [...OPEN_CALL_STATUSES] }, type: { code: { in: [...TEAM_ASK_CODES] } }, ...(query.siteId ? { siteId: query.siteId } : {}) },
      orderBy: [{ sentAt: 'asc' }, { id: 'asc' }],
      take: limit + 1,
      select: {
        id: true,
        siteId: true,
        sentAt: true,
        version: true,
        workerId: true,
        station: { select: { companyId: true } },
        type: { select: { code: true } },
        team: { select: { id: true, name: true, pictureKind: true, pictureIcon: true, pictureColour: true } },
      },
    })
    const seen = rows.filter((row) => row.team !== null && may(context, PRODUCTION_CALLS_VIEW, { companyId: row.station.companyId, siteId: row.siteId }))
    const shown = seen.slice(0, limit)
    // Who asked: only where the site names workers (the call names the leader only there, and only once they read the notice).
    const naming = new Map<string, boolean>()
    for (const siteId of new Set(shown.map((row) => row.siteId))) naming.set(siteId, (await scanSubjectFor(db, siteId)) === 'WORKER')
    const people = await peopleOf(db, context, shown.filter((row) => naming.get(row.siteId)).map((row) => row.workerId), true)
    return {
      asks: shown.flatMap((row) => {
        const kind = teamAskKindOf(row.type.code)
        if (!kind || !row.team) return []
        return [
          {
            callId: row.id,
            siteId: row.siteId,
            team: { id: row.team.id, name: row.team.name, pictureKind: row.team.pictureKind as string, pictureIcon: row.team.pictureIcon, pictureColour: row.team.pictureColour },
            kind,
            at: toUtcIso(row.sentAt),
            by: naming.get(row.siteId) && row.workerId ? (people.get(row.workerId)?.name ?? null) : null,
            version: row.version,
            canDone: may(context, PRODUCTION_CALLS_ANSWER, { companyId: row.station.companyId, siteId: row.siteId }),
          },
        ]
      }),
      more: seen.length > limit,
    }
  })
}
