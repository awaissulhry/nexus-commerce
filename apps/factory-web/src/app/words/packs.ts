import { FLOOR_PACK } from '../../floor/tasks/routes'
import { PACK_MARK } from '../../lib/i18n/pack-mark'

/**
 * Word lists that a door needs all before its first page: they come as one file, not one by one (sixty ways there and back on a slow line, before the
 * floor could be pressed). The door names its pack where it asks for the lists (`useListsHere(…, { pack: 'floor' })`). There is a fixed number of them.
 */
const PACKS: Readonly<Record<string, readonly string[]>> = { floor: FLOOR_PACK }

/** The lists of the pack with this address, or null: the address names a list. */
export const packOf = (name: string): readonly string[] | null => (name.startsWith(PACK_MARK) ? (PACKS[name.slice(PACK_MARK.length)] ?? null) : null)
