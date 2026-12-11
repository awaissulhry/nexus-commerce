/**
 * The production database may run on loopback (self-hosted in Docker, or reached through a tunnel), so "the host is
 * loopback" no longer proves "this is a scratch server". These arms prove the shared check refuses a server that
 * holds `nexus_production`, and that the web e2e seed — which used to trust loopback alone — refuses it by name.
 * Every refusal arm has a positive control beside it. No arm opens a real database connection.
 */
import { describe, expect, it } from 'vitest'
import { spawnSync } from 'node:child_process'
import { join } from 'node:path'
import { PRODUCTION_DATABASE_NAME, isProductionDatabaseName, refuseProductionServer } from './production-database-guard.mjs'

/** A pg-shaped client whose server holds exactly the given databases. */
const serverHolding = (databases: string[]) => {
  const queries: unknown[][] = []
  return {
    queries,
    query: async (sql: string, params: unknown[]) => {
      queries.push([sql, params])
      const rows = databases.filter(name => name.toLowerCase() === String(params[0])).map(() => ({ '?column?': 1 }))
      return { rowCount: rows.length, rows }
    },
  }
}

describe('refuseProductionServer', () => {
  it('REFUSES a server that holds nexus_production, whatever database the client is on', async () => {
    await expect(refuseProductionServer(serverHolding(['postgres', 'nexus_production', 'nexus_test_x']), 'arm'))
      .rejects.toThrow(/REFUSED: arm .*"nexus_production"/)
  })

  it('positive control — a development or disposable server passes, and the server was really asked', async () => {
    const client = serverHolding(['postgres', 'nexus_development', 'nexus_test_x'])
    await expect(refuseProductionServer(client, 'arm')).resolves.toBeUndefined()
    expect(client.queries).toEqual([['SELECT 1 FROM pg_database WHERE lower(datname) = $1', [PRODUCTION_DATABASE_NAME]]])
  })

  it('knows the name, case-insensitively, and nothing else', () => {
    expect(isProductionDatabaseName('nexus_production')).toBe(true)
    expect(isProductionDatabaseName('NEXUS_PRODUCTION')).toBe(true)
    expect(isProductionDatabaseName('nexus_development')).toBe(false)
    expect(isProductionDatabaseName('nexus_production_test')).toBe(false)
    expect(isProductionDatabaseName(undefined)).toBe(false)
  })
})

describe('apps/web/tests/fixtures/bulk-autosave-seed.mjs — refuses before it connects', () => {
  const seed = join(__dirname, '..', '..', '..', 'apps', 'web', 'tests', 'fixtures', 'bulk-autosave-seed.mjs')
  // Port 1 on loopback: nothing listens there, so a run that got past the name rule would fail on connect instead.
  const run = (database: string) => spawnSync(process.execPath, [seed, '1'], {
    env: { ...process.env, E2E_DATABASE_URL: `postgresql://u:p@127.0.0.1:1/${database}` },
    encoding: 'utf8',
    timeout: 20_000,
  })

  it('REFUSES nexus_production on loopback, by name', () => {
    const result = run('nexus_production')
    expect(result.status).not.toBe(0)
    expect(result.stderr).toContain('Refusing database "nexus_production"')
  })

  it('REFUSES any other name that is neither nexus_development nor *test*', () => {
    const result = run('nexus_prod')
    expect(result.status).not.toBe(0)
    expect(result.stderr).toContain('Refusing database "nexus_prod"')
  })

  it('positive control — a *test* database passes the name rule and only then fails to connect', () => {
    const result = run('nexus_test_seed')
    expect(result.status).not.toBe(0)
    expect(result.stderr).not.toContain('Refusing')
    expect(result.stderr).toMatch(/ECONNREFUSED|connect/)
  })
})
