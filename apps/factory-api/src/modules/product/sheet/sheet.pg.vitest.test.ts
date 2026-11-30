import { fileURLToPath } from 'node:url'
import type { FastifyInstance } from 'fastify'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { openFactoryDatabase, RUNTIME_LOGIN, type FactoryDatabase } from '@nexus/factory-db'
import { migratedDatabase, type MigratedDatabase } from '@nexus/factory-db/testing'
import { newId } from '@nexus/factory-domain/core/ids'
import type { Grant, Permission, ScopeSet } from '@nexus/factory-domain/core/permissions'
import { businessDate } from '@nexus/factory-domain/core/time'
import { paperTexts, sheetPaper } from '@nexus/factory-domain/product/sheet/paper'
// The factory-db seeds are no package export: a test reads them where they live.
import { seed as seedCore } from '../../../../../../packages/factory-db/seed/_core'
import { seed as seedPricing } from '../../../../../../packages/factory-db/seed/pricing'
import { seed as seedTwoBrands, type TwoBrandsSeed } from '../../../../../../packages/factory-db/seed/two-brands'
import { seedUuid } from '../../../../../../packages/factory-db/src/seeding'
import { buildApp } from '../../../core/app'
import { testAuthenticator, type SessionContext } from '../../../core/context'
import { LOCAL_COOKIE_SECRET } from '../../../env'
import { pdfFlatText } from '../../../platform/documents/testing/pdf-text'
import { portalSheetFor } from './sheet'

/**
 * owr-s4-5 step 3 (S4; C4): the product sheet PDF on a throwaway PostgreSQL 17 database from the migrations (the runtime login:
 * row-level security is real), the core, pricing and two-brands seeds — SEED-JKT-01 (P1's own label, a DRAFT style priced by
 * P1's list) and the two-brands seed's SEED-JKT-B2 (Seed Brand Two's).
 *   - office: product.styles.view reads it (a PDF attachment "<Name>-product-sheet.pdf", the code and the revision on it, never a
 *     price); brand B's product is not found for a person of brand P1; a revision of another style is not found; no right → 403
 *   - portal: only a style the customer's catalogue offers today (the catalogue's own check, read as the route reads it in the
 *     tenant's scope): a DRAFT style and customer B for customer A's design are the route's 404; no code, no revision
 *   - the portal route is the customer portal's: an office session (403) or a partner context without a portal session (401)
 * Every name is made up. Written, not run (Owner rule: checks at the end).
 */

type Json = Record<string, any>

const NS = 'owr-s4-5-sheet'
const idOf = (key: string): string => seedUuid(NS, key)
const tenant = idOf('tenant')
const companyA = idOf('company:A')
const P1 = idOf('party:P1')
const P3 = idOf('party:P3')
const jacket = idOf('product:style:JKT-01')
const today = businessDate(new Date())

const grant = (permissions: readonly Permission[], parties: ScopeSet = 'all'): Grant => ({ permissions: [...permissions], companies: 'all', sites: 'all', parties })
const SESSIONS: Record<string, () => SessionContext> = {
  viewer: () => ({ audience: 'office', tenantId: tenant, actorId: newId(), companyId: companyA, grants: [grant(['product.styles.view'])] }),
  // An office person limited to brand P1: Seed Brand Two's product is not found.
  brandOne: () => ({ audience: 'office', tenantId: tenant, actorId: newId(), grants: [grant(['product.styles.view'], [P1])] }),
  noView: () => ({ audience: 'office', tenantId: tenant, actorId: newId(), grants: [grant(['orders.view'] as Permission[])] }),
  office: () => ({ audience: 'office', tenantId: tenant, actorId: newId(), grants: [grant(['product.styles.view', 'portal.catalogue.view'] as Permission[])] }),
  // A partner context without a portal session (the portal's sign-in makes one): the route's portal reader refuses it.
  partner: () => ({ audience: 'partner', tenantId: tenant, actorId: newId(), partyId: P1, grants: [grant(['portal.catalogue.view'] as Permission[])] }),
}

let db: MigratedDatabase
let database: FactoryDatabase
let app: FastifyInstance
let brands: TwoBrandsSeed

const admin = async <T = Json>(sql: string, values: unknown[] = []): Promise<T[]> => (await db.admin.query(sql, values)).rows as T[]
const get = (session: string, url: string) => app.inject({ method: 'GET', url, headers: { 'x-test-session': session } })
/** The portal's facts of a style for a customer, read as the route reads them (the tenant's scope, as the person). */
const portalRead = (partyId: string, styleId: string) =>
  database.withScope({ audience: 'office', tenantId: tenant, actorId: newId() }, (client) => portalSheetFor(client, { companyId: companyA, partyId, day: today, styleId }))

