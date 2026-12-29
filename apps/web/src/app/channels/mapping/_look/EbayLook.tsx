'use client'

/** eBay look: the frame around our text on eBay (photos, details, policies), and the rules that give a look to many listings. The words come from the product. */
import { Tag, SegmentedControl } from '@/design-system/primitives'
import { EbayDescriptionStudio } from '@/app/products/[id]/edit/_studio/ebay-look/DescriptionStudio'
import { usePathname, useRouter, useSearchParams } from '@/lib/workspaces/navigation'
import { MappingFrame } from '../files/MappingViews'
import { OrderRules } from './OrderRules'
import s from './look.module.css'

export function EbayLook() {
  const search = useSearchParams(), router = useRouter(), pathname = usePathname()
  const part = search.get('part') === 'order' ? 'order' : 'look'
  const go = (next: string) => { const p = new URLSearchParams(search.toString()); p.set('view', 'look'); if (next === 'order') p.set('part', 'order'); else { p.delete('part'); p.delete('rule') } router.replace(`${pathname}?${p}`, { scroll: false }) }
  return (
    <MappingFrame>
      <div className={s.part}>
        <div className={s.pick}>
          <SegmentedControl ariaLabel="Part of the eBay look" size="sm" value={part} onChange={go} options={[{ value: 'look', label: 'Look of the text' }, { value: 'order', label: 'Rules for many listings' }]} />
          <Tag>Only eBay</Tag>
          {part === 'look' && <span className={s.lead}>A look puts photos, details and your policies around the text of a listing.</span>}
        </div>
        {part === 'order' ? <OrderRules /> : (
          <div className={s.studio}><EbayDescriptionStudio open embedded marketplace={search.get('market') ?? 'IT'} sampleProductId={search.get('product') ?? undefined} onClose={() => router.push('/channels/mapping')} /></div>
        )}
      </div>
    </MappingFrame>
  )
}
