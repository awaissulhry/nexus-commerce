/**
 * "Send another size" with two people at once, on a REAL multi-connection PostgreSQL: the last piece, the same line, a label
 * that is being bought, a parcel that is being made, and a channel's reader that read the order a moment before.
 *
 * Needs NEXUS_TEST_CONCURRENT_PG_URL (a throwaway PostgreSQL); SKIPS without it.
 */
import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { withWorkspace } from '../../../lib/workspace-context.js'
import { CONCURRENT_PG_ENV, concurrentDatabase, concurrentDatabaseUrl } from '../../../test-support/concurrent-database.js'
import { claimLabelAttempt } from '../../fulfillment/label-attempt.js'
import { createShipmentForOrder } from '../../fulfillment/shipment.service.js'
import { reserveOpenOrder } from '../../stock-level.service.js'
import { changeSize } from './change-size.service.js'

let database: Awaited<ReturnType<typeof concurrentDatabase>>
vi.mock('../../../db.js', async () => {
  const { contextualDatabase } = await import('../../../lib/database-context.js')
  let wrapped: Record<string, unknown> | null = null
  return { default: new Proxy({} as Record<string, unknown>, { get: (_t, property) => (wrapped ??= contextualDatabase(database.client as never) as unknown as Record<string, unknown>)[property as string] }) }
})

const business = { workspaceId: 'nexus_legacy_workspace', actorUserId: null, membershipId: null, roleKeys: ['OWNER'] }
const inside = <T>(work: () => Promise<T>) => withWorkspace(business, work)
const db = () => database.client as any
const flagBefore = process.env.NEXUS_WORKSPACES_ENABLED

