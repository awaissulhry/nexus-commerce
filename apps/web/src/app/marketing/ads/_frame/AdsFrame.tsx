'use client'

/**
 * The frame of Nexus Advertising: its own top bar, its own main menu (the design system's rail, as in Commerce), and the
 * page. It stays while a person walks from page to page. `AppShell` gives every address under /marketing/ads only the
 * window (`.nds-chrome-host`); everything in it is drawn here.
 *
 * The pages of today are drawn for a light ground (`.h10-shell`, shared-shell.css), so they stay light in dark mode, as
 * before. A page built with `AdsPage` follows the theme, and the bar and the rail around it do too: that is why the rail
 * stands beside the light shell and not in it.
 */
import { useEffect, useMemo, useRef, type ReactNode } from 'react'
import { AppRail, type RailLinkProps } from '@/design-system/patterns/shell'
import { TooltipPortalProvider } from '@/design-system/primitives'
import { useAuth } from '@/lib/auth/AuthProvider'
import { filterNavByPermission } from '@/lib/auth/nav-permissions'
import { usePathname } from '@/lib/workspaces/navigation'
import { useWorkspaceHref } from '@/lib/workspaces/useWorkspace'
import { WhereProvider } from '../_where/WhereProvider'
import { AdsLink } from './AdsLink'
import { AdsTrail } from './AdsBand'
import { AdsTopBar } from './AdsTopBar'
import { AskAiEsc } from './AskAi'
import { CutNames } from './CutNames'
import { FrameFactsProvider, useFrameFacts } from './FrameFacts'
import { keepPlace } from './keepPlace'
import { fromRailHref, isTrailOnly, railItems, railPath } from './menu'
import styles from './frame.module.css'
import '../_parts/parts.css'

const RailLink = ({ href, ...rest }: RailLinkProps) => <AdsLink {...rest} href={fromRailHref(href)} />

function MainMenu({ path }: { path: string }) {
  const inBusiness = useWorkspaceHref()
  const { counts } = useFrameFacts()
  const { status, has } = useAuth()
  const items = useMemo(() => {
    const all = railItems(counts, inBusiness('/'))
    // Rows a person may not open are not shown; without a session (local, no login) all of them are.
    return status === 'anon' ? all : filterNavByPermission(all, has)
  }, [counts, inBusiness, status, has])
  return <AppRail navItems={items} pathname={railPath(path)} LinkComponent={RailLink} labels={RAIL_WORDS} />
}
const RAIL_WORDS = { navigation: 'Advertising' }

export function AdsFrame({ children }: { children: ReactNode }) {
  const path = usePathname() ?? ''
  // On <body>, because windows and menus are drawn beside the page, not in it.
  useEffect(() => { document.body.classList.add('ads-long-words'); return () => document.body.classList.remove('ads-long-words') }, [])
  // A new page begins at its top, with nothing kept from the one before.
  const main = useRef<HTMLElement>(null), room = useRef<HTMLDivElement>(null)
  useEffect(() => (main.current && room.current ? keepPlace(main.current, room.current) : undefined), [path])
  return (
    // A hint is drawn over the window, not in its list or card: there it was cut at the edge.
    <TooltipPortalProvider><FrameFactsProvider>
      <WhereProvider>
        <AdsTopBar />
        <CutNames />
        <AskAiEsc />
        <div className={styles.host}>
          <MainMenu path={path} />
          <div className={`h10-shell ${styles.shell}`}>
            <main id="main-content" className="h10-main" tabIndex={-1} ref={main}>
              {isTrailOnly(path) && <AdsTrail />}
              {children}
              <div ref={room} aria-hidden />
            </main>
          </div>
        </div>
      </WhereProvider>
    </FrameFactsProvider></TooltipPortalProvider>
  )
}
