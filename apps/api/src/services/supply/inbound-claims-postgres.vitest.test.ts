/**
 * No piece is claimed from the supplier twice: Quality check › "Claim to supplier", a scrap, a problem written by hand and a claim
 * opened again, through the real routes on a REAL multi-connection PostgreSQL. (On one connection the presses queue up by themselves.)
 *
 * Before, a scrap wrote its own problem for pieces that stood in a claim already, so the supplier was asked twice for them.
 *
 * Needs NEXUS_TEST_CONCURRENT_PG_URL (scripts/run-real-postgres-tests.mjs); SKIPS without it. Invented rows only; nothing is sent.
 */
import Fastify, { type FastifyInstance } from 'fastify'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { CONCURRENT_PG_ENV, concurrentDatabase, concurrentDatabaseUrl } from '../../test-support/concurrent-database.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../../lib/workspace-context.js'

let database: Awaited<ReturnType<typeof concurrentDatabase>>
vi.mock('../../db.js', async () => {
  const { contextualDatabase } = await import('../../lib/database-context.js')
  let wrapped: Record<string, unknown> | null = null
  return { default: new Proxy({} as Record<string, unknown>, { get: (_t, property) => (wrapped ??= contextualDatabase(database.client as never) as unknown as Record<string, unknown>)[property as string] }) }
})
vi.mock('../../lib/queue.js', async () => (await import('../../test-support/fake-queue-module.js')).fakeQueueModule())

const business = { workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: ['OWNER'] }
const other = { ...business, workspaceId: 'test-second-business' }
let now = business
const inside = <T>(work: () => Promise<T>) => withWorkspace(business, work)
const flagBefore = process.env.NEXUS_WORKSPACES_ENABLED

type Line = { id: string; sku: string }
type Ask = { line: Line; ship: string; quantity: number; seen?: number; from?: 'HELD' | 'FAILED' }

