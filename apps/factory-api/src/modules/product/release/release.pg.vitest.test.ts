import { randomBytes } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import type { FastifyInstance } from 'fastify'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { openFactoryDatabase, RUNTIME_LOGIN, type FactoryDatabase } from '@nexus/factory-db'
import { migratedDatabase, type MigratedDatabase } from '@nexus/factory-db/testing'
import { newId } from '@nexus/factory-domain/core/ids'
import type { Grant, Permission } from '@nexus/factory-domain/core/permissions'
import { completenessOf, type GateItem } from '@nexus/factory-domain/product/release/gate'
// The factory-db seeds are no package export: a test reads them where they live.
import { seed as seedChanges } from '../../../../../../packages/factory-db/seed/changes'
import { seed as seedCore } from '../../../../../../packages/factory-db/seed/_core'
import { seed as seedInstructions } from '../../../../../../packages/factory-db/seed/instructions'
import { seed as seedSizesDepth } from '../../../../../../packages/factory-db/seed/sizes-depth'
import { seed as seedStylesDepth } from '../../../../../../packages/factory-db/seed/styles-depth'
import { seedUuid } from '../../../../../../packages/factory-db/src/seeding'
import { buildApp } from '../../../core/app'
import { testAuthenticator, type SessionContext } from '../../../core/context'
import { LOCAL_COOKIE_SECRET } from '../../../env'

/**
 * The release gate (B-W2b-231; PRD-190, PRD-191, PRD-197, PRD-232) through the app's real routes on a throwaway PostgreSQL 17
 * database from the migrations (the runtime login: row-level security and StyleRevision_w2b4_release_scope are real), on the
 * seeds up to the change orders, the measurement specs, the product types and the SMV versions: SEED-JKT-01 revision 1 (DRAFT;
 * label active, certificate cover, a measurement spec not approved, the "Jacket" type requiring gender, HS code and origin, an
 * SMV change waiting) ordered in SEED-SO-0001 (BLK and RED lines in 50–54). Every code and name is made up. Run with
 * `node scripts/factory/run-pg-tests.mjs modules/product/release`.
 */

let db: MigratedDatabase
let database: FactoryDatabase
let app: FastifyInstance

const NS = 'w2b231-release'
const idOf = (key: string): string => seedUuid(NS, key)
const T = idOf('tenant')

const OFFICE = [
  'product.bom.view',
  'product.bom.manage',
  'product.bom.release',
  'product.routing.view',
  'product.styles.view',
  'product.styles.manage',
  'quotes.view',
  'orders.view',
  'workorders.view',
  'workorders.manage',
  'audit.read',
] as Permission[]
const grant = (permissions: Permission[]): Grant => ({ permissions, companies: 'all', sites: 'all', parties: 'all' })
const office = (permissions: Permission[]): SessionContext => ({ audience: 'office', tenantId: T, actorId: newId(), grants: [grant(permissions)] })
const SESSIONS: Record<string, SessionContext> = {
  manager: office(OFFICE),
  // Sees styles, not their BOM: the list's summary and the readers' scope, never the gate's detail.
  sales: office(['product.styles.view', 'quotes.view'] as Permission[]),
  // Reads the BOM and the gate; does not release.
  viewer: office(['product.bom.view', 'product.styles.view'] as Permission[]),
  // owr-s4-ea (BLOCKS.md E1–E4): releases, and "Release as is" past the stops that may be passed.
  asIs: office([...OFFICE, 'product.release.override', 'compliance.declarations.manage'] as Permission[]),
}

type Json = Record<string, any>
type Method = 'GET' | 'POST' | 'PUT' | 'PATCH'
const admin = async <Row = Json>(sql: string, values: unknown[] = []): Promise<Row[]> => (await db.admin.query(sql, values)).rows as Row[]
const run = randomBytes(4).toString('hex')
let serial = 0
const call = (session: string, method: Method, url: string, payload?: unknown) =>
  app.inject({ method, url, headers: { 'x-test-session': session, ...(method === 'GET' ? {} : { 'idempotency-key': `r-${run}-${++serial}` }) }, ...(payload === undefined ? {} : { payload: payload as object }) })
async function ok(session: string, method: Method, url: string, payload?: unknown, status = 200): Promise<Json> {
  const response = await call(session, method, url, payload)
  expect(response.statusCode, response.body).toBe(status)
  return response.json()
}
async function no(session: string, method: Method, url: string, payload: unknown, status: number): Promise<Json> {
  const response = await call(session, method, url, payload)
  expect(response.statusCode, response.body).toBe(status)
  return response.json().error
}

