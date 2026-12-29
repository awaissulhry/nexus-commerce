import type { ChecklistCode } from './rules'
import type { PointAnswers, PointTile } from './tiles'

/**
 * Which points of the final check a garment can have at all (pure). A check asks only what this garment has, and what it has not is
 * written "not on this garment": a record never says "good" of a thing that is not there.
 *
 *   it protects           everything is asked, always: also what its list of materials forgot. The same while nobody said that it does not.
 *   it does not protect   somebody who keeps the declarations said so (product/styles protects): it has no class label, no CE mark, no
 *                         protectors, and no reflective parts that a check looks at.
 *   and no zips           its materials are written too, and there is no trim, no hardware and no made part among them. Without a list
 *                         of materials nobody knows: the zips are asked.
 *
 * The label's other points (size, care, fibres, parts of animal origin) are the law of every garment: they are always asked.
 */
export interface GarmentFacts {
  /** product/styles protects: also true while nobody said it. */
  readonly protects: boolean
  /** The kinds of the materials of the version it is made to; null: no material is written. */
  readonly kinds: ReadonlySet<string> | null
}

export const PROTECTIVE_POINTS: readonly ChecklistCode[] = Object.freeze(['EN17092_CLASS_LABEL', 'CE_MARK', 'REFLECTIVES', 'ARMOUR_FITTED'] as const)
const MAY_CLOSE: readonly string[] = ['TRIM', 'HARDWARE', 'COMPONENT']

export function pointsNotOnIt({ protects, kinds }: GarmentFacts): ChecklistCode[] {
  if (protects) return []
  return [...PROTECTIVE_POINTS, ...(kinds !== null && !MAY_CLOSE.some((kind) => kinds.has(kind)) ? (['ZIPS'] as const) : [])]
}

/** The tiles without those points; a tile with none left is not asked. */
export const tilesOnIt = (tiles: readonly PointTile[], notOnIt: readonly ChecklistCode[]): PointTile[] =>
  notOnIt.length === 0 ? [...tiles] : tiles.flatMap((tile) => {
    const points = tile.points.filter((point) => !notOnIt.includes(point))
    return points.length === 0 ? [] : [{ ...tile, points }]
  })

/** The answers with those points "not on this garment", whatever was ticked. */
export const withNotOnIt = (answered: PointAnswers, notOnIt: readonly string[]): PointAnswers => (notOnIt.length === 0 ? answered : new Map([...answered, ...notOnIt.map((code) => [code, null] as const)]))