describe.skipIf(!concurrentDatabaseUrl())(`no piece is claimed twice (needs ${CONCURRENT_PG_ENV})`, () => {
  let app: FastifyInstance
  let made = 0
  const db = () => database.client as any
  const post = (url: string, payload: Record<string, unknown>) => app.inject({ method: 'POST', url: `/api/fulfillment/inbound${url}`, payload })
  const claim = (asks: Ask[], key: string, reason = 'Seam open') => post('/qc-claim', { reason, idempotencyKey: key, lines: asks.map((a) => ({ shipmentId: a.ship, itemId: a.line.id, from: a.from ?? 'HELD', quantity: a.quantity, expectedQuantity: a.seen ?? a.quantity })) })
  const scrap = (ship: string, line: Line, body: Record<string, unknown>) => post(`/${ship}/items/${line.id}/scrap`, { from: 'HELD', reason: 'Torn', ...body })
  const step = (id: string, payload: Record<string, unknown>) => app.inject({ method: 'PATCH', url: `/api/fulfillment/inbound/discrepancies/${id}`, payload })

  /** A delivery of a supplier with one line for each number of pieces on hold. */
  const delivery = (held: number[], over: { supplier?: boolean; failed?: number } = {}) => inside(async () => {
    made += 1
    const n = made, supplier = await db().supplier.create({ data: { name: `Test supplier ${n}` } })
    const ship = await db().inboundShipment.create({ data: {
      type: 'SUPPLIER', status: 'RECEIVING', reference: `TEST-CLAIM-${n}`, warehouseId: 'cl-wh', supplierId: over.supplier === false ? null : supplier.id,
      items: { create: held.map((h, i) => ({ sku: `TEST-CLAIM-${n}-${i}`, productId: `cl-p`, quantityExpected: 20, quantityReceived: h + (over.failed ?? 0), quantityHeld: h, quantityFailed: over.failed ?? 0, qcStatus: h ? 'HOLD' : 'FAIL', unitCostCents: i === 1 ? null : 1000, photoUrls: [`https://photos.test/${n}-${i}.jpg`] })) },
    }, include: { items: { orderBy: { sku: 'asc' } } } })
    return { ship: ship.id as string, lines: ship.items as Line[], supplier: supplier as { id: string; name: string } }
  })
  /** Every problem of a delivery with its pieces: "what the supplier is asked for". */
  const asked = (ship: string) => inside(async () => (await db().inboundDiscrepancy.findMany({ where: { inboundShipmentId: ship }, include: { claimLines: { orderBy: { id: 'asc' } } }, orderBy: { reportedAt: 'asc' } })) as Array<{ id: string; status: string; quantityImpact: number; costImpactCents: number | null; claimLines: Array<Record<string, number>> }>)
  const pieces = async (ship: string) => (await asked(ship)).filter((p) => p.status !== 'WAIVED').reduce((n, p) => n + p.quantityImpact, 0)

  beforeAll(async () => {
    process.env.NEXUS_WORKSPACES_ENABLED = '1'
    database = await concurrentDatabase({ maxConnections: 16 })
    await database.pool.query(`INSERT INTO "Workspace" (id, name, status, "isLegacy", "createdByUserId", "creationKey", "updatedAt") VALUES ($1,'Test second business','active',false,'test',$1,now())`, [other.workspaceId])
    await inside(async () => {
      await db().warehouse.create({ data: { id: 'cl-wh', code: 'IT-MAIN', name: 'Test main', isDefault: true } })
      await db().stockLocation.create({ data: { code: 'IT-MAIN', name: 'Test main', type: 'WAREHOUSE', warehouseId: 'cl-wh' } })
      await db().product.create({ data: { id: 'cl-p', sku: 'TEST-CLAIM', name: 'Test jacket', basePrice: 100 } })
    })
    app = Fastify()
    app.addHook('preHandler', (_request, _reply, done) => { withWorkspace(now, done) })
    await app.register((await import('../../routes/fulfillment.routes.js')).default, { prefix: '/api' })
    await app.register((await import('../../routes/inbound-files.routes.js')).default, { prefix: '/api' })
    await app.ready()
  }, 180_000)
  afterAll(async () => {
    await app?.close()
    if (flagBefore === undefined) delete process.env.NEXUS_WORKSPACES_ENABLED
    else process.env.NEXUS_WORKSPACES_ENABLED = flagBefore
    await database?.close()
  }, 60_000)

  it('🔴 one press: one claim for each delivery with all its pieces, their cost and photos; a line without a cost is said', async () => {
    const a = await delivery([3, 2]), b = await delivery([4])
    const answer = await claim([{ line: a.lines[0], ship: a.ship, quantity: 3 }, { line: a.lines[1], ship: a.ship, quantity: 2 }, { line: b.lines[0], ship: b.ship, quantity: 1, seen: 4 }], 'one')
    expect(answer.statusCode, answer.body).toBe(200)
    expect(answer.json()).toMatchObject({ refused: [], claims: [{ shipmentId: a.ship, supplier: a.supplier.name, lines: 2, units: 5, costImpactCents: 3000, unpriced: 1, repeated: false }, { shipmentId: b.ship, lines: 1, units: 1, costImpactCents: 1000 }] })
    const [claimA] = await asked(a.ship), [claimB] = await asked(b.ship)
    expect(claimA).toMatchObject({ inboundShipmentItemId: null, reasonCode: 'QUALITY_ISSUE', status: 'REPORTED', quantityImpact: 5, description: 'Seam open', photoUrls: expect.arrayContaining([expect.stringContaining('-0.jpg'), expect.stringContaining('-1.jpg')]) })
    expect(claimA.claimLines.map((l) => [l.quantity, l.held, l.costImpactCents]).sort()).toEqual([[2, 2, null], [3, 3, 3000]])
    expect(claimB).toMatchObject({ inboundShipmentItemId: b.lines[0].id, quantityImpact: 1 })
    // The stock and the counts of the lines did not move: a claim only asks.
    expect((await inside(() => db().inboundShipmentItem.findMany({ where: { inboundShipmentId: a.ship }, orderBy: { sku: 'asc' }, select: { quantityHeld: true, quantityScrapped: true } }))) as unknown).toEqual([{ quantityHeld: 3, quantityScrapped: 0 }, { quantityHeld: 2, quantityScrapped: 0 }])
  }, 60_000)

  it('🔴 two people press at the same moment: one claim; the other hears that the pieces stand in one; one key twice: the same claim', async () => {
    for (let round = 0; round < 3; round++) {
      const d = await delivery([3, 3])
      const both = d.lines.map((line) => ({ line, ship: d.ship, quantity: 3 }))
      const answers = await Promise.all([claim(both, `a${round}`), claim([...both].reverse(), `b${round}`), claim(both, `a${round}`), claim([both[1]], `c${round}`)])
      expect(answers.every((x) => x.statusCode === 200 || (x.statusCode === 409 && x.json().code === 'ALREADY_CLAIMED'))).toBe(true)
      const won = answers.filter((x) => x.statusCode === 200)
      expect(new Set(won.flatMap((x) => x.json().claims.map((c: { discrepancyId: string }) => c.discrepancyId))).size).toBe((await asked(d.ship)).length)
      expect(await pieces(d.ship)).toBeLessThanOrEqual(6)
      for (const line of d.lines) expect((await asked(d.ship)).flatMap((p) => p.claimLines).filter((l) => (l.inboundShipmentItemId as unknown) === line.id).reduce((n, l) => n + l.quantity, 0)).toBeLessThanOrEqual(3)
    }
  }, 60_000)

  it('🔴 a scrap of claimed pieces asks for nothing again; of 5 with 3 claimed it asks for the other 2', async () => {
    const d = await delivery([3, 5])
    await claim([{ line: d.lines[0], ship: d.ship, quantity: 3 }, { line: d.lines[1], ship: d.ship, quantity: 3, seen: 5 }], 'scrap-after')
    const all = await scrap(d.ship, d.lines[0], { quantity: 3 })
    expect(all.json()).toMatchObject({ discrepancyId: null, claimed: 3, counts: { quantityHeld: 0, quantityScrapped: 3 } })
    const part = await scrap(d.ship, d.lines[1], { quantity: 5 })
    expect(part.json()).toMatchObject({ claimed: 3, discrepancyId: expect.any(String) })
    const [first, second, ...rest] = await asked(d.ship)
    expect(rest).toEqual([])
    expect([first.quantityImpact, second.quantityImpact, await pieces(d.ship)]).toEqual([6, 2, 8])
    expect(first.claimLines.map((l) => [l.held, l.scrapped])).toEqual([[0, 3], [0, 3]])
    // Quality check › Decided names the claim of pieces that were claimed before they were scrapped.
    const decided = (await app.inject({ method: 'GET', url: `/api/fulfillment/inbound/qc-decided?q=${d.lines[0].sku}` })).json().items
    expect(decided[0].problem).toEqual({ id: first.id, status: 'REPORTED' })
  }, 60_000)

  it('🔴 a claim and a scrap at the same moment: every piece is asked for once, whoever comes first', async () => {
    for (let round = 0; round < 6; round++) {
      const d = await delivery([4])
      const [c, s] = await Promise.all([claim([{ line: d.lines[0], ship: d.ship, quantity: 4 }], `race${round}`), scrap(d.ship, d.lines[0], { quantity: 4 })])
      expect(s.statusCode, s.body).toBe(200)
      expect([200, 409]).toContain(c.statusCode)
      if (c.statusCode === 409) expect(c.json().code).toBe('COUNT_MOVED')
      expect(await pieces(d.ship)).toBe(4)
      expect(await asked(d.ship)).toHaveLength(1)
    }
  }, 60_000)

  it('🔴 claimed pieces that pass into stock keep their claim: a write-off from the shelf later asks for nothing again', async () => {
    const d = await delivery([5])
    await claim([{ line: d.lines[0], ship: d.ship, quantity: 3, seen: 5 }], 'pass')
    // The free ones pass first; the third one is a claimed one.
    const pass = await post(`/${d.ship}/items/${d.lines[0].id}/release-hold`, { from: 'HELD', quantity: 3 })
    expect(pass.json()).toMatchObject({ claimed: 1 })
    expect((await scrap(d.ship, d.lines[0], { from: 'PASSED', quantity: 1 })).json()).toMatchObject({ claimed: 1, discrepancyId: null })
    expect((await scrap(d.ship, d.lines[0], { from: 'HELD', quantity: 2 })).json()).toMatchObject({ claimed: 2, discrepancyId: null })
    expect(await pieces(d.ship)).toBe(3)
  }, 60_000)

  it('🔴 a problem written by hand is a claim too; a waived one lets its pieces go and cannot come back over a newer claim', async () => {
    const d = await delivery([3]), line = d.lines[0]
    const byHand = (n: number) => post(`/${d.ship}/discrepancies`, { reasonCode: 'DAMAGED', itemId: line.id, quantityImpact: n })
    const first = await byHand(2)
    expect(first.statusCode, first.body).toBe(200)
    const no = await byHand(2)
    expect([no.statusCode, no.json().code]).toEqual([409, 'PIECES_CLAIMED'])
    expect((await claim([{ line, ship: d.ship, quantity: 3 }], 'hand')).json().code).toBe('ALREADY_CLAIMED')
    expect((await step(first.json().id, { status: 'WAIVED', fromStatus: 'REPORTED', resolutionNotes: 'Not worth it' })).statusCode).toBe(200)
    expect((await claim([{ line, ship: d.ship, quantity: 3 }], 'hand2')).statusCode).toBe(200)
    const back = await step(first.json().id, { status: 'REPORTED', fromStatus: 'WAIVED' })
    expect([back.statusCode, back.json().code]).toEqual([409, 'PIECES_CLAIMED'])
    const many = await post('/discrepancies/bulk-status', { status: 'REPORTED', rows: [{ id: first.json().id, fromStatus: 'WAIVED' }] })
    expect(many.json()).toMatchObject({ changed: [], skipped: [{ id: first.json().id, current: 'WAIVED', why: expect.stringContaining('another claim') }] })
    expect(await pieces(d.ship)).toBe(3)
  }, 60_000)

  it('🔴 problems of before this change count too: one that a scrap wrote, and one that a person wrote for pieces on hold', async () => {
    const d = await delivery([4]), line = d.lines[0]
    await inside(async () => {
      await db().inboundShipmentItem.update({ where: { id: line.id }, data: { quantityReceived: 6, quantityScrapped: 2 } })
      const at = new Date('2026-12-20T10:00:00Z')
      await db().inboundQcAction.create({ data: { inboundShipmentItemId: line.id, action: 'SCRAP', fromBucket: 'HELD', quantity: 2, createdAt: at } })
      await db().inboundDiscrepancy.create({ data: { inboundShipmentId: d.ship, inboundShipmentItemId: line.id, reasonCode: 'QUALITY_ISSUE', quantityImpact: 2, reportedAt: at } })
      await db().inboundDiscrepancy.create({ data: { inboundShipmentId: d.ship, inboundShipmentItemId: line.id, reasonCode: 'DAMAGED', quantityImpact: 1, reportedAt: new Date('2026-12-21T10:00:00Z') } })
    })
    const queue = (await app.inject({ method: 'GET', url: '/api/fulfillment/inbound/qc-queue' })).json().items.find((i: { itemId: string }) => i.itemId === line.id)
    expect(queue).toMatchObject({ quantityHeld: 4, claimed: { held: 1, failed: 0, problems: [{ status: 'REPORTED' }] } })
    expect((await scrap(d.ship, line, { quantity: 4 })).json()).toMatchObject({ claimed: 1 })
    expect(await pieces(d.ship)).toBe(2 + 1 + 3)
  }, 60_000)

  it('🔴 a delivery without a supplier, a count that moved and a delivery of another business: nothing is written', async () => {
    const alone = await delivery([2], { supplier: false }), d = await delivery([2])
    const answer = await claim([{ line: alone.lines[0], ship: alone.ship, quantity: 2 }, { line: d.lines[0], ship: d.ship, quantity: 2, seen: 3 }], 'refuse')
    expect([answer.statusCode, answer.json().refused.map((r: { code: string }) => r.code)]).toEqual([409, ['NO_SUPPLIER', 'COUNT_MOVED']])
    now = other
    try { expect((await claim([{ line: d.lines[0], ship: d.ship, quantity: 2 }], 'other')).json().refused[0].code).toBe('NOT_FOUND') } finally { now = business }
    expect([await asked(alone.ship), await asked(d.ship)]).toEqual([[], []])
    expect((await claim([], 'none')).statusCode).toBe(400)
  }, 60_000)

  it('🔴 every note of a problem stays: the dispute, the answer, why it was opened again', async () => {
    const d = await delivery([2]), id = (await claim([{ line: d.lines[0], ship: d.ship, quantity: 2 }], 'notes')).json().claims[0].discrepancyId
    await inside(() => db().inboundDiscrepancy.update({ where: { id }, data: { resolutionNotes: 'An old note of before' } }))
    await step(id, { status: 'DISPUTED', fromStatus: 'REPORTED', resolutionNotes: 'They say it was the carrier' })
    await step(id, { status: 'RESOLVED', fromStatus: 'DISPUTED', resolutionNotes: 'Credit note 12' })
    const again = await step(id, { status: 'REPORTED', fromStatus: 'RESOLVED', resolutionNotes: 'The credit note was for another order' })
    // What the problem itself says stays the last answer; the reason of the reopening stands in the steps.
    expect([again.statusCode, again.json().resolutionNotes]).toEqual([200, 'Credit note 12'])
    const row = (await app.inject({ method: 'GET', url: `/api/fulfillment/inbound/discrepancies?tab=open&shipmentId=${d.ship}` })).json().items[0]
    expect(row.steps.map((s: { from: string | null; to: string; note: string | null }) => [s.to, s.note])).toEqual([
      ['REPORTED', 'The credit note was for another order'], ['RESOLVED', 'Credit note 12'], ['DISPUTED', 'They say it was the carrier'], ['REPORTED', 'An old note of before'],
    ])
    expect((await app.inject({ method: 'GET', url: `/api/fulfillment/inbound/${d.ship}` })).json().items[0].discrepancies[0].steps).toHaveLength(4)
  }, 60_000)
})
