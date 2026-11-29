import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { seed as seedAndon, type AndonSeed } from '../seed/andon'
import { seed as seedFiles } from '../seed/files'
import { seed as seedPortalAuth, type PortalAuthSeed } from '../seed/portal-auth'
import { openFactoryDatabase, type FactoryClient, type FactoryDatabase, type FactoryScope } from './client'
import { RUNTIME_LOGIN } from './roles'
import { seedFile } from './seed-files'
import { seedUuid } from './seeding'
import { migratedDatabase, type MigratedDatabase } from './testing/database'
import { seedOwrChatRest, type OwrChatRestFixture } from './testing/owr-chat-rest'

/**
 * owr-b-1 DB-A a.6 (lane owr- "the order workflow, the rest", BASE schema wave 1; build/briefs/owr-b-1-dba.md a.3, a.5): the rules
 * of …_owr_chat_rest_guards for the rest of the wave, on a database built from the migrations and seeded (seed/owr-chat-rest.ts,
 * testing/owr-chat-rest.ts), through the real login and the scoped client:
 *   - StyleArtwork         its words, place, size and colour reference; at most 12 rows in per product (put back counts);
 *                          taken out with when and who (an office person), put back; the product and creation never change;
 *                          the file one of the product; never removed; the floor and the portal read none;
 *   - CustomerFileAsk      an order of its own customer, asked by an active person of it; open at version 1; a portal session
 *                          withdraws (once) and changes nothing else, never reads who answered; the office answers once, by an
 *                          office person, with an available file of the order shared with its customer; never answered once
 *                          withdrawn; never removed;
 *   - StyleImage.view      a mark like the main mark: it changes on a picture of a released revision, where the caption does not;
 *   - OrderStructure route a ready-made route exactly with TEMPLATE, an open one of its company or of the whole factory; the
 *                          default PRODUCT; OrderStructureStep only on an OWN route, its place and minutes, removed with its route;
 *   - ProductTypeProfile   the rough standard cost 0 or more (the CHECK); small parts off by default (the seed's Molded part on);
 *   - FloorSuggestionSeen  once per suggestion, by an active office person, not in the future, of the suggestion's site;
 *                          append-only; the floor reads none;
 *   - HelpCall customer ask  never on a new call, never by the floor, both or neither, once, only while the call is open, after it
 *                          was sent, by an active office person.
 * The refusals are check_violation (23514; a frozen row's restrict_violation), a key's unique_violation, a reference's foreign key
 * violation, a grant's "permission denied". Every name is made up.
 */

const NS = 'owr-b1-rest'
const DENIED = /permission denied/
const UNIQUE = /Unique constraint|duplicate key|unique/i
const FOREIGN = /foreign key|_fkey/i
const APPEND_ONLY = (table: string): RegExp => new RegExp(`append-only: (UPDATE|DELETE|TRUNCATE) on "${table}" is refused`)
const AT = new Date('2026-11-14T11:00:00.000Z')

let db: MigratedDatabase
let factory: FactoryDatabase
let fx: OwrChatRestFixture
let portal: PortalAuthSeed
let andon: AndonSeed

