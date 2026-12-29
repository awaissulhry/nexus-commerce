'use client'

/**
 * The head of every advertising page: a band from edge to edge, as on the product page of Commerce. A button at its left
 * opens the second menu (only in a part that has one, `menu.ts`), then the crumbs, the title, the page's own controls,
 * and under them the bar "Where" of a page that follows it.
 *
 *   AdsBand   the band around any page head; a page that is built new gets it from `AdsPage`.
 *   AdsTrail  only the crumbs and the button, for a page of today that draws its own title (`TRAIL_ONLY`).
 */
import { useEffect, useState, type ReactNode } from 'react'
import { PageHeader } from '@/design-system/patterns/PageHeader'
import { WorkspaceSubheader, type WorkspaceSubheaderProps } from '@/design-system/patterns/WorkspaceSubheader'
import { Breadcrumbs } from '@/design-system/patterns/shell'
import { usePathname, useSearchParams } from '@/lib/workspaces/navigation'
import { useAreaNavigate } from '@/lib/workspaces/useAreaChrome'
import { useWorkspaceHref } from '@/lib/workspaces/useWorkspace'
import { useOnlyChannel, useWhereForLinks } from '../_where/WhereProvider'
import { hrefWithWhere } from '../_where/whereModel'
import { AdsLink } from './AdsLink'
import { useFrameFacts } from './FrameFacts'
import { carryQuery, carryTabs } from '../rules-automation/_shared/scopeFilter/scopeFilterModel'
import { crumbsAt, followsWhere, rowAt, secondMenu, type AdsRow } from './menu'
import styles from './frame.module.css'

/** The top bar and the rail of this frame, which the menu opens beside. */
function useChrome(): WorkspaceSubheaderProps['chrome'] {
  const [chrome, setChrome] = useState<WorkspaceSubheaderProps['chrome']>()
  useEffect(() => setChrome({ header: document.querySelector<HTMLElement>('.nds-topbar'), primaryNavigation: document.querySelector<HTMLElement>('.h10-rail') }), [])
  return chrome
}

export function AdsBand({ header, bar }: { header: ReactNode; bar?: ReactNode }) {
  // The menu draws its links itself: they get the business here, so a copied one keeps it.
  const inBusiness = useWorkspaceHref()
  const path = usePathname() ?? ''
  const { counts } = useFrameFacts()
  const where = useWhereForLinks(), onlyEbay = useOnlyChannel('ebay')
  const chrome = useChrome()
  const navigate = useAreaNavigate()
  // Bids, Keyword harvest and Negative targeting share a filter: a step from one to another keeps its picks.
  const carry = carryQuery(new URLSearchParams(useSearchParams()?.toString() ?? '')), here = rowAt(path)?.row.id ?? ''
  const href = (row: AdsRow) => {
    const to = carryTabs([{ id: row.id, href: row.href }], here, carry)[0]!.href
    return inBusiness(where && followsWhere(row.href) ? hrefWithWhere(to, where) : to)
  }
  const menu = secondMenu(path, counts, { icon: (Icon) => <Icon size={16} aria-hidden />, href }, onlyEbay)
  const head = <>{header}{bar && <div className={styles.barSlot}>{bar}</div>}</>
  return (
    <div className={styles.band} data-ads-band="" data-menu={menu ? '' : undefined}>
      {menu
        ? <WorkspaceSubheader chrome={chrome} navigationLabel={`${menu.title} navigation`} title={menu.title} groups={menu.groups} onNavigate={navigate} header={head} />
        : <div className="nds-workspace-subheader"><div className="nds-workspace-subheader-main">{head}</div></div>}
    </div>
  )
}

/** "Advertising › Rules & automation › Bids". `own` names a page that is no row of the menu ("New rule"). */
export function AdsCrumbs({ own }: { own?: string }) {
  return <Breadcrumbs items={crumbsAt(usePathname() ?? '', own, useOnlyChannel('ebay'))} LinkComponent={AdsLink} />
}

export interface AdsPageHeadProps {
  title: ReactNode
  /** One sentence: what the page is for. */
  subtitle?: ReactNode
  actions?: ReactNode
  /** The last crumb, when the page is no row of the menu. */
  crumb?: string
}
/**
 * `today`: the head of a page of today. Its menus open inside the row of controls, which on a phone would cut them off if
 * the row slid sideways as a new page's does; so there the controls wrap, as they did.
 */
export function AdsPageHead({ title, subtitle, actions, crumb, bar, today }: AdsPageHeadProps & { bar?: ReactNode; today?: boolean }) {
  return <AdsBand header={<PageHeader phoneCompact={!today} eyebrow={<AdsCrumbs own={crumb} />} title={title} subtitle={subtitle} actions={actions} />} bar={bar} />
}

/** The head a page of today draws itself (a campaign with its "Back" and its badges), in the band. */
export function AdsOwnHead({ children }: { children: ReactNode }) {
  return <AdsBand header={<div className={styles.ownHead}>{children}</div>} />
}

export function AdsTrail() {
  return <AdsBand header={<div className={styles.trail}><AdsCrumbs /></div>} />
}