const one = async <Row = Json>(sql: string, values: unknown[]): Promise<Row> => (await admin<Row>(sql, values))[0]!
const revisionRow = (styleId: string, revision: number) =>
  one<{ id: string; version: number; status: string; releasedColourwayIds: string[]; releasedSizes: string[]; completenessPct: string | null }>(
    'SELECT id, version, status::text AS status, "releasedColourwayIds"::text[] AS "releasedColourwayIds", "releasedSizes", "completenessPct"::text AS "completenessPct" FROM "StyleRevision" WHERE "styleId" = $1 AND revision = $2',
    [styleId, revision],
  )
const eventsOf = (subject: string, type: string) => admin<{ payload: Json }>('SELECT payload FROM "OutboxEvent" WHERE subject = $1 AND type = $2 ORDER BY "occurredAt", id', [subject, type])
const stateOf = (gate: Json, code: string): string => gate.items.find((item: Json) => item.code === code).state

let jacket = ''
let blk = ''
let red = ''
const gateUrl = (revisionId: string, query = '') => `/product/styles/${jacket}/revisions/${revisionId}/release-gate${query}`
const scopeUrl = (revisionId: string) => `/product/styles/${jacket}/revisions/${revisionId}/release-scope`

beforeAll(async () => {
  db = await migratedDatabase('release_gate')
  database = await openFactoryDatabase({ connectionString: db.url(RUNTIME_LOGIN), pool: { max: 8 } })
  await seedCore({ db: database, namespace: NS })
  await seedInstructions({ db: database, namespace: NS })
  await seedSizesDepth({ db: database, namespace: NS })
  await seedStylesDepth({ db: database, namespace: NS })
  await seedChanges({ db: database, namespace: NS })
  app = await buildApp(
    { environment: 'test', cookieSecret: LOCAL_COOKIE_SECRET },
    { database, routesRoot: fileURLToPath(new URL('../../..', import.meta.url)), authenticate: testAuthenticator((request) => SESSIONS[String(request.headers['x-test-session'])] ?? null) },
  )
  jacket = (await one<{ id: string }>('SELECT id FROM "Style" WHERE "tenantId" = $1 AND code = $2', [T, 'SEED-JKT-01'])).id
  blk = (await one<{ id: string }>('SELECT id FROM "Colourway" WHERE "styleId" = $1 AND code = $2', [jacket, 'BLK'])).id
  red = (await one<{ id: string }>('SELECT id FROM "Colourway" WHERE "styleId" = $1 AND code = $2', [jacket, 'RED'])).id
}, 600_000)

afterAll(async () => {
  await app?.close()
  await database?.close()
  await db?.close()
}, 60_000)

