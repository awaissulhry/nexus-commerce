import { existsSync } from 'node:fs'
import { readFileSync } from 'node:fs' // owr-b-2
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { FACTORY_PERMISSIONS } from '@nexus/factory-domain/auth/permissions/catalogue'
import { PARTNER_ROLE_TEMPLATES } from '@nexus/factory-domain/auth/roles/templates'
import { CAPABILITY_ROLE_KEYS } from '@nexus/factory-domain/auth/partners/kinds'
import { bottomBarLayout } from '@nexus/ui/components/BottomBar/index'
import { CATALOGUE } from '../../../lib/i18n/messages'
// B-SA-054b: the address the API hands out for a notice's record.
import { portalRecordPath } from '@nexus/factory-domain/portal/home/links'
import { PORTAL_AREAS, PORTAL_PENDING_PERMISSIONS, portalChordLabel, portalChords, portalNavFor, portalNavLabelKeys, portalNavPermissions, portalPlace, recordPageOf, RECORD_PAGES, type PortalKind } from './portal-nav'
import { menuCountOf } from '../model' // owr-s1-19 (was badgeOf, owb-po4.4)
import type { AreaNav } from '@nexus/ui/patterns/shell/index'

const everything = () => true
const ids = (kind: PortalKind, everyPage = true) => portalNavFor({ can: everything, kinds: [kind], everyPage }).areas.map((area) => [area.id, area.label, area.href])
const roleCan = (key: string) => {
  const template = PARTNER_ROLE_TEMPLATES.find((entry) => entry.key === key)!
  return (permission: string) => template.permissions.includes(permission as never)
}

