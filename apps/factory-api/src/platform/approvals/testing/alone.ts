import { ALONE_LIST } from '@nexus/factory-domain/approvals/alone'
import { FACTORY_PERMISSIONS } from '@nexus/factory-domain/auth/permissions/catalogue'
import { newId } from '@nexus/factory-domain/core/ids'

/**
 * The world of a company of one, for the database tests: everybody else's rights end, and the switch "alone" stands on. `back` gives everybody
 * their rights again and switches it off. Written straight in, past the guards of the roles (the admin's session only).
 */
type Admin = (sql: string, values?: unknown[]) => Promise<unknown>

/** One statement past the guards; one that fails leaves no open transaction behind for the cases that follow. */
async function replica(admin: Admin, sql: string): Promise<void> {
  try {
    await admin(`BEGIN; SET LOCAL session_replication_role = replica; ${sql}; COMMIT;`)
  } catch (error) {
    await admin('ROLLBACK')
    throw error
  }
}

export async function companyOfOne(admin: Admin, who: { readonly tenantId: string; readonly companyId: string; /** An office user or a worker of the floor. */ readonly personId: string; /** The switch stands on for each company: for a thing of the whole group. */ readonly everywhere?: boolean }) {
  const past = (sql: string) => replica(admin, sql)
  const mark = '2001-01-01T00:00:00Z'
  const others = async () => {
    await past(`UPDATE "RoleAssignment" SET "endedAt" = '${mark}' WHERE "tenantId" = '${who.tenantId}' AND "endedAt" IS NULL AND "userId" <> '${who.personId}'`)
    await past(`UPDATE "WorkerRole" SET "endedAt" = '${mark}' WHERE "tenantId" = '${who.tenantId}' AND "endedAt" IS NULL AND "workerId" <> '${who.personId}'`)
  }
  /** One more person of the office who holds every right: some suites' people hold theirs in the session alone, not in the tables the question is asked of. */
  const [colleague, role, assignment] = [newId(), newId(), newId()]
  const gone = () => past(`DELETE FROM "RoleAssignment" WHERE "id" = '${assignment}'; DELETE FROM "Role" WHERE "id" = '${role}'; DELETE FROM "User" WHERE "id" = '${colleague}'`)
  const joins = async () => {
    await gone()
    await past(`INSERT INTO "User" (id, "tenantId", email, "displayName", status, "updatedAt") VALUES ('${colleague}', '${who.tenantId}', '${colleague}@example.com', 'Made-up Colleague', 'ACTIVE', now());
      INSERT INTO "Role" (id, "tenantId", key, name, permissions, "updatedAt") VALUES ('${role}', '${who.tenantId}', 'custom.${role}', 'Made-up: every right', ARRAY[${FACTORY_PERMISSIONS.assignable.map((entry) => `'${entry.name}'`).join(',')}]::text[], now());
      INSERT INTO "RoleAssignment" (id, "tenantId", "userId", "roleId", "allCompanies", "validFrom", "updatedAt") VALUES ('${assignment}', '${who.tenantId}', '${colleague}', '${role}', true, '${mark}', now())`)
  }
  const back = async () => {
    await past(`UPDATE "RoleAssignment" SET "endedAt" = NULL WHERE "tenantId" = '${who.tenantId}' AND "endedAt" = '${mark}'`)
    await past(`UPDATE "WorkerRole" SET "endedAt" = NULL WHERE "tenantId" = '${who.tenantId}' AND "endedAt" = '${mark}'`)
  }
  /** `list`: the list of doors they said yes to (the newest); an older one leaves the later doors shut. */
  const switched = (on: boolean, list: number = ALONE_LIST) =>
    past(`UPDATE "Company" SET "aloneYesAt" = ${on ? 'now()' : 'NULL'}, "aloneYesById" = ${on ? `'${who.personId}'` : 'NULL'}, "aloneYesList" = ${on ? list : 'NULL'} WHERE ${who.everywhere ? `"tenantId" = '${who.tenantId}'` : `"id" = '${who.companyId}'`}`)
  const forget = `UPDATE "Company" SET "aloneSaidAt" = NULL, "aloneSaidById" = NULL, "aloneUntold" = '{}' WHERE "id" = '${who.companyId}'`
  await others()
  return {
    switched,
    /** Everybody else is there again, with the rights they had. */
    async othersBack() {
      await back()
      await joins()
    },
    async othersGone() {
      await gone()
      await others()
    },
    /** Who said the last yes alone, as a second person's Today will name them; asked once: it is forgotten with the answer. */
    async lastSaidBy() {
      const [row] = (await admin(`SELECT "aloneSaidById" AS who FROM "Company" WHERE "id" = '${who.companyId}'`)) as [{ who: string | null }]
      await past(forget)
      return row.who
    },
    async back() {
      await gone()
      await back()
      await switched(false)
      await past(forget)
    },
  }
}

type World = Awaited<ReturnType<typeof companyOfOne>>