describe('the release gate of a draft (PRD-190, PRD-232)', () => {
  it('answers every item with its words and "Fix", and a completeness score from the same list', async () => {
    const rev1 = await revisionRow(jacket, 1)
    const { gate } = await ok('viewer', 'GET', gateUrl(rev1.id))
    expect(gate).toMatchObject({ checked: true, releasable: true, heldBy: null, mayRelease: false, revision: { revision: 1, status: 'DRAFT' }, style: { code: 'SEED-JKT-01' } })
    expect(gate.items.map((item: Json) => item.code)).toEqual(['BOM', 'ROUTING', 'SMV', 'MATERIALS', 'PRICES', 'LABEL', 'CERTIFICATE', 'MEASUREMENTS', 'ATTRIBUTES', 'CHANGE_ORDERS', 'SCOPE', 'DRIFT'])
    expect(['BOM', 'ROUTING', 'LABEL', 'CERTIFICATE', 'CHANGE_ORDERS', 'SCOPE'].map((code) => stateOf(gate, code))).toEqual(['OK', 'OK', 'OK', 'OK', 'OK', 'OK'])
    expect([stateOf(gate, 'MEASUREMENTS'), stateOf(gate, 'ATTRIBUTES'), stateOf(gate, 'DRIFT')]).toEqual(['WARNING', 'WARNING', 'NOT_REQUIRED'])
    expect(gate.items.find((item: Json) => item.code === 'ATTRIBUTES')).toMatchObject({ fix: 'type', message: "Product type SEED-PT-JKT requires gender, HS code, country of origin: fill them in the style's details." })
    expect(gate.items.find((item: Json) => item.code === 'MEASUREMENTS').findings.map((finding: Json) => finding.code)).toEqual(['SPEC_NOT_APPROVED'])
    // The score is the share of the scored items that are done.
    expect(gate.completenessPct).toBe(completenessOf(gate.items as GateItem[]))
    expect(Number(gate.completenessPct)).toBeLessThan(100)
    expect(gate.effects).toEqual(["Version 1 becomes the style's current version: every new work order uses it.", 'The style becomes active: it can be sold.'])
    expect(gate.scope).toMatchObject({ planned: { whole: true, words: 'every colourway and size' }, waiting: null })
    // Who may not read a BOM does not read its gate either; the styles list's summary is theirs (item words, no finding).
    await no('sales', 'GET', gateUrl(rev1.id), undefined, 403)
    const jacket2 = (await one<{ id: string }>('SELECT id FROM "Style" WHERE "tenantId" = $1 AND code = $2', [T, 'SEED-JKT-02'])).id
    const summary = await ok('sales', 'GET', `/product/release-gate?styleIds=${jacket},${jacket2}`)
    expect(summary.styles.map((row: Json) => [row.code, row.revision?.status ?? null, row.checked, row.completenessPct])).toEqual([
      ['SEED-JKT-01', 'DRAFT', true, gate.completenessPct],
      ['SEED-JKT-02', 'RELEASED', false, null],
    ])
    expect(summary.styles[0]).toMatchObject({ blockers: 0, warnings: gate.warnings.length, first: { state: 'WARNING', fix: expect.any(String) } })
    expect(Object.keys(summary.styles[0])).not.toContain('items')
  })

  it('previews "Release only some colourways or sizes" and refuses a scope that cannot be made, in words', async () => {
    const rev1 = await revisionRow(jacket, 1)
    let { gate } = await ok('manager', 'GET', gateUrl(rev1.id, `?colourwayIds=${blk}&sizes=50,52`))
    expect(gate.scope.asked).toMatchObject({ colourwayIds: [blk], sizes: ['50', '52'], whole: false, words: 'BLK in 50, 52' })
    expect(gate.scope.waiting).toBe('RED and size 54')
    expect(gate.items.find((item: Json) => item.code === 'CERTIFICATE').message).toContain('(2 cells)')
    expect(gate.mayRelease).toBe(true)
    gate = (await ok('manager', 'GET', gateUrl(rev1.id, '?sizes=50,58'))).gate
    expect(gate).toMatchObject({ releasable: false, heldBy: "Size 58 is not in the style's range (50–54)." })
    expect(gate.blockers.map((blocker: Json) => [blocker.code, blocker.cell.field])).toEqual([['SCOPE_SIZE_OUTSIDE', 'sizes/1']])
  })

  // owr-s4-14b (look SP-2; design prod.js:37, :48): "Drafts" and "Ready for release" are disjoint — a draft whose gate has no blocker
  // is ready, every other draft is a draft; their counts add up to the drafts, and an active product is in neither.
  it('the list: Drafts (ready=false) and Ready for release (ready=true) never hold the same product, and add up to the drafts', async () => {
    const list = (query: string) => ok('sales', 'GET', `/product/styles?${query}&limit=200`)
    const drafts = await list('status=DRAFT')
    const ready = await list('status=DRAFT&ready=true')
    const notReady = await list('status=DRAFT&ready=false')
    const codes = (page: Json) => page.styles.map((row: Json) => row.code as string)
    expect(codes(ready)).toContain('SEED-JKT-01') // its gate: no blocker (warnings only) — the summary above says blockers 0
    expect(codes(notReady)).not.toContain('SEED-JKT-01')
    expect(codes(ready).filter((code: string) => codes(notReady).includes(code))).toEqual([])
    expect(ready.count + notReady.count).toBe(drafts.count)
    expect([...codes(ready), ...codes(notReady)].sort()).toEqual(codes(drafts).sort())
    // An active product (SEED-JKT-02, released) is in neither, whatever its revisions.
    expect([...codes(ready), ...codes(notReady)]).not.toContain('SEED-JKT-02')
    // The same count of things: each ready product's summary has no blocker; each draft's has at least one, or no draft revision yet.
    const ids = (page: Json) => page.styles.map((row: Json) => row.id as string)
    if (ids(ready).length > 0) {
      const summary = await ok('sales', 'GET', `/product/release-gate?styleIds=${ids(ready).slice(0, 25).join(',')}`)
      expect(summary.styles.every((row: Json) => row.blockers === 0 && row.revision?.status === 'DRAFT')).toBe(true)
    }
    if (ids(notReady).length > 0) {
      const summary = await ok('sales', 'GET', `/product/release-gate?styleIds=${ids(notReady).slice(0, 25).join(',')}`)
      expect(summary.styles.every((row: Json) => row.blockers > 0 || row.revision?.status !== 'DRAFT')).toBe(true)
    }
  })
})

