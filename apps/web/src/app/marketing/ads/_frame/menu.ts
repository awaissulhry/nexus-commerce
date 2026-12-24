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
 *
 * Addresses are without the business (`/w/<id>`): the links add it.
 */
import {
  Atom, Bell, BookOpen, Bot, CalendarClock, CalendarDays, ChartColumn, ChartLine, Clock, FileSpreadsheet, FileText, FlaskConical, Gauge, HandCoins, History, Layers,
  LayoutGrid, Lightbulb, Mail, Map as MapIcon, MessageSquareText, Package, PieChart, Plug, Radar, Settings, ShieldBan, ShieldCheck, ShoppingBag, SlidersHorizontal, Sparkles, Sprout, SquarePlus,
  Store, Table2, Target, Users, WandSparkles, Workflow, type LucideIcon,
} from 'lucide-react'
import type { WorkspaceNavGroup } from '@/design-system/patterns/WorkspaceSubheader'
import type { RailNavItem } from '@/design-system/patterns/shell'

export const ADS_ROOT = '/marketing/ads'
const RULES = `${ADS_ROOT}/rules-automation`
const SETTINGS = `${ADS_ROOT}/settings`

/** What can stand as a number on a row (`frameFacts.ts` reads them). */
export type CountKey = 'suggestions' | 'bids' | 'budget' | 'placement' | 'new-keywords' | 'negatives'
export type Counts = Partial<Record<CountKey, number>>

