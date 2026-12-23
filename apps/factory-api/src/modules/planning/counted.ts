import { SMALL_THINGS, uncountedOf } from '@nexus/factory-domain/planning/mrp/counted'
import type { FactoryClient } from '@nexus/factory-db'
import type { CommandTx } from '../../core/command'

const NONE: ReadonlySet<string> = new Set()

/** What the rule reads of a material, and its name for who is told. */
export const COUNTED_ITEM = { id: true, name: true, kind: true, baseUom: true, sourcing: true, isPpeComponent: true } as const

/**
 * Which of these materials are not counted for the orders of a site (domain planning/mrp/counted). The plan (./inputs) says it of its own rows;
 * whoever compares a list with the stock beside the plan (the release of a work order, a kit) asks here, so that no two places disagree.
 */
export async function uncountedItems(db: Pick<FactoryClient | CommandTx, 'item' | 'itemPlanning'>, siteId: string, itemIds: readonly string[]): Promise<ReadonlySet<string>> {
  const ids = [...new Set(itemIds)]
  const small = ids.length === 0 ? [] : await db.item.findMany({ where: { id: { in: ids }, kind: { in: [...SMALL_THINGS] } }, select: COUNTED_ITEM })
  if (small.length === 0) return NONE
  return uncountedOf(small, await db.itemPlanning.findMany({ where: { siteId, itemId: { in: small.map((item) => item.id) } }, select: { itemId: true, method: true, safetyStock: true } }))
}
