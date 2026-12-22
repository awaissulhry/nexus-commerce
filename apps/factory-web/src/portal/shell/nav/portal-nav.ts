import { Archive, Banknote, Box, Calculator, Factory, FileText, Home, IdCard, Package, Plus, RotateCcw, Shirt, ShoppingBag, Tag, Truck, UserCheck, UserRound, Users, Wallet, type LucideIcon } from 'lucide-react'
import { areaNavForPerson, findAreaNavPlace, type AreaNav, type AreaNavArea, type AreaNavItem, type AreaNavPlace, type AreaNavSection } from '@nexus/ui/patterns/shell/index'

/**
 * The Portal navigation (B-W2b-173; design portal.frame › rail, bottom-bar, band; the views' `portal` areas) — THE merge point
 * of every portal page: a step that builds a page sets its `built` here (and a record page its line in RECORD_PAGES), nothing
 * else. Addresses are the portal's own, without `/p/<party code>` (the frame adds it).
 *
 *   Customer       owb-po4 (order workflow plan § 5 "Customer portal", PORTAL_NAV; the office's rail + sub-sidebar):
 *                  Home · Orders (Orders, Prices*, Agreed prices*, New order, Production, Returns & claims) · Customers (Your
 *                  customers*, Payments*) · Products (Products = the Catalogue, Samples & tech packs) · People (Your people) ·
 *                  Documents · Account          (* not built yet: hidden; Prices, Agreed prices and Payments only with prices)
 *                  Nothing is lost (plan § 5 F): Production and Returns are rows under Orders, the Catalogue and Samples are
 *                  Products, Waiting for you is Home's card "What waits for you" (its page stays: `menu: false`).
 *   Supplier       Home · Orders & jobs (Purchase orders for a supplier, Jobs for a workshop) · Deliveries · Documents · Profile
 *   Subcontractor  Home · Jobs · Documents · Profile
 *   Guest          Home · Accounting (the accountant) · Audit room (an auditor)
 *
 * It FAILS CLOSED (the DS's `areaNavForPerson`, view `portal`): an area or page shows only to the partner kinds it names and
 * only with its permission, and only once it is BUILT — navigation never shows a door that leads nowhere. A money page shows
 * only to a person who sees prices (`money`; unknown = no). An area whose person keeps one page of several takes that page's
 * name and address ("Orders & jobs" is "Jobs" for a workshop). Labels are `portal` message keys (`translatePortalNav`).
 * owr-s1-19: no area carries a count (the design's rail and phone bar have none: owr-s1-7, owr-s1-17); a page row names the key of
 * its menu count (`badge`: Orders, shell/model.ts `menuCountOf`).
 */

export const PORTAL_KINDS = ['CUSTOMER', 'SUPPLIER', 'SUBCONTRACTOR', 'GUEST'] as const
export type PortalKind = (typeof PORTAL_KINDS)[number]
export const isPortalKind = (value: unknown): value is PortalKind => typeof value === 'string' && (PORTAL_KINDS as readonly string[]).includes(value)

/** Permissions a page names before the step that builds it declares them: nobody holds them, so the page stays hidden. */
// B-W2b-201 declared portal.accounting.view. owb-po4: Your customers + Payments (plan § 6: a later session) named theirs; owr-b-2
// declared it (portal.brandCustomers.view, factory-domain brand-book/permissions), so it left this list.
export const PORTAL_PENDING_PERMISSIONS: ReadonlySet<string> = new Set(['portal.quotes.view', 'portal.auditRoom.view'])

/** One page of the portal. */
export interface PortalPageDef {
  id: string
  /** A `portal` message key. */
  label: string
  /** The page's address in the portal (`/orders`). */
  href: string
  permission: string
  kinds?: readonly PortalKind[]
  /** The page exists on main: until then it is hidden (the step that builds it sets this). */
  built: boolean
  /**
   * F-CP-152: a page that opens with any of these permissions (its `permission` is the first of them): New order opens for who
   * keeps drafts (portal.orderDrafts.edit: the brand's Buyer and Designer) and for who may order (portal.orderRequests.manage).
   */
  anyOf?: readonly string[]
  /**
   * owb-po4.1 (plan § 5 F): false — the menu draws no row for it; a card or a link opens it (Waiting for you is Home's card
   * "What waits for you"). The page stays built for its links, and its address still lights its area.
   */
  menu?: false
  /** owb-po4.1: a money page (the price grain): only a person who sees prices keeps the row. */
  money?: true
  /** owr-s1-7 (P1): the key of the row's menu count (`menuCounts`, shell/model.ts `menuCountOf`: `orders`; `prices` when S4 names it). */
  badge?: string
  /** owb-po4.2: on a phone, a tab of the bottom bar (New order: plan § 5 "Home · Orders · New order · Account"). */
  phone?: 'tab' | 'more'
  icon?: LucideIcon
  /** owb-po4.1: the second key of its `g` chord, kept when the page moved inside an area (`g p` Production). */
  key?: string
}

