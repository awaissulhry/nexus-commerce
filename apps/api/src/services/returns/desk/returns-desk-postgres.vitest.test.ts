/**
 * Returns — several people and jobs at the same moment, on a REAL multi-connection PostgreSQL: a double "Done", two buyers for the last
 * piece of a size, the carrier's scan against the minute job, a "yes" that two processes want to deliver, and money against a swap.
 * No channel, carrier or buyer is reached. Needs NEXUS_TEST_CONCURRENT_PG_URL; SKIPS without it.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { CONCURRENT_PG_ENV, concurrentDatabase, concurrentDatabaseUrl } from '../../../test-support/concurrent-database.js'
import { business, noQueue } from '../../../test-support/returns-app.js'
import { withWorkspace } from '../../../lib/workspace-context.js'

let database: Awaited<ReturnType<typeof concurrentDatabase>>
vi.mock('../../../db.js', async () => {
  const { contextualDatabase } = await import('../../../lib/database-context.js')
  let wrapped: Record<string, unknown> | null = null
  return { default: new Proxy({} as Record<string, unknown>, { get: (_t, property) => (wrapped ??= contextualDatabase(database.client as never) as unknown as Record<string, unknown>)[property as string] }) }
})
vi.mock('../../../lib/queue.js', () => noQueue(() => vi.fn()))
vi.mock('../../credit-note.service.js', () => ({ assignCreditNoteNumber: vi.fn(async () => null) }))

const WS = 'nexus_legacy_workspace'
const flagBefore = process.env.NEXUS_WORKSPACES_ENABLED
const inside = <T>(work: () => Promise<T>) => withWorkspace(business, work)
const viewer = { can: () => true, seesMoney: true, userId: null }
const who = { userId: null, ip: null }
const quiet = { warn: () => undefined, error: () => undefined }
const FIVE = [1, 2, 3, 4, 5]

describe.skipIf(!concurrentDatabaseUrl())(`Returns, at the same moment (needs ${CONCURRENT_PG_ENV})`, () => {
  const q = async <T = Record<string, unknown>>(sql: string, params: unknown[] = []) => (await database.pool.query(sql, params)).rows as T[]
  const level = async (size: string) => (await q<{ quantity: number; available: number; reserved: number }>('SELECT quantity, available, reserved FROM "StockLevel" WHERE "productId" = $1', [`race-${size}`]))[0]
  let n = 0
  /** An order of one M, and its return. */
  const aReturn = async (status: string, more: Record<string, unknown> = {}) => {
    const key = ++n
    await q(`INSERT INTO "Order" (id, "workspaceId", channel, "channelOrderId", marketplace, status, "currencyCode", "totalPrice", "customerName", "customerEmail", "shippingAddress", "fulfillmentMethod", "purchaseDate", "updatedAt") VALUES ($1,$2,'SHOPIFY',$3,'IT','DELIVERED','EUR',100,'Test Buyer','buyer@example.test','{"city":"Testville","countryCode":"IT"}','FBM',now() - interval '9 days',now())`, [`race-order-${key}`, WS, `RACE-${key}`])
    await q(`INSERT INTO "OrderItem" (id, "workspaceId", "orderId", sku, "productId", quantity, price, "updatedAt") VALUES ($1,$2,$3,'RACE-M','race-M',1,100,now())`, [`race-line-${key}`, WS, `race-order-${key}`])
    await q(`INSERT INTO "Return" (id, "workspaceId", "orderId", channel, marketplace, "rmaNumber", status, reason, "receivedAt", "arrivalFrom", "authorizedAt", "updatedAt") VALUES ($1,$2,$3,'SHOPIFY','IT',$4,$5::"ReturnStatusFlow",'too small',$6,$7,$8,now())`, [`race-return-${key}`, WS, `race-order-${key}`, `RACE-RMA-${key}`, status, more.receivedAt ?? null, more.receivedAt ? 'US' : null, more.authorizedAt ?? null])
    await q(`INSERT INTO "ReturnItem" (id, "workspaceId", "returnId", "orderItemId", sku, "productId", quantity) VALUES ($1,$2,$3,$4,'RACE-M','race-M',1)`, [`race-item-${key}`, WS, `race-return-${key}`, `race-line-${key}`])
    return { id: `race-return-${key}`, itemId: `race-item-${key}` }
  }

  // Many real transactions, on a machine that may be busy.
  vi.setConfig({ testTimeout: 30_000 })
  beforeAll(async () => {
    process.env.NEXUS_WORKSPACES_ENABLED = '1'
    database = await concurrentDatabase({ maxConnections: 16 })
    await q(`INSERT INTO "Warehouse" (id, "workspaceId", code, name, "isDefault", "updatedAt") VALUES ('race-wh',$1,'IT-MAIN','Test main',true,now())`, [WS])
    await q(`INSERT INTO "StockLocation" (id, "workspaceId", type, code, name, "warehouseId", "updatedAt") VALUES ('race-loc',$1,'WAREHOUSE','IT-MAIN','Test main','race-wh',now())`, [WS])
    await q(`INSERT INTO "Product" (id, "workspaceId", sku, name, "basePrice", "isParent", "updatedAt") VALUES ('race-jacket',$1,'RACE','Test jacket',100,true,now())`, [WS])
    for (const [size, pieces] of [['M', 3], ['L', 1], ['XL', 5]] as const) {
      await q(`INSERT INTO "Product" (id, "workspaceId", sku, name, "basePrice", "parentId", "variantAttributes", "updatedAt") VALUES ($1,$2,$3,$4,100,'race-jacket',$5,now())`, [`race-${size}`, WS, `RACE-${size}`, `Test jacket ${size}`, JSON.stringify({ size, color: 'Black' })])
      await q(`INSERT INTO "StockLevel" (id, "workspaceId", "productId", "locationId", quantity, available, reserved, "lastUpdatedAt", "createdAt") VALUES ($1,$2,$3,'race-loc',$4,$4,0,now(),now())`, [`race-level-${size}`, WS, `race-${size}`, pieces])
    }
    await Promise.all([import('./check.js'), import('./swap.js'), import('./channel-steps.js')])
  }, 180_000)
  afterAll(async () => { if (flagBefore === undefined) delete process.env.NEXUS_WORKSPACES_ENABLED; else process.env.NEXUS_WORKSPACES_ENABLED = flagBefore; await database?.close() }, 60_000)

  it('🔴 three "Done" at once: one check, one piece in stock', async () => {
    const { checkReturn } = await import('./check.js')
    const before = await level('M')
    const { id, itemId } = await aReturn('RECEIVED', { receivedAt: new Date(), authorizedAt: new Date() })
    const answers = await Promise.all([1, 2, 3].map((k) => inside(() => checkReturn(id, { pieces: [{ itemId, grade: 'NEW' }] }, viewer, who, quiet, `race-${k}`))))
    expect(answers.filter((a) => a.ok)).toHaveLength(1)
    expect((await level('M')).quantity).toBe(before.quantity + 1)
    expect((await q('SELECT id FROM "AuditLog" WHERE "entityId" = $1 AND action = \'check\'', [id]))).toHaveLength(1)
  })

  it('🔴 a return is claimed once: five presses of "Make a claim" at once, and the finder after a person', async () => {
    const { claimForReturn, makeClaim } = await import('./claims.js')
    const { id } = await aReturn('RECEIVED', { receivedAt: new Date(), authorizedAt: new Date() })
    // An Amazon return that came back broken: the finder has a ground for a SAFE-T claim of its own.
    await q(`UPDATE "Return" SET channel = 'AMAZON', "inspectedAt" = now() WHERE id = $1`, [id])
    await q(`UPDATE "Order" SET channel = 'AMAZON' WHERE id = (SELECT "orderId" FROM "Return" WHERE id = $1)`, [id])
    await q(`UPDATE "ReturnItem" SET "conditionGrade" = 'DAMAGED' WHERE "returnId" = $1`, [id])
    const claims = () => q<{ id: string; cause: string; result: string | null }>('SELECT id, cause, result FROM "ReturnClaim" WHERE "returnId" = $1 ORDER BY "createdAt"', [id])
    const answers = await Promise.all([...FIVE.map(() => inside(() => makeClaim(id, { kind: 'SAFET', why: 'broken zip' }, null))), inside(() => claimForReturn(id))])
    expect(new Set(answers.slice(0, 5).map((a) => (a as { id: string }).id)).size).toBe(1)
    expect(await claims()).toHaveLength(1)
    await inside(() => claimForReturn(id))
    expect(await claims()).toHaveLength(1)
    // "Do not claim this" on a claim by hand leaves the goods free: the finder may then make its own.
    await q('DELETE FROM "ReturnClaim" WHERE "returnId" = $1', [id])
    const by = await inside(() => makeClaim(id, { kind: 'SAFET' }, null)) as { id: string }
    await q(`UPDATE "ReturnClaim" SET result = 'LEFT' WHERE id = $1`, [by.id])
    await inside(() => claimForReturn(id))
    expect((await claims()).map((c) => c.cause)).toEqual(['BY_HAND', 'WORN'])
  })

  it('🔴 two buyers, the last L: one gets it, the other a clear no; nothing is below zero', async () => {
    const { makeSwap } = await import('./swap.js')
    const all = [await aReturn('REQUESTED'), await aReturn('REQUESTED'), await aReturn('REQUESTED')]
    const answers = await Promise.all(all.map(({ id }) => inside(() => makeSwap(id, { toProductId: 'race-L', note: false, label: false }, who))))
    expect(answers.filter((a) => a.ok)).toHaveLength(1)
    expect(answers.filter((a) => a.ok === false).map((a) => (a as { code: string }).code)).toEqual(['NOT_FREE', 'NOT_FREE'])
    expect(await level('L')).toMatchObject({ quantity: 1, available: 0, reserved: 1 })
    // The refused ones are as before: not agreed, no half swap.
    expect(await q('SELECT status::text FROM "Return" WHERE id = ANY($1) AND status = \'AUTHORIZED\'', [all.map((a) => a.id)])).toHaveLength(1)
    expect(await q('SELECT id FROM "ReturnSwap" WHERE "toProductId" = \'race-L\'')).toHaveLength(1)
  })

  it('🔴 the scan of the carrier and the job at once: one new parcel, one hold', async () => {
    const { makeSwap, sendSwap } = await import('./swap.js')
    const { id } = await aReturn('REQUESTED')
    const made = await inside(() => makeSwap(id, { toProductId: 'race-XL', note: false, label: false }, who))
    expect(made.ok).toBe(true)
    const [{ id: swapId }] = await q<{ id: string }>('SELECT id FROM "ReturnSwap" WHERE "returnId" = $1', [id])
    const sent = await Promise.all(FIVE.map(() => inside(() => sendSwap(swapId, null))))
    expect(sent.filter((s) => s.ok)).toHaveLength(1)
    expect(await q('SELECT id FROM "Order" WHERE "replacesReturnId" = $1', [id])).toHaveLength(1)
    expect(await level('XL')).toMatchObject({ quantity: 5, available: 4, reserved: 1 })
    expect(await q('SELECT s.id FROM "Shipment" s JOIN "Order" o ON o.id = s."orderId" WHERE o."replacesReturnId" = $1', [id])).toHaveLength(1)
  })

  it('🔴 one "yes" for a channel is delivered by one process', async () => {
    const { deliverStep } = await import('./channel-steps.js')
    const { id } = await aReturn('AUTHORIZED', { authorizedAt: new Date() })
    await q(`INSERT INTO "ReturnChannelStep" (id, "workspaceId", "returnId", channel, kind, state, "sendAfter", payload, "updatedAt") VALUES ('race-step',$1,$2,'SHOPIFY','YES','WAITS',now() - interval '1 minute','{}',now())`, [WS, id])
    const done = await Promise.all(FIVE.map(() => inside(() => deliverStep('race-step'))))
    expect(done.filter((d) => d === 'done')).toHaveLength(1)
  })

  it('🔴 a yes to several buys no label that nobody asked for; the question says each label', async () => {
    const { bulkQuestion, runBulk } = await import('./bulk.js')
    const [one, two] = [await aReturn('REQUESTED'), await aReturn('REQUESTED')]
    const before = process.env.NEXUS_ENABLE_RETURN_LABELS
    process.env.NEXUS_ENABLE_RETURN_LABELS = 'true'
    try {
      const asks = await inside(() => bulkQuestion('approve', [one.id, two.id], viewer as never))
      expect(asks.lines.map((l) => l.label?.by)).toEqual(['BUYER', 'BUYER'])
      expect((await inside(() => bulkQuestion('decline', [one.id], viewer as never))).lines[0].label).toBeNull()
      expect((await inside(() => runBulk('approve', [{ id: one.id }], {}, who, quiet as never))).ok).toBe(1)
      expect((await inside(() => runBulk('approve', [{ id: two.id }], { label: true }, who, quiet as never))).ok).toBe(1)
      const label = async (id: string) => (await q<{ label: boolean }>(`SELECT (after ->> 'label')::boolean AS label FROM "AuditLog" WHERE "entityId" = $1 AND action = 'approve'`, [id]))[0]?.label
      expect([await label(one.id), await label(two.id)]).toEqual([false, true])
    } finally { if (before === undefined) delete process.env.NEXUS_ENABLE_RETURN_LABELS; else process.env.NEXUS_ENABLE_RETURN_LABELS = before }
  })

  it('🔴 money and a swap at once: never both', async () => {
    const { makeSwap } = await import('./swap.js')
    const { issueRefund } = await import('../../refunds/issue-refund.service.js')
    for (let round = 0; round < 3; round++) {
      const { id } = await aReturn('AUTHORIZED', { authorizedAt: new Date() })
      const [swap, money] = await Promise.all([inside(() => makeSwap(id, { toProductId: 'race-XL', note: false, label: false }, who)), inside(() => issueRefund(id, { refundCents: 10_000, skipChannelPush: true }, null, who, quiet))])
      expect([swap.ok, money.ok].filter(Boolean), `round ${round}`).toHaveLength(1)
    }
  })
})
