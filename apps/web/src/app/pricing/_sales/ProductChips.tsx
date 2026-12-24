'use client'

/** The products of a sale, a "buy more" offer or a price change: one line each, with "take out". */
import { X } from 'lucide-react'
import { Thumbnail } from '@/design-system/components'
import { GridDensityProvider } from '@/design-system/grid'
import { Button, Skeleton } from '@/design-system/primitives'
import type { PickedProduct } from './ProductPicker'
import s from './sale.module.css'

export function ProductChips({ products, touch, onChange }: { products: PickedProduct[] | null; touch: boolean; onChange: (next: PickedProduct[]) => void }) {
  if (products === null) return <Skeleton height={32} />
  if (!products.length) return <span className={s.muted}>No product yet. Press “Add products”.</span>
  return (
    <GridDensityProvider value="compact"><div className={s.chips}>
      {products.map((p) => (
        <span key={p.id} className={s.product}>
          <Thumbnail src={p.photo} alt="" />
          <span className={s.productName}><b title={p.name}>{p.name}</b><small>{[p.colour, p.size].filter(Boolean).join(', ')}</small></span>
          <Button variant="quiet" size="sm" touch={touch} className={s.takeOut} aria-label={`Take out ${p.name}${p.colour ? `, ${p.colour}` : ''}${p.size ? `, ${p.size}` : ''}`} onClick={() => onChange(products.filter((q) => q.id !== p.id))}><X size={13} aria-hidden /></Button>
        </span>
      ))}
    </div></GridDensityProvider>
  )
}
