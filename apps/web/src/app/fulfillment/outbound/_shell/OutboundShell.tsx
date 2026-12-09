'use client'

/**
 * The frame of every Outbound page (plan U1; Owner D1 2026-12-09: the heading button, like Stock, Inbound and
 * Replenishment). `layout.tsx` wraps every page in it, the legacy pages included.
 *
 * `navMode` is the ONE switch between the two DS modes of WorkspaceSubheader:
 * - `heading` (default): no column. The toggle right before the page title opens the area's pages as a drawer, and the
 *   page's PageHeader is drawn inside the subheader band (as Bulk operations).
 * - `pinned`: the 224 px column beside the app rail from 1024 px (a drawer below, opened by an "Outbound" button the frame
 *   adds to the header's actions), the PageHeader at the top of the content column (as Reviews).
 * Pages never draw their own header: they render `<OutboundFrame title subtitle actions kind>`, which hands the header to
 * this shell through context. So switching the mode is one line here and no page changes.
 *
 * `kind`: `page` (default: 26/30 px room, 16 px on a phone) or `grid` (full width, no gutters; the band stays pinned at
 * the top while the page scrolls — for the GridCard screens that come next).
 */
import {
  createContext, useContext, useEffect, useId, useLayoutEffect, useRef, useState,
  type Dispatch, type MouseEvent, type ReactNode, type SetStateAction,
} from 'react'
// The address WITH its /w/<business> prefix: the panel's native links must keep the business when copied or opened in a
// new tab (as the Reviews and Bulk operations shells). Everything else uses @/lib/workspaces/*.
import { usePathname as useAddressPathname, useSearchParams } from 'next/navigation'
import { PanelLeftOpen } from 'lucide-react'
import { PageHeader, WorkspaceSubheader, type WorkspaceNavItem, type WorkspaceSubheaderProps } from '@/design-system/patterns'
import { Breadcrumbs } from '@/design-system/patterns/shell'
import { Button } from '@/design-system/primitives'
import { useAuth } from '@/lib/auth/AuthProvider'
import Link from '@/lib/workspaces/Link'
import { useRouter } from '@/lib/workspaces/navigation'
import { withoutWorkspace } from '@/lib/workspaces/paths'
import { OUTBOUND_ROOT, OUTBOUND_SUBTITLE, OUTBOUND_TITLE, outboundCrumbTrail, outboundTitle } from './outbound-nav'
import { buildOutboundNavigation } from './outbound-navigation'
import styles from './outbound-shell.module.css'

export type OutboundNavMode = 'pinned' | 'heading'

export interface OutboundFrameProps {
  /** The page's title. Default: its row's label (what a loading page shows). */
  title?: ReactNode
  subtitle?: ReactNode
  /** The page's own actions, at the right of its header. */
  actions?: ReactNode
  /** `page` (default) or `grid`: see the file comment. */
  kind?: 'page' | 'grid'
  children?: ReactNode
}

type FrameHeader = Omit<OutboundFrameProps, 'children'>

const FrameContext = createContext<Dispatch<SetStateAction<FrameHeader | null>> | null>(null)

/** A page's header and room, handed to the Outbound shell. Renders its children as they are. */
export function OutboundFrame({ title, subtitle, actions, kind = 'page', children }: OutboundFrameProps) {
  const setFrame = useContext(FrameContext)
  // Every render: the actions are live (a toggle's state, a count). The shell's children are the same element, so the
  // shell's re-render does not render this page again.
  useLayoutEffect(() => { setFrame?.({ title, subtitle, actions, kind }) })
  useLayoutEffect(() => () => setFrame?.(null), [setFrame])
  return <>{children}</>
}

export function OutboundShell({ navMode = 'heading', children }: { navMode?: OutboundNavMode; children?: ReactNode }) {
  const pathname = useAddressPathname() ?? OUTBOUND_ROOT
  const query = useSearchParams()?.toString() ?? ''
  const address = query ? `${pathname}?${query}` : pathname
  const path = withoutWorkspace(address)
  const router = useRouter()
  const { status, has } = useAuth()
  const root = useRef<HTMLDivElement>(null)
  const [chrome, setChrome] = useState<WorkspaceSubheaderProps['chrome']>()
  const [frame, setFrame] = useState<FrameHeader | null>(null)
  const [open, setOpen] = useState(false)
  const navigationId = `outbound-navigation-${useId().replace(/[^a-zA-Z0-9_-]/g, '')}`
  const pinned = navMode === 'pinned'
  const kind = frame?.kind ?? 'page'

  useEffect(() => {
    setChrome({
      header: document.querySelector<HTMLElement>('.nds-topbar'),
      primaryNavigation: root.current?.closest('.app-rail-host')?.querySelector<HTMLElement>('.h10-rail') ?? null,
    })
  }, [])

  // A plain click stays in the app; a modified click (new tab, new window) follows the native link.
  const navigate = (event: MouseEvent<HTMLAnchorElement>, destination: WorkspaceNavItem) => {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
    event.preventDefault()
    router.push(destination.href)
  }

  const menuButton = pinned ? (
    <span className={styles.menuButton}>
      <Button size="sm" aria-label="Outbound menu" aria-haspopup="dialog" aria-expanded={open} aria-controls={navigationId}
        onClick={() => setOpen(!open)}>
        <PanelLeftOpen size={13} aria-hidden /> {OUTBOUND_TITLE}
      </Button>
    </span>
  ) : null

  const header = (
    <PageHeader
      eyebrow={<Breadcrumbs items={outboundCrumbTrail(path)} LinkComponent={Link} />}
      title={frame?.title ?? outboundTitle(path)}
      subtitle={frame?.subtitle}
      actions={frame?.actions != null || menuButton ? <>{frame?.actions}{menuButton}</> : undefined}
    />
  )

  const subheader = (
    <WorkspaceSubheader
      pinned={pinned}
      chrome={chrome}
      navigationLabel="Outbound navigation"
      title={OUTBOUND_TITLE}
      subtitle={OUTBOUND_SUBTITLE}
      groups={buildOutboundNavigation(address, status === 'authed' ? has : undefined)}
      onNavigate={navigate}
      header={pinned ? undefined : header}
      {...(pinned ? { navigationOpen: open, onNavigationOpenChange: setOpen, navigationId } : {})}
    />
  )

  const band = (content: ReactNode, className?: string) =>
    kind === 'grid' ? <div className={[styles.pinnedBand, className].filter(Boolean).join(' ')}>{content}</div>
      : className ? <div className={className}>{content}</div> : content
  const body = <div className={kind === 'grid' ? styles.grid : styles.page}>{children}</div>

  return (
    <FrameContext.Provider value={setFrame}>
      <div ref={root} className={pinned ? styles.pinnedShell : styles.shell} data-outbound-nav={navMode}>
        {pinned ? (
          <>
            {subheader}
            <div className={styles.column}>
              {band(header, styles.pinnedHeader)}
              {body}
            </div>
          </>
        ) : (
          <>
            {band(subheader)}
            {body}
          </>
        )}
      </div>
    </FrameContext.Provider>
  )
}
