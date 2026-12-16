/**
 * Claude tools for fulfilment, PR 7 — stock, through the one door (call-tool.ts) on real SQL (PGlite, production schema):
 * update-transfer-order, update-recall, and the new steps of reserve-stock, set-stock-location, transfer-stock (bins) and
 * receive-stock (the bin). Each: the preview, the run a person's yes starts, its undo, what is refused, and who decides.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { FEATURES, FIELDS } from '@nexus/shared/permissions'
import { formulaDatabase } from '../../../test-support/formula-database.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../../../lib/workspace-context.js'

let database: Awaited<ReturnType<typeof formulaDatabase>>
vi.mock('../../../db.js', () => ({ default: new Proxy({}, { get: (_target, property) => Reflect.get(database.client, property) }) }))
vi.mock('../../../lib/queue.js', () => ({
  outboundSyncQueue: null, channelSyncQueue: null, bulkJobQueue: null, redis: null, searchIndexQueue: null, readCacheQueue: null, readinessQueue: null,
  addJobSafely: vi.fn(async () => ({ enqueued: false })),
}))

import { callTool, executeTool, type UserPrincipal } from '../call-tool.js'
import { getTool } from '../tool-registry.js'
import type { ToolChange } from '../tool-types.js'

const USER = 'test-user-pr7'
const business = { workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: [] }
const principal = (permissions: string[]): UserPrincipal => ({ kind: 'user', userId: USER, label: 'PR 7 test', permissions: { isOwner: false, permissions: new Set(permissions) }, workspace: business, via: 'claude' })
const everything = principal([...Object.values(FEATURES), ...Object.values(FIELDS)])
const inside = <T>(work: () => Promise<T>) => withWorkspace(business, work)
type Args = Record<string, unknown>
type Out = { ok: boolean; error?: string; preview?: any; data?: any; change?: ToolChange }
const ask = async (tool: string, args: Args, who = everything) => (await callTool(who, tool, args)).raw as Out
const execute = async (tool: string, args: Args, approvedPreview: unknown) => (await executeTool(everything, tool, args, { approvedPreview })).raw as Out
async function run(tool: string, args: Args) {
  const asked = await ask(tool, args)
  expect(asked.ok, asked.error).toBe(true)
  const done = await execute(tool, args, asked.preview)
  expect(done.ok, done.error).toBe(true)
  return { asked, done, change: done.change! }
}
async function refused(tool: string, args: Args, who = everything) {
  const asked = await ask(tool, args, who)
  expect(asked.ok, JSON.stringify(asked.preview)).toBe(false)
  return asked.error!
}
async function undoOf(tool: string, change: ToolChange) {
  const definition = getTool(tool)!
  expect(await inside(async () => definition.undo!.current(change))).toEqual(change.after)
  return definition.undo!.request(change)
}
async function undo(tool: string, change: ToolChange) {
  const request = await undoOf(tool, change)
  if ('refusal' in request) throw new Error(request.refusal)
  return run(request.tool, request.args)
}

const A = 'TEST-PR7-A', B = 'TEST-PR7-B', FBA = 'TEST-PR7-FBA'
const ids: Record<string, string> = {}
let seq = 0
/** A product with units at A (and, when asked, at the FBA mirror). */
const aProduct = (units: number, fba = 0) => inside(async () => {
  seq += 1
  const db = database.client
  const product = await db.product.create({ data: { sku: `SKU-PR7-${seq}`, name: 'Test jacket', basePrice: '10.00', totalStock: units } })
  await db.stockLevel.create({ data: { productId: product.id, locationId: ids[A], quantity: units, reserved: 0, available: units } })
  if (fba) await db.stockLevel.create({ data: { productId: product.id, locationId: ids[FBA], quantity: fba, reserved: 0, available: fba } })
  return product.id
})
const at = (productId: string, location: string) => inside(async () => {
  const row = await database.client.stockLevel.findFirst({ where: { productId, locationId: ids[location] } })
  return row ? [row.quantity, row.reserved, row.available] : [0, 0, 0]
})
const binUnits = (productId: string, code: string) => inside(async () => (await database.client.stockBinQuantity.findFirst({ where: { bin: { code, locationId: ids[A] }, stockLevel: { productId } } }))?.quantity ?? 0)
const toBin = (productId: string, code: string, quantity: number) => inside(async () => {
  const db = database.client
  const level = await db.stockLevel.findFirstOrThrow({ where: { productId, locationId: ids[A] } })
  const bin = await db.stockBin.findFirstOrThrow({ where: { code, locationId: ids[A] } })
  await db.stockBinQuantity.create({ data: { stockLevelId: level.id, binId: bin.id, quantity } })
})

