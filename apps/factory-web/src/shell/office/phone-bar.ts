import type { LucideIcon } from 'lucide-react'
import { Columns3, Home, ShoppingBag, Truck } from 'lucide-react'
import { findAreaNavPlace, type AreaNav, type AreaNavArea, type AreaNavItem } from '@nexus/ui/patterns/shell/index'

/**
 * owr-b-3 step 3.3 (plan § 1 group 2 "Phone bar: Today · Orders · Baskets · Shipping"; R2 B; prototype ui.js:177 `bottomBar('office', …)`;
 * replaces B-W2b-05's 4 area tabs per person + More): on a phone (under 720 px) the rail becomes FOUR FIXED PAGE TABS, the same for every
 * person — Today · Orders · Baskets · Shipping — and NO More. A tab whose page the person may not open (its navigation row is not in the
 * person's navigation: the right decides) is HIDDEN, never held (the DS bar has no held tab, and a tab that opens "not allowed" would be a
 * dead door): the Factory designer, who opens neither Orders nor Shipping, sees fewer tabs. Every area that holds none of the person's
 * tabs is a row of the person menu on a phone (as the portal, owb-po-lm5); an area that holds a tab's page is reached from that page's
 * heading button (its sub-sidebar). A place left empty in the bar is filled with the first pages of the person's own work (`OWN_WORK`,
 * by the right that work needs), never with a page they may only look at. Who keeps the stock has Stock fourth, and finds Orders in the
 * menu. A person with none of the four (one who still waits for two-factor) keeps their own `tab` areas.
 *
 * owr-b-12 (12.5 B-2; the Owner's O13 pick "follow the design", OWNER-YES 2026-11-30 00:49: a Design area, the Design desk, for the
 * designer): the designer opens no Today page, and the design's bar draws her the same Today tab (ui.js:177 ['today', 'Today', 'home']),
 * which takes her to her start, the Design desk (office.js:106-107). So a person who may not open Today but opens the Design desk has
 * the Today tab — its word, its icon, its first place — opening the desk; her Design area is no tab of its own (Products: a menu row).
 *
 * "The page used last": a person-menu area row opens the page of that area the person used last on this device (its navigation row,
 * never a record id or a filter), as the old area tabs did.
 */

/** One fixed tab: the page it opens (its navigation row's address), its word (a `shell:` key) and its icon. */
export interface PhoneTab {
  readonly id: 'today' | 'orders' | 'baskets' | 'shipping'
  readonly href: string
  readonly label: string
  readonly icon: LucideIcon
}

/**
 * The four tabs in the design's order. Words: Today and Orders are their pages' own rows' words (`nav.home.today`, `nav.sales.orders`;
 * Today's word stays owr-b-2's); Baskets and Shipping are the design's short words for the Baskets board and Ready to ship.
 * owr-b-12 (12.5 B-2): Baskets' icon is the design's 'kanban' (the sprite's square with two column rules = lucide Columns3), not the three bars it had.
 */
export const PHONE_TABS: readonly PhoneTab[] = Object.freeze([
  { id: 'today', href: '/home/today', label: 'shell:nav.home.today', icon: Home },
  { id: 'orders', href: '/sales/orders', label: 'shell:nav.sales.orders', icon: ShoppingBag },
  { id: 'baskets', href: '/production/baskets', label: 'shell:phoneBar.baskets', icon: Columns3 },
  { id: 'shipping', href: '/warehouse/ready-to-ship', label: 'shell:phoneBar.shipping', icon: Truck },
])

/** owr-b-12 (12.5 B-2): the designer's start page (areas/design/nav.ts), which the design's Today tab opens for her. */
export const DESIGN_DESK = '/home/design-desk'

/** A place the phone bar does not hold: a row of the person menu on a phone (its words, its address, its icon). */
export interface PhonePlace {
  readonly id: string
  readonly label: string
  readonly href: string
  readonly icon: LucideIcon
}

/** How many tabs the bar has room for. */
const ROOM = 4

/** Warehouse › Stock: the fourth tab of who keeps the stock or buys for it. */
export const STOCK = '/warehouse/stock'

/**
 * What fills an empty place of the bar: the page somebody's own work is on, told by the right that work needs (to look at a page is not to
 * work on it). The first ones of this list whose page the person may open.
 */
export const OWN_WORK: ReadonlyArray<{ readonly href: string; readonly right: string }> = Object.freeze([
  { href: '/admin', right: 'companies.manage' },
  { href: '/finance/invoices', right: 'invoices.manage' },
  { href: '/purchasing/orders', right: 'purchasing.manage' },
  { href: '/quality/inspections', right: 'quality.inspections.record' },
  { href: '/plant/jobs', right: 'plant.jobs.work' },
  { href: '/plant/incidents', right: 'safety.incidents.manage' },
  { href: '/people/employees', right: 'people.employees.manage' },
  { href: '/people/attendance', right: 'people.attendance.manage' },
  { href: '/plant/health', right: 'safety.health.manage' },
  { href: '/production/floor', right: 'production.dispatch.manage' },
  { href: '/plant/machines', right: 'plant.machines.manage' },
  { href: '/products/materials', right: 'product.materials.manage' },
  { href: '/products/styles', right: 'product.styles.manage' },
  // Who buys looks at what lies there before anything else (what they buy comes first).
  { href: STOCK, right: 'purchasing.manage' },
])
/** Whose work is the stock itself, and who writes no order: they only look at Orders, so Stock, the first of their own work, has its place in a bar that is full. */
const stockIsWork = (can: (right: string) => boolean): boolean => can('inventory.adjust') && !can('orders.manage')
export const ownWorkOf = (can: (right: string) => boolean): string[] => [...new Set([...(stockIsWork(can) ? [STOCK] : []), ...OWN_WORK.filter((entry) => can(entry.right)).map((entry) => entry.href)])]

