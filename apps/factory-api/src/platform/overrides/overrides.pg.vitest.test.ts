import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { openFactoryDatabase, RUNTIME_LOGIN, type FactoryDatabase } from '@nexus/factory-db'
import { migratedDatabase, type MigratedDatabase } from '@nexus/factory-db/testing'
import { newId } from '@nexus/factory-domain/core/ids'
import { OverrideNeededError, type CheckResult, type OverrideInput } from '@nexus/factory-domain/core/overrides'
import { fixedClock } from '@nexus/factory-domain/core/time'
import { callerFor, COMMAND_SETTINGS, runCommand, type CommandSettings } from '../../core/command'
import type { RequestContext } from '../../core/context'
import { passChecks } from './overrides'

/**
 * owr-b-61 — THE OVERRIDE KIT on a REAL database (a throwaway PostgreSQL 17 from the migrations; the runtime login factory_app through
 * the audited pool, as the API runs). The example is a TEST command and a TEST table with two triggers (no lane's row): a BUSINESS
 * trigger ("more than 10 needs a reason") that asks factory_override_allows, and an INTEGRITY trigger ("never negative") that never
 * asks. Run with `node scripts/factory/run-pg-tests.mjs platform/overrides/overrides.pg`.
 */
const NOW = new Date(Math.floor(Date.now() / 1000) * 1000).toISOString()
const SETTINGS: CommandSettings = { ...COMMAND_SETTINGS, clock: fixedClock(NOW) }
const tenant = newId()
const company = newId()
const actor = newId()
let db: MigratedDatabase
let database: FactoryDatabase
const admin = async <T = Record<string, unknown>>(sql: string, values: unknown[] = []): Promise<T[]> => (await db.admin.query(sql, values)).rows as T[]
const office = (): RequestContext => ({ audience: 'office', tenantId: tenant, actorId: actor, companyId: company, grants: [], requestId: newId() })

const TOO_MANY: CheckResult = { code: 'PROBE_TOO_MANY', words: 'More than 10 needs a reason (made-up rule).', overridable: true }
/** A stop on the domain's list of ticks: its trigger asks only that the code was passed. */
const UNWEIGHED: CheckResult = { code: 'PACK_WITHOUT_WEIGHTS', words: 'Seven is not weighed (made-up rule).', overridable: true }
const NEGATIVE: CheckResult = { code: 'PROBE_NEGATIVE', words: 'Never negative (made-up rule).', overridable: false }

/** The test act: its checks, then one row of the test table (the triggers speak too), then its audit row. */
function probe(qty: number, override?: OverrideInput) {
  const id = newId()
  const checks = [...(qty > 10 ? [TOO_MANY] : []), ...(qty % 7 === 0 ? [UNWEIGHED] : []), ...(qty < 0 ? [NEGATIVE] : [])]
  return {
    id,
    run: () =>
      runCommand(callerFor(database, office()), { name: 'sites.rename', input: { qty, ...(override ? { override } : {}) } }, async (tools) => {
        await passChecks(tools, checks, override)
        await tools.tx.$executeRaw`INSERT INTO "OverrideProbe" (id, qty) VALUES (${id}::uuid, ${qty})`
        tools.audit({ recordType: 'Site', recordId: id, companyId: company, after: { qty } })
        return { id }
      }, SETTINGS),
  }
}

beforeAll(async () => {
  db = await migratedDatabase('overrides')
  database = await openFactoryDatabase({ connectionString: db.url(RUNTIME_LOGIN), pool: { max: 4 } })
  await admin('INSERT INTO "Tenant" (id, slug, name) VALUES ($1, $2, $2)', [tenant, 'ovr-a'])
  await admin('INSERT INTO "Company" (id, "tenantId", code, "legalName") VALUES ($1, $2, $3, $3)', [company, tenant, 'ovr-a-c'])
  await admin(`CREATE TABLE "OverrideProbe" (id uuid PRIMARY KEY, qty integer NOT NULL)`)
  await admin(`GRANT SELECT, INSERT ON "OverrideProbe" TO "factory_runtime"`)
  await admin(`CREATE FUNCTION override_probe_business() RETURNS trigger LANGUAGE plpgsql AS $f$ BEGIN
      IF NEW.qty > 10 AND NOT "factory_override_allows"('PROBE_TOO_MANY') THEN RAISE EXCEPTION 'More than 10 needs a reason.' USING ERRCODE = '23514'; END IF;
      IF NEW.qty % 7 = 0 AND NOT "factory_override_allows"('PACK_WITHOUT_WEIGHTS') THEN RAISE EXCEPTION 'Seven is not weighed.' USING ERRCODE = '23514'; END IF;
      RETURN NEW; END $f$`)
  await admin(`CREATE FUNCTION override_probe_integrity() RETURNS trigger LANGUAGE plpgsql AS $f$ BEGIN
      IF NEW.qty < 0 THEN RAISE EXCEPTION 'Never negative.' USING ERRCODE = '23514'; END IF;
      RETURN NEW; END $f$`)
  await admin(`CREATE TRIGGER probe_business BEFORE INSERT ON "OverrideProbe" FOR EACH ROW EXECUTE FUNCTION override_probe_business()`)
  await admin(`CREATE TRIGGER probe_integrity BEFORE INSERT ON "OverrideProbe" FOR EACH ROW EXECUTE FUNCTION override_probe_integrity()`)
}, 120_000)

