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

export async function companyOfOne(admin: Admin, who: { readonly tenantId: string; readonly companyId: string; /** An office user or a worker of the floor. */ readonly personId: string }) {
  const past = (sql: string) => replica(admin, sql)
  const mark = '2001-01-01T00:00:00Z'
  const others = async () => {
    await past(`UPDATE "RoleAssignment" SET "endedAt" = '${mark}' WHERE "tenantId" = '${who.tenantId}' AND "endedAt" IS NULL AND "userId" <> '${who.personId}'`)
    await past(`UPDATE "WorkerRole" SET "endedAt" = '${mark}' WHERE "tenantId" = '${who.tenantId}' AND "endedAt" IS NULL AND "workerId" <> '${who.personId}'`)
  }
  const back = async () => {
    await past(`UPDATE "RoleAssignment" SET "endedAt" = NULL WHERE "tenantId" = '${who.tenantId}' AND "endedAt" = '${mark}'`)
    await past(`UPDATE "WorkerRole" SET "endedAt" = NULL WHERE "tenantId" = '${who.tenantId}' AND "endedAt" = '${mark}'`)
  }
  const switched = (on: boolean) => past(`UPDATE "Company" SET "aloneYesAt" = ${on ? 'now()' : 'NULL'}, "aloneYesById" = ${on ? `'${who.personId}'` : 'NULL'} WHERE "id" = '${who.companyId}'`)
  const forget = `UPDATE "Company" SET "aloneSaidAt" = NULL, "aloneSaidById" = NULL, "aloneUntold" = '{}' WHERE "id" = '${who.companyId}'`
  await others()
  return {
    switched,
    /** Everybody else is there again, with the rights they had. */
    othersBack: back,
    othersGone: others,
    /** Who said the last yes alone, as a second person's Today will name them; asked once: it is forgotten with the answer. */
    async lastSaidBy() {
      const [row] = (await admin(`SELECT "aloneSaidById" AS who FROM "Company" WHERE "id" = '${who.companyId}'`)) as [{ who: string | null }]
      await past(forget)
      return row.who
    },
    async back() {
      await back()
      await switched(false)
      await past(forget)
    },
  }
}

/** The write itself, tried by the admin's session and taken back: true, the database's guards let it through; `words`, what a guard refused it with. */
export async function tried(admin: Admin, words: RegExp, sql: string, values: unknown[]): Promise<boolean> {
  await admin('BEGIN')
  try {
    await admin(sql, values)
    return true
  } catch (error) {
    if (!words.test((error as Error).message)) throw error
    return false
  } finally {
    await admin('ROLLBACK')
  }
}

/**
 * Said to protect its rider, said not to, or (null) not said yet by anybody: straight in, past the walls of the products. "It does not" is true then:
 * no part that protects stands among the materials of its versions (one that does makes the garment protect, whatever was said).
 */
export const saidToProtect = (admin: Admin, styleId: string, protects: boolean | null) =>
  replica(
    admin,
    `UPDATE "Style" SET "protectionSaid" = ${protects !== null}, "ppeCategory" = '${protects ? 'CATEGORY_II' : 'NOT_PPE'}'${protects ? '' : ', "ppeStandard" = NULL, "ppeClass" = NULL'} WHERE "id" = '${styleId}'${
      protects === false ? `; UPDATE "Item" SET "isPpeComponent" = false, "kind" = CASE WHEN "kind" = 'PROTECTOR' THEN 'TRIM' ELSE "kind" END WHERE "id" IN (SELECT "itemId" FROM "BomLine" WHERE "styleId" = '${styleId}')` : ''
    }`,
  )

/** The product's protection and its materials' as they stand, to put them back when the case is over. */
export async function keptStyle(admin: Admin, styleId: string) {
  const [row] = (await admin('SELECT "ppeCategory"::text AS category, "protectionSaid" AS said, "ppeStandard" AS standard, "ppeClass" AS class FROM "Style" WHERE id = $1', [styleId])) as [{ category: string; said: boolean; standard: string | null; class: string | null }]
  const items = (await admin('SELECT DISTINCT i.id, i.kind::text AS kind, i."isPpeComponent" AS part FROM "BomLine" b JOIN "Item" i ON i.id = b."itemId" WHERE b."styleId" = $1', [styleId])) as { id: string; kind: string; part: boolean }[]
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