describe.skipIf(!concurrentDatabaseUrl())(`another size, two at once (needs ${CONCURRENT_PG_ENV})`, () => {
  let shelf = ''
  /** A jacket of its own per test, with these free pieces per size. */
  const jacket = (pieces: Record<string, number>) => inside(async () => {
    const parent = randomUUID()
    await db().product.create({ data: { id: parent, sku: parent, name: 'Giacca Prova', basePrice: '1', isParent: true } })
    for (const [size, n] of Object.entries(pieces)) {
      await db().product.create({ data: { id: `${parent}-${size}`, sku: `${parent}-${size}`, name: size, basePrice: '1', parentId: parent, variantAttributes: { Taglia: size } } })
      await db().stockLevel.create({ data: { productId: `${parent}-${size}`, locationId: shelf, quantity: n, available: n } })
    }
    return parent
  })
  const order = (jacketId: string, size = 'M') => inside(async () => {
    const id = randomUUID()
    await db().order.create({ data: { id, channel: 'EBAY', channelOrderId: `TEST-${id.slice(0, 8)}`, marketplace: 'IT', status: 'PROCESSING', currencyCode: 'EUR', totalPrice: '20.00', customerName: 'Prova Persona', customerEmail: 'prova@example.test', shippingAddress: {}, items: { create: [{ id: `${id}-l`, sku: size, productId: `${jacketId}-${size}`, quantity: 1, price: '20', externalLineItemId: '1' }] } } })
    await reserveOpenOrder({ orderId: id, productId: `${jacketId}-${size}`, locationId: shelf, quantity: 1, actor: 'test' })
    return id
  })
  const change = (id: string, jacketId: string, size: string, from?: string) => inside(() => changeSize({ orderId: id, lineId: `${id}-l`, toProductId: `${jacketId}-${size}`, ...(from ? { fromProductId: `${jacketId}-${from}` } : {}) }, null))
  /** Per size: on the shelf / free, and that "held" is exactly what the open holds say. */
  const stock = (jacketId: string) => inside(async () => {
    const rows = await db().stockLevel.findMany({ where: { productId: { startsWith: jacketId } }, include: { reservations: { where: { releasedAt: null, consumedAt: null } } } })
    for (const r of rows) expect(r.reserved).toBe(r.reservations.reduce((n: number, h: any) => n + h.quantity, 0))
    return Object.fromEntries(rows.map((r: any) => [r.productId.slice(jacketId.length + 1), `${r.quantity}/${r.available}`]).sort())
  })
  const sent = async (id: string) => (await inside<any>(() => db().orderItem.findUniqueOrThrow({ where: { id: `${id}-l` } }))).sku.split('-').at(-1)

  beforeAll(async () => {
    process.env.NEXUS_WORKSPACES_ENABLED = '1'
    process.env.NEXUS_ENABLE_CHANGE_SIZE = 'true'
    database = await concurrentDatabase({ maxConnections: 16 })
    shelf = await inside(async () => {
      const seen = await db().stockLocation.findFirst({ where: { code: 'IT-MAIN' } })
      return (seen ?? await db().stockLocation.create({ data: { code: 'IT-MAIN', name: 'Magazzino', type: 'WAREHOUSE', isActive: true } })).id
    })
  }, 180_000)
  afterAll(async () => { delete process.env.NEXUS_ENABLE_CHANGE_SIZE; if (flagBefore === undefined) delete process.env.NEXUS_WORKSPACES_ENABLED; else process.env.NEXUS_WORKSPACES_ENABLED = flagBefore; await database?.close() })

  it('🔴 the last piece, two orders, twenty times: one gets it, the other is told and keeps its old size', async () => {
    for (let round = 0; round < 20; round++) {
      const j = await jacket({ M: 2, L: 1 })
      const [a, b] = [await order(j), await order(j)]
      const answers = await Promise.all([change(a, j, 'L'), change(b, j, 'L')])
      expect(answers.map((x) => x.ok).sort()).toEqual([false, true])
      expect(answers.find((x) => !x.ok)).toMatchObject({ code: 'NOT_FREE', words: 'Size L is not here: 0 pieces are free.' })
      expect(await stock(j)).toEqual({ L: '1/0', M: '2/1' })
      expect([await sent(a), await sent(b)].sort()).toEqual(['L', 'M'])
    }
  }, 120_000)

  it('🔴 two people change the same line, twenty times: one wins, the other is told to look again', async () => {
    for (let round = 0; round < 20; round++) {
      const j = await jacket({ M: 1, L: 1, XL: 1 })
      const id = await order(j)
      const answers = await Promise.all([change(id, j, 'L', 'M'), change(id, j, 'XL', 'M')])
      expect(answers.filter((x) => x.ok)).toHaveLength(1)
      expect(answers.find((x) => !x.ok)).toMatchObject({ code: 'CHANGED' })
      const won = await sent(id)
      expect(await stock(j)).toEqual({ L: won === 'L' ? '1/0' : '1/1', M: '1/1', XL: won === 'XL' ? '1/0' : '1/1' })
    }
  }, 120_000)

  it('🔴 one goes M → L while another goes L → M: both sizes are locked in one step, so nobody waits for ever', async () => {
    for (let round = 0; round < 20; round++) {
      const j = await jacket({ M: 2, L: 2 })
      const [a, b] = [await order(j, 'M'), await order(j, 'L')]
      expect((await Promise.all([change(a, j, 'L'), change(b, j, 'M')])).every((x) => x.ok)).toBe(true)
      expect(await stock(j)).toEqual({ L: '2/1', M: '2/1' })
    }
  }, 120_000)

  it('🔴 a label and a change at the same moment, thirty times: never a label for the old size', async () => {
    const seen = { label: 0, change: 0 }
    for (let round = 0; round < 30; round++) {
      const j = await jacket({ M: 1, L: 1 })
      const id = await order(j)
      const parcel = await inside<any>(() => db().shipment.create({ data: { orderId: id, carrierCode: 'SENDCLOUD', status: 'READY_TO_PICK', items: { create: [{ orderItemId: `${id}-l`, productId: `${j}-M`, sku: 'M', quantity: 1 }] } } }))
      const claim = () => inside(() => claimLabelAttempt(parcel.id, 'SENDCLOUD', undefined, parcel.version))
      const first = round % 2 ? { l: claim(), c: change(id, j, 'L') } : { c: change(id, j, 'L'), l: claim() }
      const [label, answer] = await Promise.all([first.l, first.c])
      expect(label.ok).toBe(!answer.ok)
      if (!answer.ok) expect(answer).toMatchObject({ code: 'LABEL_BUYING' })
      seen[label.ok ? 'label' : 'change']++
    }
    expect(seen.label + seen.change).toBe(30)
  }, 120_000)

  it('🔴 a parcel that is made at the same moment always says the size of the line', async () => {
    for (let round = 0; round < 20; round++) {
      const j = await jacket({ M: 1, L: 1 })
      const id = await order(j)
      const [, answer] = await Promise.all([inside(() => createShipmentForOrder({ orderId: id }, console as never)), change(id, j, 'L')])
      expect(answer.ok).toBe(true)
      expect(await inside<any>(() => db().shipmentItem.findMany({ where: { orderItemId: `${id}-l` }, select: { productId: true } }))).toEqual([{ productId: `${j}-L` }])
    }
  }, 120_000)

  it('🔴 a channel’s reader that read the order just before: the old size is never held again', async () => {
    for (let round = 0; round < 20; round++) {
      const j = await jacket({ M: 1, L: 1 })
      const id = await order(j)
      const read = () => inside(() => reserveOpenOrder({ orderId: id, productId: `${j}-M`, locationId: shelf, quantity: 1, actor: 'reader' })).catch((error: { code?: string }) => expect(error.code).toBe('sent_as_another_size'))
      const [answer] = await Promise.all([change(id, j, 'L'), read(), read()])
      expect(answer.ok).toBe(true)
      expect(await stock(j)).toEqual({ L: '1/0', M: '1/1' })
    }
  }, 120_000)
})