describe('the portal navigation (B-W2b-173; design portal.frame › rail, bottom bar)', () => {
  it('gives each partner kind its areas, in the design’s order, once every page is built', () => {
    // owb-po4.1 (order workflow plan § 5): the design's menu — Home · Orders · Customers · Products · People · Documents · Account.
    expect(ids('CUSTOMER').map(([id]) => id)).toEqual(['home', 'orders', 'customers', 'products', 'people', 'documents', 'account'])
    expect(ids('SUPPLIER')).toEqual([
      ['home', 'nav.home', '/'],
      ['work', 'nav.purchaseOrders', '/orders'],
      ['deliveries', 'nav.deliveries', '/deliveries'],
      ['supplier-documents', 'nav.documents', '/documents'],
      ['profile', 'nav.profile', '/profile'],
    ])
    // A workshop: "Orders & jobs" is its Jobs page.
    expect(ids('SUBCONTRACTOR')).toEqual([
      ['home', 'nav.home', '/'],
      ['work', 'nav.jobs', '/jobs'],
      ['supplier-documents', 'nav.documents', '/documents'],
      ['profile', 'nav.profile', '/profile'],
    ])
    expect(ids('GUEST').map(([id]) => id)).toEqual(['home', 'accounting', 'audit-room'])
  })

  it('never shows a door to a page not built: today only Home, which the frame draws', () => {
    // B-W2b-201: the accountant's Accounting.
    expect(ids('GUEST', false).map(([id]) => id)).toEqual(['home', 'accounting'])
    // B-W2b-181: a workshop's Jobs (the area left with one page takes its name and address).
    expect(ids('SUBCONTRACTOR', false)).toEqual([
      ['home', 'nav.home', '/'],
      ['work', 'nav.jobs', '/jobs'],
      // B-W2b-193: a workshop's Documents and Profile.
      ['supplier-documents', 'nav.documents', '/documents'],
      ['profile', 'nav.profile', '/profile'],
    ])
    // B-W2b-179: a supplier's Purchase orders (the area left with one page takes its name and address).
    expect(ids('SUPPLIER', false)).toEqual([
      ['home', 'nav.home', '/'],
      ['work', 'nav.purchaseOrders', '/orders'],
      // B-W2b-186: a supplier's Ship notices.
      ['deliveries', 'nav.deliveries', '/deliveries'],
      // B-W2b-193: a supplier's Documents and Profile.
      ['supplier-documents', 'nav.documents', '/documents'],
      ['profile', 'nav.profile', '/profile'],
    ])
    // owb-po4.1: Orders holds the list, New order, Production and Returns & claims; Products the Catalogue and Samples & tech packs;
    // People is its own page (owb-po4.3). owr-s3-2 (flipped at the land): Customers is built — with prices unknown (no price grain
    // read yet) only Your customers shows (Payments is a money row), so the area takes that page's name and address.
    expect(ids('CUSTOMER', false)).toEqual([
      ['home', 'nav.home', '/'],
      ['orders', 'nav.orders', '/orders'],
      ['customers', 'nav.yourCustomers', '/customers'],
      ['products', 'nav.products', '/catalogue'],
      ['people', 'nav.people', '/people'],
      ['documents', 'nav.documents', '/documents'],
      ['account', 'nav.account', '/account'],
    ])
  })

  it('fails closed: a role sees only the areas its permissions open (the Designer has no documents or returns)', () => {
    const designer = portalNavFor({ can: roleCan('customer-designer'), kinds: ['CUSTOMER'], everyPage: true })
    // The Designer holds the catalogue and the samples (Products keeps both) and its colleagues (People, Account). F-CP-152: and New
    // order (it keeps drafts, portal.orderDrafts.edit); owb-b7: and the orders list (portal.salesOrders.view): Orders keeps both, its name.
    // owr-b-2 (D11 line 5): and Your customers (portal.brandCustomers.view; drawn here as every page is) — never Payments (money: the
    // Designer has no price grain), so Customers keeps one page and takes its name.
    expect(designer.areas.map((area) => [area.id, area.label])).toEqual([
      ['home', 'nav.home'],
      ['orders', 'nav.orders'],
      ['customers', 'nav.yourCustomers'],
      ['products', 'nav.products'],
      ['people', 'nav.people'],
      ['account', 'nav.account'],
    ])
    const invoices = portalNavFor({ can: roleCan('supplier-invoices'), kinds: ['SUPPLIER'], everyPage: true })
    expect(invoices.areas.map((area) => area.id)).toEqual(['home', 'supplier-documents', 'profile'])
    expect(portalNavFor({ can: () => false, kinds: ['CUSTOMER'], everyPage: true }).areas).toEqual([])
    expect(portalNavFor({ can: everything, kinds: [], everyPage: true }).areas).toEqual([])
  })

  it('a preview of a supplier that also works as a workshop reads as both kinds, each address once', () => {
    const both = portalNavFor({ can: everything, kinds: ['SUPPLIER', 'SUBCONTRACTOR'], everyPage: true })
    expect(both.areas.map((area) => [area.id, area.href])).toEqual([
      ['home', '/'],
      ['work', '/orders'],
      ['deliveries', '/deliveries'],
      ['supplier-documents', '/documents'],
      ['profile', '/profile'],
    ])
  })

  it('the phone: a customer gets Home · Orders · New order · Account and More; a workshop four tabs and no More', () => {
    // owb-po4.2 (plan § 5 "phone bottom bar Home · Orders · New order · Account"): New order is a row of Orders marked a tab.
    const customer = bottomBarLayout(portalNavFor({ can: everything, kinds: ['CUSTOMER'], everyPage: true }), '/')
    expect(customer.tabs.map((tab) => tab.id)).toEqual(['home', 'orders', 'orders.new', 'account'])
    expect(customer.more.map((entry) => entry.id)).toEqual(['customers', 'products', 'people', 'documents'])
    expect(customer.current).toBe('home')
    const workshop = bottomBarLayout(portalNavFor({ can: everything, kinds: ['SUBCONTRACTOR'], everyPage: true }), '/jobs/x')
    expect(workshop.tabs.map((tab) => tab.id)).toEqual(['home', 'work', 'supplier-documents', 'profile'])
    expect(workshop.more).toEqual([])
    expect(workshop.current).toBe('work')
  })

  it('names only declared partner permissions, or pending ones a later page declares', () => {
    const declared = new Set<string>(FACTORY_PERMISSIONS.partnerAssignable.map((definition) => definition.name))
    expect(portalNavPermissions().filter((name) => !declared.has(name) && !PORTAL_PENDING_PERMISSIONS.has(name))).toEqual([])
    expect([...PORTAL_PENDING_PERMISSIONS].filter((name) => declared.has(name))).toEqual([])
  })

  // owr-s1-19 (moved pin of "every badge is an area of the one task list"; owb-po4.4): the rail and the phone bar draw no count (owr-s1-7,
  // owr-s1-17), so no area names a count key; a page row's key is its MENU count's (Orders: `menuCountOf`), never a task-list area.
  it('no area names a count key, a page row only its menu count\'s; every label is in both languages', () => {
    expect(PORTAL_AREAS.filter((area) => 'badge' in area || 'badgePages' in area).map((area) => area.id)).toEqual([])
    const keyed = PORTAL_AREAS.flatMap((area) => area.pages ?? []).filter((page) => page.badge)
    // owr-s4-f3 (pin moved; PRODUCTS row 12): + the Prices row's red count of the lines not equal.
    expect(keyed.map((page) => [page.id, page.badge])).toEqual([['orders.list', 'orders'], ['orders.prices', 'prices']])
    for (const page of keyed) expect(menuCountOf({ orders: 1, prices: 1 }, page.badge ?? ''), page.id).toBe(1)
    for (const locale of ['it', 'en'] as const) {
      const words = CATALOGUE[locale].portal ?? {}
      expect(portalNavLabelKeys().filter((key) => !(key in words))).toEqual([])
    }
  })

  it('keys: g h Home, g o Orders (or Jobs), g p Production, g d Documents', () => {
    // Production has no row any more (the Orders page's "Where it is"); its key stays for who may see it.
    expect(portalChords(portalNavFor({ can: everything, kinds: ['CUSTOMER'], everyPage: true }), everything)).toEqual({ h: '/', o: '/orders', p: '/production', d: '/documents' })
    expect(portalChords(portalNavFor({ can: everything, kinds: ['SUBCONTRACTOR'], everyPage: true }))).toEqual({ h: '/', o: '/jobs', d: '/documents' })
  })

  it('a record opens its own page once built, else the frame’s record page', () => {
    // B-W2b-196: our check of a delivery address opens the Account on that address.
    // B-W2b-191: a customer's sales order opens its own page; B-W2b-197: a return and a complaint too; B-W2b-195: an invoice opens Documents on it.
    // B-TH-222: a customer's request opens its own page (its true state and its thread).
    // B-TH-253: a project opens its own page for every kind that has projects (customer, supplier, workshop); never a guest.
    // gh-c (glitch hunt C12): an approval opens Waiting for you on it; a declaration we ask opens Documents › We ask for.
    expect(RECORD_PAGES.filter((page) => page.built).map((page) => page.type)).toEqual(['SalesOrder', 'Inquiry', 'PurchaseOrder', 'SubcontractOrder', 'Package', 'ShipNotice', 'ReturnAuthorisation', 'Complaint', 'RepairOrder', 'PartyAddress', 'Invoice', 'ApprovalRequest', 'SupplierDeclarationRequest', 'Project'])
    for (const kind of ['CUSTOMER', 'SUPPLIER', 'SUBCONTRACTOR'] as const) expect(recordPageOf([kind], 'ApprovalRequest', 'a1')).toBe('/waiting?decide=a1')
    expect(recordPageOf(['GUEST'], 'ApprovalRequest', 'a1')).toBeNull()
    expect(recordPageOf(['SUPPLIER'], 'SupplierDeclarationRequest', 'd1')).toBe('/documents#requested')
    expect(recordPageOf(['SUBCONTRACTOR'], 'SupplierDeclarationRequest', 'd1')).toBe('/documents#requested')
    expect(recordPageOf(['CUSTOMER'], 'SupplierDeclarationRequest', 'd1')).toBeNull()
    expect(recordPageOf(['CUSTOMER'], 'Project', 'p1')).toBe('/projects/p1')
    expect(recordPageOf(['SUPPLIER'], 'Project', 'p1')).toBe('/projects/p1')
    expect(recordPageOf(['SUBCONTRACTOR'], 'Project', 'p1')).toBe('/projects/p1')
    expect(recordPageOf(['GUEST'], 'Project', 'p1')).toBeNull()
    expect(recordPageOf(['CUSTOMER'], 'Inquiry', 'q1')).toBe('/orders/requests/q1?k=email') // FR-10 (R2 #3): an e-mail request, said
    expect(recordPageOf(['SUPPLIER'], 'Inquiry', 'q1')).toBeNull()
    // B-W2b-342: a repair opens its own page.
    expect(recordPageOf(['CUSTOMER'], 'RepairOrder', 'p1')).toBe('/returns/repairs/p1')
    expect(recordPageOf(['CUSTOMER'], 'ReturnAuthorisation', 'r1')).toBe('/returns/r1')
    expect(recordPageOf(['CUSTOMER'], 'Complaint', 'c1')).toBe('/returns/complaints/c1')
    expect(recordPageOf(['SUPPLIER'], 'ReturnAuthorisation', 'r1')).toBeNull()
    expect(recordPageOf(['CUSTOMER'], 'Invoice', 'i1')).toBe('/documents?invoice=i1')
    expect(recordPageOf(['SUPPLIER'], 'Invoice', 'i1')).toBeNull()
    // B-W2b-181: a workshop's job opens its own page.
    expect(recordPageOf(['SUBCONTRACTOR'], 'SubcontractOrder', 'j')).toBe('/jobs/j')
    // B-W2b-186: a supplier's ship notice opens its own page.
    expect(recordPageOf(['SUPPLIER'], 'ShipNotice', 'sn')).toBe('/deliveries/sn')
    expect(recordPageOf(['CUSTOMER'], 'PartyAddress', 'a1')).toBe('/account?address=a1#addresses')
    expect(recordPageOf(['SUPPLIER'], 'PartyAddress', 'a1')).toBeNull()
    expect(recordPageOf(['CUSTOMER'], 'SalesOrder', 'x')).toBe('/orders/x')
    expect(recordPageOf(['SUPPLIER'], 'SalesOrder', 'x')).toBeNull()
    // B-W2b-179: a supplier's purchase order opens its own page.
    expect(recordPageOf(['SUPPLIER'], 'PurchaseOrder', 'po')).toBe('/orders/po')
    const built = RECORD_PAGES.map((page) => ({ ...page, built: true }))
    expect(recordPageOf(['CUSTOMER'], 'SalesOrder', 'x', built)).toBe('/orders/x')
    expect(recordPageOf(['SUPPLIER'], 'SalesOrder', 'x', built)).toBeNull()
    expect(recordPageOf(['SUPPLIER', 'SUBCONTRACTOR'], 'SubcontractOrder', 'j', built)).toBe('/jobs/j')
  })
})

