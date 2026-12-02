import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { newId } from '@nexus/factory-domain/core/ids'
import type { Grant, Permission } from '@nexus/factory-domain/core/permissions'
import { callerFor } from '../../../core/command'
import { SLOW_TEST_TIMEOUT_MS } from '../../../testing/timeouts'
import { useAbuseGuard } from '../../abuse/guard'
import { usePortalOptions } from '../../auth/portal/service'
import { freshGuard } from '../../auth/portal/testing/portal'
import { startHarness, type Harness } from '../../auth/sessions/testing/harness'
import { inTenant, partnerWorld, type PartnerWorld } from '../../search/partner/testing/world'
import { seedUuid } from '../../../../../../packages/factory-db/src/seeding'
import { officeConversations } from './conversations'
import { createOfficeGroup } from './groups'

/**
 * owr-b-42 (plan row 14; the Owner's end list 12, his yes 2026-12-02): a customer of EVERY company (no company of its own) gives a new
 * office group the company of the page it is made on, so another company's people do not see it; the maker needs the group right
 * in that company. The office through the command the route calls, on the factory-db seeds (two companies, A and B) and one more
 * customer with no company. Every name is made up. Run with `node scripts/factory/run-pg-tests.mjs platform/threads/chat/group-company`.
 *
 *   GC-1  made on company A's page: the group is company A's; A's sales sees it, B's sales does not
 *   GC-2  made with no page company (a session with none): no company, as before — every company's sales sees it
 *   GC-3  made on company B's page by a person whose group right is only in company A: refused (Customer not found.)
 *   GC-4  a customer of company A made on company B's page by a person over every company: the customer's own company wins
 */

let h: Harness
let world: PartnerWorld
const NS = 'owr-b-42-groups'
const ids = { shared: newId(), ownA: newId(), salesA: newId(), salesB: newId(), boss: newId() }
let companyB = ''

type Json = Record<string, any>
const admin = async <T = Json>(sql: string, values: unknown[] = []): Promise<T[]> => (await h.db.admin.query(sql, values)).rows as T[]
const READER = ['home.view', 'threads.read', 'threads.post', 'files.read', 'parties.view', 'orders.view']
const grant = (permissions: readonly string[], companies: Grant['companies']): Grant => ({ permissions: permissions as Permission[], companies, sites: 'all', parties: 'all' })
const as = (actorId: string, companies: Grant['companies'], page: string | null) =>
  callerFor(h.database, {
    audience: 'office',
    tenantId: world.tenantId,
    actorId,
    grants: [grant([...READER, 'threads.groups.manageOwn'], companies)],
    ...(page ? { companyId: page } : {}),
    requestId: newId(),
  })
const salesA = (page: string | null) => as(ids.salesA, [world.companyA], page)
const salesB = (page: string | null) => as(ids.salesB, [companyB], page)
const companyOfGroup = async (groupId: string): Promise<string | null> => (await admin<{ companyId: string | null }>(`SELECT "companyId"::text AS "companyId" FROM "ChatGroup" WHERE id = $1`, [groupId]))[0]!.companyId
const groupsSeenBy = async (caller: ReturnType<typeof as>): Promise<string[]> => (await officeConversations(caller, { tab: 'GROUPS', limit: 50 })).rows.map((row) => row.key.recordId)

beforeAll(async () => {
  h = await startHarness('owr_b42_groups')
  h.clock.set(new Date())
  freshGuard(h)
  world = await partnerWorld(h, NS)
  companyB = seedUuid(NS, 'company:B')
  // A customer of every company (no company of its own, as the seed's P1) and a customer of company A only.
  const party = `INSERT INTO "Party" (id, "tenantId", "companyId", code, kind, "legalName", roles, status, country) VALUES ($1, $2, $3, $4, 'ORGANISATION', $5, '{CUSTOMER}', 'ACTIVE', 'IT')`
  await admin(party, [ids.shared, world.tenantId, null, 'CUST-ALL-B42', 'Made-up Moto Club Everyone S.r.l.'])
  await admin(party, [ids.ownA, world.tenantId, world.companyA, 'CUST-A-B42', 'Made-up Moto Club of A S.r.l.'])
  await inTenant(h, world, async (client) => {
    for (const [id, name] of [
      [ids.salesA, 'Made-up Sales of A'],
      [ids.salesB, 'Made-up Sales of B'],
      [ids.boss, 'Made-up Boss of all'],
    ] as const) {
      await client.user.create({ data: { id, email: `${id.slice(-8)}.${NS}@example.com`, displayName: name, status: 'ACTIVE', audience: 'OFFICE', locale: 'en' }, select: { id: true } })
    }
  })
}, 600_000)

beforeEach(() => {
  freshGuard(h)
})

afterAll(async () => {
  useAbuseGuard(undefined)
  usePortalOptions({})
  await h?.close()
})

describe('owr-b-42: a new group on a customer of every company takes the page\'s company', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  it('GC-1: made on company A\'s page → company A\'s group; A\'s sales sees it, B\'s sales does not', async () => {
    const made = await createOfficeGroup(salesA(world.companyA), { partyId: ids.shared, name: 'Made-up Sizes of A', people: [] })
    expect(await companyOfGroup(made.group.key.recordId)).toBe(world.companyA)
    expect(await groupsSeenBy(salesA(world.companyA))).toContain(made.group.key.recordId)
    expect(await groupsSeenBy(salesB(companyB))).not.toContain(made.group.key.recordId)
  })

  it('GC-2: made with no page company → no company, as before: every company\'s sales sees it', async () => {
    const made = await createOfficeGroup(salesA(null), { partyId: ids.shared, name: 'Made-up Sizes of all', people: [] })
    expect(await companyOfGroup(made.group.key.recordId)).toBeNull()
    expect(await groupsSeenBy(salesB(companyB))).toContain(made.group.key.recordId)
  })

  it('GC-3: made on company B\'s page by a person whose group right is only in company A → refused, no group written', async () => {
    const before = await admin<{ n: number }>(`SELECT count(*)::int AS n FROM "ChatGroup" WHERE "partyId" = $1`, [ids.shared])
    await expect(createOfficeGroup(salesA(companyB), { partyId: ids.shared, name: 'Made-up Sizes refused', people: [] })).rejects.toThrow('Customer not found.')
    expect(await admin<{ n: number }>(`SELECT count(*)::int AS n FROM "ChatGroup" WHERE "partyId" = $1`, [ids.shared])).toEqual(before)
  })

  it('GC-4: a customer of company A, made on company B\'s page by a person over every company → the customer\'s own company', async () => {
    const made = await createOfficeGroup(as(ids.boss, 'all', companyB), { partyId: ids.ownA, name: 'Made-up Logos of A', people: [] })
    expect(await companyOfGroup(made.group.key.recordId)).toBe(world.companyA)
  })
})
