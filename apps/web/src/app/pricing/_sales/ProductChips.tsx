'use client'

/** The products of a sale, a "buy more" offer or a price change: one line each, with "take out". */
import { useEffect, useRef } from 'react'
import { X } from 'lucide-react'
import { Thumbnail } from '@/design-system/components'
import { GridDensityProvider } from '@/design-system/grid'
import { Button, Skeleton } from '@/design-system/primitives'
import type { PickedProduct } from './ProductPicker'
import { lostWords } from './savedProducts'
import s from './sale.module.css'

export function ProductChips({ products, lost = [], lostIs, touch, onChange, onLost }: {
  products: PickedProduct[] | null; touch: boolean; onChange: (next: PickedProduct[]) => void
  /** Saved, and not in the list any more: they stay saved until a person takes them out. */
  lost?: readonly string[]; /** What `lost` holds, when it is no product: "SKU". It is then named. */ lostIs?: string; onLost?: (next: string[]) => void
}) {
  // The line that was taken out had the focus: it goes to the line that stands there now; from an empty list to "Add products", the last button of this field.
  const box = useRef<HTMLDivElement>(null), empty = useRef<HTMLSpanElement>(null), taken = useRef<number | null>(null)
  useEffect(() => {
    if (taken.current === null) return
    const buttons = box.current?.querySelectorAll('button')
    ;(buttons?.length ? buttons[Math.min(taken.current, buttons.length - 1)] : [...empty.current?.parentElement?.querySelectorAll('button') ?? []].at(-1) ?? empty.current)?.focus()
    taken.current = null
  })
  if (products === null) return <Skeleton height={32} />
  if (!products.length && !lost.length) return <span ref={empty} tabIndex={-1} className={s.muted}>No product yet. Press “Add products”.</span>
  return (
    <GridDensityProvider value="compact"><div ref={box} className={s.chips}>
      {products.map((p, i) => (
        <span key={p.id} className={s.product}>
          <Thumbnail src={p.photo} alt="" />
          <span className={s.productName}><b title={p.name}>{p.name}</b><small>{[p.colour, p.size].filter(Boolean).join(', ')}</small></span>
          <Button variant="quiet" size="sm" touch={touch} className={s.takeOut} aria-label={`Take out ${p.name}${p.colour ? `, ${p.colour}` : ''}${p.size ? `, ${p.size}` : ''}`} onClick={() => { taken.current = i; onChange(products.filter((q) => q.id !== p.id)) }}><X size={13} aria-hidden /></Button>
        </span>
      ))}
      {lost.length > 0 && (
        <span className={s.product}>
          <Thumbnail src={null} alt="" />
          <span className={s.productName} data-lost=""><b title={lostIs ? lost.join(', ') : undefined}>{lostWords(lost.length, lostIs)}</b></span>
          {onLost && <Button variant="quiet" size="sm" touch={touch} className={s.takeOut} aria-label={`Take out what is not in this list any more: ${lostWords(lost.length, lostIs)}`} onClick={() => { taken.current = products.length; onLost([]) }}><X size={13} aria-hidden /></Button>}
        </span>
      )}
    </div></GridDensityProvider>
  )
}
