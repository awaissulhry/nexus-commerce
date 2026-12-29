/**
 * Settings › Company — several people save the form they opened at the same moment, on a REAL multi-connection PostgreSQL (on one
 * connection the saves queue up, and the look before the write is never too old). One is saved, the others hear it.
 * Needs NEXUS_TEST_CONCURRENT_PG_URL (scripts/run-real-postgres-tests.mjs); SKIPS without it.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { CONCURRENT_PG_ENV, concurrentDatabase, concurrentDatabaseUrl } from '../../test-support/concurrent-database.js'
import { LEGACY_WORKSPACE_ID, withWorkspace } from '../../lib/workspace-context.js'

let database: Awaited<ReturnType<typeof concurrentDatabase>>
vi.mock('../../db.js', () => ({ default: new Proxy({} as Record<string, unknown>, { get: (_t, property) => (database.client as unknown as Record<string, unknown>)[property as string] }) }))
vi.mock('../../lib/queue.js', async () => (await import('../../test-support/fake-queue-module.js')).fakeQueueModule())

const inside = <T>(work: () => Promise<T>) => withWorkspace({ workspaceId: LEGACY_WORKSPACE_ID, actorUserId: null, membershipId: null, roleKeys: ['OWNER'] }, work)

describe.skipIf(!concurrentDatabaseUrl())(`the company form saved at the same moment (needs ${CONCURRENT_PG_ENV})`, () => {
  beforeAll(async () => { database = await concurrentDatabase({ maxConnections: 16 }) }, 180_000)
  afterAll(async () => { await database?.close() }, 60_000)

  it('🔴 eight saves of one opened form: one is saved, seven hear that somebody was faster, and one line stands in the history', async () => {
    const { readCompany, saveCompany } = await import('./company.service.js')
    await inside(() => database.client.accountSettings.create({ data: { businessName: 'Start', country: 'IT', timezone: 'Europe/Rome' } }))
    for (let round = 0; round < 3; round++) {
      const { version } = await inside(() => readCompany(false))
      const lines = await inside(() => database.client.auditLog.count({ where: { entityType: 'Settings' } }))
      const answers = await Promise.all(Array.from({ length: 8 }, (_, i) => inside(() => saveCompany({ street: `Via ${round} n. ${i}` }, version, false))))
      const winner = answers.findIndex((a) => a.ok)
      expect(answers.map((a) => (a.ok === true ? 200 : a.status)).sort()).toEqual([200, 409, 409, 409, 409, 409, 409, 409])
      const saved = await inside(() => readCompany(false))
      expect([saved.values.street, saved.documentAddress]).toEqual([`Via ${round} n. ${winner}`, null])
      expect(await inside(() => database.client.auditLog.count({ where: { entityType: 'Settings' } }))).toBe(lines + 1)
    }
  }, 60_000)
})
