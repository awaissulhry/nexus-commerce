import { areaNavForPerson, findAreaNavPlace, type AreaNav, type AreaNavArea, type AreaNavItem, type AreaNavSection } from '@nexus/ui/patterns/shell/index'
// owr-b-9 (O13): the designer's own rights decide which areas leave her rail.
import { templateOf } from '@nexus/factory-domain/auth/roles/templates'

/**
 * The Office navigation (A2 §1.1, PLT-160): ONE declaration per area, `src/areas/<area>/nav.ts`, exporting
 * `officeArea = { order, area }` (the design system's `AreaNavArea`). This file finds them by itself (no central list
 * to edit), orders them by `order` (the approved tree's area order — owr-b-2, the Owner's pick E: the 13 areas kept, the order
 * workflow design's first in its order and words; owr-b-9 (O13, O14; the Owner 2026-11-30 "follow the design"): + its Design and
 * Shipping areas — Today (the Home area), Sales, Products, Production, Design (the Design desk; the designer and the Owner; N21,
 * 2026-12-17: under Production), Finance, People, Shipping (Ready to ship, Our warehouses); then Warehouse (the stock pages), Planning, Purchasing, Quality, Compliance,
 * Plant, Admin), and gives the shell:
 *  - `officeNavFor(can)` — only what this person may open (`areaNavForPerson`: a row with a permission they lack is
 *    gone, a section or area left empty goes with it; a row without a permission is shown to everyone in the office);
 *  - `translateNav(nav, t)` — labels are message keys (`shell:nav.admin.users`), drawn in the person's language;
 *  - `officeCrumbs(nav, path)` — where a page sits: area › row (› row under a row).
 * The same manifest drives the rail, the area's sub-sidebar (its pages button), the crumbs, the phone bottom bar and the
 * palette's pages.
 */

export interface OfficeAreaNav {
  /** The area's place in the main sidebar, top to bottom: the approved tree's area `order` (Today 0 on top, Design 4 under Production, Admin 14 at the foot). */
  order: number
  area: AreaNavArea
  /**
   * B-W2b-73: by row id, the other permissions that open the same page, beside the row's one `permission` (the DS row holds
   * one string). The page shows what each of them reads; holding the row gives no right.
   */
  alsoOpens?: Readonly<Record<string, readonly string[]>>
  /**
   * owr-b-2 (plan.md § 3 D11 line 7): by row id, the other permissions a row ALSO needs beside its one `permission` (the DS row
   * holds one string): the row shows only to whoever holds every one of them. The office Finance price pages: pricelists.view AND
   * the price grain (`money.price`) — Sales holds the first without the second and sees no row. It gives no right either.
   */
  alsoNeeds?: Readonly<Record<string, readonly string[]>>
}

/**
 * Permissions a W0 row names before the step that builds its page declares them (factory-domain's catalogue). Nobody
 * holds them yet, so their rows are hidden for everyone; the office-nav test fails on any OTHER undeclared name (a typo).
 */
export const PENDING_PERMISSIONS: ReadonlySet<string> = new Set([])

const MODULES = import.meta.glob('./*/nav.ts', { base: '../../areas', eager: true, import: 'officeArea' }) as Record<string, OfficeAreaNav | undefined>

/** Every area's declaration, in sidebar order. */
export function officeAreaDeclarations(modules: Readonly<Record<string, OfficeAreaNav | undefined>> = MODULES): OfficeAreaNav[] {
  return Object.entries(modules)
    .flatMap(([path, declaration]) => {
      if (!declaration?.area) throw new Error(`${path}: an area nav file exports \`officeArea\` ({ order, area })`)
      return [declaration]
    })
    .sort((a, b) => a.order - b.order || a.area.id.localeCompare(b.area.id))
}

/** B-W2b-73: `alsoOpens` of every area, by row id. */
export const ALSO_OPENS: Readonly<Record<string, readonly string[]>> = Object.freeze(Object.assign({}, ...officeAreaDeclarations().map((declaration) => declaration.alsoOpens ?? {})))

/** owr-b-2: `alsoNeeds` of every area, by row id. */
export const ALSO_NEEDS: Readonly<Record<string, readonly string[]>> = Object.freeze(Object.assign({}, ...officeAreaDeclarations().map((declaration) => declaration.alsoNeeds ?? {})))

/** owr-b-2: a row whose other needed permissions this person lacks goes (with its children); the DS's filter drops what is left empty. */
function withAlsoNeeds(nav: AreaNav, can: (permission: string) => boolean): AreaNav {
  const keeps = (item: AreaNavItem): boolean => (ALSO_NEEDS[item.id] ?? []).every(can)
  const row = (item: AreaNavItem): AreaNavItem => (item.children ? { ...item, children: item.children.filter(keeps).map(row) } : item)
  return { ...nav, areas: nav.areas.map((area) => (area.sections ? { ...area, sections: area.sections.map((section) => ({ ...section, items: section.items.filter(keeps).map(row) })) } : area)) }
}

/** A row this person opens by one of its other permissions loses its one `permission`, so the DS's filter keeps it. */
function withAlsoOpens(nav: AreaNav, can: (permission: string) => boolean): AreaNav {
  const row = (item: AreaNavItem): AreaNavItem => {
    const opens = ALSO_OPENS[item.id]?.some(can)
    const { permission, ...open } = item
    const kept = opens && permission ? open : item
    return kept.children ? { ...kept, children: kept.children.map(row) } : kept
  }
  return { ...nav, areas: nav.areas.map((area) => (area.sections ? { ...area, sections: area.sections.map((section) => ({ ...section, items: section.items.map(row) })) } : area)) }
}

/**
 * owb-of-lm15 (LOOK MATCH, prototype office.js officeApp; lead 88 YES 2026-11-28 18:30): the office Factory designer — orders.view.own
 * without orders.view — has the prototype's menu: the Design desk is her start (no Today), no Sales › Orders list (her order pages open
 * from the desk and its links: the read walls them, not the menu). Every other person's menu stays the same.
 * owr-b-9 (O13; the Owner, 2026-11-30: "follow the design"; prototype ui.js `OFFICE_NAV`, Dina): her rail is the design's — Design and
 * Products, nothing else. Every other area she opens with the designer's own rights leaves her rail (Today, Sales › Customers,
 * Production's calls…); the pages stay hers by address and by their links (no right changes). Her Approvals and My tasks are rows of
 * the person menu (`personMenuPages`), her Notifications the bell. An area that a right given to her BEYOND the designer's opens (an
 * extra right such as "Allow production", a tenant's own wider copy of the role) keeps its door, as lm15 kept Purchasing for a
 * designer who holds purchasing.view.
 */
