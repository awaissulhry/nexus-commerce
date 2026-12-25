'use client'

/**
 * Outbound v2 — an item in a 49 px grid row (boards O11PickLists, O13Batch, O15aPackHome, O15PackStation; KIT §T and
 * `.kit-ag`): a 32 px thumbnail beside the SKU (mono) over its words (title · variant, and what the screen adds).
 * The grid stays at its spacious density with `rows="two-line"` (49 px rows, 46 px header, 14 px cell padding, as the
 * boards); only the photo reads the compact size, through the DS grid density the Thumbnail already follows.
 */
import type { ReactNode } from 'react'
import { GridDensityProvider, IdentityCell } from '@/design-system/grid'
import s from './smallPhotoCell.module.css'

export interface SmallPhotoCellProps {
  image: string | null | undefined
  sku: string
  /** The line under the SKU: the name ends in "…" in a narrow column, the variant (colour, size) stays whole. */
  title?: string | null
  variant?: string | null
  /** Drawn after the words (Pack home: the "+n more" trigger). */
  tail?: ReactNode
}

export function SmallPhotoCell({ image, sku, title, variant, tail }: SmallPhotoCellProps) {
  const name = title?.trim() ?? ''
  const kind = variant?.trim() ?? ''
  const sub = name || kind || tail ? (
    <span className={s.line} title={[name, kind].filter(Boolean).join(' · ') || undefined}>
      {name && <span className={s.name}>{name}</span>}
      {kind && <span className={s.variant}>{name ? ' · ' : ''}{kind}</span>}
      {tail && <span className={s.tail}>{tail}</span>}
    </span>
  ) : undefined
  return (
    <GridDensityProvider value="compact">
      <IdentityCell image={image ?? null} title={<span className={`nds-cell-sku ${s.sku}`} title={sku}>{sku}</span>} sub={sub} />
    </GridDensityProvider>
  )
}
