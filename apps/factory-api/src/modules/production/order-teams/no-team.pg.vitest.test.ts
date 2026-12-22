import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { newId } from '@nexus/factory-domain/core/ids'
import { startFloorDay, type FloorDay, type Json } from '../testing/floor-day-world'
import { callerFor, command } from '../../../core/command'
import type { RequestContext } from '../../../core/context'
import { giveToOnlyTeam, onlyTeamAt } from './no-team'

/**
 * An order no team has: the Teams page and the menu's number count it also when its lines name no site (every order from the customer's
 * portal), the team leader's phone lists its baskets and gives them out, and at the print it goes to the site's only team. The app's real
 * routes on a throwaway PostgreSQL (`node scripts/factory/run-pg-tests.mjs modules/production/order-teams/no-team`).
 */

let day: FloorDay

beforeAll(async () => {
  day = await startFloorDay('no-team')
  day.sessions['manager'] = day.office(['workorders.view', 'orders.view', 'production.teams.assign'])
  day.sessions['otherBrand'] = day.office(['workorders.view', 'orders.view'], { parties: ['0190f0e2-0000-7000-8000-000000000009'] })
  // The order as it comes from the portal: its lines name no site, and no team has it.
  await day.replica('UPDATE "SalesOrderLine" SET "siteId" = NULL WHERE "orderId" = $1', [day.ids.orderId])
  await day.replica('UPDATE "OrderTeam" SET "endedAt" = now() WHERE "salesOrderId" = $1 AND "endedAt" IS NULL', [day.ids.orderId])
  // The order is not started here: Confirmed and in production are both on the list.
  await day.replica(`UPDATE "SalesOrder" SET status = 'IN_PRODUCTION' WHERE id = $1`, [day.ids.orderId])
}, 600_000)

afterAll(async () => day?.close(), 60_000)

const team = () => day.ok('lead', 'GET', '/production/baskets/team')
const board = (session = 'manager', siteId = day.ids.siteA1) => day.ok(session, 'GET', `/production/teams/board?siteId=${siteId}`)
const waitingOn = (answer: Json): string[] => (answer.columns[0].orders as Json[]).map((order) => order.orderId)
const orderOf = (answer: Json): Json | undefined => (answer.orders as Json[]).find((order) => order.salesOrderId === day.ids.orderId)
const menu = async (session = 'manager', siteId = day.ids.siteA1) => (await day.ok(session, 'GET', `/shell/nav-counts?siteId=${siteId}`)).teams as number

/** The order as another work order site makes it, or with none. */
const withWorkOrders = async (sql: string, work: () => Promise<void>): Promise<void> => {
  const rows = await day.admin<{ id: string; status: string }>(`SELECT DISTINCT w.id::text AS id, w.status::text AS status FROM "WorkOrder" w JOIN "WorkOrderSize" s ON s."workOrderId" = w.id JOIN "SalesOrderLine" l ON l.id = s."salesOrderLineId" WHERE l."orderId" = $1`, [day.ids.orderId])
  for (const row of rows) await day.replica(sql, [row.id])
  try {
    await work()
  } finally {
    for (const row of rows) await day.replica('UPDATE "WorkOrder" SET status = $2::"WorkOrderStatus" WHERE id = $1', [row.id, row.status])
  }
}

describe('the office is told', () => {
  it('the Teams page lists an order whose lines name no site at the site that makes it, and counts it; the menu says the same number', async () => {
    const answer = await board()
    expect(waitingOn(answer)).toContain(day.ids.orderId)
    expect(answer.counts.noTeam).toBe(waitingOn(answer).length)
    expect(await menu()).toBe(answer.counts.noTeam)
    // Another customer's reader sees none of it.
    expect(waitingOn(await board('otherBrand'))).not.toContain(day.ids.orderId)
  })

  it('with no work order yet it waits at the making site, never at an office or a store', async () => {
    await withWorkOrders(`UPDATE "WorkOrder" SET status = 'CANCELLED' WHERE id = $1`, async () => {
      expect(waitingOn(await board())).toContain(day.ids.orderId)
      const [site] = await day.admin<{ kind: string }>('SELECT kind::text AS kind FROM "Site" WHERE id = $1', [day.ids.siteA1])
      await day.replica(`UPDATE "Site" SET kind = 'WAREHOUSE' WHERE id = $1`, [day.ids.siteA1])
      try {
        expect(waitingOn(await board())).not.toContain(day.ids.orderId)
      } finally {
        await day.replica('UPDATE "Site" SET kind = $2::"SiteKind" WHERE id = $1', [day.ids.siteA1, site!.kind])
      }
    })
  })
})

