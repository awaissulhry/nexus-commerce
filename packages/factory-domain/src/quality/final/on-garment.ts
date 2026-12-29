import type { ChecklistCode } from './rules'
import type { NotThere, PointAnswers, PointTile } from './tiles'

/**
 * Which points of the final check a garment can have at all (pure). A check asks only what this garment has, and what it has not is
 * written "not on this garment": a record never says "good" of a thing that is not there.
 *
 *   it protects           everything is asked, always: also what its list of materials forgot. The same while nobody said that it does not,
 *                         and while a part that protects is on its list: then the answer and the garment do not agree, and somebody looks.
 *   it does not protect   somebody who keeps the declarations said so (product/styles protects): it has no class label, no CE mark, no
 *                         protectors, and no reflective parts that a check looks at.
 *   and no zips           it is no garment that opens (a jacket, trousers, a suit, a vest, gloves are always asked: a list may be half
 *                         written), its materials are written, and there is no trim, no hardware and no made part among them.
 *
 * The label's other points (size, care, fibres, parts of animal origin) are the law of every garment: they are always asked.
 */
export interface GarmentFacts {
  /** product/styles protects: also true while nobody said it. */
  readonly protects: boolean
  /** The kinds of the materials of the version it is made to; null: no material is written. */
  readonly kinds: ReadonlySet<string> | null
  /** One of those materials is a part that protects (Item.isPpeComponent), whatever its kind. */
  readonly protectivePart?: boolean
  /** Style.productType: OTHER is no jacket, trousers, suit, vest or gloves. */
  readonly productType: string
}

export const PROTECTIVE_POINTS: readonly ChecklistCode[] = Object.freeze(['EN17092_CLASS_LABEL', 'CE_MARK', 'REFLECTIVES', 'ARMOUR_FITTED'] as const)
const MAY_CLOSE: readonly string[] = ['TRIM', 'HARDWARE', 'COMPONENT']
/** Why such a point has no answer, in the record: nobody was asked, which is not "somebody looked, and there is none". */
export const NOT_ASKED_NOTE = 'Non protegge: non chiesto · Does not protect: not asked'
export const NO_ZIPS_NOTE = 'Nessuna chiusura nei materiali: non chiesto · No zip in its materials: not asked'

export function pointsNotOnIt({ protects, kinds, protectivePart = false, productType }: GarmentFacts): ChecklistCode[] {
  if (protects || protectivePart || kinds?.has('PROTECTOR')) return []
  return [...PROTECTIVE_POINTS, ...(productType === 'OTHER' && kinds !== null && !MAY_CLOSE.some((kind) => kinds.has(kind)) ? (['ZIPS'] as const) : [])]
}

/** The tiles without those points; a tile with none left is not asked. */
export const tilesOnIt = (tiles: readonly PointTile[], notOnIt: readonly ChecklistCode[]): PointTile[] =>
  notOnIt.length === 0 ? [...tiles] : tiles.flatMap((tile) => {
    const points = tile.points.filter((point) => !notOnIt.includes(point))
    return points.length === 0 ? [] : [{ ...tile, points }]
  })

/** Those points as the record keeps them: not there, and why nobody was asked. */
export const notAsked = (notOnIt: readonly ChecklistCode[]): NotThere[] => [
  { codes: notOnIt.filter((code) => code !== 'ZIPS'), note: NOT_ASKED_NOTE },
  { codes: notOnIt.filter((code) => code === 'ZIPS'), note: NO_ZIPS_NOTE },
]

/** The answers with those points "not on this garment", whatever was ticked. */
export const withNotOnIt = (answered: PointAnswers, notOnIt: readonly string[]): PointAnswers => (notOnIt.length === 0 ? answered : new Map([...answered, ...notOnIt.map((code) => [code, null] as const)]))