const key = (name: string): string => seedUuid(NS, name)
const A = {
  P1: key('party:P1'),
  P3: key('party:P3'),
  companyA: key('company:A'),
  companyB: key('company:B'),
  siteA1: key('site:A1'),
  siteB1: key('site:B1'),
  memberId: key('user:member'),
  /** The product seed's molded knee slider (product.ts lastId('product:style:KS-01')) and its ready-made routes. */
  slider: `ffffffff${key('product:style:KS-01').slice(8)}`,
  moldedTemplate: `ffffffff${key('product:route-template:molded').slice(8)}`,
  moldedType: `ffffffff${key('product:type:molded').slice(8)}`,
  hoodieType: `ffffffff${key('product:type:hoodie').slice(8)}`,
  sharedFile: key('owr-rest:file:size-chart:shared'),
  officeOnlyFile: key('owr-rest:file:size-chart:office'),
}
const office = (): FactoryScope => ({ audience: 'office', tenantId: fx.tenantId, actorId: fx.ownerId })
const partner = (partyId = A.P1, actorId = fx.buyerId): FactoryScope => ({ audience: 'partner', tenantId: fx.tenantId, actorId, partyId })
const floor = (siteId = A.siteA1): FactoryScope => ({ audience: 'floor', tenantId: fx.tenantId, actorId: randomUUID(), siteId })
const as = <T>(scope: FactoryScope, work: (client: FactoryClient) => Promise<T>): Promise<T> => factory.withScope(scope, work)
const run = (scope: FactoryScope, text: string, ...values: unknown[]) => as(scope, (client) => client.$executeRawUnsafe(text, ...values))
const sql = (scope: FactoryScope, text: string, ...values: unknown[]) => as(scope, (client) => client.$queryRawUnsafe<Record<string, unknown>[]>(text, ...values))
const admin = async (text: string, values: unknown[] = []) => (await db.admin.query(text, values)).rows as Record<string, unknown>[]
const insert = (scope: FactoryScope, table: string, row: Record<string, unknown>) => {
  const columns = Object.keys(row).map((column) => `"${column}"`).join(', ')
  return run(scope, `INSERT INTO "${table}" (${columns}) SELECT ${columns} FROM jsonb_populate_record(NULL::"${table}", $1::jsonb)`, JSON.stringify(row))
}
const refusalOf = (work: Promise<unknown>): Promise<string | null> => work.then(() => null, (error: Error) => error.message)

beforeAll(async () => {
  db = await migratedDatabase('owrb1rest')
  factory = await openFactoryDatabase({ connectionString: db.url(RUNTIME_LOGIN), pool: { max: 4 } })
  portal = await seedPortalAuth({ db: factory, namespace: NS })
  andon = await seedAndon({ db: factory, namespace: NS })
  fx = await seedOwrChatRest({ db: factory, namespace: NS })
  await seedFiles({ db: factory, namespace: NS })
  // Two files of SEED-SO-0001: the size chart shared with P1 (the answer), and an office-only copy (never an answer).
  const file = (id: string, shared: boolean) =>
    seedFile(fx.tenantId, {
      id,
      companyId: A.companyA,
      recordType: 'SalesOrder',
      recordId: fx.salesOrderId,
      partyId: shared ? A.P1 : null,
      kind: 'DOCUMENT',
      originalName: shared ? 'Seed size chart.pdf' : 'Seed size chart (office).pdf',
      contentType: 'application/pdf',
      sizeBytes: 2048,
      storageKey: `t/${fx.tenantId}/c/${A.companyA}/2026/${key(`owr-rest:file:key:${shared ? 'shared' : 'office'}`)}`,
      visibility: shared ? ['OFFICE', 'PARTNER'] : ['OFFICE'],
      status: 'AVAILABLE',
      availableAt: AT,
      storeAccountId: key('files:account:r2'),
      createdAt: AT,
      updatedAt: AT,
      createdById: fx.ownerId,
    })
  await as(office(), (client) => client.storedFile.createMany({ data: [file(A.sharedFile, true), file(A.officeOnlyFile, false)], skipDuplicates: true }))
}, 1_500_000)

afterAll(async () => {
  await factory?.close()
  await db?.close()
}, 60_000)

