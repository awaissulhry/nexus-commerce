import { randomBytes } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import type { FastifyInstance } from 'fastify'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { newId } from '@nexus/factory-domain/core/ids'
import type { Grant, Permission } from '@nexus/factory-domain/core/permissions'
import { keysOf, partnerForbiddenKey, TECH_PACK_SECTIONS } from '@nexus/factory-domain/product/techpack/rules'
import { readTechPackCode } from '@nexus/factory-domain/product/techpack/scan'
// The factory-db seeds are no package export: a test reads them where they live.
import { seed as seedCore } from '../../../../../../packages/factory-db/seed/_core'
import { seed as seedFiles } from '../../../../../../packages/factory-db/seed/files'
import { seed as seedInstructions } from '../../../../../../packages/factory-db/seed/instructions'
import { seed as seedSizesDepth } from '../../../../../../packages/factory-db/seed/sizes-depth'
import { seed as seedStylesDepth } from '../../../../../../packages/factory-db/seed/styles-depth'
import { seed as seedTechfiles } from '../../../../../../packages/factory-db/seed/techfiles'
import { seedUuid } from '../../../../../../packages/factory-db/src/seeding'
import { buildApp } from '../../../core/app'
import { testAuthenticator, type SessionContext } from '../../../core/context'
import { LOCAL_COOKIE_SECRET } from '../../../env'
import { startHarness, type Harness } from '../../../platform/auth/sessions/testing/harness'
import { pdfFlatText } from '../../../platform/documents/testing/pdf-text'

/**
 * The tech pack (B-W2b-230; PRD-130, PRD-131, PRD-133, PRD-134, PRD-136, PRD-138, PRD-147) through the app's real routes on a
 * throwaway PostgreSQL 17 database from the migrations (the runtime login: row-level security and the generated documents'
 * guard are real), the harness's FAKE file store, on the seeds of the styles in depth, the measurement specs and protectors,
 * the work instructions and the technical files: SEED-JKT-01 (every company's, the brand SEED-C1's private label) revision 1
 * (DRAFT: pictures, a page with callouts, a pattern file, a draft spec, protectors per pocket) and SEED-JKT-02 (released, its
 * certificate and production control tests). Every code and name is made up. Run with
 * `node scripts/factory/run-pg-tests.mjs modules/product/techpack`.
 *
 * owr-s4-7s (round 38) moved these pins to the new truth: no cost for ANY reader (the office's cost grain neither); eleven parts
 * (ARTWORK third, PROTECTION before LABELS); a workshop gets no office note; the customer no factory code and of the route only the
 * names of the steps; a held part says "Not in your access."; the PDF's head "For: <reader>"; the make answers its label "N.x" and
 * its pages; a private-label Customer copy names its brand by itself (no more 400); the designer's 403 says the design's words.
 * Written, not run (Owner rule: checks at the end).
 */

let h: Harness
let app: FastifyInstance

const NS = 'w2b230-techpack'
const idOf = (key: string): string => seedUuid(NS, key)
const T = idOf('tenant')
const companyA = idOf('company:A')

const MANAGER = ['product.bom.view', 'product.routing.view', 'product.styles.view', 'product.styles.manage', 'compliance.certificates.view', 'product.techpacks.make', 'money.cost', 'audit.read'] as Permission[]
const grant = (permissions: Permission[]): Grant => ({ permissions, companies: 'all', sites: 'all', parties: 'all' })
const office = (permissions: Permission[]): SessionContext => ({ audience: 'office', tenantId: T, actorId: newId(), grants: [grant(permissions)] })
const SESSIONS: Record<string, SessionContext> = {
  manager: office(MANAGER),
  // Reads the BOM only: no routing, no certificates, no cost grain, makes no PDF.
  viewer: office(['product.bom.view', 'product.styles.view'] as Permission[]),
  // Sees styles, not their BOM.
  sales: office(['product.styles.view'] as Permission[]),
}

type Json = Record<string, any>
type Method = 'GET' | 'POST'
const admin = async <Row = Json>(sql: string, values: unknown[] = []): Promise<Row[]> => (await h.db.admin.query(sql, values)).rows as Row[]
const one = async <Row = Json>(sql: string, values: unknown[]): Promise<Row> => (await admin<Row>(sql, values))[0]!
const run = randomBytes(4).toString('hex')
let serial = 0
const call = (session: string, method: Method, url: string, payload?: unknown) =>
  app.inject({ method, url, headers: { 'x-test-session': session, ...(method === 'GET' ? {} : { 'idempotency-key': `tp-${run}-${++serial}` }) }, ...(payload === undefined ? {} : { payload: payload as object }) })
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

