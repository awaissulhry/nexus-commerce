import { daysFrom } from '@nexus/factory-domain/calendars/dates'
import { inWords, NotFoundError, ValidationError } from '@nexus/factory-domain/core/errors'
import { businessDate, toUtcIso } from '@nexus/factory-domain/core/time'
import { capacityTiles } from '@nexus/factory-domain/planning/capacity/load'
import { PLANNING_VIEW } from '@nexus/factory-domain/planning/permissions'
import { CAPACITY_FILTERS, CAPACITY_VALUES, laneFacts, type CapacityFacts } from '@nexus/factory-domain/views/filters/lists/planning'
import { rowTest } from '@nexus/factory-domain/views/filters/spec'
import type { CommandCaller } from '../../../core/command'
import { actorOf } from '../../../core/context'
import { serverClock } from '../../../core/time'
import { asksOf } from '../../../platform/list-filters/where'
import { everyPartySiteFor, officeContextOf } from '../access'
import { readSettings } from '../settings/store'
import { CAPACITY_MAX_DAYS, type CapacityCellQuery, type CapacityQuery } from './contract'
import { capacityAnswer, capacityWorld, cellAnswer, periodOf } from './service'

/**
 * Capacity & load (B-W2a-16; PLN-115, PLN-116; design planning.capacity, SCR-123): planning.view over the site's company
 * and the site. Reads only; the numbers are counted on every read from the lanes' capacity rows, the calendars and the
 * open work orders (./service), so a calendar, capacity or work order change shows at the next read (the screens
 * listen to calendar.changed, planning.capacity_changed and the work order events).
 */

/** planning.view: every lane's available, booked and load per bucket over the period, and the tiles. */
export async function capacity(caller: CommandCaller, query: CapacityQuery) {
  const site = await everyPartySiteFor(caller, query.siteId, PLANNING_VIEW) // B-PR-07: mixes customers
  const asks = asksOf(actorOf(officeContextOf(caller)), CAPACITY_FILTERS, query.f) // N33
  const now = serverClock.now()
  const today = businessDate(now, site.timezone)
  return caller.withClient(async (client) => {
    const period = periodOf(await readSettings(client, site.id), today, query)
    const world = await capacityWorld(client, site, period, today)
    const answer = capacityAnswer(world, period)
    const passes = rowTest<typeof CAPACITY_FILTERS, CapacityFacts>(CAPACITY_FILTERS, asks, CAPACITY_VALUES, '')
    const lanes = asks.size === 0 ? answer.lanes : answer.lanes.filter((lane) => passes(laneFacts(lane)))
    return { ...answer, lanes, tiles: capacityTiles(lanes), bucket: period.bucket, asOf: toUtcIso(now) }
  })
}

/** planning.view: the work orders' operations booked on one lane between two days (the cell's DetailModal). */
export async function capacityCell(caller: CommandCaller, query: CapacityCellQuery) {
  const site = await everyPartySiteFor(caller, query.siteId, PLANNING_VIEW) // B-PR-07: mixes customers
  if (query.to < query.from) throw new ValidationError('The days end before they start.', [{ path: 'querystring/to', ...inWords('Give a last day on or after the first.', 'L’ultimo giorno è uguale al primo o dopo.') }], 'I giorni finiscono prima di iniziare.')
  if (daysFrom(query.from, query.to) + 1 > CAPACITY_MAX_DAYS) throw new ValidationError(`A capacity question covers at most ${CAPACITY_MAX_DAYS} days.`, [{ path: 'querystring/to', ...inWords(`At most ${CAPACITY_MAX_DAYS} days from the first.`, `Al massimo ${CAPACITY_MAX_DAYS} giorni dal primo.`) }], `La capacità si legge per al massimo ${CAPACITY_MAX_DAYS} giorni.`)
  const today = businessDate(serverClock.now(), site.timezone)
  return caller.withClient(async (client) => {
    const world = await capacityWorld(client, site, { from: query.from, to: query.to }, today)
    const state = world.lanes.find((lane) => lane.lane.kind === query.laneKind && lane.lane.id === query.laneId)
    if (!state) throw new NotFoundError(`${query.laneKind === 'LINE' ? 'Line' : 'Work centre'} not found on this site.`, query.laneKind === 'LINE' ? 'Questa linea non si trova in questo stabilimento.' : 'Questo centro di lavoro non si trova in questo stabilimento.')
    return cellAnswer(world, state, query.from, query.to)
  })
}
