'use client'

/**
 * The band of Products and of Listings: one 48 px row with the title, the area's pages as tabs that show, how fresh the page is,
 * and its buttons (DS `DetailHeader dense`). On a phone the tabs take a line of their own and the open one comes into sight.
 */
import { useEffect, useMemo, useRef, type MouseEvent, type ReactNode } from 'react'
import { Tabs, useNarrow, type TabLinkComponent } from '@/design-system/components'
import { DetailHeader } from '@/design-system/patterns'
import Link from '@/lib/workspaces/Link'
import { PrintHost } from '../_print/PrintHost'
import { FAMILIES, LISTINGS, PRODUCTS, TEXTS, UNFINISHED } from './places'
import { useTabCounts, type CountScope } from './tabCounts'
import s from './band.module.css'

export type ProductsTab = 'all' | 'unfinished' | 'families' | 'texts'
export type ListingsTab = 'products' | 'problems' | 'missing'

/** `onStay`: the page changes its own view without a new address in between; a click with a key (new tab) stays a link. */
function Strip({ label, active, tabs, onStay }: { label: string; active: string; tabs: Array<{ id: string; label: string; href: string; count?: number | null }>; onStay?: (id: string) => boolean }) {
  const narrow = useNarrow(), box = useRef<HTMLSpanElement>(null), stay = useRef(onStay)
  stay.current = onStay
  const linkAs = useMemo(() => {
    if (!onStay) return Link as unknown as TabLinkComponent
    const byHref = new Map(tabs.map((t) => [t.href, t.id]))
    return function StayLink({ onClick, ...rest }: { href: string; onClick?: (e: MouseEvent<HTMLAnchorElement>) => void }) {
      return <Link {...rest} onClick={(e: MouseEvent<HTMLAnchorElement>) => { onClick?.(e); if (e.defaultPrevented || e.button || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return; if (stay.current?.(byHref.get(rest.href) ?? '')) e.preventDefault() }} />
    } as unknown as TabLinkComponent
  }, [!!onStay, tabs.map((t) => t.href).join()]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!narrow) return
    const tab = box.current?.querySelector<HTMLElement>('[aria-current="page"]')
    if (tab?.parentElement) tab.parentElement.scrollLeft = tab.offsetLeft - 40
  }, [narrow, active])
  return <span ref={box} className={s.strip}><Tabs ariaLabel={label} overflow={narrow ? 'scroll' : undefined} linkAs={linkAs} active={active} tabs={tabs} /></span>
}
export function ProductsTabs({ active }: { active: ProductsTab }) {
  const n = useTabCounts()
  return <><Strip label="Products pages" active={active} tabs={[
    { id: 'all', label: 'All products', href: PRODUCTS }, { id: 'unfinished', label: 'Not finished', href: UNFINISHED, count: n.unfinished ?? null },
    { id: 'families', label: 'Families', href: FAMILIES }, { id: 'texts', label: 'AI texts', href: TEXTS },
  ]} /><PrintHost /></>
}
/** `base` and `scope`: the page is locked to a store (`/listings/amazon/it`): its tabs stay there and count that store alone. */
export function ListingsTabs({ active, base = LISTINGS, scope, problems, onStay }: { active: ListingsTab; base?: string; scope?: CountScope | null; problems?: number | null; onStay?: (id: string) => boolean }) {
  const n = useTabCounts(scope)
  return <><Strip label="Listings pages" active={active} onStay={onStay} tabs={[
    { id: 'products', label: 'Products', href: base }, { id: 'problems', label: 'Problems', href: `${base}?view=problems`, count: problems ?? n.problems ?? null },
    { id: 'missing', label: 'Not listed yet', href: `${base}?view=missing`, count: n.missing ?? null },
  ]} /><PrintHost /></>
}

export function TabsBand({ title, tabs, status, actions, phoneActions }: { title: string; tabs: ReactNode; status?: ReactNode; actions?: ReactNode; phoneActions?: ReactNode }) {
  const narrow = useNarrow()
  return <div className={s.band}><DetailHeader dense title={title} tabs={tabs} status={narrow ? undefined : status} actions={narrow ? phoneActions : actions} /></div>
}