// owr-s4-15b (look round 3 SP-7 / W80; design prod.js:35 prodGaps "No material is chosen", prod.js:173 a gap refuses the release): ONE
// rule — the gate holds a protective product whose main material is not chosen (product/sheet/paper lacksLeather on mainMaterialNamesOf:
// its leathers, else the main line, else the leather lines), so the list, the band and the Overview count it, and Materials says it.
describe('the leather check (owr-s4-15b)', () => {
  it('a jacket draft with no leather: one blocker NO_LEATHER (Fix = Materials), counted by the summary, in Drafts; a leather line lifts it', async () => {
    const seedRow = await one<{ companyId: string | null; sizeScaleId: string }>('SELECT "companyId", "sizeScaleId" FROM "Style" WHERE id = $1', [jacket])
    const leather = await one<{ id: string }>(`SELECT id FROM "Item" WHERE "tenantId" = $1 AND kind = 'LEATHER' AND status = 'ACTIVE' ORDER BY code LIMIT 1`, [T])
    const created = (
      await ok('manager', 'POST', '/product/styles', { companyId: seedRow.companyId, code: `LC-JKT-${run}`.slice(0, 24).toUpperCase(), name: 'Leather check jacket (made up)', productType: 'JACKET', sizeScaleId: seedRow.sizeScaleId, sizes: ['52'], baseSize: '52', colourways: [{ code: 'BLK', name: 'Black' }] }, 201)
    ).style
    const draft = (await ok('manager', 'POST', `/product/styles/${created.id}/revisions`, { changeNote: 'Leather check (made up).' }, 201)).revision
    const url = `/product/styles/${created.id}/revisions/${draft.id}`
    let { gate } = await ok('viewer', 'GET', `${url}/release-gate`)
    expect(gate.blockers.map((blocker: Json) => blocker.code)).toContain('NO_LEATHER')
    expect(gate.blockers.find((blocker: Json) => blocker.code === 'NO_LEATHER').message).toBe('No leather is chosen yet: the product cannot be released. Put its leather in the material list, or choose it in Materials › Main material.')
    expect(gate.items.find((item: Json) => item.code === 'BOM')).toMatchObject({ state: 'BLOCKED', fix: 'bom' })
    expect(gate.releasable).toBe(false)
    // The ONE count: the summary (Sam's too) counts it; the list puts the product in Drafts, never in Ready for release.
    const summary = await ok('sales', 'GET', `/product/release-gate?styleIds=${created.id}`)
    expect(summary.styles[0].blockers).toBe(gate.blockers.length)
    const notReady = await ok('sales', 'GET', '/product/styles?status=DRAFT&ready=false&limit=200')
    expect(notReady.styles.map((row: Json) => row.id)).toContain(created.id)
    // The leathers read says the same main material (empty), for every reader of the product.
    expect((await ok('sales', 'GET', `/product/styles/${created.id}/leathers`)).mainMaterial).toEqual([])

    // A leather line (not marked main) names the product's leather: the check is lifted, the read names it.
    const bom = (await ok('manager', 'GET', `${url}/bom`)).bom
    await ok('manager', 'POST', `${url}/bom/lines`, { version: bom.revision.version, itemId: leather.id, uom: 'FT2', qty: '40', placement: 'Shell (made up)' }, 201)
    gate = (await ok('viewer', 'GET', `${url}/release-gate`)).gate
    expect(gate.blockers.map((blocker: Json) => blocker.code)).not.toContain('NO_LEATHER')
    const name = await one<{ name: string }>('SELECT name FROM "Item" WHERE id = $1', [leather.id])
    expect((await ok('sales', 'GET', `/product/styles/${created.id}/leathers`)).mainMaterial).toEqual([name.name])
  })

  it('the seed\'s jacket (its leather line, not marked main) has its leather: no NO_LEATHER — ready, as the list above says', async () => {
    const rev1 = await revisionRow(jacket, 1)
    const { gate } = await ok('viewer', 'GET', gateUrl(rev1.id))
    expect([...gate.blockers, ...gate.warnings].map((finding: Json) => finding.code)).not.toContain('NO_LEATHER')
    expect((await ok('sales', 'GET', `/product/styles/${jacket}/leathers`)).mainMaterial.length).toBeGreaterThan(0)
  })
})

