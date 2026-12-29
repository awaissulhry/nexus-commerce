import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { newId } from '@nexus/factory-domain/core/ids'
import type { Permission } from '@nexus/factory-domain/core/permissions'
import { templateOf } from '@nexus/factory-domain/auth/roles/templates'
import { grainPermission } from '@nexus/factory-domain/auth/grains/grains'
import { whyMine } from '@nexus/factory-domain/insights/attention'
import { sectionLine } from '@nexus/factory-domain/insights-digest/digest'
import { seed as seedCore } from '../../../../../packages/factory-db/seed/_core'
import { seed as seedReturns, type ReturnsSeed } from '../../../../../packages/factory-db/seed/returns'
import { SLOW_TEST_TIMEOUT_MS } from '../../testing/timeouts'
import { callerFor } from '../../core/command'
import { startHarness, type Harness } from '../../platform/auth/sessions/testing/harness'
import { listStyles } from '../product/styles/styles'
import { digestContent } from './digest/content'
import { SOURCES } from './sources'
import { today } from './today'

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

const ROLES = ['owner', 'sales', 'production_manager', 'warehouse', 'quality_inspector', 'finance'] as const
type Who = (typeof ROLES)[number]
/** Who of the office has a row of this record on Today, and in which state. */
async function turns(kind: 'RETURN_TURN' | 'REPAIR_TURN' | 'NOTE_MISSING' | 'PRODUCT_PROTECTION', recordId: string, parties: 'all' | string[] = 'all'): Promise<Partial<Record<Who, string[]>>> {
  const out: Partial<Record<Who, string[]>> = {}
  for (const role of ROLES) {
    const actor = { audience: 'office' as const, tenantId: T, actorId: newId(), requestId: newId(), grants: [{ permissions: [...templateOf(role)!.permissions, ...templateOf(role)!.grains.map(grainPermission)] as Permission[], companies: 'all' as const, sites: 'all' as const, parties }] }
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
    expect(await here()).toEqual({ owner: ['DECIDE'], sales: ['DECIDE'] })
    // Somebody who follows other customers only has no row of it.
    expect(await turns('RETURN_TURN', seed.inspectedReturnId, [newId()])).toEqual({})
  })

  it('then with who carries on what was decided, until it is done; an act nobody could finish calls nobody', async () => {
    await put('ReturnAuthorisation', seed.inspectedReturnId, `status = 'INSPECTED', "inspectedAt" = now()`)
    await line(`disposition = 'REPLACE', "goodsOutcome" = 'SCRAP'`)
    expect(await here()).toEqual({ owner: ['REPLACE'], sales: ['REPLACE'] })
    // No size: the press would be refused, so no row that never goes.
    const [{ size }] = (await admin<{ size: string }>('SELECT size FROM "ReturnLine" WHERE id = $1', [seed.inspectedLineId])) as [{ size: string }]
    await line('size = NULL')
    expect(await here()).toEqual({})
    await line(`size = '${size}'`)
    await line(`disposition = 'RETURN_UNCHANGED', "goodsOutcome" = 'BACK_TO_CUSTOMER'`)
    expect(await here()).toEqual({ owner: ['NOTE'], warehouse: ['NOTE'] })
    // "Repair": its repair is there already (the seed's); taken away, somebody must make it.
    await line(`disposition = 'REPAIR', "goodsOutcome" = 'REPAIR'`)
    expect(await here()).toEqual({})
    await put('RepairOrder', seed.repairId, `"returnLineId" = NULL`)
    expect(await here()).toEqual({ owner: ['REPAIR'], sales: ['REPAIR'] })
    await put('RepairOrder', seed.repairId, `"returnLineId" = '${seed.inspectedLineId}'`)
    await put('ReturnAuthorisation', seed.inspectedReturnId, `status = 'CLOSED', "closedAt" = now()`)
    await line(`disposition = 'REPLACE', "goodsOutcome" = 'SCRAP'`)
    expect(await here()).toEqual({})
  })
})

