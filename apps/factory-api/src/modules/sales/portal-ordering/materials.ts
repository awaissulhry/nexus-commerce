import type { FactoryClient } from '@nexus/factory-db'
import type { CommandTx } from '../../../core/command'

/**
 * owr-s2-9 (web C's ask, walk 106: a "New: <kind>" line's Material select; LF2/shared-asks.md S2-web C owr-s2-12): the leathers the
 * customer may pick on its draft — the ACTIVE values of the ACTIVE option groups that take a MATERIAL, named on a product it may order
 * (a style of its own label or of our own collection, the group ACTIVE on it), by name in the reader's language, each once, A → Z.
 * `styleIds`: at the customer's own door only the products it may name (./catalogue namedByCustomer): a leather of a product nobody labelled
 * may be another customer's.
 * Names only: never a price, a material cost or a surcharge (the money of a leather stays the ONE price function's, S4).
 * Read in the tenant's scope for the draft's party (the brand wall: another customer's own label never lends its leathers).
 */

type Reader = FactoryClient | CommandTx

export interface DraftMaterial {
  readonly id: string
  readonly name: string
}

export async function materialsOf(db: Reader, partyId: string, locale: 'it' | 'en', styleIds?: ReadonlySet<string>): Promise<DraftMaterial[]> {
  const links = await db.styleOptionGroup.findMany({
    where: { status: 'ACTIVE', style: { OR: [{ brandPartyId: null }, { brandPartyId: partyId }] }, ...(styleIds ? { styleId: { in: [...styleIds] } } : {}), group: { is: { takes: 'MATERIAL', status: 'ACTIVE' } } },
    select: { groupId: true },
  })
  const groupIds = [...new Set(links.map((link) => link.groupId))]
  if (groupIds.length === 0) return []
  const values = await db.optionValue.findMany({ where: { groupId: { in: groupIds }, status: 'ACTIVE' }, select: { id: true, name: true, nameI18n: true } })
  const named = values.map((value) => {
    const words = value.nameI18n !== null && typeof value.nameI18n === 'object' && !Array.isArray(value.nameI18n) ? (value.nameI18n as Record<string, unknown>)[locale] : undefined
    return { id: value.id, name: typeof words === 'string' && words.trim() !== '' ? words.trim() : value.name }
  })
  return [...new Map(named.map((value) => [value.id, value])).values()].sort((a, b) => a.name.localeCompare(b.name) || (a.id < b.id ? -1 : 1))
}
