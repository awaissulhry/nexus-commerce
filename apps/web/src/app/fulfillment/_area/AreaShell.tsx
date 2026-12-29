'use client'

/**
 * ISR v2 W0-2 — the frame of every page of a fulfillment area (Outbound, Inbound, Stock, Replenishment), lifted from
 * Outbound v2's OutboundShell (board O01FrameMenu). Each area's `layout.tsx` wraps its pages in it.
 *
 * The DS `AreaFrame` with the area's `WorkspaceSubheader` band: the menu is ONE button right before the page title that
 * opens the area's pages as a drawer, and the page's PageHeader — crumbs, title, subtitle, actions — is drawn inside the
 * band. Menu rows, crumbs, title and frame kind all come from the area's route table (`areaRoutes.ts`), so the server
 * draws the right frame before the page says anything.
 *
 * Pages never draw their own header: they render `<AreaPage title subtitle actions kind crumb>`, which hands the header
 * to this shell through context.
 *
 * `kind`: `page` (26 px top, 54 px sides, 16 px on a phone) or `sheet` (full width; the band stays pinned while the page
 * scrolls and the DS sheet docks under it). Default: the route table's frame for the address.
 *
 * Slots: `strip` (under the header, in the band; given the workspace-free address), `host` (mounted once after the page:
 * the area's window host), `counts` (the menu counts), `menuFooter` (a note under the menu's last group, S00).
 *
 * From the area table: a row's `description` is its menu sub-line; `menuExtras` are groups of outside links and a link
 * card after the area's own groups (R00); rows with `phoneTab` make the area's phone bottom bar (S00P: up to 4 tabs and
 * More, which opens this menu), drawn under 720 px only.
 */
import {
  createContext, useContext, useLayoutEffect, useMemo, useRef, useState,
  type Dispatch, type ReactNode, type SetStateAction,
} from 'react'
import { ExternalLink } from 'lucide-react'
// The address WITH its /w/<business> prefix: the panel's native links must keep the business when copied or opened in a
// new tab (as the Reviews and Bulk operations shells). Everything else uses @/lib/workspaces/*.
import { usePathname as useAddressPathname, useSearchParams } from 'next/navigation'
import { Tabs, type TabLinkComponent } from '@/design-system/components'
import { BottomBar } from '@/design-system/components/BottomBar'
import { AreaFrame, DetailHeader, PageHeader, SecondaryNavCard, WorkspaceSubheader } from '@/design-system/patterns'
import { Button } from '@/design-system/primitives'
import { Breadcrumbs, areaNavForPerson, type AreaNav } from '@/design-system/patterns/shell'
import { useAuth } from '@/lib/auth/AuthProvider'
import Link from '@/lib/workspaces/Link'
import { withoutWorkspace } from '@/lib/workspaces/paths'
import { useAreaChrome, useAreaNavigate } from '@/lib/workspaces/useAreaChrome'
import { buildAreaNavigation, countBadge, type AreaCounts, type AreaMenuCardRenderer } from './areaNav'
import { areaTable, type AreaDef } from './areaRoutes'
import './area-frame.css'
import './phone-search.css'

export interface AreaPageProps {
  /** The page's title. Default: its row's label (what a loading page shows). */
  title?: ReactNode
  subtitle?: ReactNode
  /** The page's own actions, at the right of its header. */
  actions?: ReactNode
  /** A `low` band only: a quiet state before the actions ("Updated 09:11", "Amazon: last mail 09:05"). Not on a phone. */
  status?: ReactNode
  /** `page` or `sheet`: see the file comment. Default: the route table's frame for the address. */
  kind?: 'page' | 'sheet'
  /** The last crumb of a page under a row, when the page knows better (the order number on the pack station). */
  crumb?: string
  children?: ReactNode
}

type FrameHeader = Omit<AreaPageProps, 'children'>

const FrameContext = createContext<Dispatch<SetStateAction<FrameHeader | null>> | null>(null)

/** A page's header and room, handed to the area shell. Renders its children as they are. */
export function AreaPage({ title, subtitle, actions, status, kind, crumb, children }: AreaPageProps) {
  const setFrame = useContext(FrameContext)
  // Every render: the actions are live (a toggle's state, a count). The shell's children are the same element, so the
  // shell's re-render does not render this page again.
  useLayoutEffect(() => { setFrame?.({ title, subtitle, actions, status, kind, crumb }) })
  useLayoutEffect(() => () => setFrame?.(null), [setFrame])
  return <>{children}</>
}

export interface AreaShellProps<Id extends string, Group extends string, Count extends string> {
  area: AreaDef<Id, Group, Count>
  /** The menu counts; a row shows its count only above 0. */
  counts?: AreaCounts<Count>
  /** The band's strip under the header, for a (workspace-free) address; undefined: none. */
  strip?: (path: string) => ReactNode
  /** Mounted once after the page, on every page of the area (the window host). */
  host?: ReactNode
  /** A note under the menu's last group (S00 "Old pages now live here …"). */
  menuFooter?: ReactNode
  children?: ReactNode
}

/** The R00 menu card: title, words, then its one link as a small button. */
const renderMenuCard: AreaMenuCardRenderer = card => (
  <SecondaryNavCard
    title={card.title}
    action={<Button asChild size="sm"><Link href={card.href}><ExternalLink size={14} aria-hidden />{card.action}</Link></Button>}
  >{card.words}</SecondaryNavCard>
)

