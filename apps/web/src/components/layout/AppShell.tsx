'use client'

/**
 * AppShell — decides how much Nexus chrome a route renders.
 *
 * Until TB.1 this was a binary: full chrome (rail + banners + overlays), or a bare full-screen
 * surface with none of it. That binary is what made `⌘K` dead on `/products/next`: the rail's
 * search button dispatches `nexus:open-command-palette`, the only listener is `CommandPalette`,
 * and `CommandPalette` mounts in the `overlays` slot the standalone branch never rendered.
 *
 * There are now THREE levels, because the two reasons a route went "standalone" were never the
 * same reason:
 *
 *   1. full chrome        — the app's own routes.
 *   2. NO_RAIL_PREFIXES   — the route brings its OWN shell and rail (the `ProductsRail` of
 *                           `/products`, `/products/next`, `/listings` and its store pages). It never
 *                           wanted the app rail; it does want the top bar.
 *   3. NO_CHROME_PREFIXES — the route must show nothing about us AT ALL.
 *
 * And one platform beside this one (2026-12-24): Nexus Advertising (OWN_FRAME_PREFIXES) has a top bar, a main menu and
 * a main region of its own (`marketing/ads/_frame/AdsFrame.tsx`). It gets the window and the overlays, nothing else.
 *
 * 🔴 Level 3 is a privacy boundary, not a styling choice. `/shared` renders a report for someone
 * with NO account (RPT.15: "no sidebar, no command palette, no banners: they see one table and
 * nothing else about us"). An account switcher and a notifications feed on that page would leak
 * the operator's account roster to an outside recipient. Auth routes are here for the simpler
 * reason that no session exists yet. Do not move a prefix from level 3 to level 2.
 */

import { usePathname } from '@/lib/workspaces/navigation'
import { readinessLockFromPath } from '@/app/listings/_readiness/readinessScope'
import { hrefMatchesPath } from '@/app/_shared/app-rail-active'
import { isOutsidePage } from '@/lib/auth/outsidePages'
import { useAuth } from '@/lib/auth/AuthProvider'
import { navPagePermission } from '@/lib/auth/nav-permissions'
import type { ReactNode } from 'react'
// Rail styles (.h10-rail / .h10-item / .h10-sub* / chrome). These used to come from
// ads.css, which meant every non-standalone route pulled in the whole ads cockpit —
// 3,089 lines — to style a rail. They now live in _shared/shared-shell.css, split
// verbatim out of ads.css and verified rule-by-rule as order-preserving.
// Closes TODO(P7).
import '@/app/_shared/shared-shell.css'
import '@/app/_shared/app-topbar.css'
import '@/app/_shared/phone-touch.css'
import '@/app/_shared/page-marks.css'
import { PHONE_TOUCH_CLASS, PhoneTouchProvider } from '@/design-system/lib/phoneTouch'
import { AppTopBar } from '@/app/_shared/AppTopBar'
import { SignInBar } from '@/components/sign-in/SignInBar'
import { useBodyHolds } from '@/design-system/lib'
import isrShell from './isr-area-shell.module.css'
import { ListLetters } from './ListLetters'
import { hasPhoneSizes } from './phoneSizes'

/**
 * Routes that bring their own shell and rail, and so render the top bar but not the app rail.
 *
 * These are the deliberately-light shells (operator decision 2026-08-05, "no dark mode here").
 * That still governs their CONTENT. It no longer governs the chrome: since 2026-08-31 the bar
 * and rail are one dark surface on every route, so this list no longer needs to mark them.
 */
/** Families and AI texts are tabs of Products (2026-12-24): the products shell, like `/products`. */
const NO_RAIL_PREFIXES = ['/products/next', '/products/texts', '/catalog/organize']
/** Nexus Advertising draws its whole frame itself, top bar included. */
const OWN_FRAME_PREFIXES = ['/marketing/ads']
/** ISR v2 areas that own their frame like Outbound (I NEED 373 (6)). */
const ISR_AREAS = ['/fulfillment/inbound', '/fulfillment/stock', '/fulfillment/replenishment']

