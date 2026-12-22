import { existsSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { PARTS, type Part } from '@nexus/factory-domain/org/parts'
import { ROLE_TEMPLATES } from '@nexus/factory-domain/auth/roles/templates'
import { findAreaNavPlace, type AreaNav, type AreaNavItem } from '@nexus/ui/patterns/shell/index'
import { permissionCheck } from '../../lib/session/session'
import { CATALOGUE } from '../../lib/i18n/messages'
import { navPages, OFFICE_NAV, officeNavFor, officePlacesFor, translateNav } from './office-nav'
import { PAPER_TABS } from '../../areas/compliance/_tabs/PaperTabs'
import { MONEY_PAGES } from '../../areas/finance/money/top/MoneyTopView'
import { PRICES_PAGES } from '../../areas/finance/prices/top/PricesTopView'
import { PROBLEMS_PAGE } from '../../areas/quality/_tabs/ProblemTabs'
import { PRODUCTION_TABS } from '../../areas/production/_shared/view/ProductionTabs'
import { BUYING_TABS } from '../../areas/purchasing/buying/model'
import { STOCK_TABS } from '../../areas/warehouse/stock-now/model'
import { actsFor } from '../palette/find-list'
import { areaDoorOf, ELSEWHERE, homeOf, lastInMenu, placeTabs, SHORT_AREAS, SHORT_MENU, shortHeadOf, shortMenuOf, shortSubKey } from './short-menu'

/** The short menu: every page of today has one place in it, and every role keeps every page it opens. */

const rows = (nav: AreaNav): AreaNavItem[] => nav.areas.flatMap((area) => (area.sections ?? []).flatMap((section) => section.items))
const all: (key: string) => boolean = () => true
const none: (key: string) => boolean = () => false
const OFFICE_ROLES = ROLE_TEMPLATES.filter((role) => role.audience === 'office')
const menuFor = (role: (typeof OFFICE_ROLES)[number], uses: (part: Part) => boolean = none) => {
  // The session holds the money a role sees as rights too (`money.price` …).
  const can = permissionCheck([...role.permissions, ...role.grains.map((grain) => `money.${grain}`)])
  const today = officeNavFor(can)
  return { can, today, places: officePlacesFor(can) ?? today, menu: shortMenuOf(today, can, uses) }
}
const roleOf = (key: string) => OFFICE_ROLES.find((role) => role.key === key)!
const english = (nav: AreaNav): AreaNav => translateNav(nav, (key) => CATALOGUE.en['shell']![key.replace(/^shell:/, '')] ?? key)
const shape = (menu: AreaNav) => Object.fromEntries(menu.areas.map((area) => [area.id, (area.sections ?? []).flatMap((section) => section.items.map((item) => item.id.replace('short-', '')))]))

it('is switched off: only the Owner’s yes switches it on, together with this line', () => {
  expect(SHORT_MENU).toBe(false)
})

describe('every row of today has one place', () => {
  it('in exactly one row of the short menu, or in the named place outside it; no row that does not exist is named', () => {
    const today = rows(OFFICE_NAV).map((row) => row.id)
    const named = [...SHORT_AREAS.flatMap((area) => area.rows.flatMap((row) => [...row.tabs.map((entry) => entry.row), ...(row.holds ?? [])])), ...Object.keys(ELSEWHERE)]
    expect([...named].sort()).toEqual([...today].sort())
    expect(new Set(named).size).toBe(named.length)
    expect(today.filter((id) => homeOf(id) === null)).toEqual([])
  })

  it('the owner: eleven areas, 28 rows, at most four in one; with every part on eleven rows more, at most six', () => {
    const owner = menuFor(roleOf('owner'))
    const count = (menu: AreaNav) => Object.values(shape(menu)).map((area) => area.length)
    expect([count(owner.menu).length, rows(owner.menu).length, Math.max(...count(owner.menu))]).toEqual([11, 28, 4])
    const full = shortMenuOf(owner.today, owner.can, all)
    expect([count(full).length, rows(full).length, Math.max(...count(full))]).toEqual([11, 39, 6])
    expect(PARTS.filter((part) => rows(shortMenuOf(owner.today, owner.can, (each) => each === part)).length === 28)).toEqual(['planAhead'])
  })

  it('every row and every tab has its words in both languages', () => {
    const keys = [
      'short.another',
      'short.tabs',
      ...SHORT_AREAS.flatMap((area) => [`short.area.${area.id}`, ...area.rows.flatMap((row) => [`short.row.${row.id}.label`, shortSubKey(`short-${row.id}`), ...row.tabs.flatMap((entry) => (entry.label ? [entry.label.replace('shell:', '')] : []))])]),
    ]
    for (const locale of ['en', 'it'] as const) expect(keys.filter((key) => !CATALOGUE[locale]['shell']?.[key]), locale).toEqual([])
  })
})

describe('every role keeps every page', () => {
  it.each(OFFICE_ROLES.map((role) => [role.key, role] as const))('%s: each page is behind a row they see, of a part that is off, or in its named place; the heading is right on all of them', (_key, role) => {
    for (const uses of [none, all]) {
      const { can, today, menu, places } = menuFor(role, uses)
      const menuPlaces = shortMenuOf(places, can, uses)
      const seen = new Set(rows(menu).map((row) => row.id))
      const lost = rows(today).filter((page) => {
        const home = homeOf(page.id)!
        if ('place' in home) return false
        return !seen.has(`short-${home.row}`) && (home.part === null || uses(home.part))
      })
      // What they may open and no row of theirs holds: the page opens by its address and by the search. The test names each of them.
      expect(lost.map((page) => page.id).sort(), `${role.key} ${uses === all ? 'all parts' : 'no part'}`).toEqual([...(BY_SEARCH[role.key] ?? [])].filter((id) => !(uses === all && WITH_PART.includes(`${role.key} ${id}`))).sort())
      // The search lists today's pages, whatever the menu shows.
      const found = new Set(navPages(today).map((page) => page.href))
      expect(rows(today).filter((page) => !found.has(page.href))).toEqual([])
      // Every address of the office: a heading in words, and an area of theirs or none.
      for (const page of rows(OFFICE_NAV)) {
        const head = shortHeadOf(menuPlaces, OFFICE_NAV, page.href)
        expect(head?.title, page.href).toMatch(/^shell:(?:nav|short\.row)\./)
        if (head?.area) expect(menuPlaces.areas.map((area) => area.id)).toContain(head.area.id)
      }
      // No row leads to a page the person may not open.
      expect(rows(menu).filter((row) => ![...found].some((href) => row.href === href || row.href.startsWith(`${href}/`))).map((row) => row.id)).toEqual([])
    }
  })
})

/** Pages a role may open that no row of its short menu holds: found by the search and by their address, and why that is enough. */
const SETUP = ['products-set-up']
const BY_SEARCH: Readonly<Record<string, readonly string[]>> = {
  // "Ask to buy…" of everybody who is no buyer is an act of the search; reports of the area without the row Reports; the rules of one area.
  admin: ['people-reports', 'purchasing-requests'],
  finance: [...SETUP, 'production-scrap', 'purchasing-requests', 'purchasing-suppliers'],
  // Amounts they may not see, papers they only look at, and two lists of all settings.
  sales: [...SETUP, 'admin-audit', 'admin-import', 'finance-costing-page', 'finance-margins', 'finance-payments', 'finance-settings-page', 'home-alerts', 'production-work-orders', 'purchasing-requests', 'purchasing-suppliers', 'quality-ncr', 'sales-pricelists', 'sales-settings-page'],
  planner: [...SETUP, 'production-scrap', 'quality-ncr'],
  buyer: [...SETUP, 'compliance-tests', 'quality-ncr', 'sales-customers'],
  warehouse: [...SETUP, 'compliance-tests'],
  production_manager: ['finance-costing-page', 'finance-margins'],
  quality_inspector: [...SETUP, 'purchasing-requests', 'purchasing-suppliers'],
  floor_supervisor: [...SETUP, 'purchasing-requests'],
  maintenance: ['purchasing-requests', 'purchasing-suppliers', 'sales-customers'],
  hr: ['admin-rules', 'admin-users', 'people-reports', 'people-settings', 'purchasing-requests'],
  safety_officer: ['plant-settings', 'purchasing-requests'],
  read_only: [...SETUP, 'finance-bank', 'finance-costing-page', 'finance-margins', 'finance-payables-page', 'finance-payments', 'sales-pricelists'],
  designer: SETUP,
  extra_allow_production: ['production-work-orders'],
}

/** With the part on, a row holds it. */
const WITH_PART: readonly string[] = ['admin people-reports', 'hr people-reports']

describe('the menu of a person', () => {
  it('sales: thirteen rows in seven areas; nothing of what they may not open', () => {
    expect(shape(menuFor(roleOf('sales')).menu)).toEqual({
      home: ['today', 'reports'],
      sales: ['orders', 'incoming', 'customers', 'afterSales'],
      products: ['products', 'materials'],
      production: ['production', 'waysOfWorking'],
      finance: ['invoices'],
      people: ['structure'],
      shipping: ['shipping'],
    })
  })
  it('how many rows each role reads: what a person opens, not what exists', () => {
    expect(Object.fromEntries(OFFICE_ROLES.map((role) => [role.key, rows(menuFor(role).menu).length]))).toEqual({
      owner: 28, admin: 6, finance: 14, sales: 13, planner: 14, buyer: 10, warehouse: 16, production_manager: 22, quality_inspector: 15, floor_supervisor: 13, maintenance: 4, hr: 4, safety_officer: 2, company_doctor: 2, read_only: 24, designer: 2,
      extra_allow_production: 2, extra_pack_and_send: 0, extra_print_and_start: 0,
    })
    expect(rows(menuFor(roleOf('hr'), (part) => part === 'clock').menu).find((row) => row.id === 'short-reports')?.href).toBe('/people/reports')
    expect(rows(menuFor(roleOf('maintenance')).menu).find((row) => row.id === 'short-production')?.href).toBe('/production/calls')
    // Everybody who may ask for something to be bought and has no row Buying finds it as an act.
    for (const role of OFFICE_ROLES) if ((role.permissions as readonly string[]).includes('purchasing.requests.ask')) expect(actsFor(permissionCheck([...role.permissions])).map((act) => act.id), role.key).toContain('askToBuy')
  })
})

describe('tabs, heading, last page', () => {
  const owner = menuFor(roleOf('owner'))
  it('a page of a row shows the row’s pages as tabs, by the short words; the heading is the row’s; a page that is no tab keeps its own name', () => {
    const tabs = placeTabs(owner.today, none, '/finance/receivables')
    expect(tabs.map((entry) => [entry.id, entry.active])).toEqual([['finance-invoices', false], ['finance-receivables', true]])
    const menu = english(owner.menu)
    const whole = english(OFFICE_NAV)
    expect(shortHeadOf(menu, whole, '/warehouse/receipts')).toMatchObject({ title: 'Stock', area: { id: 'warehouse' } })
    expect(shortHeadOf(menu, whole, '/warehouse/hides')).toMatchObject({ title: 'Hides', area: { id: 'warehouse' } })
    expect(shortHeadOf(menu, whole, '/planning/promise')).toMatchObject({ title: 'Promise dates', area: null })
    expect(placeTabs(owner.today, none, '/finance/invoices/123')).toEqual([])
    expect(placeTabs(owner.today, none, '/warehouse/hides')).toEqual([])
    expect(placeTabs(owner.today, none, '/products/materials')).toEqual([])
  })
  it('a row whose pages draw their tabs themselves names the very same pages, and the frame draws none over them', () => {
    // What each lane's own tabs open, by the page that keeps the address (`/quality/ncr/decide` is a list of `/quality/ncr`).
    const own: Readonly<Record<string, readonly string[]>> = {
      production: PRODUCTION_TABS.map((id) => `/production/${id}`),
      stock: STOCK_TABS.map((entry) => entry.path),
      buying: BUYING_TABS.map((entry) => entry.path),
      money: Object.values(MONEY_PAGES),
      prices: Object.values(PRICES_PAGES),
      costs: ['/finance/margins', '/finance/costing'],
      people: ['/people/employees', '/people/by-customer'],
      shipping: ['/warehouse/ready-to-ship', '/warehouse/our-warehouses'],
      machinesSafety: ['/plant/requests', '/plant/preventive', '/plant/machines', '/plant/incidents', '/plant/risk'],
      problems: ['/quality/ncr', '/quality/holds', '/production/scrap'],
      certificates: PAPER_TABS.map((id) => `/compliance/${id === 'missing' ? 'status' : id}`),
    }
    const address = new Map(rows(OFFICE_NAV).map((row) => [row.id, row.href]))
    const found = SHORT_AREAS.flatMap((area) => area.rows).filter((row) => row.tabsOnPage)
    expect(Object.fromEntries(found.map((row) => [row.id, row.tabs.map((entry) => address.get(entry.row))]))).toEqual(own)
    for (const path of Object.values(own).flat()) expect(placeTabs(owner.today, all, path), path).toEqual([])
    // Their words are the lanes': none of these tabs has a word of the frame.
    expect(found.flatMap((row) => row.tabs.filter((entry) => entry.label))).toEqual([])
  })
  it('a row opens on the daily list where the page has one; the row is lit there, and the heading is its own', () => {
    const daily = SHORT_AREAS.flatMap((area) => area.rows.flatMap((row) => row.tabs.flatMap((entry) => (entry.opens ? [[row.id, entry.opens] as const] : []))))
    expect(daily).toEqual([['problems', PROBLEMS_PAGE], ['certificates', '/compliance/status/missing']])
    const menu = english(owner.menu)
    for (const [row, path] of daily) {
      expect(existsSync(new URL(`../../app/(office)/w/[company]${path}/page.tsx`, import.meta.url)), path).toBe(true)
      expect(rows(menu).find((entry) => entry.id === `short-${row}`)?.href).toBe(path)
      expect(shortHeadOf(menu, english(OFFICE_NAV), path)?.title).toBe(rows(menu).find((entry) => entry.id === `short-${row}`)?.label)
    }
  })
  it('a tab of a part comes and goes with the part', () => {
    const ids = (uses: (part: Part) => boolean) => placeTabs(owner.today, uses, '/production/work-orders').map((entry) => entry.id)
    expect(ids(none)).toEqual([])
    expect(ids(all)).toEqual(['production-work-orders', 'planning-demand', 'planning-mps'])
  })
  it('an icon opens the page used last in its area, while it is still theirs; else the first one', () => {
    const area = owner.menu.areas.find((entry) => entry.id === 'warehouse')!
    const last = lastInMenu(owner.menu, owner.today, '/purchasing/orders/42')!
    expect(last).toEqual({ area: 'warehouse', page: '/purchasing/orders' })
    expect(areaDoorOf(owner.menu, owner.today, { [last.area]: last.page }, area)).toBe('/purchasing/orders')
    expect(areaDoorOf(owner.menu, owner.today, {}, area)).toBe('/warehouse/stock')
    const buyer = menuFor(roleOf('sales'))
    const first = buyer.menu.areas.find((entry) => entry.id === 'sales')!
    expect(areaDoorOf(buyer.menu, buyer.today, { sales: '/finance/margins' }, first)).toBe('/sales/orders')
  })
  it('every row lights on its own pages', () => {
    for (const page of rows(OFFICE_NAV)) {
      const home = homeOf(page.id)!
      if ('row' in home) expect(findAreaNavPlace(shortMenuOf(OFFICE_NAV, all, all), page.href)?.item?.id, page.href).toBe(`short-${home.row}`)
    }
  })
})
