import { readFileSync } from 'node:fs'
import { Columns3, Home, ShoppingBag, Truck } from 'lucide-react'
import { describe, expect, it } from 'vitest'
import { FACTORY_PERMISSIONS } from '@nexus/factory-domain/auth/permissions/catalogue'
import { ROLE_TEMPLATES } from '@nexus/factory-domain/auth/roles/templates'
import { bottomBarLayout } from '@nexus/ui/components/BottomBar/index'
import { findAreaNavPlace } from '@nexus/ui/patterns/shell/index'
import { CATALOGUE } from '../../lib/i18n/messages'
import { permissionCheck } from '../../lib/session/session'
import { rolePermissions } from '../design-data'
import { navPages, officeNavFor } from '../nav/office-nav'
import { OWN_WORK, ownWorkOf } from '../nav/own-work'
import { areaTabHref, DESIGN_DESK, lastPageOf, PHONE_TABS, phoneBarOf } from './phone-bar'

/**
 * owr-b-3 step 3.3 (pins moved from B-W2b-05's "the person's 4 area tabs and More"; plan § 1 group 2 "Phone bar", R2 B, prototype
 * ui.js:177): on a phone the bar is FOUR FIXED PAGE TABS — Today · Orders · Baskets · Shipping — the same for every person, a tab whose
 * page the person may not open HIDDEN by right, and NO More; every area holding none of the person's tabs is a row of the person menu.
 */

const navOf = (permissions: readonly string[]) => officeNavFor(permissionCheck([...permissions]))
const ownerNav = navOf(rolePermissions('owner'))
const words = (key: string) => (CATALOGUE.en.shell?.[key.replace(/^shell:/, '')] as string | undefined) ?? key
const tabsOf = (permissions: readonly string[]) => bottomBarLayout(phoneBarOf(navOf(permissions)).bar, '/home/today').tabs.map((tab) => tab.id)