export interface AdsRow {
  id: string
  label: string
  href: string
  icon: LucideIcon
  /** Other addresses that belong to this row (besides its own and what lies under it). */
  also?: readonly string[]
  count?: CountKey
  planned?: true
  where?: true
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
  { id: 'overview', label: 'Overview', href: `${ADS_ROOT}/dashboard`, icon: Gauge, groups: [
    { id: 'overview', label: 'Overview', hideLabel: true, rows: [{ id: 'overview', label: 'Overview', href: `${ADS_ROOT}/dashboard`, icon: Gauge }] },
    old([
      { id: 'account', label: 'Account overview', href: `${ADS_ROOT}/account-overview`, icon: LayoutGrid },
      { id: 'ebay-overview', label: 'eBay dashboard', href: `${ADS_ROOT}/ebay`, icon: ShoppingBag },
    ]),
  ] },
  { id: 'products', label: 'Products', href: `${ADS_ROOT}/products`, icon: Package, planned: true, groups: [
    { id: 'products', label: 'Products', hideLabel: true, rows: [{ id: 'products', label: 'Products', href: `${ADS_ROOT}/products`, icon: Package, planned: true }] },
    old([{ id: 'ebay-products', label: 'eBay products', href: `${ADS_ROOT}/ebay/products`, icon: ShoppingBag }]),
  ] },
  { id: 'suggestions', label: 'Suggestions', href: `${ADS_ROOT}/suggestions`, icon: Lightbulb, count: 'suggestions', also: [`${ADS_ROOT}/recommendations`] },
  { id: 'health', label: 'Alerts & health', href: `${ADS_ROOT}/health`, icon: Bell },
  { id: 'manager', label: 'Ad Manager', href: `${ADS_ROOT}/campaigns`, icon: Table2, groups: [
    { id: 'manager', label: 'Ad Manager', hideLabel: true, rows: [
      { id: 'campaigns', label: 'Amazon campaigns', href: `${ADS_ROOT}/campaigns`, icon: Table2 },
      { id: 'portfolios', label: 'Portfolios', href: `${ADS_ROOT}/portfolios`, icon: Layers },
    ] },
    old([
      { id: 'ebay-campaigns', label: 'eBay campaigns', href: `${ADS_ROOT}/ebay/campaigns`, icon: ShoppingBag },
      { id: 'google', label: 'Google campaigns', href: `${ADS_ROOT}/google`, icon: ChartLine },
      { id: 'meta', label: 'Meta campaigns', href: `${ADS_ROOT}/meta`, icon: ChartLine },
    ]),
  ] },
  { id: 'create', label: 'New campaign & Excel', href: `${ADS_ROOT}/campaign-builder`, icon: SquarePlus, groups: [
    { id: 'create', label: 'New campaign & Excel', hideLabel: true, rows: [
      { id: 'create-amazon', label: 'New Amazon campaign', href: `${ADS_ROOT}/campaign-builder`, icon: SquarePlus, also: [`${ADS_ROOT}/blueprints`] },
      { id: 'create-ebay', label: 'New eBay campaign', href: `${ADS_ROOT}/ebay/campaigns/new`, icon: SquarePlus },
      { id: 'excel', label: 'Excel', href: `${ADS_ROOT}/bulk`, icon: FileSpreadsheet },
    ] },
  ] },
  { id: 'budget-manager', label: 'Budget Manager', href: `${ADS_ROOT}/budget-manager`, icon: HandCoins },
  { id: 'calendar', label: 'Calendar', href: `${ADS_ROOT}/calendar`, icon: CalendarDays, planned: true },
  { id: 'rules', label: 'Rules & automation', href: `${RULES}/control-room`, icon: WandSparkles, also: [RULES], listsItself: true, groups: [
    { id: 'rules', label: 'Rules & automation', hideLabel: true, rows: [
      { id: 'control', label: 'Control room', href: `${RULES}/control-room`, icon: SlidersHorizontal },
      { id: 'bid', label: 'Bids', href: `${RULES}/bid`, icon: Target, count: 'bids', where: true },
      { id: 'hourly', label: 'Hourly bids', href: `${RULES}/dayparting`, icon: Clock, where: true },
      { id: 'budgets', label: 'Budgets', href: `${RULES}/budget`, icon: CalendarClock, count: 'budget' },
      { id: 'placements', label: 'Placements', href: `${RULES}/placement`, icon: LayoutGrid, count: 'placement' },
      { id: 'keyword-harvest', label: 'Keyword harvest', href: `${RULES}/keyword-harvest`, icon: Sprout, count: 'new-keywords' },
      { id: 'negative-targeting', label: 'Negative targeting', href: `${RULES}/negative-targeting`, icon: ShieldBan, count: 'negatives' },
      { id: 'rank', label: 'Rank & share', href: `${RULES}/keyword-tracker`, icon: Radar },
    ] },
    old([
      { id: 'apply', label: 'Apply rules', href: `${RULES}/apply-rules`, icon: Workflow },
      { id: 'automations', label: 'All automations', href: `${RULES}/automations`, icon: WandSparkles, also: [`${RULES}/builder`] },
      { id: 'budget-schedules', label: 'Budget schedules', href: `${RULES}/budget-schedules`, icon: CalendarClock },
      { id: 'share', label: 'Share of voice', href: `${RULES}/share-of-voice`, icon: PieChart },
      { id: 'map', label: 'Map of the account', href: `${ADS_ROOT}/autopilot`, icon: MapIcon },
      { id: 'ebay-rules', label: 'eBay rules', href: `${ADS_ROOT}/ebay/automation`, icon: ShoppingBag },
      { id: 'fleet', label: 'Agent Fleet', href: '/fleet', icon: Bot, commerce: true, also: [`${RULES}/fleet`] },
    ]),
  ] },
  { id: 'ai', label: 'AI Advertising', href: `${ADS_ROOT}/ai-advertising`, icon: Sparkles },
  { id: 'analytics', label: 'Analytics', href: `${ADS_ROOT}/analytics`, icon: ChartColumn, listsItself: true, groups: [
    { id: 'analytics', label: 'Analytics', hideLabel: true, rows: [
      { id: 'numbers', label: 'Numbers', href: `${ADS_ROOT}/analytics`, icon: ChartColumn },
      { id: 'works', label: 'What works', href: `${ADS_ROOT}/what-works`, icon: FlaskConical, planned: true },
      { id: 'letter', label: 'Monday letter', href: `${ADS_ROOT}/letter`, icon: Mail, planned: true },
    ] },
    old([
      { id: 'ebay-digest', label: 'eBay weekly digest', href: `${ADS_ROOT}/ebay/digest`, icon: Mail },
      { id: 'amc', label: 'AMC insights', href: `${ADS_ROOT}/amc`, icon: Atom },
      { id: 'audiences', label: 'Audience insights', href: `${ADS_ROOT}/amc/audiences`, icon: Users },
    ]),
  ] },
  { id: 'reports', label: 'Reporting', href: `${ADS_ROOT}/reporting`, icon: FileText, groups: [
    { id: 'reports', label: 'Reporting', hideLabel: true, rows: [{ id: 'reports', label: 'Reporting', href: `${ADS_ROOT}/reporting`, icon: FileText }] },
    old([{ id: 'brand', label: 'Brand metrics', href: `${ADS_ROOT}/reporting/brand-metrics`, icon: PieChart }]),
  ] },
  { id: 'log', label: 'Change log', href: `${ADS_ROOT}/changelog`, icon: History, groups: [
    { id: 'log', label: 'Change log', hideLabel: true, rows: [
      { id: 'amazon-log', label: 'Amazon changes', href: `${ADS_ROOT}/changelog`, icon: History },
      { id: 'ebay-log', label: 'eBay changes', href: `${ADS_ROOT}/ebay/change-log`, icon: History },
    ] },
  ] },
  { id: 'settings', label: 'Ads settings', href: SETTINGS, icon: Settings, planned: true, also: [`${ADS_ROOT}/account-settings`], groups: [
    { id: 'settings', label: 'Ads settings', hideLabel: true, rows: [
      { id: 'settings', label: 'Start here', href: SETTINGS, icon: Settings, planned: true },
      { id: 'trust', label: 'Trust', href: `${ADS_ROOT}/trust`, icon: ShieldCheck },
      { id: 'limits', label: 'Limits', href: `${RULES}/control-room?tab=limits`, icon: SlidersHorizontal },
    ] },
    { id: 'commerce', label: 'In Commerce, new tab', rows: [
      { id: 'connections', label: 'Amazon connections', href: '/settings/advertising', icon: Plug, commerce: true },
      { id: 'google-settings', label: 'Google account', href: '/settings/channels/google', icon: Plug, commerce: true },
      { id: 'meta-settings', label: 'Meta account', href: '/settings/channels/meta', icon: Plug, commerce: true },
      { id: 'messages', label: 'Alerts and messages', href: '/settings/notifications', icon: MessageSquareText, commerce: true },
      { id: 'people', label: 'Who may do what', href: '/settings/team', icon: Users, commerce: true },
    ] },
  ] },
]