/** One area of the portal: a rail row, a bottom-bar slot, and — with two or more pages — the area's sub-sidebar. */
export interface PortalAreaDef {
  id: string
  label: string
  href: string
  icon: LucideIcon
  permission: string
  kinds: readonly PortalKind[]
  /** On a phone: a tab of the bottom bar, or a row under More. */
  phone: 'tab' | 'more'
  /** The second key of its `g` chord (`g o` Orders). */
  key?: string
  built: boolean
  /** Shown only where the company switched it on (`access.packages`): packages. */
  needs?: 'packages'
  /** Two or more pages: the area's sub-sidebar (the band's toggle); each page's own permission and kinds. */
  pages?: readonly PortalPageDef[]
}

const ALL: readonly PortalKind[] = PORTAL_KINDS
const SUPPLIERS: readonly PortalKind[] = ['SUPPLIER', 'SUBCONTRACTOR']

export const PORTAL_AREAS: readonly PortalAreaDef[] = [
  // B-W2b-173: Home is the frame's own page until the Home steps (B-W2b-187 customer, B-W2b-179 supplier) draw theirs.
  {
    id: 'home',
    label: 'nav.home',
    href: '/',
    icon: Home,
    permission: 'portal.home.view',
    kinds: ALL,
    phone: 'tab',
    key: 'h',
    built: true,
    pages: [
      { id: 'home.overview', label: 'nav.home', href: '/', permission: 'portal.home.view', built: true },
      // F-PR-14 built /waiting (`app/(portal)/p/[party]/waiting`). owb-po4.1 (plan § 5 F): Waiting for you is Home's card now
      // ("What waits for you" → its page); the menu draws no row for it, its page and every link to it stay.
      // gh-c (glitch hunt C12, lead 43's pick A): a supplier's and a workshop's approvals are answered there too (Home stays lit).
      { id: 'home.waiting', label: 'nav.waiting', href: '/waiting', permission: 'portal.approvals.view', kinds: ['CUSTOMER', 'SUPPLIER', 'SUBCONTRACTOR'], menu: false, built: true /* F-PR-14 */ },
    ],
  },
  {
    id: 'orders',
    label: 'nav.orders',
    href: '/orders',
    icon: ShoppingBag,
    // F-CP-152 (customer page plan C5, 12 §2 Doors): the area is any of its pages — the brand's Designer keeps New order only
    // (its start lists the drafts); the orders list keeps portal.salesOrders.view.
    permission: 'portal.home.view',
    kinds: ['CUSTOMER'],
    phone: 'tab',
    key: 'o',
    built: true,
    pages: [
      // B-W2b-191: the customer's Orders & tracking (SCR-184). owb-po4.1: the design's one name, "Orders".
      // owb-po-lm6 (design: the sub-sidebar's rows carry their counts) · owr-s1-7 (P1): the Orders row counts the orders (`menuCounts`).
      { id: 'orders.list', label: 'nav.orders', href: '/orders', permission: 'portal.salesOrders.view', badge: 'orders', built: true },
      // owb-po4.1 (plan § 5d, § 6): Prices and Agreed prices are a later session's pages; money only. owr-b-2: their route stubs
      // (`/prices`, `/agreed-prices`) are placed; owr-s4-4 and owr-s4-3 build the pages, lead 68 flips `built` at their land.
      // owr-s4-4 built it and flipped `built` in the same PR (lead 68's nav flip rule, 2026-11-30).
      // owr-s2-42 item 9 (S1's yes 2026-12-01 23:03, build/scratch/owr-s2/owr-s2-42-NAV-OK): the design's `bank` icon = lucide Banknote.
      // owr-s4-f3 (PRODUCTS row 12; prototype ui.js:145, :161): + its red count of the lines not equal (shell/model.ts menuCountOf `prices`).
      { id: 'orders.prices', label: 'nav.prices', href: '/prices', icon: Banknote, permission: 'portal.salesOrders.view', money: true, badge: 'prices', built: true },
      // owr-s4-3 built it; `built` flipped at owr-s4-2's land (lead 68's nav flip, 2026-11-30).
      { id: 'orders.agreedPrices', label: 'nav.agreedPrices', href: '/agreed-prices', icon: Tag, permission: 'portal.salesOrders.view', money: true, built: true },
      // B-W2b-194: New order & reorder (SCR-185). F-CP-152: the draft order's start for who keeps drafts, the request like an
      // e-mail for who may order. owb-po4.2: a tab of the phone's bottom bar.
      { id: 'orders.new', label: 'nav.newOrder', href: '/orders/new', icon: Plus, permission: 'portal.orderDrafts.edit', anyOf: ['portal.orderDrafts.edit', 'portal.orderRequests.manage'], phone: 'tab', built: true },
      // The orders in production are the Orders page's look "Where it is": no row of its own; its address and its key `g p` open it there.
      { id: 'production', label: 'nav.production', href: '/production', icon: Factory, permission: 'portal.production.view', key: 'p', menu: false, built: true },
      // B-W2b-197: Returns & claims (SCR-187) — owb-po4.1: a row under Orders (and "Report a complaint or a return…" on the
      // order's Shipments, owb-po6). Its id stays (owr-s1-19: no count).
      { id: 'returns', label: 'nav.returns', href: '/returns', icon: RotateCcw, permission: 'portal.returns.view', built: true },
    ],
  },
  // Packages: everything that travels to this customer, its ready pieces first. Only where the company switched it on.
  { id: 'packages', label: 'nav.packages', href: '/packages', icon: Box, permission: 'portal.salesOrders.view', kinds: ['CUSTOMER'], phone: 'tab', key: 'k', built: true, needs: 'packages' },
  // owb-po4.1 (plan § 6, R31 a): Your customers and Payments are a later session's: the area is hidden while both rows are.
  // owr-b-2: their route stubs (`/customers`, `/customers/payments`, and the record `/customers/[customerId]`) are placed and
  // portal.brandCustomers.view is declared; owr-s3-2 / owr-s3-3 built the pages and lead 68 flipped `built` at owr-s3-3's land.
  {
    id: 'customers',
    label: 'nav.customers',
    href: '/customers',
    icon: Users,
    permission: 'portal.home.view',
    kinds: ['CUSTOMER'],
    phone: 'more',
    built: true,
    pages: [
      { id: 'customers.list', label: 'nav.yourCustomers', href: '/customers', icon: Users, permission: 'portal.brandCustomers.view', built: true },
      { id: 'customers.payments', label: 'nav.payments', href: '/customers/payments', icon: Wallet, permission: 'portal.brandCustomers.view', money: true, built: true },
    ],
  },
  // owb-po4.1 (plan § 5 F): Products = the Catalogue, Samples & tech packs its second page (S4 builds those pages; this file
  // only names their rows). Quotes & requests waits for its step. Approvals are answered on Samples.
  {
    id: 'products',
    label: 'nav.products',
    href: '/catalogue',
    icon: Shirt,
    // The area is any of its pages: each page keeps its own permission.
    permission: 'portal.home.view',
    kinds: ['CUSTOMER'],
    phone: 'more',
    built: true,
    pages: [
      // B-W2b-194: the Catalogue (SCR-226) — the design's "Products".
      { id: 'products.catalogue', label: 'nav.products', href: '/catalogue', permission: 'portal.catalogue.view', built: true },
      // B-W2b-262: the brand's Samples & tech packs (SCR-225): what waits for its decision, its styles, its rounds.
      { id: 'products.samples', label: 'nav.samples', href: '/samples', permission: 'portal.samples.view', built: true },
      { id: 'products.quotes', label: 'nav.quotes', href: '/quotes', permission: 'portal.quotes.view', built: false },
    ],
  },
  // owb-po4.3: People › Your people — the customer's own people (today's team cards), its own page.
  { id: 'people', label: 'nav.people', href: '/people', icon: UserCheck, permission: 'portal.colleagues.view', kinds: ['CUSTOMER'], phone: 'more', built: true },
  // B-W2b-195: the customer's Documents (SCR-186). owb-po4.2: under More on a phone (the design's four tabs).
  { id: 'documents', label: 'nav.documents', href: '/documents', icon: FileText, permission: 'portal.customerDocuments.view', kinds: ['CUSTOMER'], phone: 'more', key: 'd', built: true },
  // B-W2b-196: the customer's Account (SCR-188). owb-po4.2: a tab on a phone (Home · Orders · New order · Account).
  { id: 'account', label: 'nav.account', href: '/account', icon: UserRound, permission: 'portal.colleagues.view', kinds: ['CUSTOMER'], phone: 'tab', built: true },
  {
    id: 'work',
    label: 'nav.ordersJobs',
    href: '/orders',
    icon: Package,
    permission: 'portal.home.view',
    kinds: SUPPLIERS,
    phone: 'tab',
    key: 'o',
    built: false,
    pages: [
      // B-W2b-179: the supplier's purchase orders.
      { id: 'work.orders', label: 'nav.purchaseOrders', href: '/orders', permission: 'portal.purchaseOrders.view', kinds: ['SUPPLIER'], built: true },
      // B-W2b-181: a workshop's Jobs (SCR-192, SCR-193).
      { id: 'work.jobs', label: 'nav.jobs', href: '/jobs', permission: 'portal.jobs.view', kinds: ['SUBCONTRACTOR'], built: true },
    ],
  },
  // B-W2b-186: the supplier's Ship notices (SCR-227).
  { id: 'deliveries', label: 'nav.deliveries', href: '/deliveries', icon: Truck, permission: 'portal.shipNotices.view', kinds: ['SUPPLIER'], phone: 'tab', built: true },
  // B-W2b-193: a supplier's and a workshop's Documents (SCR-190) and Profile (SCR-191).
  { id: 'supplier-documents', label: 'nav.documents', href: '/documents', icon: FileText, permission: 'portal.supplierDocuments.view', kinds: SUPPLIERS, phone: 'tab', key: 'd', built: true },
  { id: 'profile', label: 'nav.profile', href: '/profile', icon: IdCard, permission: 'portal.supplierProfile.view', kinds: SUPPLIERS, phone: 'more', built: true },
  // B-W2b-201: the accountant's room (SCR-268).
  { id: 'accounting', label: 'nav.accounting', href: '/accounting', icon: Calculator, permission: 'portal.accounting.view', kinds: ['GUEST'], phone: 'tab', key: 'd', built: true },
  { id: 'audit-room', label: 'nav.auditRoom', href: '/audit-room', icon: Archive, permission: 'portal.auditRoom.view', kinds: ['GUEST'], phone: 'tab', built: false },
]

