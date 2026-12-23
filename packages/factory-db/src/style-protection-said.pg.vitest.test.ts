import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { seed as seedCore } from '../seed/_core'
import { seed as seedProduction } from '../seed/production'
import { openFactoryDatabase, type FactoryDatabase } from './client'
import { RUNTIME_LOGIN } from './roles'
import { migratedDatabase, type MigratedDatabase } from './testing/database'

/**
 * "Nobody said yet if this product protects its rider" (…_style_protection_said_guards), run on a database that is in use: products written as
 * not protective by silence, ordered or not, and those of which somebody said it. A replay from zero meets none.
 */

const GUARDS = fileURLToPath(new URL('../prisma/migrations/202612291901_style_protection_said_guards/migration.sql', import.meta.url))

let db: MigratedDatabase
let factory: FactoryDatabase
const rows = async (text: string, values: unknown[] = []) => (await db.admin.query(text, values)).rows as Record<string, unknown>[]
/** Past the guards, as the years left it. */
async function past(work: () => Promise<void>): Promise<void> {
  await rows('SET session_replication_role = replica')
  try {
    await work()
  } finally {
    await rows('SET session_replication_role = DEFAULT')
  }
}
const idOf = (letter: string): string => `00000000-0000-7000-8000-0000000000${letter.charCodeAt(0)}`
const said = async (code: string) => (await rows(`SELECT "ppeCategory"::text AS category, "protectionSaid" AS said, version FROM "Style" WHERE code = $1`, [code]))[0]

beforeAll(async () => {
  db = await migratedDatabase('protectionsaid')
  factory = await openFactoryDatabase({ connectionString: db.url(RUNTIME_LOGIN), pool: { max: 2 } })
  await seedCore({ db: factory, namespace: 'protection-said' })
  await seedProduction({ db: factory, namespace: 'protection-said' })
}, 300_000)
afterAll(async () => {
  await factory?.close()
  await db?.close()
}, 60_000)