// owr-s4-20c (look round 4 SP-3 c: Sam — no product.bom.view — read ONE bare row "Materials (BOM)" and "And 2 more things." in Before release
// while Otto read three worded rows; design prod.js:84 one warning row per thing for every reader): the summary (product.styles.view) sends
// each blocker — the ONE count's things — at the item level, in the gate's item order; never a message, a line, a step or a colourway.
describe('the summary\'s things (owr-s4-20c)', () => {
  it('a draft\'s things = the gate\'s blockers in its item order, as many as the count; item level only — Sam reads them', async () => {
    const seedRow = await one<{ companyId: string | null; sizeScaleId: string }>('SELECT "companyId", "sizeScaleId" FROM "Style" WHERE id = $1', [jacket])
    const created = (
      await ok('manager', 'POST', '/product/styles', { companyId: seedRow.companyId, code: `TH-JKT-${run}`.slice(0, 24).toUpperCase(), name: 'Things jacket (made up)', productType: 'JACKET', sizeScaleId: seedRow.sizeScaleId, sizes: ['52'], baseSize: '52', colourways: [{ code: 'BLK', name: 'Black' }] }, 201)
    ).style
    const draft = (await ok('manager', 'POST', `/product/styles/${created.id}/revisions`, { changeNote: 'Things (made up).' }, 201)).revision
    const { gate } = await ok('viewer', 'GET', `/product/styles/${created.id}/revisions/${draft.id}/release-gate`)
    const summary = await ok('sales', 'GET', `/product/release-gate?styleIds=${created.id}`)
    const row = summary.styles[0]
    const expected = gate.items.flatMap((item: Json) => item.findings.filter((finding: Json) => finding.severity === 'BLOCKER').map((finding: Json) => ({ item: item.code, code: finding.code, size: finding.cell.size, field: finding.cell.field, named: finding.cell.lineId !== null || finding.cell.stepId !== null || finding.cell.colourwayId !== null })))
    expect(row.things).toEqual(expected)
    expect(row.things).toHaveLength(row.blockers)
    expect(row.blockers).toBe(gate.blockers.length)
    expect(row.things.map((thing: Json) => thing.code)).toContain('NO_LEATHER')
    for (const thing of row.things as Json[]) expect(Object.keys(thing).sort()).toEqual(['code', 'field', 'item', 'named', 'size'])
    expect(JSON.stringify(row.things)).not.toMatch(/€|lineId|stepId|colourwayId|message/)
  })
})