describe('StyleArtwork: the logos and artwork of a product (owr-b-1 a.3)', () => {
  const artwork = (extra: Record<string, unknown> = {}): Record<string, unknown> => ({ id: randomUUID(), styleId: A.slider, seq: 0, name: 'Seed logo', ...extra })

  it('says what, where, how big and its colour reference in the design\'s shapes; a row with no place or size is a gap, not refused', async () => {
    expect(await refusalOf(insert(office(), 'StyleArtwork', artwork({ name: ' Logo' })))).toMatch(/1 to 60 characters/)
    expect(await refusalOf(insert(office(), 'StyleArtwork', artwork({ name: 'x'.repeat(61) })))).toMatch(/1 to 60 characters/)
    for (const place of ['Chest', 'chest-left', 'c'.repeat(21), '']) expect(await refusalOf(insert(office(), 'StyleArtwork', artwork({ place })))).toMatch(/place key of the garment/)
    expect(await refusalOf(insert(office(), 'StyleArtwork', artwork({ widthMm: 0 })))).toMatch(/1 to 2000 millimetres/)
    expect(await refusalOf(insert(office(), 'StyleArtwork', artwork({ heightMm: 2001 })))).toMatch(/1 to 2000 millimetres/)
    expect(await refusalOf(insert(office(), 'StyleArtwork', artwork({ colourReference: 'x'.repeat(41) })))).toMatch(/colour reference of a logo/)
    expect(await refusalOf(insert(office(), 'StyleArtwork', artwork({ seq: -1 })))).toMatch(/its place, 0 or more/)
    expect(await refusalOf(insert(office(), 'StyleArtwork', artwork({ method: 'STICKER' })))).toMatch(/invalid input value for enum/)
    expect(await refusalOf(insert(office(), 'StyleArtwork', artwork({ version: 2 })))).toMatch(/in \(not taken out\), at version 1/)
    // A gap: no name, no place, no size.
    expect(await insert(office(), 'StyleArtwork', artwork({ name: null }))).toBe(1)
    expect((await admin(`SELECT method::text AS method FROM "StyleArtwork" WHERE "styleId" = $1::uuid AND name IS NULL`, [A.slider]))[0]).toEqual({ method: 'PRINT' })
  })

  it('a product has at most 12 rows in; a row put back counts', async () => {
    // The demo product of the CLI seed (two rows in: A and B).
    const style = (await admin(`SELECT "styleId"::text AS id FROM "StyleArtwork" WHERE id = $1::uuid`, [fx.artworkIds[0]]))[0]!.id as string
    const [{ n }] = (await admin(`SELECT count(*)::int AS n FROM "StyleArtwork" WHERE "styleId" = $1::uuid AND "takenOutAt" IS NULL`, [style])) as [{ n: number }]
    for (let index = n; index < 12; index++) expect(await insert(office(), 'StyleArtwork', artwork({ styleId: style, seq: index }))).toBe(1)
    expect(await refusalOf(insert(office(), 'StyleArtwork', artwork({ styleId: style, seq: 12 })))).toMatch(/12 logo rows at most/)
    const out = fx.artworkIds[1] as string
    expect(await run(office(), `UPDATE "StyleArtwork" SET "takenOutAt" = now(), "takenOutById" = $2::uuid, version = version + 1 WHERE id = $1::uuid`, out, fx.ownerId)).toBe(1)
    expect(await insert(office(), 'StyleArtwork', artwork({ styleId: style, seq: 12 }))).toBe(1)
    expect(await refusalOf(run(office(), `UPDATE "StyleArtwork" SET "takenOutAt" = NULL, "takenOutById" = NULL WHERE id = $1::uuid`, out))).toMatch(/12 logo rows at most/)
  })

  it('is taken out with when and who (an office person), and put back; the product and creation never change', async () => {
    const id = randomUUID()
    expect(await insert(office(), 'StyleArtwork', artwork({ id, styleId: A.slider }))).toBe(1)
    expect(await refusalOf(run(office(), `UPDATE "StyleArtwork" SET "takenOutAt" = now() WHERE id = $1::uuid`, id))).toMatch(/when and who, both or neither/)
    expect(await refusalOf(run(office(), `UPDATE "StyleArtwork" SET "takenOutAt" = now(), "takenOutById" = $2::uuid WHERE id = $1::uuid`, id, fx.buyerId))).toMatch(/taken out by an active office person/)
    expect(await run(office(), `UPDATE "StyleArtwork" SET "takenOutAt" = now(), "takenOutById" = $2::uuid WHERE id = $1::uuid`, id, fx.ownerId)).toBe(1)
    expect(await run(office(), `UPDATE "StyleArtwork" SET "takenOutAt" = NULL, "takenOutById" = NULL WHERE id = $1::uuid`, id)).toBe(1)
    expect(await refusalOf(run(office(), `UPDATE "StyleArtwork" SET "styleId" = $2::uuid WHERE id = $1::uuid`, id, andon.production.styleId))).toMatch(/never moves to another product/)
    expect(await refusalOf(run(office(), `UPDATE "StyleArtwork" SET version = version + 2 WHERE id = $1::uuid`, id))).toMatch(/goes up by one/)
  })

  it('takes as its file only a picture or a drawing of its own product', async () => {
    expect(await refusalOf(insert(office(), 'StyleArtwork', artwork({ fileId: A.sharedFile })))).toMatch(/file of a logo/)
  })

  it('is never removed or truncated; the floor and the portal read none', async () => {
    const id = fx.artworkIds[0] as string
    expect(await refusalOf(run(office(), `DELETE FROM "StyleArtwork" WHERE id = $1::uuid`, id))).toMatch(DENIED)
    expect(await refusalOf(db.admin.query(`DELETE FROM "StyleArtwork" WHERE id = $1::uuid`, [id]))).toMatch(/taken out and kept, never removed/)
    expect(await refusalOf(db.admin.query('TRUNCATE "StyleArtwork"'))).toMatch(/TRUNCATE on "StyleArtwork" is refused/)
    expect(await refusalOf(sql(floor(), 'SELECT id FROM "StyleArtwork" LIMIT 1'))).toMatch(DENIED)
    expect(await refusalOf(sql(partner(), 'SELECT id FROM "StyleArtwork" LIMIT 1'))).toMatch(DENIED)
  })
})

