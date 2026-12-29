'use client'

/**
 * CBN.2d — the shared header of the pages of today: title + subtitle on the left; Change Log · Refresh view · Date
 * range · Market selector · Action ▾ on the right, in the platform's head band. A page that is built new uses `AdsPage`
 * (`_frame/`) instead.
 *
 * The Change Log sits here rather than in the sidebar, and is OPT-IN per page rather than shown
 * everywhere: a control repeated on 49 pages stops being navigation and becomes furniture. Pages
 * that own or receive recorded changes ask for it. It took the slot of a mailto "Share Feedback"
 * link — the least-used control in the header and the only one that left the product.
 * CBN.2f — the date control is the full DateRangePicker (its range is local to the
 * header for now; lift it when the campaigns list endpoint becomes date-aware).
 */
import { createContext, useContext, useState, type ComponentType, type ReactNode } from 'react'
import Link from '@/lib/workspaces/Link'
import { usePathname } from '@/lib/workspaces/navigation'
import { RefreshCw, ChevronDown, History } from 'lucide-react'
import { Button, Spinner } from '@/design-system/primitives'
import { DateRangePicker, lastCompleteDays } from './DateRangePicker'
import { EbayMark } from './EbayMark'
import { MarketSelect } from './MarketSelect'
import { AdsPageHead } from '../_frame/AdsBand'
import { useAdsMarketplaceOptional, type AdsMarket } from './MarketplaceContext'
import { ALL_MARKETS, READING_ONLY, readingOnlyDetail } from './adsMarkets'
import { Banner } from '@/design-system/components/Banner'

// AM-10 — the preset path that fed the Ad Manager graph (`RANGE_PRESETS` / `rangeBounds`, always "last 7 days") is
// gone: the graph now draws the range this header's picker holds.

export interface HeaderAction { label: string; href?: string; onClick?: () => void }
/** A single primary button rendered in place of the Action ▾ dropdown (e.g. the
 *  Rules & Automation page's "+ Rule"). When set, `actions` is ignored. */
export interface HeaderPrimary { label: string; icon?: ReactNode; href?: string; onClick?: () => void }

/** The header's props, so a section that draws its own header (below) takes exactly the same ones. */
export type AdsHeaderProps = Parameters<typeof DefaultAdsHeader>[0]

/**
 * Bid page programme, lane SHELL (2026-10-10) — a section that draws its own header in the design system puts it here,
 * from its layout (Rules & Automation: `rules-automation/_shared/RulesHeader.tsx`). Its pages keep calling
 * `AdsPageHeader` with the same props and get that header; with no provider (every other ads page) this is the header
 * below, unchanged.
 */
export const AdsHeaderFrame = createContext<ComponentType<AdsHeaderProps> | null>(null)

export function AdsPageHeader(props: AdsHeaderProps) {
  const Frame = useContext(AdsHeaderFrame)
  return Frame ? <Frame {...props} /> : <DefaultAdsHeader {...props} />
}

