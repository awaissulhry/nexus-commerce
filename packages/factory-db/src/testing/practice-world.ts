import { readdirSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { BASE_NAMESPACE, loadProtoFiles, runProto, type ProtoOutcome } from '../../seed-proto/_proto'
import type { FactoryDatabase } from '../client'
import { seedUuid, type SeedContext } from '../seeding'
import { SEED_DIR } from '../tools'
import type { MigratedDatabase } from './database'

/**
 * FR-14: a PRACTICE COPY's data for the PostgreSQL tests (seed-proto.pg, seed-look-data.pg): every base seed file in name order, in the
 * namespace the seed CLI uses on a test server ('seed': the data pack writes into its tenant), then the Owner's practice people the pack
 * reads by e-mail (on a practice copy build/tools/owner-test/people.mts makes them: ot.owner and ot.sales in the office, ot.brand in Seed
 * Racing's portal; here made-up rows with a role each), then the data pack's files named in `lanes` (seed-proto/<NN>-*.ts), in name
 * order, through the pack's own runner. Every name is made up.
 */

/** The Owner's practice people the pack reads (seed-proto 20-products, 30-orders, 35-brand). */
export const PRACTICE_PEOPLE = [
  { key: 'owner', email: 'ot.owner@example.com', name: 'Olivia Owner (made-up)', role: 'owner', partner: false },
  { key: 'sales', email: 'ot.sales@example.com', name: 'Sam Sales (made-up)', role: 'sales', partner: false },
  { key: 'brand', email: 'ot.brand@example.com', name: 'Bianca Brand (made-up)', role: 'customer-admin', partner: true },
] as const

export async function seedPracticeWorld(db: MigratedDatabase, factory: FactoryDatabase, options: { readonly lanes: readonly string[]; readonly now?: Date }): Promise<ProtoOutcome> {
  const context: SeedContext = { db: factory, namespace: BASE_NAMESPACE }
  for (const file of readdirSync(SEED_DIR).filter((name) => name.endsWith('.ts')).sort()) {
    const module = (await import(pathToFileURL(join(SEED_DIR, file)).href)) as { seed: (context: SeedContext) => Promise<unknown> }
    await module.seed(context)
  }
  const tenantId = seedUuid(BASE_NAMESPACE, 'tenant')
  const idOf = async (sql: string, values: unknown[]): Promise<string> => {
    const row = (await db.admin.query(sql, values)).rows[0] as { id: string } | undefined
    if (!row) throw new Error(`practice world: not found (${sql})`)
    return row.id
  }
  const c1 = await idOf(`SELECT id FROM "Party" WHERE "tenantId" = $1 AND code = 'SEED-C1'`, [tenantId])
  for (const person of PRACTICE_PEOPLE) {
    const userId = seedUuid('practice-world', `user:${person.key}`)
    await db.admin.query(
      `INSERT INTO "User" (id, "tenantId", email, "displayName", locale, status, audience, "partyId", "partnerKind") VALUES ($1, $2, $3, $4, 'en', 'ACTIVE', $5, $6, $7) ON CONFLICT (id) DO NOTHING`,
      [userId, tenantId, person.email, person.name, person.partner ? 'PARTNER' : 'OFFICE', person.partner ? c1 : null, person.partner ? 'CUSTOMER' : null],
    )
    const roleId = await idOf(`SELECT id FROM "Role" WHERE "tenantId" = $1 AND key = $2`, [tenantId, person.role])
    await db.admin.query(
      `INSERT INTO "RoleAssignment" (id, "tenantId", "userId", "roleId", "allCompanies", "companyIds", "partyIds", "validFrom") VALUES ($1, $2, $3, $4, true, '{}'::uuid[], $5::uuid[], now() - interval '1 day') ON CONFLICT (id) DO NOTHING`,
      [seedUuid('practice-world', `assignment:${person.key}`), tenantId, userId, roleId, person.partner ? [c1] : []],
    )
  }
  const files = (await loadProtoFiles()).filter((file) => options.lanes.includes(file.name))
  if (files.length !== options.lanes.length) throw new Error(`practice world: not every lane is a pack file (${options.lanes.join(', ')})`)
  return runProto(factory, { now: options.now ?? new Date(), files })
}
