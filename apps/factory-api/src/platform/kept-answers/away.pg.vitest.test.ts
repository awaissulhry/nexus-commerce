import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { newId } from '@nexus/factory-domain/core/ids'
// The factory-db seeds are no package export: a test reads them where they live.
import { seed as seedCore } from '../../../../../packages/factory-db/seed/_core'
import { seedUuid } from '../../../../../packages/factory-db/src/seeding'
import { callerFor, command } from '../../core/command'
import { startHarness, type Harness } from '../auth/sessions/testing/harness'
import { systemContext } from '../outbox/system'
import { keptAnswersAway } from './away'

/**
 * What commands answered goes after its thirty days, on a throwaway database: an old answer to a person goes, a young one and the system's own
 * stay, another tenant's is its own; the same press after that is a new press. Every name is made up.
 */

let h: Harness
const NS = 'kept-answers'
const T = seedUuid(NS, 'tenant')
const PERSON = newId()
const said: Record<string, unknown>[] = []
const log = { info: (what: Record<string, unknown>) => void said.push(what), warn: () => undefined, error: (what: Record<string, unknown>) => void said.push(what) } as never
const admin = async <R = Record<string, any>>(sql: string, values: unknown[] = []): Promise<R[]> => (await h.db.admin.query(sql, values)).rows as R[]
const night = () => keptAnswersAway({ database: h.database, log })

const office = () => callerFor(h.database, { audience: 'office', tenantId: T, actorId: PERSON, grants: [], requestId: newId() })
/** A press as a person makes it, or the system: it answers how often it was really done. */
let done = 0
const press = async (caller: ReturnType<typeof office>, key: string) =>
  command(caller, { name: 'test.press', idempotencyKey: key, input: {} }, async ({ audit }) => {
    done += 1
    audit({ recordType: 'Tenant', recordId: T, after: { made: 'up' } })
    return { phone: 'made-up 000', times: done }
  })
const daysOld = (key: string, days: number) =>
  admin(`DO $$ BEGIN SET LOCAL session_replication_role = replica; UPDATE "IdempotencyReceipt" SET "createdAt" = now() - interval '${days} days', "expiresAt" = now() - interval '${days} days' + interval '30 days' WHERE key = '${key}'; END $$`)
const kept = async () => (await admin<{ key: string }>(`SELECT key FROM "IdempotencyReceipt" WHERE scope = 'test.press' ORDER BY key`)).map((row) => row.key)

beforeAll(async () => {
  h = await startHarness('kept_answers')
  await seedCore({ db: h.database, namespace: NS })
}, 600_000)

afterAll(async () => {
  await h?.close()
}, 60_000)

describe('what a command answered', () => {
  it('goes after its thirty days, only answers to people; the same press after that is a new press', async () => {
    await press(office(), 'made-up-old-press')
    await press(office(), 'made-up-young-press')
    await press(callerFor(h.database, systemContext(T, newId())), 'made-up-system-once')
    await daysOld('made-up-old-press', 31)
    await daysOld('made-up-young-press', 29)
    await daysOld('made-up-system-once', 400)

    // Until its day a press that comes twice is done once.
    expect(await press(office(), 'made-up-young-press')).toMatchObject({ replayed: true, result: { times: 2 } })
    expect(await night()).toMatchObject({ answers: 1, failed: 0 })
    expect(await kept()).toEqual(['made-up-system-once', 'made-up-young-press'])
    // The log says how many, never whose or what.
    expect(said.at(-1)).toEqual({ answers: 1, failed: 0 })
    expect(await press(office(), 'made-up-old-press')).toMatchObject({ replayed: false, result: { times: 4 } })
    expect(await press(callerFor(h.database, systemContext(T, newId())), 'made-up-system-once')).toMatchObject({ replayed: true })
    expect(await night()).toMatchObject({ answers: 0 })
  })

  it('has one door: no role deletes from the ledger, a floor or a partner does not open it, and another tenant takes only its own', async () => {
    await press(office(), 'made-up-of-this-tenant')
    await daysOld('made-up-of-this-tenant', 40)
    const as = (scope: object, sql: string) => h.database.withScope(scope as never, (db) => (db as { $queryRawUnsafe(sql: string): Promise<unknown[]> }).$queryRawUnsafe(sql))
    const mine = { audience: 'office', tenantId: T, actorId: PERSON }
    await expect(as(mine, `DELETE FROM "IdempotencyReceipt" WHERE key = 'made-up-of-this-tenant' RETURNING id`)).rejects.toThrow(/permission denied/)
    const door = 'SELECT "factory_kept_answers_away"(10) AS gone'
    await expect(as({ audience: 'floor', tenantId: T, siteId: seedUuid(NS, 'site:A1'), actorId: newId() }, door)).rejects.toThrow(/permission denied/)
    expect(await as({ audience: 'office', tenantId: newId(), actorId: PERSON }, door)).toEqual([{ gone: 0 }])
    expect(await kept()).toContain('made-up-of-this-tenant')
    expect(await as(mine, door)).toEqual([{ gone: 1 }])
  })
})
