import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { newId } from '@nexus/factory-domain/core/ids'
import type { Permission } from '@nexus/factory-domain/core/permissions'
import { templateOf } from '@nexus/factory-domain/auth/roles/templates'
import { whyMine } from '@nexus/factory-domain/insights/attention'
import { seed as seedCore } from '../../../../../packages/factory-db/seed/_core'
import { seed as seedReturns, type ReturnsSeed } from '../../../../../packages/factory-db/seed/returns'
import { SLOW_TEST_TIMEOUT_MS } from '../../testing/timeouts'
import { callerFor } from '../../core/command'
import { startHarness, type Harness } from '../../platform/auth/sessions/testing/harness'
import { SOURCES } from './sources'

/**
 * Whose turn is it with a return and with a repair, on a real database: the row stands with the people of the role that does the next act, and it
 * goes with the act. The rows are put as the office's commands leave them (their own tests are beside them). Made-up data.
 */
const NS = 'whose_turn'
let h: Harness
let T: string
let seed: ReturnsSeed
const admin = async <Row extends Record<string, unknown>>(sql: string, params: unknown[] = []): Promise<Row[]> => (await h.db.admin.query(sql, params)).rows as Row[]
/** Past the triggers: the row as its command leaves it. */
const put = (table: string, id: string, set: string) => admin(`DO $$ BEGIN SET LOCAL session_replication_role = replica; UPDATE "${table}" SET ${set} WHERE id = '${id}'; END $$`)

const ROLES = ['sales', 'production_manager', 'warehouse', 'quality_inspector', 'finance'] as const
type Who = (typeof ROLES)[number]
/** Who of the office has a row of this record on Today, and in which state. */
async function turns(kind: 'RETURN_TURN' | 'REPAIR_TURN', recordId: string, parties: 'all' | string[] = 'all'): Promise<Partial<Record<Who, string[]>>> {
  const out: Partial<Record<Who, string[]>> = {}
  for (const role of ROLES) {
    const actor = { audience: 'office' as const, tenantId: T, actorId: newId(), requestId: newId(), grants: [{ permissions: templateOf(role)!.permissions as Permission[], companies: 'all' as const, sites: 'all' as const, parties }] }
    const viewer = { actor, personId: actor.actorId, now: h.clock.now() } as never
    const answer = await SOURCES[kind]!({ caller: callerFor(h.database, actor), viewer })
    const rows = answer.candidates.filter((row) => row.record.id === recordId && whyMine(viewer, row) !== null)
    if (rows.length > 0) out[role] = rows.map((row) => row.state)
  }
  return out
}

beforeAll(async () => {
  h = await startHarness(NS)
  h.clock.set(new Date())
  await seedCore({ db: h.database, namespace: NS })
  seed = await seedReturns({ db: h.database, namespace: NS })
  T = (await admin<{ tenantId: string }>('SELECT "tenantId" FROM "ReturnAuthorisation" WHERE id = $1', [seed.inspectedReturnId]))[0]!.tenantId
}, 300_000)

afterAll(async () => h?.close())

describe('a return whose goods are here', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  const line = (set: string) => put('ReturnLine', seed.inspectedLineId, set)
  const here = () => turns('RETURN_TURN', seed.inspectedReturnId)

  it('stands with Sales from the grade to the decision', async () => {
    await put('ReturnAuthorisation', seed.inspectedReturnId, `status = 'RECEIVED', "inspectedAt" = NULL`)
    await line(`grade = NULL, disposition = NULL, "goodsOutcome" = NULL`)
    expect(await here()).toEqual({})
    await line(`grade = 'DAMAGED'`)
    expect(await here()).toEqual({ sales: ['DECIDE'] })
    // Somebody who follows other customers only has no row of it.
    expect(await turns('RETURN_TURN', seed.inspectedReturnId, [newId()])).toEqual({})
  })

  it('then with whoever does what was decided, until it is done', async () => {
    await put('ReturnAuthorisation', seed.inspectedReturnId, `status = 'INSPECTED', "inspectedAt" = now()`)
    await line(`disposition = 'REPLACE', "goodsOutcome" = 'SCRAP'`)
    expect(await here()).toEqual({ sales: ['REPLACE'] })
    await line(`disposition = 'RETURN_UNCHANGED', "goodsOutcome" = 'BACK_TO_CUSTOMER'`)
    expect(await here()).toEqual({ warehouse: ['NOTE'] })
    // "Repair": its repair is there already (the seed's); taken away, somebody must make it.
    await line(`disposition = 'REPAIR', "goodsOutcome" = 'REPAIR'`)
    expect(await here()).toEqual({})
    await put('RepairOrder', seed.repairId, `"returnLineId" = NULL`)
    expect(await here()).toEqual({ sales: ['REPAIR'], production_manager: ['REPAIR'] })
    await put('RepairOrder', seed.repairId, `"returnLineId" = '${seed.inspectedLineId}'`)
    await put('ReturnAuthorisation', seed.inspectedReturnId, `status = 'CLOSED', "closedAt" = now()`)
    await line(`disposition = 'REPLACE', "goodsOutcome" = 'SCRAP'`)
    expect(await here()).toEqual({})
  })
})

describe('a repair', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  const repair = (set: string) => put('RepairOrder', seed.repairId, set)
  const order = (id: string, status: string) => put('WorkOrder', id, `status = '${status}'`)
  const here = () => turns('REPAIR_TURN', seed.repairId)

  it('goes from hand to hand: the work order, the floor, the check, the way back', async () => {
    // Said on a return: no estimate is waited for. Production makes the work order.
    expect(await here()).toEqual({ production_manager: ['MAKE_ORDER'] })
    const [any] = await admin<{ id: string }>('SELECT id FROM "WorkOrder" WHERE "tenantId" = $1 ORDER BY id LIMIT 1', [T])
    await order(any!.id, 'DRAFT')
    await repair(`"workOrderId" = '${any!.id}'`)
    expect(await here()).toEqual({ production_manager: ['RELEASE'] })
    await order(any!.id, 'RELEASED')
    expect(await here()).toEqual({ sales: ['START'], production_manager: ['START'] })
    // The floor sews: nobody of the office waits for it here.
    await repair(`stage = 'IN_REPAIR'`)
    expect(await here()).toEqual({})
    await order(any!.id, 'COMPLETED')
    expect(await here()).toEqual({ sales: ['FINISH'], production_manager: ['FINISH'] })
    // Its safety check is a row of its own, with Quality.
    await repair(`stage = 'REPAIRED', "repairedAt" = now(), "safetyCheckRequired" = true`)
    expect(await here()).toEqual({})
    await repair(`"safetyCheckResult" = 'FAIL', "safetyCheckedAt" = now() + interval '1 minute'`)
    expect(await here()).toEqual({ sales: ['FAILED'], production_manager: ['FAILED'] })
    await repair(`"safetyCheckResult" = 'PASS'`)
    expect(await here()).toEqual({ warehouse: ['SEND'] })
    expect(await turns('REPAIR_TURN', seed.repairId, [newId()])).toEqual({})
    await repair(`stage = 'SHIPPED', "shippedAt" = now()`)
    expect(await here()).toEqual({})
  })
})
