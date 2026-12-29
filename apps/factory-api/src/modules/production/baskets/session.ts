import { inWords, ForbiddenError, NotFoundError, ValidationError } from '@nexus/factory-domain/core/errors'
import { holds } from '@nexus/factory-domain/core/permissions'
import { PRODUCTION_SCAN } from '@nexus/factory-domain/production/scans/permissions'
// owr-s5-42 (full list row 6): the station the pick takes — a hand pick, the only one, the one on the team's line — is the domain's rule.
import { pickStation, stationsOfDepartment, type SiteStation } from '@nexus/factory-domain/production/baskets/station-pick'
import { command, type CommandCaller } from '../../../core/command'
import { actorOf } from '../../../core/context'
import { serverClock } from '../../../core/time'
import { floorOf, systemView } from '../scans/access'
import type { Reader } from '../scans/store'
import { followPerson } from '../calls/follow'
import { departmentLooks } from './store'
import { workerLineOf } from './worker-line'

/**
 * POST /floor/session/department (owb- order workflow, S5 fl1; LF _owb-fl-common.md § 2 settle 2, § 3 "fl1"; lead 88's yes to
 * web B's ask: an optional `stationId`): a phone's "where am I". The worker picks a department; the session keeps it
 * (FloorSession.departmentId) with the station it takes (FloorSession.stationId), of the department's stations: the ACTIVE
 * stations of the device's site whose work centre has the department's kind. One: taken. None: none taken (the phone says "This
 * department has no station at this site. Ask the office to add one."). Several: owr-s5-42 (full list row 6, the Owner's yes of
 * 2026-12-02; P has one tap per department) — the team's line picks it: the ONE of them on the line the worker works on now (a
 * running loan's line, else their live team's at the site; factory-domain production/baskets/station-pick); only where it cannot
 * (none or several on that line, no team, no line) none is taken yet, `choose` lists their names once and the phone sends the pick
 * again with `stationId` — a station picked by hand wins. Never a station of another site or another line: a help call must reach a
 * real station's light. `takenBy` says why the station was taken (HAND · ONLY · TEAM_LINE; null: none). Both end with the session (a
 * new session starts with none; on a person's own phone where they stood last: platform/auth/floor/own-phone lastPlaceOf, not said today
 * until they pick or say it: `placeToldAt`).
 *
 * Scans never read the session's station (settle 2: they keep the device's). A help call says the DEPARTMENT; it names the station only when
 * it was picked by hand (calls/whereabouts), and the open call of a person hurt goes with the pick (calls/follow).
 * Floor, production.scan, the device's own session at its own site; the department one of the factory's open departments (of
 * the site's company, or of the whole factory). One command, audited (floor.session.pickDepartment), never a name. The worker's
 * team, line and loan are read as the system (the floor reads no People), only when the team's line is needed; nothing is written
 * of them.
 */

export interface PickInput {
  readonly departmentId: string
  readonly stationId?: string | undefined
}

export async function pickDepartment(caller: CommandCaller, body: PickInput, idempotencyKey?: string) {
  const context = floorOf(caller)
  if (!holds(actorOf(context), PRODUCTION_SCAN)) throw new ForbiddenError('A department is picked on a floor device signed in to scan.', 'Il reparto si sceglie da un dispositivo di reparto, dopo l’accesso.')
  const now = serverClock.now()
  const facts = await caller.withClient(async (db: Reader) => {
    const department = await db.department.findUnique({ where: { id: body.departmentId }, select: { id: true, companyId: true, status: true, workCentreKind: true } })
    const site = await db.site.findUnique({ where: { id: context.siteId }, select: { companyId: true } })
    if (!site || !department || department.status !== 'ACTIVE' || (department.companyId !== null && department.companyId !== site.companyId)) {
      throw new NotFoundError('This is not one of the factory’s open departments: pick another one.', 'Questo non è un reparto aperto della fabbrica: scegline un altro.')
    }
    const look = (await departmentLooks(db)).find((entry) => entry.id === department.id)!
    // owr-s5-42: the site's stations with their work centre's kind and line; the domain's rule takes the department's (station-pick).
    const centres = await db.workCentre.findMany({ where: { siteId: context.siteId }, select: { id: true, kind: true } })
    const kindOf = new Map<string, string>(centres.map((centre) => [centre.id, centre.kind]))
    const rows = await db.station.findMany({ where: { siteId: context.siteId }, select: { id: true, name: true, siteId: true, lineId: true, status: true, workCentreId: true }, orderBy: [{ code: 'asc' }] })
    const stations: SiteStation[] = rows.map((row) => ({ id: row.id, name: row.name, siteId: row.siteId, lineId: row.lineId, kind: kindOf.get(row.workCentreId) ?? null, active: row.status === 'ACTIVE' }))
    const device = await db.device.findUnique({ where: { id: context.deviceId }, select: { currentSessionId: true } })
    return { look, companyId: site.companyId, department: { workCentreKind: department.workCentreKind }, stations, sessionId: device?.currentSessionId ?? null }
  })
  if (!facts.sessionId) throw new ForbiddenError('Sign in on this device first.', 'Prima accedi su questo dispositivo.')
  // owr-s5-42: the worker's line only when the rule needs it — no hand pick and several stations of the department at the site.
  const needsLine = body.stationId === undefined && stationsOfDepartment(facts.department, context.siteId, facts.stations).length > 1
  const lineId = needsLine ? await systemView(caller).withClient((db: Reader) => workerLineOf(db, context, now)) : null
  const outcome = pickStation(facts.department, { siteId: context.siteId, lineId }, facts.stations, body.stationId)
  if (outcome.kind === 'NOT_ITS_STATION') {
    throw new ValidationError('Pick one of this department’s stations at this site.', [{ path: 'body/stationId', ...inWords('Not an active station of this department at this site.', 'Non è una postazione attiva di questo reparto in questo stabilimento.') }], 'Scegli una postazione di questo reparto in questo stabilimento.')
  }
  const station = outcome.kind === 'TAKEN' ? outcome.station : null
  const takenBy = outcome.kind === 'TAKEN' ? outcome.by : null
  const choose = outcome.kind === 'CHOOSE' ? outcome.stations : []
  const minute = Math.floor(now.getTime() / 60_000)
  const sessionId = facts.sessionId
  await command(
    caller,
    { name: 'floor.session.pickDepartment', idempotencyKey: idempotencyKey ?? `${context.deviceId}.department.${body.departmentId}.${station?.id ?? 'none'}.${minute}`, input: body },
    async (tools) => {
      await tools.tx.floorSession.update({ where: { id: sessionId }, data: { departmentId: facts.look.id, stationId: station?.id ?? null, placeToldAt: now, atWarehouse: false }, select: { id: true } })
      tools.audit({ action: 'floor.session.pickDepartment', recordType: 'FloorSession', recordId: sessionId, companyId: facts.companyId, siteId: context.siteId, after: { departmentId: facts.look.id, stationId: station?.id ?? null } })
      return { sessionId }
    },
  )
  // A person hurt who says where they are now: whoever comes to them reads it at once.
  await followPerson(caller, context)
  return { department: facts.look, station: station ? { id: station.id, name: station.name } : null, takenBy, choose: choose.map((entry) => ({ id: entry.id, name: entry.name })) }
}