/** The area of the person's navigation that holds a page (a row or a row under a row with exactly that address), or null. */
function areaHolding(nav: AreaNav, href: string): AreaNavArea | null {
  const holds = (item: AreaNavItem): boolean => item.href === href || (item.children ?? []).some(holds)
  return nav.areas.find((area) => (area.sections ?? []).some((section) => section.items.some(holds))) ?? null
}

const navPageOf = (area: AreaNavArea, href: string): AreaNavItem | null => (area.sections ?? []).flatMap((section) => section.items.flatMap((item) => [item, ...(item.children ?? [])])).find((item) => item.href === href) ?? null

/**
 * The phone's bar for the person's navigation (`nav`, already filtered by their rights) and the places it leaves to the person menu.
 * `bar`: one entry per tab the person may open, each an area of its own with no rows (so the DS BottomBar draws exactly these tabs and no
 * More), its word through `words` (the shell's translator; absent: the key); `own`: the pages of their own work, for an empty place. `places`: the person's areas holding none of their tabs, in
 * rail order.
 */
export function phoneBarOf(nav: AreaNav, words: (key: string) => string = (key) => key, own: readonly string[] = []): { readonly bar: AreaNav; readonly places: readonly PhonePlace[] } {
  // owr-b-12 (12.5 B-2): the Today tab opens the Design desk for a person who opens the desk and not Today (the designer).
  const hrefOf = (tab: PhoneTab): string => (tab.id === 'today' && !areaHolding(nav, tab.href) && areaHolding(nav, DESIGN_DESK) ? DESIGN_DESK : tab.href)
  const every = PHONE_TABS.map((tab) => ({ tab, href: hrefOf(tab), area: areaHolding(nav, hrefOf(tab)) })).filter((entry): entry is { tab: PhoneTab; href: string; area: AreaNavArea } => entry.area !== null)
  // A full bar makes room for Stock where the stock is the person's own work: Orders, which they only look at, is in the menu then.
  const open = every.length === ROOM && own[0] === STOCK && areaHolding(nav, STOCK) ? every.filter((entry) => entry.tab.id !== 'orders') : every
  if (open.length === 0) {
    // None of the four (the two-factor row is the person's whole navigation): their own `tab` areas, the rest as places.
    const tabs = nav.areas.filter((area) => area.phone === 'tab').map(({ sections: _sections, ...area }) => area)
    const places = nav.areas.filter((area) => area.phone !== 'tab').map((area) => ({ id: area.id, label: area.label, href: area.href, icon: area.icon }))
    return { bar: { ...nav, areas: tabs }, places }
  }
  const holding = new Set(open.map((entry) => entry.area.id))
  const taken = new Set(open.map((entry) => entry.href))
  const fill = own
    .flatMap((href) => {
      const area = taken.has(href) ? null : areaHolding(nav, href)
      const page = area ? navPageOf(area, href) : null
      return area && page ? [{ area, page }] : []
    })
    .slice(0, Math.max(0, ROOM - open.length))
  for (const { area } of fill) holding.add(area.id)
  return {
    bar: {
      ...nav,
      areas: [
        ...open.map(({ tab, href }) => ({ id: tab.id, label: words(tab.label), href, icon: tab.icon, phone: 'tab' as const })),
        ...fill.map(({ area, page }) => ({ id: `own-${page.id}`, label: page.label, href: page.href, icon: page.icon ?? area.icon, phone: 'tab' as const })),
      ],
    },
    places: nav.areas.filter((area) => !holding.has(area.id)).map((area) => ({ id: area.id, label: area.label, href: area.href, icon: area.icon })),
  }
}

/** The area and page (its navigation row) an address belongs to, to remember as "last used"; null outside the navigation. */
export function lastPageOf(nav: AreaNav, path: string): { area: string; page: string } | null {
  const place = findAreaNavPlace(nav, path)
  if (!place) return null
  const page = place.item?.href ?? place.area.href
  return { area: place.area.id, page }
}

export type LastPages = Readonly<Record<string, string>>

/** Where an area's row in the phone person menu opens: the page used last there when the person may still open it, else the area's own address. */
export function areaTabHref(nav: AreaNav, last: LastPages, address: string): string {
  const area = nav.areas.find((entry) => entry.href === address)
  if (!area) return address
  const page = last[area.id]
  if (!page) return address
  const still = lastPageOf(nav, page)
  return still && still.area === area.id && still.page === page ? page : address
}

const KEY_PREFIX = 'fw.lastPages.'

/** This person's last pages on this device (a per-viewer convenience: localStorage, read with try/catch). */
export function readLastPages(person: string): LastPages {
  try {
    const raw = window.localStorage.getItem(KEY_PREFIX + person)
    const value = raw ? (JSON.parse(raw) as unknown) : null
    if (!value || typeof value !== 'object' || Array.isArray(value)) return {}
    return Object.fromEntries(Object.entries(value as Record<string, unknown>).filter((entry): entry is [string, string] => typeof entry[1] === 'string' && entry[1].startsWith('/')))
  } catch {
    return {}
  }
}

export function writeLastPages(person: string, last: LastPages): void {
  try {
    window.localStorage.setItem(KEY_PREFIX + person, JSON.stringify(last))
  } catch {
    // Private window or blocked storage: the tabs open each area's first page.
  }
}