beforeAll(async () => {
  db = await migratedDatabase('owr_s4_5_sheet') // at most 20 characters
  database = await openFactoryDatabase({ connectionString: db.url(RUNTIME_LOGIN), pool: { max: 8 } })
  await seedCore({ db: database, namespace: NS })
  await seedPricing({ db: database, namespace: NS })
  brands = await seedTwoBrands({ db: database, namespace: NS })
  app = await buildApp(
    { environment: 'test', cookieSecret: LOCAL_COOKIE_SECRET },
    { database, routesRoot: fileURLToPath(new URL('../../..', import.meta.url)), authenticate: testAuthenticator((request) => SESSIONS[String(request.headers['x-test-session'])]?.() ?? null) },
  )
}, 600_000)

afterAll(async () => {
  await app?.close()
  await database?.close()
  await db?.close()
}, 60_000)

describe('GET /product/styles/:styleId/sheet.pdf (office)', () => {
  it('a PDF attachment "<Name>-product-sheet.pdf" with the code and the revision, never a price', async () => {
    const [style] = await admin<{ code: string; name: string }>('SELECT code, name FROM "Style" WHERE id = $1', [jacket])
    const response = await get('viewer', `/product/styles/${jacket}/sheet.pdf`)
    expect(response.statusCode, response.body).toBe(200)
    expect(response.headers['content-type']).toContain('application/pdf')
    expect(String(response.headers['content-disposition'])).toMatch(/^attachment; filename="[A-Za-z0-9-]+-product-sheet\.pdf"/)
    expect(response.headers['cache-control']).toBe('no-store')
    const pdf = response.rawPayload
    expect(pdf.subarray(0, 5).toString('latin1')).toBe('%PDF-')
    const text = pdfFlatText(pdf)
    expect(text).toContain(`${style!.code} · product sheet`)
    for (const word of ['TYPE', 'FAMILY', 'SIZES', 'MATERIAL', 'REVISION', 'Front', 'Back', 'no price on this page']) expect(text, word).toContain(word)
    expect(text).not.toContain('€')
  })

  it('a revision of another style, an unknown style and brand B\'s product (for brand P1) are not found; no right → 403', async () => {
    const [other] = await admin<{ id: string }>('SELECT id FROM "StyleRevision" WHERE "styleId" <> $1 LIMIT 1', [jacket])
    expect((await get('viewer', `/product/styles/${jacket}/sheet.pdf?revisionId=${other!.id}`)).statusCode).toBe(404)
    expect((await get('viewer', `/product/styles/${newId()}/sheet.pdf`)).statusCode).toBe(404)
    expect((await get('brandOne', `/product/styles/${brands.styleId}/sheet.pdf`)).statusCode).toBe(404)
    expect((await get('noView', `/product/styles/${jacket}/sheet.pdf`)).statusCode).toBe(403)
  })
})

describe('GET /portal/catalogue/:styleId/sheet.pdf (portalSheetFor)', () => {
  it('nothing for a style the catalogue does not offer: a DRAFT style, and customer B for customer A\'s design (brand wall)', async () => {
    expect(await portalRead(P1, jacket)).toBeNull()
    await admin(`UPDATE "Style" SET status = 'ACTIVE', version = version + 1 WHERE id = $1`, [jacket])
    expect(await portalRead(P3, jacket)).toBeNull()
    expect(await portalRead(P3, newId())).toBeNull()
  })

  it('the customer\'s own design: "Your design", no code, no revision, no price', async () => {
    const read = await portalRead(P1, jacket)
    expect(read).not.toBeNull()
    const paper = sheetPaper(read!.facts, 'portal')
    expect(paper.subtitle).toBe('Product sheet')
    expect(paper.rows.find((row) => row.label === 'Family')?.value).toBe('Your design')
    expect(paper.rows.some((row) => row.label === 'Revision')).toBe(false)
    expect(paperTexts(paper).join(' ')).not.toContain(read!.facts.code)
    expect(paperTexts(paper).join(' ')).not.toContain('€')
  })

  it("is the customer portal's route: an office session or a partner context without a portal session is refused", async () => {
    expect((await get('office', `/portal/catalogue/${jacket}/sheet.pdf`)).statusCode).toBe(403)
    expect((await get('partner', `/portal/catalogue/${jacket}/sheet.pdf`)).statusCode).toBe(401)
  })
})
