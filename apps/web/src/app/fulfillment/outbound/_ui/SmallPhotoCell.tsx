'use client'

/**
 * Outbound v2 — an item in a 49 px grid row (boards O11PickLists, O13Batch, O15aPackHome, O15PackStation; KIT §T and
 * `.kit-ag`): a 32 px thumbnail beside the SKU (mono) over its words (title · variant, and what the screen adds).
 * The grid stays at its spacious density with `rows="two-line"` (49 px rows, 46 px header, 14 px cell padding, as the
 * boards); only the photo reads the compact size, through the DS grid density the Thumbnail already follows.
 */
import type { ReactNode } from 'react'
import { GridDensityProvider, IdentityCell } from '@/design-system/grid'

export interface SmallPhotoCellProps {
  image: string | null | undefined
  sku: string
  /** The line under the SKU as plain words (also its tooltip). */
  words?: string
  /** Drawn after the words (Pack home: the "+n more" trigger). */
  tail?: ReactNode
}

export function SmallPhotoCell({ image, sku, words, tail }: SmallPhotoCellProps) {
  const sub = words || tail ? <span title={words || undefined}>{words}{words && tail ? ' ' : null}{tail}</span> : undefined
  return (
    <GridDensityProvider value="compact">
      <IdentityCell image={image ?? null} title={<span className="nds-cell-sku" title={sku}>{sku}</span>} sub={sub} />
    </GridDensityProvider>
  )
}