describe('CustomerFileAsk: the customer asks the factory for a file (owr-b-1 a.3)', () => {
  const ask = (extra: Record<string, unknown> = {}): Record<string, unknown> => ({
    id: randomUUID(),
    companyId: A.companyA,
    partyId: A.P1,
    recordType: 'SalesOrder',
    recordId: fx.salesOrderId,
    what: 'The size chart as a PDF',
    askedById: fx.buyerId,
    ...extra,
  })

  it('is on an order of its own customer and company', async () => {
    expect(await refusalOf(insert(partner(), 'CustomerFileAsk', ask({ recordType: 'Quote' })))).toMatch(/SalesOrder or a PortalOrderRequest/)
    // Brand B cannot ask on brand A's order: it does not see the order at all.
    expect(await refusalOf(insert(partner(A.P3, randomUUID()), 'CustomerFileAsk', ask({ partyId: A.P3 })))).toMatch(/one of its own orders/)
    expect(await refusalOf(insert(partner(), 'CustomerFileAsk', ask({ companyId: A.companyB })))).toMatch(/one of its own orders/)
    expect(await refusalOf(insert(partner(), 'CustomerFileAsk', ask({ recordId: randomUUID() })))).toMatch(/one of its own orders/)
  })

  it('is asked by an active person of the order\'s customer, in 1 to 200 characters, open at version 1', async () => {
    const ASKER = /asked for by an active person of the order's own customer/
    expect(await refusalOf(insert(partner(), 'CustomerFileAsk', ask({ askedById: fx.ownerId })))).toMatch(ASKER)
    expect(await refusalOf(insert(partner(), 'CustomerFileAsk', ask({ askedById: portal.userIds.p2Orders })))).toMatch(ASKER)
    expect(await refusalOf(insert(partner(), 'CustomerFileAsk', ask({ askedById: fx.viewerId })))).toMatch(ASKER) // invited, not active
    expect(await refusalOf(insert(partner(), 'CustomerFileAsk', ask({ what: '' })))).toMatch(/1 to 200 characters/)
    expect(await refusalOf(insert(partner(), 'CustomerFileAsk', ask({ what: 'Size chart ' })))).toMatch(/1 to 200 characters/)
    expect(await refusalOf(insert(partner(), 'CustomerFileAsk', ask({ withdrawnAt: AT.toISOString() })))).toMatch(/open \(not answered, not withdrawn\), at version 1/)
    expect(await insert(partner(), 'CustomerFileAsk', ask())).toBe(1)
    expect(await refusalOf(insert(office(), 'CustomerFileAsk', ask()))).toMatch(DENIED)
  })

  it('a portal session withdraws its ask once and changes nothing else; it never reads who answered', async () => {
    const id = randomUUID()
    expect(await insert(partner(), 'CustomerFileAsk', ask({ id }))).toBe(1)
    expect(await refusalOf(run(partner(), `UPDATE "CustomerFileAsk" SET what = 'Another file' WHERE id = $1::uuid`, id))).toMatch(/never change/)
    expect(await refusalOf(run(partner(), `UPDATE "CustomerFileAsk" SET "answeredById" = $2::uuid WHERE id = $1::uuid`, id, fx.ownerId))).toMatch(DENIED)
    expect(await refusalOf(sql(partner(), `SELECT "answeredById" FROM "CustomerFileAsk" LIMIT 1`))).toMatch(DENIED)
    expect(await run(partner(), `UPDATE "CustomerFileAsk" SET "withdrawnAt" = now(), version = version + 1 WHERE id = $1::uuid`, id)).toBe(1)
    expect(await refusalOf(run(partner(), `UPDATE "CustomerFileAsk" SET "withdrawnAt" = NULL WHERE id = $1::uuid`, id))).toMatch(/stays withdrawn/)
    // A withdrawn ask is not answered any more.
    expect(await refusalOf(run(office(), `UPDATE "CustomerFileAsk" SET "answeredFileId" = $2::uuid, "answeredAt" = now(), "answeredById" = $3::uuid WHERE id = $1::uuid`, id, A.sharedFile, fx.ownerId))).toMatch(/withdrawn; it is not answered/)
  })

  it('the office answers once, by an office person, with an available file of the order shared with its customer', async () => {
    const id = randomUUID()
    expect(await insert(partner(), 'CustomerFileAsk', ask({ id }))).toBe(1)
    const answer = (file: string, by: string) => run(office(), `UPDATE "CustomerFileAsk" SET "answeredFileId" = $2::uuid, "answeredAt" = now(), "answeredById" = $3::uuid, version = version + 1 WHERE id = $1::uuid`, id, file, by)
    expect(await refusalOf(run(office(), `UPDATE "CustomerFileAsk" SET "answeredAt" = now() WHERE id = $1::uuid`, id))).toMatch(/all three or none/)
    expect(await refusalOf(answer(A.sharedFile, fx.buyerId))).toMatch(/answered by an active office person/)
    expect(await refusalOf(answer(A.officeOnlyFile, fx.ownerId))).toMatch(/available file of its order, shared with its customer/)
    expect(await answer(A.sharedFile, fx.ownerId)).toBe(1)
    expect(await refusalOf(run(office(), `UPDATE "CustomerFileAsk" SET "answeredById" = $2::uuid WHERE id = $1::uuid`, id, A.memberId))).toMatch(/answered; its answer never changes/)
    expect(await refusalOf(run(partner(), `UPDATE "CustomerFileAsk" SET "withdrawnAt" = now() WHERE id = $1::uuid`, id))).toMatch(/answered ask for a file is not withdrawn/)
    expect(await refusalOf(db.admin.query(`DELETE FROM "CustomerFileAsk" WHERE id = $1::uuid`, [id]))).toMatch(/never removed/)
    expect(await refusalOf(db.admin.query('TRUNCATE "CustomerFileAsk"'))).toMatch(/TRUNCATE on "CustomerFileAsk" is refused/)
  })
})