beforeAll(async () => {
  database = await formulaDatabase()
  await inside(async () => {
    const db = database.client
    for (const [code, type] of [[A, 'WAREHOUSE'], [B, 'WAREHOUSE'], [FBA, 'AMAZON_FBA']] as const) {
      const warehouse = type === 'WAREHOUSE' ? await db.warehouse.create({ data: { code, name: code, isDefault: code === A } as never }) : null
      ids[code] = (await db.stockLocation.create({ data: { code, name: code, type, ...(warehouse ? { warehouseId: warehouse.id } : {}) } as never })).id
      if (warehouse) ids[`${code}-wh`] = warehouse.id
    }
    for (const code of ['A-01', 'A-02', 'A-03']) await db.stockBin.create({ data: { locationId: ids[A], code, isActive: code !== 'A-03' } })
  })
}, 180_000)
afterAll(async () => { await database?.close() }, 30_000)

describe('update-transfer-order', () => {
  const T = 'update-transfer-order'
  const make = async (productId: string, quantity = 4) => (await run(T, { action: 'create', fromLocation: A, toLocation: B, lines: [{ productId, quantity }] })).done.data.transferId as string

  it('create, edit and its undo, ready, send, receive a part, close as lost: the stock at each step', async () => {
    const productId = await aProduct(10)
    const made = await run(T, { action: 'create', fromLocation: A, toLocation: B.toLowerCase(), lines: [{ productId, quantity: 4 }], notes: 'For the shop' })
    expect(made.asked.preview.summary).toContain('No stock moves and nothing is held yet')
    const transferId = made.done.data.transferId as string
    expect(await undoOf(T, made.change)).toEqual({ tool: T, args: { action: 'cancel', transferId } })

    const edited = await run(T, { action: 'edit', transferId, lines: [{ productId, quantity: 6 }], notes: null })
    expect(Object.values(edited.asked.preview.changes)).toEqual([{ from: 'For the shop', to: null }, { from: 4, to: 6 }])
    await undo(T, edited.change)
    expect(await inside(() => database.client.stockTransfer.findUniqueOrThrow({ where: { id: transferId }, include: { lines: true } }))).toMatchObject({ notes: 'For the shop', lines: [{ quantity: 4 }] })
    expect(await at(productId, A)).toEqual([10, 0, 10])

    const ready = await run(T, { action: 'ready', transferId })
    expect(ready.asked.preview.summary).toContain('fewer units for sale')
    expect(await at(productId, A)).toEqual([10, 4, 6])
    expect(await undoOf(T, ready.change)).toEqual({ tool: T, args: { action: 'cancel', transferId } })

    const sent = await run(T, { action: 'send', transferId })
    expect(await at(productId, A)).toEqual([6, 0, 6])
    expect(await undoOf(T, sent.change)).toMatchObject({ refusal: expect.stringContaining('not put back') })
    expect(await refused(T, { action: 'cancel', transferId })).toContain('Its units left')

    expect(await refused(T, { action: 'receive', transferId, lines: [{ productId, quantity: 5 }] })).toContain('4 units still on the way')
    const got = await run(T, { action: 'receive', transferId, lines: [{ productId, quantity: 3 }] })
    expect(got.asked.preview.summary).toContain('more units for sale')
    expect(got.done.data).toMatchObject({ status: 'PARTLY_RECEIVED', inTransit: 1 })
    expect(await at(productId, B)).toEqual([3, 0, 3])

    const closed = await run(T, { action: 'close', transferId, rest: 'lost' })
    expect(closed.asked.preview).toMatchObject({ rest: 'lost', lines: [{ units: 1, onTheWay: 1 }] })
    expect(closed.done.data.status).toBe('CLOSED')
    expect([await at(productId, A), await at(productId, B)]).toEqual([[6, 0, 6], [3, 0, 3]])
    expect(await refused(T, { action: 'receive', transferId, lines: [{ productId, quantity: 1 }] })).toContain('is CLOSED')
  })

  it('close as return puts the rest back; cancel of a ready order frees its hold', async () => {
    const productId = await aProduct(5)
    const sent = await make(productId, 2)
    await run(T, { action: 'ready', transferId: sent })
    await run(T, { action: 'send', transferId: sent })
    await run(T, { action: 'close', transferId: sent, rest: 'return' })
    expect(await at(productId, A)).toEqual([5, 0, 5])

    const held = await make(productId, 5)
    const ready = await run(T, { action: 'ready', transferId: held })
    expect(await at(productId, A)).toEqual([5, 5, 0])
    const back = await undo(T, ready.change)
    expect(back.asked.preview.summary).toContain('more units for sale')
    expect(await at(productId, A)).toEqual([5, 0, 5])
    expect(await undoOf(T, back.change)).toMatchObject({ refusal: expect.stringContaining('does not come back') })
  })

  it('refused: FBA at either end, the same place, short stock, a stray or missing field, an old version, a double product', async () => {
    const productId = await aProduct(2, 9)
    const lines = [{ productId, quantity: 1 }]
    for (const places of [{ fromLocation: FBA, toLocation: B }, { fromLocation: A, toLocation: FBA }]) expect(await refused(T, { action: 'create', ...places, lines })).toContain('Amazon FBA stock')
    expect(await refused(T, { action: 'create', fromLocation: A, toLocation: A, lines })).toContain('same warehouse')
    expect(await refused(T, { action: 'create', fromLocation: A, toLocation: 'NOWHERE', lines })).toContain('Location not found')
    expect(await refused(T, { action: 'create', fromLocation: A, toLocation: B, lines: [...lines, ...lines] })).toContain('twice')
    expect(await refused(T, { action: 'create', fromLocation: A, toLocation: B, lines, rest: 'lost' })).toContain('rest: not for create')
    expect(await refused(T, { action: 'create', fromLocation: A, toLocation: B })).toContain('needs lines')
    const transferId = await make(productId, 3)
    expect(await refused(T, { action: 'edit', transferId, toLocation: FBA })).toContain('Amazon FBA stock')
    expect(await refused(T, { action: 'ready', transferId })).toContain('2 free at')
    expect(await refused(T, { action: 'send', transferId })).toContain('send is not possible')
    expect(await refused(T, { action: 'edit', transferId, version: 9, notes: 'x' })).toContain('changed since you read it')
    expect(await refused(T, { action: 'edit', transferId, lines: [{ productId, quantity: 3 }] })).toContain('Nothing to change')
    expect(await refused(T, { action: 'ready', transferId: 'no-such' })).toContain('not found')
    expect(await at(productId, FBA)).toEqual([9, 0, 9])
  })

  it('an order that changed after the yes is not touched', async () => {
    const productId = await aProduct(10)
    const transferId = await make(productId, 2)
    const asked = await ask(T, { action: 'ready', transferId })
    await run(T, { action: 'edit', transferId, lines: [{ productId, quantity: 8 }] })
    expect(await execute(T, { action: 'ready', transferId }, asked.preview)).toMatchObject({ ok: false, error: expect.stringContaining('changed since you approved it') })
    expect(await at(productId, A)).toEqual([10, 0, 10])
  })

  it('needs the transfer right as well as the stock right', async () => {
    const productId = await aProduct(2)
    const args = { action: 'create', fromLocation: A, toLocation: B, lines: [{ productId, quantity: 1 }] }
    await expect(callTool(principal([FEATURES.aiRun, FEATURES.inventoryView, FEATURES.inventoryAdjust]), T, args)).rejects.toThrow()
    await expect(callTool(principal([FEATURES.aiRun, FEATURES.inventoryView, FEATURES.stockTransfer]), T, args)).rejects.toThrow()
  })
})

