/**
 * The menus of Nexus Advertising, a platform of its own beside Commerce: Commerce has one link that opens it, and it has
 * one link back. Pure data and pure rules (`menu.vitest.test.ts`); `AdsFrame`, `AdsBand` and the crumbs draw them.
 *
 *   PARTS     the main menu, in order. A part with `groups` has a second menu behind the button in its page head, as the
 *             product page of Commerce has.
 *   planned   the row's page is not built yet: it opens a page that says so and links to where the work is done today.
 *   old       a page of today that has no row in the plan. It keeps its place here until the new page does its job; then
 *             the row goes away with the page. No page of the old menu may be missing (the test holds this).
 *   where     the page follows the choice of channels and markets, so links to it take the choice along.
 *   ebay      what the row is for eBay, when only eBay is chosen: `works` (perhaps under another name), or `amazon`: the page is
 *             there and says why eBay has none of it. The second menu shows them in two groups then.
 *
 * Addresses are without the business (`/w/<id>`): the links add it.
 */
import {
  Bell, BookOpen, Bot, CalendarClock, CalendarDays, ChartColumn, Clock, FileText, FlaskConical, Gauge, HandCoins, History, LayoutGrid,
  Lightbulb, Mail, MessageSquareText, Package, Plug, Radar, Rocket, Settings, ShieldBan, ShieldCheck, ShoppingBag,
  SlidersHorizontal, Sparkles, Sprout, SquarePlus, Store, Table2, Target, Users, WandSparkles, Zap, type LucideIcon,
} from 'lucide-react'
import type { WorkspaceNavGroup } from '@/design-system/patterns/WorkspaceSubheader'
import type { RailNavItem } from '@/design-system/patterns/shell'

export const ADS_ROOT = '/marketing/ads'
const RULES = `${ADS_ROOT}/rules-automation`
const SETTINGS = `${ADS_ROOT}/settings`

/** What can stand as a number on a row (`frameFacts.ts` reads them). */
export type CountKey = 'suggestions' | 'alerts' | 'bids' | 'budget' | 'placement' | 'new-keywords' | 'negatives'
export type Counts = Partial<Record<CountKey, number>>

export interface AdsRow {
  id: string
  label: string
  href: string
  icon: LucideIcon
  /** Only the addresses themselves, not what lies under them: the one of the Overview is the start of every page. */
  exact?: true
  /** Other addresses that belong to this row (besides its own and what lies under it). */
  also?: readonly string[]
  count?: CountKey
  planned?: true
  where?: true
  ebay?: { works: true; label?: string } | 'amazon'
  /** A page of Commerce: it opens in a new tab. */
  commerce?: true
}
export interface AdsRowGroup { id: string; label: string; hideLabel?: true; rows: readonly AdsRow[] }
export interface AdsPart extends AdsRow {
  groups?: readonly AdsRowGroup[]
  /** The rail lists the part's own page among its rows ("Control room" under "Rules & automation"). */
  listsItself?: true
}

const old = (rows: AdsRow[]): AdsRowGroup => ({ id: 'today', label: 'Also here today', rows })

