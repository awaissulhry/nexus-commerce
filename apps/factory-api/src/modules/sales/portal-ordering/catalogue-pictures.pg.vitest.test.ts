import { createHash, randomBytes } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { FastifyInstance } from 'fastify'
import type { Redis } from 'ioredis'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { openFactoryDatabase, RUNTIME_LOGIN, type FactoryClient, type FactoryDatabase } from '@nexus/factory-db'
import { migratedDatabase, type MigratedDatabase } from '@nexus/factory-db/testing'
import { newId } from '@nexus/factory-domain/core/ids'
import type { Grant } from '@nexus/factory-domain/core/permissions'
import { businessDate } from '@nexus/factory-domain/core/time'
// The factory-db seeds are no package export: a test reads them where they live.
import { seed as seedCore } from '../../../../../../packages/factory-db/seed/_core'
import { seed as seedPricing } from '../../../../../../packages/factory-db/seed/pricing'
import { seedUuid } from '../../../../../../packages/factory-db/src/seeding'
import { localFileStore } from '../../../adapters/local-files/local'
import { buildApp } from '../../../core/app'
import { callerFor } from '../../../core/command'
import { testAuthenticator, type SessionContext } from '../../../core/context'
import { LOCAL_COOKIE_SECRET } from '../../../env'
import { createFilesRuntime, processFiles, useFiles } from '../../../platform/files/service'
import { smallKeyOf } from '../../../platform/files/thumbs/small'
import { createGateway } from '../../../platform/gateway/gateway'
import { useGateway } from '../../../platform/gateway/service'
import { testRedis, type TestRedis } from '../../../platform/outbox/testing'
import { createSecretsService } from '../../../platform/secrets/envelope'
import { localKeyProvider } from '../../../platform/secrets/local'
import { readCatalogue } from './catalogue'
import { cardExtrasOf, cardFieldsOf, cataloguePictureFiles, designPicturesOf, pictureAddresses, shownPictures, sideOf } from './catalogue-pictures'

/**
 * owb-pd-lm18s on the local stack: the catalogue's added read fields (each card's `picture`, `colours[].hex`, `orders`; the style's
 * Design `pictures`) and the picture bytes, read as the routes read them (the tenant's scope, as the portal person; a portal session
 * is the portal's sign-in, so the route itself is checked only for its refusal). Customer A is P1: SEED-JKT-02 is its own label
 * ("Your designs"); SEED-JKT-01 is made ACTIVE and the open range here (the factory's range: P1 and customer B, P3, both buy it; P1
 * has SEED-SO-0001 with it). The brand wall: B never gets a picture or an order count of A's, a range picture is fine, and a
 * picture whose content is A's (its file on A's design) never reaches B even when it hangs on a range style. Every name is made up.
 * Run with `node scripts/factory/run-pg-tests.mjs portal-ordering/catalogue-pictures`.
 */

type Json = Record<string, any>

const NS = 'owb-pd-lm18s-pictures'
const idOf = (key: string): string => seedUuid(NS, key)
const tenant = idOf('tenant')
const companyA = idOf('company:A')
const P1 = idOf('party:P1')
const P3 = idOf('party:P3')
const jkt01 = idOf('product:style:JKT-01')
const blk01 = idOf('product:colourway:JKT-01:BLK')
const store = idOf('files:account:r2')
const user = newId()
const today = businessDate(new Date())

const grant = (permissions: Grant['permissions']): Grant => ({ permissions, companies: 'all', sites: 'all', parties: 'all' })
const SESSIONS: Record<string, SessionContext> = {
  // A partner context without a portal session (the portal's sign-in makes one): the route's portal reader refuses it.
  partner: { audience: 'partner', tenantId: tenant, actorId: newId(), partyId: P1, grants: [grant(['portal.catalogue.view'])] },
}

let db: MigratedDatabase
let database: FactoryDatabase
let app: FastifyInstance
let redis: TestRedis
let connection: Redis
let localRoot: string
let jkt02: string