/**
 * Where a record opens in the portal, by the partner kind that reads it and the record's type (the API's links are
 * `/open/<type>/<id>`). A step that builds a record page sets its `built`; until then the frame's generic page opens (B-TH-274:
 * the record's summary and its conversation as the main column — every record has its conversation, COL-059).
 * B-TH-273: a built record page has NO Messages tab: it docks the record's conversation in the portal record frame
 * (shell/record/PortalRecordFrame), and an old `?tab=messages` address opens its first tab with the conversation shown.
 */
export interface PortalRecordPage {
  kinds: readonly PortalKind[]
  type: string
  href: (id: string) => string
  built: boolean
}

export const RECORD_PAGES: readonly PortalRecordPage[] = [
  // B-W2b-191: the customer's order (Overview first; pp-w1).
  { kinds: ['CUSTOMER'], type: 'SalesOrder', href: (id) => `/orders/${id}`, built: true },
  // B-TH-222: the customer's request (its true state and its thread; SCR-185-request).
  // FR-10 (fix round 2026-12-21, R2 #3): `?k=email` — the API's links (notifications, tasks, mails via /open/Inquiry/<id>) name an
  // e-mail request, so the route reads only it, never the draft read first (portal/customer/requests/model.ts EMAIL_KIND).
  { kinds: ['CUSTOMER'], type: 'Inquiry', href: (id) => `/orders/requests/${id}?k=email`, built: true },
  { kinds: ['CUSTOMER'], type: 'Quote', href: (id) => `/quotes/${id}`, built: false },
  // B-W2b-179: the supplier's purchase order (its Lines tab first).
  { kinds: ['SUPPLIER'], type: 'PurchaseOrder', href: (id) => `/orders/${id}`, built: true },
  // B-W2b-181: a workshop's job opens its own page.
  { kinds: ['SUBCONTRACTOR'], type: 'SubcontractOrder', href: (id) => `/jobs/${id}`, built: true },
  // A package of the customer: a notice, a mail and Home open it here.
  { kinds: ['CUSTOMER'], type: 'Package', href: (id) => `/packages/${encodeURIComponent(id)}`, built: true },
  // B-W2b-186: a supplier's ship notice.
  { kinds: ['SUPPLIER'], type: 'ShipNotice', href: (id) => `/deliveries/${id}`, built: true },
  // B-W2b-197: a customer's return and complaint open their own pages (Status first).
  { kinds: ['CUSTOMER'], type: 'ReturnAuthorisation', href: (id) => `/returns/${id}`, built: true },
  { kinds: ['CUSTOMER'], type: 'Complaint', href: (id) => `/returns/complaints/${id}`, built: true },
  // B-W2b-342: a customer's repair or alteration opens its own page (Status first; SCR-358).
  { kinds: ['CUSTOMER'], type: 'RepairOrder', href: (id) => `/returns/repairs/${id}`, built: true },
  // B-W2b-196: our check of a delivery address (F15's notification) opens the Account's Delivery addresses on that row.
  { kinds: ['CUSTOMER'], type: 'PartyAddress', href: (id) => `/account?address=${encodeURIComponent(id)}#addresses`, built: true },
  // B-W2b-195: an invoice (a "Pay invoice" request, a notification) opens Documents on it: its Pay pop-up, or why not.
  { kinds: ['CUSTOMER'], type: 'Invoice', href: (id) => `/documents?invoice=${encodeURIComponent(id)}`, built: true },
  // gh-c (glitch hunt C12, BASE's page sweep): an approval we ask (a task row, the bell, every mail) opens Waiting for you with its
  // answer window — a brand's, and (lead 43's pick A) a supplier's or a workshop's; a declaration we ask a supplier or a workshop
  // for opens its Documents on "We ask for", where its Upload answers it. Before, both read "Record not found".
  { kinds: ['CUSTOMER', 'SUPPLIER', 'SUBCONTRACTOR'], type: 'ApprovalRequest', href: (id) => `/waiting?decide=${encodeURIComponent(id)}`, built: true },
  { kinds: ['SUPPLIER', 'SUBCONTRACTOR'], type: 'SupplierDeclarationRequest', href: () => '/documents#requested', built: true },
  // ---- B-TH-253 (threads plan TH-5, PROJ.portal): a project the person was ADDED to opens its own page (the generic record page
  // grown: the summary and the thread as the main column) — the same page for a customer, a supplier and a workshop; a person
  // who is not a member reads "not found" there (the API's check).
  { kinds: ['CUSTOMER', 'SUPPLIER', 'SUBCONTRACTOR'], type: 'Project', href: (id) => `/projects/${encodeURIComponent(id)}`, built: true },
  // ---- end B-TH-253
]

