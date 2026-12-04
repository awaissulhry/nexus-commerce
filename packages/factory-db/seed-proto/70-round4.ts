import { readFileSync } from 'node:fs'
import type { FactoryClient } from '../src/client'
import type { ProtoContext } from './_proto'

/**
 * 70-round4 (the data pack's ROUND 4, lane S1; the lead 2026-12-04 from S1's portal re-walk of FINISH PORTAL H4 H5 H6 H9). Runs last.
 *
 * (1) The pages without the office series. Round 1's design and measurement pages (S2's s2.mjs) print "SEED-SO-0107 · Race suit 1"; P
 *     draws that number per viewer (ui.js:208 mockPage), so a stored file shown to the customer, the office and the floor names none.
 *     A stored file never changes (the DB: "a new version is a new file"; seed:proto-files checks the row's sha256), so each page gets
 *     its SECOND VERSION from files/manifest-s2-r4.json (`node scripts/proto-files/s2.mjs --round4`, S2's yes): the same line, company,
 *     kind, category, walls and floor mark (the order picture a print stamped keeps FLOOR for site A1; a measurement page never FLOOR),
 *     `seriesId` = the old page, `versionNo` 2. In the SAME transaction (the DB keeps ONE current version at commit) the old page is
 *     marked superseded and an order's picture that named it names the new one — THE ONE RULE-2 BEND (the lead, 2026-12-04): one write
 *     of a found PACK row (never an Owner row), only when its new version is made, so a second run writes nothing. A page whose series
 *     already moved on (a version made since, in the app) or that is no longer AVAILABLE is left as it is. 0107's approval keeps its
 *     frozen copy (page:0107:3:approval: the content the customer was asked about).
 * (2) Dina Designer (10-people person:dina) is Seed Racing's Factory designer, as P (S.pool C1, the designer who helps Bianca) — ONLY when
 *     the field is empty (an Owner's own choice is never overwritten), once. Seed Racing's PortalSettings row is the Owner's: the narrow
 *     rule-9 exception the Owner chose (through the lead, 2026-12-04), counts.ts ALLOWED: factoryDesignerId, factoryDesignerSetAt,
 *     version, updatedAt of that one row.
 * Not written (named in the READY): the label wait is already the pack's (Volta's SEED-SO-0112, 50-shipping: walk it as Vera); P seeds
 * no "I paid" notice (Bianca's press makes one); the rest of 0111's payment is a CODE rule (an ON_INVOICE step stays LATER) — its own PR.
 */

const LANE = 's2-r4'
const ID = { id: true } as const

interface ManifestRow {
  readonly key: string
}

/** The round-4 manifest's keys: `<round-1 key>:v2`. */
function versionKeys(): string[] {
  const rows = JSON.parse(readFileSync(new URL(`./files/manifest-${LANE}.json`, import.meta.url), 'utf8')) as ManifestRow[]
  return rows.map((row) => row.key)
}

export async function run(ctx: ProtoContext): Promise<void> {
  const sam = ctx.key('person:sam')
  await ctx.inTenant(async (client) => {
    for (const key of versionKeys()) await secondVersion(ctx, client, key, sam)
  }, sam)
  await ctx.inTenant((client) => designerOfSeedRacing(ctx, client), ctx.key('person:olivia'))
}

/** (1) One page's second version, the old one superseded and an order's picture moved — all in one transaction, only when it is made. */
async function secondVersion(ctx: ProtoContext, client: FactoryClient, key: string, sam: string): Promise<void> {
  if (!key.endsWith(':v2')) throw new Error(`70-round4: ${key} is not a second version's key`)
  const oldId = ctx.key(key.slice(0, -':v2'.length))
  const newId = ctx.key(key)
  await client.$transaction(async (tx) => {
    const txc = tx as unknown as FactoryClient // ctx.putFile takes the scoped client: the transaction's has the same tables
    const old = await tx.storedFile.findUnique({
      where: { id: oldId },
      select: { id: true, companyId: true, recordType: true, recordId: true, kind: true, category: true, visibility: true, partyId: true, floorSiteId: true, priced: true, createdById: true, status: true, supersededAt: true, seriesId: true },
    })
    if (!old) return // round 1 is not in this database: nothing to version
    const made = (await tx.storedFile.findUnique({ where: { id: newId }, select: ID })) !== null
    if (!made) {
      // Left as it is: a page that is no longer the current AVAILABLE first version, or whose series has a later version already.
      const later = await tx.storedFile.count({ where: { seriesId: old.id } })
      if (old.status !== 'AVAILABLE' || old.supersededAt !== null || old.seriesId !== null || later > 0) return
    }
    const at = ctx.ago({ hours: 1 })
    await ctx.putFile(txc, {
      lane: LANE,
      key,
      companyId: old.companyId!,
      recordType: old.recordType,
      recordId: old.recordId,
      kind: old.kind,
      visibility: old.visibility,
      partyId: old.partyId,
      floorSiteId: old.floorSiteId,
      priced: old.priced,
      at,
      createdById: old.createdById,
      more: { category: old.category, seriesId: old.id, versionNo: 2 },
    })
    if (made) return // rule 2: found → nothing written again
    // THE ONE RULE-2 BEND (see the head): the old page superseded, an order's or a request's picture that named it names the new one.
    await tx.storedFile.updateMany({ where: { id: old.id, supersededAt: null }, data: { supersededAt: at } })
    await tx.salesOrder.updateMany({ where: { pictureFileId: old.id }, data: { pictureFileId: newId, pictureSetAt: at, pictureSetById: sam, version: { increment: 1 } } })
    await tx.portalOrderRequest.updateMany({ where: { pictureFileId: old.id }, data: { pictureFileId: newId, pictureSetAt: at, version: { increment: 1 } } })
  })
}

/** (2) Dina, Seed Racing's Factory designer — only when no designer is named (the Owner's choice stays), once. */
async function designerOfSeedRacing(ctx: ProtoContext, client: FactoryClient): Promise<void> {
  const seedRacing = ctx.base('party:P1')
  const dina = await client.user.findUnique({ where: { id: ctx.key('person:dina') }, select: { id: true, status: true } })
  if (!dina || dina.status !== 'ACTIVE') throw new Error('70-round4: Dina Designer (10-people person:dina) is not an active person of this database')
  await client.portalSettings.updateMany({ where: { id: seedRacing, partyId: seedRacing, factoryDesignerId: null }, data: { factoryDesignerId: dina.id, factoryDesignerSetAt: ctx.ago({ days: 30 }), version: { increment: 1 } } })
}
