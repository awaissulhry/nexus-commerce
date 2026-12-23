import type { FactoryClient } from '@nexus/factory-db'
import { ForbiddenError } from '@nexus/factory-domain/core/errors'
import { can } from '@nexus/factory-domain/core/permissions'
import { isOfAnotherBrand, MATERIAL_CHOICES_MAX, type BrandName, type MaterialChoice, type MaterialTies } from '@nexus/factory-domain/product/materials/pick'
import { PRODUCT_BOM_MANAGE } from '@nexus/factory-domain/product/bom/permissions'
import { PRODUCT_MATERIALS_PICK, PRODUCT_MATERIALS_VIEW } from '@nexus/factory-domain/product/materials/permissions'
import type { CommandCaller, CommandTools, CommandTx } from '../../../core/command'
import { actorOf, type RequestContext } from '../../../core/context'
import { styleScope } from '../styles/store'
import { contextOf } from './store'

/**
 * GET /product/styles/:styleId/material-choices: the materials a person may put into THIS product without reading the library (factory-domain
 * product/materials/pick: name, code, units, colours; no other column is ever read here). The product is read first, by the wall every read of a product
 * has: a designer sees only the products they were given. A material of another brand is not in the answer, and `assertMayTake` refuses its id when a
 * line names it.
 */
type Reader = FactoryClient | CommandTx
interface Product {
  readonly id: string
  readonly companyId: string | null
  readonly brandPartyId: string | null
}
const COLUMNS = { id: true, code: true, name: true, kind: true, baseUom: true, consumptionUom: true } as const

/** Which of these materials belong to another brand than the product's. */
export async function othersMaterials(db: Reader, product: Pick<Product, 'brandPartyId'>, materials: readonly { readonly id: string; readonly name: string; readonly code: string; readonly kind: string }[]): Promise<Set<string>> {
  if (materials.length === 0) return new Set()
  const itemId = { in: materials.map((material) => material.id) }
  const lots = await db.lot.findMany({ where: { itemId }, select: { itemId: true, ownerPartyId: true }, distinct: ['itemId', 'ownerPartyId'] })
  const lines = await db.bomLine.findMany({ where: { itemId }, select: { itemId: true, customerSuppliedByPartyId: true, revision: { select: { style: { select: { brandPartyId: true } } } } } })
  const expected = await db.customerMaterial.findMany({ where: { itemId }, select: { itemId: true, partyId: true }, distinct: ['itemId', 'partyId'] })
  const customers: BrandName[] = (await db.party.findMany({ where: { roles: { has: 'CUSTOMER' } }, select: { id: true, code: true, legalName: true, tradeName: true } })).map((party) => ({ id: party.id, names: [party.legalName, party.tradeName ?? '', party.code] }))
  const some = (ids: readonly (string | null)[]): string[] => [...new Set(ids.filter((id): id is string => id !== null))]
  return new Set(
    materials
      .filter((material) => {
        const [own, used] = [lots.filter((lot) => lot.itemId === material.id), lines.filter((line) => line.itemId === material.id)]
        const ties: MaterialTies = {
          kind: material.kind as MaterialTies['kind'],
          name: material.name,
          code: material.code,
          sentBy: some([...own.map((lot) => lot.ownerPartyId), ...used.map((line) => line.customerSuppliedByPartyId), ...expected.filter((row) => row.itemId === material.id).map((row) => row.partyId)]),
          ours: own.some((lot) => lot.ownerPartyId === null) || used.some((line) => line.customerSuppliedByPartyId === null),
          usedFor: used.map((line) => line.revision.style.brandPartyId),
        }
        return isOfAnotherBrand(ties, product.brandPartyId, customers)
      })
      .map((material) => material.id),
  )
}

export async function materialChoices(caller: CommandCaller, product: Product, q: string | undefined): Promise<{ readonly materials: MaterialChoice[] }> {
  if (!can(actorOf(contextOf(caller)), PRODUCT_MATERIALS_PICK, styleScope(product))) throw new ForbiddenError()
  const words = q?.trim()
  return caller.withClient(async (db) => {
    const found = await db.item.findMany({
      where: {
        status: 'ACTIVE',
        kind: { not: 'FINISHED' },
        // Every company's, and the product's own company's.
        OR: [{ companyId: null }, ...(product.companyId === null ? [] : [{ companyId: product.companyId }])],
        // Never by the supplier's article code: a search that finds it would say it.
        ...(words ? { AND: { OR: [{ code: { contains: words, mode: 'insensitive' as const } }, { name: { contains: words, mode: 'insensitive' as const } }] } } : {}),
      },
      select: COLUMNS,
      orderBy: [{ code: 'asc' }, { id: 'asc' }],
      // More than are shown: some of them may belong to another brand.
      take: MATERIAL_CHOICES_MAX * 5,
    })
    const others = await othersMaterials(db, product, found)
    const shown = found.filter((material) => !others.has(material.id)).slice(0, MATERIAL_CHOICES_MAX)
    const colours = await db.itemColour.findMany({ where: { itemId: { in: shown.map((material) => material.id) }, status: 'ACTIVE' }, select: { id: true, itemId: true, code: true, name: true, colour: { select: { hex: true } } }, orderBy: [{ code: 'asc' }, { id: 'asc' }] })
    return {
      materials: shown.map((material) => ({
        ...material,
        kind: material.kind as MaterialChoice['kind'],
        colours: colours.filter((colour) => colour.itemId === material.id).map(({ id, code, name, colour }) => ({ id, code, name, hex: colour?.hex ?? null })),
      })),
    }
  })
}

/** Reads every material, with its supplier and its days: who reads the library, and who keeps the lists of materials (they say on a line who supplies it). */
export const readsLibrary = (context: RequestContext, companyId: string | null): boolean =>
  can(actorOf(context), PRODUCT_MATERIALS_VIEW, { companyId }) || can(actorOf(context), PRODUCT_BOM_MANAGE, { companyId })

/** A line names a material: who does not read the library takes only what the search would find for this product, else it is as unknown as a wrong id. */
export async function mayTake({ tx, context }: Pick<CommandTools, 'tx' | 'context'>, product: Pick<Product, 'id' | 'companyId'>, materialId: string): Promise<boolean> {
  if (context.audience !== 'office' || readsLibrary(context, product.companyId)) return true
  const material = await tx.item.findUnique({ where: { id: materialId }, select: COLUMNS })
  if (material === null) return false
  const { brandPartyId } = await tx.style.findUniqueOrThrow({ where: { id: product.id }, select: { brandPartyId: true } })
  return !(await othersMaterials(tx, { brandPartyId }, [material])).has(material.id)
}
