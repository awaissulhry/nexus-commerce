import { can, type Permission } from '@nexus/factory-domain/core/permissions'
import { actorOf, type OfficeContext } from '../../../core/context'
import { aloneSays, othersIfJoined, type AloneSays } from '../../../platform/approvals/alone'
import type { Identity } from './facts'
import type { Reader } from './store'

/**
 * May who made these garments also judge them, release them or let their hold go (factory-domain approvals/alone)? One answer in one place,
 * the database's factory_alone_made, asked by the guards again: every garment is one that does NOT protect its rider, the company switched it
 * on, and nobody else could. Protective clothing, and a garment about which nobody said it yet, always waits for a second person.
 */
export async function madeAlone(db: Reader, who: { readonly identity: Identity; readonly workOrderIds: readonly string[]; readonly permission: Permission }): Promise<boolean> {
  const person = [...who.identity.userIds, ...who.identity.workerIds][0]
  if (!person || who.workOrderIds.length === 0) return false
  const ids = [...new Set(who.workOrderIds)]
  const rows = await db.$queryRaw<{ alone: boolean }[]>`SELECT "factory_alone_made"("tenantId", "id", ${who.permission}, ${person}::uuid) AS "alone" FROM "WorkOrder" WHERE "id" = ANY (${ids}::uuid[])`
  return rows.length === ids.length && rows.every((row) => row.alone)
}

/**
 * Stopped by their own work, alone in the company, on a garment that does not protect: the switch would let them, or joining the entry of
 * their own name (their login and their worker) on the same page.
 */
export async function switchWouldHelp(db: Reader, who: { readonly identity: Identity; readonly workOrderId: string; readonly permission: Permission }): Promise<boolean> {
  const person = [...who.identity.userIds, ...who.identity.workerIds][0]
  if (!person) return false
  const [row] = await db.$queryRaw<{ helps: boolean }[]>`
    SELECT NOT "factory_order_protects"("tenantId", "id") AND NOT "factory_others_if_joined"("tenantId", "companyId", ${who.permission}, ${person}::uuid)
           AND NOT "factory_alone_may"("tenantId", "companyId", ${who.permission}, ${person}::uuid) AS "helps"
      FROM "WorkOrder" WHERE "id" = ${who.workOrderId}::uuid`
  return row?.helps ?? false
}

/** The garments of this order protect their rider, or nobody said that they do not, or a part that protects is on them (the guards ask the same). */
export async function orderProtects(db: Reader, workOrderId: string): Promise<boolean> {
  const [row] = await db.$queryRaw<{ protects: boolean }[]>`SELECT "factory_order_protects"("tenantId", "id") AS "protects" FROM "WorkOrder" WHERE "id" = ${workOrderId}::uuid`
  return row?.protects !== false
}

/**
 * What a page says to who is stopped by their own work on these garments: MAY; SWITCH, the company's switch would let them; PROTECTS, they are
 * alone, and a second person is needed all the same, for the garment protects its rider or nobody said yet that it does not; or null, a second
 * person can.
 */
export type MadeSays = AloneSays | 'PROTECTS'
export async function madeAloneSays(db: Reader, context: OfficeContext, asked: { readonly companyId: string; readonly workOrderId: string; readonly permission: Permission }): Promise<MadeSays> {
  if (!can(actorOf(context), asked.permission, { companyId: asked.companyId })) return null
  const [row] = await db.$queryRaw<{ protects: boolean }[]>`SELECT "factory_order_protects"("tenantId", "id") AS "protects" FROM "WorkOrder" WHERE "id" = ${asked.workOrderId}::uuid`
  if (!row) return null
  if (!row.protects) return aloneSays(db, context, asked)
  return (await othersIfJoined(db, { ...asked, personId: context.actorId })) ? null : 'PROTECTS'
}