describe('release only some colourways or sizes (PRD-191), the release event (PRD-197)', () => {
  it('plans the scope on the draft; the release keeps it, stores the score and says both in style.revision_released', async () => {
    let rev1 = await revisionRow(jacket, 1)
    let error = await no('manager', 'PUT', scopeUrl(rev1.id), { version: rev1.version, colourwayIds: [blk], sizes: ['50', '58'] }, 400)
    expect(error.issues).toMatchObject([{ path: 'body/sizes/1', message: "Size 58 is not in the style's range (50–54)." }])
    error = await no('manager', 'PUT', scopeUrl(rev1.id), { version: rev1.version + 7, colourwayIds: [blk], sizes: ['50', '52'] }, 409)
    await no('viewer', 'PUT', scopeUrl(rev1.id), { version: rev1.version, colourwayIds: [blk], sizes: ['50', '52'] }, 403)

    const { gate: planned } = await ok('manager', 'PUT', scopeUrl(rev1.id), { version: rev1.version, colourwayIds: [blk], sizes: ['52', '50'] })
    expect(planned.scope.planned).toMatchObject({ colourwayIds: [blk], sizes: ['50', '52'], words: 'BLK in 50, 52' })
    expect(planned.effects.at(-1)).toBe('It is released for BLK in 50, 52; RED and size 54 wait for a later release of version 1.')
    rev1 = await revisionRow(jacket, 1)
    expect(rev1).toMatchObject({ status: 'DRAFT', releasedColourwayIds: [blk], releasedSizes: ['50', '52'], completenessPct: null })
    expect((await admin('SELECT action FROM "AuditLog" WHERE "recordId" = $1 AND action = $2', [rev1.id, 'product.release.planScope'])).length).toBe(1)

    // W1's release route asks the same gate: the draft's scope is released with it, the score stored once.
    const released = (await ok('manager', 'POST', `/product/styles/${jacket}/revisions/${rev1.id}/release`, { version: rev1.version })).bom
    expect(released.revision.status).toBe('RELEASED')
    const row = await revisionRow(jacket, 1)
    expect(row).toMatchObject({ releasedColourwayIds: [blk], releasedSizes: ['50', '52'] })
    expect(row.completenessPct).not.toBeNull()
    expect(Number(row.completenessPct)).toBe(Number(planned.completenessPct))
    const events = await eventsOf(jacket, 'style.revision_released')
    expect(events.at(-1)!.payload).toMatchObject({ revisionId: rev1.id, revision: 1, obsoletedRevisionId: null, releasedColourwayIds: [blk], releasedSizes: ['50', '52'], widened: false })
    expect(Number(events.at(-1)!.payload.completenessPct)).toBe(Number(row.completenessPct))
    const audit = await one<{ after: Json }>('SELECT after FROM "AuditLog" WHERE "recordId" = $1 AND action = $2', [rev1.id, 'product.release.gate'])
    expect(audit.after).toMatchObject({ revision: 1, releasedColourwayIds: [blk], releasedSizes: ['50', '52'] })
    expect(audit.after.warnings.map((warning: Json) => warning.code)).toEqual(expect.arrayContaining(['SPEC_NOT_APPROVED', 'ATTRIBUTE_MISSING']))

    // The frozen revision's gate: its stored score and what it is released for; not checked again.
    const { gate } = await ok('viewer', 'GET', gateUrl(rev1.id))
    expect(gate).toMatchObject({ checked: false, releasable: false, completenessPct: planned.completenessPct, scope: { planned: { words: 'BLK in 50, 52' } } })
    expect(gate.items.map((item: Json) => item.code)).toEqual(['SCOPE', 'CERTIFICATE'])
  })

  it('the readers see what is released; a work order of a cell that waits is refused at its release check, in words', async () => {
    const { released } = await ok('sales', 'GET', `/product/styles/${jacket}/release-scope`)
    expect(released).toMatchObject({ revision: { revision: 1 }, scope: { words: 'BLK in 50, 52', whole: false }, waiting: 'RED and size 54' })
    expect(released.cells.map((cell: Json) => `${cell.colourway} ${cell.size}`)).toEqual(['BLK 50', 'BLK 52'])

    // The styles list's column: the released revision with its score at release (sales reads it, without the BOM).
    const summary = await ok('sales', 'GET', `/product/release-gate?styleIds=${jacket}`)
    expect(summary.styles.map((row: Json) => [row.code, row.revision?.status ?? null, row.checked])).toEqual([['SEED-JKT-01', 'RELEASED', false]])
    expect(Number(summary.styles[0].completenessPct)).toBe(Number((await revisionRow(jacket, 1)).completenessPct))

    // SEED-SO-0001's RED line (50, 52, 54) on a work order of revision 1: CELLS refuses every RED cell (not released yet).
    const redLine = await one<{ id: string }>(
      'SELECT l.id FROM "SalesOrderLine" l JOIN "SalesOrder" o ON o.id = l."orderId" WHERE o."tenantId" = $1 AND o.number = $2 AND l."colourwayId" = $3',
      [T, 'SEED-SO-0001', red],
    )
    const { workOrder } = await ok('manager', 'POST', '/production/work-orders', { lines: [{ salesOrderLineId: redLine.id }] }, 201)
    let check = await ok('manager', 'GET', `/production/work-orders/${workOrder.id}/release-check`)
    const cells = (answer: Json) => answer.checks.find((entry: Json) => entry.code === 'CELLS')
    expect(cells(check)).toMatchObject({ state: 'BLOCKED', message: expect.stringContaining('not released yet: version 1 is released for BLK in 50, 52 only.') })
    expect(cells(check).problems.map((problem: Json) => problem.path.endsWith('/scope'))).toEqual([true, true, true])

    // A later release of the same revision for every colourway and size (PRD-191): the work order's cells pass.
    const rev1 = await revisionRow(jacket, 1)
    let error = await no('manager', 'PUT', scopeUrl(rev1.id), { version: rev1.version, colourwayIds: [red], sizes: ['50', '52'] }, 400)
    expect(error.issues[0]).toMatchObject({ path: 'body/colourwayIds', message: 'Version 1 is released for BLK in 50, 52: a later release only adds colourways or sizes, so BLK stays released.' })
    error = await no('manager', 'PUT', scopeUrl(rev1.id), { version: rev1.version, colourwayIds: [blk], sizes: ['50', '52'] }, 400)
    expect(error.issues[0].message).toBe('Version 1 is released for BLK in 50, 52 already: add a colourway or a size, or release it for all of them.')
    const { gate } = await ok('manager', 'PUT', scopeUrl(rev1.id), { version: rev1.version, colourwayIds: [], sizes: [] })
    expect(gate.scope.planned).toMatchObject({ whole: true })
    const widened = await revisionRow(jacket, 1)
    expect(widened).toMatchObject({ status: 'RELEASED', releasedColourwayIds: [], releasedSizes: [], completenessPct: rev1.completenessPct })
    expect((await eventsOf(jacket, 'style.revision_released')).at(-1)!.payload).toMatchObject({ revisionId: rev1.id, releasedColourwayIds: [], releasedSizes: [], widened: true, obsoletedRevisionId: null })
    check = await ok('manager', 'GET', `/production/work-orders/${workOrder.id}/release-check`)
    expect(cells(check).state).toBe('OK')
    // The database keeps it: a released revision never narrows again.
    await expect(admin(`UPDATE "StyleRevision" SET "releasedSizes" = ARRAY['50'] WHERE id = $1`, [rev1.id])).rejects.toThrow(/only widens/)
  })
})

