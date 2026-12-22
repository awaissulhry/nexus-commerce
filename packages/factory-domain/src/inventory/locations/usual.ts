import type { DefaultPurpose, HeldItemKind } from '../locations-depth/kinds'
import type { LocationKind, LocationStatus } from './rules'

/**
 * The places a plant starts with, one of each and each only where the site has none that does its work: a delivery needs a dock, goods that
 * wait for quality (and a hold) their own shelf, material a store it is put away in and taken from, finished pieces their place. Without
 * them receiving stops and nothing says where a thing lies. "Fill in the usual things" makes them; more places, zones and bins are added
 * under Warehouse › Locations. Pure.
 */
export interface UsualPlace {
  /** The site has this place already when an active place of one of these kinds is there. */
  readonly does: readonly LocationKind[]
  readonly kind: LocationKind
  /** The code its label carries. */
  readonly code: string
  readonly name: { readonly en: string; readonly it: string }
  /** What it is the usual place for (a kind of goods, or null: all that has no place of its own), where the site named none. */
  readonly defaults: readonly { readonly purpose: DefaultPurpose; readonly itemKind: HeldItemKind | null }[]
}

export const USUAL_PLACES = [
  { does: ['RECEIVING'], kind: 'RECEIVING', code: 'GOODS-IN', name: { en: 'Goods in', it: 'Arrivo merci' }, defaults: [{ purpose: 'RECEIVING', itemKind: null }] },
  { does: ['QUARANTINE'], kind: 'QUARANTINE', code: 'HOLD', name: { en: 'On hold', it: 'In attesa' }, defaults: [{ purpose: 'QUALITY', itemKind: null }] },
  {
    does: ['WAREHOUSE', 'ZONE', 'BIN', 'BULK', 'PICK_FACE'],
    kind: 'WAREHOUSE',
    code: 'STORE',
    name: { en: 'Store', it: 'Magazzino' },
    defaults: [
      { purpose: 'PUT_AWAY', itemKind: null },
      { purpose: 'ISSUE', itemKind: null },
      { purpose: 'RETURN', itemKind: null },
    ],
  },
  { does: ['FINISHED_GOODS'], kind: 'FINISHED_GOODS', code: 'FINISHED', name: { en: 'Finished goods', it: 'Prodotti finiti' }, defaults: [{ purpose: 'PUT_AWAY', itemKind: 'FINISHED' }] },
] as const satisfies readonly UsualPlace[]

/** The name of a usual place in the reader's language: a site is given it in the language of its company, a list is read in one's own. */
export function usualPlaceName(name: string, locale: 'en' | 'it'): string {
  return (USUAL_PLACES as readonly UsualPlace[]).find((place) => place.name.en === name || place.name.it === name)?.name[locale] ?? name
}

/** The usual places a site lacks, in this order. An archived place takes no goods, so it does not count. */
export function missingPlaces(places: readonly { readonly kind: LocationKind; readonly status: LocationStatus }[]): readonly UsualPlace[] {
  const has = new Set(places.filter((place) => place.status === 'ACTIVE').map((place) => place.kind))
  return (USUAL_PLACES as readonly UsualPlace[]).filter((usual) => !usual.does.some((kind) => has.has(kind)))
}

/** A code of the site that is free: the place's own, else with -2, -3 … (a code is given once at a site, also an archived one's). */
export function freePlaceCode(code: string, taken: ReadonlySet<string>): string {
  if (!taken.has(code)) return code
  for (let n = 2; ; n++) if (!taken.has(`${code}-${n}`)) return `${code}-${n}`
}