// B-W2b-203, the W2b-3 sweep (design check I8): every partner role as it signs in (its main role and the capabilities it
// gets by default), on built pages only — the rail (owr-s1-19: with no count key), the phone bar and the keys.
describe('the portal rail per partner role (B-W2b-203)', () => {
  const asSigned = (key: string) => {
    const template = PARTNER_ROLE_TEMPLATES.find((entry) => entry.key === key)!
    const capabilities = template.capabilities.byDefault.flatMap((capability) => PARTNER_ROLE_TEMPLATES.find((entry) => entry.key === CAPABILITY_ROLE_KEYS[capability])!.permissions)
    const held = new Set<string>([...template.permissions, ...capabilities])
    const nav = portalNavFor({ can: (permission) => held.has(permission), kinds: [template.kind as PortalKind] })
    const phone = bottomBarLayout(nav, '/')
    return {
      rail: nav.areas.map((area) => `${area.id}:${area.label}${area.badge ? `#${area.badge}` : ''}`),
      tabs: phone.tabs.map((tab) => tab.id),
      more: phone.more.map((entry) => entry.id),
      keys: portalChords(nav, (permission) => held.has(permission)),
    }
  }
  // owb-po4 (plan § 5 F): Production and Returns are rows of Orders; Finance keeps the Catalogue (= Products). Every customer role has its
  // colleagues: People and Account. owr-s1-19 (moved pin; owr-s1-7 + owr-s1-17: the design's rail and phone bar draw no count): no row
  // carries a count key any more — `#key` after a row would show one (was `orders#orders+production+returns`, `products#quotes`, …).
  // owr-s3-2 (flipped at the land): Your customers for the roles that hold portal.brandCustomers.view — the customer Buyer, Finance and
  // Designer, the Admin following (D11 line 5) —; never Quality, Production or Viewer. The rail here has no price grain read (unknown =
  // no money), so Payments is not drawn and the area takes Your customers' name.
  const customerRead = ['home:nav.home', 'orders:nav.orders', 'products:nav.products', 'people:nav.people', 'documents:nav.documents', 'account:nav.account']
  const customerFull = ['home:nav.home', 'orders:nav.orders', 'customers:nav.yourCustomers', 'products:nav.products', 'people:nav.people', 'documents:nav.documents', 'account:nav.account']
  const customerFinance = ['home:nav.home', 'orders:nav.orders', 'customers:nav.yourCustomers', 'products:nav.products', 'people:nav.people', 'documents:nav.documents', 'account:nav.account']
  const supplierOrders = ['home:nav.home', 'work:nav.purchaseOrders', 'deliveries:nav.deliveries', 'supplier-documents:nav.documents', 'profile:nav.profile']
  const supplierPapers = ['home:nav.home', 'supplier-documents:nav.documents', 'profile:nav.profile']
  const workshop = ['home:nav.home', 'work:nav.jobs', 'supplier-documents:nav.documents', 'profile:nav.profile']

  it('every role of every kind: its areas, none with a count key (owr-s1-19)', () => {
    const rails = Object.fromEntries(PARTNER_ROLE_TEMPLATES.filter((entry) => entry.kind).map((entry) => [entry.key, asSigned(entry.key).rail]))
    expect(rails).toEqual({
      'customer-buyer': customerFull,
      'customer-finance': customerFinance,
      'customer-quality': customerRead,
      // The Designer: the catalogue, the samples (B-W2b-262) and its colleagues; F-CP-152: New order (its drafts); owb-b7: the orders
      // list, so Orders keeps its own name.
      'customer-designer': ['home:nav.home', 'orders:nav.orders', 'customers:nav.yourCustomers', 'products:nav.products', 'people:nav.people', 'account:nav.account'],
      // B-PR-13: the Production role — its orders and My production (a row of Orders, owb-po4.1), the samples (no catalogue: Products
      // takes the page's name), the shared files.
      'customer-production': ['home:nav.home', 'orders:nav.orders', 'products:nav.samples', 'people:nav.people', 'documents:nav.documents', 'account:nav.account'],
      'customer-viewer': customerRead,
      'customer-admin': customerFull,
      'supplier-orders': supplierOrders,
      'supplier-invoices': supplierPapers,
      'supplier-quality': supplierPapers,
      'supplier-admin': supplierOrders,
      'subcontractor-jobs': workshop,
      'subcontractor-admin': workshop,
      // The accountant's room (B-W2b-201); the auditor's room is W3.
      'guest-accountant': ['home:nav.home', 'accounting:nav.accounting'],
    })
  })

  // owr-s1-19: B-W2b-F17's pin ("an approval counts on a row the partner kind has — Home for every supplier, workshop and guest role;
  // a customer's on Products") is deleted: it pinned the rail's task counts, which the design's rail and phone bar do not draw (owr-s1-7,
  // owr-s1-17) and which left the frame here. The task list still names each task's area (factory-domain portal/tasks; Home lists them).

  it('Products: the Catalogue\'s name and address, or a lone page\'s; no count key (owr-s1-19: was B-W2b-203 "a count leads to its requests")', () => {
    // B-W2b-262: Samples & tech packs shows the approvals; owb-po4.1: Products opens the Catalogue (its own page).
    const customer = portalNavFor({ can: everything, kinds: ['CUSTOMER'] }).areas.find((area) => area.id === 'products')!
    expect([customer.label, customer.href, customer.badge]).toEqual(['nav.products', '/catalogue', undefined])
    const catalogueOnly = portalNavFor({ can: (permission) => permission !== 'portal.samples.view', kinds: ['CUSTOMER'] }).areas.find((area) => area.id === 'products')!
    expect([catalogueOnly.label, catalogueOnly.href, catalogueOnly.badge]).toEqual(['nav.products', '/catalogue', undefined])
    // Samples only (the Production role): the area takes the page's name and address.
    const samplesOnly = portalNavFor({ can: (permission) => permission !== 'portal.catalogue.view', kinds: ['CUSTOMER'] }).areas.find((area) => area.id === 'products')!
    expect([samplesOnly.label, samplesOnly.href, samplesOnly.badge]).toEqual(['nav.samples', '/samples', undefined])
    const later = PORTAL_AREAS.map((def) => (def.id === 'products' ? { ...def, pages: def.pages!.map((page) => ({ ...page, built: true })) } : def))
    const withQuotes = portalNavFor({ can: everything, kinds: ['CUSTOMER'] }, later).areas.find((area) => area.id === 'products')!
    expect([withQuotes.label, withQuotes.badge]).toEqual(['nav.products', undefined])
    // The design review draws the frame as it will be: no count there either.
    expect(portalNavFor({ can: everything, kinds: ['CUSTOMER'], everyPage: true }).areas.find((area) => area.id === 'products')!.badge).toBeUndefined()
  })

  it('the phone: Home · Orders · New order · Account and More for a customer; a supplier\'s one More row (Profile) is its fifth tab (the DS bar), a workshop four tabs', () => {
    // owb-po4.2: New order (a row of Orders) is a tab for who may start one; Products, People and Documents under More. owr-s3-2: Customers
    // (phone: 'more') first under More for who holds portal.brandCustomers.view; a role without it keeps the old More.
    expect(asSigned('customer-buyer')).toMatchObject({ tabs: ['home', 'orders', 'orders.new', 'account'], more: ['customers', 'products', 'people', 'documents'] })
    expect(asSigned('customer-finance')).toMatchObject({ tabs: ['home', 'orders', 'account'], more: ['customers', 'products', 'people', 'documents'] })
    expect(asSigned('customer-quality')).toMatchObject({ more: ['products', 'people', 'documents'] })
    // owb-b7: the Designer keeps the orders list and New order (as the Buyer): New order is its own tab; no Documents under More.
    expect(asSigned('customer-designer')).toMatchObject({ tabs: ['home', 'orders', 'orders.new', 'account'], more: ['customers', 'products', 'people'] })
    // Design portal.frame bottom-bar: "Supplier: Home · Orders (or Jobs) · Deliveries · Documents + More (Profile)"; the DS bar turns a
    // More of one row into a fifth tab (bottomBarModel: a sheet with one row is a wasted tap); Sign out is in the person menu.
    expect(asSigned('supplier-orders')).toMatchObject({ tabs: ['home', 'work', 'deliveries', 'supplier-documents', 'profile'], more: [] })
    expect(asSigned('supplier-invoices')).toMatchObject({ tabs: ['home', 'supplier-documents', 'profile'], more: [] })
    expect(asSigned('subcontractor-jobs')).toMatchObject({ tabs: ['home', 'work', 'supplier-documents', 'profile'], more: [] })
    expect(asSigned('guest-accountant')).toMatchObject({ tabs: ['home', 'accounting'], more: [] })
  })

  it('keys: g h, g o and g d where the person has those areas', () => {
    // g p opens where the pieces are (no row in the menu, its key stays).
    expect(asSigned('customer-buyer').keys).toEqual({ h: '/', o: '/orders', p: '/production', d: '/documents' })
    expect(asSigned('customer-finance').keys).toEqual({ h: '/', o: '/orders', d: '/documents' })
    expect(asSigned('customer-designer').keys).toEqual({ h: '/', o: '/orders' }) // owb-b7: its Orders area opens the list (F-CP-152: New order before)
    expect(asSigned('supplier-invoices').keys).toEqual({ h: '/', d: '/documents' })
    expect(asSigned('subcontractor-jobs').keys).toEqual({ h: '/', o: '/jobs', d: '/documents' })
    expect(asSigned('guest-accountant').keys).toEqual({ h: '/', d: '/accounting' })
  })

  it('every built area, page and record page has its route in the portal (app/(portal)/p/[party])', () => {
    const route = (href: string) => {
      // B-TH-253: a page may encode its id (Project does), so `[id]` arrives as %5Bid%5D: the route's folder is the decoded path.
      const path = decodeURIComponent(href.split(/[?#]/)[0]!).replace(/\/$/, '')
      return existsSync(join(dirname(fileURLToPath(import.meta.url)), '../../../app/(portal)/p/[party]', path, 'page.tsx'))
    }
    const hrefs = PORTAL_AREAS.flatMap((area) => [...(area.pages ?? []).filter((page) => page.built).map((page) => page.href), ...(area.built ? [area.href] : [])])
    expect(hrefs.filter((href) => !route(href))).toEqual([])
    expect(RECORD_PAGES.filter((page) => page.built && !route(page.href('[id]'))).map((page) => page.type)).toEqual([])
  })

  it('fails closed for a kind it does not know and for a person with no permission', () => {
    expect(portalNavFor({ can: everything, kinds: ['SOMETHING' as PortalKind] }).areas).toEqual([])
    for (const kind of ['CUSTOMER', 'SUPPLIER', 'SUBCONTRACTOR', 'GUEST'] as const) expect(portalNavFor({ can: () => false, kinds: [kind] }).areas, kind).toEqual([])
  })
})

// ── F-PR-10 (production plan §5; 06-tree B.0; 09-design (d)): the customer's Production and Waiting for you ──
// owb-po4.1 (order workflow plan § 5 F, "nothing is lost"): Production is a row of Orders now (its id, key and count kept), and
// Waiting for you is Home's card "What waits for you" (its page stays; the menu draws no row for it).
describe('the Production row and Waiting for you (F-PR-10, moved by owb-po4.1)', () => {
  const signedAs = (key: string) => {
    const template = PARTNER_ROLE_TEMPLATES.find((entry) => entry.key === key)!
    const capabilities = template.capabilities.byDefault.flatMap((capability) => PARTNER_ROLE_TEMPLATES.find((entry) => entry.key === CAPABILITY_ROLE_KEYS[capability])!.permissions)
    const held = new Set<string>([...template.permissions, ...capabilities])
    const nav = portalNavFor({ can: (permission) => held.has(permission), kinds: [template.kind as PortalKind] })
    const pagesOf = (id: string) => nav.areas.find((area) => area.id === id)?.sections?.flatMap((section) => section.items.map((item) => item.id)) ?? []
    return { nav, areas: nav.areas.map((area) => area.id), orderPages: pagesOf('orders'), homePages: pagesOf('home'), keys: portalChords(nav, (permission) => held.has(permission)), opensProduction: portalChords(nav, (permission) => held.has(permission)).p === '/production' }
  }

  // owr-s1-19 (moved pin): no count key — the menu counts only Orders and Prices (owr-s1-7), the rail and the phone bar none.
  it('keeps the address of Production under Orders for customers with portal.production.view: key p, no row, no count key, built', () => {
    const page = PORTAL_AREAS.find((area) => area.id === 'orders')!.pages!.find((entry) => entry.id === 'production')!
    expect(page).toMatchObject({ label: 'nav.production', href: '/production', permission: 'portal.production.view', key: 'p', menu: false, built: true })
    expect(page.badge).toBeUndefined()
    expect(PORTAL_AREAS.map((area) => area.id)).not.toContain('production')
  })

  it('PW-P01 (nav): Production shows only to a customer session that holds portal.production.view — no other partner kind, no other role', () => {
    const roles = Object.fromEntries(PARTNER_ROLE_TEMPLATES.filter((entry) => entry.kind).map((entry) => [entry.key, signedAs(entry.key).opensProduction]))
    expect(roles).toEqual({
      'customer-buyer': true,
      'customer-finance': false,
      'customer-quality': true,
      'customer-designer': false,
      'customer-production': true,
      'customer-viewer': true,
      'customer-admin': true,
      'supplier-orders': false,
      'supplier-invoices': false,
      'supplier-quality': false,
      'supplier-admin': false,
      'subcontractor-jobs': false,
      'subcontractor-admin': false,
      'guest-accountant': false,
    })
    // Fails closed: a supplier, a workshop or a guest never gets it, even holding the permission.
    for (const kind of ['SUPPLIER', 'SUBCONTRACTOR', 'GUEST'] as const) expect(JSON.stringify(portalNavFor({ can: everything, kinds: [kind] }))).not.toContain('/production')
    // A customer without the permission: no row, no key.
    const without = portalNavFor({ can: (permission) => permission !== 'portal.production.view', kinds: ['CUSTOMER'] })
    expect(JSON.stringify(without)).not.toContain('/production')
    expect(portalChords(without).p).toBeUndefined()
    for (const key of ['customer-finance', 'customer-designer']) expect(signedAs(key).keys.p, key).toBeUndefined()
  })

  it('the old address of Production lights Orders until the board opens there, and has no row of its own; g p opens it', () => {
    const { nav, keys } = signedAs('customer-buyer')
    expect([portalPlace(nav, '/production')?.area.id, portalPlace(nav, '/production')?.item?.id]).toEqual(['orders', undefined])
    expect(keys.p).toBe('/production')
    expect(portalChordLabel(nav, '/production')).toBe('nav.production')
  })

  it('Waiting for you: no menu row any more — Home is one page again, its name and address (owr-s1-19: no count key); /waiting still lights Home', () => {
    const home = PORTAL_AREAS.find((area) => area.id === 'home')!
    // gh-c (glitch hunt C12, lead 43's pick A): a supplier's and a workshop's approvals are answered there too.
    expect(home.pages!.find((page) => page.id === 'home.waiting')).toMatchObject({ href: '/waiting', permission: 'portal.approvals.view', kinds: ['CUSTOMER', 'SUPPLIER', 'SUBCONTRACTOR'], menu: false, built: true })
    for (const key of ['customer-production', 'customer-buyer', 'customer-admin', 'customer-quality', 'customer-viewer', 'customer-designer', 'customer-finance', 'supplier-orders', 'subcontractor-jobs', 'guest-accountant']) {
      const signed = signedAs(key)
      expect(signed.homePages, key).toEqual([])
      expect(signed.nav.areas.find((area) => area.id === 'home'), key).toMatchObject({ label: 'nav.home', href: '/' })
      expect(signed.nav.areas.find((area) => area.id === 'home')?.badge, key).toBeUndefined()
    }
    // The page is reached from Home's card: the address is placed in Home (the rail lights Home), as a card's page.
    const nav = signedAs('customer-buyer').nav
    expect(portalPlace(nav, '/waiting')).toMatchObject({ area: { id: 'home' }, card: true })
    expect(portalPlace(nav, '/waiting')?.item).toBeUndefined()
    // A page no row and no card owns is nobody's (a record's generic page): nothing is lit.
    expect(portalPlace(nav, '/open/Ddt/x')).toBeNull()
    expect(portalPlace(nav, '/orders')?.area.id).toBe('orders')
  })

  it('names the areas in both languages, and the roles that see production say so', () => {
    for (const locale of ['it', 'en'] as const) {
      const portal = CATALOGUE[locale].portal ?? {}
      expect([portal['nav.production'], portal['nav.waiting']].every(Boolean), locale).toBe(true)
      expect(portal['role.customer-production'], locale).toBeTruthy()
      expect(portal['role.customer-quality'], locale).toBeTruthy()
      const access = CATALOGUE[locale]['portal-access'] ?? {}
      const account = CATALOGUE[locale]['portal-account'] ?? {}
      const word = locale === 'it' ? /produzione/i : /production/i
      for (const key of ['customer-production', 'customer-quality', 'customer-buyer', 'customer-viewer']) {
        expect(access[`roleLine.${key}`], `${locale} roleLine.${key}`).toMatch(word)
        expect(account[`role.sees.${key}`], `${locale} role.sees.${key}`).toMatch(word)
      }
      // Designer and Finance do not see production: their words never promise it.
      for (const key of ['customer-designer', 'customer-finance']) {
        expect(access[`roleLine.${key}`], `${locale} roleLine.${key}`).not.toMatch(word)
        expect(account[`role.sees.${key}`], `${locale} role.sees.${key}`).not.toMatch(word)
      }
    }
  })
})
// ── end F-PR-10 ──

// ── B-SA-054b (sales page plan R8; 14-change-flow §5): the workshop's notice of an order change opens its own job page ────────────
describe("B-SA-054b: a workshop's \"Order changed — check quantities\" opens its own job, walled to that workshop", () => {
  it('the notice\'s /open/SubcontractOrder/<id> takes a workshop person to Jobs › the job; no other kind has a page for it', () => {
    // The API's link (platform/portal/notifications inbox and mail): the portal's /open/ address of the notice's record.
    expect(portalRecordPath('WS-DEMO', 'SubcontractOrder', 'j1')).toBe('/p/WS-DEMO/open/SubcontractOrder/j1')
    // The open page (app/(portal)/p/[party]/open/[type]/[id]) sends the person to the record's own page of their kind.
    expect(recordPageOf(['SUBCONTRACTOR'], 'SubcontractOrder', 'j1')).toBe('/jobs/j1')
    for (const kind of ['CUSTOMER', 'SUPPLIER', 'GUEST'] as const) expect(recordPageOf([kind], 'SubcontractOrder', 'j1'), kind).toBeNull()
    expect(existsSync(join(dirname(fileURLToPath(import.meta.url)), '../../../app/(portal)/p/[party]/jobs/[id]/page.tsx'))).toBe(true)
    expect(existsSync(join(dirname(fileURLToPath(import.meta.url)), '../../../app/(portal)/p/[party]/open/[type]/[id]/page.tsx'))).toBe(true)
  })

  it('only a workshop role reads jobs (the notice\'s readers): every holder of portal.jobs.view is of the SUBCONTRACTOR kind', () => {
    const readers = PARTNER_ROLE_TEMPLATES.filter((template) => template.permissions.includes('portal.jobs.view' as never))
    expect(readers.length).toBeGreaterThan(0)
    for (const template of readers) expect(template.kind, template.key).toBe('SUBCONTRACTOR')
  })
})
// ── end B-SA-054b ──

// ── F-CP-152 (customer page plan C5, 12 §2 Doors): the Orders area is any of its pages ──────────────────────────────────────────
describe('F-CP-152 — Orders is any of its pages: who keeps drafts without the orders sees New order only; the Buyer is unchanged', () => {
  const signed = (permissions: readonly string[]) => portalNavFor({ can: (permission) => permissions.includes(permission), kinds: ['CUSTOMER'] })
  const orders = (permissions: readonly string[]) => signed(['portal.home.view', ...permissions]).areas.find((area) => area.id === 'orders')

  // owb-b7: the brand's Designer holds the orders too now (its rail above); drafts alone stay one page.
  it('drafts, no orders: one page, New order, its address and name, no count, key g o', () => {
    const area = orders(['portal.orderDrafts.edit'])!
    expect([area.label, area.href, area.badge, area.sections]).toEqual(['nav.newOrder', '/orders/new', undefined, undefined])
    expect(portalChords(signed(['portal.home.view', 'portal.orderDrafts.edit'])).o).toBe('/orders/new')
  })

  // owr-s1-19 (moved pin): the count is the Orders MENU row's (owr-s1-7 `menuCounts`), never the rail row's.
  it('the Buyer (orders, drafts, ordering): both pages, the area’s own name and address, the Orders row its count', () => {
    const area = orders(['portal.salesOrders.view', 'portal.orderDrafts.edit', 'portal.orderRequests.manage'])!
    expect([area.label, area.href, area.badge]).toEqual(['nav.orders', '/orders', undefined])
    expect(area.sections!.flatMap((section) => section.items).map((item) => [item.id, item.href, item.badge])).toEqual([
      ['orders.list', '/orders', 'orders'],
      ['orders.new', '/orders/new', undefined],
    ])
  })

  it('New order opens with either right: who keeps drafts, or who may order (the request like an e-mail); neither: no door', () => {
    expect(orders(['portal.salesOrders.view', 'portal.orderRequests.manage'])!.sections!.flatMap((section) => section.items).map((item) => item.id)).toEqual(['orders.list', 'orders.new'])
    expect(orders(['portal.orderRequests.manage'])!.href).toBe('/orders/new')
    // Orders only: the list, its name (owb-po4.1: the design's one name, "Orders"); owr-s1-19: no rail count.
    expect([orders(['portal.salesOrders.view'])!.label, orders(['portal.salesOrders.view'])!.badge]).toEqual(['nav.orders', undefined])
    // Neither orders nor drafts nor ordering: no Orders area at all (fails closed), whatever home.view says.
    expect(orders([])).toBeUndefined()
    expect(portalNavPermissions()).toEqual(expect.arrayContaining(['portal.orderDrafts.edit', 'portal.orderRequests.manage']))
  })
})
// ── end F-CP-152 ──

// ── owb-po4 (order workflow plan § 5 "Customer portal", § 5 F; the design's PORTAL_NAV) ──────────────────────────────────────────
describe('owb-po4 — the portal menu: the five doors move, nothing is lost', () => {
  const rowsOf = (nav: AreaNav) => nav.areas.flatMap((area) => [area.id, ...(area.sections ?? []).flatMap((section) => section.items.map((item) => item.id))])
  const hrefsOf = (nav: AreaNav) => nav.areas.flatMap((area) => [area.href, ...(area.sections ?? []).flatMap((section) => section.items.map((item) => item.href))])
  // Every customer door of the menu before owb-po4 (Home, Waiting for you, Orders & requests, New order, Production, Samples & tech packs,
  // Catalogue, Documents, Returns & claims, Account): each still opens, from a row or from Home's card.
  const OLD_DOORS: readonly (readonly [string, string])[] = [
    ['/', 'home'],
    ['/waiting', 'home'],
    ['/orders', 'orders'],
    ['/orders/new', 'orders'],
    ['/production', 'orders'],
    ['/returns', 'orders'],
    ['/samples', 'products'],
    ['/catalogue', 'products'],
    ['/documents', 'documents'],
    ['/account', 'account'],
  ]

  it('every old door is reachable: a row of its new area, or Home\'s card (Waiting for you); its route is still there', () => {
    const nav = portalNavFor({ can: everything, kinds: ['CUSTOMER'] })
    for (const [door, area] of OLD_DOORS) {
      const place = portalPlace(nav, door)
      expect(place?.area.id, door).toBe(area)
      expect(hrefsOf(nav).includes(door) || place?.card === true, door).toBe(true)
      expect(existsSync(join(dirname(fileURLToPath(import.meta.url)), '../../../app/(portal)/p/[party]', door, 'page.tsx')), door).toBe(true)
    }
    // Projects, Terms, the request page and the record pages are kept (not menu doors): their routes and RECORD_PAGES lines stand.
    expect(recordPageOf(['CUSTOMER'], 'Inquiry', 'q1')).toBe('/orders/requests/q1?k=email') // FR-10 (R2 #3)
    for (const route of ['projects/[id]', 'terms', 'orders/requests/[id]']) expect(existsSync(join(dirname(fileURLToPath(import.meta.url)), '../../../app/(portal)/p/[party]', route, 'page.tsx')), route).toBe(true)
  })

  it('the design\'s order and words: Home · Orders · Customers · Products · People · Documents · Account (every page drawn, prices seen)', () => {
    const review = portalNavFor({ can: everything, kinds: ['CUSTOMER'], everyPage: true, prices: true })
    expect(review.areas.map((area) => [area.id, area.label])).toEqual([
      ['home', 'nav.home'],
      ['orders', 'nav.orders'],
      ['customers', 'nav.customers'],
      ['products', 'nav.products'],
      ['people', 'nav.people'],
      ['documents', 'nav.documents'],
      ['account', 'nav.account'],
    ])
    const orders = review.areas.find((area) => area.id === 'orders')!.sections!.flatMap((section) => section.items)
    expect(orders.map((item) => [item.id, item.label])).toEqual([
      ['orders.list', 'nav.orders'],
      ['orders.prices', 'nav.prices'],
      ['orders.agreedPrices', 'nav.agreedPrices'],
      ['orders.new', 'nav.newOrder'],
      ['returns', 'nav.returns'],
    ])
    expect(review.areas.find((area) => area.id === 'customers')!.sections!.flatMap((section) => section.items.map((item) => item.id))).toEqual(['customers.list', 'customers.payments'])
    expect(review.areas.find((area) => area.id === 'products')!.sections!.flatMap((section) => section.items.map((item) => item.id))).toEqual(['products.catalogue', 'products.samples', 'products.quotes'])
  })

  it('built:false rows are absent (owr-s4-2 flipped Agreed prices, owr-s4-4 Prices; owr-s3-2 flipped Customers: Your customers + Payments, Payments only with prices)', () => {
    const buyer = portalNavFor({ can: everything, kinds: ['CUSTOMER'], prices: true })
    for (const id of ['products.quotes']) expect(rowsOf(buyer), id).not.toContain(id)
    // owr-s4-2's land flipped Orders › Agreed prices (owr-s4-3 built it), owr-s4-4 flipped Orders › Prices (it built it): built, and shown
    // to a buyer who sees prices.
    for (const id of ['orders.agreedPrices', 'orders.prices']) {
      expect(PORTAL_AREAS.flatMap((area) => area.pages ?? []).find((page) => page.id === id)?.built, id).toBe(true)
      expect(rowsOf(buyer), id).toContain(id)
    }
    // owr-s3-2: the Customers area and both its rows are built; with prices both rows show (two pages: the area keeps its own name)…
    for (const id of ['customers.list', 'customers.payments']) expect(PORTAL_AREAS.flatMap((area) => area.pages ?? []).find((page) => page.id === id)?.built, id).toBe(true)
    expect(rowsOf(buyer)).toEqual(expect.arrayContaining(['customers', 'customers.list', 'customers.payments']))
    expect(buyer.areas.find((area) => area.id === 'customers')).toMatchObject({ label: 'nav.customers', href: '/customers' })
    // …without prices (the Designer, or prices not known yet) Payments stays out, and a role without portal.brandCustomers.view has no door.
    expect(rowsOf(portalNavFor({ can: roleCan('customer-designer'), kinds: ['CUSTOMER'], prices: false }))).not.toContain('customers.payments')
    expect(rowsOf(portalNavFor({ can: roleCan('customer-quality'), kinds: ['CUSTOMER'], prices: true }))).not.toContain('customers')
    // owr-b-2 (plan.md § 3 D11 line 5): portal.brandCustomers.view is declared (the customer Buyer, Finance, Designer; the Admin follows),
    // so it left the pending list.
    expect(PORTAL_PENDING_PERMISSIONS.has('portal.brandCustomers.view')).toBe(false)
    expect(FACTORY_PERMISSIONS.partnerAssignable.map((definition) => definition.name)).toContain('portal.brandCustomers.view')
  })

  // owb-b7: the Designer holds portal.salesOrders.view now (the rows' permission): its Prices rows stay out by its price grain — it has
  // none, so the frame never says it sees prices (GET /portal/access `role.seesPrices`).
  it('a Designer sees no Prices row — its role has no price grain; money fails closed while prices are unknown', () => {
    const designer = PARTNER_ROLE_TEMPLATES.find((entry) => entry.key === 'customer-designer')!
    expect(designer.grains).toEqual([])
    for (const prices of [false, undefined]) {
      const nav = portalNavFor({ can: roleCan('customer-designer'), kinds: ['CUSTOMER'], everyPage: true, prices })
      expect(rowsOf(nav).filter((id) => /prices|payments/i.test(id)), String(prices)).toEqual([])
    }
    // Everything held, prices not known (the frame before GET /portal/access answers): no money row.
    expect(rowsOf(portalNavFor({ can: everything, kinds: ['CUSTOMER'], everyPage: true })).filter((id) => /prices|payments/i.test(id))).toEqual([])
    // A buyer who sees prices: the rows, once drawn.
    expect(rowsOf(portalNavFor({ can: roleCan('customer-buyer'), kinds: ['CUSTOMER'], everyPage: true, prices: true }))).toEqual(expect.arrayContaining(['orders.prices', 'orders.agreedPrices']))
  })

  // owr-s1-19 (moved pin of owb-po4.4 "every task-list area lands on a badge of a rail row"): the design's rail and phone bar draw no count
  // (owr-s1-7, owr-s1-17), so the frame's task counts by area (`badgesOf`, `badgeOf`, BADGE_JOIN) went; no rail row carries a key. The
  // sub-sidebar keeps the design's page counts (owb-po-lm6, `subHTML('portal')`): the Orders row, read from `menuCounts` (owr-s1-7).
  it('owr-s1-19: no rail row of any kind carries a count key; the Orders menu row keeps its own', () => {
    for (const kind of ['CUSTOMER', 'SUPPLIER', 'SUBCONTRACTOR', 'GUEST'] as const) {
      expect(portalNavFor({ can: everything, kinds: [kind], everyPage: true, prices: true }).areas.filter((area) => area.badge).map((area) => area.id), kind).toEqual([])
    }
    const orders = portalNavFor({ can: everything, kinds: ['CUSTOMER'] }).areas.find((area) => area.id === 'orders')!
    expect(orders.badge).toBeUndefined()
    expect(orders.sections!.flatMap((section) => section.items).filter((item) => item.badge).map((item) => [item.id, item.badge])).toEqual([['orders.list', 'orders']])
    expect(menuCountOf({ orders: 3, prices: null }, 'orders')).toBe(3)
  })
})
// ── end owb-po4 ──

// ── owr- order workflow, the rest (owr-b-2; base settle 7): the portal pages the five sessions build are declared, not shown ──
describe('owr-: the portal\'s new pages have their route stubs and rows, hidden until their session lands', () => {
  const PARTY = join(dirname(fileURLToPath(import.meta.url)), '../../../app/(portal)/p/[party]')
  const stubOf = (path: string) => join(PARTY, path, 'page.tsx')
  // row id → [address, the session that replaces the stub]
  // owr-s4-4 flipped the last one (Orders › Prices): no row of the rest is declared any more.
  const DECLARED: Record<string, [string, string]> = {}
  // owr-s4-2's land flipped Agreed prices, owr-s4-4 Prices (lead 68's nav flip rule): built, their address kept.
  const FLIPPED: Record<string, string> = { 'orders.agreedPrices': '/agreed-prices', 'orders.prices': '/prices' }
  // owr-s3-2 replaced its two stubs with the pages (portal/customer/book); lead 68 flipped the rows and the area at owr-s3-3's land.
  const BUILT_SHOWN: Record<string, [string, string]> = {
    'customers.list': ['/customers', 'BookRoute page="customers"'],
    'customers.payments': ['/customers/payments', 'BookRoute page="payments"'],
  }

  // owr-s4-3: Orders › Agreed prices is BUILT — its route draws the page, never the stub (row id → the page it draws). Its row's
  // `built` flipped at owr-s4-2's land (one line, FLIPPED above). owr-s4-4: Orders › Prices is BUILT too and its row flips in the same PR
  // (FLIPPED above). Row id → [address, the page it draws, its builder].
  const BUILT_HERE: Record<string, [string, string, string]> = {
    'orders.agreedPrices': ['/agreed-prices', '<PortalAgreedPricesPage />', 'owr-s4-3'],
    'orders.prices': ['/prices', '<PortalPricesPage />', 'owr-s4-4'],
  }

  it('owr-s4-2: the flipped rows are built, keep their address, and show to a buyer who sees prices — never to one who does not', () => {
    const rowsOf = (nav: AreaNav) => nav.areas.flatMap((area) => [area.id, ...(area.sections ?? []).flatMap((section) => section.items.map((item) => item.id))])
    const pages = PORTAL_AREAS.flatMap((area) => area.pages ?? [])
    for (const [id, href] of Object.entries(FLIPPED)) {
      expect([pages.find((entry) => entry.id === id)?.href, pages.find((entry) => entry.id === id)?.built], id).toEqual([href, true])
      expect(rowsOf(portalNavFor({ can: everything, kinds: ['CUSTOMER'], prices: true })), id).toContain(id)
      expect(rowsOf(portalNavFor({ can: everything, kinds: ['CUSTOMER'], prices: false })), id).not.toContain(id)
      expect(rowsOf(portalNavFor({ can: everything, kinds: ['CUSTOMER'] })), id).not.toContain(id)
    }
  })

  it('each declared row keeps built: false, and its route is a stub that shows NotBuiltYet and names its owner', () => {
    const pages = PORTAL_AREAS.flatMap((area) => area.pages ?? [])
    for (const [id, [href, owner]] of Object.entries(DECLARED)) {
      const page = pages.find((entry) => entry.id === id)!
      expect([page.href, page.built], id).toEqual([href, false])
      const file = readFileSync(stubOf(href), 'utf8')
      if (!(id in BUILT_HERE)) expect(file, id).toContain('<NotBuiltYet />')
      expect(file, id).toContain(owner)
    }
  })

  it('owr-s3-2 / s3-3: Your customers and Payments draw the book and are flipped (the area and both rows built)', () => {
    const pages = PORTAL_AREAS.flatMap((area) => area.pages ?? [])
    expect(PORTAL_AREAS.find((area) => area.id === 'customers')?.built).toBe(true)
    for (const [id, [href, route]] of Object.entries(BUILT_SHOWN)) {
      expect(pages.find((entry) => entry.id === id), id).toMatchObject({ href, built: true })
      const file = readFileSync(stubOf(href), 'utf8')
      expect(file, id).not.toContain('NotBuiltYet')
      expect(file, id).toContain(route)
      expect(file, id).toContain('owr-s3-2')
    }
  })

  it('owr-s4-3 / owr-s4-4: the pages built here draw their page and name their builder, never the NotBuiltYet stub (declared or flipped)', () => {
    for (const [id, [href, page, builder]] of Object.entries(BUILT_HERE)) {
      const file = readFileSync(stubOf(href), 'utf8')
      expect(file, id).toContain(page)
      expect(file, id).toContain(builder)
      expect(file, id).not.toContain('NotBuiltYet')
    }
  })

  it('the brand customer page (a record page, owr-s3-3) draws the book; no RECORD_PAGES line (the factory never links to the book)', () => {
    const file = readFileSync(stubOf('/customers/[customerId]'), 'utf8')
    expect(file).not.toContain('NotBuiltYet')
    expect(file).toContain('<BookRoute page="customer" customerId={customerId} />')
    expect(file).toContain('owr-s3-3')
    expect(RECORD_PAGES.some((page) => /brand/i.test(page.type))).toBe(false)
  })

  it('Your people is no new address: People › Your people is built already (R5 P17 re-faces it, owr-s1-7)', () => {
    expect(PORTAL_AREAS.find((area) => area.id === 'people')).toMatchObject({ href: '/people', built: true })
    expect(existsSync(stubOf('/people'))).toBe(true)
    expect(readFileSync(stubOf('/people'), 'utf8')).not.toContain('NotBuiltYet')
  })

  it('no partner sees a declared row today — the buyer with every permission and prices', () => {
    const rows = portalNavFor({ can: everything, kinds: ['CUSTOMER'], prices: true }).areas.flatMap((area) => [area.id, ...(area.sections ?? []).flatMap((section) => section.items.map((item) => item.id))])
    for (const id of Object.keys(DECLARED)) expect(rows, id).not.toContain(id)
    // owr-s3-3's flip: the brand's own book shows to a buyer who holds the book right (Payments: money, so with prices).
    for (const id of [...Object.keys(BUILT_SHOWN), 'customers']) expect(rows, id).toContain(id)
  })
})
// ── end owr- ──