// B-TH-220: whether a page is built (an area without pages, or one page of an area): its links may lead there.
export const pageBuilt = (id: string, areas: readonly PortalAreaDef[] = PORTAL_AREAS): boolean => areas.some((area) => (area.id === id && area.built) || (area.pages ?? []).some((page) => page.id === id && page.built))

/** Who is looking: their permissions and partner kind(s) (a preview: every kind of the party). */
export interface PortalAccess {
  can: (permission: string) => boolean
  kinds: readonly PortalKind[]
  /** Every page as if built (the design review: the frame as it will be). Default: only built pages. */
  everyPage?: boolean
  /** owb-po4.1: the person sees prices (their role's price grain). Unknown or false: no money page (fails closed). */
  prices?: boolean
  /** The company shows packages to its customers. Unknown or false: no Packages (fails closed). */
  packages?: boolean
}

const toArea = (def: PortalAreaDef): AreaNavArea => {
  const pages = def.pages ?? []
  const items: AreaNavItem[] = pages.map((page) => ({
    id: page.id,
    label: page.label,
    href: page.href,
    permission: page.permission,
    ...(page.kinds ? { kinds: page.kinds } : {}),
    // owb-po4.2: a row's own icon (the sub-sidebar, the phone), its phone mark; owr-s1-7: the key of its menu count.
    ...(page.icon ? { icon: page.icon } : {}),
    ...(page.phone ? { phone: page.phone } : {}),
    ...(page.badge ? { badge: page.badge } : {}),
    exact: page.href === def.href && pages.some((other) => other !== page && other.href.startsWith(`${page.href}/`)),
  }))
  const sections: AreaNavSection[] = items.length > 0 ? [{ id: `${def.id}.pages`, label: def.label, hideLabel: true, noCrumb: true, items }] : []
  return { id: def.id, label: def.label, href: def.href, icon: def.icon, permission: def.permission, kinds: def.kinds, phone: def.phone, ...(sections.length > 0 ? { sections } : {}) }
}