describe('update-recall', () => {
  const T = 'update-recall'
  it('open, its undo (close), the undo of that (open again): no stock changes; the preview says what it does not do', async () => {
    const productId = await aProduct(5)
    const lotId = await inside(async () => (await database.client.lot.create({ data: { productId, lotNumber: 'LOT-1', unitsReceived: 5, unitsRemaining: 5 } })).id)
    const opened = await run(T, { action: 'open', lotId, reason: 'Broken zip' })
    expect(opened.asked.preview.summary).toContain('The only way back is to close the recall')
    expect(opened.asked.preview.note).toContain('stays the same')
    expect(await refused(T, { action: 'open', lotId, reason: 'Again' })).toContain('open recall already')
    const closed = await undo(T, opened.change)
    expect(closed.done.data).toEqual({ recallId: opened.done.data.recallId, status: 'CLOSED' })
    expect(await refused(T, { action: 'close', recallId: opened.done.data.recallId })).toContain('closed already')
    await undo(T, closed.change)
    const open = await inside(() => database.client.lotRecall.findMany({ where: { lotId, status: 'OPEN' } }))
    expect(open).toMatchObject([{ reason: 'Broken zip' }])
    // No id or sign-in name stands where the page shows a person's name.
    expect(open[0].openedBy).toBeNull()
    expect(await at(productId, A)).toEqual([5, 0, 5])
  })
  it('refused: no lot, no recall, no reason, a stray field, no lots right', async () => {
    expect(await refused(T, { action: 'open', lotId: 'no-such', reason: 'x' })).toContain('Lot not found')
    expect(await refused(T, { action: 'close', recallId: 'no-such' })).toContain('Recall not found')
    expect(await refused(T, { action: 'open', lotId: 'x' })).toContain('needs reason')
    expect(await refused(T, { action: 'close', recallId: 'x', reason: 'y' })).toContain('reason: not for close')
    await expect(callTool(principal([FEATURES.aiRun, FEATURES.inventoryView, FEATURES.inventoryAdjust]), T, { action: 'open', lotId: 'x', reason: 'y' })).rejects.toThrow()
  })
})