let jacket = ''
let rev1 = ''
let jacket2 = ''
let jacket2Rev = ''
let workshop = ''
let otherCustomer = ''
let brand = ''
const base = () => `/product/styles/${jacket}/revisions/${rev1}/tech-pack`

beforeAll(async () => {
  h = await startHarness('techpack')
  await seedCore({ db: h.database, namespace: NS })
  await seedFiles({ db: h.database, namespace: NS })
  await seedStylesDepth({ db: h.database, namespace: NS })
  await seedSizesDepth({ db: h.database, namespace: NS })
  await seedInstructions({ db: h.database, namespace: NS })
  await seedTechfiles({ db: h.database, namespace: NS })
  await admin(`UPDATE "IntegrationAccount" SET "rateLimitPerMinute" = 6000, "rateLimitBurst" = 1000 WHERE "tenantId" = $1 AND provider = 'R2'`, [T])
  app = await buildApp(
    { environment: 'test', cookieSecret: LOCAL_COOKIE_SECRET },
    { database: h.database, routesRoot: fileURLToPath(new URL('../../..', import.meta.url)), authenticate: testAuthenticator((request) => SESSIONS[String(request.headers['x-test-session'])] ?? null), logger: false },
  )
  jacket = (await one<{ id: string }>('SELECT id FROM "Style" WHERE "tenantId" = $1 AND code = $2', [T, 'SEED-JKT-01'])).id
  rev1 = (await one<{ id: string }>('SELECT id FROM "StyleRevision" WHERE "styleId" = $1 AND revision = 1', [jacket])).id
  jacket2 = (await one<{ id: string }>('SELECT id FROM "Style" WHERE "tenantId" = $1 AND code = $2', [T, 'SEED-JKT-02'])).id
  jacket2Rev = (await one<{ id: string }>(`SELECT id FROM "StyleRevision" WHERE "styleId" = $1 AND status = 'RELEASED'`, [jacket2])).id
  workshop = (await one<{ id: string }>(`SELECT id FROM "Party" WHERE "tenantId" = $1 AND 'SUBCONTRACTOR' = ANY(roles) AND status = 'ACTIVE' ORDER BY code LIMIT 1`, [T])).id
  brand = (await one<{ id: string }>('SELECT "brandPartyId" AS id FROM "Style" WHERE id = $1', [jacket])).id
  otherCustomer = (await one<{ id: string }>(`SELECT id FROM "Party" WHERE "tenantId" = $1 AND 'CUSTOMER' = ANY(roles) AND id <> $2 ORDER BY code LIMIT 1`, [T, brand])).id
}, 1_500_000)

afterAll(async () => {
  await app?.close()
  await h?.close()
}, 60_000)