describe("the team leader's phone", () => {
  it('has the people of the team, and the baskets of the order no team has, said as such', async () => {
    const answer = await team()
    const names = (answer.people as Json[]).length
    expect(names).toBeGreaterThan(0)
    expect(orderOf(answer)).toMatchObject({ noTeam: true })
    expect((orderOf(answer)!.baskets as Json[]).length).toBeGreaterThan(0)
    // With no order at all the people are still there.
    await day.replica('UPDATE "SalesOrder" SET "floorRestricted" = true, "floorRestrictedAt" = now() WHERE "tenantId" = $1', [day.ids.tenant])
    try {
      const none = await team()
      expect(none.orders).toEqual([])
      expect(none.empty).toMatch(/no order yet/)
      expect(none.people).toHaveLength(names)
    } finally {
      await day.replica('UPDATE "SalesOrder" SET "floorRestricted" = false, "floorRestrictedAt" = NULL WHERE "tenantId" = $1', [day.ids.tenant])
    }
  })

  it('the leader gives one of its baskets, then the whole order, and takes the order back', async () => {
    const [one, two] = [await day.basket(), await day.basket()]
    await day.ok('lead', 'POST', '/production/dispatch/assignments', { workerId: day.ids.operator, bundleIds: [one.id] }, 201)
    const given = (orderOf(await team())!.baskets as Json[]).find((row) => row.bundleId === one.id)
    expect(given!.givenTo).not.toBeNull()
    const whole = await day.ok('lead', 'POST', `/production/dispatch/orders/${day.ids.orderId}/give`, { workerId: day.ids.operator }, 201)
    expect((whole.gives as Json[]).flatMap((row) => row.bundleIds as string[])).toContain(two.id)
    expect((orderOf(await team())!.baskets as Json[]).filter((row) => row.givenTo === null && row.state === 'WAITING').map((row) => row.bundleId)).not.toContain(two.id)
  })

  it("another team's order stays off this phone; a restricted order without a team too", async () => {
    const other = newId()
    await day.replica(`INSERT INTO "Team" (id, "tenantId", "companyId", "siteId", code, name) VALUES ($1, $2, $3, $4, 'NT-2', 'Line Two')`, [other, day.ids.tenant, day.ids.companyA, day.ids.siteA1])
    const row = newId()
    await day.replica(`INSERT INTO "OrderTeam" (id, "tenantId", "companyId", "partyId", "siteId", "salesOrderId", "teamId", "inCharge") VALUES ($1, $2, $3, $4, $5, $6, $7, true)`, [row, day.ids.tenant, day.ids.companyA, day.ids.partyId, day.ids.siteA1, day.ids.orderId, other])
    try {
      expect(orderOf(await team())).toBeUndefined()
      expect((await day.call('lead', 'POST', `/production/dispatch/orders/${day.ids.orderId}/give`, { workerId: day.ids.operator })).statusCode).toBe(409)
    } finally {
      await day.replica('DELETE FROM "OrderTeam" WHERE id = $1', [row])
      await day.replica('DELETE FROM "Team" WHERE id = $1', [other])
    }
    await day.replica('UPDATE "SalesOrder" SET "floorRestricted" = true, "floorRestrictedAt" = now() WHERE id = $1', [day.ids.orderId])
    try {
      expect(orderOf(await team())).toBeUndefined()
      expect((await day.call('lead', 'POST', `/production/dispatch/orders/${day.ids.orderId}/give`, { workerId: day.ids.operator })).statusCode).toBe(409)
    } finally {
      await day.replica('UPDATE "SalesOrder" SET "floorRestricted" = false, "floorRestrictedAt" = NULL WHERE id = $1', [day.ids.orderId])
    }
  })
})

