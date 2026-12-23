import type { Db } from '../options/store'
import type { LeatherState } from './leathers'
import { listedInstead } from './not-listed'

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
  const instead = await listedInstead(db, state.style.id, state.revision.id, asked.map((value) => value.id))
  return asked.flatMap((value) => {
    const cut = instead.get(value.id)
    return cut ? [{ valueId: value.id, name: value.name, nameI18n: value.nameI18n, cut }] : []
  })
}