describe('the phone bar: Today · Orders · Baskets · Shipping, four fixed page tabs, no More', () => {
  it('the four, in the design\'s order, each its page; the Owner gets all four and NO More', () => {
    expect(PHONE_TABS.map((tab) => [tab.id, tab.href])).toEqual([
      ['today', '/home/today'],
      ['orders', '/sales/orders'],
      ['baskets', '/production/baskets'],
      ['shipping', '/warehouse/ready-to-ship'],
    ])
    const layout = bottomBarLayout(phoneBarOf(ownerNav, words).bar, '/home/today')
    expect(layout.tabs.map((tab) => tab.id)).toEqual(['today', 'orders', 'baskets', 'shipping'])
    expect(layout.tabs.map((tab) => tab.label)).toEqual(['Today', 'Orders', 'Baskets', 'Shipping'])
    expect(layout.more).toEqual([])
    expect(layout.tabs.every((tab) => tab.kind === 'area')).toBe(true)
  })

  it('the same tabs for every role — a tab whose page the role may not open is hidden (never held); never More, never a fifth', () => {
    for (const role of ['owner', 'admin', 'finance', 'sales', 'planner', 'buyer', 'warehouse', 'production_manager', 'quality_inspector', 'floor_supervisor', 'read_only'] as const) {
      const nav = navOf(rolePermissions(role))
      const layout = bottomBarLayout(phoneBarOf(nav).bar, '/home/today')
      const mayOpen = PHONE_TABS.filter((tab) => findAreaNavPlace(nav, tab.href)?.item?.href === tab.href).map((tab) => tab.id)
      expect(layout.tabs.map((tab) => tab.id), role).toEqual(mayOpen)
      expect(layout.more, role).toEqual([])
    }
    // Without the right of a tab's page, its tab is gone; the others keep their order.
    const owner = rolePermissions('owner')
    expect(tabsOf(owner.filter((right) => right !== 'orders.view' && right !== 'shipping.view'))).toEqual(['today', 'baskets'])
    // The Factory designer's rights (home.view, orders.view.own, …): owr-b-9 (O13) — her rail is Design + Products, so she opens no Today
    // page. owr-b-12 (12.5 B-2, pin moved; the Owner's O13 "follow the design"): her bar is the design's Today tab (ui.js:177: its word,
    // its home icon, its first place) opening her start, the Design desk (office.js:106-107) — no "Design" tab the design never draws;
    // Products is a person-menu row.
    const designer = ['home.view', 'files.read', 'threads.read', 'parties.view', 'orders.view.own', 'sales.samples.view', 'product.styles.view', 'product.bom.view']
    expect(tabsOf(designer)).toEqual(['today'])
    const bar = phoneBarOf(navOf(designer), words).bar
    expect(bar.areas.map((tab) => [tab.id, tab.label, tab.href, tab.icon])).toEqual([['today', 'Today', DESIGN_DESK, PHONE_TABS[0]!.icon]])
    expect(bottomBarLayout(bar, '/home/design-desk').current).toBe('today')
    expect(phoneBarOf(navOf(designer)).places.map((place) => place.id)).toEqual(['products'])
    // Whoever opens Today keeps it (the Owner holds both: Today opens Today, the Design area is a person-menu row).
    expect(phoneBarOf(ownerNav).bar.areas[0]!.href).toBe('/home/today')
  })

  it('the current tab is the page\'s (a record under it too); a page of another area lights none', () => {
    const bar = phoneBarOf(ownerNav).bar
    expect(bottomBarLayout(bar, '/home/today').current).toBe('today')
    expect(bottomBarLayout(bar, '/sales/orders/0190f0e2-3333-7000-8000-000000000002').current).toBe('orders')
    expect(bottomBarLayout(bar, '/production/baskets').current).toBe('baskets')
    expect(bottomBarLayout(bar, '/warehouse/ready-to-ship').current).toBe('shipping')
    expect(bottomBarLayout(bar, '/products/styles').current).toBeNull()
  })

  it('every area holding none of the person\'s tabs is a person-menu row, in rail order (nothing is lost without More)', () => {
    const { places } = phoneBarOf(ownerNav)
    const holding = new Set(PHONE_TABS.map((tab) => findAreaNavPlace(ownerNav, tab.href)!.area.id))
    expect(places.map((place) => place.id)).toEqual(ownerNav.areas.map((area) => area.id).filter((id) => !holding.has(id)))
    expect(places.length).toBeGreaterThan(0)
    for (const place of places) expect(place.href.startsWith('/'), place.id).toBe(true)
    // owr-b-9 (O14): the Shipping tab's page (its address kept) is the design's Shipping area's: Shipping holds the tab, Warehouse (the
    // stock pages) is a person-menu row; the Design area (the Owner holds the desk's right) is one too.
    expect(findAreaNavPlace(ownerNav, '/warehouse/ready-to-ship')?.area.id).toBe('shipping')
    expect(findAreaNavPlace(ownerNav, '/warehouse/our-warehouses')?.area.id).toBe('shipping')
    expect(places.map((place) => place.id)).toEqual(expect.arrayContaining(['design', 'warehouse']))
    expect(places.map((place) => place.id)).not.toContain('shipping')
    // A person who opens only Today: no place rows (Home's other pages are under Today's heading button).
    expect(phoneBarOf(navOf(['home.view'])).places).toEqual([])
  })

  it('the shell draws them: the bar opens each tab\'s own page; on a phone the places follow the switcher and the search in the person menu', () => {
    const view = readFileSync(new URL('./view/OfficeShellView.tsx', import.meta.url), 'utf8')
    expect(view).toContain('const phone = useMemo(() => phoneBarOf(nav, named, model.ownWork), [nav, named, model.ownWork])')
    expect(view).toContain('nav={phone.bar}')
    expect(view).toMatch(/nav=\{phone\.bar\}\s*pathname=\{model\.path\}\s*LinkComponent=\{ShellLink\}\s*href=\{toHref\}/)
    const rows = view.slice(view.indexOf('const phoneRows: MenuItemDef[] = model.phoneMenu'), view.indexOf('const personItems'))
    expect(rows.indexOf("{ id: 'search'")).toBeLessThan(rows.indexOf('...phonePlaces.map((place) =>'))
    expect(rows).toContain('href: toHref(place.href)')
    expect(view).toContain('phone.places.map((entry) => ({ ...entry, href: areaTabHref(nav, model.lastPages ?? {}, entry.href) }))')
  })

  it('the words: Baskets / Cesti, Shipping / Spedizioni; Today and Orders are their pages\' own words', () => {
    expect(CATALOGUE.en.shell!['phoneBar.baskets']).toBe('Baskets')
    expect(CATALOGUE.it.shell!['phoneBar.baskets']).toBe('Cesti')
    expect(CATALOGUE.en.shell!['phoneBar.shipping']).toBe('Shipping')
    expect(CATALOGUE.it.shell!['phoneBar.shipping']).toBe('Spedizioni')
    expect(PHONE_TABS.slice(0, 2).map((tab) => tab.label)).toEqual(['shell:nav.home.today', 'shell:nav.sales.orders'])
  })

  it('owr-b-12 (12.5 B-2): the icons are the design\'s — Today home, Orders bag, Baskets the columns square (kanban), Shipping truck', () => {
    expect(PHONE_TABS.map((tab) => tab.icon)).toEqual([Home, ShoppingBag, Columns3, Truck])
    const source = readFileSync(new URL('./phone-bar.ts', import.meta.url), 'utf8')
    expect(source).toContain("{ id: 'baskets', href: '/production/baskets', label: 'shell:phoneBar.baskets', icon: Columns3 }")
    expect(source).not.toMatch(/\bKanban\b/)
    // The Design area is no phone tab of its own any more (the Today tab opens the desk for the designer).
    expect(readFileSync(new URL('../../areas/design/nav.ts', import.meta.url), 'utf8')).not.toContain("phone: 'tab'")
  })
})

