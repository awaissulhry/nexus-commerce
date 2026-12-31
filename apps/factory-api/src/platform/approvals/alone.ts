import type { FactoryClient } from '@nexus/factory-db'
import { ALONE_DOORS, type AloneDoor, type AloneFacts } from '@nexus/factory-domain/approvals/alone'
import { can, type Permission } from '@nexus/factory-domain/core/permissions'
import type { CommandTx } from '../../core/command'
import { actorOf, type OfficeContext } from '../../core/context'
import { serverClock } from '../../core/time'
import { holdsOwnerRole } from '../auth/roles/assignments'

/**
 * Is this person alone for a right, and may they say yes to their own ask (factory-domain approvals/alone)? The question has one answer in one
 * place, the database's factory_others_may: the API asks it here, inside the command that acts, and the guards ask the same function again. The
 * company is one the caller's own scope can see (row-level security), so another tenant's answers nothing: not on, and not alone.
 */
type Db = FactoryClient | CommandTx

/** `door`: what they would open; left out: one of the first list. */
export async function aloneFacts(db: Db, who: { readonly companyId: string; readonly personId: string; readonly permission: Permission; readonly door?: AloneDoor }): Promise<AloneFacts> {
  const list = who.door ? ALONE_DOORS[who.door] : 1
  const [row] = await db.$queryRaw<{ on: boolean; others: boolean }[]>`
    SELECT ("aloneYesAt" IS NOT NULL AND coalesce("aloneYesList", 1) >= ${list}::int) AS "on", "factory_others_may"("tenantId", "id", ${who.permission}, ${who.personId}::uuid) AS "others"
      FROM "Company" WHERE "id" = ${who.companyId}::uuid`
  return row ?? { on: false, others: true }
}

/**
 * Would anybody else hold the right if the entry of this person's own name (a worker of the floor, an office login), joined to nobody, were
 * theirs? What a page offers the switch by; no yes is ever said by it.
 */
export async function othersIfJoined(db: Db, who: Parameters<typeof aloneFacts>[1]): Promise<boolean> {
  const [row] = await db.$queryRaw<{ others: boolean }[]>`
    SELECT "factory_others_if_joined"("tenantId", "id", ${who.permission}, ${who.personId}::uuid) AS "others" FROM "Company" WHERE "id" = ${who.companyId}::uuid`
  return row?.others ?? true
}

/**
 * A yes was said alone, now: a second person's Today says it once. Every act that opens for who is alone calls it, in its own transaction. A guard
 * marks it too where the row itself shows one person on both sides; it cannot where it compares a login with a worker, or never sees who changed a
 * draft. `companyId` null: a thing of the whole group, marked in every company.
 */
export async function markSaidAlone(tx: CommandTx, companyId: string | null, personId: string): Promise<void> {
  await tx.$queryRaw`SELECT "factory_alone_said"("tenantId", "id", ${personId}::uuid)::text FROM "Company" WHERE "id" = ${companyId}::uuid OR (${companyId}::uuid IS NULL AND "status" = 'ACTIVE')`
}

/** The database's own yes or no (factory_alone_door), as the guards ask it: a tablet, which may not read when a company switched it on, asks the same. */
export async function isAloneFor(db: Db, who: Parameters<typeof aloneFacts>[1]): Promise<boolean> {
  const [row] = await db.$queryRaw<{ alone: boolean }[]>`
    SELECT "factory_alone_door"("tenantId", "id", ${who.door ? ALONE_DOORS[who.door] : 1}::int, ${who.permission}, ${who.personId}::uuid) AS "alone" FROM "Company" WHERE "id" = ${who.companyId}::uuid`
  return row?.alone === true
}

/**
 * The act behind a request has a right of its own (a cost sheet: costing.sheets.approve): who says yes to their own request alone holds that right
 * too, and nobody else does. Asked beside the right to decide requests (./kinds neverAlone).
 */
export async function theirsAlone(db: Db, who: { readonly companyId: string; readonly personId: string; readonly permission: Permission }): Promise<boolean> {
  const [row] = await db.$queryRaw<{ alone: boolean }[]>`
    SELECT "factory_others_may"("tenantId", "id", ${who.permission}, ${NOBODY}::uuid) AND NOT "factory_others_may"("tenantId", "id", ${who.permission}, ${who.personId}::uuid) AS "alone"
      FROM "Company" WHERE "id" = ${who.companyId}::uuid`
  return row?.alone === true
}
/** "Others than nobody": is there anybody who holds it at all. */
const NOBODY = '00000000-0000-0000-0000-000000000000'

