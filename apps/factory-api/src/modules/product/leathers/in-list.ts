import { cutInstead } from '@nexus/factory-domain/product/leathers/rules'
import type { Db } from '../options/store'
import type { LeatherState } from './leathers'

/**
 * The leathers a customer can pick though the list of materials does not follow the pick: ordered in one leather, cut in another, and nobody is
 * told. Said on the product's page (./leathers.ts viewOf) and before the print (production/print-start/materials.ts). Names only.
 */
export interface LeatherNotInList {
  readonly valueId: string
  readonly name: string
  readonly nameI18n: Readonly<Record<string, string>> | null
  /** The leathers of the list, which are cut instead; empty: the list has none. */
  readonly cut: readonly string[]
}

/** Of these values of the product's leathers (none named: every one that can be picked), the ones its list does not follow. */
export async function leathersNotInList(db: Db, state: LeatherState, valueIds?: ReadonlySet<string>): Promise<LeatherNotInList[]> {
  const offer = state.groupOf?.offer ?? null
  const asked = state.values.filter((value) => (valueIds ? valueIds.has(value.id) : value.status === 'ACTIVE' && offer?.status === 'ACTIVE'))
  if (state.revision === null || asked.length === 0) return []
  const lines = await db.bomLine.findMany({ where: { revisionId: state.revision.id }, select: { itemId: true, optionValueId: true }, orderBy: [{ seq: 'asc' }, { id: 'asc' }] })
  if (lines.length === 0) return []
  const items = new Map((await db.item.findMany({ where: { id: { in: [...new Set(lines.map((line) => line.itemId))] } }, select: { id: true, name: true, kind: true } })).map((item) => [item.id, item]))
  const added = await db.optionEffect.findMany({ where: { valueId: { in: asked.map((value) => value.id) }, kind: 'BOM_ADD' }, select: { valueId: true, itemId: true } })
  const leathersAdded = new Set((await db.item.findMany({ where: { id: { in: added.flatMap((effect) => (effect.itemId ? [effect.itemId] : [])) }, kind: 'LEATHER' }, select: { id: true } })).map((item) => item.id))
  const effects = [...state.effects.map((effect) => ({ valueId: effect.valueId, targetItemId: effect.targetItemId, adds: false })), ...added.map((effect) => ({ valueId: effect.valueId, targetItemId: null, adds: effect.itemId !== null && leathersAdded.has(effect.itemId) }))]
  const list = lines.flatMap((line) => {
    const item = items.get(line.itemId)
    return item ? [{ itemId: item.id, name: item.name, leather: item.kind === 'LEATHER', optionValueId: line.optionValueId }] : []
  })
  return asked.flatMap((value) => {
    const cut = cutInstead({ valueId: value.id, itemId: value.itemId, name: value.name, isDefault: value.id === offer?.defaultValueId }, list, effects)
    return cut === null ? [] : [{ valueId: value.id, name: value.name, nameI18n: value.nameI18n, cut }]
  })
}