describe('reserve-stock: units that may not be sold, a part release, a write-off', () => {
  const T = 'reserve-stock'
  const hold = async (productId: string, quantity: number, reason = 'DAMAGED') => (await run(T, { action: 'reserve', productId, location: A, quantity, reason, note: 'Wet box' }))

  it('hold as damaged, release some, its undo; write off some; the rest stays held', async () => {
    const productId = await aProduct(10)
    const held = await hold(productId, 6)
    expect(held.asked.preview.hold).toMatchObject({ reason: 'DAMAGED', lastsUntil: 'released or written off' })
    expect(held.asked.preview.note).toContain('fewer units')
    expect(await at(productId, A)).toEqual([10, 6, 4])

    const released = await run(T, { action: 'release', productId, reservationId: held.done.data.reservationId, quantity: 2 })
    expect(released.asked.preview.note).toContain('more units, 6 available')
    expect(released.done.data.stillHeld.quantity).toBe(4)
    expect(await at(productId, A)).toEqual([10, 4, 6])
    expect(await undoOf(T, released.change)).toEqual({ tool: T, args: { action: 'reserve', productId, location: A, quantity: 2, reason: 'DAMAGED' } })

    const reservationId = released.done.data.stillHeld.reservationId
    const off = await run(T, { action: 'write-off', productId, reservationId, quantity: 3 })
    expect(off.asked.preview).toMatchObject({ hold: { quantity: 3, staysHeld: 1 }, stock: { onHand: 10, onHandAfter: 7 }, note: expect.stringContaining('no undo') })
    expect(await at(productId, A)).toEqual([7, 1, 6])
    expect(await undoOf(T, off.change)).toMatchObject({ refusal: expect.stringContaining('do not come back') })
    expect(await refused(T, { action: 'write-off', productId, reservationId })).toContain('already')
  })

  it('never releases or writes off a hold of an order, a transfer order or an FBA send, whatever its reason', async () => {
    const productId = await aProduct(10)
    const levelId = await inside(async () => (await database.client.stockLevel.findFirstOrThrow({ where: { productId } })).id)
    const order = await inside(() => database.client.order.create({ data: { channel: 'EBAY', channelOrderId: 'TEST-PR7-1', marketplace: 'IT', status: 'PROCESSING', currencyCode: 'EUR', totalPrice: '1.00', customerName: 'Test Buyer', customerEmail: 'buyer@example.test', shippingAddress: {} } as never }))
    const of = (reason: string, orderId: string | null = null) => inside(async () => (await database.client.stockReservation.create({ data: { stockLevelId: levelId, quantity: 1, reason, orderId, expiresAt: new Date(Date.now() + 1e8) } })).id)
    const list: Array<[string, string]> = [
      [await of('OPEN_ORDER', order.id), 'order\'s'], [await of('PENDING_ORDER'), 'order\'s'], [await of('DAMAGED', order.id), 'order\'s'], [await of('MANUAL_HOLD', order.id), 'order\'s'],
      [await of('TRANSFER'), 'transfer order\'s'], [await of('FBA_SEND'), 'no person made this hold'],
    ]
    for (const [reservationId, words] of list) {
      for (const action of ['release', 'write-off']) expect(await refused(T, { action, productId, reservationId })).toContain(words)
      expect(await inside(() => database.client.stockReservation.findUniqueOrThrow({ where: { id: reservationId } }))).toMatchObject({ releasedAt: null, consumedAt: null })
    }
  })

  it('refused: FBA, too many units, a write-off of a sellable hold, days on a damaged hold, stray fields', async () => {
    const productId = await aProduct(5, 8)
    expect(await refused(T, { action: 'reserve', productId, location: FBA, quantity: 1, reason: 'DAMAGED' })).toContain('Amazon FBA stock')
    expect(await refused(T, { action: 'reserve', productId, location: A, quantity: 6, reason: 'DAMAGED' })).toContain('only 5 available')
    expect(await refused(T, { action: 'reserve', productId, location: A, quantity: 1, reason: 'QC_HOLD', days: 3 })).toContain('no end date')
    const { done } = await hold(productId, 2, 'MANUAL_HOLD')
    const { reservationId } = done.data
    expect(await refused(T, { action: 'write-off', productId, reservationId })).toContain('this one is MANUAL_HOLD')
    expect(await refused(T, { action: 'release', productId, reservationId, quantity: 3 })).toContain('the hold has 2 units; 3 asked')
    expect(await refused(T, { action: 'release', productId, reservationId, reason: 'DAMAGED' })).toContain('reason: not for release')
    // A hold that lies at Amazon's location (an old row) is not touched either.
    const fbaHold = await inside(async () => {
      const level = await database.client.stockLevel.findFirstOrThrow({ where: { productId, locationId: ids[FBA] } })
      return (await database.client.stockReservation.create({ data: { stockLevelId: level.id, quantity: 1, reason: 'DAMAGED', expiresAt: new Date(Date.now() + 1e8) } })).id
    })
    for (const action of ['release', 'write-off']) expect(await refused(T, { action, productId, reservationId: fbaHold })).toContain('Amazon FBA stock')
    expect(await at(productId, FBA)).toEqual([8, 0, 8])
  })
})

