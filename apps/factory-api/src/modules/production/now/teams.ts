import { NotFoundError } from '@nexus/factory-domain/core/errors'
import { can } from '@nexus/factory-domain/core/permissions'
import { toUtcIso } from '@nexus/factory-domain/core/time'
import { PRODUCTION_DISPATCH_VIEW } from '@nexus/factory-domain/production/dispatch/permissions'
import { nobodyHas } from '@nexus/factory-domain/production/now/rows'
import { compareWaiting } from '@nexus/factory-domain/production/now/waiting'
import type { CommandCaller } from '../../../core/command'
import { actorOf } from '../../../core/context'
import { serverClock } from '../../../core/time'
import { workerGatesFor } from '../../people/privacy/worker-gate'
import { officeOf } from '../calls/access'
import { systemView } from '../scans/access'
import type { Reader } from '../scans/store'
import { basketsNow, holdsNow, ordersOfBaskets, sitesOf } from './facts'
import { handsNow } from './hands'
import { peopleNow } from './people'

/**
 * GET /production/now/teams — every person of a site with the basket they have now, and the baskets nobody has, in ONE read (the page asked
 * one window for each face before). The office only, production.dispatch.view at the site.
 *
 *   people    what each person HAS now and since when, never how much they did; only where the site's floor records name workers and its gate
 *             lets the office see the names. Elsewhere `named` is false, and no person and no basket stands here: the page shows the teams
 *   waiting   the baskets at a step that nobody works on and nobody was given, on hold left out, in the order they are handed out
 *             (factory-domain production/now/waiting). A basket of a customer the reader does not reach is not there. No money.
 */
export async function teamsNow(caller: CommandCaller, siteId: string) {
  const context = officeOf(caller)
  const actor = actorOf(context)
  const now = serverClock.now()
  return systemView(caller).withClient(async (db: Reader) => {
    const sites = (await sitesOf(db, actor, siteId)).filter((site) => can(actor, PRODUCTION_DISPATCH_VIEW, { companyId: site.companyId, siteId: site.id }))
    if (sites.length === 0) throw new NotFoundError('Site not found.')
    const { facts } = await basketsNow(db, actor, sites, now)
    const hands = await handsNow(db, [siteId], facts, now)
    if (!hands.naming.has(siteId) || !(await workerGatesFor(db, [siteId])).at(siteId).open) return { named: false, asOf: toUtcIso(now), people: [], waiting: [] }
    const { holds } = await holdsNow(db, [], facts.map((fact) => fact.bundleId))
    const held = new Set(holds.flatMap((hold) => hold.bundleIds))
    const free = facts.filter((fact) => nobodyHas({ bundleId: fact.bundleId, departmentId: fact.department?.id ?? null, ready: fact.ready, state: fact.state, given: hands.givenOf.has(fact.bundleId), held: fact.onHold || held.has(fact.bundleId), since: null }))
    const orders = new Map((await ordersOfBaskets(db, [...new Set(free.flatMap((fact) => (fact.salesOrderId ? [fact.salesOrderId] : [])))])).map((order) => [order.id, order.number]))
    const waiting = free.map((fact) => ({
      bundleId: fact.bundleId,
      code: fact.code,
      size: fact.size,
      label: fact.label,
      number: (fact.salesOrderId ? orders.get(fact.salesOrderId) : undefined) ?? fact.workOrderNumber,
      departmentId: fact.department?.id ?? null,
      since: fact.since ? toUtcIso(fact.since) : null,
      due: fact.promised,
      late: fact.lateBy,
      first: fact.first,
      teams: fact.teams.map((team) => ({ id: team.id, name: team.name })),
    }))
    return {
      named: true,
      asOf: toUtcIso(now),
      people: (await peopleNow(db, sites, facts, hands, now)).map((person) => ({ ...person, works: person.works.map((basket) => ({ ...basket, since: toUtcIso(basket.since) })), free: person.works.length === 0 && person.given.length === 0 && !person.elsewhere })),
      waiting: waiting.sort(compareWaiting),
    }
  })
}
