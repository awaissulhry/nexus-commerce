'use client'

import { Ruler } from 'lucide-react'
import { useFloorWords } from '../../../lib/floor-words/FloorWords'
import { BASKET_NS } from '../parts'
import { sized } from '../../../lib/size'
import './check.css'

/** A size is a code of a few signs ("52", "XXL", "38/32"). A size that is words ("Made to measure") does not go into the small box at the end of a row: it stands on a line of its own. */
export const isSizeCode = (size: string | null | undefined): size is string => Boolean(size) && [...sized(size!)].length <= 6

/**
 * The size of the basket's garments, big: "Size 52" (the basket's head, and at the end of a row). Made to measure says that in its place:
 * the size its pattern starts from, read as the garment's size, would be sewn wrong.
 */
export function SizeChip({ size, toMeasure = false, stacked = false }: { readonly size: string; readonly toMeasure?: boolean; readonly stacked?: boolean }) {
  const fw = useFloorWords(BASKET_NS)
  if (toMeasure)
    return (
      <span className="fw-ck-size" data-measure="true" data-stacked={stacked ? 'true' : undefined}>
        <Ruler aria-hidden="true" />
        <span>{fw('design.toMeasure')}</span>
      </span>
    )
  return (
    <span className="fw-ck-size" data-stacked={stacked ? 'true' : undefined}>
      <span>{fw('check.size')}</span>
      <bdi>{sized(size)}</bdi>
    </span>
  )
}