describe('the live tech pack (PRD-130, PRD-134, PRD-136, PRD-147)', () => {
  it('shows the revision part by part for the office, eleven parts, and NO cost even with the cost grain', async () => {
    const { techPack } = await ok('manager', 'GET', `${base()}?companyId=${companyA}&language=en`)
    expect(techPack).toMatchObject({ audience: 'INTERNAL', language: 'en', style: { code: 'SEED-JKT-01', privateLabel: true, brand: { code: 'SEED-C1' } }, revision: { revision: 1, status: 'DRAFT' }, leftOut: [{ kind: 'MONEY' }] })
    expect(techPack.banner).toMatch(/draft/)
    expect(techPack.sections.map((entry: Json) => entry.section)).toEqual([...TECH_PACK_SECTIONS])
    expect(techPack.sections.every((entry: Json) => entry.allowed && entry.included)).toBe(true)
    expect([...keysOf(techPack)].filter((key) => key === 'unitCost' || key === 'lineCost')).toEqual([])
    // owr-s4-7s: the logo rows' part, and every picture says its view (FRONT · BACK · DETAIL, or none).
    expect(Array.isArray(techPack.artwork)).toBe(true)
    for (const picture of techPack.sketches) expect(picture).toHaveProperty('view')
    // Sketches: the style's pictures (not the pages); the page with its callouts is construction's.
    expect(techPack.sketches.length).toBeGreaterThan(0)
    expect(techPack.construction.pages[0].callouts.length).toBe(2)
    expect(techPack.construction.patterns.map((entry: Json) => entry.kind)).toContain('PATTERN')
    // The routing with its machine settings and the work instruction in force (company A's).
    expect(techPack.construction.steps.length).toBeGreaterThan(0)
    expect(techPack.construction.steps.some((step: Json) => step.instruction !== null)).toBe(true)
    expect(techPack.construction.steps[0]).toHaveProperty('standardMinutes')
    // The BOM by section; never a cost (owr-s4-7s: the design forbids it on the tab).
    expect(techPack.bom.lines).toBeGreaterThan(0)
    const lines = techPack.bom.sections.flatMap((section: Json) => section.lines)
    expect(lines.some((line: Json) => 'unitCost' in line || 'lineCost' in line)).toBe(false)
    // Each step says its department.
    for (const step of techPack.construction.steps) expect(step).toHaveProperty('department')
    expect(techPack.sizeSpec).toMatchObject({ status: 'DRAFT', approved: false, baseSize: '52' })
    expect(techPack.protection.placements.map((entry: Json) => entry.pocket)).toEqual(['SHOULDER', 'ELBOW', 'BACK'])
    expect(techPack.protection.classification.category).toBe('CATEGORY_II')
    expect(techPack.compliance.scope).toBe('every colourway and size')
    expect(techPack.revisionLog.map((entry: Json) => entry.revision)).toContain(1)
    expect(techPack.labels).toBeDefined()
  })

  it('leaves money, minutes, suppliers, alternates, approvals and names out of a partner copy, on the server', async () => {
    for (const audience of ['SUBCONTRACTOR', 'BRAND']) {
      const { techPack } = await ok('manager', 'GET', `${base()}?companyId=${companyA}&audience=${audience}`)
      expect([...keysOf(techPack)].filter(partnerForbiddenKey)).toEqual([])
      expect(techPack.leftOut.map((entry: Json) => entry.kind)).toEqual(expect.arrayContaining(['MONEY', 'MINUTES', 'SUPPLIERS', 'INTERNAL_NOTES']))
      expect(techPack.versions).toEqual([])
      expect(techPack.revision).not.toHaveProperty('changeNote')
    }
    // owr-s4-7s: a workshop reads the brand as its code; the customer gets no factory code and of the route the step names only.
    const workshopCopy = (await ok('manager', 'GET', `${base()}?companyId=${companyA}&audience=SUBCONTRACTOR`)).techPack
    expect(workshopCopy.style.brand).toEqual({ code: 'SEED-C1' })
    const customerCopy = (await ok('manager', 'GET', `${base()}?companyId=${companyA}&audience=BRAND`)).techPack
    expect(customerCopy.style).not.toHaveProperty('code')
    for (const step of customerCopy.construction.steps) expect(Object.keys(step).every((key) => ['seq', 'name', 'department'].includes(key))).toBe(true)
    expect(customerCopy.construction).toMatchObject({ pages: [], patterns: [] })
    // Brand B's product is not found (the brand wall: a person of another brand only).
    const otherBrand: SessionContext = { audience: 'office', tenantId: T, actorId: newId(), grants: [{ permissions: MANAGER, companies: 'all', sites: 'all', parties: [newId()] }] }
    SESSIONS.otherBrand = otherBrand
    await no('otherBrand', 'GET', base(), undefined, 404)
  })

  it('shows a section the caller may not see as not allowed, and no cost without the grain', async () => {
    const { techPack } = await ok('viewer', 'GET', `${base()}?companyId=${companyA}`)
    expect(techPack.construction).toBeNull()
    expect(techPack.sections.find((entry: Json) => entry.section === 'CONSTRUCTION')).toMatchObject({ allowed: false, why: 'Not in your access.' })
    expect([techPack.protection, techPack.compliance]).toEqual([null, null])
    expect(techPack.bom.sections.flatMap((section: Json) => section.lines).some((line: Json) => 'unitCost' in line)).toBe(false)
    // Who may not read the BOM does not read the tech pack.
    await no('sales', 'GET', base(), undefined, 403)
  })

  it('reads a released revision with its certificates and production control tests', async () => {
    const { techPack } = await ok('manager', 'GET', `/product/styles/${jacket2}/revisions/${jacket2Rev}/tech-pack?sections=PROTECTION,COMPLIANCE`)
    expect(techPack.revision.status).toBe('RELEASED')
    expect(techPack.banner).toBeNull()
    expect(techPack.protection.tests.length).toBeGreaterThan(0)
    expect(techPack.sections.filter((entry: Json) => entry.included).map((entry: Json) => entry.section)).toEqual(['PROTECTION', 'COMPLIANCE'])
    expect(techPack.bom).toBeNull()
  })

  it('owr-buildc-f12 (walk W12): names the parts of the certificate — the BOM materials an ACTIVE item coverage of a counting certificate covers; not a withdrawn one, not an archived coverage, not an uncovered one; no Compliance without the right', async () => {
    const items = await admin<{ id: string; name: string }>(`SELECT DISTINCT i.id, i.name FROM "BomLine" l JOIN "Item" i ON i.id = l."itemId" WHERE l."revisionId" = $1`, [rev1])
    const named = (name: string) => items.find((item) => item.name === name)!
    const protector = named('Seed shoulder protector level 2')
    const lining = named('Seed mesh lining')
    const leather = items.find((item) => item.id !== protector.id && item.id !== lining.id)!
    const url = `${base()}?companyId=${companyA}&sections=COMPLIANCE`
    // The seeds: the protector's EN 1621-1 certificate (VALID) covers SEED-PRO-300; nothing covers the lining or the leather.
    expect((await ok('manager', 'GET', url)).techPack.compliance.certifiedParts).toEqual([protector.name])
    // A WITHDRAWN certificate over the lining, and the protector's VALID certificate over the leather by an ARCHIVED coverage: neither counts.
    const withdrawn = newId()
    await admin(
      `INSERT INTO "Certificate" (id, "tenantId", "companyId", standard, "ppeClass", number, "notifiedBodyName", "notifiedBodyNumber", "validFrom", "validTo", status, "statusReason", "statusChangedAt")
       VALUES ($1, $2, $3, 'EN 1621-1:2012', '1', $4, 'Made-up Notified Body', '0000', DATE '2026-01-01', DATE '2030-12-31', 'WITHDRAWN', 'Made-up: withdrawn', now())`,
      [withdrawn, T, companyA, `F12-WD-${run}`],
    )
    await admin(`INSERT INTO "CertificateCoverage" (id, "tenantId", "certificateId", "itemId", status) VALUES ($1, $2, $3, $4, 'ACTIVE')`, [newId(), T, withdrawn, lining.id])
    await admin(`INSERT INTO "CertificateCoverage" (id, "tenantId", "certificateId", "itemId", status) VALUES ($1, $2, $3, $4, 'ARCHIVED')`, [newId(), T, idOf('compliance:certificate:PRO-300'), leather.id])
    const after = (await ok('manager', 'GET', url)).techPack
    expect(after.compliance.certifiedParts).toEqual([protector.name])
    expect(after.compliance.certifiedParts).not.toContain(lining.name)
    expect(after.compliance.certifiedParts).not.toContain(leather.name)
    // The section's own right: a reader without compliance.certificates.view gets no Compliance at all (no new right).
    const viewer = (await ok('viewer', 'GET', url)).techPack
    expect(viewer.compliance).toBeNull()
    expect(viewer.sections.find((entry: Json) => entry.section === 'COMPLIANCE')).toMatchObject({ allowed: false, why: 'Not in your access.' })
  })

  it('owr-buildc-ce (point 4): every BOM line of the copy says whether a certificate covers its material as a part — the ONE rule of "Parts of the certificate"; a yes / no for every reader, the BOM-only viewer too', async () => {
    const linesOf = (techPack: Json): Json[] => techPack.bom.sections.flatMap((section: Json) => section.lines)
    const manager = (await ok('manager', 'GET', `${base()}?companyId=${companyA}&sections=BOM,COMPLIANCE`)).techPack
    const marked = linesOf(manager).filter((line) => line.certifiedPart === true).map((line) => line.material.name)
    expect(linesOf(manager).every((line) => typeof line.certifiedPart === 'boolean')).toBe(true)
    expect([...new Set(marked)].sort()).toEqual(manager.compliance.certifiedParts)
    expect(marked).toContain('Seed shoulder protector level 2')
    expect(linesOf(manager).find((line) => line.material.name === 'Seed mesh lining')?.certifiedPart).toBe(false)
    // The viewer (product.bom.view, no compliance.certificates.view) gets the same yes / no, and no certificate.
    const viewer = (await ok('viewer', 'GET', `${base()}?companyId=${companyA}&sections=BOM`)).techPack
    expect(linesOf(viewer).map((line) => [line.id, line.certifiedPart])).toEqual(linesOf(manager).map((line) => [line.id, line.certifiedPart]))
    expect(viewer.compliance).toBeNull()
    expect(JSON.stringify(linesOf(viewer))).not.toMatch(/SEED-CERT-|Seed Notified Body/)
  })

  it('owr-buildc-ce (point 1): Compliance names the states of the certificates on the style\'s ACTIVE coverages — VALID for the jacket; none for a style no certificate covers; a made-to-measure product (no size) has them too', async () => {
    // SEED-JKT-01: its style coverage (SEED-CERT-0001, VALID) — states only, never the number.
    const states = (await ok('manager', 'GET', `${base()}?companyId=${companyA}&sections=COMPLIANCE`)).techPack.compliance.certificateStates
    expect(states).toContain('VALID')
    expect(JSON.stringify(states)).not.toMatch(/SEED-CERT-/)
    // SEED-TRS-01 (the sizes seed's trousers): no certificate covers it → [].
    const trousers = (await one<{ id: string }>('SELECT id FROM "Style" WHERE "tenantId" = $1 AND code = $2', [T, 'SEED-TRS-01'])).id
    const trousersRev = (await one<{ id: string }>('SELECT id FROM "StyleRevision" WHERE "styleId" = $1 AND revision = 1', [trousers])).id
    expect(await admin(`SELECT id FROM "CertificateCoverage" WHERE "styleId" = $1 AND status = 'ACTIVE'`, [trousers])).toEqual([])
    const url = `/product/styles/${trousers}/revisions/${trousersRev}/tech-pack?companyId=${companyA}&sections=PROTECTION,COMPLIANCE`
    expect((await ok('manager', 'GET', url)).techPack.compliance.certificateStates).toEqual([])
    // Made to measure (no size): a VALID certificate covers the style (with made-to-measure units) — the coverage grid reads nothing
    // without a size, the states still say VALID (the CE certificate row is drawn, "In order").
    await admin('SET session_replication_role = replica')
    try {
      await admin(`UPDATE "Style" SET sizes = '{}', "baseSize" = NULL, "mtmAllowed" = true WHERE id = $1`, [trousers])
    } finally {
      await admin('SET session_replication_role = DEFAULT')
    }
    const certificate = newId()
    await admin(
      `INSERT INTO "Certificate" (id, "tenantId", "companyId", standard, "ppeClass", number, "notifiedBodyName", "notifiedBodyNumber", "validFrom", "validTo", status, "statusChangedAt")
       VALUES ($1, $2, $3, 'EN 17092-4:2020', 'A', $4, 'Made-up Notified Body', '0000', DATE '2026-01-01', DATE '2030-12-31', 'VALID', now())`,
      [certificate, T, companyA, `CE-MTM-${run}`],
    )
    await admin(`INSERT INTO "CertificateCoverage" (id, "tenantId", "certificateId", "styleId", "allowsMadeToMeasure", status) VALUES ($1, $2, $3, $4, true, 'ACTIVE')`, [newId(), T, certificate, trousers])
    const made = (await ok('manager', 'GET', url)).techPack
    expect(made.style.sizes).toEqual([])
    expect(made.protection.certificates).toEqual([])
    expect(made.compliance.certificateStates).toEqual(['VALID'])
    expect(JSON.stringify(made.compliance)).not.toContain(`CE-MTM-${run}`)
    // Without the right: no Compliance at all (no new right).
    expect((await ok('viewer', 'GET', url)).techPack.compliance).toBeNull()
  })
})