describe("the site's only team", () => {
  const order = () => ({ id: day.ids.orderId, companyId: day.ids.companyA, partyId: day.ids.partyId })
  const caller = () => callerFor(day.h.database, { ...day.sessions['manager'], requestId: 'only-team-test' } as unknown as RequestContext)
  const openTeams = () => day.admin<{ teamId: string; givenBy: string; inCharge: boolean }>('SELECT "teamId"::text AS "teamId", "givenBy"::text AS "givenBy", "inCharge" FROM "OrderTeam" WHERE "salesOrderId" = $1 AND "endedAt" IS NULL', [day.ids.orderId])

  it('one open team that takes orders gets the order at the print; two, or a no: nobody; who already has it keeps it; the take-off is the usual one', async () => {
    const all = await day.admin<{ id: string }>(`SELECT id::text AS id FROM "Team" WHERE "siteId" = $1 AND status = 'ACTIVE' AND "takesOrders"`, [day.ids.siteA1])
    const others = all.filter((row) => row.id !== day.ids.teamA).map((row) => row.id)
    await day.replica(`UPDATE "Team" SET "takesOrders" = false WHERE id = ANY($1::uuid[])`, [others])
    const give = (leaveOut = false, sites = [day.ids.siteA1]) => command(caller(), { name: 'test.giveToOnlyTeam', input: { leaveOut } }, async (tools) => { const team = await giveToOnlyTeam(tools, order(), sites, { actorId: (day.sessions['manager'] as { actorId: string }).actorId, leaveOut }); if (!team) tools.audit({ action: 'test.nothing', recordType: 'SalesOrder', recordId: day.ids.orderId, companyId: day.ids.companyA, after: { given: false } }); return team }).then((answer) => answer.result)

    expect(await give(true)).toBeNull()
    expect(await give(false, [])).toBeNull()
    expect(await openTeams()).toEqual([])
    expect(await give()).toMatchObject({ id: day.ids.teamA })
    expect(await openTeams()).toEqual([{ teamId: day.ids.teamA, givenBy: 'USER', inCharge: true }])
    // It has a team now: a second print, a repeat, changes nothing; the leader's phone has it as the team's own.
    expect(await give()).toBeNull()
    expect(orderOf(await team())).toMatchObject({ noTeam: false })
    expect(waitingOn(await board())).not.toContain(day.ids.orderId)

    // The Undo of the print window: the order's teams with nobody.
    const teams = await day.ok('manager', 'GET', `/production/orders/${day.ids.orderId}/teams`)
    expect(teams.rows).toHaveLength(1)
    await day.ok('manager', 'PUT', `/production/orders/${day.ids.orderId}/teams`, { version: teams.version, rows: [] })
    expect(await openTeams()).toEqual([])

    // Two teams take orders: a person chooses.
    const second = newId()
    await day.replica(`INSERT INTO "Team" (id, "tenantId", "companyId", "siteId", code, name) VALUES ($1, $2, $3, $4, 'NT-3', 'Line Three')`, [second, day.ids.tenant, day.ids.companyA, day.ids.siteA1])
    expect(await onlyTeam()).toBeNull()
    await day.replica('DELETE FROM "Team" WHERE id = $1', [second])
    expect(await onlyTeam()).toMatchObject({ id: day.ids.teamA })
    // The one team takes no new order now.
    await day.replica('UPDATE "Team" SET "takesNewOrders" = false WHERE id = $1', [day.ids.teamA])
    expect(await onlyTeam()).toBeNull()
  })

  const onlyTeam = () => caller().withClient((client) => onlyTeamAt(client, order(), [day.ids.siteA1]))
})
