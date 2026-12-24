import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'

/** `formulaDatabase()` gives the app's role its rights by itself, so a migration without them passes every other test and
 *  fails only after a release. This reads the migration as production applies it. */
const sql = readFileSync(new URL('../../../../../packages/database/prisma/migrations/20261224c_images_server/migration.sql', import.meta.url), 'utf8')
const tables = [...sql.matchAll(/^CREATE TABLE "([^"]+)"/gm)].map(m => m[1])

it('makes seven tables', () => { expect(tables).toHaveLength(7) })
it.each(tables)('%s: the app may read and write it, and only inside its business', table => {
  const grant = sql.indexOf(`GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "${table}" TO nexus_workspace_runtime;`)
  expect(grant).toBeGreaterThan(0)
  expect(sql.indexOf(`ALTER TABLE "${table}" FORCE ROW LEVEL SECURITY;`)).toBeGreaterThan(grant)
  expect(sql.indexOf(`CREATE POLICY nexus_workspace_isolation ON "${table}"`)).toBeGreaterThan(grant)
})
