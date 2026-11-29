import type { LucideIcon } from 'lucide-react'
import { Home, Kanban, ShoppingBag, Truck } from 'lucide-react'
import { findAreaNavPlace, type AreaNav, type AreaNavArea, type AreaNavItem } from '@nexus/ui/patterns/shell/index'

/**
 * owr-b-3 step 3.3 (plan § 1 group 2 "Phone bar: Today · Orders · Baskets · Shipping"; R2 B; prototype ui.js:177 `bottomBar('office', …)`;
 * replaces B-W2b-05's 4 area tabs per person + More): on a phone (under 720 px) the rail becomes FOUR FIXED PAGE TABS, the same for every
 * person — Today · Orders · Baskets · Shipping — and NO More. A tab whose page the person may not open (its navigation row is not in the
 * person's navigation: the right decides) is HIDDEN, never held (the DS bar has no held tab, and a tab that opens "not allowed" would be a
 * dead door): the Factory designer, who opens neither Orders nor Shipping, sees fewer tabs. Every area that holds none of the person's
 * tabs is a row of the person menu on a phone (as the portal, owb-po-lm5); an area that holds a tab's page is reached from that page's
 * heading button (its sub-sidebar). A person with none of the four (one who still waits for two-factor) keeps their own `tab` areas.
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
 */
export const PHONE_TABS: readonly PhoneTab[] = Object.freeze([
  { id: 'today', href: '/home/today', label: 'shell:nav.home.today', icon: Home },
  { id: 'orders', href: '/sales/orders', label: 'shell:nav.sales.orders', icon: ShoppingBag },
  { id: 'baskets', href: '/production/baskets', label: 'shell:phoneBar.baskets', icon: Kanban },
  { id: 'shipping', href: '/warehouse/ready-to-ship', label: 'shell:phoneBar.shipping', icon: Truck },
])

/** A place the phone bar does not hold: a row of the person menu on a phone (its words, its address, its icon). */
export interface PhonePlace {
  readonly id: string
  readonly label: string
  readonly href: string
  readonly icon: LucideIcon
}

/** The area of the person's navigation that holds a page (a row or a row under a row with exactly that address), or null. */
function areaHolding(nav: AreaNav, href: string): AreaNavArea | null {
  const holds = (item: AreaNavItem): boolean => item.href === href || (item.children ?? []).some(holds)
  return nav.areas.find((area) => (area.sections ?? []).some((section) => section.items.some(holds))) ?? null
}

/**
 * The phone's bar for the person's navigation (`nav`, already filtered by their rights) and the places it leaves to the person menu.
 * `bar`: one entry per tab the person may open, each an area of its own with no rows (so the DS BottomBar draws exactly these tabs and no
 * More), its word through `words` (the shell's translator; absent: the key). `places`: the person's areas holding none of their tabs, in
 * rail order.
 */
export function phoneBarOf(nav: AreaNav, words: (key: string) => string = (key) => key): { readonly bar: AreaNav; readonly places: readonly PhonePlace[] } {
  const open = PHONE_TABS.map((tab) => ({ tab, area: areaHolding(nav, tab.href) })).filter((entry): entry is { tab: PhoneTab; area: AreaNavArea } => entry.area !== null)
  if (open.length === 0) {
    // None of the four (the two-factor row is the person's whole navigation): their own `tab` areas, the rest as places.
    const tabs = nav.areas.filter((area) => area.phone === 'tab').map(({ sections: _sections, ...area }) => area)
    const places = nav.areas.filter((area) => area.phone !== 'tab').map((area) => ({ id: area.id, label: area.label, href: area.href, icon: area.icon }))
    return { bar: { ...nav, areas: tabs }, places }
  }
  const holding = new Set(open.map((entry) => entry.area.id))
  return {
    bar: { ...nav, areas: open.map(({ tab }) => ({ id: tab.id, label: words(tab.label), href: tab.href, icon: tab.icon, phone: 'tab' as const })) },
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