const admin = async <T = Json>(sql: string, values: unknown[] = []): Promise<T[]> => (await db.admin.query(sql, values)).rows as T[]
/** A read in the tenant's scope, as the routes read (the portal's inTenant reads as the person in the tenant's scope). */
const inTenant = <T>(work: (client: FactoryClient) => Promise<T>): Promise<T> => database.withScope({ audience: 'office', tenantId: tenant, actorId: user }, work)
/** The catalogue of a customer and its cards' added fields, as GET /portal/catalogue reads them. */
async function cardsOf(partyId: string): Promise<Map<string, ReturnType<typeof cardFieldsOf> & { hexes: (string | null)[] }>> {
  return inTenant(async (client) => {
    const catalogue = await readCatalogue(client, { companyId: companyA, partyId, day: today })
    const styles = [...catalogue.styles.values()]
    // owr-s2-fl3: a reader without the draft right (the drafts a draft keeper counts: portal-sizes owr-s2-fl3, ./owr-s2-fl3).
    const extras = await cardExtrasOf(client, { companyId: companyA, partyId, styles, drafts: false })
    return new Map(styles.map((style) => {
      const fields = cardFieldsOf(style, extras)
      return [style.id, { ...fields, hexes: style.colourways.filter((colourway) => colourway.available).map((colourway) => fields.hexOf(colourway.id)) }] as const
    }))
  })
}

/** A picture file of a record (AVAILABLE; its stripped copy when `stripped`), written past the files platform's triggers (test data). */
async function plantFile(input: { recordId: string; kind?: string; category?: string | null; priced?: boolean; stripped?: boolean }): Promise<{ id: string; thumbnailKey: string | null }> {
  const id = newId()
  const thumbnailKey = input.stripped === false ? null : `t/${tenant}/c/${companyA}/2026/${newId()}`
  const sha = createHash('sha256').update(id).digest('hex')
  await admin(`DO $$ BEGIN
    SET LOCAL session_replication_role = replica;
    INSERT INTO "StoredFile" (id, "tenantId", "companyId", "recordType", "recordId", kind, category, "originalName", "contentType", "sizeBytes", sha256, "storeAccountId", "storageKey", status, "availableAt", "thumbnailKey", "exifStrippedAt", priced, "createdAt", "updatedAt")
      VALUES ('${id}', '${tenant}', '${companyA}', 'Style', '${input.recordId}', '${input.kind ?? 'PHOTO'}', ${input.category ? `'${input.category}'` : 'NULL'}, 'Made-up picture.jpg', 'image/jpeg', 1000, '${sha}', '${store}',
        't/${tenant}/c/${companyA}/2026/${newId()}', 'AVAILABLE', now(), ${thumbnailKey ? `'${thumbnailKey}', now()` : 'NULL, NULL'}, ${input.priced ? 'true' : 'false'}, now(), now());
  END $$`)
  return { id, thumbnailKey }
}

/** A gallery picture of a style (written past the gallery's guard: test data). */
async function plantImage(input: { styleId: string; fileId: string; kind?: string; isMain?: boolean; colourwayId?: string | null; caption?: string | null; seq?: number }): Promise<void> {
  await admin(`DO $$ BEGIN
    SET LOCAL session_replication_role = replica;
    INSERT INTO "StyleImage" (id, "tenantId", "styleId", "colourwayId", "fileId", kind, seq, "isMain", caption, version, "createdAt", "updatedAt")
      VALUES ('${newId()}', '${tenant}', '${input.styleId}', ${input.colourwayId ? `'${input.colourwayId}'` : 'NULL'}, '${input.fileId}', '${input.kind ?? 'PHOTO'}', ${input.seq ?? 0}, ${input.isMain ? 'true' : 'false'}, ${input.caption ? `'${input.caption}'` : 'NULL'}, 1, now(), now());
  END $$`)
}

let range: { id: string; thumbnailKey: string | null }
let design: { id: string; thumbnailKey: string | null }
let back: { id: string; thumbnailKey: string | null }

