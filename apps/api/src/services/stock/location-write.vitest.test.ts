/**
 * Step 2 "Sells from" — switching a stock location on or off (`updateStockLocation`, `deactivateStockLocation`).
 *
 * A switched-off warehouse feeds no listing (loadSyncLedgers), so: a location that still holds units (on hand, or held
 * for an order) is never switched off — its markets would lose that stock while showing a number nothing re-sends —
 * and every switch on or off re-works the quantities of the products stocked there, in the background. A rename re-works
 * nothing. The built-in refusals are unchanged. Real SQL (PGlite with the production schema).
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { formulaDatabase } from '../../test-support/formula-database.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../../lib/workspace-context.js'

const stand = vi.hoisted(() => ({ recascaded: [] as Array<{ productIds: string[]; actor: string }> }))

let database: Awaited<ReturnType<typeof formulaDatabase>>
vi.mock('../../db.js', async () => {
  const { contextualDatabase } = await import('../../lib/database-context.js')
  let wrapped: object | null = null
  return { default: new Proxy({}, { get: (_target, property) => Reflect.get((wrapped ??= contextualDatabase(database.client as never)), property) }) }
})
vi.mock('../stock-movement.service.js', () => ({
  recascadeAfterSyncControlChange: vi.fn(async (productIds: string[], actor: string) => {
    stand.recascaded.push({ productIds: [...productIds].sort(), actor })
    return { ok: productIds.length, noLedger: 0, failed: 0, heldPricesSent: 0 }
  }),
}))

const business = { workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: ['OWNER'] }
const inside = <T>(work: () => Promise<T>) => withWorkspace(business, work)
const db = () => database.client
const ids: Record<string, string> = {}
const isActive = async (id: string) => (await inside(() => db().stockLocation.findUniqueOrThrow({ where: { id } }))).isActive

beforeAll(async () => {
  database = await formulaDatabase()
  await inside(async () => {
    const c = db()
    ids.main = (await c.stockLocation.create({ data: { type: 'WAREHOUSE', code: 'IT-MAIN', name: 'Main' } })).id
    ids.full = (await c.stockLocation.create({ data: { type: 'WAREHOUSE', code: 'TEST-LW-FULL', name: 'Holds units' } })).id
    ids.held = (await c.stockLocation.create({ data: { type: 'WAREHOUSE', code: 'TEST-LW-HELD', name: 'Holds an order hold' } })).id
    ids.empty = (await c.stockLocation.create({ data: { type: 'WAREHOUSE', code: 'TEST-LW-EMPTY', name: 'Counted out' } })).id
    ids.a = (await c.product.create({ data: { sku: 'TEST-SKU-LW-A', name: 'A', basePrice: '10.00' } })).id
    ids.b = (await c.product.create({ data: { sku: 'TEST-SKU-LW-B', name: 'B', basePrice: '10.00' } })).id
    await c.stockLevel.create({ data: { productId: ids.a, locationId: ids.full, quantity: 3, reserved: 0, available: 3 } })
    await c.stockLevel.create({ data: { productId: ids.a, locationId: ids.held, quantity: 0, reserved: 0, available: 0 } })
    await c.stockLevel.create({ data: { productId: ids.a, locationId: ids.empty, quantity: 0, reserved: 0, available: 0 } })
    await c.stockLevel.create({ data: { productId: ids.b, locationId: ids.empty, quantity: 0, reserved: 0, available: 0 } })
  })
}, 180_000)

afterAll(async () => {
  await database?.close()
}, 60_000)

beforeEach(() => {
  stand.recascaded = []
})

describe('Step 2 — switching a location on or off', () => {
  it('a location that still holds units is not switched off, by PATCH or DELETE: 409, nothing changed, nothing re-pushed', async () => {
    const { deactivateStockLocation, updateStockLocation } = await import('./location-write.service.js')
    await expect(inside(() => updateStockLocation(ids.full, { isActive: false }))).rejects.toMatchObject({
      status: 409, message: 'TEST-LW-FULL still holds 3 units: move or count them out first. A location is switched off only at 0.',
    })
    await expect(inside(() => deactivateStockLocation(ids.full))).rejects.toMatchObject({ status: 409 })
    expect(await isActive(ids.full)).toBe(true)
    expect(stand.recascaded).toEqual([])
  })

  it('a unit held for an order counts as held: refused too', async () => {
    const { deactivateStockLocation } = await import('./location-write.service.js')
    // A data shape the CHECK allows only with quantity ≥ reserved: put one unit on hand and hold it.
    await inside(() => db().stockLevel.updateMany({ where: { locationId: ids.held }, data: { quantity: 1, reserved: 1, available: 0 } }))
    await expect(inside(() => deactivateStockLocation(ids.held))).rejects.toMatchObject({ status: 409, message: expect.stringContaining('TEST-LW-HELD still holds 1 units') })
    expect(await isActive(ids.held)).toBe(true)
  })

  it('a counted-out location is switched off, and the products stocked there are re-worked', async () => {
    const { updateStockLocation } = await import('./location-write.service.js')
    await inside(() => updateStockLocation(ids.empty, { isActive: false }, 'person:test'))
    expect(await isActive(ids.empty)).toBe(false)
    await vi.waitFor(() => expect(stand.recascaded).toEqual([{ productIds: [ids.a, ids.b].sort(), actor: 'person:test' }]))
  })

  it('switching it back on re-works them again; a rename, or "on" when already on, re-works nothing', async () => {
    const { updateStockLocation } = await import('./location-write.service.js')
    await inside(() => updateStockLocation(ids.empty, { isActive: true }))
    expect(await isActive(ids.empty)).toBe(true)
    await vi.waitFor(() => expect(stand.recascaded).toEqual([{ productIds: [ids.a, ids.b].sort(), actor: 'stock-location' }]))
    stand.recascaded = []
    await inside(() => updateStockLocation(ids.empty, { name: 'Renamed', isActive: true }))
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(stand.recascaded).toEqual([])
  })

  it('DELETE switches a counted-out location off and re-works its products; a second DELETE is a no-op', async () => {
    const { deactivateStockLocation } = await import('./location-write.service.js')
    await inside(() => deactivateStockLocation(ids.empty))
    expect(await isActive(ids.empty)).toBe(false)
    await vi.waitFor(() => expect(stand.recascaded).toHaveLength(1))
    stand.recascaded = []
    await inside(() => deactivateStockLocation(ids.empty))
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(stand.recascaded).toEqual([])
  })

  it('creating a WAREHOUSE location makes its Warehouse row, linked, with the address and postcode; FBA makes none', async () => {
    const { createStockLocation } = await import('./location-write.service.js')
    const created = await inside(() => createStockLocation({
      name: ' Bologna ', code: 'test-lw-bo', type: 'WAREHOUSE', servesMarketplaces: ['IT'],
      address: { street: ' Via Roma 1 ', city: 'Bologna', postcode: '40121', country: 'it' },
    }))
    expect(created).toMatchObject({ code: 'TEST-LW-BO', name: 'Bologna', warehouseId: expect.any(String), address: { street: ' Via Roma 1 ', postcode: '40121' } })
    const warehouse = await inside(() => db().warehouse.findUniqueOrThrow({ where: { id: created.warehouseId! } }))
    expect(warehouse).toMatchObject({ code: 'TEST-LW-BO', name: 'Bologna', addressLine1: 'Via Roma 1', addressLine2: null, city: 'Bologna', postalCode: '40121', country: 'IT', isDefault: false, isActive: true, sharedFromLocationId: null })

    const fba = await inside(() => createStockLocation({ name: 'FBA two', code: 'TEST-LW-FBA', type: 'AMAZON_FBA', servesMarketplaces: [] }))
    expect(fba.warehouseId).toBeNull()
    expect(await inside(() => db().warehouse.count({ where: { code: 'TEST-LW-FBA' } }))).toBe(0)
  })

  it('a warehouse code already taken is refused (409) and no location is made', async () => {
    const { createStockLocation } = await import('./location-write.service.js')
    await inside(() => db().warehouse.create({ data: { code: 'TEST-LW-TAKEN', name: 'Orphan warehouse' } }))
    await expect(inside(() => createStockLocation({ name: 'Taken', code: 'TEST-LW-TAKEN', type: 'WAREHOUSE', servesMarketplaces: [] })))
      .rejects.toMatchObject({ status: 409, code: 'WAREHOUSE_CODE_TAKEN', message: 'Warehouse code TEST-LW-TAKEN already exists' })
    expect(await inside(() => db().stockLocation.count({ where: { code: 'TEST-LW-TAKEN' } }))).toBe(0)
  })

  it('a Shopify location is refused by DELETE as by PATCH (409 SHOPIFY_LOCATION_OWN_TAB) and stays on', async () => {
    const { deactivateStockLocation, updateStockLocation } = await import('./location-write.service.js')
    const shopify = (await inside(() => db().stockLocation.create({ data: { type: 'SHOPIFY_LOCATION', code: 'TEST-LW-SHOP', name: 'Shopify shop', externalChannel: 'SHOPIFY' } }))).id
    const refusal = { status: 409, code: 'SHOPIFY_LOCATION_OWN_TAB', message: 'Shopify locations are switched in their own tab.' }
    await expect(inside(() => deactivateStockLocation(shopify))).rejects.toMatchObject(refusal)
    await expect(inside(() => updateStockLocation(shopify, { isActive: false }))).rejects.toMatchObject(refusal)
    expect(await isActive(shopify)).toBe(true)
    expect(stand.recascaded).toEqual([])
  })

  it('a location without a Warehouse switches off and on as before', async () => {
    const { updateStockLocation } = await import('./location-write.service.js')
    const bare = (await inside(() => db().stockLocation.create({ data: { type: 'WAREHOUSE', code: 'TEST-LW-BARE', name: 'No warehouse row' } }))).id
    await inside(() => updateStockLocation(bare, { isActive: false }))
    expect(await isActive(bare)).toBe(false)
    await inside(() => updateStockLocation(bare, { isActive: true }))
    expect(await isActive(bare)).toBe(true)
  })

  it('the built-in refusals are unchanged', async () => {
    const { deactivateStockLocation, updateStockLocation } = await import('./location-write.service.js')
    await expect(inside(() => updateStockLocation(ids.main, { isActive: false }))).rejects.toMatchObject({ status: 409, message: 'Choose another default warehouse before deactivating this location.' })
    await expect(inside(() => deactivateStockLocation(ids.main))).rejects.toMatchObject({ status: 409, message: 'Built-in location IT-MAIN cannot be deactivated here' })
  })
})

describe('a location and its Warehouse switch on and off together', () => {
  const both = async (locationId: string, warehouseId: string) => ({
    location: await isActive(locationId),
    warehouse: (await inside(() => db().warehouse.findUniqueOrThrow({ where: { id: warehouseId } }))).isActive,
  })
  const linked = async (code: string, units: number) => inside(async () => {
    const warehouse = await db().warehouse.create({ data: { code, name: code } })
    const location = await db().stockLocation.create({ data: { type: 'WAREHOUSE', code, name: code, warehouseId: warehouse.id } })
    await db().stockLevel.create({ data: { productId: ids.b, locationId: location.id, quantity: units, reserved: 0, available: units } })
    return { location: location.id, warehouse: warehouse.id }
  })

  it('PATCH off switches both off; PATCH on switches both on', async () => {
    const { updateStockLocation } = await import('./location-write.service.js')
    const pair = await linked('TEST-LW-WH-PATCH', 0)
    await inside(() => updateStockLocation(pair.location, { isActive: false }))
    expect(await both(pair.location, pair.warehouse)).toEqual({ location: false, warehouse: false })
    await inside(() => updateStockLocation(pair.location, { isActive: true }))
    expect(await both(pair.location, pair.warehouse)).toEqual({ location: true, warehouse: true })
  })

  it('DELETE switches both off', async () => {
    const { deactivateStockLocation } = await import('./location-write.service.js')
    const pair = await linked('TEST-LW-WH-DEL', 0)
    await inside(() => deactivateStockLocation(pair.location))
    expect(await both(pair.location, pair.warehouse)).toEqual({ location: false, warehouse: false })
  })

  it('a refused switch-off (units held) changes neither, by PATCH or DELETE', async () => {
    const { deactivateStockLocation, updateStockLocation } = await import('./location-write.service.js')
    const pair = await linked('TEST-LW-WH-FULL', 2)
    await expect(inside(() => updateStockLocation(pair.location, { isActive: false }))).rejects.toMatchObject({ status: 409 })
    await expect(inside(() => deactivateStockLocation(pair.location))).rejects.toMatchObject({ status: 409 })
    expect(await both(pair.location, pair.warehouse)).toEqual({ location: true, warehouse: true })
  })

  it('a shared-stock copy Warehouse is never touched', async () => {
    const { updateStockLocation } = await import('./location-write.service.js')
    const pair = await linked('TEST-LW-WH-COPY', 0)
    await inside(() => db().warehouse.update({ where: { id: pair.warehouse }, data: { sharedFromLocationId: 'other-business-location' } }))
    await inside(() => updateStockLocation(pair.location, { isActive: false }))
    expect(await both(pair.location, pair.warehouse)).toEqual({ location: false, warehouse: true })
  })
})
