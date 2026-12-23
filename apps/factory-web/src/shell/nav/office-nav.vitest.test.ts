import { describe, expect, it } from 'vitest'
import { Banknote, Briefcase, ClipboardList, Handshake, Receipt, ShoppingBag } from 'lucide-react' // owr-b-12; owr-b-14: the Orders page's bag
import { FACTORY_PERMISSIONS } from '@nexus/factory-domain/auth/permissions/catalogue'
import { bottomBarLayout } from '@nexus/ui/components/BottomBar/index'
import { createScopedTranslator, messagesFor } from '../../lib/i18n/messages'
import { permissionCheck } from '../../lib/session/session'
import { OWNER_PERMISSIONS, SALES_PERMISSIONS } from '../design-data'
import { navPages, navPermissions, OFFICE_NAV, officeAreaDeclarations, officeCrumbs, officeNavFor, PENDING_PERMISSIONS, translateNav } from './office-nav'
import { DECLARED_PAGES, navLabelKeys, OFFICE_PAGES } from './office-nav' // owb- (base settle 7)
import { ALSO_NEEDS, builtRowsOnly } from './office-nav' // owr-b-2
import { firstOfficePage, isOfficeDesigner } from './office-nav' // owb-of-lm15
import { DESIGNER_AREAS, officePlacesFor, PERSON_MENU_ROWS, personMenuPages } from './office-nav' // owr-b-9
import { templateOf } from '@nexus/factory-domain/auth/roles/templates'
import { PHONE_TABS } from '../office/phone-bar' // owr-b-14 (14.4)

const ids = (nav: typeof OFFICE_NAV) => nav.areas.map((area) => [area.id, (area.sections ?? []).flatMap((s) => s.items.map((i) => i.id))])
const en = createScopedTranslator('en', messagesFor('en', ['shell']), 'shell')

describe('the Office navigation (PLT-160: one declaration per area)', () => {
  it('finds every areas/<area>/nav.ts by itself and orders them as the main sidebar (Home — "Today" — first, Design under Production, Admin last)', () => {
    // owr-b-2 (the Owner's pick E): the 13 areas kept; the order workflow design's seven first, in its order — Today · Sales ·
    // Products · Production · Finance · People · Warehouse (the design's Shipping, a heading in it) — then the other areas.
    // owr-b-9 (O13, O14): + the design's Design area (the Design desk, for the designer and the Owner) and its Shipping
    // area 7th (Ready to ship, Our warehouses); Warehouse keeps the stock pages, 8th.
    // N21 (the Owner, 2026-12-17): Design right under Production (order 4; it was 0, on top).
    expect(officeAreaDeclarations().map((d) => [d.order, d.area.id])).toEqual([
      [0, 'home'],
      [1, 'sales'],
      [2, 'products'],
      [3, 'production'],
      [4, 'design'],
      [5, 'finance'],
      // B-W2b-55: People (its rows show once their pages are built).
      [6, 'people'],
      [7, 'shipping'],
      [8, 'warehouse'],
      [9, 'planning'],
      [10, 'purchasing'],
      [11, 'quality'],
      [12, 'compliance'],
      // B-W2a-53: Plant (Owner answer T2), right above Admin.
      [13, 'plant'],
      [14, 'admin'],
    ])
    expect(OFFICE_NAV.view).toBe('office')
  })

  it('names only declared permissions, or the two a later W0 step declares (a typo fails here)', () => {
    const declared = new Set<string>(FACTORY_PERMISSIONS.assignable.map((definition) => definition.name))
    const unknown = navPermissions().filter((name) => !declared.has(name) && !PENDING_PERMISSIONS.has(name))
    expect(unknown).toEqual([])
    // A pending name that gets declared must leave the pending list.
    expect([...PENDING_PERMISSIONS].filter((name) => declared.has(name))).toEqual([])
  })
})