describe('StyleImage.view: front, back or a detail (owr-b-1 a.3)', () => {
  it('is a mark like the main mark: it changes on a picture of a released revision, where the caption does not', async () => {
    const production = andon.production
    const [revision] = await admin(`SELECT status::text AS status FROM "StyleRevision" WHERE id = $1::uuid`, [production.revisionId])
    expect(revision?.status).not.toBe('DRAFT')
    const [file] = await admin(`SELECT id::text AS id FROM "StoredFile" WHERE "tenantId" = $1::uuid ORDER BY id LIMIT 1`, [fx.tenantId])
    const picture = randomUUID()
    // The released revision's picture is put in place with the triggers off (a released revision takes no new picture).
    await db.admin.query('BEGIN')
    try {
      await db.admin.query("SET LOCAL session_replication_role = 'replica'")
      await db.admin.query(
        `INSERT INTO "StyleImage" (id, "tenantId", "styleId", "revisionId", "fileId", kind, seq, caption) VALUES ($1::uuid, $2::uuid, $3::uuid, $4::uuid, $5::uuid, 'SKETCH', 9, 'Seed back flat')`,
        [picture, fx.tenantId, production.styleId, production.revisionId, file!.id],
      )
      await db.admin.query('COMMIT')
    } catch (error) {
      await db.admin.query('ROLLBACK')
      throw error
    }
    expect(await run(office(), `UPDATE "StyleImage" SET view = 'BACK', version = version + 1 WHERE id = $1::uuid`, picture)).toBe(1)
    expect(await refusalOf(run(office(), `UPDATE "StyleImage" SET caption = 'Another caption' WHERE id = $1::uuid`, picture))).toMatch(/its pictures change no more/)
    expect(await refusalOf(run(office(), `UPDATE "StyleImage" SET view = 'SIDE' WHERE id = $1::uuid`, picture))).toMatch(/invalid input value for enum/)
    // The floor reads the mark with the picture.
    expect((await sql(floor(), `SELECT view::text AS view FROM "StyleImage" WHERE id = $1::uuid`, picture))[0]).toEqual({ view: 'BACK' })
  })
})