/** An area left with one page of several takes that page's name and address and has no sub-sidebar. */
const collapse = (area: AreaNavArea): AreaNavArea => {
  const items = area.sections?.flatMap((section) => section.items) ?? []
  if (items.length !== 1) return area
  const { sections: _sections, ...rest } = area
  return { ...rest, label: items[0].label, href: items[0].href }
}

/** B-W2b-262: an area whose own address is a page the person does not keep (not built, or not theirs) opens its first page. */
const firstPage = (area: AreaNavArea): AreaNavArea => {
  const items = area.sections?.flatMap((section) => section.items) ?? []
  return items.length === 0 || items.some((item) => item.href === area.href) ? area : { ...area, href: items[0].href }
}

/** The navigation this person may open, in rail order (fails closed; unbuilt pages hidden unless `everyPage`). */
export function portalNavFor(access: PortalAccess, defs: readonly PortalAreaDef[] = PORTAL_AREAS): AreaNav {
  // F-CP-152: a page that opens with any of several permissions asks the one the person holds (else its own: fails closed).
  const held = (page: PortalPageDef): PortalPageDef => (page.anyOf ? { ...page, permission: page.anyOf.find((name) => access.can(name)) ?? page.permission } : page)
  // owb-po4.1: a page a card opens has no row; a money page only for a person who sees prices (even in the design review).
  const inMenu = (page: PortalPageDef): boolean => page.menu !== false && (!page.money || access.prices === true)
  const built = defs.flatMap((def): PortalAreaDef[] => {
    if (def.needs === 'packages' && access.packages !== true) return []
    const pages = def.pages?.filter((page) => inMenu(page) && (access.everyPage || page.built)).map(held)
    if (def.pages) return pages && pages.length > 0 ? [{ ...def, pages }] : []
    return access.everyPage || def.built ? [def] : []
  })
  const nav: AreaNav = { view: 'portal', areas: built.map(toArea) }
  // A preview reads as every kind of its party: the union of each kind's areas, the first of an address kept.
  const ids = new Set<string>()
  const hrefs = new Set<string>()
  const areas = access.kinds.flatMap((kind) => areaNavForPerson(nav, { can: access.can, kind }).areas.map((area) => firstPage(collapse(area))))
  return {
    view: 'portal',
    areas: areas.filter((area) => {
      if (ids.has(area.id) || hrefs.has(area.href)) return false
      ids.add(area.id)
      hrefs.add(area.href)
      return true
    }),
  }
}