/**
 * The same family, for routes with a DYNAMIC segment.
 *
 * `startsWith` cannot express `/products/[id]/edit` — the id sits in the middle, so every
 * dynamic-segment route was structurally unable to join this level no matter what was added to
 * the list above. PES.1 (the Product Edit Studio frame) needs the /products/next shell exactly:
 * `h10-shell` + its own rail + the top bar.
 *
 * The studio owns its rail at `/edit/studio`. The historical `/edit` entry point redirects
 * there without rendering an editor, keeping existing bookmarks usable.
 */
const NO_RAIL_PATTERNS = [/^\/products\/[^/]+\/edit\/studio(\/|$)/]

/** Routes that render NO Nexus chrome whatsoever. See the privacy note above. */
const NO_CHROME_PREFIXES = [
  '/profiles',
  '/accept-workspace-invite',
  '/shared',
  '/login',
  '/403',
  '/accept-invite',
  '/reset-password',
  '/forgot-password',
  '/confirm-email',
  '/oauth',
]

export default function AppShell({
  sidebar,
  banners,
  overlays,
  children,
}: {
  sidebar: ReactNode
  banners: ReactNode
  overlays: ReactNode
  children: ReactNode
}) {
  // The light pin and the theme-following sections, said on <body> for the token rules (shared-shell.css, tokens-global.css).
  useBodyHolds()
  const pathname = usePathname() || ''
  const { status, has } = useAuth()
  // Buyers and suppliers without an account (tracking, unsubscribe, our mails' answers, a supplier's order): level 3 too.
  const outside = isOutsidePage(pathname)
  const noChrome = outside || NO_CHROME_PREFIXES.some((p) => pathname.startsWith(p))
  // A person who may not open the page sees PageGuard's "Access denied" in place of the whole ads layout, so no frame
  // would be left to leave it by: they keep this app's bar and rail.
  const needs = navPagePermission(pathname)
  const ownFrame = OWN_FRAME_PREFIXES.some((p) => hrefMatchesPath(p, pathname)) && !(status === 'authed' && needs !== null && !has(needs))
  // `/products` exactly, and the Listings page with its store pages (`/listings`, `/listings/amazon`, `/listings/amazon/it`,
  // … — `readinessLockFromPath`): the other Listings pages (`/listings/publish-status`, `/listings/ebay/gaps`, …) keep the app rail.
  const noRail =
    pathname === '/products' ||
    readinessLockFromPath(pathname) !== undefined ||
    NO_RAIL_PREFIXES.some((p) => pathname.startsWith(p)) ||
    NO_RAIL_PATTERNS.some((r) => r.test(pathname))
  // Settings, Reviews, Bulk operations, Outbound and Orders own their edge-to-edge subheader and padding (Reviews: the
  // pinned sub-sidebar column; Bulk operations, Outbound and Orders: the band with its toggle before the page title).
  // Today (`/`) and Orders (Needs you, All orders, Buyers): the low band (_today/today-frame.css, orders/_shell/orders-frame.css).
  // Returns (To do, Scan in, All returns, Claims, Why they come back, Rules): the same low band (fulfillment/returns/_shell/returns-frame.css).
  // Messages: the low band, and Chats fills the screen under it (messages/_shell/messages-frame.css).
  // Insights (Overview, Sales, Profit, Tax): the same low band (insights/_shell/insights-frame.css).
  // Content (Library, A+ content, Brand Story, Brand kit): the same low band (marketing/content/_shell/content-frame.css).
  // Channels (Channels, Activity, Field mapping): the same low band (channels/_shell/channels-frame.css). The presets of the listing
  // wizard stand under the same address and keep the padding.
  // Reconciliation, Buyer groups, Health of the products and Publish history: the low band of Products and Listings (products/_tabs/TabsPage.tsx).
  // ISR v2: Inbound, Stock and Replenishment draw the same band; their old pages keep the padding (isr-area-shell.module.css).
  const isrArea = ISR_AREAS.some((root) => hrefMatchesPath(root, pathname))
  const subheaderShell =
    pathname === '/' || hrefMatchesPath('/settings', pathname) || hrefMatchesPath('/marketing/reviews', pathname) || hrefMatchesPath('/bulk-operations', pathname) ||
    hrefMatchesPath('/fulfillment/outbound', pathname) || hrefMatchesPath('/fulfillment/returns', pathname) || hrefMatchesPath('/orders', pathname) || hrefMatchesPath('/messages', pathname) || hrefMatchesPath('/marketing/content', pathname) || hrefMatchesPath('/insights', pathname) || hrefMatchesPath('/pricing', pathname) || hrefMatchesPath('/marketing/calendar', pathname) || hrefMatchesPath('/reconciliation', pathname) || hrefMatchesPath('/customers/segments', pathname) || hrefMatchesPath('/analytics/products', pathname) || hrefMatchesPath('/listings/publish-status', pathname) || (hrefMatchesPath('/channels', pathname) && !hrefMatchesPath('/channels/listing-presets', pathname)) || isrArea

  if (noChrome) {
    // Full-bleed: no bar, no rail, no banners, no command palette. Byte-identical to the
    // pre-TB.1 standalone branch — `--nds-chrome-top` is never set, so its 0px fallback keeps
    // every shell at its original height.
    return (
      <main id="main-content" tabIndex={-1} className={outside ? 'h-[100dvh] overflow-auto' : 'h-[100dvh] overflow-hidden'}>
        {children}
      </main>
    )
  }

  if (ownFrame) {
    return (
      <>
        <div className="nds-chrome-host">{children}</div>
        <div data-print-hide>{overlays}</div>
      </>
    )
  }

  const phone = hasPhoneSizes(pathname), sizes = phone ? ` ${PHONE_TOUCH_CLASS}` : ''
  if (noRail) {
    // The route's own layout renders `.h10-shell`, which subtracts `--nds-chrome-top` from its
    // height — so its rail lands below the bar without `.h10-rail` itself being touched (that
    // class is shared with the ads cockpit's own `<aside>`).
    return (
      <>
        <div className="nds-chrome-host">
          <AppTopBar />
          <SignInBar />
          <main id="main-content" tabIndex={-1} className={`flex-1 min-h-0 overflow-hidden${sizes}`}>
            <PhoneTouchProvider value={phone}>{children}</PhoneTouchProvider>
          </main>
        </div>
        <div data-print-hide>{overlays}</div>
        <ListLetters />
      </>
    )
  }

  return (
    <>
      <div className="nds-chrome-host">
        <AppTopBar />
        <SignInBar />
        {/* Rail model: the container is the positioning context and reserves the
            collapsed rail width via padding-left; the rail (rendered by `sidebar`
            as an absolutely-positioned .h10-rail at left:0) overlays that strip and
            hover-expands without shifting content. `--rail-reserve` lets a pinned
            rail reserve the expanded width (added with the pin follow-up); it
            defaults to the collapsed width.

            TB.1 — the height is now the viewport MINUS the bar, so the rail's own
            `top: 0; height: 100%` puts it directly under the bar with no change to
            `.h10-rail`. The rail therefore slides UNDER the bar when it hover-expands
            to 344px, which is why the bar is full-width rather than inset. */}
        <div
          className="app-rail-host relative flex flex-1 min-h-0 overflow-hidden"
          style={{ paddingLeft: 'var(--rail-reserve, 66px)' }}
        >
          {sidebar}
          <div className="flex-1 flex flex-col overflow-hidden min-w-0">
            <main id="main-content" className={`flex-1 overflow-auto${sizes}`} tabIndex={-1}>
              <div data-print-hide>{banners}</div>
              {/* Settings, Reviews, Bulk operations, Outbound and Orders own their edge-to-edge subheader and padding. */}
              <div data-page-room="" className={subheaderShell ? (isrArea ? `min-h-full flex flex-col ${isrShell.area}` : 'min-h-full flex flex-col') : 'p-3 md:p-6'}><PhoneTouchProvider value={phone}>{children}</PhoneTouchProvider></div>
            </main>
          </div>
        </div>
      </div>
      <div data-print-hide>{overlays}</div>
        <ListLetters />
    </>
  )
}