describe('OrderStructure route and OrderStructureStep: a structure\'s own route (owr-b-1 a.3)', () => {
  const structure = (extra: Record<string, unknown> = {}): Record<string, unknown> => ({ id: randomUUID(), companyId: A.companyA, name: `Seed structure ${randomUUID().slice(0, 8)}`, ...extra })
  const step = (structureId: string, extra: Record<string, unknown> = {}): Record<string, unknown> => ({
    id: randomUUID(),
    companyId: A.companyA,
    structureId,
    seq: 1,
    departmentId: seedUuid(NS, 'product:department:7'),
    ...extra,
  })

  it('takes a ready-made route exactly when its route is TEMPLATE: an open one of its company or of the whole factory; PRODUCT by default', async () => {
    const EXACTLY = /names a ready-made route exactly when its route is a ready-made one/
    const OPEN = /takes an open ready-made route of its own company or of the whole factory/
    expect(await refusalOf(insert(office(), 'OrderStructure', structure({ routeKind: 'TEMPLATE' })))).toMatch(EXACTLY)
    expect(await refusalOf(insert(office(), 'OrderStructure', structure({ routeTemplateId: A.moldedTemplate })))).toMatch(EXACTLY)
    const plain = structure()
    expect(await insert(office(), 'OrderStructure', plain)).toBe(1)
    expect((await admin(`SELECT "routeKind"::text AS kind, "routeTemplateId" AS template FROM "OrderStructure" WHERE id = $1::uuid`, [plain.id]))[0]).toEqual({ kind: 'PRODUCT', template: null })
    expect(await insert(office(), 'OrderStructure', structure({ routeKind: 'TEMPLATE', routeTemplateId: A.moldedTemplate }))).toBe(1)
    const companyB = randomUUID()
    expect(await insert(office(), 'RouteTemplate', { id: companyB, companyId: A.companyB, name: `Seed B route ${randomUUID().slice(0, 8)}` })).toBe(1)
    expect(await refusalOf(insert(office(), 'OrderStructure', structure({ routeKind: 'TEMPLATE', routeTemplateId: companyB })))).toMatch(OPEN)
    const closed = randomUUID()
    expect(await insert(office(), 'RouteTemplate', { id: closed, companyId: A.companyA, name: `Seed closed route ${randomUUID().slice(0, 8)}` })).toBe(1)
    expect(await run(office(), `UPDATE "RouteTemplate" SET status = 'CLOSED', version = version + 1 WHERE id = $1::uuid`, closed)).toBe(1)
    expect(await refusalOf(run(office(), `UPDATE "OrderStructure" SET "routeKind" = 'TEMPLATE', "routeTemplateId" = $2::uuid, version = version + 1 WHERE id = $1::uuid`, plain.id, closed))).toMatch(OPEN)
  })

  it('a step only on an OWN route, its place 1 or more and 0 to 10000 minutes; it never moves; it is removed with its route', async () => {
    const product = structure()
    expect(await insert(office(), 'OrderStructure', product)).toBe(1)
    expect(await refusalOf(insert(office(), 'OrderStructureStep', step(product.id as string)))).toMatch(/only on a structure whose route is its own/)
    const own = structure({ routeKind: 'OWN' })
    expect(await insert(office(), 'OrderStructure', own)).toBe(1)
    expect(await refusalOf(insert(office(), 'OrderStructureStep', step(own.id as string, { seq: 0 })))).toMatch(/its place, 1 or more/)
    expect(await refusalOf(insert(office(), 'OrderStructureStep', step(own.id as string, { minutes: '10000.001' })))).toMatch(/0 to 10000 minutes/)
    const first = step(own.id as string, { minutes: '12.5' })
    expect(await insert(office(), 'OrderStructureStep', first)).toBe(1)
    expect(await refusalOf(insert(office(), 'OrderStructureStep', step(own.id as string)))).toMatch(UNIQUE)
    // Another company's key: the guard finds no structure of its own route there (the reference holds it too).
    expect(await refusalOf(insert(office(), 'OrderStructureStep', step(own.id as string, { seq: 2, companyId: A.companyB })))).toMatch(/only on a structure whose route is its own/)
    expect(await refusalOf(run(office(), `UPDATE "OrderStructureStep" SET "structureId" = $2::uuid WHERE id = $1::uuid`, first.id, fx.ids.structure))).toMatch(/never moves to another structure/)
    expect(await run(office(), `UPDATE "OrderStructureStep" SET seq = 3, minutes = 14 WHERE id = $1::uuid`, first.id)).toBe(1)
    expect(await run(office(), `DELETE FROM "OrderStructureStep" WHERE id = $1::uuid`, first.id)).toBe(1)
    expect(await refusalOf(db.admin.query('TRUNCATE "OrderStructureStep"'))).toMatch(/TRUNCATE on "OrderStructureStep" is refused/)
    expect(await refusalOf(sql(floor(), 'SELECT id FROM "OrderStructureStep" LIMIT 1'))).toMatch(DENIED)
    expect(await refusalOf(sql(partner(), 'SELECT id FROM "OrderStructureStep" LIMIT 1'))).toMatch(DENIED)
  })
})

