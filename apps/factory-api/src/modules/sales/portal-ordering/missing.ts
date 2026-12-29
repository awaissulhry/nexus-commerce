import { can, reachesEveryParty, type Actor, type Permission } from '@nexus/factory-domain/core/permissions'
import { PRODUCT_BOM_RELEASE } from '@nexus/factory-domain/product/bom/permissions'
import { PRODUCT_STYLES_MANAGE, PRODUCT_STYLES_VIEW } from '@nexus/factory-domain/product/styles/permissions'
import type { MissingThing } from '@nexus/factory-domain/sales/portal-ordering/missing'
import { PRICE_LISTS_MANAGE, PRICE_LISTS_VIEW } from '@nexus/factory-domain/sales/pricelists/permissions'
import type { CommandCaller } from '../../../core/command'
import { holderNamed } from '../../../platform/tasks/ask-holder'
import { foundBy } from '../pricelists/first-price'
import type { CustomerCatalogue } from './catalogue'

interface Solver {
  readonly permission: Permission
  readonly roleFirst: string
  /** What the press asks beside it. */
  readonly also: readonly Permission[]
  /** Done for this customer alone (their price); else on a product of our whole range, which nobody changes who is held to some customers. */
  readonly ofCustomer: boolean
}
const SOLVERS: Readonly<Record<MissingThing, Solver>> = {
  NOT_IN_USE: { permission: PRODUCT_BOM_RELEASE, roleFirst: 'production_manager', also: [PRODUCT_STYLES_VIEW], ofCustomer: false },
  NO_SIZES: { permission: PRODUCT_STYLES_MANAGE, roleFirst: 'production_manager', also: [PRODUCT_STYLES_VIEW], ofCustomer: false },
  NO_PRICE: { permission: PRICE_LISTS_MANAGE, roleFirst: 'finance', also: [PRICE_LISTS_VIEW, 'money.price'], ofCustomer: true },
}

export interface MissingOnLine {
  readonly style: { readonly id: string; readonly code: string; readonly name: string }
  readonly lineIds: string[]
  readonly what: MissingThing
  /** This person can put it right. */
  readonly may: boolean
  /** Else who can, by name; null: nobody holds the right. */
  readonly who: string | null
}

/**
 * Why a customer does not find a product of our range that the office wrote on their order (the line's STYLE_NOT_SOLD): it is not in use yet, no
 * colour of it has a size in use, or it has no price for them. Each with who can put it right: the person who reads it (`may`), or somebody by
 * name. The office's read alone; the customer's own page never says it. Facts only: whether there is a price, never an amount.
 */
export async function missingOf(
  caller: CommandCaller,
  actor: Actor,
  row: { readonly companyId: string; readonly partyId: string },
  lines: readonly { readonly id: string; readonly styleId: string | null }[],
  catalogue: CustomerCatalogue,
): Promise<MissingOnLine[]> {
  const named = [...new Set(lines.flatMap((line) => (line.styleId && catalogue.factoryRange?.has(line.styleId) ? [line.styleId] : [])))]
  if (named.length === 0) return []
  const holdsPrices = actor.grants.some((grant) => grant.permissions.includes('money.price'))
  const found = await caller.withClient(async (db) => {
    const styles = await db.style.findMany({ where: { id: { in: named } }, select: { id: true, code: true, name: true, status: true, sizes: true, brandPartyId: true }, orderBy: [{ code: 'asc' }, { id: 'asc' }] })
    const out: { readonly style: MissingOnLine['style']; readonly what: MissingThing }[] = []
    for (const { id, code, name, ...facts } of styles) {
      const today = await foundBy(db, { id, ...facts })
      const what: MissingThing[] = [...(today === 'DRAFT' ? (['NOT_IN_USE'] as const) : today === 'NO_SIZES' ? (['NO_SIZES'] as const) : []), ...(catalogue.priced.has(id) ? [] : (['NO_PRICE'] as const))]
      out.push(...what.map((thing) => ({ style: { id, code, name }, what: thing })))
    }
    return out
  })
  const who = new Map<MissingThing, { readonly may: boolean; readonly who: string | null }>()
  for (const what of new Set(found.map((entry) => entry.what))) {
    const { permission, roleFirst, also, ofCustomer } = SOLVERS[what]
    const { companyId, partyId } = row
    // The price right is held over money, not over a customer.
    const may = [permission, ...also].every((right) => (right === 'money.price' ? holdsPrices : ofCustomer ? can(actor, right, { companyId, partyId }) : reachesEveryParty(actor, right, { companyId })))
    who.set(what, { may, who: may ? null : await holderNamed(caller, { permission, also, roleFirst, companyId, partyId: ofCustomer ? partyId : null }) })
  }
  return found.map(({ style, what }) => ({ style, lineIds: lines.flatMap((line) => (line.styleId === style.id ? [line.id] : [])), what, ...who.get(what)! }))
}