export const isOfficeDesigner = (can: (permission: string) => boolean): boolean => can('orders.view.own') && !can('orders.view')
/** owr-b-9: the designer's rail — the design's two areas. */
export const DESIGNER_AREAS: ReadonlySet<string> = new Set(['design', 'products'])
/** The rows the designer's menu leaves out, in an area she keeps (Sales › Orders goes with its alsoOpens, gone from areas/sales/nav.ts). */
export const DESIGNER_HIDDEN_ROWS: ReadonlySet<string> = new Set(['home-today'])
/** owr-b-9: the designer's own rights (the role template): an area opened only by these leaves her rail. */
const DESIGNER_OWN_RIGHTS: ReadonlySet<string> = new Set<string>(templateOf('designer')?.permissions ?? [])

/** `keepAreas` (owr-b-9, `officePlacesFor`): leave her areas in — where her pages sit — and drop only the hidden rows. */
function forDesigner(nav: AreaNav, can: (permission: string) => boolean, keepAreas = false): AreaNav {
  if (!isOfficeDesigner(can)) return nav
  const beyond = (permission: string): boolean => !DESIGNER_OWN_RIGHTS.has(permission) && can(permission)
  const opensBeyond = (item: AreaNavItem): boolean => (item.permission !== undefined && beyond(item.permission)) || (ALSO_OPENS[item.id] ?? []).some(beyond) || (item.children ?? []).some(opensBeyond)
  const kept = keepAreas ? nav.areas : nav.areas.filter((area) => DESIGNER_AREAS.has(area.id) || (area.sections ?? []).some((section) => section.items.some(opensBeyond)))
  // N21 (the Owner, 2026-12-17): Design sits under Production in the office menu, but the designer's own menu keeps Design first,
  // so the designer still starts on the Design desk (`firstOfficePage` takes the first area when there is no Today).
  const areas = keepAreas ? kept : [...kept.filter((area) => area.id === 'design'), ...kept.filter((area) => area.id !== 'design')]
  return { ...nav, areas: areas.map((area) => (area.sections ? { ...area, sections: area.sections.map((section) => ({ ...section, items: section.items.filter((item) => !DESIGNER_HIDDEN_ROWS.has(item.id)) })) } : area)) }
}

/**
 * owr-b-9 (O13): the person menu's page rows — Today's Approvals and My tasks, for a person who may open them while their rail holds
 * no row for them (the Factory designer: her rail is Design + Products). Notifications is the bell's (the top bar's bell opens it for
 * whoever holds home.view). Everyone whose rail holds Today's rows gets none: one path to each page.
 */
export const PERSON_MENU_ROWS: readonly string[] = Object.freeze(['home-approvals', 'home-tasks'])

/** owr-b-9: the person-menu page rows for this person (`nav` = their navigation, `officeNavFor`); labels are message keys. */
export function personMenuPages(can: (permission: string) => boolean, nav: AreaNav, all: AreaNav = OFFICE_NAV): AreaNavItem[] {
  const shown = new Set(nav.areas.flatMap((area) => (area.sections ?? []).flatMap((section) => section.items.map((item) => item.id))))
  const rows = all.areas.flatMap((area) => (area.sections ?? []).flatMap((section) => section.items))
  return PERSON_MENU_ROWS.flatMap((id) => {
    const row = rows.find((item) => item.id === id)
    return row && !shown.has(id) && (!row.permission || can(row.permission)) ? [row] : []
  })
}

/** The Office navigation this person may open. */
export function officeNavFor(can: (permission: string) => boolean, nav: AreaNav = OFFICE_NAV): AreaNav {
  return areaNavForPerson(withAlsoOpens(withAlsoNeeds(forDesigner(nav, can), can), can), { can })
}

/**
 * owr-b-9 (O13): where this person's pages SIT — the shell's head (the page's title), crumbs and pages button — as opposed to what their
 * rail shows (`officeNavFor`). The same for everyone but the Factory designer: her rail is Design + Products, yet a page she reaches
 * from the person menu, the bell or a link (Approvals, My tasks, Notifications, an order from the desk) keeps its own head and place
 * (Today › Approvals …), never a bare page. Null when it is the rail's navigation (the shell then uses that one).
 */
export function officePlacesFor(can: (permission: string) => boolean, nav: AreaNav = OFFICE_NAV): AreaNav | null {
  if (!isOfficeDesigner(can)) return null
  return areaNavForPerson(withAlsoOpens(withAlsoNeeds(forDesigner(nav, can, true), can), can), { can })
}

/** The manifest with every label (and screen-reader name) drawn by `t`. Ids, addresses and icons stay. */
export function translateNav(nav: AreaNav, t: (key: string) => string): AreaNav {
  const row = (item: AreaNavItem): AreaNavItem => ({
    ...item,
    label: t(item.label),
    ...(item.ariaLabel ? { ariaLabel: t(item.ariaLabel) } : {}),
    ...(item.childrenLabel ? { childrenLabel: t(item.childrenLabel) } : {}),
    ...(item.children ? { children: item.children.map(row) } : {}),
  })
  const section = (s: AreaNavSection): AreaNavSection => ({ ...s, label: t(s.label), items: s.items.map(row) })
  return { ...nav, areas: nav.areas.map((area) => ({ ...area, label: t(area.label), ...(area.sections ? { sections: area.sections.map(section) } : {}) })) }
}

/** Every label key a manifest uses (the i18n test checks each exists in every language). */
export function navLabelKeys(nav: AreaNav = OFFICE_NAV): string[] {
  const keys = new Set<string>()
  const row = (item: AreaNavItem) => {
    keys.add(item.label)
    if (item.ariaLabel) keys.add(item.ariaLabel)
    if (item.childrenLabel) keys.add(item.childrenLabel)
    item.children?.forEach(row)
  }
  for (const area of nav.areas) {
    keys.add(area.label)
    for (const section of area.sections ?? []) {
      keys.add(section.label)
      section.items.forEach(row)
    }
  }
  return [...keys].sort()
}

/** Every permission a manifest names. */
export function navPermissions(nav: AreaNav = OFFICE_NAV): string[] {
  const names = new Set<string>()
  const row = (item: AreaNavItem) => {
    if (item.permission) names.add(item.permission)
    item.children?.forEach(row)
  }
  for (const area of nav.areas) {
    if (area.permission) names.add(area.permission)
    for (const section of area.sections ?? []) section.items.forEach(row)
  }
  return [...names].sort()
}

