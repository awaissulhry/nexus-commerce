/**
 * For a test whose garments are released by a row written straight into the database, without the label a release asks for: every garment of
 * its work orders counts as labelled (as those of the time before labels were counted, ../owed.ts), also of the ones made later in the test.
 * Without it the door the goods leave by asks for their labels. `sql`: the test's own administrator.
 */
export async function labelsAreOn(sql: (text: string) => Promise<unknown>): Promise<void> {
  await sql(`SET session_replication_role = replica`)
  try {
    await sql(`UPDATE "WorkOrderSize" SET "labelsCountedFrom" = '2100-01-01'`)
  } finally {
    await sql(`SET session_replication_role = DEFAULT`)
  }
  await sql(`ALTER TABLE "WorkOrderSize" ALTER COLUMN "labelsCountedFrom" SET DEFAULT '2100-01-01'`)
}