describe('a repair', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  const repair = (set: string) => put('RepairOrder', seed.repairId, set)
  const order = (id: string, status: string) => put('WorkOrder', id, `status = '${status}'`)
  const estimateId = newId()
  const here = () => turns('REPAIR_TURN', seed.repairId)

  it('goes from hand to hand: the work order, the floor, the check, the way back', async () => {
    // Nobody said that it came, and the floor sews it already.
    const [first] = await admin<{ id: string }>('SELECT id FROM "WorkOrder" WHERE "tenantId" = $1 ORDER BY id LIMIT 1', [T])
    await repair(`stage = 'AWAITING_GOODS', "receivedAt" = NULL, "workOrderId" = '${first!.id}'`)
    await order(first!.id, 'IN_PROGRESS')
    await put('WorkOrder', first!.id, `"updatedAt" = now() - interval '1 hour'`)
    expect(await here()).toEqual({ owner: ['RECEIVE'], warehouse: ['RECEIVE'] })
    await repair(`stage = 'RECEIVED', "receivedAt" = now(), "workOrderId" = NULL`)
    // Nobody agreed on it yet: its estimate is a price, so only who sees prices is called (the page lets the others ask them).
    await repair('"returnLineId" = NULL')
    expect(await here()).toEqual({ owner: ['ESTIMATE'] })
    await admin(`DO $$ BEGIN SET LOCAL session_replication_role = replica; INSERT INTO "RepairEstimate" (id, "tenantId", "companyId", "siteId", "partyId", "repairId", revision, status, currency, version, "createdAt", "updatedAt", "createdById") SELECT '${estimateId}', "tenantId", "companyId", "siteId", "partyId", id, 1, 'DECLINED', 'EUR', 1, now(), now(), "createdById" FROM "RepairOrder" WHERE id = '${seed.repairId}'; END $$`)
    await repair(`stage = 'ESTIMATED'`)
    // The customer said no: Sales talks to them first.
    expect(await here()).toEqual({ owner: ['DECLINED'], sales: ['DECLINED'] })
    await put('RepairEstimate', estimateId, `status = 'WITHDRAWN'`)
    await repair(`stage = 'RECEIVED', "returnLineId" = '${seed.inspectedLineId}'`)
    // Said on a return: no estimate is waited for. Production makes the work order.
    expect(await here()).toEqual({ owner: ['MAKE_ORDER'], production_manager: ['MAKE_ORDER'] })
    const [any] = await admin<{ id: string }>('SELECT id FROM "WorkOrder" WHERE "tenantId" = $1 ORDER BY id LIMIT 1', [T])
    await order(any!.id, 'DRAFT')
    await repair(`"workOrderId" = '${any!.id}'`)
    expect(await turns('REPAIR_TURN', any!.id)).toEqual({ owner: ['RELEASE'], production_manager: ['RELEASE'] })
    await order(any!.id, 'RELEASED')
    // Released: it waits for the floor. Begun or done, the work order moves its repair by itself in seconds; one that stayed behind calls who makes
    // work orders.
    expect(await here()).toEqual({})
    const changed = (status: string, minutes: number) => put('WorkOrder', any!.id, `status = '${status}', "updatedAt" = '${h.clock.now().toISOString()}'::timestamptz - ${minutes} * interval '1 minute'`)
    await changed('IN_PROGRESS', 0)
    expect(await here()).toEqual({})
    await changed('IN_PROGRESS', 10)
    expect(await here()).toEqual({ owner: ['START'], production_manager: ['START'] })
    await repair(`stage = 'IN_REPAIR'`)
    expect(await here()).toEqual({})
    await changed('COMPLETED', 0)
    expect(await here()).toEqual({})
    await changed('COMPLETED', 10)
    expect(await here()).toEqual({ owner: ['FINISH'], production_manager: ['FINISH'] })
    // Its safety check is a row of its own, with Quality.
    await repair(`stage = 'REPAIRED', "repairedAt" = now(), "safetyCheckRequired" = true`)
    expect(await here()).toEqual({})
    await repair(`"safetyCheckResult" = 'FAIL', "safetyCheckedAt" = now() + interval '1 minute'`)
    expect(await here()).toEqual({ owner: ['FAILED'], production_manager: ['FAILED'] })
    // Back in repair: the done work order is of the round before. The new one, made after it, is not asked for again when it is done.
    await repair(`stage = 'IN_REPAIR', "repairedAt" = NULL`)
    await admin(`DO $$ BEGIN SET LOCAL session_replication_role = replica; INSERT INTO "RepairStageEvent" (id, "tenantId", "siteId", "repairId", "fromStage", stage, "repairVersion", at, "requestId", "createdAt") SELECT '${newId()}', "tenantId", "siteId", id, 'REPAIRED', 'IN_REPAIR', version + 50, now(), 'seed', now() FROM "RepairOrder" WHERE id = '${seed.repairId}'; END $$`)
    expect(await here()).toEqual({ owner: ['MAKE_ORDER'], production_manager: ['MAKE_ORDER'] })
    await put('WorkOrder', any!.id, `"createdAt" = now() + interval '1 second'`)
    expect(await here()).toEqual({ owner: ['FINISH'], production_manager: ['FINISH'] })
    await repair(`stage = 'REPAIRED', "repairedAt" = now()`)
    await repair(`"safetyCheckResult" = 'PASS'`)
    expect(await here()).toEqual({ owner: ['SEND'], warehouse: ['SEND'] })
    expect(await turns('REPAIR_TURN', seed.repairId, [newId()])).toEqual({})
    await repair(`stage = 'SHIPPED', "shippedAt" = now()`)
    expect(await here()).toEqual({})
  })
})