describe('navigation filtered by permission (areaNavForPerson, fail closed per row)', () => {
  // B-W2b-307: Home › Approvals is every request's inbox: whoever reaches Home (home.view) has it.
  it('the owner sees every W0 area and page, Today, and the W1 pages built so far', () => {
    expect(ids(officeNavFor(permissionCheck(OWNER_PERMISSIONS)))).toEqual([
      ['home', ['home-today', 'home-approvals', 'home-tasks', 'home-notifications', 'home-mail-to-sort']],
      ['sales', ['sales-customers']],
      ['purchasing', ['purchasing-suppliers']],
      [
        'admin',
        ['admin-overview', 'admin-companies', 'admin-devices', 'admin-users', 'admin-roles', 'admin-documents', 'admin-languages', 'admin-connections', 'admin-import', 'admin-audit'],
      ],
    ])
  })

  it('a sales person sees Home › Today and Mail to sort, and no Admin at all', () => {
    // B-TH-248: Products › Projects opens with threads.read (a project is its conversation), which the sales person holds.
    expect(ids(officeNavFor(permissionCheck(SALES_PERMISSIONS)))).toEqual([
      ['home', ['home-today', 'home-approvals', 'home-tasks', 'home-notifications', 'home-mail-to-sort']],
      ['products', ['products-projects']],
    ])
  })

  it('the administrator template today: every Admin row (B-W0-28 declared integrations.view)', () => {
    const admin = ['companies.view', 'sites.view', 'users.view', 'roles.view', 'audit.read', 'numbering.view', 'devices.view', 'imports.view', 'email.manage', 'email.triage', 'integrations.view']
    expect(ids(officeNavFor(permissionCheck(admin)))).toEqual([
      ['home', ['home-mail-to-sort']],
      ['admin', ['admin-overview', 'admin-companies', 'admin-devices', 'admin-users', 'admin-roles', 'admin-documents', 'admin-languages', 'admin-connections', 'admin-import', 'admin-audit']],
    ])
  })

  it('workorders.view opens Production › the order workflow\'s first (owb-fl-lm9; Order structures has rights of its own), then Overview (F-PR-04), Floor now and Work orders (B-W1-38 part 2), nothing of Admin', () => {
    expect(ids(officeNavFor(permissionCheck(['home.view', 'workorders.view', 'workorders.manage', 'workorders.release'])))).toEqual([
      ['home', ['home-today', 'home-approvals', 'home-tasks', 'home-notifications']],
      // owb-: Baskets board, Teams, Order structures and Chains read workorders.view too, built in the lane; owb-fl-lm9 (LM look row 28):
      // they come first, in the prototype's order, and the other pages follow in today's order.
      ['production', ['production-now', 'production-baskets', 'production-teams', 'production-chains', 'production-overview', 'production-floor', 'production-work-orders']],
    ])
  })

  it('a quality inspector sees Quality › Inspections and Compliance › Tests & substances and the PPE register', () => {
    const inspector = ['home.view', 'quality.inspections.view', 'quality.lots.view', 'compliance.register.view']
    expect(ids(officeNavFor(permissionCheck(inspector)))).toEqual([
      ['home', ['home-today', 'home-approvals', 'home-tasks', 'home-notifications']],
      ['quality', ['quality-check', 'quality-inspections']],
      ['compliance', ['compliance-tests', 'compliance-register']],
    ])
    // A production manager sees inspections only; the lots and the register need their own permissions.
    expect(ids(officeNavFor(permissionCheck(['quality.inspections.view'])))).toEqual([['quality', ['quality-check', 'quality-inspections']]])
  })

  it('the buying office: What to buy & make (planning.view), Purchase orders (purchasing.view), Receipts (inventory.stock.view)', () => {
    expect(ids(officeNavFor(permissionCheck(['planning.view', 'purchasing.view', 'inventory.stock.view'])))).toEqual([
      // B-W2a-45: the Planning board and Lines & subcontractors read with planning.view too.
      // B-W2a-59: Planning settings reads with planning.view too.
      // B-W2a-70: Capacity & load and Exceptions read with planning.view too. B-W2b-132: Leather & cut plan too.
      // B-W2b-263: Time & action (Planning › Dates) reads with planning.view too.
      // B-W2b-339: Long range › Demand & forecast and Master schedule & S&OP read with planning.view too.
      // owr-b-2 (pick E): Finance (5) and Warehouse (owr-b-9: 8) now come before Planning (9) and Purchasing (10).
      ['finance', ['finance-reports-page']],
      // B-W2b-355: Warehouse rules reads with inventory.stock.view too.
      ['warehouse', ['warehouse-stock', 'warehouse-hides', 'warehouse-lots', 'warehouse-moves', 'warehouse-receipts', 'warehouse-picking', 'warehouse-transfers', 'warehouse-rules']],
      ['planning', ['planning-mrp', 'planning-leather', 'planning-board', 'planning-capacity', 'planning-allocation', 'planning-exceptions', 'planning-milestones', 'planning-demand', 'planning-mps', 'planning-settings-page']],
      // B-W2a-56: Subcontract orders read with purchasing.view too; B-W2a-63: Returns & claims too; B-W2b-347: RFQs & sourcing too.
      // B-W2b-354: Purchasing settings reads with purchasing.view too.
      ['purchasing', ['purchasing-requests', 'purchasing-orders', 'purchasing-subcontracting', 'purchasing-sourcing', 'purchasing-claims', 'purchasing-settings']],
    ])
    // The warehouse role reads the orders it receives against (and the parties: Customers and Suppliers), not the plan.
    expect(ids(officeNavFor(permissionCheck(['purchasing.view', 'inventory.stock.view', 'parties.view'])))).toEqual([
      ['sales', ['sales-customers']],
      // B-W2a-51: Finance › Reports › Finance reports (the stock valuation) reads inventory.stock.view. owr-b-2 (pick E): Finance 5th.
      ['finance', ['finance-reports-page']],
      // B-W2b-355: Warehouse rules reads with inventory.stock.view too.
      ['warehouse', ['warehouse-stock', 'warehouse-hides', 'warehouse-lots', 'warehouse-moves', 'warehouse-receipts', 'warehouse-picking', 'warehouse-transfers', 'warehouse-rules']],
      ['purchasing', ['purchasing-suppliers', 'purchasing-requests', 'purchasing-orders', 'purchasing-subcontracting', 'purchasing-sourcing', 'purchasing-claims', 'purchasing-settings']],
    ])
  })

  it('the stock screens: Warehouse › Main (inventory.stock.view) and Settings › Locations (inventory.locations.view), Production › Floor rules (production.settings.view), Admin › Privacy (privacy.view)', () => {
    expect(ids(officeNavFor(permissionCheck(['inventory.locations.view'])))).toEqual([['warehouse', ['warehouse-locations']]])
    expect(ids(officeNavFor(permissionCheck(['production.settings.view'])))).toEqual([['production', ['production-floor-rules']]])
    expect(ids(officeNavFor(permissionCheck(['privacy.view'])))).toEqual([['admin', ['admin-privacy']]])
    // owr-b-2 (pick E): Finance (5) before Warehouse (7).
    expect(ids(officeNavFor(permissionCheck(['inventory.stock.view', 'inventory.locations.view', 'shipping.settings.view'])))).toEqual([
      ['finance', ['finance-reports-page']],
      // Box labels (2026-12-22): Shipping › Box labels reads with shipping.settings.view, as Shipping settings does.
      ['shipping', ['shipping-box-labels']],
      ['warehouse', ['warehouse-stock', 'warehouse-hides', 'warehouse-lots', 'warehouse-moves', 'warehouse-receipts', 'warehouse-picking', 'warehouse-transfers', 'warehouse-locations', 'warehouse-shipping', 'warehouse-rules']],
    ])
  })

  it('a person with no permission sees no area: no door that leads nowhere', () => {
    expect(officeNavFor(permissionCheck([])).areas).toEqual([])
  })

  it('one permission opens one row and its area, nothing else', () => {
    expect(ids(officeNavFor(permissionCheck(['audit.read'])))).toEqual([['admin', ['admin-audit']]])
  })
})