export const PARTS: readonly AdsPart[] = [
  { id: 'overview', label: 'Overview', href: ADS_ROOT, icon: Gauge, where: true, exact: true, also: [`${ADS_ROOT}/dashboard`, `${ADS_ROOT}/account-overview`, `${ADS_ROOT}/ebay`] },
  { id: 'products', label: 'Products', href: `${ADS_ROOT}/products`, icon: Package, where: true },
  { id: 'suggestions', label: 'Suggestions', href: `${ADS_ROOT}/suggestions`, icon: Lightbulb, count: 'suggestions', where: true, also: [`${ADS_ROOT}/recommendations`] },
  { id: 'health', label: 'Alerts & health', href: `${ADS_ROOT}/health`, icon: Bell, count: 'alerts', where: true },
  // One page for every channel. A single campaign, ad group or portfolio still has its page of today, by channel.
  { id: 'manager', label: 'Ad Manager', href: `${ADS_ROOT}/campaigns`, icon: Table2, where: true, also: [`${ADS_ROOT}/portfolios`, `${ADS_ROOT}/ebay/campaigns`, `${ADS_ROOT}/ebay/products`, `${ADS_ROOT}/google`, `${ADS_ROOT}/meta`] },
  { id: 'create', label: 'New campaign & Excel', href: `${ADS_ROOT}/create`, icon: SquarePlus, where: true, also: [`${ADS_ROOT}/campaign-builder`, `${ADS_ROOT}/blueprints`, `${ADS_ROOT}/ebay/campaigns/new`, `${ADS_ROOT}/bulk`] },
  { id: 'budget-manager', label: 'Budget Manager', href: `${ADS_ROOT}/budget-manager`, icon: HandCoins, where: true },
  { id: 'calendar', label: 'Calendar', href: `${ADS_ROOT}/calendar`, icon: CalendarDays, where: true },
  { id: 'rules', label: 'Rules & automation', href: `${RULES}/control-room`, icon: WandSparkles, where: true, also: [RULES], listsItself: true, groups: [
    { id: 'rules', label: 'Rules & automation', hideLabel: true, rows: [
      { id: 'control', label: 'Control room', href: `${RULES}/control-room`, icon: SlidersHorizontal, where: true, ebay: { works: true }, also: [`${RULES}/apply-rules`, `${RULES}/automations`, `${RULES}/builder`, `${ADS_ROOT}/autopilot`] },
      { id: 'bid', label: 'Bids', href: `${RULES}/bid`, icon: Target, count: 'bids', where: true, ebay: { works: true, label: 'Rates and bids' } },
      { id: 'hourly', label: 'Hourly bids', href: `${RULES}/dayparting`, icon: Clock, where: true, ebay: 'amazon' },
      { id: 'budgets', label: 'Budgets', href: `${RULES}/budget`, icon: CalendarClock, count: 'budget', where: true, ebay: { works: true }, also: [`${RULES}/budget-schedules`] },
      { id: 'placements', label: 'Placements', href: `${RULES}/placement`, icon: LayoutGrid, count: 'placement', where: true, ebay: 'amazon' },
      { id: 'keyword-harvest', label: 'Keyword harvest', href: `${RULES}/keyword-harvest`, icon: Sprout, count: 'new-keywords', where: true, ebay: { works: true } },
      { id: 'negative-targeting', label: 'Negative targeting', href: `${RULES}/negative-targeting`, icon: ShieldBan, count: 'negatives', where: true, ebay: { works: true } },
      { id: 'rank', label: 'Rank & share', href: `${RULES}/keyword-tracker`, icon: Radar, where: true, ebay: 'amazon', also: [`${RULES}/share-of-voice`] },
    ] },
    old([
      { id: 'ebay-rules', label: 'eBay rules', href: `${ADS_ROOT}/ebay/automation`, icon: ShoppingBag },
      { id: 'fleet', label: 'Agent Fleet', href: '/fleet', icon: Bot, commerce: true, also: [`${RULES}/fleet`] },
    ]),
  ] },
  { id: 'ai', label: 'AI Advertising', href: `${ADS_ROOT}/ai-advertising`, icon: Sparkles },
  { id: 'analytics', label: 'Analytics', href: `${ADS_ROOT}/analytics`, icon: ChartColumn, where: true, listsItself: true, groups: [
    { id: 'analytics', label: 'Analytics', hideLabel: true, rows: [
      // The two old pages about groups of people (AMC) are its part "Audiences".
      { id: 'numbers', label: 'Numbers', href: `${ADS_ROOT}/analytics`, icon: ChartColumn, where: true, also: [`${ADS_ROOT}/amc`, `${ADS_ROOT}/amc/audiences`] },
      { id: 'works', label: 'What works', href: `${ADS_ROOT}/what-works`, icon: FlaskConical, where: true },
      { id: 'letter', label: 'Monday letter', href: `${ADS_ROOT}/letter`, icon: Mail, where: true },
    ] },
  ] },
  // Every report opens under this address; "Brand metrics" is one of them, and the part Brand.
  { id: 'reports', label: 'Reporting', href: `${ADS_ROOT}/reporting`, icon: FileText, where: true, also: [`${ADS_ROOT}/reporting/brand-metrics`] },
  // Amazon and eBay in one list, and the weeks of both: the old change log and weekly digest of eBay lead here.
  { id: 'log', label: 'Change log', href: `${ADS_ROOT}/changelog`, icon: History, where: true, also: [`${ADS_ROOT}/ebay/change-log`, `${ADS_ROOT}/ebay/digest`] },
  // One page with seven parts. The page Trust, the health of the reports and the connections of Commerce are parts of it now.
  { id: 'settings', label: 'Ads settings', href: SETTINGS, icon: Settings, also: [`${ADS_ROOT}/account-settings`, `${ADS_ROOT}/trust`], groups: [
    { id: 'settings', label: 'Ads settings', hideLabel: true, rows: [
      { id: 'settings', label: 'Start here', href: SETTINGS, icon: Rocket },
      { id: 'connections', label: 'Connections', href: `${SETTINGS}?tab=connections`, icon: Plug },
      { id: 'trust', label: 'Trust', href: `${SETTINGS}?tab=trust`, icon: ShieldCheck },
      { id: 'limits', label: 'Limits', href: `${SETTINGS}?tab=limits`, icon: SlidersHorizontal },
      { id: 'automation', label: 'Automation', href: `${SETTINGS}?tab=automation`, icon: Zap },
      { id: 'messages', label: 'Alerts and messages', href: `${SETTINGS}?tab=alerts`, icon: MessageSquareText },
      { id: 'people', label: 'Who may do what', href: `${SETTINGS}?tab=people`, icon: Users },
    ] },
    { id: 'commerce', label: 'In Commerce, new tab', rows: [
      { id: 'google-settings', label: 'Google account', href: '/channels?type=google&part=connection', icon: Plug, commerce: true },
      { id: 'meta-settings', label: 'Meta account', href: '/channels?type=meta&part=connection', icon: Plug, commerce: true },
    ] },
  ] },
]