describe('packed goods without their delivery note', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  it('stand with who writes it from the last box to the note; not when they travel without one', async () => {
    const [shipment] = await admin<{ id: string }>(`SELECT s.id FROM "Shipment" s JOIN "Ddt" d ON d."shipmentId" = s.id WHERE s."tenantId" = $1 ORDER BY s.id LIMIT 1`, [T])
    const id = shipment!.id
    const here = () => turns('NOTE_MISSING', id)
    await put('Shipment', id, `status = 'PACKED', "shippedAt" = NULL, "deliveredAt" = NULL`)
    expect(await here()).toEqual({})
    // Its note is annulled: it needs a new one.
    await admin(`DO $$ BEGIN SET LOCAL session_replication_role = replica; INSERT INTO "DdtCancellation" (id, "tenantId", "siteId", "partyId", "ddtId", reason, "cancelledAt") SELECT gen_random_uuid(), d."tenantId", d."siteId", d."partyId", d.id, 'The wrong weight.', now() FROM "Ddt" d WHERE d."shipmentId" = '${id}' AND NOT EXISTS (SELECT 1 FROM "DdtCancellation" c WHERE c."ddtId" = d.id); END $$`)
    expect(await here()).toEqual({ owner: ['PACKED'], warehouse: ['PACKED'] })
    expect(await turns('NOTE_MISSING', id, [newId()])).toEqual({})
    await put('Shipment', id, `"ddtRequired" = false`)
    expect(await here()).toEqual({})
    await put('Shipment', id, `"ddtRequired" = true, status = 'DRAFT'`)
    expect(await here()).toEqual({})
  })
})

