import type { FactoryClient } from '@nexus/factory-db'
import { mayAlone, wantsSwitch, type AloneFacts } from '@nexus/factory-domain/approvals/alone'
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

export async function aloneFacts(db: Db, who: { readonly companyId: string; readonly personId: string; readonly permission: Permission }): Promise<AloneFacts> {
  const [row] = await db.$queryRaw<{ on: boolean; others: boolean }[]>`
    SELECT ("aloneYesAt" IS NOT NULL) AS "on", "factory_others_may"("tenantId", "id", ${who.permission}, ${who.personId}::uuid) AS "others"
      FROM "Company" WHERE "id" = ${who.companyId}::uuid`
  return row ?? { on: false, others: true }
}

export const isAloneFor = async (db: Db, who: Parameters<typeof aloneFacts>[1]): Promise<boolean> => mayAlone(await aloneFacts(db, who))

/** The companies in which this person may say yes to their own ask now, for one right. */
export async function aloneCompanies(db: Db, who: { readonly personId: string; readonly permission: Permission }): Promise<ReadonlySet<string>> {
  const rows = await db.$queryRaw<{ id: string }[]>`
    SELECT "id" FROM "Company" WHERE "aloneYesAt" IS NOT NULL AND NOT "factory_others_may"("tenantId", "id", ${who.permission}, ${who.personId}::uuid)`
  return new Set(rows.map((row) => row.id))
}

/** Only the Owner presses it, and only for a company whose settings they keep: the press is their own yes to it. */
export const maySwitchOn = async (db: Db, context: OfficeContext, companyId: string): Promise<boolean> =>
  can(actorOf(context), 'companies.manage', { companyId }) && (await holdsOwnerRole(db, context.actorId, serverClock.now()))

/**
 * What a page says to somebody who is stopped by their own ask: MAY, they are alone and the yes is theirs; SWITCH, it would be if the company
 * switched it on, and they are its Owner, who alone presses it. Null: neither, the page says who else can.
 */
export type AloneSays = 'MAY' | 'SWITCH' | null
export async function aloneSays(db: Db, context: OfficeContext, asked: { readonly companyId: string; readonly permission: Permission }): Promise<AloneSays> {
  const facts = await aloneFacts(db, { personId: context.actorId, ...asked })
  if (mayAlone(facts)) return 'MAY'
  return wantsSwitch(facts) && (await maySwitchOn(db, context, asked.companyId)) ? 'SWITCH' : null
}