/** The same for an act that more than one right opens (the office's, a team leader's): alone for each of them. */
export async function isAloneForAll(db: Db, who: Omit<Parameters<typeof aloneFacts>[1], 'permission'>, permissions: readonly Permission[]): Promise<boolean> {
  for (const permission of permissions) if (!(await isAloneFor(db, { ...who, permission }))) return false
  return permissions.length > 0
}

/** The same where a record names its site: the company is the site's. Asked with a reader that may read it (the tenant's own scope for a floor session). */
export async function aloneAtSite(db: Db, who: { readonly siteId: string; readonly personId: string; readonly door: AloneDoor }, permissions: readonly Permission[]): Promise<boolean> {
  const site = await db.site.findUnique({ where: { id: who.siteId }, select: { companyId: true } })
  return site !== null && (await isAloneForAll(db, { companyId: site.companyId, personId: who.personId, door: who.door }, permissions))
}

/** For a record that may be of the whole group (a supplier): alone in its company, or in every one of them. */
export async function isAloneForParty(db: Db, who: { readonly companyId: string | null; readonly personId: string; readonly permission: Permission; readonly door: AloneDoor }): Promise<boolean> {
  const [row] = await db.$queryRaw<{ alone: boolean }[]>`
    SELECT "factory_alone_door_all"(NULLIF(current_setting('factory.tenant_id', true), '')::uuid, ${who.companyId}::uuid, ${ALONE_DOORS[who.door]}::int, ${who.permission}, ${who.personId}::uuid) AS "alone"`
  return row?.alone === true
}

/** The companies in which this person may say yes to their own ask now, for one right, with the number of the list of doors each said yes to. */
export async function aloneCompanies(db: Db, who: { readonly personId: string; readonly permission: Permission }): Promise<ReadonlyMap<string, number>> {
  const rows = await db.$queryRaw<{ id: string; list: number }[]>`
    SELECT "id", coalesce("aloneYesList", 1) AS "list" FROM "Company" WHERE "aloneYesAt" IS NOT NULL AND NOT "factory_others_may"("tenantId", "id", ${who.permission}, ${who.personId}::uuid)`
  return new Map(rows.map((row) => [row.id, Number(row.list)]))
}

/**
 * Said by somebody who is alone for `permission`, and it opens what they may do alone (a product that does not protect its rider): the history says
 * it was one person, and a second person who comes is told once. `companyId` null: a thing of every company.
 */
export async function saidWhileAlone(tx: CommandTx, said: { readonly companyId: string | null; readonly personId: string; readonly permission: Permission }): Promise<{ readonly alone?: true }> {
  const here = [...(await aloneCompanies(tx, said)).keys()].filter((id) => said.companyId === null || id === said.companyId)
  for (const companyId of here) await markSaidAlone(tx, companyId, said.personId)
  return here.length > 0 ? { alone: true } : {}
}

/** Only the Owner presses it, and only for a company whose settings they keep: the press is their own yes to it. */
export const maySwitchOn = async (db: Db, context: OfficeContext, companyId: string): Promise<boolean> =>
  can(actorOf(context), 'companies.manage', { companyId }) && (await holdsOwnerRole(db, context.actorId, serverClock.now()))

/**
 * What a page says to somebody who is stopped by their own ask: MAY, they are alone and the yes is theirs; SWITCH, it would be if the company
 * switched it on, said yes to the longer list too, or they said that the worker of their own name on the floor is them; and they are its Owner,
 * who alone presses it. Null: neither, the page says who else can.
 */
export type AloneSays = 'MAY' | 'SWITCH' | null
export async function aloneSays(db: Db, context: OfficeContext, asked: { readonly companyId: string; readonly permission: Permission; readonly door?: AloneDoor }): Promise<AloneSays> {
  if (await isAloneFor(db, { personId: context.actorId, ...asked })) return 'MAY'
  return !(await othersIfJoined(db, { personId: context.actorId, ...asked })) && (await maySwitchOn(db, context, asked.companyId)) ? 'SWITCH' : null
}

/** The same about something that may protect its rider: PROTECTS, they are alone, and a second person is needed all the same. */
export type AloneOrProtects = AloneSays | 'PROTECTS'
export async function aloneSaysUnless(db: Db, context: OfficeContext, asked: Parameters<typeof aloneSays>[2], protects: boolean): Promise<AloneOrProtects> {
  if (!protects) return aloneSays(db, context, asked)
  return (await othersIfJoined(db, { ...asked, personId: context.actorId })) ? null : 'PROTECTS'
}

/** The Owner, alone for this right in a company that switched it on: what a second administrator does otherwise, they may do for themselves. */
export const ownerAlone = async (db: Db, context: OfficeContext, companyId: string, permission: Permission): Promise<boolean> =>
  (await isAloneFor(db, { companyId, personId: context.actorId, permission })) && (await maySwitchOn(db, context, companyId))