describe('products nobody spoke about yet', { timeout: SLOW_TEST_TIMEOUT_MS }, () => {
  // The seed's own liner: said "no" without a reason, and nobody can tell from its name. Here only what each test says is so.
  beforeAll(async () => {
    await admin(`DO $$ BEGIN SET LOCAL session_replication_role = replica; UPDATE "Style" SET "ppeCategory" = 'CATEGORY_II' WHERE "ppeCategory" = 'NOT_PPE'; END $$`)
  })

  it('stand with who edits the products, one row with their number, until the last one is answered; for everybody else they are no news', async () => {
    const styles = await admin<{ id: string; company: string | null }>(`SELECT id, "companyId" AS company FROM "Style" WHERE "tenantId" = $1 AND status <> 'ARCHIVED' ORDER BY code LIMIT 2`, [T])
    expect(styles).toHaveLength(2)
    // A product of every company stands in the first company's row.
    const [first] = await admin<{ id: string }>(`SELECT id FROM "Company" WHERE "tenantId" = $1 ORDER BY code LIMIT 1`, [T])
    const row = first!.id
    const said = (id: string, yes: boolean) => put('Style', id, `"companyId" = NULL, "protectionSaid" = ${yes}, "ppeCategory" = 'CATEGORY_II', "ppeStandard" = NULL, "ppeClass" = NULL`)
    for (const { id } of styles) await said(id, true)
    expect(await turns('PRODUCT_PROTECTION', row)).toEqual({})
    for (const { id } of styles) await said(id, false)
    expect(await turns('PRODUCT_PROTECTION', row)).toEqual({ owner: ['OPEN'], production_manager: ['OPEN'] })

    // As the owner reads it on Today: their own act, no alert with its "Acknowledge".
    const owner = { audience: 'office' as const, tenantId: T, actorId: newId(), requestId: newId(), grants: [{ permissions: [...templateOf('owner')!.permissions] as Permission[], companies: 'all' as const, sites: 'all' as const, parties: 'all' as const }] } as never
    const read = async () => (await today(callerFor(h.database, owner), { category: 'APPROVAL', limit: 500 } as never)).items.filter((item) => item.kind === 'PRODUCT_PROTECTION')
    const [mine] = await read()
    expect(mine).toMatchObject({ sentence: '2 products: do they protect the rider?', decide: 'OPEN', words: { sentence: { key: 'PRODUCT_PROTECTION.OPEN', params: { count: 2 } } }, actions: { verbs: [] } })
    await said(styles[0]!.id, true)
    expect((await read()).map((item) => item.sentence)).toEqual(['1 product: does it protect the rider?'])
    await said(styles[1]!.id, true)
    expect(await read()).toEqual([])

    // Somebody said "no" without a reason, and it can protect: for who edits it and keeps the declarations, a row of its own.
    await put('Style', styles[0]!.id, `"ppeCategory" = 'NOT_PPE', name = 'Race Boots (made up)', "productType" = 'OTHER'`)
    const [again] = await read()
    expect(again).toMatchObject({ state: 'SAID_NO', sentence: '1 product can protect the rider, and somebody said no without a reason: look once more.', words: { sentence: { key: 'PRODUCT_PROTECTION.SAID_NO', params: { count: 1 } } } })
    await said(styles[1]!.id, false)
    expect((await read()).map((item) => item.state).sort()).toEqual(['OPEN', 'SAID_NO'])
    const turnsNow = await turns('PRODUCT_PROTECTION', row)
    expect(turnsNow.owner!.sort()).toEqual(['OPEN', 'SAID_NO'])
    for (const { id } of styles) await said(id, true)
  })

  it('where two companies have some, each has its row with its name, its number and its own list; the morning mail says what waits', async () => {
    const [one, two] = await admin<{ id: string; code: string }>(`SELECT id, code FROM "Company" WHERE "tenantId" = $1 ORDER BY code LIMIT 2`, [T])
    const styles = await admin<{ id: string }>(`SELECT id FROM "Style" WHERE "tenantId" = $1 AND status <> 'ARCHIVED' ORDER BY code LIMIT 3`, [T])
    expect([one, two, ...styles].filter(Boolean)).toHaveLength(5)
    const of = (id: string, company: string | null, yes: boolean) => put('Style', id, `"companyId" = ${company ? `'${company}'` : 'NULL'}, "brandPartyId" = NULL, "protectionSaid" = ${yes}, "ppeCategory" = 'CATEGORY_II', "ppeStandard" = NULL, "ppeClass" = NULL`)
    const owner = { audience: 'office' as const, tenantId: T, actorId: newId(), requestId: newId(), grants: [{ permissions: [...templateOf('owner')!.permissions] as Permission[], companies: 'all' as const, sites: 'all' as const, parties: 'all' as const }] } as never
    const caller = callerFor(h.database, owner)
    const rows = async () => (await today(caller, { category: 'APPROVAL', limit: 500 } as never)).items.filter((item) => item.kind === 'PRODUCT_PROTECTION').map((item) => ({ company: item.record.id, state: item.state, count: Number(item.words.sentence.params.count) })).sort((a, b) => (a.company === one!.id ? -1 : 1) - (b.company === one!.id ? -1 : 1))
    const list = async (f: string) => (await listStyles(caller, { status: 'OPEN', limit: 200, f } as never)).styles.map((style) => style.id).sort()
    await of(styles[0]!.id, one!.id, false)
    await of(styles[1]!.id, two!.id, false)
    await of(styles[2]!.id, null, true)
    expect(await rows()).toEqual([{ company: one!.id, state: 'OF_COMPANY', count: 1 }, { company: two!.id, state: 'OF_COMPANY', count: 1 }])
    // A product that every company makes stands in each list, and is counted in each: the number is what the list shows.
    await of(styles[2]!.id, null, false)
    for (const row of await rows()) {
      const shown = await list(`ppe:NOT_SAID;company:${row.company}`)
      expect([shown.length, row.count]).toEqual([2, 2])
      expect(shown).toContain(styles[2]!.id)
    }
    const mail = await digestContent(caller, owner, { companyIds: [one!.id, two!.id], everyCompany: true, timeZone: 'Europe/Rome' }, ['APPROVALS'], [], h.clock.now())
    expect(sectionLine(mail.sections[0]!, 'en')).toContain(`2 products without an answer on protection (${one!.code})`)
    expect(sectionLine(mail.sections[0]!, 'it')).toContain(`2 prodotti senza risposta sulla protezione (${two!.code})`)
    // One company left with some: one row, without a name, and the whole list.
    await of(styles[1]!.id, two!.id, true)
    expect(await rows()).toEqual([{ company: one!.id, state: 'OPEN', count: 2 }])
    expect(await list('ppe:NOT_SAID')).toEqual([styles[0]!.id, styles[2]!.id].sort())
  })
})