/**
 * The area's phone bottom bar (S00P) as a DS area-navigation manifest: one area whose `phoneTab` rows are its tabs, in
 * menu order, at most 4. Undefined when no live row is a tab.
 */
export function areaPhoneNav(area: AreaDef): AreaNav | undefined {
  const tabs = areaTable(area).liveRoutes().filter(route => route.phoneTab).slice(0, 4)
  if (tabs.length === 0) return undefined
  return {
    view: 'office',
    areas: [{
      id: `area-${area.key}`, label: area.title, href: area.root, icon: tabs[0].icon,
      sections: [{
        id: 'tabs', label: area.title, hideLabel: true,
        items: tabs.map(route => ({
          id: route.id, label: route.phoneTab!, href: route.path, icon: route.icon, permission: route.permission,
          phone: 'tab' as const, ariaLabel: route.label,
          ...(route.exact ? { exact: true } : {}),
          ...(route.count ? { badge: route.count } : {}),
        })),
      }],
    }],
  }
}

/** The rebuild's band: the area's name, its live pages as tabs (the ones this person may open), and the page's buttons. */
function LowBand({ area, path, frame, counts, has }: {
  area: AreaDef
  path: string
  frame: FrameHeader | null
  counts?: AreaCounts<string>
  has?: (permission: string) => boolean
}) {
  const table = areaTable(area)
  const pages = table.liveRoutes().filter(route => !route.parent && (!has || has(route.permission)))
  const active = table.find(path)
  if (area.bandTabs === false) return (
    <DetailHeader
      dense
      title={<span className="nds-area-band-page"><span>{area.title} › {frame?.title ?? table.title(path)}</span>{frame?.subtitle && <small>{frame.subtitle}</small>}</span>}
      status={frame?.status}
      actions={frame?.actions}
    />
  )
  return (
    <DetailHeader
      dense
      title={pages.length > 1 ? area.title : frame?.title ?? table.title(path)}
      tabs={pages.length > 1 ? (
        <Tabs
          ariaLabel={`${area.title} pages`}
          overflow="scroll"
          linkAs={Link as unknown as TabLinkComponent}
          active={active?.parent ?? active?.id ?? ''}
          tabs={pages.map(route => ({ id: route.id, label: route.label, count: route.count ? countBadge(counts ?? {}, route.count) ?? null : null, href: route.path }))}
        />
      ) : undefined}
      status={frame?.status}
      actions={frame?.actions}
    />
  )
}

export function AreaShell<Id extends string, Group extends string, Count extends string>(
  { area, counts, strip, host, menuFooter, children }: AreaShellProps<Id, Group, Count>,
) {
  const pathname = useAddressPathname() ?? area.root
  const query = useSearchParams()?.toString() ?? ''
  const address = query ? `${pathname}?${query}` : pathname
  const path = withoutWorkspace(address)
  const { status, has } = useAuth()
  const root = useRef<HTMLDivElement>(null)
  const chrome = useAreaChrome(root)
  const navigate = useAreaNavigate()
  const [frame, setFrame] = useState<FrameHeader | null>(null)
  const [menuOpen, setMenuOpen] = useState(false)
  const table = areaTable(area)
  const authed = status === 'authed'
  const phoneNav = useMemo(() => {
    const nav = areaPhoneNav(area)
    return nav && authed ? areaNavForPerson(nav, { can: has }) : nav
  }, [area, authed, has])
  const hasBar = !!phoneNav?.areas[0]?.sections?.length

  const subheader = (
    <WorkspaceSubheader
      chrome={chrome}
      navigationLabel={`${area.title} navigation`}
      rowSize="roomy"
      title={area.title}
      subtitle={area.subtitle}
      groups={buildAreaNavigation(area, address, authed ? has : undefined, counts, renderMenuCard)}
      onNavigate={navigate}
      footer={menuFooter}
      {...(hasBar ? { navigationOpen: menuOpen, onNavigationOpenChange: setMenuOpen } : {})}
      header={area.band === 'low' ? (
        <LowBand area={area} path={path} frame={frame} counts={counts} has={authed ? has : undefined} />
      ) : (
        <PageHeader
          eyebrow={<Breadcrumbs items={table.crumbTrail(path, frame?.crumb)} LinkComponent={Link} />}
          title={frame?.title ?? table.title(path)}
          subtitle={frame?.subtitle}
          actions={frame?.actions}
          phoneCompact
        />
      )}
      tabs={strip?.(path)}
    />
  )

  return (
    <FrameContext.Provider value={setFrame}>
      <AreaFrame
        ref={root}
        name="fulfillment"
        kind={frame?.kind ?? table.frame(path)}
        subheader={subheader}
        phoneTouch
        inset="tight"
        bottomBar={hasBar ? (
          <BottomBar
            nav={phoneNav!}
            pathname={path}
            LinkComponent={Link}
            count={key => countBadge(counts ?? {}, key as Count)}
            labels={{ navigation: `${area.title} pages` }}
            onMore={() => setMenuOpen(true)}
          />
        ) : undefined}
      >
        {children}
        {host}
      </AreaFrame>
    </FrameContext.Provider>
  )
}