/**
 * The office pages that are built, by their company-free address. A step that builds a page adds its address here
 * (`office-entry.vitest.test.ts` compares this list with the page files under `app/(office)/w/[company]/`): the office
 * entry opens only a page that exists, never a row whose page comes with a later step.
 */
export const OFFICE_PAGES: ReadonlySet<string> = new Set([
  '/me',
  // B-W2b-F58: the local test server's mailbox (from the person menu; a 404 anywhere but FACTORY_ENV=local).
  '/me/mailbox',
  '/home/today',
  '/home/today/print',
  '/home/approvals',
  // B-W2a-40: My tasks (SCR-233) and Notifications (SCR-005).
  '/home/tasks',
  '/home/notifications',
  '/home/mail-to-sort',
  // B-W2a-79: Reports (SCR-104), a report and its print tab.
  '/home/reports',
  '/home/reports/[key]',
  '/home/reports/[key]/print',
  // B-W2a-78: Home › Insights › Alerts (SCR-234).
  '/home/alerts',
  // B-W2b-433: Home › Insights › KPI library (SCR-249), a KPI (SCR-470) and the records behind it (SCR-471).
  '/home/kpis',
  '/home/kpis/[key]',
  '/home/kpis/[key]/records',
  // B-W2b-434: Dashboards (SCR-031 / SCR-103) and Present in its own window (SCR-490).
  '/home/dashboards',
  '/home/dashboards/present',
  // owb- S2 (of7): the Design desk (flipped from DECLARED_PAGES at the lead's end PR); owr-b-9: in the Design area, same address.
  '/home/design-desk',
  '/records/[type]/[id]',
  '/sales/customers',
  '/sales/customers/[partyId]',
  // B-W2b-322: Sales › Inquiries (SCR-105) and an inquiry's full page; B-TH-216: renamed Sales › Incoming (the old addresses
  // redirect: shell/nav/renamed.ts).
  '/sales/incoming',
  '/sales/incoming/[id]',
  '/sales/quotes',
  '/sales/quotes/[id]',
  '/sales/orders',
  '/sales/orders/[id]',
  // B-W2a-50: a typed New order (its lines on the screen until "Confirm order").
  '/sales/orders/new',
  // B-W2b-323: the order confirmation PDF (a new tab, no navigation row).
  '/sales/orders/[id]/confirmation',
  // B-W2b-362: Sales › Special orders › Made-to-measure (SCR-036), a rider profile (SCR-036-record), its worksheet PDF (SCR-431, a new tab).
  '/sales/made-to-measure',
  '/sales/made-to-measure/[id]',
  '/sales/made-to-measure/[id]/worksheet',
  // B-W2a-49: Sales › Pricing › Price lists & contracts (SCR-106) and a price list.
  '/sales/price-lists',
  '/sales/price-lists/[listId]',
  // B-W2b-343: a price list on paper or as a PDF (SCR-420, a new tab).
  '/sales/price-lists/[listId]/print',
  // B-W2a-77: Sales › After-sales › Returns & repairs (SCR-111), a return and a repair (SCR-112), Sales settings (SCR-235).
  '/sales/returns',
  '/sales/returns/[id]',
  '/sales/returns/repairs/[id]',
  // B-W2b-398: the Return label PDF window (SCR-112-label-pdf, a new tab).
  '/sales/returns/label',
  // B-W2b-353: Sales › After-sales › Warranty & service (SCR-217) and a service case (SCR-413).
  '/sales/service',
  '/sales/service/[id]',
  '/sales/settings',
  '/purchasing/suppliers',
  '/purchasing/suppliers/[partyId]',
  // B-W1-30/31 part 2: Purchase orders (SCR-058) and the PO studio (SCR-059).
  '/purchasing/orders',
  '/purchasing/orders/[id]',
  // B-W2a-56: Subcontract orders (SCR-128, its view Stock at subcontractors SCR-129), an order, its job sheet (a new tab).
  '/purchasing/subcontracting',
  '/purchasing/subcontracting/[id]',
  '/purchasing/subcontracting/[id]/job-sheet',
  // B-W2a-69: Requests to buy (SCR-236).
  '/purchasing/requests',
  // B-W2b-347: RFQs & sourcing (SCR-222): the sample and development orders.
  '/purchasing/sourcing',
  // B-W2b-348: Sales reports (SCR-250) and their print view (SCR-427, a new tab).
  '/sales/reports',
  '/sales/reports/print',
  // B-W2b-350: Purchasing reports (SCR-255) and their print view (SCR-372, a new tab).
  '/purchasing/reports',
  '/purchasing/reports/print',
  // B-W2b-354: Purchasing settings (SCR-256).
  '/purchasing/settings',
  // B-W2a-63: Returns & claims (SCR-131) and a supplier claim.
  '/purchasing/claims',
  '/purchasing/claims/[id]',
  // B-W1-29 part 2: What to buy & make (SCR-055).
  '/planning/mrp',
  // B-W2b-132: Leather & cut plan (SCR-252) and its cut plan print (a new tab, SCR-252-print).
  '/planning/leather',
  '/planning/leather/print',
  // B-W2a-45: Planning board (SCR-122) and Lines & subcontractors (SCR-126).
  '/planning/board',
  '/planning/allocation',
  // B-W2a-70: Capacity & load (SCR-123) and Exceptions (SCR-125).
  '/planning/capacity',
  '/planning/exceptions',
  // B-W2a-59: Planning settings (SCR-124, SCR-127) and its plant calendar print (a new tab).
  '/planning/settings',
  '/planning/settings/calendar-print',
  // B-W2b-263: Time & action (SCR-253).
  '/planning/milestones',
  // B-W2b-336: Planning › Dates › Promise dates (SCR-109).
  '/planning/promise',
  // B-W2b-339: Planning › Long range › Demand & forecast (SCR-374) and Master schedule & S&OP (SCR-202).
  '/planning/demand',
  '/planning/mps',
  // B-W2b-349: Planning reports (SCR-254) and their print view (SCR-409, a new tab).
  '/planning/reports',
  '/planning/reports/print',
  // B-W1-32 part 2: Receipts (SCR-063), receiving against a PO with lots and hides one by one (SCR-061/062), a receipt.
  '/warehouse/receipts',
  '/warehouse/receipts/new',
  '/warehouse/receipts/[id]',
  '/warehouse/receipts/[id]/tags',
  '/products/styles',
  '/products/styles/[id]',
  '/products/materials',
  '/products/materials/[id]',
  '/products/operations',
  '/products/operations/[id]',
  // Products › Product set-up: the four short lists behind a product on one page.
  '/products/set-up',
  '/products/sizes',
  '/products/sizes/[id]',
  // B-W2b-362: Products › Sizes & measurements › a measurement template (SCR-049-template; the list is the page's `?view=templates`).
  '/products/sizes/templates/[id]',
  // B-W2b-247: Products › Libraries › Colours & artwork (SCR-118), the colour library and the brands' branding sets.
  '/products/colours',
  // B-W2b-242: Products › Libraries › Options & rules (SCR-114) and an option group (SCR-114-record).
  '/products/options',
  '/products/options/[id]',
  // B-W2b-239: Products › Settings › Product settings (SCR-251).
  '/products/settings',
  // B-W1-46 … 49 part 2 Warehouse: Shipments (SCR-066), a shipment (SCR-067), Carriers & shipping (SCR-068).
  '/warehouse/shipments',
  '/warehouse/shipments/[id]',
  // B-W2a-71: a shipment's driver's pack (SCR-067-pack, a new tab: the sheet and every document drawn for one print).
  '/warehouse/shipments/[id]/pack',
  // B-W2b-412: the End-of-day manifest PDF window (SCR-652) and the Commercial invoice PDF window (SCR-654), window pages.
  '/warehouse/shipments/manifest',
  '/warehouse/shipments/customs-paper',
  '/warehouse/shipping',
  // owb- S3 (ss3): Warehouse › Outbound › Ready to ship and Our warehouses (flipped from DECLARED_PAGES at the lead's end PR).
  '/warehouse/ready-to-ship',
  '/warehouse/our-warehouses',
  // Shipping › Box labels (the Owner, 2026-12-22).
  '/warehouse/box-labels',
  // F-PR-04: Production › Overview, the area's first page (`/production` opens it).
  '/production/overview',
  '/production/floor',
  // B-W2b-66: the Office's preview of a line TV (SCR-173 display.preview), a window page.
  '/production/floor/display',
  '/production/work-orders',
  '/production/work-orders/[id]',
  '/quality/check',
  '/quality/inspections',
  '/quality/inspections/[id]',
  // B-W2b-127: an incoming inspection and an in-process check (the one list's other kinds); the report window and Print N reports.
  '/quality/inspections/incoming/[id]',
  '/quality/inspections/inline/[id]',
  '/quality/inspections/report',
  '/quality/inspections/reports',
  // B-W2a-67: Quality › Holds (SCR-078; a hold opens in its DetailModal, its tag prints in a tab) and Defects & dispositions (SCR-079).
  '/quality/holds',
  '/quality/holds/[id]/tag',
  '/quality/defects',
  // B-W2b-118: Quality › Settings › Quality rules (SCR-260).
  '/quality/settings',
  // B-W2b-104: Quality › Settings › Inspection plans & AQL (SCR-077), a plan (SCR-077-plan) and its printable checklist (SCR-077-print, a new tab).
  '/quality/plans',
  '/quality/plans/[id]',
  '/quality/plans/print',
  // B-W2a-68: Quality › Problems › Nonconformances (SCR-144 list and board, SCR-145 the NCR record).
  '/quality/ncr',
  // Problems: To decide · On hold · Done · From the floor, one answer for one problem.
  '/quality/ncr/decide',
  '/quality/ncr/[id]',
  // B-W2b-119: Quality › Problems › Corrective actions (SCR-146 list and board, the record, the 8D report window).
  '/quality/capa',
  '/quality/capa/[id]',
  '/quality/capa/report',
  // B-W2a-65: Quality › Complaints (SCR-113 W2a part).
  '/quality/complaints',
  '/quality/complaints/[id]',
  // B-W2b-138: Quality › Reports › Quality reports (SCR-147) and its report for paper or PDF (a new tab).
  '/quality/reports',
  '/quality/reports/print',
  '/compliance/certificates',
  '/compliance/certificates/[id]',
  '/compliance/labels',
  '/compliance/labels/[id]',
  '/compliance/tests',
  '/compliance/tests/[id]',
  '/compliance/register',
  '/compliance/register/[id]',
  // B-W2b-271: a recall or withdrawal (SCR-328, the Builder in page mode) and an authority notice's PDF (SCR-329, a new tab).
  '/compliance/register/recall/[id]',
  '/compliance/register/notice',
  // B-W2b-357: the accident log (SCR-422), the product-safety reports (SCR-421) and a report (SCR-421-record).
  '/compliance/register/accidents',
  '/compliance/register/accidents/reports',
  '/compliance/register/accidents/reports/[id]',
  '/compliance/evidence/[kind]/[subject]',
  // B-W2b-266: Compliance › Status board (SCR-119) and its print window (SCR-314, a new tab).
  '/compliance/status',
  // Certificates & papers: the first tab, Missing (no menu row of its own; the tabs open it).
  '/compliance/status/missing',
  '/compliance/status/print',
  // B-W2b-264: Compliance › Sustainability › Sourcing & claims (SCR-215).
  '/compliance/sourcing',
  // B-W2b-268: Compliance › Declarations & instructions (SCR-052), a declaration or leaflet, the PDF and pack windows.
  '/compliance/declarations',
  '/compliance/declarations/[id]',
  '/compliance/declarations/pdf',
  '/compliance/declarations/pack',
  // B-W2b-272: Compliance › Reports › Compliance reports (SCR-261) and the annual compliance review for paper or PDF (SCR-307, a new tab).
  '/compliance/reports',
  '/compliance/reports/print',
  // B-W2b-265: Compliance › Settings › Rules & markets (SCR-262).
  '/compliance/settings',
  // B-W2b-269: Compliance › Technical files (SCR-120), a technical file, the pack's PDF (SCR-326) and the authority link preview (SCR-327) (new tabs).
  '/compliance/techfiles',
  '/compliance/techfiles/[id]',
  '/compliance/techfiles/pack',
  '/compliance/techfiles/pack/link',
  // owr-s4-3 (S4): Finance › Agreed prices — flipped from DECLARED_PAGES at owr-s4-2's land (lead 68's nav flip, 2026-11-30).
  '/finance/agreed-prices',
  // owr-s4-4 (S4): Finance › Prices by customer — built and flipped from DECLARED_PAGES in the same PR (lead 68's nav flip rule, 2026-11-30).
  '/finance/prices-by-customer',
  // Finance (SCR-080 … SCR-083): invoices and the invoice record, payments and the payment record, finance settings.
  '/finance/invoices',
  '/finance/invoices/[id]',
  '/finance/invoices/[id]/xml', // B-W2a-80: the legal XML shown readable (SCR-081-xml, a new tab)
  '/finance/payments',
  '/finance/payments/[id]',
  '/finance/payments/first-day', // what customers owed on the first day here: from the menu of Came in
  '/finance/payments/riba/[id]/file', // B-W2b-425: a Ri.Ba. batch's CBI file read back (SCR-511, a new tab)
  '/finance/settings',
  // B-W2a-51: Accounting export (SCR-156) with its files tab; Finance reports › stock valuation (SCR-239) with its print tab.
  '/finance/accounting',
  '/finance/accounting/files',
  // B-W2b-426: the account mapping (SCR-480; the export's ⋯ Account mapping).
  '/finance/accounting/mapping',
  '/finance/reports',
  '/finance/reports/print',
  // B-W2a-72: Costing › Standard vs actual (SCR-154) with its variance report (print), and Margins (SCR-155).
  '/finance/costing',
  '/finance/costing/print',
  '/finance/margins',
  // B-W2a-81: Receivables & credit (SCR-151) with the statement PDF tab; Supplier invoices (SCR-153), the record and the XML tab.
  '/finance/receivables',
  '/finance/receivables/statement',
  '/finance/payables',
  '/finance/payables/[id]',
  '/finance/payables/first-day', // what we owed suppliers on the first day here: from the menu of We must pay
  '/finance/payables/[id]/xml',
  // B-W2b-406: Bank (SCR-152).
  '/finance/bank',
  // B-W0-27 Admin: All settings, Companies & sites, Devices & printers, Users, Roles & permissions, and their records.
  '/admin',
  '/admin/companies',
  '/admin/companies/[companyId]',
  '/admin/companies/[companyId]/sites/[siteId]',
  '/admin/devices',
  '/admin/devices/[deviceId]',
  '/admin/users',
  '/admin/users/[userId]',
  '/admin/users/floor/[workerId]',
  '/admin/rules', '/admin/roles',
  '/admin/roles/[roleId]',
  // B-W2a-36: Security & health (SCR-166).
  '/admin/security',
  // B-W2a-78: Approvals, automation & AI (SCR-167, W2a part: Reminders & timers).
  '/admin/automation',
  // B-W2b-431: Fields & lists (SCR-164).
  '/admin/fields',
  // B-W0-28 Admin: Documents & numbering, Languages & formats, Connections & API (and a connection), Import & export,
  // Audit log.
  '/admin/documents',
  // The designer of the papers' look; B-W2b-432: an e-mail template's version (SCR-633). An old address of a document template opens
  // How papers look.
  '/admin/documents/looks/[lookId]',
  '/admin/documents/templates/[templateId]',
  '/admin/documents/mail/[templateId]',
  '/admin/languages',
  '/admin/connections',
  '/admin/connections/[accountId]',
  '/admin/import',
  '/admin/audit',
  // Stock screens: Stock (SCR-060), Hides (SCR-200) and a hide, Lots & traceability (SCR-201) and a lot, Movements
  // (SCR-064), Locations (SCR-065) and a location, Floor rules & codes (SCR-074), Privacy & notices (SCR-086).
  '/warehouse/stock',
  '/warehouse/hides',
  '/warehouse/hides/[id]',
  '/warehouse/lots',
  '/warehouse/lots/[id]',
  // B-W2a-64: the trace of a record that is not a lot (SCR-201-trace, opened by the Trace dialog; no navigation row).
  '/warehouse/lots/trace',
  '/warehouse/moves',
  '/warehouse/locations',
  '/warehouse/locations/[id]',
  '/production/settings',
  '/admin/privacy',
  // B-W2a-28: Warehouse › Counts (SCR-132) and a count.
  '/warehouse/counts',
  '/warehouse/counts/[id]',
  // B-W2b-326: Warehouse › Transfers (SCR-360) and a transfer (SCR-361).
  '/warehouse/transfers',
  '/warehouse/transfers/[id]',
  // B-W2a-58: Warehouse › Picking & kits (SCR-237) and its paper (a new tab, no navigation row).
  '/warehouse/picking',
  '/warehouse/picking/print',
  // B-W2b-356: Warehouse › Reports › Warehouse reports (SCR-257) and its print view (SCR-353, a new tab, no navigation row).
  '/warehouse/reports',
  '/warehouse/reports/print',
  // B-W2b-355: Warehouse › Settings › Warehouse rules (SCR-258).
  '/warehouse/settings',
  // B-W2a-32: All results of the global search (SCR-248), a frame page opened from the palette (no navigation row).
  '/search',
  // B-W2a-38: Production › Reports › Production reports (SCR-240) and its print page (a new tab, no navigation row).
  '/production/reports',
  '/production/reports/print',
  // B-W2a-60: Production › Cutting room › Cutting (SCR-238) and a cut; Floor control › Scrap & rework (SCR-140).
  '/production/cutting',
  '/production/cutting/[id]',
  // B-W2b-129: a cut order of several work orders (SCR-238-order) and its lay sheet / cut ticket on paper (a new tab).
  '/production/cutting/orders/[id]',
  '/production/cutting/sheet',
  '/production/scrap',
  // B-W2b-58: Production › Floor control › Help calls (SCR-142).
  '/production/calls',
  // B-W2b-57: Production › Floor control › Labour & corrections (SCR-139, SCR-143).
  '/production/labour',
  // B-W2b-59: Production › Cutting room › Bundles (SCR-259), a bundle and its ticket PDF (a new tab, no navigation row).
  '/production/bundles',
  '/production/bundles/[id]',
  '/production/bundles/[id]/ticket',
  // B-W2b-59: the traveller PDF of one work order and of several (new tabs, no navigation row).
  '/production/work-orders/[id]/traveller',
  '/production/work-orders/travellers',
  // B-W2b-56: Production › Dispatch (SCR-138) and its print window (a new tab, no navigation row).
  '/production/dispatch',
  // owb- S5 (fl9): Production › Baskets board and Chains (flipped from DECLARED_PAGES at the land).
  '/production/now',
  '/production/baskets',
  '/production/chains',
  '/production/history', // S5 N26
  // owb- S3 (ss7, ss8): Production › Teams and Production › Settings › Order structures (flipped at the lead's end PR).
  '/production/teams',
  '/production/order-structures',
  '/production/dispatch/print',
  // B-W2a-53: Plant › Maintenance — Machine requests (SCR-148) and their print for the shift, Maintenance jobs (SCR-149),
  // a job and its job sheet, Machines & tools (SCR-150), a machine and the tag sheet.
  '/plant/requests',
  // Machines & safety: the tabs Checks due and Safety papers (no menu row of their own; the tabs open them).
  '/plant/preventive/due',
  '/plant/calendar/papers',
  '/plant/requests/print',
  '/plant/jobs',
  '/plant/jobs/[id]',
  '/plant/jobs/[id]/sheet',
  '/plant/machines',
  '/plant/machines/[id]',
  '/plant/machines/tags',
  // B-W2b-136: the status wall's own tab (SCR-150-wall).
  '/plant/machines/wall',
  // B-W2a-73: Plant › Settings › Plant settings (SCR-241, its W2a section: the symptoms on the floor).
  '/plant/settings',
  // B-W2b-141: Plant settings' audit log (SCR-241-audit, a new tab from ⋯ History; no navigation row).
  '/plant/settings/history',
  // B-W2b-120: Plant › Health & safety › Safety calendar (SCR-267), its organisation chart and calendar prints (new tabs).
  '/plant/calendar',
  '/plant/calendar/organisation',
  '/plant/calendar/print',
  // B-W2b-142: Plant › Maintenance › Preventive & statutory checks (SCR-266), the check register print and the check report (new tabs).
  '/plant/preventive',
  '/plant/preventive/register',
  '/plant/preventive/report',
  // B-W2b-147: Plant › Health & safety › PPE for workers (SCR-211), a receipt's PDF and the person PPE card (new tabs).
  '/plant/ppe',
  '/plant/ppe/receipt',
  '/plant/ppe/card',
  // B-W2b-143: Plant › Health & safety › Chemicals & waste (SCR-213), a sheet's PDF and a cabinet's sheet (new tabs).
  '/plant/chemicals',
  '/plant/chemicals/sds',
  '/plant/chemicals/cabinet',
  // B-W2b-149: Plant › Health & safety › Incidents (SCR-210), an incident (SCR-210-record) and the anonymised print (a new tab).
  '/plant/incidents',
  '/plant/incidents/[id]',
  '/plant/incidents/print',
  // B-W2b-144: Plant › Health & safety › Risk assessment (SCR-209), an assessment, the DVR (frozen PDF), the role sheets and
  // the improvement plan to print (new tabs).
  '/plant/risk',
  '/plant/risk/[id]',
  '/plant/risk/dvr',
  '/plant/risk/role-sheets',
  '/plant/risk/plan',
  // B-W2b-148: Plant › Health & safety › Health surveillance (SCR-212), the doctor's visit list and a judgement's copy (new tabs).
  '/plant/health',
  '/plant/health/print',
  '/plant/health/copy',
  // B-W2b-55: People › Employees (SCR-084), an employee (SCR-085), the badge sheet and the staff list print (new tabs).
  '/people/employees',
  '/people/employees/[id]',
  '/people/employees/badges',
  '/people/employees/print',
  // B-W2b-60: People › Shifts (SCR-263) and the roster for the notice board (a new tab).
  '/people/shifts',
  '/people/shifts/print',
  '/people/skills',
  '/people/skills/print',
  // B-W2b-146: the training part of Skills & training; the certificate and the training due list (PDF, new tabs).
  '/people/skills/certificate',
  '/people/skills/due',
  // SCR-159 (B-W2b-63): the wizard and Exports; Past export; its summary and file tabs.
  '/people/payroll',
  '/people/payroll/[id]',
  '/people/payroll/[id]/file',
  '/people/settings',
  '/people/settings/history',
  // B-W2b-61: People › Attendance (SCR-157), its roll call, the LUL calendar and a person's timesheet (new tabs).
  '/people/attendance',
  '/people/attendance/roll-call',
  '/people/attendance/lul',
  '/people/attendance/timesheets/[id]',
  // B-W2b-64: Efficiency (SCR-161), People reports (SCR-264) and their print tabs.
  '/people/efficiency',
  '/people/efficiency/print',
  '/people/reports',
  '/people/reports/print',
  // B-W2b-62: People › Piece rates (SCR-158), the rate sheet and the worker statement (new tabs).
  '/people/piecerates',
  '/people/piecerates/rate-sheet',
  '/people/piecerates/statement/[id]',
  // owb- S3 (ss8) People › Factory structure, owb- S2 (of4) People › People by customer (flipped at the lead's end PR).
  '/people/structure',
  '/people/by-customer',
  // B-W2b-234: Production › Floor control › Work instructions (SCR-141), an instruction (SCR-285), its floor preview and
  // its sheet PDF (new tabs, no navigation row).
  '/production/instructions',
  '/production/instructions/[id]',
  '/production/instructions/[id]/preview',
  '/production/instructions/[id]/sheet',
  // B-W2b-243: Products › Styles › Tech pack PDF (SCR-306, a window page; also where a scanned QR lands).
  '/products/styles/tech-pack',
  // B-W2b-261: Products › Development › Samples & prototypes (SCR-110) and a sample round (SCR-110-record).
  '/products/samples',
  '/products/samples/[id]',
  // B-W2b-244: Products › Development › Changes & versions (SCR-117), a change request and a change order (SCR-117-record).
  '/products/changes',
  '/products/changes/requests/[id]',
  '/products/changes/orders/[id]',
  // B-TH-248 (threads plan TH-5): Products › Development › Projects (SCR-700) and a project (SCR-701, B-TH-249).
  '/products/projects',
  '/products/projects/[id]',
])