describe('an empty place of the bar holds the first page of the person\'s own work', () => {
  const officeRoles = ROLE_TEMPLATES.filter((role) => role.audience === 'office')
  const barOf = (permissions: readonly string[]) => {
    const can = permissionCheck([...permissions])
    return phoneBarOf(officeNavFor(can), words, ownWorkOf(can))
  }
  it('told by the right that work needs: machines for maintenance, invoices for finance, never a page they only look at', () => {
    const second = (key: string) => barOf(rolePermissions(key as never)).bar.areas.map((tab) => tab.href)
    expect(second('maintenance')).toEqual(['/home/today', '/plant/requests', '/plant/jobs', '/plant/machines'])
    expect(second('buyer')).toEqual(['/home/today', '/purchasing/requests', '/purchasing/orders', '/warehouse/stock'])
    // The warehouse writes no order: Stock is its fourth, and Orders is a row of its menu. The Owner, who does everything, keeps the four.
    expect(second('warehouse')).toEqual(['/home/today', '/production/baskets', '/warehouse/ready-to-ship', '/warehouse/stock'])
    expect(barOf(rolePermissions('warehouse')).places.map((place) => place.id)).toContain('sales')
    expect(second('owner')).toEqual(PHONE_TABS.map((tab) => tab.href))
    expect(second('finance')).toEqual(['/home/today', '/sales/orders', '/warehouse/ready-to-ship', '/finance/invoices'])
    expect(second('admin')[1]).toBe('/admin')
    expect(second('read_only')).toEqual(phoneBarOf(navOf(rolePermissions('read_only'))).bar.areas.map((tab) => tab.href))
  })
  it('for every role: at most four, each one page the role may open, an area with a tab is no second row of the menu', () => {
    for (const role of officeRoles) {
      const nav = navOf(role.permissions as readonly string[])
      const { bar, places } = barOf(role.permissions as readonly string[])
      const open = new Set(navPages(nav).map((page) => page.href))
      expect(bar.areas.length, role.key).toBeLessThanOrEqual(4)
      expect(new Set(bar.areas.map((tab) => tab.href)).size, role.key).toBe(bar.areas.length)
      for (const tab of bar.areas) if (open.size > 0) expect(open.has(tab.href), `${role.key} ${tab.href}`).toBe(true)
      for (const place of places) expect(bar.areas.some((tab) => findAreaNavPlace(nav, tab.href)?.area.id === place.id), `${role.key} ${place.id}`).toBe(false)
    }
    for (const entry of OWN_WORK) expect(FACTORY_PERMISSIONS.isDeclared(entry.right), entry.right).toBe(true)
  })
})

describe('the person-menu area rows open the page used last in their area (B-W2b-05, kept)', () => {
  it('its navigation row, while the person may still open it; else the area\'s own address', () => {
    const nav = ownerNav
    expect(lastPageOf(nav, '/sales/orders/0190f0e2-3333-7000-8000-000000000002')).toEqual({ area: 'sales', page: '/sales/orders' })
    expect(lastPageOf(nav, '/nowhere')).toBeNull()
    expect(areaTabHref(nav, { sales: '/sales/orders' }, '/sales')).toBe('/sales/orders')
    // A page of another area, or one the person may no longer open, falls back to the area's own address.
    expect(areaTabHref(nav, { sales: '/warehouse/stock' }, '/sales')).toBe('/sales')
    expect(areaTabHref(officeNavFor(permissionCheck(['home.view'])), { sales: '/sales/orders' }, '/sales')).toBe('/sales')
    expect(areaTabHref(nav, {}, '/sales')).toBe('/sales')
  })
})
