import { randomUUID } from 'node:crypto'
import v8 from 'node:v8'
import vm from 'node:vm'
import pg from 'pg'
import { afterAll, describe, expect, it } from 'vitest'
import { clientKey, DEFAULT_CLIENT_CAPACITY, scopedClients, type FactoryScope } from './client'
import { readMigrations } from './policies'
import { SCOPE_DEFINITIONS } from './roles'
import { MIGRATIONS_DIR } from './tools'

/**
 * The per-scope client cache without a database (B-W2b-F9): the key holds exactly what the SQL reads, and what one
 * client costs. Clients are made but never connected: the pool below points nowhere and no query runs.
 *
 * Measured on 11-07 with Prisma 7.10 (main 8daff8c4b): a new client takes 85.5 MB of heap and about 95 ms the moment it
 * is made — Prisma decodes the generated parameterization graph (5.9 MB of base64) into objects of its own for every
 * client — and 10-25 MB of query-compiler memory outside the heap at its first query. The graph grows with each schema
 * wave (about 91 MB with wave 22). CLIENT_HEAP_BOUND_MB leaves room for a few more waves: when it fails, measure again
 * (the notes of B-W2b-F9 hold the script) and lower FACTORY_DATABASE_CLIENTS before raising the bound.
 * 2026-11-17 (main ab2ac6d524, TH schema waves 5-7): 131.45 MB, past 130. DEFAULT_CLIENT_CAPACITY went 16 → 15 and the bound
 * 130 → 138, the same total heap (15 × 138 = 2070 MB ≤ 16 × 130 = 2080 MB).
 * 2026-11-28 (main c7ef10ff1a, the order workflow waves; owb F1): 143.2 MB (GitHub 143.3), past 138. DEFAULT_CLIENT_CAPACITY went
 * 15 → 14 and the bound 138 → 148, the same total heap (14 × 148 = 2072 MB ≤ 2080 MB).
 * 2026-11-30 (main 29671f87e1, owr- schema wave 1; owr-b-f1): GitHub 149.05 MB (the eviction case 297.4 MB), past 148.
 * DEFAULT_CLIENT_CAPACITY went 14 → 13 and the bound 148 → 160, the same total heap (13 × 160 = 2080 MB ≤ 2080 MB).
 * 2026-12-22 (the packages, looks and calls-for-help tables): GitHub 160.57 MB, past 160. DEFAULT_CLIENT_CAPACITY went 13 → 12 and the
 * bound 160 → 173, the same total heap (12 × 173 = 2076 MB ≤ 2080 MB).
 */
const CLIENT_HEAP_BOUND_MB = 173

v8.setFlagsFromString('--expose-gc')
const gc = vm.runInNewContext('gc') as () => void
const heapMb = (): number => {
  gc()
  gc()
  return v8.getHeapStatistics().used_heap_size / 1048576
}

// Never connects: no test here runs a query.
const nowhere = new pg.Pool({ connectionString: 'postgresql://factory_app@127.0.0.1:9/factory_test_none', max: 1 })
afterAll(() => nowhere.end())

const office = (tenantId: string, actorId: string): FactoryScope => ({ audience: 'office', tenantId, actorId })

/** The override kit's settings: transaction-local, set only by factory_override_allow (owr-b-61), never a scope's. */
const TRANSACTION_LOCAL = new Set(['factory.override_codes', 'factory.override_reason'])

/** PostgreSQL's own name for the session's runtime role (read inside a SECURITY DEFINER function): the role is part of the client key ("is the role and its settings"). */
const SESSION_ROLE = 'role'

