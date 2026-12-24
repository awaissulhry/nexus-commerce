'use client'

/**
 * AppNavRail — the app-wide navigation container.
 *
 * Owns the live data (sidebar counts + channel connections) and resolves the
 * canonical nav via buildAppNav, then renders the presentational AppRail. This
 * is the component that replaces AppSidebar in AppShell's `sidebar` slot
 * (Phase 5); until then it is previewed at /products/next via ProductsRail.
 *
 * Data behaviour is ported verbatim from components/layout/AppSidebar.tsx so the
 * two never drift during the migration: counts poll every 60s + refetch on tab
 * focus + a 300ms-debounced refetch on listing/product mutation events.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import Link from '@/lib/workspaces/Link'
import { useAuth } from '@/lib/auth/AuthProvider'
import { filterNavByPermission } from '@/lib/auth/nav-permissions'
import { useProfileScope } from './ProfileScope'
import { railPerson } from './railPerson'
import { ChevronDown, Pin, PinOff } from 'lucide-react'
import { useInvalidationChannel } from '@/lib/sync/invalidation-channel'
import { getBackendUrl } from '@/lib/backend-url'
import { useRecentlyViewed } from '@/lib/use-recently-viewed'
import MarketsModal from '@/components/layout/MarketsModal'
import { AppRail, type RailSubItem } from './AppRail'
import { useSupplyBadges } from '@/components/notifications/useSupplyBadges'
import {
  buildAppNav,
  COUNTRY_NAMES,
  SUPPORTED_MARKETS,
  type SidebarCounts,
  type Connections,
} from './app-nav'

export function AppNavRail() {
  const [counts, setCounts] = useState<SidebarCounts>({})
  const [conn, setConn] = useState<Connections>({ amazon: false, ebay: false })

  // Channel connection state (Amazon/eBay) — fetched once. The sidebar must
  // never crash the shell, so every fetch swallows errors.
  useEffect(() => {
    let cancelled = false
    fetch(`${getBackendUrl()}/api/connections`, { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (cancelled || !data) return
        const list = (data.connections ?? []) as Array<{
          channel: string
          isActive: boolean
        }>
        setConn({
          amazon: list.some((c) => c.channel === 'AMAZON' && c.isActive),
          ebay: list.some((c) => c.channel === 'EBAY' && c.isActive),
        })
      })
      .catch(() => {
        /* swallow — sidebar must never crash the shell */
      })
    return () => {
      cancelled = true
    }
  }, [])

  // Counts — initial fetch + 60s poll + refetch on tab focus.
  const cancelledRef = useRef(false)
  /*
   * Never stack a poll on top of one still in flight.
   *
   * Measured 2026-09-01: against a local API this poll had FIVE copies of itself pending at once —
   * the 60s interval plus the focus and mutation paths all firing while the first had not returned.
   * Each one holds a connection, and the browser allows about six per origin, so the rail alone
   * could starve every other request the page needed (lib/sync/dev-stream-gate.ts has the full
   * measurement). Skipping a tick is free: the next one is 60s away and the data is a badge count.
   *
   * The flag is only safe because the fetch below carries a timeout: it clears in `finally`, and a
   * `finally` on a promise that never settles never runs.
   */
  const inFlightRef = useRef(false)
  const fetchCounts = useCallback(async () => {
    if (inFlightRef.current) return
    inFlightRef.current = true
    try {
      const res = await fetch(`${getBackendUrl()}/api/sidebar/counts`, {
        cache: 'no-store',
        /*
         * The request must SETTLE, always. `fetch` has no default timeout, and a hung connection is
         * exactly the condition the guard above exists for — so without this, the first hung poll
         * leaves `inFlightRef` true forever and the counts never update again for the life of the
         * page. That is a worse failure than the stacking it prevents, and a silent one. Well under
         * the 60s tick, so a timed-out poll never shadows the next.
         */
        signal: AbortSignal.timeout(20_000),
      })
      if (!res.ok) return
      const data = (await res.json()) as SidebarCounts
      if (!cancelledRef.current) setCounts(data)
    } catch {
      /* sidebar should never crash the shell */
    } finally {
      inFlightRef.current = false
    }
  }, [])

  useEffect(() => {
    cancelledRef.current = false
    fetchCounts()
    const id = window.setInterval(fetchCounts, 60_000)
    const onFocus = () => fetchCounts()
    window.addEventListener('focus', onFocus)
    return () => {
      cancelledRef.current = true
      window.clearInterval(id)
      window.removeEventListener('focus', onFocus)
    }
  }, [fetchCounts])

  // Refresh counts within ~300ms of any listing/product mutation (trailing-edge
  // debounce coalesces bursts) instead of waiting for the next 60s tick.
  const refetchTimerRef = useRef<number | null>(null)
  useEffect(
    () => () => {
      if (refetchTimerRef.current !== null) {
        window.clearTimeout(refetchTimerRef.current)
        refetchTimerRef.current = null
      }
    },
    [],
  )
  const debouncedRefetch = useCallback(() => {
    if (typeof window === 'undefined') return
    if (refetchTimerRef.current !== null) {
      window.clearTimeout(refetchTimerRef.current)
    }
    refetchTimerRef.current = window.setTimeout(() => {
      refetchTimerRef.current = null
      void fetchCounts()
    }, 300)
  }, [fetchCounts])
  useInvalidationChannel(
    [
      'listing.created',
      'listing.deleted',
      'wizard.submitted',
      'bulk-job.completed',
      'product.created',
      'product.deleted',
      'review.updated',
      'review.replied',
      'review.imported',
    ],
    debouncedRefetch,
  )

  // ── Chrome: recently-viewed (persisted collapse) ──
  // TB.4 — `useTheme()` moved to AppTopBar. It is the hook that APPLIES the `.dark` class, so
  // the component that owns it must render everywhere the theme matters; the bar reaches more
  // routes than this rail does, which makes it the better owner, not just a tidier one.

  const recent = useRecentlyViewed()
  // useRecentlyViewed reads localStorage, so it returns [] on the server but
  // real items on the client's first render — a hydration mismatch. Gate the
  // list on `mounted` so SSR and first client render agree (show the empty
  // state), then populate after mount.
  const [mounted, setMounted] = useState(false)
  useEffect(() => setMounted(true), [])
  const [recentCollapsed, setRecentCollapsed] = useState(false)
  useEffect(() => {
    try {
      setRecentCollapsed(
        localStorage.getItem('nexus.sidebar.recentCollapsed') === '1',
      )
    } catch {
      /* ignore */
    }
  }, [])
  const toggleRecent = useCallback(() => {
    setRecentCollapsed((prev) => {
      const next = !prev
      try {
        localStorage.setItem('nexus.sidebar.recentCollapsed', next ? '1' : '0')
      } catch {
        /* ignore */
      }
      return next
    })
  }, [])

  // Pin-open: lock the rail expanded (docked) instead of hover-collapsing.
  // Persisted; reserves the expanded width app-wide via --rail-reserve (read by
  // AppShell's padding + the standalone .h10-shell). Initial state is false on
  // both server and client, then hydrated from localStorage after mount, so
  // there's no hydration mismatch.
  const [pinned, setPinned] = useState(false)
  const [compact, setCompact] = useState(false)
  useEffect(() => {
    const query = window.matchMedia('(max-width: 719px)')
    const update = () => setCompact(query.matches)
    update()
    query.addEventListener('change', update)
    return () => query.removeEventListener('change', update)
  }, [])
  useEffect(() => {
    try {
      setPinned(localStorage.getItem('nexus.rail.pinned') === '1')
    } catch {
      /* ignore */
    }
  }, [])
  const togglePin = useCallback(() => {
    setPinned((prev) => {
      const next = !prev
      try {
        localStorage.setItem('nexus.rail.pinned', next ? '1' : '0')
      } catch {
        /* ignore */
      }
      return next
    })
  }, [])
  useEffect(() => {
    const el = document.documentElement
    // Keep the desktop preference without consuming nearly the entire phone workspace.
    if (pinned && !compact) el.style.setProperty('--rail-reserve', '344px')
    else el.style.removeProperty('--rail-reserve')
    return () => {
      el.style.removeProperty('--rail-reserve')
    }
  }, [pinned, compact])

  // ── "See all markets" modal ──────────────────────────────────────
  const [marketsChannel, setMarketsChannel] = useState<RailSubItem | null>(null)
  const channelKey = marketsChannel
    ? (marketsChannel.href.split('/').pop() ?? '').toUpperCase()
    : ''
  const marketsMap = useMemo(() => {
    const m = new Map<string, number>()
    if (!marketsChannel) return m
    for (const code of SUPPORTED_MARKETS[channelKey] ?? []) m.set(code, 0)
    const live = counts.listings?.byChannel?.[channelKey]?.markets ?? {}
    for (const [code, n] of Object.entries(live)) m.set(code, n as number)
    return m
  }, [marketsChannel, channelKey, counts])
  const channelConnected =
    channelKey === 'AMAZON' ? conn.amazon : channelKey === 'EBAY' ? conn.ebay : false

  const { status, user } = useAuth()
  const person = railPerson(user)

  // The business is chosen in the top bar (ProfileSwitcher); the rail's own controls are only the pin.
  const header = compact ? null : (
      <div className="h10-railctl">
        {/* TB.3/TB.4 — the search trigger and the theme cycler now live in the top bar, which
            reaches every route the rail does and several it does not. The rail keeps the pin,
            which is about the rail itself and belongs nowhere else. */}
        <button
          type="button"
          className="h10-railbtn h10-railpin"
          onClick={togglePin}
          title={pinned ? 'Unpin sidebar' : 'Pin sidebar open'}
          aria-label={pinned ? 'Unpin sidebar' : 'Pin sidebar open'}
          aria-pressed={pinned}
        >
          {pinned ? <PinOff size={16} /> : <Pin size={16} />}
        </button>
      </div>
  )

  const footer = (
    <>
      <div className="h10-recent">
        <button
          type="button"
          className="h10-recent-hd"
          onClick={toggleRecent}
          aria-expanded={!recentCollapsed}
        >
          <span>Recently viewed</span>
          <ChevronDown
            size={13}
            className={`h10-recent-chev ${recentCollapsed ? '' : 'open'}`}
            aria-hidden="true"
          />
        </button>
        {!recentCollapsed && (
          <ul className="h10-recent-list">
            {!mounted || recent.length === 0 ? (
              <li className="h10-recent-empty">No recent items</li>
            ) : (
              recent.map((item) => (
                <li key={item.id}>
                  <Link href={item.href} className="h10-recent-link" title={item.label}>
                    {item.label}
                  </Link>
                </li>
              ))
            )}
          </ul>
        )}
      </div>
      {person && (
        <Link href="/settings/profile" className="h10-user" title="Open your account">
          <span className="h10-user-av" aria-hidden="true">{person.letter}</span>
          <span className="h10-user-txt">
            <span className="nm">{person.name}</span>
            <span className="sub">{person.detail}</span>
          </span>
        </Link>
      )}
    </>
  )

  // Filter the rail by permission unless the visitor is anonymous. Anonymous
  // (shadow, pre-enforce) shows the full nav so the open app is unchanged;
  // a signed-in user sees only permitted links, and while the session is still
  // being read (the product studio draws meanwhile — `rendersBeforeSession`)
  // only the links that need no permission show.
  // TB.6 — the predicate comes from ProfileScope, not straight from AuthProvider. With no profile
  // selected it IS AuthProvider's union, so this is a no-op by default; with one selected the rail
  // shows that profile's surface. Narrowing a view can only hide things the user may still do —
  // the server keeps enforcing the union either way (see ProfileScope.tsx).
  const { has } = useProfileScope()
  // FBA v3 X14: the supply page badges (one shared read; the bell reads them again on supply.status_changed).
  const supply = useSupplyBadges(true)
  const builtNav = buildAppNav(counts, conn, supply.badges)
  const navItems = useMemo(
    () => (status === 'anon' ? builtNav : filterNavByPermission(builtNav, has)),
    [status, has, builtNav],
  )

  return (
    <>
      <AppRail
        navItems={navItems}
        /* TB.1 — no `brand`: the app-wide top bar owns the mark now, and passing it
           here would render the "N" twice, once in the bar and once right below it. */
        header={header}
        footer={footer}
        pinned={pinned && !compact}
        onSeeAllMarkets={setMarketsChannel}
      />
      <MarketsModal
        open={!!marketsChannel}
        onClose={() => setMarketsChannel(null)}
        channelLabel={marketsChannel?.label ?? ''}
        channelPath={marketsChannel?.href ?? ''}
        markets={marketsMap}
        countryNames={COUNTRY_NAMES}
        connectionStatus={channelConnected ? 'connected' : 'not-connected'}
      />
    </>
  )
}