function DefaultAdsHeader({
  title, subtitle, markets, market, onMarketChange, onDataSync, syncing, actions, onDateRange, dateRange,
  showDataSync = true, showDateRange = true, showMarket = true, showChangeLog = false, primaryAction, channel = 'amazon',
  allowAllMarkets = true, marketValues, onMarketValuesChange, dataSyncLabel = 'Refresh view', dataSyncTip, marketNotYet, dateRangeNotYet,
}: {
  title: string; subtitle: string
  markets: string[]; market: string; onMarketChange: (m: string) => void
  onDataSync?: () => void; syncing?: boolean
  /**
   * 🔴 AM-34 — ONE meaning per word. This button was "Data Sync" on every page while it did three different things:
   * re-read Nexus's own copy (Ad Manager, Budget Manager, Reporting), start a real read from the channel (eBay Ad
   * Manager), or nothing at all (eBay digest). A re-read is "Refresh view" (the default) and must read past the read
   * cache; a page that really asks the channel names it ("Sync from eBay now"). `dataSyncTip` says what it does.
   */
  dataSyncLabel?: string
  dataSyncTip?: string
  actions?: HeaderAction[]
  // optional: parent can observe the picked range; the header owns the state for now
  rangePreset?: string; onRangePreset?: (p: string) => void
  onDateRange?: (start: Date, end: Date) => void
  /**
   * PLC.0 (additive; default off) — make this control CONTROLLED.
   *
   * `onDateRange` could already read a change out; nothing could put one back in, because the
   * range lives in this component's own `useState` seeded to the last 7 days. So a page whose
   * window is in its URL — Placement arrives on `?preset=last30` or `?start=…&end=…` — rendered a
   * header label that disagreed with its own grid. Two controls for one fact, which is the defect
   * that sank the reverted scope bar.
   *
   * Passed: the header renders this range and still calls `onDateRange` on every change. Omitted:
   * the header keeps its own state and every other page is byte-identical.
   *
   * ⚠ `DateRangePicker` seeds its calendar HIGHLIGHT from `value` at mount only, so a change that
   * does not originate from the picker (the back button) moves the label — which is what you read
   * — but not the highlighted days until the popover is reopened. Left alone deliberately: that is
   * a second behaviour change to a control 49 pages render.
   *
   * ⚠ `rangePreset` / `onRangePreset` above are DEAD — declared here and never destructured. They
   * are left in place rather than deleted because deleting a prop from a 49-page header is not
   * this session's change to make; do not wire anything to them expecting a callback.
   */
  dateRange?: { start: Date; end: Date }
  // CBN — per-page header tailoring (Rules & Automation hides Learn/Data-Sync/Date
  // and swaps the Action ▾ dropdown for a single "+ Rule" primary button).
  showDataSync?: boolean; showDateRange?: boolean
  /**
   * AM-26 — the page cannot take a range from this picker (it has its own date control). The picker stays visible but
   * does not open, shows `dateRange` (the range the page shows), and says this reason on hover and keyboard focus.
   */
  dateRangeNotYet?: string
  /**
   * RA.SPINE S5 (additive; defaults `true`, so every existing page is byte-identical).
   *
   * The market picker was the one control here with no off switch, and that is a defect at eleven
   * pages rather than at one. Each of the ten Rules & Automation pages currently passes a
   * `markets: string[]` derived from **whichever campaigns happened to load** — which is the exact
   * defect `AdsMarketplaceProvider` was written about: *"each analytics page kept its own local
   * market filter … so nothing agreed with anything else."* A page's picker can therefore be
   * missing DE simply because DE had no rows in that page's current window.
   *
   * Those ten wire to the provider in their OWN sessions; this prop is what makes that possible,
   * because a page moving its market control into a scope bar of its own must be able to stop
   * rendering the header's — otherwise it ships two controls for one fact, which is precisely what
   * sank the reverted RA scope bar (`7db1a4ed6`).
   *
   * ⚠ Off means the page owns the market elsewhere and says so. It does not mean the page has no
   * market: a header with no picker and no scope bar leaves the operator unable to see which market
   * they are reading, which is worse than a picker built from the wrong list.
   */
  showMarket?: boolean
  /**
   * 🔴 AM-26 — set on a page that cannot filter by market YET (its data has no market to filter on). The picker stays
   * (the Owner keeps placeholder controls) but it no longer pretends: it reads "All markets", and its menu says why
   * instead of listing markets that do nothing when picked. The text is the reason, in plain words.
   */
  marketNotYet?: string
  /**
   * 🔴 HV.10 — whether "All markets" is offered. Defaults TRUE, which is what this header
   * hardcoded, so every existing consumer is unchanged.
   *
   * It is a prop because it was a lie on at least one page: the Keyword Tracker's route returns
   * **400** for `market=all` (`KT_MARKETS` is IT/DE/ES/FR), so the option was offered on a page
   * that cannot serve it — the request only failed quietly because that page's `push` happened to
   * drop the param and fall back to IT. A page that cannot serve `all` should not show it.
   */
  allowAllMarkets?: boolean
  /**
   * HV.10 — pass BOTH to turn the picker into a multi-select. Absent ⇒ unchanged single-select.
   * `[]` means "all markets".
   */
  marketValues?: string[]
  onMarketValuesChange?: (codes: string[]) => void
  /** Opt in on pages that own or receive recorded changes. Off everywhere else by default. */
  showChangeLog?: boolean
  primaryAction?: HeaderPrimary
  // ER1 (additive; Amazon default) — the account-cluster brand mark. eBay
  // pages pass 'ebay' so the header stops showing the amazon wordmark.
  // Google Ads step 1a — 'google': read only, no market picker and no change log of Nexus's own (Nexus makes no
  // change in Google Ads), so neither the amazon wordmark nor the Amazon change log may appear there.
  // Meta ads step 2 — 'meta': read only like Google (no market picker, no change log of Nexus's own).
  channel?: 'amazon' | 'ebay' | 'google' | 'meta'
}) {
  const pathname = usePathname()
  const changeLogHref = channel === 'ebay' ? '/marketing/ads/changelog?chs=ebay' : channel === 'google' || channel === 'meta' ? null : '/marketing/ads/changelog'
  const [open, setOpen] = useState<'' | 'action'>('')
  const close = () => setOpen('')
  // AM-16 — the default window is the 7 complete days ending yesterday (DateRangePicker's rule).
  const [ownRange, setOwnRange] = useState(() => lastCompleteDays(7))
  // Controlled when the parent passes one, uncontrolled otherwise — see the `dateRange` prop doc.
  const shownRange = dateRange ?? ownRange

  // APS.2a — these pages pass a plain string[] of markets they saw in their own
  // data, and every one of those is selectable-as-a-filter. Widen to the shared
  // AdsMarket shape with launchable:true so the extracted control behaves
  // exactly as this header did before.
  //
  // Ads wave 4c — every option stays selectable (this is a filter, and a market Nexus only reads has data to show), but
  // a reading-only market says so in its row, from the connections list.
  const ads = useAdsMarketplaceOptional()
  const marketOptions: AdsMarket[] = markets.map((m) => {
    const known = channel === 'amazon' ? ads?.markets.find((x) => x.code === m) : undefined
    const readingOnly = !!known && !known.launchable
    return {
      code: m, label: known?.label ?? '', mode: known?.mode ?? 'production', writesEnabled: known?.writesEnabled ?? true, launchable: true,
      note: readingOnly ? 'reading only' : null,
      whyNot: readingOnly ? known?.whyNot ?? null : null,
    }
  })

  /**
   * AM-28 — the operator's market choice is SHARED across the Amazon ads pages and remembered for this viewer: moving
   * this control also moves the provider's `scopeMarket`, which the next ads page starts from. Only the operator's own
   * move does this (never a deep link), and only for an Amazon market the console reads or "all markets" — an eBay
   * page's market is not an Amazon scope.
   */
  const changeMarket = (m: string) => {
    if (channel === 'amazon' && ads && (m === ALL_MARKETS || ads.readMarkets.includes(m))) ads.setScopeMarket(m)
    onMarketChange(m)
  }

  // Ads wave 4c — a market Nexus only reads shows its data on every page, and says once, under the header, that its
  // ads are not changed from here (each write control there is off with the same reason).
  const readOnly = channel === 'amazon' && showMarket && ads && market && market !== ALL_MARKETS && ads.readMarkets.includes(market)
    ? ads.writeAccess(market)
    : null

  return (
    <>
    {/* 2026-12-24 — the head band of the platform (`_frame/AdsBand.tsx`): crumbs, title and this header's own controls. */}
    <AdsPageHead today title={title} subtitle={subtitle} actions={<>
        {/* Channel-aware: the eBay console has its own complete change log, and sending an eBay
            operator to the Amazon one would be worse than showing nothing. Hidden when you are
            already there. Navigates in place rather than a new tab — this is top-level console
            navigation, unlike the drawer's link, where a new tab exists to preserve the drawer. */}
        {showChangeLog && changeLogHref && pathname !== changeLogHref && (
          <Button asChild variant="ghost">
            <Link href={changeLogHref} title="Every change Nexus made to this account — what changed, what caused it, and whether it reached the channel">
              <History size={14} /> Change Log
            </Link>
          </Button>
        )}
        {/* The spinning state is the DS Spinner, not `<RefreshCw className="spin">`: the only rule
            that animated that icon was `.h10-hbtn .spin`, so dropping `.h10-hbtn` would have left
            a silently motionless "spinner". */}
        {showDataSync && <Button variant="ghost" onClick={onDataSync} disabled={syncing} title={dataSyncTip}>{syncing ? <Spinner size={14} /> : <RefreshCw size={14} />} {dataSyncLabel}</Button>}

        {showDateRange && <DateRangePicker value={shownRange} disabledReason={dateRangeNotYet} onChange={(s, e) => { setOwnRange({ start: s, end: e }); onDateRange?.(s, e) }} />}

        {/* market / account selector — shared with the campaign builders (APS.2a).
            `showMarket` is off only for a page that owns the control elsewhere — see the prop. */}
        {showMarket && (
          <MarketSelect
            markets={marketOptions}
            value={market}
            onChange={changeMarket}
            values={marketValues}
            onValuesChange={onMarketValuesChange}
            allowAll={allowAllMarkets}
            notYet={marketNotYet}
            brand={channel === 'ebay' ? <EbayMark /> : channel === 'google' ? <span>Google</span> : channel === 'meta' ? <span>Meta</span> : <span className="amz">amazon</span>}
          />
        )}

        {/* Primary: a single button (e.g. "+ Rule") when primaryAction is set,
            otherwise the Action ▾ dropdown. */}
        {primaryAction ? (
          primaryAction.href
            ? <Button asChild variant="primary"><Link href={primaryAction.href}>{primaryAction.icon}{primaryAction.label}</Link></Button>
            : <Button variant="primary" onClick={primaryAction.onClick}>{primaryAction.icon}{primaryAction.label}</Button>
        ) : actions?.length ? (
          // RPT.1 — only render Action ▾ when there is at least one action. Pages with
          // neither `primaryAction` nor `actions` (Change Log, Reporting) were showing a
          // primary button that opened an empty popover.
          <div className="h10-hsel">
            <Button variant="primary" aria-haspopup="menu" aria-expanded={open === 'action'} onClick={() => setOpen(open === 'action' ? '' : 'action')}><ChevronDown size={14} /> Action</Button>
            {open === 'action' && <>
              <button type="button" className="h10-menu-back" aria-label="Close" onClick={close} />
              <div className="h10-menu right">
                {(actions ?? []).map((a) => a.href
                  ? <Link key={a.label} href={a.href} className="lk" onClick={close}>{a.label}</Link>
                  : <button type="button" key={a.label} onClick={() => { a.onClick?.(); close() }}>{a.label}</button>)}
              </div>
            </>}
          </div>
        ) : null}
    </>} />
    {readOnly && !readOnly.canWrite && (
      <Banner tone="info" title={READING_ONLY}>{readingOnlyDetail(readOnly.reason)}</Banner>
    )}
    </>
  )
}
