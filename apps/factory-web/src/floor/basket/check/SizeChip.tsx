'use client'

import { Ruler } from 'lucide-react'
import { useFloorWords } from '../../../lib/floor-words/FloorWords'
import { BASKET_NS } from '../parts'
import './check.css'

/**
 * The size of the basket's garments, big: "Size 52" (the basket's head, and at the end of a row). Made to measure says that in its place:
 * the size its pattern starts from, read as the garment's size, would be sewn wrong.
 */
export function SizeChip({ size, toMeasure = false, stacked = false }: { readonly size: string; readonly toMeasure?: boolean; readonly stacked?: boolean }) {
  const fw = useFloorWords(BASKET_NS)
  if (toMeasure) return <span className="fw-ck-size" data-measure="true">{fw('design.toMeasure')}</span>
  if (toMeasure)
    return (
      <span className="fw-ck-size" data-measure="true" data-stacked={stacked ? 'true' : undefined}>
        <Ruler aria-hidden="true" />
        <span>{fw('measure.chip')}</span>
      </span>
    )
  return (
    <span className="fw-ck-size" data-stacked={stacked ? 'true' : undefined}>
      <span>{fw('check.size')}</span>
      <bdi>{size}</bdi>
    </span>
  )
}