/**
 * owb- (order workflow, base settle 7): the office pages DECLARED before they are built — each has its route stub (a
 * `page.tsx` that shows lib/not-built/NotBuiltYet), its nav row and its approved-tree entry (`deferred`), but is NOT in
 * OFFICE_PAGES, so no row shows it and no entry lands on it. The land of the session that builds a page moves its address
 * from here to OFFICE_PAGES (and sets the tree entry's `href`): then its row appears by itself.
 */
export const DECLARED_PAGES: ReadonlySet<string> = new Set<string>([
  // owb- lead end PR (2026-11-28): all nine declared pages are built and flipped to OFFICE_PAGES; none is declared now.
  // owr- (order workflow, the rest; owr-b-2): Finance › Prices by customer (owr-s4-4) and Agreed prices (owr-s4-3), both behind
  // pricelists.view AND the price grain, were declared here; each moved to OFFICE_PAGES (Agreed prices at owr-s4-2's land, Prices by
  // customer in owr-s4-4). None is declared now.
])

/**
 * B-W2b-55: an area declares every page of its tree once (People: all nine), and a row shows only once its page is built
 * (its address in OFFICE_PAGES), so a page step fills its own route and its row appears by itself; never a row that opens
 * nothing. A section left without a row goes with its rows; an area with no section left, too (unless its own address is
 * a page). Every W0–W2a row is built, so their manifest is unchanged.
 */
