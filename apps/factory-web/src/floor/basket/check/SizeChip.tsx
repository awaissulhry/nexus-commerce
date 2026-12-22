'use client'

import { useFloorWords } from '../../../lib/floor-words/FloorWords'
import { BASKET_NS } from '../parts'
import './check.css'

/** A size is a code of a few signs ("52", "XXL", "38/32"). A size that is words ("Made to measure") does not go into the small box at the end of a row: it stands on a line of its own. */
export const isSizeCode = (size: string | null | undefined): size is string => Boolean(size) && [...size!].length <= 6

/** The size of the basket's garments, big: "Size 52" (the basket's head, and at the end of a row). */
export function SizeChip({ size, stacked = false }: { readonly size: string; readonly stacked?: boolean }) {
  const fw = useFloorWords(BASKET_NS)
  return (
    <span className="fw-ck-size" data-stacked={stacked ? 'true' : undefined}>
      <span>{fw('check.size')}</span>
      <bdi>{size}</bdi>
    </span>
  )
}
