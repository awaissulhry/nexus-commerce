import { readdirSync, readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { workspaceModelSql } from './workspace-policies.mjs'

/**
 * The guard `nexus_workspace_references` of a table names every link that must stay inside one business. A new database
 * gets it from `workspaceModelSql`; a deployed one gets the last one its migrations made. A migration that adds a link and
 * leaves the guard as it was makes the two differ: every test passes, and the deployed database lets the link through
 * (24 December 2026: SupplierComm.purchaseOrderId).
 */
const migrations = new URL('../prisma/migrations/', import.meta.url)
const { workspaceModels } = JSON.parse(readFileSync(new URL('../workspaces/model-ownership.json', import.meta.url), 'utf8')) as { workspaceModels: string[] }
/** 20260911_category_taxonomies makes these three in a loop, so their text stands in no migration (same guard, checked in a replayed database). */
const MADE_IN_A_LOOP = ['MarketplaceTaxonomy', 'MarketplaceTaxonomySnapshot', 'MarketplaceTaxonomyNode']
const GUARD = /CREATE TRIGGER nexus_workspace_references BEFORE INSERT OR UPDATE ON "(\w+)" FOR EACH ROW EXECUTE FUNCTION nexus_workspace_reference_guard\('([^']*)'\)/g

function guards(sql: string): Array<{ model: string; links: string }> {
  return [...sql.matchAll(GUARD)].map((m) => ({ model: m[1], links: m[2] }))
}

describe('the guard of a business-owned table, as the migrations leave it', () => {
  const deployed = new Map<string, string>()
  for (const folder of readdirSync(migrations, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name).sort((a, b) => a.localeCompare(b))) {
    for (const { model, links } of guards(readFileSync(new URL(`${folder}/migration.sql`, migrations), 'utf8'))) deployed.set(model, links)
  }

  it('knows the same links as a new database', () => {
    const differ = workspaceModels.filter((model) => !MADE_IN_A_LOOP.includes(model)).flatMap((model) => {
      const fresh = guards(workspaceModelSql(model).join('\n'))[0]?.links
      return deployed.get(model) === fresh ? [] : [{ model, fresh, deployed: deployed.get(model) ?? 'no guard' }]
    })
    expect(differ).toEqual([])
  })

  it('finds a guard for every table (the search itself works)', () => {
    expect(workspaceModels.length).toBeGreaterThan(500)
    expect(deployed.size).toBeGreaterThan(500)
  })
})