beforeAll(async () => {
  db = await migratedDatabase('pd_lm18s_pictures') // at most 20 characters (testing/database migratedDatabase)
  database = await openFactoryDatabase({ connectionString: db.url(RUNTIME_LOGIN), pool: { max: 8 } })
  await seedCore({ db: database, namespace: NS })
  await seedPricing({ db: database, namespace: NS })
  jkt02 = (await admin<{ id: string }>(`SELECT id FROM "Style" WHERE "tenantId" = $1 AND code = 'SEED-JKT-02'`, [tenant]))[0]!.id
  // SEED-JKT-01 becomes the factory's open range, sold (the office's own writes, past their guards: test data).
  await admin(`DO $$ BEGIN
    SET LOCAL session_replication_role = replica;
    UPDATE "Style" SET status = 'ACTIVE', "brandPartyId" = NULL WHERE id = '${jkt01}';
  END $$`)
  // The range's picture: its black colourway's own (no main picture). A's design: its main picture (a front flat), a back flat,
  // and three that never leave: a priced file, a tech-pack PAGE, a measurement file.
  range = await plantFile({ recordId: jkt01 })
  await plantImage({ styleId: jkt01, fileId: range.id, colourwayId: blk01, kind: 'PHOTO', seq: 1 })
  design = await plantFile({ recordId: jkt02 })
  await plantImage({ styleId: jkt02, fileId: design.id, kind: 'SKETCH', isMain: true, caption: 'Front view', seq: 0 })
  back = await plantFile({ recordId: jkt02 })
  await plantImage({ styleId: jkt02, fileId: back.id, kind: 'SKETCH', caption: 'Retro', seq: 1 })
  await plantImage({ styleId: jkt02, fileId: (await plantFile({ recordId: jkt02, priced: true })).id, kind: 'PHOTO', seq: 2 })
  await plantImage({ styleId: jkt02, fileId: (await plantFile({ recordId: jkt02 })).id, kind: 'PAGE', seq: 3 })
  await plantImage({ styleId: jkt02, fileId: (await plantFile({ recordId: jkt02, category: 'MEASUREMENTS' })).id, kind: 'PHOTO', seq: 4 })
  // The files runtime, so the two addresses are presigned (the local store; the gateway on the local Redis).
  redis = testRedis()
  connection = redis.connect()
  localRoot = mkdtempSync(join(tmpdir(), 'factory-catalogue-pictures-test-'))
  const secrets = createSecretsService({ providers: [localKeyProvider({ masterKey: randomBytes(32), environment: 'test' })] })
  const gateway = createGateway({ environment: 'test', redis: connection, prefix: redis.prefix, secrets, sleep: async () => {}, log: { info() {}, warn() {}, error() {} } })
  useGateway(gateway)
  useFiles(createFilesRuntime({ gateway, local: localFileStore({ root: localRoot, environment: 'test' }) }))
  app = await buildApp(
    { environment: 'test', cookieSecret: LOCAL_COOKIE_SECRET },
    { database, routesRoot: fileURLToPath(new URL('../../..', import.meta.url)), authenticate: testAuthenticator((request) => SESSIONS[String(request.headers['x-test-session'])] ?? null) },
  )
}, 600_000)

afterAll(async () => {
  useFiles(undefined)
  useGateway(undefined)
  await app?.close()
  await redis?.cleanup()
  await database?.close()
  await db?.close()
  if (localRoot) rmSync(localRoot, { recursive: true, force: true })
}, 60_000)

describe('the pure parts', () => {
  it("a flat's side from its caption: front, back, else none", () => {
    expect(sideOf('Front view')).toBe('FRONT')
    expect(sideOf('Fronte')).toBe('FRONT')
    expect(sideOf('Retro')).toBe('BACK')
    expect(sideOf('Back, open')).toBe('BACK')
    expect(sideOf('Detail of the collar')).toBeNull()
    expect(sideOf(null)).toBeNull()
  })
})

describe("the catalogue's cards: picture, colours' hex, own orders (owb-pd-lm18s)", () => {
  it("customer A: its own design's main picture, the range's colourway picture, the colour library's hex, its own orders", async () => {
    const cards = await cardsOf(P1)
    expect(cards.get(jkt02)?.picture).toEqual({ fileId: design.id, small: true })
    // No main picture on the range style: its first offered colourway's own picture.
    expect(cards.get(jkt01)?.picture).toEqual({ fileId: range.id, small: true })
    expect(cards.get(jkt01)?.hexes).toContain('#1A1A1A')
    const [mine] = await admin<{ n: number }>(
      `SELECT count(DISTINCT l."orderId")::int AS n FROM "SalesOrderLine" l JOIN "SalesOrder" o ON o.id = l."orderId" WHERE l."styleId" = $1 AND l."partyId" = $2 AND l."companyId" = $3 AND l.kind <> 'FEE' AND o.status <> 'CANCELLED'`,
      [jkt01, P1, companyA],
    )
    expect(mine!.n).toBeGreaterThan(0)
    expect(cards.get(jkt01)?.orders).toBe(mine!.n)
  })

  it("the brand wall: customer B gets the range's picture, never A's design, picture or order count", async () => {
    const cards = await cardsOf(P3)
    expect(cards.has(jkt02)).toBe(false)
    expect(cards.get(jkt01)).toMatchObject({ picture: { fileId: range.id, small: true }, orders: 0 })
    // The bytes route's read: A's design is absent, the range's picture is fine.
    const files = await inTenant((client) => cataloguePictureFiles(client, { companyId: companyA, partyId: P3, day: today, styleIds: [jkt01, jkt02] }))
    expect([...files.keys()]).toEqual([jkt01])
    expect(files.get(jkt01)?.id).toBe(range.id)
  })

  it("the content wall: a picture whose file is A's design never reaches B, even hung on a range style; A still sees it", async () => {
    const leak = await plantFile({ recordId: jkt02 })
    await plantImage({ styleId: jkt01, fileId: leak.id, kind: 'PHOTO', isMain: true, seq: 0 })
    expect((await cardsOf(P1)).get(jkt01)?.picture).toEqual({ fileId: leak.id, small: true })
    expect((await cardsOf(P3)).get(jkt01)?.picture).toEqual({ fileId: range.id, small: true })
    const files = await inTenant((client) => cataloguePictureFiles(client, { companyId: companyA, partyId: P3, day: today, styleIds: [jkt01] }))
    expect(files.get(jkt01)?.id).toBe(range.id)
  })
})