export function builtRowsOnly(nav: AreaNav, built: ReadonlySet<string> = OFFICE_PAGES): AreaNav {
  const row = (item: AreaNavItem): AreaNavItem | null => {
    const children = item.children?.flatMap((child) => row(child) ?? [])
    if (!built.has(item.href) && !children?.length) return null
    return { ...item, ...(item.children ? { children } : {}) }
  }
  const areas = nav.areas.flatMap((area) => {
    if (!area.sections?.length) return [area]
    const sections = area.sections.flatMap((section) => {
      const items = section.items.flatMap((item) => row(item) ?? [])
      return items.length ? [{ ...section, items }] : []
    })
    return sections.length || built.has(area.href) ? [{ ...area, sections }] : []
  })
  return { ...nav, areas }
}

/** The whole Office manifest (before any person's filter): the built rows of every area's declaration. */
export const OFFICE_NAV: AreaNav = builtRowsOnly({ view: 'office', areas: officeAreaDeclarations().map((declaration) => declaration.area) })

/**
 * B-W2b-05 (the W2a follow-up "window mode for new-tab pages and nav row target"; design arch new-tab-window: "no rail,
 * no Pages button: the window is the board"): pages that open in their OWN WINDOW. At their own address the shell draws
 * them in window mode (a slim bar — Back to Office, the page's name, company and site, the live state, Close — and the
 * page filling the rest), and their navigation row opens them in a new tab (the DS AreaNavItem has no `target`: the
 * shell opens it on a plain click; ⌘-click does as always). An office entry never lands on one. A W2b window page (the
 * line TV's office preview) adds its address here.
 */