describe('the cache key', () => {
  it('holds every setting the migrations read, and nothing reads a setting by a computed name', () => {
    const keyed = new Set<string>(Object.values(SCOPE_DEFINITIONS).flatMap((definition) => Object.values<{ setting: string }>(definition.settings).map((entry) => entry.setting)))
    const read = new Map<string, number>()
    const problems: string[] = []
    // owr-b-70 (END RUN 10 row 5): the override kit's two settings (owr-b-61, migration …_platform_overrides_guards) are no scope:
    // factory_override_allow sets them TRANSACTION-LOCAL (set_config(…, true)), they end with the command's transaction, and no
    // client or connection ever holds them — so they are not in the cache key. Proven here: they are set only that way, only there.
    for (const { folder, sql } of readMigrations(MIGRATIONS_DIR)) {
      for (const match of sql.matchAll(/set_config\s*\(\s*'(factory\.override_[a-z_]+)'[^;]*;/gi)) {
        if (!TRANSACTION_LOCAL.has(match[1]!)) problems.push(`${folder}: sets ${match[1]}, which is no transaction-local override setting`)
        else if (!/,\s*true\s*\)\s*;$/i.test(match[0])) problems.push(`${folder}: sets ${match[1]} not transaction-local (set_config(…, true))`)
        else if (!/CREATE (?:OR REPLACE )?FUNCTION "factory_override_allow"\(/.test(sql)) problems.push(`${folder}: sets ${match[1]} outside factory_override_allow`)
      }
    }
    for (const { folder, sql } of readMigrations(MIGRATIONS_DIR)) {
      for (const match of sql.matchAll(/current_setting\s*\(\s*([^,)]*)/gi)) {
        if (match[1]!.trim() === `'${SESSION_ROLE}'`) continue
        const literal = /^'([a-z_]+\.[a-z_]+)'(?:::text)?$/.exec(match[1]!.trim())
        if (!literal) {
          problems.push(`${folder}: current_setting(${match[1]!.trim()}…) is not a literal setting name`)
          continue
        }
        read.set(literal[1]!, (read.get(literal[1]!) ?? 0) + 1)
      }
      if (/\bpg_settings\b|\bshow\s+factory\./i.test(sql)) problems.push(`${folder}: reads a setting through pg_settings or SHOW`)
    }
    for (const setting of read.keys()) {
      if (!keyed.has(setting) && !TRANSACTION_LOCAL.has(setting)) {
        problems.push(`the SQL reads ${setting}, which no scope sets: add it to SCOPE_DEFINITIONS (roles.ts), and with it to the client key`)
      }
    }
    expect(problems).toEqual([])
    // The walls are read; the actor is not (it is no setting any more). The override kit reads its two transaction-local ones.
    expect([...read.keys()].filter((setting) => !TRANSACTION_LOCAL.has(setting)).sort()).toEqual(['factory.party_id', 'factory.site_id', 'factory.tenant_id'])
    expect([...read.keys()].filter((setting) => TRANSACTION_LOCAL.has(setting)).sort()).toEqual([...TRANSACTION_LOCAL].sort())
  })

  it('is the role and its settings, never the actor', () => {
    const [tenant, other, site, otherSite, party, otherParty] = Array.from({ length: 6 }, () => randomUUID())
    expect(clientKey(office(tenant!, 'anna'))).toBe(clientKey(office(tenant!, 'bruno')))
    expect(clientKey({ audience: 'floor', tenantId: tenant!, siteId: site!, actorId: 'w1' })).toBe(clientKey({ audience: 'floor', tenantId: tenant!, siteId: site!, actorId: 'w2' }))
    expect(clientKey({ audience: 'partner', tenantId: tenant!, partyId: party!, actorId: 'u1' })).toBe(clientKey({ audience: 'partner', tenantId: tenant!, partyId: party!, actorId: 'link-9' }))
    const distinct = [
      clientKey(office(tenant!, 'anna')),
      clientKey(office(other!, 'anna')),
      clientKey({ audience: 'floor', tenantId: tenant!, siteId: site!, actorId: 'anna' }),
      clientKey({ audience: 'floor', tenantId: tenant!, siteId: otherSite!, actorId: 'anna' }),
      clientKey({ audience: 'partner', tenantId: tenant!, partyId: party!, actorId: 'anna' }),
      clientKey({ audience: 'partner', tenantId: tenant!, partyId: otherParty!, actorId: 'anna' }),
      clientKey({ audience: 'platform' }),
    ]
    expect(new Set(distinct).size).toBe(distinct.length)
    expect(distinct.join(' ')).not.toContain('anna')
  })

  it('still needs an actor wherever one acts, and refuses one on the platform scope', () => {
    expect(() => clientKey({ audience: 'office', tenantId: randomUUID() } as FactoryScope)).toThrow(/actorId/)
    expect(() => clientKey({ audience: 'floor', tenantId: randomUUID(), siteId: randomUUID(), actorId: '' })).toThrow(/actorId/)
    expect(() => clientKey({ audience: 'office', tenantId: randomUUID(), actorId: 7 } as unknown as FactoryScope)).toThrow(/actorId must be a string/)
    expect(() => clientKey({ audience: 'platform', actorId: 'x' } as unknown as FactoryScope)).toThrow(/Unknown scope key: actorId/)
  })
})

describe('what a client costs', () => {
  it('one more scope costs at most CLIENT_HEAP_BOUND_MB of heap', async () => {
    const clients = scopedClients(nowhere, 4)
    // The first client also loads what every client shares (modules, the runtime data model): measure the next two.
    await clients.withScope(office(randomUUID(), 'warm-up'), async () => 0)
    const before = heapMb()
    for (const actor of ['second', 'third']) await clients.withScope(office(randomUUID(), actor), async () => 0)
    const perClient = (heapMb() - before) / 2
    await clients.close()
    expect(perClient).toBeGreaterThan(1)
    expect(perClient).toBeLessThan(CLIENT_HEAP_BOUND_MB)
  }, 60_000)

  it('one more actor of a known tenant, site or party costs no client', async () => {
    const clients = scopedClients(nowhere, 4)
    const tenantId = randomUUID()
    const first = await clients.withScope(office(tenantId, 'actor-0'), async (client) => client)
    const before = heapMb()
    for (let i = 1; i <= 50; i++) expect(await clients.withScope(office(tenantId, `actor-${i}`), async (client) => client)).toBe(first)
    const grown = heapMb() - before
    await clients.close()
    expect(grown).toBeLessThan(5)
  }, 60_000)

  it('an evicted client gives its heap back: six tenants through two places hold two clients', async () => {
    const before = heapMb()
    const clients = scopedClients(nowhere, 2)
    for (let i = 0; i < 6; i++) await clients.withScope(office(randomUUID(), `tenant-${i}`), async () => 0)
    const held = heapMb() - before
    await clients.close()
    expect(held).toBeLessThan(2 * CLIENT_HEAP_BOUND_MB)
  }, 60_000)

  // 2026-11-17: fifteen (was sixteen), so CLIENT_HEAP_BOUND_MB could rise to 138 MB with the same total heap.
  // 2026-11-28 (owb F1): fourteen, so it could rise to 148 MB with the same total heap.
  it('keeps twelve clients by default, within the heap the bound allows sixteen of 130 MB', () => {
    expect(DEFAULT_CLIENT_CAPACITY).toBe(12)
    expect(DEFAULT_CLIENT_CAPACITY * CLIENT_HEAP_BOUND_MB).toBeLessThanOrEqual(16 * 130)
  })
})