const rowsOf = (part: AdsPart): AdsRow[] => part.groups?.flatMap((g) => [...g.rows]) ?? []
const bare = (href: string) => href.split(/[?#]/)[0] ?? href
const claims = (row: AdsRow, path: string): number => {
  let best = -1
  if (row.href.includes('?')) return best // a view of another row's page: never "where am I" by itself
  for (const at of [row.href, ...(row.also ?? [])]) if ((path === at || path.startsWith(`${at}/`)) && at.length > best) best = at.length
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
  const path = bare(href)
  return PARTS.some((p) => [p, ...rowsOf(p)].some((r) => r.where === true && !r.commerce && claims(r, path) >= 0))
}

export interface AdsCrumb { label: string; href: string }
/** "Advertising › Rules & automation › Bids", then the page's own name when it is not a row ("New rule"). */
export function crumbsAt(path: string, own?: string): AdsCrumb[] {
  const at = rowAt(path)
  const out: AdsCrumb[] = [{ label: 'Advertising', href: PARTS[0]!.href }]
  if (at && at.part !== PARTS[0]) {
    out.push({ label: at.part.label, href: at.part.href })
  }
  if (at && at.row !== at.part && at.row.href !== at.part.href) out.push({ label: at.row.label, href: at.row.href })
  else if (at?.part.listsItself && at.row !== at.part) out.push({ label: at.row.label, href: at.row.href })
  if (own && own !== out.at(-1)!.label) out.push({ label: own, href: path })
  return out
}

/**
 * The address a row has in the rail. The rail marks a section by the start of an address, and the eBay dashboard's is the
 * start of every eBay page: with a slash at its end it is only itself. The rail's link takes the slash away again.
 */
const EBAY = `${ADS_ROOT}/ebay`
export const railHref = (href: string): string => (href === EBAY ? `${EBAY}/` : href)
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

/** The second menu of the part a page is in, or null when the part has none. `icon` and `href` are the app's. */
export function secondMenu(path: string, counts: Counts, draw: { icon: (Icon: LucideIcon) => WorkspaceNavGroup['items'][number]['icon']; href: (row: AdsRow) => string }): { title: string; groups: WorkspaceNavGroup[] } | null {
  const at = rowAt(path)
  if (!at?.part.groups) return null
  return {
    title: at.part.label,
    groups: at.part.groups.map((g) => ({
      id: g.id, label: g.label, hideLabel: g.hideLabel,
      items: g.rows.map((r) => ({
        id: r.id, label: r.label, href: draw.href(r), icon: draw.icon(r.icon), active: r === at.row,
        badge: countOf(counts, r.count) ?? (r.planned ? 'Planned' : undefined),
        badgeTone: r.count ? 'yellow' as const : undefined,
        ...(r.commerce ? { target: '_blank' as const, targetLabel: 'opens in a new tab' } : {}),
      })),
    })),
  }
}

/** The pages as commands of the search (⌘K): one per address, not the planned ones. */
export function adsCommands(): Array<{ id: string; label: string; icon: LucideIcon; href: string; keywords: string }> {
  return PARTS.flatMap((p) => (p.groups ? rowsOf(p) : [p])).filter((r) => !r.commerce && !r.planned)
    .map((r) => ({ id: `ads-${r.id}`, label: `Go to ${r.label} (Advertising)`, icon: r.icon, href: r.href, keywords: 'advertising ads ppc' }))
}

/** A page of Commerce, which opens in a new tab. */
export const isCommerceHref = (href: string): boolean => !href.startsWith(`${ADS_ROOT}/`) && href !== ADS_ROOT

/**
 * Pages of today that draw no page head of the platform (a wizard with a title of its own, a cockpit): the frame gives
 * them a line with the crumbs and the button of the second menu, and leaves the page as it is. A page that is built new
 * uses `AdsPage` and is not in this list; the test holds list and pages together.
 */
export const TRAIL_ONLY: readonly RegExp[] = [
  /^\/marketing\/ads\/account-overview$/,
  /^\/marketing\/ads\/amc(\/audiences)?$/,
  /^\/marketing\/ads\/autopilot$/,
  /^\/marketing\/ads\/ai-advertising\/new-goal$/,
  /^\/marketing\/ads\/campaign-builder(\/|$)/,
  /^\/marketing\/ads\/ebay\/campaigns\/new(\/|$)/,
  /^\/marketing\/ads\/ebay\/automation\/rules\//,
  /^\/marketing\/ads\/portfolios\/[^/]+$/,
  /^\/marketing\/ads\/rules-automation\/builder(\/|$)/,
  /^\/marketing\/ads\/rules-automation\/fleet(\/|$)/,
]
export const isTrailOnly = (path: string): boolean => TRAIL_ONLY.some((r) => r.test(path))
