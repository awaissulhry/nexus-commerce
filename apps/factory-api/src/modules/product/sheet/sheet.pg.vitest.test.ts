import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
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
import { renderSheet } from './pdf'
import { pictureFilesOf, portalSheetFor } from './sheet'
import { portalSizesFor } from '../portal-sizes/sizes'

/**
 * owr-s4-5 step 3 (S4; C4): the product sheet PDF on a throwaway PostgreSQL 17 database from the migrations (the runtime login:
 * row-level security is real), the core, pricing and two-brands seeds — SEED-JKT-01 (P1's own label, a DRAFT style priced by
 * P1's list) and the two-brands seed's SEED-JKT-B2 (Seed Brand Two's).
 *   - office: product.styles.view reads it (a PDF attachment "<Name>-product-sheet.pdf", the code and the revision on it, never a
 *     price); brand B's product is not found for a person of brand P1; a revision of another style is not found; no right → 403
 *   - portal: only a style the customer's catalogue offers today (the catalogue's own check, read as the route reads it in the
 *     tenant's scope): a DRAFT style and customer B for customer A's design are the route's 404; no code, no revision
 *   - the portal route is the customer portal's: an office session (403) or a partner context without a portal session (401)
 *   - owr-s4-18 (A12: the portal's "Download the sheet" now downloads this PDF at once): the customer's PDF itself holds no SO- / RQ-
 *     series, no office-only field (code, revision, a customer's name) and no price, cost or margin; another customer's design and
 *     a product its catalogue does not offer stay the same 404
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
    // The customer whose design it is reads Italian; then English, and their paper is in English for the same person of the office.
    expect(text).toContain(`${style!.code} · scheda prodotto`)
    for (const word of ['TIPO', 'FAMIGLIA', 'TAGLIE', 'MATERIALE', 'VERSIONE', 'Davanti', 'Dietro', 'nessun prezzo in questa pagina']) expect(text, word).toContain(word)
    expect(text).not.toContain('€')
    const speak = (language: string) => admin('UPDATE "Party" SET language = $2, version = version + 1 WHERE id = (SELECT "brandPartyId" FROM "Style" WHERE id = $1)', [jacket, language])
    await speak('en')
    try {
      const english = pdfFlatText((await get('viewer', `/product/styles/${jacket}/sheet.pdf`)).rawPayload)
      expect(english).toContain(`${style!.code} · product sheet`)
      for (const word of ['TYPE', 'FAMILY', 'SIZES', 'MATERIAL', 'VERSION', 'Front', 'Back', 'no price on this page']) expect(english, word).toContain(word)
    } finally {
      await speak('it')
    }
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
    expect(paper.rows.some((row) => row.label === 'Version')).toBe(false)
    expect(paperTexts(paper).join(' ')).not.toContain(read!.facts.code)
    expect(paperTexts(paper).join(' ')).not.toContain('€')
  })

  it("is the customer portal's route: an office session or a partner context without a portal session is refused", async () => {
    expect((await get('office', `/portal/catalogue/${jacket}/sheet.pdf`)).statusCode).toBe(403)
    expect((await get('partner', `/portal/catalogue/${jacket}/sheet.pdf`)).statusCode).toBe(401)
  })

  // owr-s4-18 (A12): the walls of the file the customer now downloads at once — read as the route reads it, painted as the route paints
  // it (no pictures: the walls are in the words), then read back from the PDF itself.
  it('the customer\'s PDF: no SO- / RQ- series, no code, no revision, no customer name, no price, cost or margin', async () => {
    const read = await portalRead(P1, jacket)
    expect(read).not.toBeNull()
    // the portal read never carries an office-only fact: no customer name (only "yours"), no revision numbers
    expect(read!.facts.customerName).toBe('yours')
    expect(read!.facts.released).toBeNull()
    expect(read!.facts.draft).toBeNull()
    const paper = sheetPaper(read!.facts, 'portal')
    const pdf = await renderSheet(paper, { front: null, back: null }, new Date())
    expect(pdf.subarray(0, 5).toString('latin1')).toBe('%PDF-')
    const parties = await admin<{ tradeName: string | null; legalName: string }>('SELECT "tradeName", "legalName" FROM "Party" WHERE id::text = ANY($1)', [[P1, P3, brands.second.partyId]])
    for (const text of [pdfFlatText(pdf), paperTexts(paper).join(' ')]) {
      expect(text).toContain('Your design')
      expect(text).not.toMatch(/\b(?:SO|RQ|INQ|QT)-\d/)
      expect(text).not.toContain(read!.facts.code)
      expect(text).not.toMatch(/\bVERSION\b|\bVersion \d/)
      for (const party of parties) for (const name of [party.tradeName, party.legalName]) if (name) expect(text, name).not.toContain(name)
      const words = text.replace(/no price on this page/gi, '')
      expect(words).not.toMatch(/€|\bEUR\b|price|cost|margin/i)
      expect(words).not.toMatch(/\d[.,]\d{2}\b/)
    }
  })

  it('brand B never reads brand A\'s design, and A never B\'s: the same 404 as a style that does not exist', async () => {
    await admin(`UPDATE "Style" SET status = 'ACTIVE', version = version + 1 WHERE id = $1 AND status <> 'ACTIVE'`, [brands.styleId])
    expect(await portalRead(P1, brands.styleId)).toBeNull()
    expect(await portalRead(brands.second.partyId, jacket)).toBeNull()
    expect(await portalRead(P3, jacket)).toBeNull()
  })
})

// owr-s4-20c — WALL FIX (the S4 lead): the portal door's Front / Back (the customer's PDF AND the portal Sizes read's `sheet`) were picked
// from EVERY picture of the style, with only the content wall — a priced picture, a body / measurement photo, a tech-pack PAGE, a picture of a
// colourway the catalogue does not offer or of a draft revision could print for the customer. Now only the pictures the customer's catalogue
// shows (sales/portal-ordering catalogue-pictures shownPictures, the ONE filter), then the sheet's Front / Back rule. The office door keeps
// every picture of the style. Written, not run (Owner rule: checks at the end).
describe('the portal door\'s pictures are the customer catalogue\'s own (owr-s4-20c wall fix)', () => {
  const store = idOf('files:account:r2')
  /** A picture file of the style (AVAILABLE, a JPEG), written past the files platform's triggers (test data). */
  async function plantFile(input: { kind?: string; category?: string | null; priced?: boolean } = {}): Promise<string> {
    const id = newId()
    const sha = createHash('sha256').update(id).digest('hex')
    await admin(`DO $$ BEGIN
      SET LOCAL session_replication_role = replica;
      INSERT INTO "StoredFile" (id, "tenantId", "companyId", "recordType", "recordId", kind, category, "originalName", "contentType", "sizeBytes", sha256, "storeAccountId", "storageKey", status, "availableAt", "thumbnailKey", "exifStrippedAt", priced, "createdAt", "updatedAt")
        VALUES ('${id}', '${tenant}', '${companyA}', 'Style', '${jacket}', '${input.kind ?? 'PHOTO'}', ${input.category ? `'${input.category}'` : 'NULL'}, 'Made-up picture.jpg', 'image/jpeg', 1000, '${sha}', '${store}',
          't/${tenant}/c/${companyA}/2026/${newId()}', 'AVAILABLE', now(), 't/${tenant}/c/${companyA}/2026/${newId()}', now(), ${input.priced ? 'true' : 'false'}, now(), now());
    END $$`)
    return id
  }
  /** A gallery picture of the jacket (written past the gallery's guard and its keys: test data — a colourway of another style stands for one the catalogue does not offer). */
  async function plantImage(input: { fileId: string; kind?: string; view?: 'FRONT' | 'BACK' | null; revisionId?: string | null; colourwayId?: string | null; seq?: number }): Promise<void> {
    await admin(`DO $$ BEGIN
      SET LOCAL session_replication_role = replica;
      INSERT INTO "StyleImage" (id, "tenantId", "styleId", "revisionId", "colourwayId", "fileId", kind, seq, "isMain", caption, version, view, "createdAt", "updatedAt")
        VALUES ('${newId()}', '${tenant}', '${jacket}', ${input.revisionId ? `'${input.revisionId}'` : 'NULL'}, ${input.colourwayId ? `'${input.colourwayId}'` : 'NULL'}, '${input.fileId}', '${input.kind ?? 'PHOTO'}', ${input.seq ?? 0}, false, NULL, 1, ${input.view ? `'${input.view}'` : 'NULL'}, now(), now());
    END $$`)
  }
  const dropImages = (fileId: string) => admin(`DO $$ BEGIN SET LOCAL session_replication_role = replica; DELETE FROM "StyleImage" WHERE "fileId" = '${fileId}'; END $$`)
  /** The portal Sizes read's `sheet` (its route's function, as the person in the tenant's scope). */
  const sizesSheet = async (partyId: string) =>
    (await database.withScope({ audience: 'office', tenantId: tenant, actorId: newId() }, (client) => portalSizesFor(client, { companyId: companyA, partyId, day: today, styleId: jacket, locale: 'en' })))?.answer.sheet ?? null
  /** The office door's Front / Back (its own read: every picture of the style). */
  const officePick = (revisionId: string | null) => database.withScope({ audience: 'office', tenantId: tenant, actorId: newId() }, (client) => pictureFilesOf(client, jacket, revisionId))

  it('a priced file, a body / measurement photo, a tech-pack PAGE, a colourway not offered, a draft revision: never the customer\'s Front / Back (PDF and Sizes read); the office still takes them', async () => {
    await admin(`UPDATE "Style" SET status = 'ACTIVE', version = version + 1 WHERE id = $1 AND status <> 'ACTIVE'`, [jacket])
    expect(await portalRead(P1, jacket)).not.toBeNull()
    // the jacket has no gallery picture in these seeds: ONE picture the customer's catalogue shows — the customer's Front
    expect(await admin('SELECT id FROM "StyleImage" WHERE "styleId" = $1', [jacket])).toEqual([])
    const good = await plantFile()
    await plantImage({ fileId: good, view: null, seq: 5 })
    const [draft] = await admin<{ id: string }>(`SELECT id FROM "StyleRevision" WHERE "styleId" = $1 AND status = 'DRAFT' ORDER BY revision DESC LIMIT 1`, [jacket])
    const [elsewhere] = await admin<{ id: string }>('SELECT id FROM "Colourway" WHERE "styleId" <> $1 LIMIT 1', [jacket])
    expect(draft, 'the jacket keeps a draft version').toBeDefined()
    expect(elsewhere, 'a colourway the jacket\'s catalogue row does not offer').toBeDefined()
    const cases: { label: string; file: Parameters<typeof plantFile>[0]; image: Omit<Parameters<typeof plantImage>[0], 'fileId'>; revision: string | null }[] = [
      { label: 'a priced file', file: { priced: true }, image: {}, revision: null },
      { label: 'a body photo', file: { category: 'BODY_PHOTO' }, image: {}, revision: null },
      { label: 'a measurement file', file: { category: 'MEASUREMENTS' }, image: {}, revision: null },
      { label: 'a tech-pack PAGE', file: {}, image: { kind: 'PAGE' }, revision: null },
      { label: 'a colourway not offered', file: {}, image: { colourwayId: elsewhere!.id }, revision: null },
      { label: 'a draft version', file: {}, image: { revisionId: draft!.id }, revision: draft!.id },
    ]
    try {
      for (const entry of cases) {
        // each one a perfect Front (the FRONT view, first in the gallery) — were it not walled off, the sheet's rule would take it
        const bad = await plantFile(entry.file)
        await plantImage({ fileId: bad, view: 'FRONT', seq: 0, ...entry.image })
        try {
          const pdf = (await portalRead(P1, jacket))!
          expect([pdf.front, pdf.back], entry.label).not.toContain(bad)
          expect(pdf.front, entry.label).toBe(good)
          const sheet = (await sizesSheet(P1))!
          expect([sheet.front, sheet.back], entry.label).not.toContain(bad)
          expect(sheet.front, entry.label).toBe(good)
          // the office door (product.styles.view, its own reader) keeps every picture of the style: it takes this one
          expect((await officePick(entry.revision)).front, entry.label).toBe(bad)
        } finally {
          await dropImages(bad)
        }
      }
      // brand A ↔ brand B unchanged: customer B reads nothing of A's design, and A nothing of B's
      expect(await portalRead(P3, jacket)).toBeNull()
      expect(await portalRead(brands.second.partyId, jacket)).toBeNull()
      expect(await sizesSheet(P3)).toBeNull()
      expect(await portalRead(P1, brands.styleId)).toBeNull()
    } finally {
      await dropImages(good)
    }
  })

  it('ONE filter: the portal door reads the catalogue\'s own (shownPictures), the office door none — no copy of the filter in the sheet', () => {
    const source = readFileSync(new URL('./sheet.ts', import.meta.url), 'utf8')
    expect(source).toContain("import { shownPictures } from '../../sales/portal-ordering/catalogue-pictures'")
    expect(source).toContain('const shown = new Set(((await shownPictures(db, input.partyId, [input.offered])).get(styleId) ?? []).map((picture) => picture.id))')
    expect(source).toContain("return sheetRead(db, styleId, revision?.id ?? null, 'portal', input.companyId, input.partyId, input.locale, shown)")
    for (const copy of ['priced: false', 'BODY_PHOTO', "kind: { in: ['SKETCH', 'PHOTO'] }"]) expect(source, copy).not.toContain(copy)
    // the office door passes no filter
    expect(source).toContain("return sheetRead(db, styleId, revision?.id ?? null, 'office', workCompany, null, person)")
  })
})