describe('labels, crumbs, palette pages and the phone bar come from the same manifest', () => {
  const nav = translateNav(officeNavFor(permissionCheck(OWNER_PERMISSIONS)), en)

  it('draws every label in the language (keys never reach the screen)', () => {
    // owr-b-2 (pick E): the Home area's word is the design's "Today" (its address stays /home).
    expect(nav.areas.map((area) => area.label)).toEqual(['Today', 'Sales', 'Purchasing', 'Admin'])
    expect(nav.areas[3]?.sections?.map((s) => s.label)).toEqual(['Main', 'Organisation', 'Access', 'Platform', 'Data'])
    const it = translateNav(OFFICE_NAV, createScopedTranslator('it', messagesFor('it', ['shell']), 'shell'))
    expect(it.areas.map((area) => area.label)).toEqual(['Oggi', 'Vendite', 'Prodotti', 'Produzione', /* owr-b-9, N21 */ 'Design', 'Amministrazione', 'Persone', /* owr-b-9 */ 'Spedizioni', 'Magazzino', 'Pianificazione', 'Acquisti', 'Qualità', 'Conformità', 'Stabilimento', 'Sistema'])
    expect(JSON.stringify(nav)).not.toContain('shell:')
  })

  it('crumbs: area › page; the section is not a crumb; the current page has no link', () => {
    expect(officeCrumbs(nav, '/admin/users')).toEqual([
      { id: 'admin', name: 'Admin', href: '/admin' },
      { id: 'admin-users', name: 'Users' },
    ])
  })

  it('a record under a page keeps the page as a link (deep links, PLT-161)', () => {
    expect(officeCrumbs(nav, '/admin/users/0190f0e2-3333-7000-8000-000000000001')).toEqual([
      { id: 'admin', name: 'Admin', href: '/admin' },
      { id: 'admin-users', name: 'Users', href: '/admin/users' },
    ])
    expect(officeCrumbs(nav, '/me')).toEqual([])
  })

  it('the palette jumps to every page the person may open', () => {
    // B-W2b-307: Home › Approvals is every request's inbox (home.view).
    expect(navPages(officeNavFor(permissionCheck(SALES_PERMISSIONS))).map((page) => page.href)).toEqual(['/home/today', '/home/approvals', '/home/tasks', '/home/notifications', '/home/mail-to-sort', /* B-TH-248 */ '/products/projects'])
    expect(navPages(nav)).toHaveLength(17)
  })

  it('on a phone: Home and Sales as tabs, Purchasing and Admin under More (then More is current), Sales current on its records', () => {
    const layout = bottomBarLayout(nav, '/admin/users')
    expect(layout.tabs.map((tab) => tab.id)).toEqual(['home', 'sales'])
    expect(layout.more.map((entry) => entry.id)).toEqual(['purchasing', 'admin'])
    // An area under More marks More as the current tab.
    expect(layout.current).toBe('more')
    expect(bottomBarLayout(nav, '/sales/customers/0190f0e2-6666-7000-8000-000000000001').current).toBe('sales')
  })
})