export const WINDOW_PAGES: ReadonlySet<string> = new Set(['/planning/board', /* B-W2b-66 */ '/production/floor/display', /* B-W2b-120 */ '/plant/calendar/organisation', '/plant/calendar/print', /* B-W2b-142 */ '/plant/preventive/register', '/plant/preventive/report', /* B-W2b-143 */ '/plant/chemicals/sds', '/plant/chemicals/cabinet', /* B-W2b-149 */ '/plant/incidents/print', /* B-W2b-144 */ '/plant/risk/dvr', '/plant/risk/role-sheets', '/plant/risk/plan', /* B-W2b-147 */ '/plant/ppe/receipt', '/plant/ppe/card', /* B-W2b-148 */ '/plant/health/print', '/plant/health/copy', /* B-W2b-146 */ '/people/skills/certificate', '/people/skills/due', /* B-W2b-136 */ '/plant/machines/wall', /* B-W2b-104 */ '/quality/plans/print', /* B-W2b-119 */ '/quality/capa/report', /* B-W2b-127 */ '/quality/inspections/report', '/quality/inspections/reports',
  /* B-W2b-129 */ '/production/cutting/sheet',
  /* B-W2b-243 */ '/products/styles/tech-pack',
  /* B-W2b-268 */ '/compliance/declarations/pdf', '/compliance/declarations/pack',
  /* B-W2b-271 */ '/compliance/register/notice',
  /* B-W2b-269 */ '/compliance/techfiles/pack', '/compliance/techfiles/pack/link',
  // B-W2b-361: the W2b-5 report print views open in a new tab (design tab:print), drawn as window pages like the W2b-2…4 ones.
  '/sales/reports/print', '/planning/reports/print', '/purchasing/reports/print', '/warehouse/reports/print',
  // glitch hunt gh-b-26 (V08-P23): the quality report print view (design tab:qr-pdf, a new tab) gets the window bar as its siblings.
  '/quality/reports/print',
  // B-W2b-398: the Return label PDF window (design sales.returns tab:returns.label).
  '/sales/returns/label',
  // B-W2b-434: a dashboard's Present (design home.dashboards tab:present: the meeting view on a TV or a projector).
  '/home/dashboards/present',
  // B-W2b-412: the End-of-day manifest PDF (design warehouse.shipments tab:sh-tab-manifest) and the Commercial invoice PDF (tab:sh-tab-ci).
  '/warehouse/shipments/manifest', '/warehouse/shipments/customs-paper'])

