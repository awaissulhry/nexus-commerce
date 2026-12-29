import { sessionGrants } from '@nexus/factory-domain/auth/roles/roles'
import type { ApprovalKind } from '@nexus/factory-domain/approvals-out/kinds'
import { moneyAnswerWords } from '@nexus/factory-domain/approvals-out/rules'
import { can, type Actor } from '@nexus/factory-domain/core/permissions'
import { PRODUCTION_BRAND_OVERRIDE } from '@nexus/factory-domain/production-brand/permissions'
import { tellsOfMoney } from '@nexus/factory-domain/sales/order-log/questions'
import type { FactoryClient } from '@nexus/factory-db'
import type { CommandTx } from '../../core/command'
import { readsPriceWords } from '../../modules/sales/orders/money-waits'
import { heldRoles, liveAssignment } from '../auth/roles/access'
import type { NamedPerson } from '../auth/roles/who'

/**
 * A question to a customer whose words can hold an amount (a changed order, a price, a fee or a date for a change). Its words are for who reads such
 * words of the order, at every door; and an answer in the customer's name is given, taken back or granted only by who reads them: nobody answers what
 * they cannot read.
 */
type Client = FactoryClient | CommandTx
export interface MoneyQuestion {
  readonly kind: string
  readonly companyId: string
  readonly partyId: string
}

/** Are the words of this question kept from this person? */
export const wordsHeldFrom = (actor: Actor | null, question: MoneyQuestion): boolean => tellsOfMoney(question.kind as ApprovalKind) && !(actor !== null && readsPriceWords(actor, question))

/** Who may answer such a question in the customer's name: by name, never who asked it. It gives no right. */
export async function whoAnswersMoney(db: Client, tenantId: string, question: Omit<MoneyQuestion, 'kind'> & { readonly createdById: string | null }, now: Date): Promise<NamedPerson[]> {
  const rows = await db.roleAssignment.findMany({
    where: { AND: [liveAssignment(now), { OR: [{ allCompanies: true }, { companyIds: { has: question.companyId } }] }], role: { audience: 'OFFICE', permissions: { has: PRODUCTION_BRAND_OVERRIDE } }, user: { status: 'ACTIVE', audience: 'OFFICE' } },
    take: 200,
    select: { user: { select: { id: true, displayName: true } } },
  })
  const people = new Map(rows.map((row) => [row.user.id, row.user.displayName]))
  const may: NamedPerson[] = []
  for (const [id, name] of people) {
    if (id === question.createdById) continue
    const actor: Actor = { audience: 'office', tenantId, grants: sessionGrants({ requireMfa: false }, await heldRoles(db, id, now), true) }
    if (can(actor, PRODUCTION_BRAND_OVERRIDE, question) && readsPriceWords(actor, question)) may.push({ id, name })
  }
  return may.sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id))
}

/** Why this person does not answer it in the customer's name, with who does; null: they may, as far as money goes. */
export async function moneyAnswerHeld(db: Client, actor: Actor, question: MoneyQuestion & { readonly createdById: string | null }, now: Date): Promise<{ readonly it: string; readonly en: string } | null> {
  if (!wordsHeldFrom(actor, question)) return null
  return moneyAnswerWords((actor.tenantId ? await whoAnswersMoney(db, actor.tenantId, question, now) : []).map((person) => person.name))
}