describe('bins: set-stock-location, transfer-stock, receive-stock', () => {
  it('make, change, switch off and on a bin, each with its undo', async () => {
    const T = 'set-stock-location'
    const made = await run(T, { action: 'create-bin', location: A, bin: 'N-01', zone: 'N', capacity: 20 })
    expect(made.asked.preview).toMatchObject({ bin: { code: 'N-01' }, changes: { created: { code: 'N-01', zone: 'N', capacity: 20 } } })
    await undo(T, made.change)
    expect(await refused(T, { action: 'create-bin', location: A, bin: 'N-01' })).toContain('switched off')
    const on = await run(T, { action: 'bin-on', location: A, bin: 'n-01' })
    const changed = await run(T, { action: 'change-bin', location: A, bin: 'N-01', name: 'Top', capacity: 5 })
    expect(changed.asked.preview.changes).toEqual({ name: { from: null, to: 'Top' }, capacity: { from: 20, to: 5 } })
    await undo(T, changed.change)
    const row = () => inside(() => database.client.stockBin.findFirstOrThrow({ where: { code: 'N-01', locationId: ids[A] } }))
    expect(await row()).toMatchObject({ name: null, zone: 'N', capacity: 20, isActive: true })
    await undo(T, on.change)
    expect((await row()).isActive).toBe(false)
    expect(await refused(T, { action: 'change-bin', location: A, bin: 'N-01', zone: 'N' })).toContain('Nothing to change')
    expect(await refused(T, { action: 'create-bin', location: FBA, bin: 'X' })).toContain('Amazon FBA stock')
    expect(await refused(T, { action: 'bin-off', location: A })).toContain('bin is required')
    expect(await refused(T, { action: 'archive', location: B, bin: 'A-01' })).toContain('for a bin')
    expect(await refused(T, { action: 'rename', location: B, name: null })).toContain('name is required')
  })

  it('a bin with units is not switched off; units move between bins and back; the count does not change', async () => {
    const productId = await aProduct(7)
    await toBin(productId, 'A-01', 5)
    expect(await refused('set-stock-location', { action: 'bin-off', location: A, bin: 'A-01' })).toContain('still holds 5 units')
    const move = (quantity: number, over: Args = {}) => ({ action: 'bins', items: [{ productId, fromLocation: A, fromBin: 'A-01', toBin: 'A-02', quantity, ...over }] })
    const moved = await run('transfer-stock', move(3))
    expect(moved.asked.preview).toMatchObject({ changes: [{ fromBin: 'A-01', toBin: 'A-02', quantity: 3, inFromBin: 5, inToBin: 0 }], totals: { rows: 1, units: 3 } })
    expect([await binUnits(productId, 'A-01'), await binUnits(productId, 'A-02'), await at(productId, A)]).toEqual([2, 3, [7, 0, 7]])
    expect(await refused('transfer-stock', move(3))).toContain('holds 2; 3 asked')
    await undo('transfer-stock', moved.change)
    expect([await binUnits(productId, 'A-01'), await binUnits(productId, 'A-02')]).toEqual([5, 0])
    expect(await refused('transfer-stock', move(1, { toBin: 'A-03' }))).toContain('switched off')
    expect(await refused('transfer-stock', move(1, { toBin: 'A-01' }))).toContain('same bin')
    expect(await refused('transfer-stock', move(1, { toBin: 'Z' }))).toContain('no bin Z')
    expect(await refused('transfer-stock', move(1, { toLocation: B }))).toContain('one warehouse')
    expect(await refused('transfer-stock', { items: [{ productId, fromLocation: A, quantity: 1 }] })).toContain('toLocation is required')
    expect(await refused('transfer-stock', { items: [{ productId, fromLocation: A, toLocation: B, toBin: 'A-01', quantity: 1 }] })).toContain('names no bin')
    // Two rows that together ask for more than the bin holds.
    expect(await refused('transfer-stock', { action: 'bins', items: [...move(3).items, ...move(3).items] })).toContain('holds 5; 6 asked')
  })

  it('receive names the bin; a bin that is off or not there is refused and nothing is booked', async () => {
    const productId = await aProduct(0)
    const shipmentId = await inside(async () => {
      const product = await database.client.product.findUniqueOrThrow({ where: { id: productId } })
      return (await database.client.inboundShipment.create({ data: { type: 'SUPPLIER', status: 'IN_TRANSIT', warehouseId: ids[`${A}-wh`], reference: 'TEST-PR7-IN', items: { create: [{ productId, sku: product.sku, quantityExpected: 6 }] } } as never })).id
    })
    const receive = (bin: string) => ({ shipmentId, lines: [{ productId, quantity: 4, bin }] })
    expect(await refused('receive-stock', receive('A-03'))).toContain('switched off')
    expect(await refused('receive-stock', receive('Z'))).toContain('is not at')
    expect(await refused('receive-stock', { action: 'undo-receive', ...receive('A-01') })).toContain('when units are received')
    expect(await at(productId, A)).toEqual([0, 0, 0])
    const got = await run('receive-stock', receive('A-02'))
    expect(got.asked.preview).toMatchObject({ lines: [{ bin: 'A-02', receiving: 4 }], note: expect.stringContaining('not out of the count of the bin') })
    expect([await binUnits(productId, 'A-02'), await at(productId, A)]).toEqual([4, [4, 0, 4]])
  })
})