/** The labels drawn by `t`; ids, addresses, icons and count keys stay. */
export function translatePortalNav(nav: AreaNav, t: (key: string) => string): AreaNav {
  const row = (item: AreaNavItem): AreaNavItem => ({ ...item, label: t(item.label) })
  return { ...nav, areas: nav.areas.map((area) => ({ ...area, label: t(area.label), ...(area.sections ? { sections: area.sections.map((section) => ({ ...section, label: t(section.label), items: section.items.map(row) })) } : {}) })) }
}

/** Where a portal address is; `card`: a page with no menu row (owb-po4.1), placed in its area so the rail and the bar still light it. */
export type PortalPlace = AreaNavPlace & { card?: true }

/**
 * Where a portal address is: the area (rail row, bottom-bar slot) and the row of its sub-sidebar. owb-po4.1: an address no row
 * owns that is a card's page (`menu: false`, Waiting for you) is placed in its area — Home stays lit on /waiting.
 */
export function portalPlace(nav: AreaNav, path: string, defs: readonly PortalAreaDef[] = PORTAL_AREAS): PortalPlace | null {
  const place = findAreaNavPlace(nav, path)
  if (place) return place
  const clean = path.split(/[?#]/)[0]!.replace(/\/+$/, '') || '/'
  const owner = defs.find((def) => (def.pages ?? []).some((page) => page.menu === false && page.built && (clean === page.href || clean.startsWith(`${page.href}/`))))
  const area = owner ? nav.areas.find((entry) => entry.id === owner.id) : undefined
  return area ? { area, card: true } : null
}

/**
 * The `g` chords of the person's areas (`g h` Home, `g o` Orders or Jobs, `g d` Documents): key → address. owb-po4.1: + a page
 * that moved inside an area keeps its key, after the areas' own. A page with no row keeps its key too (`g p`: where the pieces are) for a
 * person who may open it (`can`).
 */
export function portalChords(nav: AreaNav, can: (permission: string) => boolean = () => false, defs: readonly PortalAreaDef[] = PORTAL_AREAS): Record<string, string> {
  const keyOf = new Map<string, string | undefined>(defs.flatMap((def) => [[def.id, def.key] as const, ...(def.pages ?? []).map((page) => [page.id, page.key] as const)]))
  const chords: Record<string, string> = {}
  for (const area of nav.areas) {
    const key = keyOf.get(area.id)
    if (key && !chords[key]) chords[key] = area.href
  }
  for (const area of nav.areas) {
    for (const item of area.sections?.flatMap((section) => section.items) ?? []) {
      const key = keyOf.get(item.id)
      if (key && !chords[key]) chords[key] = item.href
    }
    for (const page of defs.find((def) => def.id === area.id)?.pages ?? []) if (page.menu === false && page.built && page.key && !chords[page.key] && can(page.permission)) chords[page.key] = page.href
  }
  return chords
}

/** owb-po4.1: the label of the area or row a chord opens (the shortcuts list names it: "Go to Production"). */
export function portalChordLabel(nav: AreaNav, href: string, defs: readonly PortalAreaDef[] = PORTAL_AREAS): string | null {
  for (const area of nav.areas) {
    const item = area.sections?.flatMap((section) => section.items).find((row) => row.href === href)
    if (item) return item.label
    if (area.href === href) return area.label
  }
  return defs.flatMap((def) => def.pages ?? []).find((page) => page.menu === false && page.href === href)?.label ?? null
}

/** Where a record opens for this person: its own page once built, else null (the frame's record page). */
export function recordPageOf(kinds: readonly PortalKind[], type: string, id: string, pages: readonly PortalRecordPage[] = RECORD_PAGES): string | null {
  const page = pages.find((entry) => entry.built && entry.type === type && entry.kinds.some((kind) => kinds.includes(kind)))
  return page ? page.href(id) : null
}

/** Every permission the manifest names (the test checks each is declared, or pending). */
export function portalNavPermissions(defs: readonly PortalAreaDef[] = PORTAL_AREAS): string[] {
  return [...new Set(defs.flatMap((def) => [def.permission, ...(def.pages ?? []).flatMap((page) => [page.permission, ...(page.anyOf ?? [])])]))]
}

/** Every label key the manifest uses. */
export function portalNavLabelKeys(defs: readonly PortalAreaDef[] = PORTAL_AREAS): string[] {
  return [...new Set(defs.flatMap((def) => [def.label, ...(def.pages ?? []).map((page) => page.label)]))]
}

/** A place that leaves the phone's bar: its words, its address and its icon (a row of the person menu on a phone). */
export interface PhonePlace {
  readonly id: string
  readonly label: string
  readonly href: string
  readonly icon: LucideIcon | undefined
}

/**
 * owb-po-lm5 (LOOK MATCH, design `bottomBar('portal', [Home, Orders, New order, Account])`): the phone's bar holds its tabs and NO More.
 * Every place that was under More (an area not marked `tab` — Products, People, Documents — and a page marked `more`) leaves the bar and
 * becomes a row of the person menu on a phone (`moved`), so nothing is lost. Pure; the nav is the person's (already filtered).
 */
export function phoneBarOf(nav: AreaNav): { readonly bar: AreaNav; readonly moved: readonly PhonePlace[] } {
  const moved: PhonePlace[] = []
  const areas = nav.areas.flatMap((area): AreaNavArea[] => {
    if (area.phone !== 'tab') {
      moved.push({ id: area.id, label: area.label, href: area.href, icon: area.icon })
      return []
    }
    if (!area.sections) return [area]
    const sections = area.sections.map((section) => ({
      ...section,
      items: section.items.filter((item) => {
        if (item.phone !== 'more') return true
        moved.push({ id: item.id, label: item.label, href: item.href, icon: item.icon })
        return false
      }),
    }))
    return [{ ...area, sections }]
  })
  return { bar: { ...nav, areas }, moved }
}