describe('ProductTypeProfile: the rough standard cost and small parts (owr-b-1 a.3)', () => {
  it('the rough standard cost is 0 or more, or none; small parts off by default; the seed\'s Molded part on', async () => {
    expect(await refusalOf(run(office(), `UPDATE "ProductTypeProfile" SET "roughStandardCost" = -1 WHERE id = $1::uuid`, A.hoodieType))).toMatch(/ProductTypeProfile_roughStandardCost_min|check constraint/)
    expect(await run(office(), `UPDATE "ProductTypeProfile" SET "roughStandardCost" = 0 WHERE id = $1::uuid`, A.hoodieType)).toBe(1)
    const rows = await admin(`SELECT id::text AS id, "roughStandardCost" AS cost, "smallParts" AS small FROM "ProductTypeProfile" WHERE id = ANY($1::uuid[]) ORDER BY code`, [[A.hoodieType, A.moldedType]])
    expect(rows).toEqual([
      { id: A.hoodieType, cost: 0, small: false },
      { id: A.moldedType, cost: 620, small: true },
    ])
  })
})

describe('FloorSuggestionSeen: the office\'s "Seen" mark (owr-b-1 a.3)', () => {
  const seen = (extra: Record<string, unknown> = {}): Record<string, unknown> => ({ id: randomUUID(), siteId: A.siteA1, suggestionId: fx.ids.suggestions[1], seenById: fx.ownerId, ...extra })

  it('once per suggestion, by an active office person, not in the future, of the suggestion\'s own site', async () => {
    expect(await refusalOf(insert(office(), 'FloorSuggestionSeen', seen({ suggestionId: fx.ids.suggestions[0] })))).toMatch(UNIQUE)
    expect(await refusalOf(insert(office(), 'FloorSuggestionSeen', seen({ seenById: fx.buyerId })))).toMatch(/marked seen by an active office person/)
    expect(await refusalOf(insert(office(), 'FloorSuggestionSeen', seen({ seenAt: new Date(Date.now() + 86_400_000).toISOString() })))).toMatch(/not in the future/)
    expect(await refusalOf(insert(office(), 'FloorSuggestionSeen', seen({ siteId: A.siteB1 })))).toMatch(FOREIGN)
    expect(await insert(office(), 'FloorSuggestionSeen', seen())).toBe(1)
  })

  it('is append-only, for every login; the floor reads none', async () => {
    expect(await refusalOf(run(office(), `UPDATE "FloorSuggestionSeen" SET "seenAt" = now() WHERE id = $1::uuid`, fx.ids.seen))).toMatch(DENIED)
    expect(await refusalOf(db.admin.query(`UPDATE "FloorSuggestionSeen" SET "seenAt" = now() WHERE id = $1::uuid`, [fx.ids.seen]))).toMatch(APPEND_ONLY('FloorSuggestionSeen'))
    expect(await refusalOf(db.admin.query(`DELETE FROM "FloorSuggestionSeen" WHERE id = $1::uuid`, [fx.ids.seen]))).toMatch(APPEND_ONLY('FloorSuggestionSeen'))
    expect(await refusalOf(db.admin.query('TRUNCATE "FloorSuggestionSeen"'))).toMatch(APPEND_ONLY('FloorSuggestionSeen'))
    expect(await refusalOf(sql(floor(), 'SELECT id FROM "FloorSuggestionSeen" LIMIT 1'))).toMatch(DENIED)
    expect(await refusalOf(sql(partner(), 'SELECT id FROM "FloorSuggestionSeen" LIMIT 1'))).toMatch(DENIED)
  })
})