const rowsOf = (part: AdsPart): AdsRow[] => part.groups?.flatMap((g) => [...g.rows]) ?? []
const bare = (href: string) => href.split(/[?#]/)[0] ?? href
const claims = (row: AdsRow, path: string): number => {
  let best = -1
  if (row.href.includes('?')) return best // a view of another row's page: never "where am I" by itself
  for (const at of [row.href, ...(row.also ?? [])]) if ((path === at || (!row.exact && path.startsWith(`${at}/`))) && at.length > best) best = at.length
  return best
}

export interface AdsPlaceInMenu { part: AdsPart; row: AdsRow }
/** Where am I: the part, and its row. The longest address wins, so `/ebay/campaigns/new` is "New eBay campaign". */
export function rowAt(path: string): AdsPlaceInMenu | null {
  let win = null as AdsPlaceInMenu | null, best = -1
  for (const part of PARTS) {
    for (const row of [part, ...rowsOf(part)]) {
      const score = claims(row, path)
      // On a tie the row of the second menu wins over its part.
      if (score < 0 || score < best || (score === best && win?.part !== part)) continue
      win = { part, row }
      best = score
    }
  }
  return win
}

/** Links to these pages take the choice of channels and markets along. */
export function followsWhere(href: string): boolean {
  // The row the address belongs to decides: "New eBay campaign" starts with an address of the Ad Manager, but is not it.
  const row = rowAt(bare(href))?.row
  return row?.where === true && !row.commerce
}

export interface AdsCrumb { label: string; href: string }
/** The name of a row; with only eBay chosen some have another one ("Rates and bids"). */
export const labelOf = (row: AdsRow, onlyEbay: boolean): string => (onlyEbay && typeof row.ebay === 'object' ? row.ebay.label : undefined) ?? row.label

/** "Advertising › Rules & automation › Bids", then the page's own name when it is not a row ("New rule"). */
export function crumbsAt(path: string, own?: string, onlyEbay = false): AdsCrumb[] {
  const at = rowAt(path)
  const out: AdsCrumb[] = [{ label: 'Advertising', href: PARTS[0]!.href }]
  if (at && at.part !== PARTS[0]) {
    out.push({ label: at.part.label, href: at.part.href })
  }
  if (at && at.row !== at.part && at.row.href !== at.part.href) out.push({ label: labelOf(at.row, onlyEbay), href: at.row.href })
  else if (at?.part.listsItself && at.row !== at.part) out.push({ label: labelOf(at.row, onlyEbay), href: at.row.href })
  if (own && own !== out.at(-1)!.label) out.push({ label: own, href: path })
  return out
}

/**
 * The address a row has in the rail. The rail marks a section by the start of an address, and the one of the Overview is the
 * start of every page: with a slash at its end it is only itself. The rail's link takes the slash away again.
 */
export const railHref = (href: string): string => (href === ADS_ROOT ? `${ADS_ROOT}/` : href)
export const fromRailHref = (href: string): string => href.replace(/\/$/, '') || '/'

/** What the rail is told as "the page you are on": the row's own address, so exactly one row is marked. */
export function railPath(path: string): string {
  const at = rowAt(path)
  if (!at) return ''
  const listed = rowsOf(at.part).some((r) => r === at.row && !hiddenInRail(at.part, r))
  return railHref(listed || at.row === at.part ? at.row.href : at.part.href)
}
/** The second menu names the part's own page once more; in the rail the part's row is enough, so it can be the marked one. */
const hiddenInRail = (part: AdsPart, row: AdsRow) => row.href === part.href && !part.listsItself
const countOf = (counts: Counts, key: CountKey | undefined) => (key && counts[key] ? counts[key] : undefined)

export function railItems(counts: Counts, commerceHref: string): RailNavItem[] {
  return [
    ...PARTS.map((part): RailNavItem => {
      const rows = rowsOf(part).filter((r) => !hiddenInRail(part, r))
      return {
        label: part.label, href: railHref(part.href), Icon: part.icon,
        badge: countOf(counts, part.count), badgeTone: 'warning',
        ...(rows.length ? { children: rows.map((r) => ({ label: r.label, href: railHref(r.href) })) } : {}),
      }
    }),
    { label: 'Learn about ads', href: 'learn', Icon: BookOpen, external: 'https://advertising.amazon.com' },
    { label: 'Nexus Commerce', href: 'commerce', Icon: Store, external: commerceHref },
  ]
}

/** With only eBay chosen: the groups that hold pages of it become "Works on eBay" and, under it, "Only on Amazon". Other groups stay. */
export function groupsFor(groups: readonly AdsRowGroup[], onlyEbay: boolean): readonly AdsRowGroup[] {
  return !onlyEbay ? groups : groups.flatMap((g) => (!g.rows.some((r) => r.ebay) ? [g] : [
    { id: `${g.id}-ebay`, label: 'Works on eBay', rows: g.rows.filter((r) => r.ebay !== 'amazon') }, { id: `${g.id}-amazon`, label: 'Only on Amazon', rows: g.rows.filter((r) => r.ebay === 'amazon') },
  ]))
}

/** The second menu of the part a page is in, or null when the part has none. `icon` and `href` are the app's. `onlyEbay`: eBay is the only channel chosen; the numbers beside the rows are those of Amazon's rules, so none stands there then. */
export function secondMenu(path: string, counts: Counts, draw: { icon: (Icon: LucideIcon) => WorkspaceNavGroup['items'][number]['icon']; href: (row: AdsRow) => string }, onlyEbay = false): { title: string; groups: WorkspaceNavGroup[] } | null {
  const at = rowAt(path)
  if (!at?.part.groups) return null
  return {
    title: onlyEbay && at.part.groups.some((g) => g.rows.some((r) => r.ebay)) ? `${at.part.label}, eBay` : at.part.label,
    groups: groupsFor(at.part.groups, onlyEbay).map((g) => ({
      id: g.id, label: g.label, hideLabel: g.hideLabel,
      items: g.rows.map((r) => ({
        id: r.id, label: labelOf(r, onlyEbay), href: draw.href(r), icon: draw.icon(r.icon), active: r === at.row,
        badge: (onlyEbay && r.ebay ? undefined : countOf(counts, r.count)) ?? (r.planned ? 'Planned' : undefined),
        badgeTone: r.count ? 'yellow' as const : undefined,
        ...(r.commerce ? { target: '_blank' as const, targetLabel: 'opens in a new tab' } : {}),
      })),
    })),
  }
}

/** Pages of before that are a part of another page now. The menu does not name them; the search (⌘K) opens each with one press. */
const INSIDE: ReadonlyArray<Pick<AdsRow, 'id' | 'label' | 'href' | 'icon'> & { also: string }> = [
  { id: 'excel', label: 'Excel files', href: `${ADS_ROOT}/create?tab=excel`, icon: Table2, also: 'bulk operations upload download' },
  { id: 'map', label: 'Map of the ads', href: `${RULES}/control-room?tab=map`, icon: LayoutGrid, also: 'account map' },
  { id: 'apply-rules', label: 'Rules and limits of campaigns', href: `${RULES}/control-room?tab=campaigns`, icon: SlidersHorizontal, also: 'apply rules' },
  { id: 'rank-rules', label: 'Rules of rank and share', href: `${RULES}/keyword-tracker?view=rules`, icon: Radar, also: 'share of voice' },
  { id: 'audiences', label: 'Audiences (AMC)', href: `${ADS_ROOT}/analytics?tab=audiences`, icon: Users, also: 'marketing cloud' },
  { id: 'weeks', label: 'Weeks of the ads', href: `${ADS_ROOT}/changelog?view=weeks`, icon: History, also: 'weekly digest ebay' },
]
/** The pages as commands of the search (⌘K): one per address, not the planned ones. */
export function adsCommands(): Array<{ id: string; label: string; icon: LucideIcon; href: string; keywords: string }> {
  return [...PARTS.flatMap((p) => (p.groups ? rowsOf(p) : [p])).filter((r) => !r.commerce && !r.planned).map((r) => ({ ...r, also: '' })), ...INSIDE]
    .map((r) => ({ id: `ads-${r.id}`, label: `Go to ${r.label} (Advertising)`, icon: r.icon, href: r.href, keywords: `advertising ads ppc ${r.also}`.trim() }))
}

/** A page of Commerce, which opens in a new tab. */
export const isCommerceHref = (href: string): boolean => !href.startsWith(`${ADS_ROOT}/`) && href !== ADS_ROOT

/**
 * Pages of today that draw no page head of the platform (a wizard with a title of its own, a cockpit): the frame gives
 * them a line with the crumbs and the button of the second menu, and leaves the page as it is. A page that is built new
 * uses `AdsPage` and is not in this list; the test holds list and pages together.
 */
export const TRAIL_ONLY: readonly RegExp[] = [
  /^\/marketing\/ads\/ebay\/automation\/rules\//,
  /^\/marketing\/ads\/rules-automation\/builder(\/|$)/,
  /^\/marketing\/ads\/rules-automation\/fleet(\/|$)/,
]
export const isTrailOnly = (path: string): boolean => TRAIL_ONLY.some((r) => r.test(path))