// ── owb- order workflow (base settle 7): declared-not-built rows; all nine built and flipped (lead's end PR, 2026-11-28) ──
describe('owb-: the order workflow\'s nine rows, declared before their pages, show now that every page is built', () => {
  const FLIPPED: Record<string, [string, string, string]> = {
    // owr-b-9 (O13): moved from Today to the design's Design area (its address and right stay).
    'design-desk': ['design', 'design-main', 'orders.view.own'],
    // owr-b-2 (pick E): moved up from Outbound under Warehouse's Shipping heading; owr-b-9 (O14): the design's own Shipping area.
    'shipping-ready-to-ship': ['shipping', 'shipping-main', 'shipping.view'],
    'shipping-our-warehouses': ['shipping', 'shipping-main', 'shipping.view'],
    'production-baskets': ['production', 'production-main', 'workorders.view'],
    'production-chains': ['production', 'production-main', 'workorders.view'],
    'production-teams': ['production', 'production-main', 'workorders.view'],
    // owb-fl-lm9: moved up from Settings to Main (the prototype's four first).
    'production-order-structures': ['production', 'production-main', 'production.structures.manage'],
    'people-structure': ['people', 'people-main', 'people.view'],
    'people-by-customer': ['people', 'people-main', 'roles.assign'],
  }
  const flippedRows = OFFICE_NAV.areas.flatMap((area) => (area.sections ?? []).flatMap((section) => section.items.filter((item) => item.id in FLIPPED).map((item) => ({ area: area.id, section: section.id, item }))))

  it('none is declared any more: each row is in the manifest once, in its area and section, with a declared permission and a built page', () => {
    // owr-b-2: DECLARED_PAGES holds the rest's three pages now (below); none of owb-'s nine is declared.
    expect(flippedRows.filter((row) => DECLARED_PAGES.has(row.item.href)).map((row) => row.item.id)).toEqual([])
    const declared = new Set<string>(FACTORY_PERMISSIONS.assignable.map((definition) => definition.name))
    expect(flippedRows.filter((row) => !row.item.permission || !declared.has(row.item.permission)).map((row) => row.item.id)).toEqual([])
    expect(flippedRows.map((row) => row.item.id).sort()).toEqual(Object.keys(FLIPPED).sort())
    expect(Object.fromEntries(flippedRows.map((row) => [row.item.id, [row.area, row.section, row.item.permission]]))).toEqual(FLIPPED)
    for (const row of flippedRows) expect(OFFICE_PAGES.has(row.item.href), row.item.href).toBe(true)
  })

  it('each row shows for its permission and its words exist in en and it', () => {
    const sees = (permissions: string[]) => officeNavFor(permissionCheck(permissions)).areas.flatMap((area) => (area.sections ?? []).flatMap((section) => section.items.map((item) => item.id)))
    expect(sees(['home.view', 'orders.view.own'])).toContain('design-desk')
    expect(sees(['home.view'])).not.toContain('design-desk')
    expect(sees(['roles.assign'])).toEqual(['people-by-customer'])
    expect(sees(['workorders.view'])).toEqual(expect.arrayContaining(['production-baskets', 'production-chains', 'production-teams']))
    // Its page answers only who keeps the structures or the rules that pick one.
    expect(sees(['workorders.view'])).not.toContain('production-order-structures')
    for (const right of ['production.structures.manage', 'production.structures.rules']) expect(sees([right]), right).toContain('production-order-structures')
    const it = createScopedTranslator('it', messagesFor('it', ['shell']), 'shell')
    for (const key of navLabelKeys(OFFICE_NAV)) {
      expect(en(key), `en ${key}`).not.toBe(key.slice(key.indexOf(':') + 1))
      expect(it(key), `it ${key}`).not.toBe(key.slice(key.indexOf(':') + 1))
    }
    // owb-fl-lm9 (LM look row 28): the prototype's four open Production's Main group, in its order.
    expect(translateNav(OFFICE_NAV, en).areas.find((area) => area.id === 'production')?.sections?.[0]?.items.slice(0, 5).map((item) => item.label)).toEqual(['Now', 'Baskets board', 'Teams', 'Order structures', 'Chains'])
  })
})
// ── end owb- ──