/** Whether a company-free address (with or without its terms) is a window page. */
export const isWindowPage = (address: string): boolean => WINDOW_PAGES.has(address.split('?')[0]!.replace(/\/+$/, '') || '/')

/** My profile & security (SCR-007): open to every signed-in person, the page of last resort. */
export const PROFILE_PAGE = '/me'

/**
 * The frame's own pages (design 01 "Frame & me" › Top bar): opened from the top bar, never a rail or overlay row; the
 * palette finds them as it finds every page. Labels are message keys, as the manifest's.
 */
export const FRAME_PAGES: ReadonlyArray<{ id: string; label: string; area: string; href: string }> = Object.freeze([
  { id: 'me', label: 'shell:topbar.profile', area: 'shell:nav.frame.topBar', href: PROFILE_PAGE },
])

/**
 * owr-b-9 (O13): the office's own start area. The Owner starts on Today; the designer, whose rail has no Today, starts on the
 * Design desk (Design is first in the designer's rail; N21, 2026-12-17: under Production in everyone else's).
 */
const START_AREA = 'home'

/**
 * The page an office entry opens (`/w/<company>`, an area's own address, the brand link, a new session): the first
 * row in the navigation's order this person may open whose page is built — inside `areaId` first when one is given (there the page of their own
 * work before its first row: `doors`, own-work.ts `areaDoorsOf`), then
 * inside Today (owr-b-9: `START_AREA`) — else My profile (W0 builds one area page, Home › Mail to sort; a person with no role
 * opens no row).
 */
export function firstOfficePage(nav: AreaNav, options: { areaId?: string; built?: ReadonlySet<string>; doors?: readonly string[] } = {}): string {
  const built = options.built ?? OFFICE_PAGES
  const firstIn = (areas: readonly AreaNavArea[]): string | undefined => {
    for (const area of areas) {
      if (!area.sections?.length && built.has(area.href)) return area.href
      for (const section of area.sections ?? []) {
        for (const item of section.items) {
          for (const row of [item, ...(item.children ?? [])]) if (built.has(row.href) && !isWindowPage(row.href)) return row.href
        }
      }
    }
    return undefined
  }
  const work = options.areaId ? options.doors?.find((href) => built.has(href) && !isWindowPage(href) && findAreaNavPlace(nav, href)?.area.id === options.areaId && findAreaNavPlace(nav, href)?.item?.href === href) : undefined
  const own = options.areaId ? firstIn(nav.areas.filter((area) => area.id === options.areaId)) : undefined
  return work ?? own ?? firstIn(nav.areas.filter((area) => area.id === START_AREA)) ?? firstIn(nav.areas) ?? PROFILE_PAGE
}

