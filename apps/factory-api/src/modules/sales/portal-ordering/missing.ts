import { can, type Actor, type Permission } from '@nexus/factory-domain/core/permissions'
import { PRODUCT_BOM_RELEASE } from '@nexus/factory-domain/product/bom/permissions'
import { PRODUCT_STYLES_MANAGE, PRODUCT_STYLES_VIEW } from '@nexus/factory-domain/product/styles/permissions'
import type { MissingThing } from '@nexus/factory-domain/sales/portal-ordering/missing'
import type { CommandCaller } from '../../../core/command'
import { holderNamed } from '../../../platform/tasks/ask-holder'
import { foundBy, pricesFor } from '../pricelists/first-price'
import type { CustomerCatalogue } from './catalogue'

/**
 * Who changes a product of our whole range: the server asks the right over the company, so somebody held to some customers may too. They are named
 * last, and only for an order of a customer of theirs: nobody reads the name of another customer's person here.
 */
const SOLVERS: Readonly<Record<Exclude<MissingThing, 'NO_PRICE'>, Permission>> = { NOT_IN_USE: PRODUCT_BOM_RELEASE, NO_SIZES: PRODUCT_STYLES_MANAGE }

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
 * colour of it has a size in use, or it has no price for them and we typed none on its lines. Each with who can put it right: the person who reads it (`may`), or somebody by
 * name. The office's read alone; the customer's own page never says it. Facts only: whether there is a price, never an amount.
 */
export async function missingOf(
  caller: CommandCaller,
  actor: Actor,
  row: { readonly companyId: string; readonly partyId: string },
  lines: readonly { readonly id: string; readonly styleId: string | null; /** our own price of the line */ readonly handUnitPrice: unknown }[],
  catalogue: CustomerCatalogue,
): Promise<MissingOnLine[]> {
  const named = [...new Set(lines.flatMap((line) => (line.styleId && catalogue.factoryRange?.has(line.styleId) ? [line.styleId] : [])))]
  if (named.length === 0) return []
  const found = await caller.withClient(async (db) => {
    const styles = await db.style.findMany({ where: { id: { in: named } }, select: { id: true, code: true, name: true, status: true, sizes: true, brandPartyId: true }, orderBy: [{ code: 'asc' }, { id: 'asc' }] })
    const out: { readonly style: MissingOnLine['style']; readonly what: MissingThing }[] = []
    for (const { id, code, name, ...facts } of styles) {
      const today = await foundBy(db, { id, ...facts })
      const what: MissingThing[] = [...(today === 'DRAFT' ? (['NOT_IN_USE'] as const) : today === 'NO_SIZES' ? (['NO_SIZES'] as const) : []), ...(catalogue.priced.has(id) || lines.every((line) => line.styleId !== id || line.handUnitPrice !== null) ? [] : (['NO_PRICE'] as const))]
      out.push(...what.map((thing) => ({ style: { id, code, name }, what: thing })))
    }
    return out
  })
  const who = new Map<MissingThing, { readonly may: boolean; readonly who: string | null }>()
  for (const what of new Set(found.map((entry) => entry.what))) {
    if (what === 'NO_PRICE') {
      who.set(what, await pricesFor(caller, actor, row))
      continue
    }
    const { companyId, partyId } = row
    const rights: readonly Permission[] = [SOLVERS[what], PRODUCT_STYLES_VIEW]
    const may = rights.every((right) => can(actor, right, { companyId }))
    who.set(what, { may, who: may ? null : await holderNamed(caller, { permission: SOLVERS[what], also: [PRODUCT_STYLES_VIEW], roleFirst: 'production_manager', companyId, partyId, everyCustomerFirst: true }) })
  }
  return found.map(({ style, what }) => ({ style, lineIds: lines.flatMap((line) => (line.styleId === style.id && (what !== 'NO_PRICE' || line.handUnitPrice === null) ? [line.id] : [])), what, ...who.get(what)! }))
}
