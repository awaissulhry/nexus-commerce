/**
 * What the sheet says when the mapping run did not fully answer (hub #295; wired 2026-12-24).
 *
 * The run has 8 seconds and may miss them on a cold server. The sheet still opens, but every cell a mapping rule fills
 * comes back empty — for the first load or two after a restart the mapped columns stood empty without a word, and a person
 * reads that as lost data. The sentence for it existed and nothing drew it. The sheet reads again by itself, and says so.
 */

export interface MappingMeta {
  productLevelOnly: boolean
  missingProductIds: string[]
  skippedReason: string | null
}

export interface MappingNotice {
  title: string
  text: string
  /** The server's own words, for the hover. */
  detail?: string
}

/** How often, and when, the sheet reads again by itself. After that only the button does. */
export const MAPPING_REREAD_MS = [4_000, 12_000] as const

export function mappingNotice(meta: MappingMeta | null | undefined, readsDone = 0): MappingNotice | null {
  if (!meta) return null
  const more = readsDone < MAPPING_REREAD_MS.length ? 'Nothing is lost: the sheet reads them again by itself.' : 'Nothing is lost. Press “Read again”, or go on: Publish works them out again.'
  // The run did not happen: every mapped cell is empty.
  if (meta.skippedReason) return { title: 'Values from your mapping rules are not here yet', text: `The cells they fill are empty for now. ${more}`, detail: meta.skippedReason }
  // It happened without some products: how many is what the read says.
  const missing = meta.missingProductIds.length
  if (missing) return { title: `Values from your mapping rules are missing on ${missing} ${missing === 1 ? 'product' : 'products'}`, text: more }
  return null
}
