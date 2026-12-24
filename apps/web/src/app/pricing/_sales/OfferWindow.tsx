'use client'

/** "New sale" and its two sisters behind one switch: a lower price for some days, buy more pay less (eBay), a new price that stays. */
import { useState } from 'react'
import { SegmentedControl } from '@/design-system/primitives'
import { BuyMoreWindow } from './BuyMoreWindow'
import { PlannedWindow } from './PlannedWindow'
import type { PickedProduct } from './ProductPicker'
import { SaleWindow, type SaleStart } from './SaleWindow'

export type OfferKind = 'sale' | 'more' | 'planned'
export function OfferWindow({ first = 'sale', products = [], ebay, sale, onClose, onSent }: {
  first?: OfferKind; products?: PickedProduct[]; /** The business sells on eBay: only there "Buy more" exists. */ ebay: boolean; sale?: Omit<SaleStart, 'products'>; onClose: () => void; onSent: () => void
}) {
  const [kind, setKind] = useState<OfferKind>(first)
  // The list to choose from opens by itself once, not at each press of the switch.
  const [pick, setPick] = useState(products.length === 0)
  const kinds = <SegmentedControl size="sm" ariaLabel="What kind of offer" value={kind} onChange={(v) => { setPick(false); setKind(v as OfferKind) }} options={[{ value: 'sale', label: 'Lower price' }, ...(ebay ? [{ value: 'more', label: 'Buy more' }] : []), { value: 'planned', label: 'Price on a day' }]} />
  const shared = { kinds, onClose, onSent }
  if (kind === 'more') return <BuyMoreWindow {...shared} products={products} />
  if (kind === 'planned') return <PlannedWindow {...shared} start={{ products, day: sale?.firstDay, pick }} />
  return <SaleWindow {...shared} start={{ ...sale, products, pick }} />
}
