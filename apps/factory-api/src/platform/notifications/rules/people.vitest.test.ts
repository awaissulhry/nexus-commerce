import { describe, expect, it, vi } from 'vitest'
import { newId } from '@nexus/factory-domain/core/ids'
import type { Permission } from '@nexus/factory-domain/core/permissions'
import type { RuleContext } from '../fan-out'

/** "Baskets free now": who is told when somebody leaves, and when nothing may be said. The baskets and the site's switch are stand-ins. */

const state = { open: true, baskets: ['b1', 'b2', 'b2'] as (string | null)[] }
vi.mock('../../../modules/people/privacy/worker-gate', () => ({ workerGatesFor: async () => ({ at: () => ({ open: state.open }) }) }))
vi.mock('../../../modules/production/terminal/timing', () => ({ openWorkOfWorkers: async (_: unknown, __: string, [worker]: string[]) => new Map([[worker, state.baskets.map((bundleId) => ({ bundleId }))]]) }))
const { PEOPLE_RULES } = await import('./people')

const [LEFT, LEADER, OTHER, TEAM, COMPANY, SITE, CASE, TENANT] = Array.from({ length: 8 }, () => newId()) as [string, string, string, string, string, string, string, string]
const event = { caseId: CASE, employeeId: LEFT, outcome: 'DONE', by: 'OFFICE' }

function context(over: { status?: string; leaders?: string[]; permissions?: Permission[]; member?: boolean } = {}): RuleContext {
  const permissions = over.permissions ?? (['home.view', 'workorders.view'] as Permission[])
  return {
    tx: {
      employee: { findUnique: async () => ({ firstName: 'Omar', lastName: 'Operator', status: over.status ?? 'LEFT', companyId: COMPANY, siteId: SITE }) },
      teamMember: {
        findFirst: async () => (over.member === false ? null : { teamId: TEAM, team: { name: 'Cutting team' } }),
        findMany: async () => (over.leaders ?? [LEADER]).map((userId) => ({ employee: { userId } })),
      },
      worker: { findMany: async () => [{ id: 'w', siteId: SITE, employeeId: LEFT }] },
    } as unknown as RuleContext['tx'],
    event: null,
    tenantId: TENANT,
    now: new Date(),
    reader: async (userId) => ({ actor: { audience: 'office', tenantId: TENANT, actorId: userId, grants: [{ permissions, companies: 'all', sites: 'all', parties: 'all' }] } }) as never,
    people: async () => [],
  }
}
const told = (raw: unknown, ctx: RuleContext) => PEOPLE_RULES[0]!.drafts(ctx, raw)

describe('baskets of somebody who left', () => {
  it('are told to every leader of the team they were in, each basket once', async () => {
    const drafts = await told(event, context({ leaders: [LEADER, OTHER, LEADER] }))
    expect(drafts.map((draft) => draft.userId)).toEqual([LEADER, OTHER])
    expect(drafts[0]).toMatchObject({ category: 'SYSTEM', messageKey: 'notifications.people.freeBaskets', record: { type: 'Team', id: TEAM, label: 'Cutting team' }, params: { title: 'Omar Operator', count: 2 } })
  })

  it('never where the site does not say who works on what, and never without a basket', async () => {
    state.open = false
    expect(await told(event, context())).toEqual([])
    state.open = true
    state.baskets = [null]
    expect(await told(event, context())).toEqual([])
    state.baskets = ['b1']
    expect(await told(event, context())).toHaveLength(1)
  })

  it('not for a leaving that was cancelled, a person who came back, or one of no team; and only to who may see the work', async () => {
    expect(await told({ ...event, outcome: 'CANCELLED' }, context())).toEqual([])
    expect(await told(event, context({ status: 'ACTIVE' }))).toEqual([])
    expect(await told(event, context({ member: false }))).toEqual([])
    expect(await told(event, context({ leaders: [] }))).toEqual([])
    expect(await told(event, context({ permissions: ['home.view'] as Permission[] }))).toEqual([])
  })
})