describe('HelpCall: the office asks the customer (owr-b-1 a.3b; G1, walk 88)', () => {
  it('never on a new call, never by the floor; when and who both, once, while the call is open, after it was sent, by an office person', async () => {
    const [, open] = andon.callIds
    const [solved] = andon.callIds
    const ask = (scope: FactoryScope, id: string, at: string, by: string | null) =>
      run(scope, `UPDATE "HelpCall" SET "customerAskedAt" = $2::timestamptz, "customerAskedById" = $3::uuid WHERE id = $1::uuid`, id, at, by)
    const now = new Date().toISOString()
    expect(await refusalOf(ask(floor(), open, now, fx.ownerId))).toMatch(/only the office asks the customer/)
    expect(await refusalOf(ask(office(), open, now, null))).toMatch(/with when and who, both/)
    expect(await refusalOf(ask(office(), open, now, fx.buyerId))).toMatch(/by an active office person/)
    expect(await refusalOf(ask(office(), open, new Date(Date.now() + 86_400_000).toISOString(), fx.ownerId))).toMatch(/after it was sent, and not in the future/)
    expect(await refusalOf(ask(office(), open, '2020-01-01T00:00:00.000Z', fx.ownerId))).toMatch(/after it was sent, and not in the future/)
    expect(await refusalOf(ask(office(), solved, now, fx.ownerId))).toMatch(/only an open call is asked of the customer/)
    expect(await ask(office(), open, now, fx.ownerId)).toBe(1)
    expect(await refusalOf(ask(office(), open, new Date().toISOString(), A.memberId))).toMatch(/asked of the customer once/)
    expect(await refusalOf(run(office(), `UPDATE "HelpCall" SET "customerAskedAt" = NULL, "customerAskedById" = NULL WHERE id = $1::uuid`, open))).toMatch(/asked of the customer once/)
    // The floor reads that the ask waits with the customer.
    const [row] = await sql(floor(), `SELECT "customerAskedAt" IS NOT NULL AS waits FROM "HelpCall" WHERE id = $1::uuid`, open)
    expect(row).toEqual({ waits: true })
    // A new call is never sent asked already (the call's own unique keys come after this rule).
    const refused = await refusalOf(
      db.admin.query(
        `INSERT INTO "HelpCall" SELECT (jsonb_populate_record(NULL::"HelpCall", to_jsonb(h) || jsonb_build_object('id', gen_random_uuid(), 'clientEventId', 'owr-asked-at-send', 'customerAskedAt', now(), 'customerAskedById', $2::uuid))).* FROM "HelpCall" h WHERE h.id = $1::uuid`,
        [solved, fx.ownerId],
      ),
    )
    expect(refused).toMatch(/not when it is sent/)
  })
})