export interface Crumb {
  id: string
  name: string
  /** Company-free address; absent for the current page. */
  href?: string
}

/**
 * Where `path` sits: its area, the section when it is a crumb (`noCrumb` and hidden-label sections are not), the row a
 * row sits under, and the row itself. The last crumb is the current page (no link). Empty when the path is not in the
 * manifest.
 */
export function officeCrumbs(nav: AreaNav, path: string): Crumb[] {
  const place = findAreaNavPlace(nav, path)
  if (!place) return []
  const crumbs: Crumb[] = [{ id: place.area.id, name: place.area.label, href: place.area.href }]
  if (place.section && !place.section.noCrumb && !place.section.hideLabel) crumbs.push({ id: place.section.id, name: place.section.label })
  if (place.parent) crumbs.push({ id: place.parent.id, name: place.parent.label, href: place.parent.href })
  if (place.item) crumbs.push({ id: place.item.id, name: place.item.label, href: place.item.href })
  const last = crumbs[crumbs.length - 1]
  if (last && path.replace(/\/+$/, '') === last.href) delete last.href
  return crumbs
}

// ---- gh-b-23 (glitch hunt 2026-12-07, S2 visual review VS10): a page outside the person's menu keeps its own title ----

/** The band on top of a page: its title, and the person's own area whose pages its button opens. */
export interface OfficePageHead {
  /** The page's name ("Companies & sites"), else its area's ("Today") when no row names it. */
  title: string
  /** The person's own area (their rows only), or null: the band holds the title alone (no pages button that opens nothing). */
  area: AreaNavArea | null
}

/**
 * gh-b-23 (VS10): where a page's head comes from. The person's own navigation first (`own`: their crumbs, their area's pages
 * button). A page their menu does not show — a role that reads the page but has no row for it, an area not on their rail —
 * still names itself: its row's name in the whole office manifest (`all`, OFFICE_NAV before any person's filter), beside the
 * person's own pages of that area when they hold that area, else alone. Never the area word for a page ("Admin" on Companies &
 * sites, "Today" on Mail to sort) and never no head. The most precise row wins (a row of the manifest under a row of theirs).
 * Null: the address is in neither (no band, as before).
 */
export function officePageHead(own: AreaNav, all: AreaNav | null | undefined, path: string): OfficePageHead | null {
  const mine = findAreaNavPlace(own, path)
  const whole = all ? findAreaNavPlace(all, path) : null
  const ownArea = (id: string): AreaNavArea | null => own.areas.find((area) => area.id === id) ?? null
  const length = (href: string | undefined) => (href ?? '').replace(/\/+$/, '').length
  if (whole?.item && (!mine?.item || length(whole.item.href) > length(mine.item.href))) {
    const crumbs = officeCrumbs(all!, path)
    return { title: crumbs[crumbs.length - 1]?.name ?? whole.item.label, area: ownArea(whole.area.id) }
  }
  if (mine) {
    const crumbs = officeCrumbs(own, path)
    return { title: crumbs.length > 1 ? crumbs[crumbs.length - 1]!.name : mine.area.label, area: mine.area }
  }
  return whole ? { title: whole.area.label, area: ownArea(whole.area.id) } : null
}

/** gh-b-23 (VS10): the address term that tells the landing page an area's own address opened none of that area's pages. */
export const REFUSED_AREA_PARAM = 'refused'

/**
 * gh-b-23 (VS10): an office entry (`firstOfficePage`) that also says when an area's own address (`/admin`, `/people`) opens none of
 * that area's pages for this person — the landing then says "You cannot see …" instead of landing in silence. Never for the
 * office's own start area (Today: the brand link and a new session go there) nor for the company's entry.
 */
export function officeEntryOf(nav: AreaNav, options: { areaId?: string; built?: ReadonlySet<string>; doors?: readonly string[] } = {}): { href: string; refused: string | null } {
  const href = firstOfficePage(nav, options)
  const areaId = options.areaId
  if (!areaId || areaId === START_AREA) return { href, refused: null }
  return { href, refused: findAreaNavPlace(nav, href)?.area.id === areaId ? null : areaId }
}

/** gh-b-23 (VS10): the entry's address with the refused area named (`?refused=<area id>`), else the page alone. */
export function officeEntryHref(entry: { href: string; refused: string | null }): string {
  if (!entry.refused) return entry.href
  return `${entry.href}${entry.href.includes('?') ? '&' : '?'}${REFUSED_AREA_PARAM}=${encodeURIComponent(entry.refused)}`
}
// ---- end gh-b-23

/** The pages of a manifest as a flat list (the palette jumps to them): every row, with its area. */
export function navPages(nav: AreaNav): Array<{ id: string; label: string; area: string; href: string }> {
  const pages: Array<{ id: string; label: string; area: string; href: string }> = []
  for (const area of nav.areas) {
    if (!area.sections?.length) pages.push({ id: area.id, label: area.label, area: area.label, href: area.href })
    for (const section of area.sections ?? []) {
      for (const item of section.items) {
        pages.push({ id: item.id, label: item.label, area: area.label, href: item.href })
        for (const child of item.children ?? []) pages.push({ id: child.id, label: child.label, area: area.label, href: child.href })
      }
    }
  }
  return pages
}

/** Every address a person's navigation holds: its pages, and the pages that open from inside one of them (a row's `match`). */
export function navAddresses(nav: AreaNav): ReadonlySet<string> {
  const items = nav.areas.flatMap((area) => (area.sections ?? []).flatMap((section) => section.items.flatMap((item) => [item, ...(item.children ?? [])])))
  return new Set([...navPages(nav).map((page) => page.href), ...items.flatMap((item) => ('match' in item ? (item.match ?? []) : []))])
}

type PaletteEntry = { id: string; label: string; area: string; href: string; /** Other words a person types for it (a message key); never shown. */ words?: string }

/** Other words people type for a page, where its name does not say them (by its address; a page that is not there yet has none). */
const OTHER_WORDS: Readonly<Record<string, string>> = Object.freeze({ '/products/set-up': 'shell:words.productSetUp' })

/** The palette's pages (SCR-004): every page of the person's navigation, then the frame's own pages. What can be started: palette/find-list ACTS. */
export function palettePages(nav: AreaNav): PaletteEntry[] {
  return [...navPages(nav).map((page) => (OTHER_WORDS[page.href] ? { ...page, words: OTHER_WORDS[page.href]! } : page)), ...FRAME_PAGES]
}