/** What a door of a later list says: shut while it is off, while the Owner said yes to an older list, and while somebody else could; open only alone. */
export const OPENS_ONLY_ALONE = Object.freeze({ off: false, olderList: false, somebodyElse: false, alone: true, offAgain: false })
/** `open`: may they do their own now (a page's flag, or what the database says to the write: `tried`)? The world stands as before afterwards. */
export async function howItOpens(world: World, open: () => Promise<boolean>): Promise<Record<keyof typeof OPENS_ONLY_ALONE, boolean>> {
  try {
    const off = await open()
    await world.switched(true, 1)
    const olderList = await open()
    await world.switched(true)
    await world.othersBack()
    const somebodyElse = await open()
    await world.othersGone()
    const alone = await open()
    await world.switched(false)
    return { off, olderList, somebodyElse, alone, offAgain: await open() }
  } finally {
    await world.back()
  }
}
/** The write itself, tried by the admin's session and taken back: true, the database's guards let it through; `words`, what a guard refused it with. */
export async function tried(admin: Admin, words: RegExp, sql: string, values: unknown[]): Promise<boolean> {
  await admin('BEGIN')
  try {
    // A write that meets no row asks no guard: that is a mistake of the test, never a yes.
    const written = (await admin(/\bRETURNING\b/i.test(sql) ? sql : `${sql} RETURNING 1`, values)) as unknown[]
    if (written.length === 0) throw new Error(`Nothing was written, so no guard was asked: ${sql}`)
    return true
  } catch (error) {
    if (!words.test((error as Error).message)) throw error
    return false
  } finally {
    await admin('ROLLBACK')
  }
}

/** The materials of a product's versions, and what may be used instead of them. */
const materialsOf = (styleId: string) =>
  `SELECT "itemId" FROM "BomLine" WHERE "styleId" = '${styleId}' UNION SELECT a."itemId" FROM "BomLineAlternate" a JOIN "BomLine" b ON b."tenantId" = a."tenantId" AND b."id" = a."bomLineId" WHERE b."styleId" = '${styleId}'`

/**
 * A material that goes into no product, for the time of a case: the lines and the alternates that name it name one that is not there. Without it, what
 * the practice company's products say of their riders decides about the material too (a lot, a hold, a check of it). `butIn`: this version keeps it.
 */
export async function inNoProduct(admin: Admin, itemId: string, butIn: string | null = null) {
  const nothing = newId()
  const ids = async (table: string) => ((await admin(`SELECT "id" FROM "${table}" WHERE "itemId" = $1 AND "revisionId" IS DISTINCT FROM $2::uuid`, [itemId, butIn])) as { id: string }[]).map((row) => row.id)
  const named = [['BomLine', await ids('BomLine')], ['BomLineAlternate', await ids('BomLineAlternate')]] as const
  const write = async (item: string) => {
    for (const [table, rows] of named) if (rows.length > 0) await replica(admin, `UPDATE "${table}" SET "itemId" = '${item}' WHERE "id" IN (${rows.map((id) => `'${id}'`).join(', ')})`)
  }
  await write(nothing)
  return { back: () => write(itemId) }
}

/**
 * Said to protect its rider, said not to, or (null) not said yet by anybody: straight in, past the walls of the products. "It does not" is true then:
 * no part that protects stands among the materials of its versions (one that does makes the garment protect, whatever was said).
 */
export const saidToProtect = (admin: Admin, styleId: string, protects: boolean | null) =>
  replica(
    admin,
    `UPDATE "Style" SET "protectionSaid" = ${protects !== null}, "ppeCategory" = '${protects ? 'CATEGORY_II' : 'NOT_PPE'}'${protects ? '' : ', "ppeStandard" = NULL, "ppeClass" = NULL'} WHERE "id" = '${styleId}'${
      protects === false ? `; UPDATE "Item" SET "isPpeComponent" = false, "kind" = CASE WHEN "kind" = 'PROTECTOR' THEN 'TRIM' ELSE "kind" END WHERE "id" IN (${materialsOf(styleId)})` : ''
    }`,
  )

/** The product's protection and its materials' as they stand, to put them back when the case is over. */
export async function keptStyle(admin: Admin, styleId: string) {
  const [row] = (await admin('SELECT "ppeCategory"::text AS category, "protectionSaid" AS said, "ppeStandard" AS standard, "ppeClass" AS class FROM "Style" WHERE id = $1', [styleId])) as [{ category: string; said: boolean; standard: string | null; class: string | null }]
  const items = (await admin(`SELECT i.id, i.kind::text AS kind, i."isPpeComponent" AS part FROM "Item" i WHERE i.id IN (${materialsOf(styleId)})`)) as { id: string; kind: string; part: boolean }[]
  const text = (value: string | null) => (value === null ? 'NULL' : `'${value.replaceAll("'", "''")}'`)
  return {
    back: () =>
      replica(
        admin,
        [
          `UPDATE "Style" SET "protectionSaid" = ${row.said}, "ppeCategory" = '${row.category}', "ppeStandard" = ${text(row.standard)}, "ppeClass" = ${text(row.class)} WHERE "id" = '${styleId}'`,
          ...items.map((item) => `UPDATE "Item" SET "kind" = '${item.kind}', "isPpeComponent" = ${item.part} WHERE "id" = '${item.id}'`),
        ].join('; '),
      ),
  }
}
