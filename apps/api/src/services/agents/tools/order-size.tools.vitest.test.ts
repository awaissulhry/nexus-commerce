/**
 * Claude's request "send size 43 in place of 42": it asks, a person approves, the run looks again. Real SQL (PGlite,
 * production schema and policies); no channel is called. Invented orders only.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { formulaDatabase } from '../../../test-support/formula-database.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../../../lib/workspace-context.js'

let database: Awaited<ReturnType<typeof formulaDatabase>>
vi.mock('../../../db.js', () => ({ default: new Proxy({}, { get: (_target, property) => Reflect.get(database.client, property) }) }))
import type { ToolContext } from '../tool-types.js'
import { ORDER_SIZE_TOOLS } from './order-size.tools.js'

const [tool] = ORDER_SIZE_TOOLS
const inside = <T>(work: () => Promise<T>) => withWorkspace({ workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: [] }, work)
const db = () => database.client as any
const ctx = (approvedPreview?: unknown) => ({ userId: 'user-1', can: () => true, approvedPreview, approvedByPerson: true, decidedVia: 'nexus' }) as unknown as ToolContext
const ask = (args: Record<string, unknown>) => inside(() => tool.handler(args, ctx())) as Promise<any>
const run = (args: Record<string, unknown>, preview: unknown) => inside(() => tool.execute!(args, ctx(preview))) as Promise<any>
const sent = async (id: string) => (await inside(() => db().orderItem.findMany({ where: { orderId: id }, orderBy: { sku: 'asc' } }))).map((i: any) => i.productId)
const order = (id: string, sizes = ['42'], over: Record<string, unknown> = {}) => inside(() => db().order.create({ data: { id, channel: 'EBAY', channelOrderId: id, marketplace: 'IT', status: 'PROCESSING', totalPrice: '10', customerName: 'x', customerEmail: 'x@example.test', shippingAddress: {}, items: { create: sizes.map((s) => ({ sku: `boots-${s}`, productId: `boots-${s}`, quantity: 1, price: '10' })) }, ...over } }))

beforeAll(async () => {
  database = await formulaDatabase()
  await inside(async () => {
    await db().stockLocation.create({ data: { id: 'here', code: 'IT-MAIN', name: 'Magazzino', type: 'WAREHOUSE', isActive: true } })
    await db().product.create({ data: { id: 'boots', sku: 'boots', name: 'Stivale Prova', basePrice: '1', isParent: true } })
    for (const [size, n] of [['42', 5], ['43', 5], ['44', 0]] as const) { await db().product.create({ data: { id: `boots-${size}`, sku: `boots-${size}`, name: size, basePrice: '1', parentId: 'boots', variantAttributes: { Taglia: size } } }); await db().stockLevel.create({ data: { productId: `boots-${size}`, locationId: 'here', quantity: n, available: n } }) }
  })
}, 120_000)
afterAll(async () => { vi.unstubAllEnvs(); await database?.close() })
beforeEach(() => { vi.stubEnv('NEXUS_ENABLE_CHANGE_SIZE', 'true') })

describe('change-order-size', () => {
  it('🔴 a person always decides; the preview says both sizes and what the papers keep saying; nothing moves before the yes', async () => {
    expect(tool).toMatchObject({ alwaysAsk: true, maxClaudeTrust: 'ask', readOnly: false, requires: ['orders.edit'] })
    await order('a')
    const asked = await ask({ orderId: 'a', size: '43', reason: 'The buyer wrote' })
    expect(asked).toMatchObject({ ok: true, preview: { summary: 'Order a: size 43 is sent in place of 42. 42 is free again, 43 is kept for the order.', changes: { size: { from: '42', to: '43' } }, way: 'HERE', warning: expect.stringContaining('still say the old one'), freePieces: 5 } })
    expect(await sent('a')).toEqual(['boots-42'])
    const done = await run({ orderId: 'a', size: '43', reason: 'The buyer wrote' }, asked.preview)
    expect(done).toMatchObject({ ok: true, data: { status: 'DONE' }, change: { before: { size: '42' }, after: { size: '43' } } })
    expect(await sent('a')).toEqual(['boots-43'])
    // The approval is old now: a second run changes nothing.
    expect(await run({ orderId: 'a', size: '43' }, asked.preview)).toMatchObject({ ok: false })
    // Undo is a request of the same kind.
    expect(await inside(() => tool.undo!.current!(done.change, ctx()) as Promise<unknown>)).toMatchObject({ size: '43' })
    const undo = (await inside(async () => tool.undo!.request(done.change, ctx()))) as { args: Record<string, unknown> }
    expect(undo).toMatchObject({ tool: 'change-order-size', args: { orderId: 'a', takeBack: true } })
    const back = await ask(undo.args)
    expect(await run(undo.args, back.preview)).toMatchObject({ ok: true, data: { words: 'Taken back: size 42 is sent again.' } })
    expect(await sent('a')).toEqual(['boots-42'])
  })
  it('🔴 what cannot be done is said, and nothing is queued', async () => {
    await order('b', ['42', '43'])
    await order('c', ['42'], { status: 'SHIPPED' })
    const no = async (args: Record<string, unknown>) => (await ask(args)).error
    expect(await no({ orderId: 'b', size: '44' })).toContain('name the sku')
    expect(await no({ orderId: 'b', sku: 'boots-42', size: '44' })).toBe('Size 44 is not here: 0 pieces are free. Nothing was queued.')
    expect(await no({ orderId: 'b', sku: 'boots-42', size: '50' })).toContain('It has: 42, 43, 44')
    expect(await no({ orderId: 'b' })).toContain('Name the size')
    expect(await no({ orderId: 'b', sku: 'boots-42', takeBack: true })).toContain('no change of a size to take back')
    expect(await no({ orderId: 'c', size: '43' })).toContain('has left')
    expect(await no({ orderId: 'nobody', size: '43' })).toBe('Order not found')
    vi.stubEnv('NEXUS_ENABLE_CHANGE_SIZE', '')
    expect(await no({ orderId: 'b', sku: 'boots-42', size: '43' })).toContain('switched off')
  })
  it('the order moved between the yes and the run: refused, and it says what moved', async () => {
    await order('d')
    const asked = await ask({ orderId: 'd', size: '43' })
    await inside(() => db().orderItem.updateMany({ where: { orderId: 'd' }, data: { quantity: 2 } }))
    expect(await run({ orderId: 'd', size: '43' }, asked.preview)).toMatchObject({ ok: false, error: expect.stringContaining('changed since you approved it (line)') })
    expect(await sent('d')).toEqual(['boots-42'])
  })
})
