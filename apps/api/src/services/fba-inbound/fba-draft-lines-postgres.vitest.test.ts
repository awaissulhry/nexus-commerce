/**
 * R-14 FBA send quantity — the draft-lines reader (`openDraftLineUnits`) and the marked-shipped reader
 * (`markedShippedUnits`) on a REAL PostgreSQL, through the workspace-scoped client under row security:
 *  - drafts: only open Send-to-FBA DRAFT plans (source set), one entry per draft with its From and market, zero lines
 *    left out; plans under way, wizard plans and another business's drafts never counted;
 *  - marked shipped: Σ shippedQuantity in READY_TO_SHIP / SHIPPED plans only (AT_AMAZON is Amazon's number);
 *  - openPlanUnits still leaves drafts out (a draft holds nothing), so the two never count the same units;
 *  - BrandSettings' new fba* columns take the board defaults (migration 20261210d).
 *
 * Needs NEXUS_TEST_CONCURRENT_PG_URL (a throwaway Docker PostgreSQL); SKIPS without it.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { randomUUID } from 'node:crypto'
import { CONCURRENT_PG_ENV, concurrentDatabase, concurrentDatabaseUrl } from '../../test-support/concurrent-database.js'
import { withWorkspace } from '../../lib/workspace-context.js'

let database: Awaited<ReturnType<typeof concurrentDatabase>>
vi.mock('../../db.js', () => ({
  default: new Proxy({} as Record<string, unknown>, {
    get: (_t, property) => (database.client as unknown as Record<string, unknown>)[property as string],
  }),
}))

const WS = 'nexus_legacy_workspace'
const OTHER_WS = `fdl-other-${randomUUID().slice(0, 8)}`
const IT = 'APJ6JRA9NG5V4'
const DE = 'A1PA6795UKMFR9'
const serverUrl = concurrentDatabaseUrl()
const flagBefore = process.env.NEXUS_WORKSPACES_ENABLED
const inBusiness = <T>(work: () => Promise<T>) => withWorkspace({ workspaceId: WS, actorUserId: null, membershipId: null, roleKeys: [] }, work)

describe.skipIf(!serverUrl)(`FBA draft lines and marked shipped on real PostgreSQL (needs ${CONCURRENT_PG_ENV})`, () => {
  let read: typeof import('./read.service.js')
  const q = async (sql: string, params: unknown[] = []) => (await database.pool.query(sql, params)).rows
  const product = async (ws: string, sku: string) => {
    const id = `p-${sku}`
    await q(`INSERT INTO "Product" (id,"workspaceId",sku,name,"basePrice","totalStock","updatedAt") VALUES ($1,$2,$3,$3,10,0,now())`, [id, ws, sku])
    return id
  }
  const plan = async (ws: string, a: { status: string; source: string | null; from: string; market: string }) => {
    const id = `plan-${randomUUID().slice(0, 12)}`
    await q(`INSERT INTO "FbaInboundPlanV2" (id,"workspaceId",status,source,"sourceLocationId","marketplaceId","updatedAt") VALUES ($1,$2,$3,$4,$5,$6,now())`,
      [id, ws, a.status, a.source, a.from, a.market])
    return id
  }
  const line = (ws: string, planId: string, productId: string, quantity: number, shippedQuantity = 0) =>
    q(`INSERT INTO "FbaInboundPlanLine" (id,"workspaceId","planRowId","productId",quantity,"shippedQuantity","updatedAt") VALUES ($1,$2,$3,$4,$5,$6,now())`,
      [randomUUID(), ws, planId, productId, quantity, shippedQuantity])

  beforeAll(async () => {
    process.env.NEXUS_WORKSPACES_ENABLED = '1'
    database = await concurrentDatabase({ maxConnections: 4 })
    read = await import('./read.service.js')
    await q(`INSERT INTO "Workspace" (id, name, status, "createdByUserId", "creationKey", "updatedAt") VALUES ($1,$1,'active','test',$1,now()) ON CONFLICT DO NOTHING`, [OTHER_WS])
  }, 180_000)

  afterAll(async () => {
    if (flagBefore === undefined) delete process.env.NEXUS_WORKSPACES_ENABLED
    else process.env.NEXUS_WORKSPACES_ENABLED = flagBefore
    await database?.close()
  }, 60_000)

  it('draft lines: open Send-to-FBA drafts only, one entry per draft with its From and market, another business never', async () => {
    const tag = randomUUID().slice(0, 8)
    const vest = await product(WS, `FDL-VEST-${tag}`)
    const helm = await product(WS, `FDL-HELM-${tag}`)
    const quiet = await product(WS, `FDL-QUIET-${tag}`)

    const draftIt = await plan(WS, { status: 'DRAFT', source: 'matrix', from: 'loc-it', market: IT })
    await line(WS, draftIt, vest, 12)
    await line(WS, draftIt, helm, 0) // a zero line holds nothing
    const draftDe = await plan(WS, { status: 'DRAFT', source: 'claude', from: 'loc-other', market: DE })
    await line(WS, draftDe, vest, 5)
    // Not drafts: a plan under way (openPlanUnits counts it), a cancelled draft, an old wizard plan (source null).
    const queued = await plan(WS, { status: 'QUEUED', source: 'matrix', from: 'loc-it', market: IT })
    await line(WS, queued, vest, 9)
    const cancelled = await plan(WS, { status: 'CANCELLED', source: 'matrix', from: 'loc-it', market: IT })
    await line(WS, cancelled, vest, 50)
    const wizard = await plan(WS, { status: 'DRAFT', source: null, from: 'loc-it', market: IT })
    await line(WS, wizard, vest, 70)
    // Another business's draft for a product of its own.
    const otherProduct = await product(OTHER_WS, `FDL-OTHER-${tag}`)
    const otherDraft = await plan(OTHER_WS, { status: 'DRAFT', source: 'matrix', from: 'loc-it', market: IT })
    await line(OTHER_WS, otherDraft, otherProduct, 30)

    const drafts = await inBusiness(() => read.openDraftLineUnits(database.client as never, [vest, helm, quiet, otherProduct]))
    const sorted = (drafts.get(vest) ?? []).slice().sort((a, b) => b.units - a.units)
    expect(sorted).toEqual([
      { planId: draftIt, sourceLocationId: 'loc-it', marketplaceId: IT, units: 12 },
      { planId: draftDe, sourceLocationId: 'loc-other', marketplaceId: DE, units: 5 },
    ])
    expect(drafts.has(helm)).toBe(false)
    expect(drafts.has(quiet)).toBe(false)
    expect(drafts.has(otherProduct)).toBe(false)

    // openPlanUnits leaves every draft out: the two readers never count the same units.
    const planned = await inBusiness(() => read.openPlanUnits(database.client as never, [vest]))
    expect(planned.get(vest)).toBe(9)
    expect(await inBusiness(() => read.openDraftLineUnits(database.client as never, []))).toEqual(new Map())
  }, 60_000)

  it('marked shipped: READY_TO_SHIP / SHIPPED plans only; AT_AMAZON and drafts are not', async () => {
    const tag = randomUUID().slice(0, 8)
    const vest = await product(WS, `FDL-SHIP-${tag}`)
    const shipped = await plan(WS, { status: 'SHIPPED', source: 'matrix', from: 'loc-it', market: IT })
    await line(WS, shipped, vest, 10, 8)
    const ready = await plan(WS, { status: 'READY_TO_SHIP', source: 'matrix', from: 'loc-it', market: DE })
    await line(WS, ready, vest, 6, 3)
    const atAmazon = await plan(WS, { status: 'AT_AMAZON', source: 'matrix', from: 'loc-it', market: IT })
    await line(WS, atAmazon, vest, 40, 40)
    const draft = await plan(WS, { status: 'DRAFT', source: 'matrix', from: 'loc-it', market: IT })
    await line(WS, draft, vest, 7)

    const out = await inBusiness(() => read.markedShippedUnits(database.client as never, [vest]))
    expect(out.get(vest)).toBe(11)
  }, 60_000)

  it('BrandSettings takes the FBA board defaults for a row written without them', async () => {
    const id = `bs-${randomUUID().slice(0, 8)}`
    await q(`INSERT INTO "BrandSettings" (id,"workspaceId","updatedAt") VALUES ($1,$2,now())`, [id, OTHER_WS])
    const [row] = await q(`SELECT "fbaDaysToAmazon","fbaSafetyDays","fbaTargetCoverDays","fbaKeepBackDays","fbaRounding","fbaPackMode" FROM "BrandSettings" WHERE id = $1`, [id])
    expect(row).toEqual({ fbaDaysToAmazon: 9, fbaSafetyDays: 7, fbaTargetCoverDays: 35, fbaKeepBackDays: 14, fbaRounding: 'UP', fbaPackMode: 'CASE_AND_LOOSE' })
  }, 60_000)
})