// ── owb-of-lm15 (LOOK MATCH, prototype office.js officeApp; lead 88 YES 2026-11-28 18:30): the Factory designer's menu ──
// owr-b-9 (O13; the Owner, 2026-11-30: "follow the design"; prototype ui.js OFFICE_NAV): pins moved — her rail is the design's, Design +
// Products; Today, Sales and every other area she opens with the designer's own rights leave it; Approvals and My tasks are person-menu
// rows, Notifications the bell.
describe('owb-of-lm15 → owr-b-9: the designer\'s rail is the design\'s — Design + Products; the Design desk is her start', () => {
  const rowsOf = (permissions: readonly string[]) => officeNavFor(permissionCheck([...permissions])).areas.flatMap((area) => (area.sections ?? []).flatMap((section) => section.items.map((item) => item.id)))
  const areasOf = (permissions: readonly string[]) => officeNavFor(permissionCheck([...permissions])).areas.map((area) => area.id)
  const designer = templateOf('designer')!.permissions

  it('the designer: Design and Products only, in that order; the Design desk is her start page; no Today, no Sales, no Purchasing', () => {
    expect(isOfficeDesigner(permissionCheck([...designer]))).toBe(true)
    expect(areasOf(designer)).toEqual(['design', 'products'])
    expect(rowsOf(designer)).toContain('design-desk')
    expect(rowsOf(designer)).not.toContain('home-today')
    expect(rowsOf(designer)).not.toContain('home-approvals')
    expect(rowsOf(designer)).not.toContain('sales-orders')
    expect(rowsOf(designer)).not.toContain('sales-customers')
    expect(rowsOf(designer).filter((id) => !id.startsWith('products-'))).toEqual(['design-desk'])
    expect(firstOfficePage(officeNavFor(permissionCheck([...designer])))).toBe('/home/design-desk')
    // Today's own address (the brand link, /home) opens her start page too: her rail has no Today.
    expect(firstOfficePage(officeNavFor(permissionCheck([...designer])), { areaId: 'home' })).toBe('/home/design-desk')
    const en = createScopedTranslator('en', messagesFor('en', ['shell']), 'shell')
    expect(translateNav(officeNavFor(permissionCheck([...designer])), en).areas.map((area) => area.label)).toEqual(['Design', 'Products'])
  })

  it('her Approvals and My tasks are person-menu rows (the bell opens Notifications); nobody whose rail holds them gets the rows', () => {
    expect(personMenuPages(permissionCheck([...designer]), officeNavFor(permissionCheck([...designer]))).map((page) => page.href)).toEqual(['/home/approvals', '/home/tasks'])
    expect(PERSON_MENU_ROWS).toEqual(['home-approvals', 'home-tasks'])
    for (const role of ['owner', 'sales', 'read_only', 'warehouse'] as const) {
      const permissions = permissionCheck([...templateOf(role)!.permissions])
      expect(personMenuPages(permissions, officeNavFor(permissions)), role).toEqual([])
    }
    // Without home.view no row: the person menu offers nothing the person may not open.
    const noHome = permissionCheck(designer.filter((right) => right !== 'home.view'))
    expect(personMenuPages(noHome, officeNavFor(noHome))).toEqual([])
    // The bell is every home.view holder's (OfficeShell: useBell(…, home.view)); the designer holds it.
    expect(designer).toContain('home.view')
  })

  it('her pages keep their place outside her rail (officePlacesFor): Approvals sits in Today, an order in Sales; null for everyone else', () => {
    const can = permissionCheck([...designer])
    const places = officePlacesFor(can)!
    expect(places.areas.map((area) => area.id)).toEqual(expect.arrayContaining(['design', 'home', 'sales', 'products']))
    const home = places.areas.find((area) => area.id === 'home')!
    expect(home.sections![0]!.items.map((item) => item.id)).toEqual(['home-approvals', 'home-tasks', 'home-notifications'])
    const en = createScopedTranslator('en', messagesFor('en', ['shell']), 'shell')
    expect(officeCrumbs(translateNav(places, en), '/home/approvals')).toEqual([
      { id: 'home', name: 'Today', href: '/home' },
      { id: 'home-approvals', name: 'Approvals' },
    ])
    expect(officeCrumbs(translateNav(places, en), '/home/design-desk').map((crumb) => crumb.id)).toEqual(['design', 'design-desk'])
    // Her rail stays Design + Products; the places only say where a page sits.
    expect(officeNavFor(can).areas.map((area) => area.id)).toEqual(['design', 'products'])
    for (const role of ['owner', 'sales', 'read_only'] as const) expect(officePlacesFor(permissionCheck([...templateOf(role)!.permissions])), role).toBeNull()
  })

  it('every other person keeps their areas: the owner and sales keep Today and Sales › Orders; the owner\'s rail has Design under Production and starts on Today', () => {
    for (const role of ['owner', 'sales'] as const) {
      const permissions = templateOf(role)!.permissions
      expect(isOfficeDesigner(permissionCheck([...permissions])), role).toBe(false)
      expect(rowsOf(permissions), role).toEqual(expect.arrayContaining(['home-today', 'sales-orders']))
    }
    const owner = officeNavFor(permissionCheck([...templateOf('owner')!.permissions]))
    // N21 (the Owner, 2026-12-17): Design right under Production; the rail opens with Today.
    expect(owner.areas.slice(0, 5).map((area) => area.id)).toEqual(['home', 'sales', 'products', 'production', 'design'])
    expect(firstOfficePage(owner)).toBe('/home/today')
    // Sales holds no orders.view.own: no Design area (the desk's existing right decides).
    expect(areasOf(templateOf('sales')!.permissions)).not.toContain('design')
    expect(rowsOf(['parties.view'])).toContain('purchasing-suppliers')
  })

  it('a right given BEYOND the designer\'s own keeps its area: purchasing.view keeps Purchasing, "Allow production" keeps Production', () => {
    expect(areasOf([...designer, 'purchasing.view'])).toContain('purchasing')
    expect(areasOf([...designer, ...templateOf('extra_allow_production')!.permissions])).toContain('production')
    // Her own rights never keep an area: Today, Sales › Customers (parties.view) and Production's calls stay out.
    expect(areasOf(designer).filter((id) => !DESIGNER_AREAS.has(id))).toEqual([])
    expect([...DESIGNER_AREAS]).toEqual(['design', 'products'])
  })
})
// ── end owb-of-lm15 / owr-b-9 ──