// owr-s4-f10 (finish walk W3; the Owner, 2026-12-04: "in manufacturing, everything should be able to be overridden"): a product made as
// PPE without its CE class is a thing before release (NO_CE_CLASS); the release refuses it without a reason and takes it with one
// ("Release anyway"), the audit row keeping the reason and what it released past. The CE label still needs the class before a sale.
describe('Release anyway (owr-s4-f10)', () => {
  it('a draft held only by NO_CE_CLASS: refused without a reason; released with one, the gate audit keeps it', async () => {
    const style = (await ok('manager', 'GET', `/product/styles/${jacket}`)).style
    // The next revision as a copy of the released one (its BOM and routing): only the CE class is missing then.
    const rev1 = await revisionRow(jacket, 1)
    const copied = await ok('manager', 'POST', `/product/styles/${jacket}/revisions/${rev1.id}/copy`, { changeNote: 'Release anyway (made up).' }, 201)
    const draft = copied.revision ?? copied.bom.revision
    // An EN 17092 part's standard fills its class (styles/rules normalisePpe): no standard and no class = a PPE product without its class.
    const cleared = (await ok('manager', 'PATCH', `/product/styles/${jacket}`, { version: style.version, ppeStandard: null, ppeClass: null })).style
    expect(cleared.ppeClass).toBeNull()
    const { gate } = await ok('viewer', 'GET', gateUrl(draft.id))
    expect(gate.blockers.map((blocker: Json) => blocker.code)).toEqual(['NO_CE_CLASS'])
    expect(gate.items.find((item: Json) => item.code === 'ATTRIBUTES')).toMatchObject({ state: 'BLOCKED', fix: 'compliance' })
    const url = `/product/styles/${jacket}/revisions/${draft.id}/release`
    const row = await revisionRow(jacket, draft.revision)
    // Nobody said yet if it protects its rider: only that is asked, and nobody releases past it, with a reason or without.
    const say = (said: boolean) => admin(`DO $$ BEGIN SET LOCAL session_replication_role = replica; UPDATE "Style" SET "protectionSaid" = ${said} WHERE id = '${jacket}'; END $$`)
    await say(false)
    expect((await ok('viewer', 'GET', gateUrl(draft.id))).gate.blockers.map((blocker: Json) => blocker.code)).toEqual(['PROTECTION_NOT_SAID'])
    for (const override of [undefined, { reason: 'We know it (made up).', codes: ['PROTECTION_NOT_SAID'] }]) expect((await no('asIs', 'POST', url, { version: row.version, ...(override ? { override } : {}) }, 409)).issues[0].path).toBe('gate/PROTECTION_NOT_SAID')
    await say(true)
    // owr-s4-ea (the override kit): the 409 lists the stop to pass; a reason too short, or a person without product.release.override, is refused.
    const refused = await no('manager', 'POST', url, { version: row.version }, 409)
    expect(refused).toMatchObject({ code: 'conflict', issues: [{ path: 'override/NO_CE_CLASS', message: 'No CE class is chosen yet: the product cannot be released. Choose its class in Compliance.' }] })
    const reason = 'Class certificate on its way (made up).'
    await no('asIs', 'POST', url, { version: row.version, override: { reason: 'ok', codes: ['NO_CE_CLASS'] } }, 400)
    await no('manager', 'POST', url, { version: row.version, override: { reason, codes: ['NO_CE_CLASS'] } }, 403)
    const released = (await ok('asIs', 'POST', url, { version: row.version, override: { reason, codes: ['NO_CE_CLASS'] } })).bom
    expect(released.revision.status).toBe('RELEASED')
    const audit = await one<{ after: Json }>('SELECT after FROM "AuditLog" WHERE "recordId" = $1 AND action = $2', [draft.id, 'product.release.gate'])
    expect(audit.after.overridden).toEqual({ codes: ['NO_CE_CLASS'], reason })
  })
})