describe('the products of before', () => {
  it('"not protective" is not said, unless somebody chose it: closed, or, already in work, as it was', async () => {
    const [seeded] = await rows(`SELECT s.id::text AS id, w.id::text AS work FROM "Style" s JOIN "WorkOrder" w ON w."styleId" = s.id ORDER BY s.code LIMIT 1`)
    const history = (letter: string, action: string, before: unknown, after: unknown, on: 'Style' | 'ProductTypeProfile' = 'Style') =>
      rows(
        `INSERT INTO "AuditLog" (id, "tenantId", at, audience, "actorId", "requestId", action, "recordType", "recordId", before, after)
         SELECT gen_random_uuid(), "tenantId", now(), (enum_range(NULL::"AuditAudience"))[1], gen_random_uuid(), 'made-up', $2, $5, id, $3::jsonb, $4::jsonb FROM "${on}" WHERE id = $1`,
        [idOf(letter), action, before === null ? null : JSON.stringify(before), JSON.stringify(after), on],
      )
    const imported = (letter: string) => history(letter, 'product.styles.commerceImport', null, { ppeCategory: 'NOT_PPE', startedFrom: { source: 'NEXUS_COMMERCE_EXPORT', family: 'made-up' } })
    await past(async () => {
      await rows('ALTER TABLE "Style" DROP CONSTRAINT "Style_protection_said_check"')
      await rows('DROP FUNCTION "factory_style_protection_said_guard"() CASCADE')
      // A: imported. B: imported, in work. C: somebody changed it to it. D: a copy of A. E: made that way, by whom the history cannot say.
      // F: made protective since. G: only a draft of work. H: its product type says it. I: of a type of jackets that began with it chosen.
      // J: of a type of jackets that somebody changed to it.
      for (const [letter, over] of [['A', {}], ['B', {}], ['C', {}], ['D', { copiedFromStyleId: idOf('A') }], ['E', {}], ['F', { ppeCategory: 'CATEGORY_II', ppeStandard: 'EN 17092-4:2020', ppeClass: 'A' }], ['G', {}], ['H', { productTypeProfileId: idOf('T') }], ['I', { productTypeProfileId: idOf('U') }], ['J', { productTypeProfileId: idOf('V') }]] as const)
        await rows(
          `INSERT INTO "Style" SELECT * FROM jsonb_populate_record(NULL::"Style", (SELECT to_jsonb(s) || jsonb_build_object('id', $2::text, 'code', $3::text, 'ppeCategory', 'NOT_PPE', 'ppeStandard', NULL, 'ppeClass', NULL, 'version', 1, 'protectionSaid', true) || $4::jsonb FROM "Style" s WHERE s.id = $1))`,
          [seeded!.id, idOf(letter), `OLD-${letter}`, JSON.stringify(over)],
        )
      for (const [letter, name, productType] of [['T', 'Hoodie', 'OTHER'], ['U', 'Jacket one', 'JACKET'], ['V', 'Jacket two', 'JACKET']] as const)
        await rows(
          `INSERT INTO "ProductTypeProfile" (id, "tenantId", code, name, "productType", "defaultPpeCategory") SELECT $1, "tenantId", $3, $4, $5::"ProductType", 'NOT_PPE' FROM "Style" WHERE id = $2`,
          [idOf(letter), seeded!.id, `OLD-TYPE-${letter}`, name, productType],
        )
      await history('V', 'product.types.update', { defaultPpeCategory: 'CATEGORY_II' }, { defaultPpeCategory: 'NOT_PPE' }, 'ProductTypeProfile')
      for (const [letter, status] of [['B', 'RELEASED'], ['G', 'DRAFT']] as const)
        await rows(`INSERT INTO "WorkOrder" SELECT * FROM jsonb_populate_record(NULL::"WorkOrder", (SELECT to_jsonb(w) || jsonb_build_object('id', gen_random_uuid()::text, 'number', $2::text, 'styleId', $3::text, 'status', $4::text) FROM "WorkOrder" w WHERE w.id = $1))`, [seeded!.work, `OLD-WO-${letter}`, idOf(letter), status])
      for (const letter of ['A', 'B', 'C', 'F', 'G']) await imported(letter)
      await history('A', 'product.styles.update', { name: 'x' }, { name: 'y' })
      await history('C', 'product.styles.update', { ppeCategory: 'CATEGORY_II' }, { ppeCategory: 'NOT_PPE' })
      await history('E', 'product.styles.create', null, { ppeCategory: 'NOT_PPE' })
      await history('D', 'product.styles.duplicate', null, { ppeCategory: 'NOT_PPE' })
    })
    const untouched = await rows(`SELECT code, "ppeCategory"::text AS category, version FROM "Style" WHERE code NOT LIKE 'OLD-%' AND "ppeCategory" <> 'NOT_PPE' ORDER BY code`)
    expect(untouched.length).toBeGreaterThan(0)

    await db.admin.query(readFileSync(GUARDS, 'utf8'))

    const open = { category: 'CATEGORY_II', said: false, version: 2 }
    expect(await said('OLD-A')).toEqual(open)
    expect(await said('OLD-B')).toEqual({ category: 'NOT_PPE', said: false, version: 2 })
    expect(await said('OLD-C')).toEqual({ category: 'NOT_PPE', said: true, version: 1 })
    expect(await said('OLD-D')).toEqual(open)
    expect(await said('OLD-E')).toEqual(open)
    expect(await said('OLD-F')).toEqual({ category: 'CATEGORY_II', said: true, version: 1 })
    expect(await said('OLD-G')).toEqual(open)
    expect(await said('OLD-H')).toEqual({ category: 'NOT_PPE', said: true, version: 1 })
    expect(await said('OLD-I')).toEqual(open)
    expect(await said('OLD-J')).toEqual({ category: 'NOT_PPE', said: true, version: 1 })
    // The type of jackets that nobody spoke about says nothing any more; the others keep their word.
    expect(await rows(`SELECT code, "defaultPpeCategory"::text AS says FROM "ProductTypeProfile" WHERE code LIKE 'OLD-TYPE-%' ORDER BY code`)).toEqual([{ code: 'OLD-TYPE-T', says: 'NOT_PPE' }, { code: 'OLD-TYPE-U', says: null }, { code: 'OLD-TYPE-V', says: 'NOT_PPE' }])
    expect(await rows(`SELECT code, "ppeCategory"::text AS category, version FROM "Style" WHERE code = ANY($1) ORDER BY code`, [untouched.map((row) => row.code)])).toEqual(untouched)
    expect(await rows(`SELECT tgname FROM pg_trigger WHERE tgrelid = '"Style"'::regclass AND NOT tgisinternal AND tgenabled <> 'O'`)).toEqual([])
  })

  it('silence is never written as not protective; an answer is taken back only to the closed side', async () => {
    const change = (set: string, code: string) => rows(`UPDATE "Style" SET ${set} WHERE code = $1`, [code])
    await expect(change(`"protectionSaid" = false`, 'OLD-F')).rejects.toThrow(/not unsaid again/)
    await expect(change(`"protectionSaid" = false, "ppeStandard" = NULL, "ppeClass" = NULL`, 'OLD-F')).rejects.toThrow(/not unsaid again/)
    await expect(change(`"ppeCategory" = 'NOT_PPE'`, 'OLD-A')).rejects.toThrow(/changes only when somebody says it/)
    await expect(change(`"ppeStandard" = 'EN 17092-4:2020'`, 'OLD-A')).rejects.toThrow(/Style_protection_said_check/)
    await expect(
      rows(`INSERT INTO "Style" SELECT * FROM jsonb_populate_record(NULL::"Style", (SELECT to_jsonb(s) || jsonb_build_object('id', gen_random_uuid()::text, 'code', 'NEW-1', 'ppeCategory', 'NOT_PPE', 'protectionSaid', false) FROM "Style" s WHERE s.code = 'OLD-A'))`),
    ).rejects.toThrow(/not written as not protective/)
    // Everything else of it changes as ever; and it is said, either way.
    await change(`name = 'Another name'`, 'OLD-A')
    await change(`name = 'Another name'`, 'OLD-B')
    await change(`"protectionSaid" = true, "ppeCategory" = 'NOT_PPE'`, 'OLD-A')
    await change(`"protectionSaid" = true, "ppeCategory" = 'CATEGORY_II'`, 'OLD-B')
    expect([await said('OLD-A'), await said('OLD-B')]).toMatchObject([{ category: 'NOT_PPE', said: true }, { category: 'CATEGORY_II', said: true }])
    // Taken back: "no" becomes not said, as it was; "yes" never becomes "not protective" on the way back.
    await expect(change(`"protectionSaid" = false, "ppeCategory" = 'NOT_PPE'`, 'OLD-B')).rejects.toThrow(/not unsaid again/)
    await change(`"protectionSaid" = false`, 'OLD-B')
    await change(`"protectionSaid" = false, "ppeCategory" = 'CATEGORY_II'`, 'OLD-A')
    await change(`"protectionSaid" = false`, 'OLD-C')
    expect([await said('OLD-A'), await said('OLD-B'), await said('OLD-C')]).toMatchObject([{ category: 'CATEGORY_II', said: false }, { category: 'CATEGORY_II', said: false }, { category: 'NOT_PPE', said: false }])
  })
})