// ── owr- order workflow, the rest (owr-b-2; base settle 7): the rest's declared-not-built rows, and the office price gate ──
describe('owr-: the rest\'s three office rows are declared, not shown — Prices by customer, Agreed prices (the money gate), Tell the office', () => {
  const declarations = { view: 'office' as const, areas: officeAreaDeclarations().map((declaration) => declaration.area) }
  const declaredRows = declarations.areas.flatMap((area) => (area.sections ?? []).flatMap((section) => section.items.filter((item) => DECLARED_PAGES.has(item.href)).map((item) => ({ area: area.id, section: section.id, item }))))
  const flipped = builtRowsOnly(declarations, new Set([...OFFICE_PAGES, ...DECLARED_PAGES]))
  const sees = (permissions: readonly string[]) => officeNavFor(permissionCheck([...permissions]), flipped).areas.flatMap((area) => (area.sections ?? []).flatMap((section) => section.items.map((item) => item.id)))
  const PRICE_ROWS = ['finance-prices-by-customer', 'finance-agreed-prices']

  it('every declared address has exactly one row, in its area and section, with a declared permission', () => {
    // owr-s4-2's land flipped Agreed prices (owr-s4-3 built it); owr-s4-4 built and flipped Prices by customer: no price page is declared.
    expect([...DECLARED_PAGES].sort()).toEqual([])
    expect(declaredRows.map((row) => row.item.href).sort()).toEqual([...DECLARED_PAGES].sort())
    expect(Object.fromEntries(declaredRows.map((row) => [row.item.id, [row.area, row.section, row.item.permission]]))).toEqual({})
    const declared = new Set<string>(FACTORY_PERMISSIONS.assignable.map((definition) => definition.name))
    expect(declaredRows.filter((row) => !row.item.permission || !declared.has(row.item.permission)).map((row) => row.item.id)).toEqual([])
    // The two price rows also need the price grain (D11 line 7: no new right; the nav says AND).
    expect(Object.fromEntries(PRICE_ROWS.map((id) => [id, ALSO_NEEDS[id]]))).toEqual({ 'finance-prices-by-customer': ['money.price'], 'finance-agreed-prices': ['money.price'] })
  })

  it('no person sees one today — not the owner with every permission and every grain — and the palette names none', () => {
    const everything = officeNavFor(permissionCheck([...templateOf('owner')!.permissions, 'money.price', 'money.cost', 'money.margin']))
    expect(everything.areas.flatMap((area) => (area.sections ?? []).flatMap((section) => section.items.map((item) => item.href))).filter((href) => DECLARED_PAGES.has(href))).toEqual([])
    expect(navPages(OFFICE_NAV).map((page) => page.href).filter((href) => DECLARED_PAGES.has(href))).toEqual([])
    for (const address of DECLARED_PAGES) expect(OFFICE_PAGES.has(address), address).toBe(false)
  })

  it('built (the land\'s flip): the price rows show only with pricelists.view AND the price grain', () => {
    // The Owner and Finance hold both; Sales and read_only hold pricelists.view alone; the grain alone opens nothing.
    expect(sees([...templateOf('owner')!.permissions, 'money.price'])).toEqual(expect.arrayContaining(PRICE_ROWS))
    expect(sees([...templateOf('finance')!.permissions, 'money.price'])).toEqual(expect.arrayContaining(PRICE_ROWS))
    for (const role of ['sales', 'read_only'] as const) {
      expect(templateOf(role)!.permissions, role).toContain('pricelists.view')
      for (const id of PRICE_ROWS) expect(sees(templateOf(role)!.permissions), `${role} ${id}`).not.toContain(id)
    }
    expect(sees(['pricelists.view']).filter((id) => PRICE_ROWS.includes(id))).toEqual([])
    expect(sees(['money.price'])).toEqual([])
    expect(sees(['pricelists.view', 'money.price']).filter((id) => PRICE_ROWS.includes(id))).toEqual(PRICE_ROWS)
    // The design's Finance pages come first, in its order; Floor control is unchanged (no Tell the office: no design).
    const en = createScopedTranslator('en', messagesFor('en', ['shell']), 'shell')
    const finance = translateNav(officeNavFor(permissionCheck(['pricelists.view', 'money.price', 'invoices.view']), flipped), en).areas.find((area) => area.id === 'finance')!
    expect(finance.sections![0]!.items.map((item) => item.label)).toEqual(['Prices by customer', 'Agreed prices', 'Invoices'])
    const control = flipped.areas.find((area) => area.id === 'production')!.sections!.find((section) => section.id === 'production-floor-control')!
    expect(control.items.map((item) => item.id)).toEqual(['production-labour', 'production-scrap', 'production-calls', 'production-instructions'])
  })

  it('Agreed prices (owr-s4-3, flipped at owr-s4-2\'s land) and Prices by customer (owr-s4-4, flipped in it) are built: their rows show in the real menu with pricelists.view AND the price grain only', () => {
    for (const address of ['/finance/agreed-prices', '/finance/prices-by-customer']) {
      expect(OFFICE_PAGES.has(address), address).toBe(true)
      expect(DECLARED_PAGES.has(address), address).toBe(false)
    }
    const real = (permissions: readonly string[]) => officeNavFor(permissionCheck([...permissions])).areas.flatMap((area) => (area.sections ?? []).flatMap((section) => section.items.map((item) => item.id)))
    expect(real([...templateOf('owner')!.permissions, 'money.price'])).toEqual(expect.arrayContaining(PRICE_ROWS))
    expect(real([...templateOf('finance')!.permissions, 'money.price'])).toEqual(expect.arrayContaining(PRICE_ROWS))
    expect(real(['pricelists.view', 'money.price']).filter((id) => PRICE_ROWS.includes(id))).toEqual(PRICE_ROWS)
    for (const role of ['sales', 'read_only'] as const) for (const id of PRICE_ROWS) expect(real(templateOf(role)!.permissions), `${role} ${id}`).not.toContain(id)
    expect(real(['pricelists.view']).filter((id) => PRICE_ROWS.includes(id))).toEqual([])
    expect(real(['money.price'])).toEqual([])
  })

  it('their words exist in en and it', () => {
    const it = createScopedTranslator('it', messagesFor('it', ['shell']), 'shell')
    const en = createScopedTranslator('en', messagesFor('en', ['shell']), 'shell')
    for (const row of declaredRows) {
      expect(en(row.item.label), `en ${row.item.label}`).not.toBe(row.item.label.slice(row.item.label.indexOf(':') + 1))
      expect(it(row.item.label), `it ${row.item.label}`).not.toBe(row.item.label.slice(row.item.label.indexOf(':') + 1))
    }
    // 11-30: none is left declared — S4 built both price pages (the NAV FLIPs of owr-s4-2 / owr-s4-4) and "Tell the office" is not
    // built (no original design: the Owner, 2026-11-29 23:55). A row declared again must bring its en + it words (the loop above).
    expect(declaredRows.map((row) => it(row.item.label))).toEqual([])
  })
})
// ── end owr- ──

