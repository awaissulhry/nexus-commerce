import { isUuid } from '@nexus/factory-domain/core/ids'
import { businessDate } from '@nexus/factory-domain/core/time'
import type { CommandCaller } from '../../../core/command'
import type { FloorContext } from '../../../core/context'
import { serverClock } from '../../../core/time'
import { basketTeamOf, orderTeamsOf, teamOfWorker } from '../baskets/store'
import { systemView } from '../scans/access'
import { siteTimeZone, type Reader } from '../scans/store'

/**
 * owr-s5-ov-c1 (design/finish-audit-2026-12-03/BLOCKS.md § 2 row C51, a BUG; the Owner 2026-12-04) — an andon call always reaches
 * someone. A call whose sender has no station (a phone with no department pick, a department with no station at the site, a tablet
 * placed at no station) was refused "Pick your department first" / "This department has no station…" / "This tablet stands at no
 * station…", and their fix said to call out loud. It goes to the SITE'S TEAM LEADERS now: a call row needs a station (its line routes
 * it: the type's responder team, else the leads of the line's teams, else the site's — ./store.ts respondersOf; the team leader's Team
 * card lists a problem or a team leader's ask on the team's baskets whatever its station — ../baskets/team.ts with ./routing.ts), so it
 * hangs on the first ACTIVE station (by code) of a team's line, in this order:
 *   1. the line of the basket's OWN team, for a call about a basket (the basket read's rule, baskets/store basketTeamOf; read in the
 *      tenant's system view: the floor role reads no OrderTeam). Who may see holds: that team's leader and tablets see their own
 *      basket's call, never another team's — for a basket that has a team no other team's line is tried, only a station on no
 *      team's line (none: today's refusal);
 *   2. the line of the caller's own team today;
 *   3. the line of the site's first active team (by code) that has a current lead;
 *   4. the site's first ACTIVE station (by code): a site with no team on a line.
 * Null when nothing is left (a site with no active station; a team's basket with no station of its own team or of nobody's): the
 * caller keeps today's refusal in words. A routed call books no waiting (only a fixed tablet's own station does, MES-148).
 *
 * The order is a list, not one station: a station carries one open call of a kind (the database), so a call about no basket takes the
 * first of the list that is FREE (./carry.ts), over the lines and then the whole site. Two people who need help are two calls.
 */
export async function carryingStations(caller: CommandCaller, context: FloorContext, call: { readonly bundleId: string | null; /** The sender's own station, when it is taken: its line first. */ readonly lineId?: string | null | undefined }): Promise<readonly string[]> {
  const basketTeam = call.bundleId ? await basketTeamIdOf(caller, call.bundleId) : null
  return caller.withClient(async (db: Reader) => {
    const stations = await db.station.findMany({ where: { siteId: context.siteId, status: 'ACTIVE' }, orderBy: [{ code: 'asc' }, { id: 'asc' }], select: { id: true, lineId: true } })
    const ofLine = (lineId: string | null | undefined): string[] => (lineId ? stations.filter((station) => station.lineId === lineId).map((station) => station.id) : [])
    const lineOf = async (teamId: string): Promise<string | null> => (await db.team.findUnique({ where: { id: teamId }, select: { lineId: true, siteId: true, status: true } }).then((team) => (team && team.siteId === context.siteId && team.status === 'ACTIVE' ? team.lineId : null)))
    if (basketTeam) {
      // A basket with a team: only that team's line (who may see), else a station on no team's line.
      const own = ofLine(await lineOf(basketTeam))
      if (own.length > 0) return own
      const teamLines = new Set((await db.team.findMany({ where: { siteId: context.siteId, status: 'ACTIVE', lineId: { not: null } }, select: { lineId: true } })).map((team) => team.lineId))
      return stations.filter((station) => station.lineId === null || !teamLines.has(station.lineId)).map((station) => station.id)
    }
    const day = businessDate(serverClock.now(), await siteTimeZone(db, context.siteId))
    const mine = await teamOfWorker(db, context.actorId, new Date(`${day}T00:00:00.000Z`))
    const led = await db.team.findMany({ where: { siteId: context.siteId, status: 'ACTIVE', lineId: { not: null }, members: { some: { isLead: true, until: null } } }, orderBy: [{ code: 'asc' }, { id: 'asc' }], select: { lineId: true } })
    return [...new Set([...ofLine(call.lineId), ...ofLine(mine ? await lineOf(mine) : null), ...led.flatMap((team) => ofLine(team.lineId)), ...stations.map((station) => station.id)])]
  })
}

/** The station a call about a basket (or a team leader's ask) hangs on: where the same call of that basket is open already, else the first. */
export async function routedStationOf(caller: CommandCaller, context: FloorContext, call: { readonly bundleId: string | null; readonly typeId?: string | undefined }): Promise<string | null> {
  const stations = await carryingStations(caller, context, call)
  const { bundleId, typeId } = call
  if (stations.length <= 1 || bundleId === null || !typeId || !isUuid(typeId)) return stations[0] ?? null
  const open = await caller.withClient((db: Reader) => db.helpCall.findFirst({ where: { stationId: { in: [...stations] }, typeId, bundleId, status: { in: ['SENT', 'SEEN', 'ON_THE_WAY'] } }, orderBy: [{ sentAt: 'asc' }, { id: 'asc' }], select: { stationId: true } }))
  return open?.stationId ?? stations[0] ?? null
}

/** The team a basket is with (the open team row that names it, else its order's team in charge); null: no order or no team. */
async function basketTeamIdOf(caller: CommandCaller, bundleId: string): Promise<string | null> {
  return systemView(caller).withClient(async (db: Reader) => {
    const bundle = await db.bundle.findUnique({ where: { id: bundleId }, select: { workOrderSizeId: true } })
    const cell = bundle ? await db.workOrderSize.findUnique({ where: { id: bundle.workOrderSizeId }, select: { salesOrderLineId: true } }) : null
    const line = cell?.salesOrderLineId ? await db.salesOrderLine.findUnique({ where: { id: cell.salesOrderLineId }, select: { orderId: true } }) : null
    if (!line) return null
    return basketTeamOf((await orderTeamsOf(db, [line.orderId])).get(line.orderId) ?? [], bundleId)
  })
}