afterAll(async () => {
  await database?.close()
  await db?.close()
}, 60_000)

/** One transaction as a runtime role on the admin's own connection (so "after the transaction" is the same connection). */
async function asRuntime<T>(work: () => Promise<T>, end: 'COMMIT' | 'ROLLBACK' = 'ROLLBACK'): Promise<T> {
  await db.admin.query('BEGIN')
  try {
    await db.admin.query('SET LOCAL ROLE "factory_runtime"')
    const result = await work()
    await db.admin.query(end)
    return result
  } catch (error) {
    await db.admin.query('ROLLBACK')
    throw error
  }
}

describe('owr-b-61: the override kit — the act', () => {
  it('without an override: refused as today (409), the stop listed as override/<CODE>; nothing written', async () => {
    const act = probe(12)
    const refused = act.run()
    await expect(refused).rejects.toBeInstanceOf(OverrideNeededError)
    await expect(act.run()).rejects.toMatchObject({ code: 'conflict', message: TOO_MANY.words, issues: [{ path: 'override/PROBE_TOO_MANY', message: TOO_MANY.words }] })
    expect(await admin('SELECT 1 FROM "OverrideProbe" WHERE id = $1', [act.id])).toEqual([])
  })

  it('a reason under 3 characters, or the code not named: still refused', async () => {
    await expect(probe(12, { reason: 'ok', codes: ['PROBE_TOO_MANY'] }).run()).rejects.toBeInstanceOf(OverrideNeededError)
    await expect(probe(12, { reason: 'A made-up reason', codes: ['SOMETHING_ELSE'] }).run()).rejects.toBeInstanceOf(OverrideNeededError)
  })

  it('with a reason: done — the business trigger passes too — and the audit row carries overridden { codes, reason }', async () => {
    const act = probe(12, { reason: '  Made-up urgent order  ', codes: ['PROBE_TOO_MANY'] })
    await expect(act.run()).resolves.toMatchObject({ result: { id: act.id } })
    expect(await admin<{ qty: number }>('SELECT qty FROM "OverrideProbe" WHERE id = $1', [act.id])).toEqual([{ qty: 12 }])
    const [row] = await admin<{ after: unknown; reason: string }>('SELECT after, reason FROM "AuditLog" WHERE "recordId" = $1', [act.id])
    expect(row).toEqual({ after: { qty: 12, overridden: { codes: ['PROBE_TOO_MANY'], reason: 'Made-up urgent order' } }, reason: 'Made-up urgent order' })
  })

  it('a stop on the list of ticks: done with no words — its trigger passes too — and the audit row says it was ticked, with no reason', async () => {
    await expect(probe(7).run()).rejects.toMatchObject({ code: 'conflict', issues: [{ path: 'override/PACK_WITHOUT_WEIGHTS', message: UNWEIGHED.words }] })
    const act = probe(7, { reason: '', codes: ['PACK_WITHOUT_WEIGHTS'] })
    await expect(act.run()).resolves.toMatchObject({ result: { id: act.id } })
    const [row] = await admin<{ after: unknown; reason: string | null }>('SELECT after, reason FROM "AuditLog" WHERE "recordId" = $1', [act.id])
    expect(row).toEqual({ after: { qty: 7, overridden: { codes: ['PACK_WITHOUT_WEIGHTS'], reason: '', ticked: ['PACK_WITHOUT_WEIGHTS'] } }, reason: null })
  })

  it('beside a stop that needs words: without them it is refused; with them the audit row tells the ticked one from the other', async () => {
    const codes = ['PROBE_TOO_MANY', 'PACK_WITHOUT_WEIGHTS']
    await expect(probe(14, { reason: '', codes }).run()).rejects.toMatchObject({ issues: [{ path: 'override/PROBE_TOO_MANY', message: TOO_MANY.words }] })
    await expect(probe(14, { reason: 'Made-up urgent order', codes, ticked: codes }).run()).rejects.toMatchObject({ issues: [{ path: 'override/PROBE_TOO_MANY', message: TOO_MANY.words }] })
    const act = probe(14, { reason: 'Made-up urgent order', codes, ticked: ['PACK_WITHOUT_WEIGHTS'] })
    await act.run()
    const [row] = await admin<{ after: unknown; reason: string }>('SELECT after, reason FROM "AuditLog" WHERE "recordId" = $1', [act.id])
    expect(row).toEqual({ after: { qty: 14, overridden: { codes, reason: 'Made-up urgent order', ticked: ['PACK_WITHOUT_WEIGHTS'] } }, reason: 'Made-up urgent order' })
  })

  it('a hard stop is never passed: check/<CODE>, even when the override names it', async () => {
    await expect(probe(-1, { reason: 'A made-up reason', codes: ['PROBE_NEGATIVE'] }).run()).rejects.toMatchObject({ code: 'conflict', issues: [{ path: 'check/PROBE_NEGATIVE', message: NEGATIVE.words }] })
  })
})

