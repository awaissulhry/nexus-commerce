/** Settings › Team: two people change one role. What the first one did is never written over by a window that is older. */
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import { formulaDatabase } from '../test-support/formula-database.js'
import { testsInBusiness } from '../test-support/business.js'

let database: Awaited<ReturnType<typeof formulaDatabase>>
vi.mock('../db.js', () => ({ default: new Proxy({}, { get: (_target, property) => Reflect.get(database.client, property) }) }))
import { updateRole } from './team-access.service.js'

testsInBusiness()
beforeAll(async () => { database = await formulaDatabase() }, 180_000)
afterAll(async () => { await database?.close() }, 60_000)

it('🔴 the rights the window showed must still stand; a new name alone keeps the rights somebody changed meanwhile', async () => {
  const db = database.client as any
  const { id } = await db.role.create({ data: { key: 'test-staff', name: 'Test staff', description: '', permissions: ['orders.view'], isSystem: false } })
  const now = () => db.role.findUniqueOrThrow({ where: { id }, select: { name: true, permissions: true } })
  await updateRole(id, { permissions: ['orders.view', 'inventory.view'], seen: ['orders.view'] })
  await expect(updateRole(id, { permissions: [], seen: ['orders.view'] })).rejects.toMatchObject({ code: 'role_changed' })
  expect((await now()).permissions).toEqual(['orders.view', 'inventory.view'])
  await updateRole(id, { name: 'Test packers' })
  expect(await now()).toEqual({ name: 'Test packers', permissions: ['orders.view', 'inventory.view'] })
})