// owr-s4-ea (BLOCKS.md E1, E4; the lead's yes 2026-12-04): a draft with no BOM line and no routing step — "Release as is" with a reason;
// the factory's normal route goes on the revision so its work orders keep their scan points (E6 stays hard).
describe('Release as is (owr-s4-ea)', () => {
  it('every stop may be passed: refused without a reason (409, each override/…); released with one, the normal route, scanned, the audit keeps it', async () => {
    const seedRow = await one<{ companyId: string | null; sizeScaleId: string }>('SELECT "companyId", "sizeScaleId" FROM "Style" WHERE id = $1', [jacket])
    const created = (
      await ok('asIs', 'POST', '/product/styles', { companyId: seedRow.companyId, code: `AS-IS-${run}`.slice(0, 24).toUpperCase(), name: 'As-is jacket (made up)', productType: 'JACKET', ppeCategory: 'NOT_PPE', override: { reason: 'For walking (made up).', codes: ['PROTECTION_GOES'] }, sizeScaleId: seedRow.sizeScaleId, sizes: ['52'], baseSize: '52', colourways: [{ code: 'BLK', name: 'Black' }] }, 201)
    ).style
    const draft = (await ok('asIs', 'POST', `/product/styles/${created.id}/revisions`, { changeNote: 'As is (made up).' }, 201)).revision
    const { gate } = await ok('viewer', 'GET', `/product/styles/${created.id}/revisions/${draft.id}/release-gate`)
    const codes = [...new Set((gate.blockers as Json[]).map((blocker) => blocker.code as string))]
    expect(codes).toEqual(expect.arrayContaining(['NO_LINES', 'NO_STEPS', 'NO_LEATHER']))
    const url = `/product/styles/${created.id}/revisions/${draft.id}/release`
    const row = await revisionRow(created.id, draft.revision)
    const refused = await no('asIs', 'POST', url, { version: row.version }, 409)
    expect((refused.issues as Json[]).every((issue) => String(issue.path).startsWith('override/'))).toBe(true)
    const reason = 'The spec is in the customer\'s PDF (made up).'
    const released = (await ok('asIs', 'POST', url, { version: row.version, override: { reason, codes } })).bom
    expect(released.revision.status).toBe('RELEASED')
    const steps = await admin<Json>('SELECT name, "scanRequired", "standardMinutes"::text AS minutes FROM "RoutingOperation" WHERE "revisionId" = $1', [draft.id])
    // The normal route: every open department with floor screens, in the factory's order, each scanned, 0 minutes.
    const departments = await admin<Json>(`SELECT d.id FROM "Department" d WHERE d.status = 'ACTIVE' AND d."floorReady" AND EXISTS (SELECT 1 FROM "Operation" o WHERE o."departmentId" = d.id AND o."departmentDefault" AND o.status = 'ACTIVE') ORDER BY d.seq, d.number`)
    const inOrder = await admin<Json>('SELECT "departmentId" AS id FROM "RoutingOperation" WHERE "revisionId" = $1 ORDER BY seq', [draft.id])
    expect(inOrder.map((step) => step.id)).toEqual(departments.map((department) => department.id))
    expect(departments.length).toBeGreaterThan(1)
    for (const step of steps) expect([step.scanRequired, Number(step.minutes)]).toEqual([true, 0])
    const audit = await one<{ after: Json }>('SELECT after FROM "AuditLog" WHERE "recordId" = $1 AND action = $2', [draft.id, 'product.release.gate'])
    expect(audit.after.overridden.reason).toBe(reason)
    expect([...audit.after.overridden.codes].sort()).toEqual([...codes].sort())
  })
})