describe('the tech pack PDF (PRD-131, PRD-133) and its QR (PRD-138)', () => {
  let firstCode = ''
  let firstId = ''

  it('keeps a subcontractor copy as a generated document, with the QR code on every page and no money or supplier', async () => {
    const answer = await ok('manager', 'POST', `${base()}/pdf`, { audience: 'SUBCONTRACTOR', language: 'it', partyId: workshop, companyId: companyA }, 201)
    expect(answer.pdf).toMatchObject({ made: true, label: '1.0', version: { version: 1, audience: 'SUBCONTRACTOR', language: 'it' } })
    expect(answer.pdf.pages).toBeGreaterThan(1)
    expect(answer.pdf.address).toMatch(/\/tech-pack\/[0-9A-Z]{10}$/)
    firstCode = readTechPackCode(answer.pdf.address)!
    firstId = answer.pdf.version.id
    expect(answer.pdf.version.code).toBe(firstCode)
    const row = await one<Json>('SELECT kind::text AS kind, "recordType", layout, language, number, "siteId", "companyId", version FROM "GeneratedDocument" WHERE id = $1', [firstId])
    expect(row).toMatchObject({ kind: 'TECH_PACK', recordType: 'StyleRevision', layout: 'TECH_PACK_SUBCONTRACTOR/1', language: 'it', siteId: null, companyId: companyA, version: 1 })
    expect(row.number).toBe(`TP ${firstCode.slice(0, 5)}-${firstCode.slice(5)}`)
    // The PDF: one QR code per page (its printed code on each), the workshop's copy words, no supplier name, no cost.
    const response = await call('manager', 'GET', `${base()}/versions/${firstId}/pdf`)
    expect(response.statusCode).toBe(200)
    expect(response.headers['content-type']).toMatch(/application\/pdf/)
    const text = pdfFlatText(response.rawPayload)
    const pages = (response.rawPayload.toString('latin1').match(/\/Type\s*\/Page\b/g) ?? []).length
    expect(pages).toBeGreaterThan(1)
    expect(text.split(row.number).length - 1).toBe(pages)
    expect(answer.pdf.pages).toBe(pages)
    // owr-s4-7s: the design's head on every page (Italian headings): "Per: Laboratorio", "Copia 1.0".
    expect(text.split('Per: Laboratorio').length - 1).toBe(pages)
    expect(text.split('Copia 1.0').length - 1).toBe(pages)
    expect(text.split('Nessun prezzo e nessun costo in nessuna pagina.').length - 1).toBe(pages)
    expect(text).not.toMatch(/€/)
    const suppliers = await admin<{ name: string }>(`SELECT DISTINCT p."legalName" AS name FROM "BomLine" l JOIN "Party" p ON p.id = l."supplierId" WHERE l."revisionId" = $1`, [rev1])
    for (const supplier of suppliers) expect(text).not.toContain(supplier.name)
    const events = await admin<{ payload: Json }>(`SELECT payload FROM "OutboxEvent" WHERE type = 'style.tech_pack_made' AND subject = $1`, [jacket])
    expect(events.map((event) => event.payload)).toEqual([expect.objectContaining({ generatedDocumentId: firstId, version: 1, audience: 'SUBCONTRACTOR', language: 'it', revision: 1 })])
    const audit = await one<Json>(`SELECT after FROM "AuditLog" WHERE action = 'product.techpack.make' AND "recordId" = $1`, [rev1])
    expect(audit.after).toMatchObject({ generatedDocumentId: firstId, audience: 'SUBCONTRACTOR', partyId: workshop, label: '1.0', pages })
    // Nothing ticked: the workshop's default parts (no Compliance, no What changed).
    expect(audit.after.sections).not.toContain('COMPLIANCE')
    expect(audit.after.sections).not.toContain('REVISION_LOG')
  })

  it('makes no new version when nothing it says changed; another audience is its own version', async () => {
    const again = await ok('manager', 'POST', `${base()}/pdf`, { audience: 'SUBCONTRACTOR', language: 'it', partyId: workshop, companyId: companyA }, 200)
    expect(again.pdf).toMatchObject({ made: false, label: '1.0', version: { id: firstId, version: 1 } })
    expect(again.pdf.pages).toBeGreaterThan(1)
    const internal = await ok('manager', 'POST', `${base()}/pdf`, { audience: 'INTERNAL', language: 'en', companyId: companyA }, 201)
    expect(internal.pdf).toMatchObject({ label: '1.1', version: { version: 2, audience: 'INTERNAL', language: 'en' } })
    const { versions } = await ok('viewer', 'GET', `${base()}/versions`)
    expect(versions.map((entry: Json) => [entry.version, entry.audience])).toEqual([
      [2, 'INTERNAL'],
      [1, 'SUBCONTRACTOR'],
    ])
  })

  it('names a private-label Customer copy\'s brand by itself; refuses another brand, a tenant-wide copy without its company, a maker without the right (words) and an archived product', async () => {
    const other = await no('manager', 'POST', `${base()}/pdf`, { audience: 'BRAND', language: 'en', partyId: otherCustomer, companyId: companyA }, 400)
    expect(other.issues).toMatchObject([{ path: 'body/partyId', message: expect.stringMatching(/another brand's private-label style/) }])
    // owr-s4-7s: the design has no party pick — the Customer copy of a private label is for its brand (language en by default).
    const own = await ok('manager', 'POST', `${base()}/pdf`, { audience: 'BRAND', companyId: companyA }, 201)
    expect(own.pdf).toMatchObject({ label: '1.2', version: { version: 3, audience: 'BRAND', language: 'en' } })
    const ownAudit = await one<Json>(`SELECT after FROM "AuditLog" WHERE action = 'product.techpack.make' AND after->>'generatedDocumentId' = $1`, [own.pdf.version.id])
    expect(ownAudit.after).toMatchObject({ partyId: brand })
    expect(ownAudit.after.sections).not.toContain('CONSTRUCTION')
    const tenantWide = await no('manager', 'POST', `${base()}/pdf`, { audience: 'INTERNAL' }, 400)
    expect(tenantWide.issues).toMatchObject([{ path: 'body/companyId', message: expect.stringMatching(/every company's/) }])
    const viewer = await no('viewer', 'POST', `${base()}/pdf`, { audience: 'INTERNAL', companyId: companyA }, 403)
    expect(viewer.message).toBe('Only the production manager or the owner makes a PDF.')
    const brandCopy = await ok('manager', 'POST', `${base()}/pdf`, { audience: 'BRAND', language: 'en', partyId: brand, companyId: companyA, sections: ['COVER', 'BOM', 'SIZE_SPEC'] }, 201)
    expect(brandCopy.pdf).toMatchObject({ label: '1.3', version: { version: 4, audience: 'BRAND' } })
    // An archived product: no new PDF (the PDFs made are kept).
    const [was] = await admin<{ status: string }>(`SELECT status::text AS status FROM "Style" WHERE id = $1`, [jacket2])
    await admin(`UPDATE "Style" SET status = 'ARCHIVED' WHERE id = $1`, [jacket2])
    try {
      const archived = await no('manager', 'POST', `/product/styles/${jacket2}/revisions/${jacket2Rev}/tech-pack/pdf`, { audience: 'INTERNAL', companyId: companyA }, 409)
      expect(archived.message).toBe('This product is archived. No new PDF is made of it.')
      expect(archived.issues[0].path).toBe('refusal/ARCHIVED')
    } finally {
      await admin(`UPDATE "Style" SET status = $2::"StyleStatus" WHERE id = $1`, [jacket2, was!.status])
    }
  })

  it('says a scanned page is the newest of a draft, and that a newer version exists once the revision changed', async () => {
    const first = await ok('sales', 'GET', `/product/tech-packs/scan/${encodeURIComponent(`https://factory.example/tech-pack/${firstCode}`)}`)
    expect(first.scan).toMatchObject({ state: 'DRAFT', printed: { version: 1, revision: 1, audience: 'SUBCONTRACTOR', styleCode: 'SEED-JKT-01' }, newer: null })
    // The draft changes (a BOM line's placement), and the workshop gets a new copy: the old page says so.
    await admin(`UPDATE "BomLine" SET placement = 'Body (changed)' WHERE "revisionId" = $1 AND seq = (SELECT min(seq) FROM "BomLine" WHERE "revisionId" = $1)`, [rev1])
    const second = await ok('manager', 'POST', `${base()}/pdf`, { audience: 'SUBCONTRACTOR', language: 'it', partyId: workshop, companyId: companyA }, 201)
    expect(second.pdf).toMatchObject({ label: '1.4', version: { version: 5 } })
    const scanned = await ok('sales', 'GET', `/product/tech-packs/scan/${firstCode.toLowerCase()}`)
    expect(scanned.scan).toMatchObject({ state: 'NEWER_VERSION', newer: { version: 5, revision: 1 } })
    expect(scanned.scan.words).toMatch(/version 5/)
    // An unknown code, or no code at all, is not found.
    await no('sales', 'GET', '/product/tech-packs/scan/0000000000', undefined, 404)
    await no('sales', 'GET', '/product/tech-packs/scan/not-a-code', undefined, 404)
  })

  it('lists every PDF of the style newest first — N.x, Superseded, Draft revision, parts — and what changed since each reader\'s newest (owr-s4-7s)', async () => {
    const before = await ok('viewer', 'GET', `/product/styles/${jacket}/tech-pack/pdfs`)
    expect(before.pdfs.map((pdf: Json) => [pdf.label, pdf.audience, pdf.language, pdf.superseded, pdf.draft])).toEqual([
      ['1.4', 'SUBCONTRACTOR', 'it', false, true],
      ['1.3', 'BRAND', 'en', false, true],
      ['1.2', 'BRAND', 'en', true, true],
      ['1.1', 'INTERNAL', 'en', false, true],
      ['1.0', 'SUBCONTRACTOR', 'it', true, true],
    ])
    expect(before.pdfs.find((pdf: Json) => pdf.label === '1.3').parts).toBe(3)
    expect(before.changes.map((entry: Json) => [entry.audience, entry.since, entry.count])).toEqual([
      ['SUBCONTRACTOR', '1.4', 0],
      ['BRAND', '1.3', 0],
      ['INTERNAL', '1.1', 0],
    ])
    // A logo row added after the PDFs: one change for every reader ("Logo added"); a PDF itself is never a change.
    await ok('manager', 'POST', `/product/styles/${jacket}/artwork`, {}, 201)
    const after = await ok('viewer', 'GET', `/product/styles/${jacket}/tech-pack/pdfs`)
    expect(after.changes.map((entry: Json) => [entry.audience, entry.count, entry.lines.map((line: Json) => line.text)])).toEqual([
      ['SUBCONTRACTOR', 1, ['Logo added']],
      ['BRAND', 1, ['Logo added']],
      ['INTERNAL', 1, ['Logo added']],
    ])
    // Never an amount in it.
    expect(JSON.stringify(after)).not.toMatch(/cost|price|€/i)
    // Who may not read the BOM reads no PDF list; brand B's style is not found.
    await no('sales', 'GET', `/product/styles/${jacket}/tech-pack/pdfs`, undefined, 403)
    await no('otherBrand', 'GET', `/product/styles/${jacket}/tech-pack/pdfs`, undefined, 404)
  })
})

// s2-lines-tabs (the brand wall, D7). Written, not run (the Owner's rule: the database tests at the end).
describe('BRAND WALL: a product of our range with a colour made for one customer', () => {
  it('the Customer copy never shows it to another customer or when it names nobody — not the colour, its picture, its material line or the release scope; its own customer and the factory see it', async () => {
    const trousers = (await one<{ id: string }>('SELECT id FROM "Style" WHERE "tenantId" = $1 AND code = $2', [T, 'SEED-TRS-01'])).id
    const revision = (await one<{ id: string }>('SELECT id FROM "StyleRevision" WHERE "styleId" = $1 AND revision = 1', [trousers])).id
    const [ours, theirs, line] = [newId(), newId(), newId()]
    for (const [id, code, name, party] of [[ours, 'OURS1', 'Our black', null], [theirs, 'ALPHA001', 'Alpha teal', brand]]) await admin(`INSERT INTO "Colourway" (id, "tenantId", "styleId", code, name, "brandPartyId") VALUES ($1, $2, $3, $4, $5, $6)`, [id, T, trousers, code, name, party])
    // The picture, the material line and the scope of that colour on the released revision (made here past its guards).
    await admin('SET session_replication_role = replica')
    try {
      await admin(`INSERT INTO "StyleImage" SELECT (jsonb_populate_record(i, jsonb_build_object('id', $1::text, 'styleId', $2::text, 'revisionId', NULL, 'colourwayId', $3::text, 'caption', 'Alpha teal front', 'isMain', true))).* FROM "StyleImage" i WHERE i."styleId" = $4 AND i.kind <> 'PAGE' LIMIT 1`, [newId(), trousers, theirs, jacket])
      await admin(
        `INSERT INTO "BomLine" SELECT (jsonb_populate_record(l, jsonb_build_object('id', $1::text, 'styleId', $2::text, 'revisionId', $3::text, 'seq', 990, 'colourwayId', $4::text, 'placement', 'Alpha teal panel', 'parentLineId', NULL, 'optionValueId', NULL, 'routingSeq', NULL, 'isMain', false, 'mtmScalePointId', NULL, 'mtmScaleFactor', NULL))).* FROM "BomLine" l WHERE l."revisionId" = $5 AND l.seq = 10`,
        [line, trousers, revision, theirs, rev1],
      )
      await admin(`UPDATE "StyleRevision" SET "releasedColourwayIds" = ARRAY[$2::uuid] WHERE id = $1`, [revision, theirs])
    } finally {
      await admin('SET session_replication_role = DEFAULT')
    }
    const at = `/product/styles/${trousers}/revisions/${revision}/tech-pack`
    const read = async (audience: string) => (await ok('manager', 'GET', `${at}?companyId=${companyA}&audience=${audience}&language=en`)).techPack
    const nobody = await read('BRAND')
    expect(JSON.stringify(nobody)).not.toMatch(/ALPHA001|Alpha teal/)
    expect(nobody.colourways.map((colour: Json) => colour.code)).toContain('OURS1')
    expect(nobody.revision.scopeColourways).toEqual(['—'])
    const factory = JSON.stringify(await read('INTERNAL'))
    for (const words of ['ALPHA001', 'Alpha teal front', 'Alpha teal panel']) expect(factory).toContain(words)
    const printed = async (partyId: string) => {
      const { pdf } = await ok('manager', 'POST', `${at}/pdf`, { audience: 'BRAND', language: 'en', partyId, companyId: companyA }, 201)
      return pdfFlatText((await call('manager', 'GET', `${at}/versions/${pdf.version.id}/pdf`)).rawPayload)
    }
    expect(await printed(otherCustomer)).not.toMatch(/ALPHA001|Alpha teal/)
    expect(await printed(brand)).toContain('ALPHA001')
  })
})
