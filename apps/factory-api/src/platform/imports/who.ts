import type { Prisma } from '@nexus/factory-db'
import { IMPORTS_RUN, IMPORTS_VIEW } from '@nexus/factory-domain/auth/permissions/catalogue'
import { inWords, type Issue } from '@nexus/factory-domain/core/errors'
import { can, EVERY_PARTY_WORDS, grantsFor, scopeWhere, type Actor, type Permission } from '@nexus/factory-domain/core/permissions'
import { reachesWholeWarehouse } from '../../modules/inventory/ledger/access'
import type { ImportAdapter } from './registry'

/**
 * WHO MAY START AN IMPORT, AND WHO MAY SEE ITS PLAN. A plan shows what the records are now, of every customer the sheet names. So:
 *
 *   who reaches every customer     sees the plans of an importer with imports.view and the importer's own view right, as its records
 *   who is kept to some customers  sees a plan only when they could have made it themselves: its importer says that its records name no
 *                                  customer (`namesNoCustomer`), and the SAME question its start asks (startHeld) lets them in; a
 *                                  colleague's plan beyond that is an import nobody knows
 *   who started it                 sees their own
 *
 * The start alone does not say it: orders, prices and custom values are asked row by row ("is this customer yours?"), after the start. So an
 * importer that says nothing is closed. One rule for one job (maySeeImport) and for the list (importsWall).
 */

/** The importer's own refusals for this person, job and mapped columns (registry.ts `authorize`); empty: none. */
export function adapterRefusals(adapter: ImportAdapter, actor: Actor, companyId: string | null, columns: readonly string[]): Issue[] {
  return adapter.authorize ? [...adapter.authorize(actor, { companyId }, [...new Set(columns)])] : []
}

/** What the start of an import asks: the right to run one with both of the importer's rights, then the importer's own question. */
export function startHeld(adapter: ImportAdapter, actor: Actor, companyId: string | null, columns: readonly string[]): { readonly right: boolean; readonly refusals: readonly Issue[] } {
  const scope = { companyId }
  const right = can(actor, IMPORTS_RUN, scope) && can(actor, adapter.permission, scope) && can(actor, adapter.viewPermission, scope)
  return { right, refusals: right ? adapterRefusals(adapter, actor, companyId, columns) : [] }
}

/** This right reaches every customer wherever it reaches this company (null: every company), at each of its sites. */
export function reachesEveryCustomer(actor: Actor, permission: Permission, companyId: string | null): boolean {
  if (companyId === null) return reachesWholeWarehouse(actor, permission)
  const grants = actor.grants.filter((grant) => grant.companies === 'all' || grant.companies.includes(companyId)).map((grant) => ({ ...grant, companies: [companyId] }))
  return reachesWholeWarehouse({ ...actor, grants }, permission)
}

/** The start of an importer whose sheet is of every customer: these rights of it reach every one of them, else the refusal names none. */
export const asksEveryCustomer = (actor: Actor, rights: readonly Permission[], companyId: string | null): Issue[] =>
  rights.every((right) => reachesEveryCustomer(actor, right, companyId)) ? [] : [{ path: 'importerKey', ...inWords(EVERY_PARTY_WORDS.en, EVERY_PARTY_WORDS.it) }]

/** Whether the plans others made for this company (null: for every company) are theirs to see. */
function seesOthers(adapter: ImportAdapter, actor: Actor, companyId: string | null, columns: readonly string[]): boolean {
  if (reachesEveryCustomer(actor, adapter.viewPermission, companyId)) return true
  if (adapter.namesNoCustomer !== true) return false
  const held = startHeld(adapter, actor, companyId, columns)
  return held.right && held.refusals.length === 0
}

export interface ImportSeen {
  readonly companyId: string | null
  readonly createdById: string | null
  /** The columns of its sheet, once read. */
  readonly columns: readonly string[]
}

export function maySeeImport(actor: Actor, adapter: ImportAdapter | undefined, job: ImportSeen): boolean {
  if (adapter === undefined || !can(actor, IMPORTS_VIEW, { companyId: job.companyId }) || !can(actor, adapter.viewPermission, { companyId: job.companyId })) return false
  return (actor.userId !== undefined && job.createdById === actor.userId) || seesOthers(adapter, actor, job.companyId, job.columns)
}

const COMPANY = { company: { field: 'companyId', nullable: true } } as const
/** A company no grant names: what holds for it holds for every company that is not named. */
const ANY_OTHER = '00000000-0000-4000-8000-000000000000'

/** The jobs of one importer a person may see, as maySeeImport says one by one (a sheet's columns aside: they are asked of each row). */
function wallOf(actor: Actor, adapter: ImportAdapter): Prisma.ImportJobWhereInput {
  const named = [...new Set(([IMPORTS_VIEW, IMPORTS_RUN, adapter.permission, adapter.viewPermission] as const).flatMap((permission) => grantsFor(actor, permission)).flatMap((grant) => (grant.companies === 'all' ? [] : [...grant.companies])))]
  const others: Prisma.ImportJobWhereInput[] = [
    { companyId: { in: named.filter((id) => seesOthers(adapter, actor, id, [])) } },
    ...(seesOthers(adapter, actor, ANY_OTHER, []) ? [{ companyId: { not: null, notIn: named } }] : []),
    ...(seesOthers(adapter, actor, null, []) ? [{ companyId: null }] : []),
  ]
  return {
    AND: [
      { importerKey: adapter.importer.key },
      scopeWhere(actor, adapter.viewPermission, COMPANY) as Prisma.ImportJobWhereInput,
      { OR: [...(actor.userId === undefined ? [] : [{ createdById: actor.userId }]), ...others] },
    ],
  }
}

/** The jobs a person may see: imports.view for the job's company, and each importer's own wall. */
export function importsWall(actor: Actor, adapters: readonly ImportAdapter[]): Prisma.ImportJobWhereInput {
  return { AND: [scopeWhere(actor, IMPORTS_VIEW, COMPANY) as Prisma.ImportJobWhereInput, adapters.length === 0 ? { id: { in: [] } } : { OR: adapters.map((adapter) => wallOf(actor, adapter)) }] }
}
