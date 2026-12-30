import { can } from '@nexus/factory-domain/core/permissions'
import { QUALITY_LOTS_RELEASE } from '@nexus/factory-domain/quality/lab/permissions'
import { actorOf, type OfficeContext } from '../../../core/context'
import { serverClock } from '../../../core/time'
import { aloneSays, isAloneFor, type AloneSays } from '../../../platform/approvals/alone'
import { liveAssignment } from '../../../platform/auth/roles/access'
import type { LotRow, Reader } from './store'

/** Who took goods in never releases them (./read.ts, the domain's releaserCheck). This file is what a person reads and may do when nobody else is there. */

/**
 * The lots of a material that is for something that may protect its rider: a part that protects, or one that goes into a product that does, or of
 * which nobody said that it does not. The database's one answer.
 */
export async function lotsThatProtect(client: Reader, lotIds: readonly string[]): Promise<ReadonlySet<string>> {
  const rows = await client.$queryRaw<{ id: string }[]>`SELECT "id"::text AS "id" FROM "Lot" WHERE "id" = ANY(${[...lotIds]}::uuid[]) AND "factory_material_protects"("tenantId", "itemId")`
  return new Set(rows.map((row) => row.id))
}
export const lotProtects = async (client: Reader, lotId: string): Promise<boolean> => (await lotsThatProtect(client, [lotId])).has(lotId)

/** They received this lot, it is for nothing that may protect its rider, and nobody else could release it (platform/approvals/alone, door LOTS). */
export const releasesOwnAlone = async (client: Reader, lot: LotRow, personId: string | null): Promise<boolean> =>
  personId !== null && lot.createdById === personId && (await isAloneFor(client, { companyId: lot.companyId, personId, permission: QUALITY_LOTS_RELEASE, door: 'LOTS' })) && !(await lotProtects(client, lot.id))

/** Is there another active office person whose role may release this lot (over its company and its site)? */
export async function othersMayRelease(client: Reader, lot: Pick<LotRow, 'companyId' | 'siteId'>, viewerId: string): Promise<boolean> {
  const other = await client.roleAssignment.findFirst({
    where: {
      AND: [liveAssignment(serverClock.now()), { OR: [{ allCompanies: true }, { companyIds: { has: lot.companyId } }] }, { OR: [{ siteIds: { isEmpty: true } }, { siteIds: { has: lot.siteId } }] }],
      role: { audience: 'OFFICE', permissions: { has: QUALITY_LOTS_RELEASE } },
      user: { status: 'ACTIVE', audience: 'OFFICE', id: { not: viewerId } },
    },
    select: { id: true },
  })
  return other !== null
}

export interface OwnLots {
  /** MAY: they release them themselves; SWITCH: the Owner may switch that on; null: a second person does. */
  readonly alone: AloneSays
  readonly lots: { id: string; code: string; /** For something that may protect its rider: always a second person's. */ protects: boolean }[]
}
/** The lots of a delivery that wait for their release, taken in by this reader while nobody else may release them; null: there is none, or somebody else does. */
export async function ownLotsWaiting(client: Reader, context: OfficeContext, receipt: { readonly companyId: string; readonly siteId: string }, lotIds: readonly string[]): Promise<OwnLots | null> {
  if (lotIds.length === 0 || !can(actorOf(context), QUALITY_LOTS_RELEASE, receipt)) return null
  // Taken in at their desk, or by themselves at a tablet or on the phone (./store receiverOf).
  const me = [context.actorId, ...(await client.worker.findMany({ where: { userId: context.actorId }, select: { id: true } })).map((worker) => worker.id)]
  const lots = await client.lot.findMany({ where: { id: { in: [...lotIds] }, createdById: { in: me }, qualityStatus: 'QUARANTINE' }, select: { id: true, code: true }, orderBy: { code: 'asc' } })
  if (lots.length === 0 || (await othersMayRelease(client, receipt, context.actorId))) return null
  const protect = await lotsThatProtect(client, lots.map((lot) => lot.id))
  const free = lots.some((lot) => !protect.has(lot.id))
  return {
    alone: free ? await aloneSays(client, context, { companyId: receipt.companyId, permission: QUALITY_LOTS_RELEASE, door: 'LOTS' }) : null,
    lots: lots.map((lot) => ({ id: lot.id, code: lot.code, protects: protect.has(lot.id) })),
  }
}