// ── owr-b-2 step 2.3 (the Owner's pick E; plan.md § 1 group 2 "Office menu", § 2 "13 menu areas (E)"; PL-review § 2) ──
// owr-b-9 (O13, O14; the Owner, 2026-11-30: "follow the design"; prototype ui.js OFFICE_NAV): pins moved — + the design's Design area
// and its Shipping area 7th; Warehouse keeps the stock pages, further down (owr-b-2's Shipping heading is gone).
// N21 (the Owner, 2026-12-17): Design moved from the top to right under Production.
describe('owr-: the office menu as the design — Today · Sales · Products · Production · Design · Finance · People · Shipping, then the rest', () => {
  const en = createScopedTranslator('en', messagesFor('en', ['shell']), 'shell')
  const owner = translateNav(officeNavFor(permissionCheck(templateOf('owner')!.permissions)), en)

  it('the rail: Today · Sales · Products · Production · Design · Finance · People · Shipping, then Warehouse … Admin; nothing lost (15 areas)', () => {
    expect(owner.areas.map((area) => area.label)).toEqual(['Today', 'Sales', 'Products', 'Production', 'Design', 'Finance', 'People', 'Shipping', 'Warehouse', 'Planning', 'Purchasing', 'Quality', 'Compliance', 'Plant', 'Admin'])
    expect(OFFICE_NAV.areas).toHaveLength(15)
    // "Today" is the Home area's word; its address stays. Design's own address is its one page, the Design desk.
    expect(OFFICE_NAV.areas[0]).toMatchObject({ id: 'home', href: '/home' })
    expect(OFFICE_NAV.areas[4]).toMatchObject({ id: 'design', href: '/home/design-desk' })
    // Without the desk's right (every role but the Owner, Read-only and the designer) Shipping is the 7th area, as the design draws it.
    const sales = officeNavFor(permissionCheck(templateOf('sales')!.permissions))
    expect(sales.areas.slice(0, 7).map((area) => area.id)).toEqual(['home', 'sales', 'products', 'production', 'finance', 'people', 'shipping'])
    expect(sales.areas.map((area) => area.id).indexOf('warehouse')).toBeGreaterThan(sales.areas.map((area) => area.id).indexOf('shipping'))
  })

  it('Shipping holds Ready to ship and Our warehouses (their addresses kept) and Box labels; Warehouse keeps the stock pages, with no Shipping heading', () => {
    const shipping = owner.areas.find((area) => area.id === 'shipping')!
    expect(shipping).toMatchObject({ label: 'Shipping', href: '/warehouse/ready-to-ship' })
    expect(shipping.sections!.map((section) => [section.id, !!section.hideLabel])).toEqual([['shipping-main', true]])
    expect(shipping.sections![0]!.items.map((item) => [item.label, item.href])).toEqual([
      ['Shipping', '/warehouse/ready-to-ship'],
      ['Our warehouses', '/warehouse/our-warehouses'],
      ['Box labels', '/warehouse/box-labels'],
    ])
    const warehouse = owner.areas.find((area) => area.id === 'warehouse')!
    expect(warehouse.sections!.map((section) => [section.id, section.label, !!section.hideLabel])).toEqual([
      ['warehouse-main', 'Main', true],
      ['warehouse-inbound', 'Inbound', false],
      ['warehouse-in-the-warehouse', 'In the warehouse', false],
      ['warehouse-outbound', 'Outbound', false],
      ['warehouse-reports', 'Reports', false],
      ['warehouse-settings', 'Settings', false],
    ])
    expect(warehouse.sections![3]!.items.map((item) => item.id)).toEqual(['warehouse-shipments'])
    expect(JSON.stringify(warehouse)).not.toContain('ready-to-ship')
    // The Warehouse address still opens Stock; Shipping's opens Ready to ship; both pages sit in Shipping (crumbs, sub-sidebar).
    const warehouseRole = officeNavFor(permissionCheck(templateOf('warehouse')!.permissions))
    expect(firstOfficePage(warehouseRole, { areaId: 'warehouse' })).toBe('/warehouse/stock')
    expect(firstOfficePage(warehouseRole, { areaId: 'shipping' })).toBe('/warehouse/ready-to-ship')
    expect(officeCrumbs(owner, '/warehouse/our-warehouses')).toEqual([
      { id: 'shipping', name: 'Shipping', href: '/warehouse/ready-to-ship' },
      { id: 'shipping-our-warehouses', name: 'Our warehouses' },
    ])
    const it = createScopedTranslator('it', messagesFor('it', ['shell']), 'shell')
    // Italian: the phone bar's Shipping tab says the same word (phoneBar.shipping).
    expect([it('shell:nav.home.area'), it('shell:nav.shipping.area'), it('shell:phoneBar.shipping')]).toEqual(['Oggi', 'Spedizioni', 'Spedizioni'])
  })

  it('Production opens with Now, then keeps the design\'s four first (owb-fl-lm9), so the design\'s order holds inside the areas it shares', () => {
    expect(owner.areas.find((area) => area.id === 'production')!.sections![0]!.items.slice(0, 5).map((item) => item.label)).toEqual(['Now', 'Baskets board', 'Teams', 'Order structures', 'Chains'])
  })

  it('People opens with the design\'s two — Factory structure, People by customer (O15) — then the rest in today\'s order', () => {
    const people = owner.areas.find((area) => area.id === 'people')!
    expect(people.sections![0]!.items.map((item) => item.label)).toEqual(['Factory structure', 'People by customer', 'Employees', 'Attendance', 'Shifts'])
    // Sales reads the structure only (people.structure.view): its People is the design's first page.
    expect(firstOfficePage(officeNavFor(permissionCheck(templateOf('sales')!.permissions)), { areaId: 'people' })).toBe('/people/structure')
  })
})
// ── end owr- ──