describe("the Design sheet's pictures and their two addresses (owb-pd-lm18s)", () => {
  it('shows the flats and photos with a stripped copy, main first, with their side; never a priced, PAGE or measurement file', async () => {
    const pictures = await inTenant(async (client) => {
      const catalogue = await readCatalogue(client, { companyId: companyA, partyId: P1, day: today, styleIds: [jkt02] })
      return designPicturesOf((await shownPictures(client, P1, [...catalogue.styles.values()])).get(jkt02) ?? [])
    })
    expect(pictures.map((picture) => [picture.id, picture.side])).toEqual([
      [design.id, 'FRONT'],
      [back.id, 'BACK'],
    ])
  })

  it("presigns the stripped copy (url) and the small preview (smallUrl), each serving its own bytes, never the original's", async () => {
    const stripped = Buffer.from('made-up stripped copy bytes')
    const small = Buffer.from('made-up small preview bytes')
    const caller = callerFor(database, { audience: 'office', tenantId: tenant, actorId: newId(), grants: [], requestId: newId() })
    const sha = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex')
    await processFiles().storage.put(caller, store, { key: design.thumbnailKey!, contentType: 'image/jpeg', body: stripped, sha256: sha(stripped) })
    await processFiles().storage.put(caller, store, { key: smallKeyOf(design.thumbnailKey!), contentType: 'image/jpeg', body: small, sha256: sha(small) })
    const [file] = await admin<{ id: string; contentType: string; originalName: string; storeAccountId: string; thumbnailKey: string }>(
      `SELECT id, "contentType", "originalName", "storeAccountId", "thumbnailKey" FROM "StoredFile" WHERE id = $1`,
      [design.id],
    )
    const address = (await pictureAddresses(caller, [file!])).get(design.id)!
    expect(address).toEqual({ url: expect.any(String), smallUrl: expect.any(String), expiresAt: expect.any(String) })
    const [big, little] = [await app.inject({ method: 'GET', url: address.url }), await app.inject({ method: 'GET', url: address.smallUrl })]
    expect(big.statusCode).toBe(200)
    expect(big.rawPayload.equals(stripped)).toBe(true)
    expect(little.statusCode).toBe(200)
    expect(little.rawPayload.equals(small)).toBe(true)
    // A file without its stripped copy has no address at all.
    const raw = await plantFile({ recordId: jkt02, stripped: false })
    const [rawFile] = await admin<{ id: string; contentType: string; originalName: string; storeAccountId: string; thumbnailKey: string | null }>(`SELECT id, "contentType", "originalName", "storeAccountId", "thumbnailKey" FROM "StoredFile" WHERE id = $1`, [raw.id])
    expect((await pictureAddresses(caller, [rawFile!])).size).toBe(0)
  })
})

describe('GET /portal/catalogue/pictures', () => {
  it("is the customer portal's route: a partner context without a portal session is refused", async () => {
    const answer = await app.inject({ method: 'GET', url: `/portal/catalogue/pictures?styleIds=${jkt01}`, headers: { 'x-test-session': 'partner' } })
    expect(answer.statusCode, answer.body).toBe(401)
  })
})