describe('owr-b-61: the override kit — the database', () => {
  it('a runtime role cannot set factory.override_* by set_config itself (only through factory_override_allow)', async () => {
    await expect(asRuntime(() => db.admin.query("SELECT set_config('factory.override_codes', 'PROBE_TOO_MANY', true)"))).rejects.toThrow(/permission denied for function set_config/)
    await expect(asRuntime(() => db.admin.query("SELECT set_config('factory.override_reason', 'A made-up reason', true)"))).rejects.toThrow(/permission denied for function set_config/)
  })

  it('a reason under 3 characters, a bad code, or no code is refused', async () => {
    await expect(asRuntime(() => db.admin.query(`SELECT "factory_override_allow"(ARRAY['PROBE_TOO_MANY'], ' ok ')`))).rejects.toThrow(/reason of 3 to 500 characters/)
    await expect(asRuntime(() => db.admin.query(`SELECT "factory_override_allow"(ARRAY['probe too many'], 'A made-up reason')`))).rejects.toThrow(/UPPER_SNAKE/)
    await expect(asRuntime(() => db.admin.query(`SELECT "factory_override_allow"(ARRAY[]::text[], 'A made-up reason')`))).rejects.toThrow(/1 to 20 codes/)
  })

  it('the settings live inside the transaction only', async () => {
    const inside = await asRuntime(async () => {
      await db.admin.query(`SELECT "factory_override_allow"(ARRAY['PROBE_TOO_MANY'], 'A made-up reason')`)
      await db.admin.query(`SELECT "factory_override_allow"(ARRAY['PROBE_OTHER'], 'A made-up reason')`)
      return (await db.admin.query(`SELECT "factory_override_allows"('PROBE_TOO_MANY') AS a, "factory_override_allows"('PROBE_OTHER') AS b, "factory_override_allows"('PROBE_NOT_NAMED') AS c`)).rows[0]
    }, 'COMMIT')
    expect(inside).toEqual({ a: true, b: true, c: false })
    const after = (await db.admin.query(`SELECT "factory_override_allows"('PROBE_TOO_MANY') AS a, coalesce(current_setting('factory.override_codes', true), '') AS codes`)).rows[0]
    expect(after).toEqual({ a: false, codes: '' })
  })

  it('the business trigger holds on its own; an integrity trigger ignores the override', async () => {
    await expect(asRuntime(() => db.admin.query(`INSERT INTO "OverrideProbe" (id, qty) VALUES ($1, 12)`, [newId()]))).rejects.toThrow(/More than 10 needs a reason/)
    await expect(
      asRuntime(async () => {
        await db.admin.query(`SELECT "factory_override_allow"(ARRAY['PROBE_NEGATIVE', 'PROBE_TOO_MANY'], 'A made-up reason')`)
        await db.admin.query(`INSERT INTO "OverrideProbe" (id, qty) VALUES ($1, -1)`, [newId()])
      }),
    ).rejects.toThrow(/Never negative/)
  })
})