// ---- owr-b-12 (12.5 B-3; BASE look B-3): the rail's icons as the design draws them (prototype ui.js:117 Sales 'brief', :120 Finance 'bank';
// the sprite's briefcase and banknote = lucide Briefcase and Banknote) ----
describe('owr-b-12 B-3 — the rail icons: Sales a briefcase, Finance a banknote', () => {
  it('the areas carry the design\'s icons (was a handshake and a receipt)', () => {
    const areas = officeNavFor(permissionCheck([...templateOf('owner')!.permissions])).areas
    expect(areas.find((area) => area.id === 'sales')?.icon).toBe(Briefcase)
    expect(areas.find((area) => area.id === 'finance')?.icon).toBe(Banknote)
    expect(areas.map((area) => area.icon)).not.toContain(Handshake)
    expect(areas.map((area) => area.icon)).not.toContain(Receipt)
  })
})

// ---- owr-b-14 (14.4; BASE look B-3): the Orders page in the Sales sub-sidebar draws the design's bag (prototype ui.js:117 Orders icon 'bag',
// the sprite's i-bag `_sprite.html:3` = lucide ShoppingBag), the same icon as the phone bar's Orders tab ----
describe('owr-b-14 B-3 — the Orders page icon: a shopping bag, as the design and the phone bar', () => {
  it('Sales › Orders carries ShoppingBag (was a clipboard), the phone bar\'s Orders tab the same', () => {
    const sales = officeNavFor(permissionCheck([...templateOf('owner')!.permissions])).areas.find((area) => area.id === 'sales')!
    const orders = sales.sections!.flatMap((section) => section.items).find((item) => item.id === 'sales-orders')!
    expect(orders.icon).toBe(ShoppingBag)
    expect(orders.icon).not.toBe(ClipboardList)
    expect(PHONE_TABS.find((tab) => tab.id === 'orders')?.icon).toBe(ShoppingBag)
  })
})
