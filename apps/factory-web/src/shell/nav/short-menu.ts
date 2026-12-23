import { Banknote, Boxes, Briefcase, ChartColumn, ClipboardCheck, ClipboardList, Factory, FileText, Home, ImageIcon, Inbox, Layers, MessageCircleWarning, Palette, Receipt, Ruler, Settings, Settings2, ShieldCheck, Shirt, ShoppingBag, ShoppingCart, Tag, Truck, UserRound, Users, Warehouse, Wrench, type LucideIcon } from 'lucide-react'
import type { Part } from '@nexus/factory-domain/org/parts'
import { findAreaNavPlace, type AreaNav, type AreaNavArea, type AreaNavItem } from '@nexus/ui/patterns/shell/index'

/**
 * The short menu: eleven areas, at most four rows in one, small words under each row, the pages of a row as tabs. This is the ONE file
 * that says it. It is made from the rows of `src/areas/<area>/nav.ts` (they keep the address, the right and the number of a page), so it
 * gives nobody a page and takes no address away: a page without a row here opens by its address, by the search and from the place named in
 * `ELSEWHERE`. The test holds that every row of today is in exactly one place of this file, and that every role keeps every page.
 *
 * While `SHORT_MENU` is false the office draws the rows of today.
 */
export const SHORT_MENU: boolean = false

/** A tab: a row of today, by its id. With a `part`: only when the company uses it. `label`: another word than the row's own. */
interface ShortTab {
  readonly row: string
  readonly label?: string
  readonly part?: Part
  /** The page opens on its daily list, which stands under its own address (the long list keeps the short one). */
  readonly opens?: string
}
interface ShortRow {
  readonly id: string
  readonly icon: LucideIcon
  /** The first one the person may open is what the row opens. */
  readonly tabs: readonly ShortTab[]
  /** Pages reached from inside the row's pages: the row is lit on them, they are no tab and make no row. */
  readonly holds?: readonly string[]
  /**
   * The row is for who works on it: only with one of these rights (absent: for everybody who may open a page of it). Who may only look at
   * its pages finds them by the search and from the record. It gives no right and takes none.
   */
  readonly who?: readonly string[]
  /** The whole row belongs to a part of the app: only when the company uses it. */
  readonly part?: Part
  /** The number of its page is said in the page's own words for a screen reader ("Incoming, 3 to answer"): only where the row is that page. */
  readonly countInWords?: boolean
  /** Its pages draw these tabs themselves, each with its number: the frame draws none over them. */
  readonly tabsOnPage?: true
  /** Who may open none of the tabs but one of these still gets the row (HR and their reports). */
  readonly otherwise?: readonly { readonly row: string; readonly part?: Part }[]
}
interface ShortArea {
  readonly id: string
  readonly icon: LucideIcon
  readonly rows: readonly ShortRow[]
  /** The number on the icon (a key of the shell's counts). */
  readonly badge?: string
}

const tab = (row: string, over: Omit<ShortTab, 'row'> = {}): ShortTab => ({ row, ...over })
const say = (key: string) => `shell:short.tab.${key}`

/** The words of a row are `shell:short.row.<id>.label` and `.sub`, those of an area `shell:short.area.<id>`. */
export const SHORT_AREAS: readonly ShortArea[] = Object.freeze<ShortArea[]>([
  {
    id: 'home',
    icon: Home,
    rows: [
      { id: 'today', icon: Home, tabs: [tab('home-today'), tab('home-approvals'), tab('home-tasks')], holds: ['home-notifications'] },
      {
        id: 'reports',
        icon: ChartColumn,
        tabs: [tab('home-reports', { label: say('byArea') }), tab('home-dashboards')],
        holds: ['home-kpis', 'sales-reports', 'production-reports-page', 'finance-reports-page', 'people-reports', 'people-efficiency', 'planning-reports', 'purchasing-reports', 'warehouse-reports', 'quality-reports', 'compliance-reports'],
        otherwise: [{ row: 'people-reports', part: 'clock' }],
      },
    ],
  },
  {
    id: 'sales',
    icon: Briefcase,
    badge: 'sales.incoming.waiting',
    rows: [
      { id: 'orders', icon: ShoppingBag, countInWords: true, tabs: [tab('sales-orders'), tab('sales-quotes', { label: say('offers') })] },
      { id: 'incoming', icon: Inbox, countInWords: true, tabs: [tab('sales-incoming'), tab('home-mail-to-sort')] },
      { id: 'customers', icon: Users, who: ['sales.returns.view', 'invoices.view'], tabs: [tab('sales-customers')] },
      { id: 'afterSales', icon: MessageCircleWarning, tabs: [tab('sales-returns'), tab('quality-complaints'), tab('sales-service')] },
      { id: 'riderFiles', icon: Ruler, part: 'riders', tabs: [tab('sales-mtm')] },
    ],
  },
  {
    id: 'products',
    icon: Shirt,
    rows: [
      { id: 'products', icon: Shirt, tabs: [tab('products-styles')] },
      { id: 'materials', icon: Layers, tabs: [tab('products-materials')] },
      { id: 'productSetup', icon: Palette, who: ['product.styles.manage', 'product.options.manage', 'product.colours.manage'], tabs: [tab('products-set-up')] },
      { id: 'samples', icon: ClipboardList, part: 'samples', tabs: [tab('products-samples'), tab('products-projects')] },
    ],
  },
  {
    id: 'production',
    icon: Factory,
    rows: [
      {
        id: 'production',
        icon: Factory,
        tabs: [tab('production-now'), tab('production-baskets'), tab('production-teams'), tab('production-history')],
        tabsOnPage: true,
        // The two wide pages of the same question (the floor at a glance, every customer's production) keep their address and the search.
        holds: ['production-calls', 'production-bundles', 'production-floor', 'production-overview'],
        // A technician answers the calls of the floor and opens nothing else here.
        otherwise: [{ row: 'production-calls' }],
      },
      { id: 'waysOfWorking', icon: Settings2, tabs: [tab('production-order-structures')] },
      { id: 'workOrders', icon: ClipboardList, who: ['workorders.manage', 'workorders.release', 'inventory.stock.view'], tabs: [tab('production-work-orders'), tab('planning-demand', { part: 'planAhead' }), tab('planning-mps', { part: 'planAhead' })] },
      {
        id: 'machinesSafety',
        icon: Wrench,
        tabs: [tab('plant-requests'), tab('plant-preventive'), tab('plant-machines'), tab('plant-incidents'), tab('plant-risk')],
        tabsOnPage: true,
        holds: ['plant-jobs', 'plant-ppe', 'plant-health', 'plant-chemicals', 'plant-calendar'],
      },
      { id: 'chains', icon: Layers, part: 'chains', tabs: [tab('production-chains'), tab('planning-board'), tab('planning-capacity'), tab('planning-allocation'), tab('production-dispatch'), tab('products-operations')] },
      { id: 'cuttingRoom', icon: Boxes, part: 'cuttingRoom', tabs: [tab('production-cutting'), tab('planning-leather')] },
    ],
  },
  { id: 'design', icon: ImageIcon, rows: [{ id: 'designDesk', icon: Palette, tabs: [tab('design-desk')] }] },
  {
    id: 'finance',
    icon: Banknote,
    rows: [
      { id: 'prices', icon: Tag, who: ['money.price'], tabs: [tab('finance-prices-by-customer'), tab('finance-agreed-prices'), tab('sales-pricelists')], tabsOnPage: true },
      { id: 'invoices', icon: Receipt, tabs: [tab('finance-invoices'), tab('finance-receivables', { label: say('notPaid') })] },
      { id: 'money', icon: Banknote, who: ['money.price', 'money.cost'], tabs: [tab('finance-payments'), tab('finance-bank'), tab('finance-payables-page')], tabsOnPage: true },
      { id: 'costs', icon: ChartColumn, who: ['money.cost', 'money.margin'], tabs: [tab('finance-margins'), tab('finance-costing-page')], tabsOnPage: true },
      { id: 'bookkeeper', icon: FileText, part: 'bookkeeper', tabs: [tab('finance-accounting')] },
    ],
  },
  {
    id: 'people',
    icon: Users,
    rows: [
      { id: 'structure', icon: Users, tabs: [tab('people-structure')] },
      { id: 'people', icon: UserRound, tabs: [tab('people-employees'), tab('people-by-customer')], tabsOnPage: true },
      { id: 'piecePay', icon: Banknote, part: 'piecePay', tabs: [tab('people-piecerates'), tab('production-labour')] },
      { id: 'clock', icon: ClipboardList, part: 'clock', tabs: [tab('people-attendance'), tab('people-shifts'), tab('people-skills')] },
      { id: 'payOffice', icon: FileText, part: 'workPapers', tabs: [tab('people-payroll')] },
    ],
  },
  {
    id: 'shipping',
    icon: Truck,
    rows: [
      // The long list of all shipments keeps its address; "On the way", "Arrived" and "All" stand on the page itself.
      { id: 'shipping', icon: Truck, tabs: [tab('shipping-ready-to-ship'), tab('shipping-our-warehouses')], tabsOnPage: true, holds: ['warehouse-shipments'] },
      { id: 'boxLabels', icon: Tag, tabs: [tab('shipping-box-labels')] },
    ],
  },
  {
    id: 'warehouse',
    icon: Warehouse,
    rows: [
      { id: 'stock', icon: Boxes, tabs: [tab('warehouse-stock'), tab('warehouse-receipts'), tab('warehouse-counts'), tab('warehouse-moves')], tabsOnPage: true, holds: ['warehouse-hides', 'warehouse-lots'] },
      {
        id: 'buying',
        icon: ShoppingCart,
        who: ['purchasing.view', 'planning.view'],
        tabs: [tab('purchasing-requests'), tab('purchasing-orders'), tab('purchasing-claims'), tab('purchasing-suppliers')],
        tabsOnPage: true,
        // The whole plan of what to buy and to make; who plans and buys nothing opens it by the row.
        holds: ['planning-mrp', 'planning-exceptions', 'purchasing-sourcing'],
        otherwise: [{ row: 'planning-mrp' }],
      },
      { id: 'outsideWork', icon: Truck, part: 'outsideWork', tabs: [tab('purchasing-subcontracting')] },
      { id: 'giveOut', icon: ClipboardList, part: 'giveOut', tabs: [tab('warehouse-picking'), tab('warehouse-transfers')] },
    ],
  },
  {
    id: 'quality',
    icon: ClipboardCheck,
    rows: [
      { id: 'check', icon: ClipboardList, tabs: [tab('quality-check'), tab('quality-inspections')] },
      { id: 'problems', icon: MessageCircleWarning, who: ['quality.ncr.manage', 'quality.holds.view'], tabs: [tab('quality-ncr', { opens: '/quality/ncr/decide' }), tab('quality-holds'), tab('production-scrap')], tabsOnPage: true },
      { id: 'certificates', icon: FileText, who: ['compliance.certificates.view', 'compliance.register.view'], tabs: [tab('compliance-status', { opens: '/compliance/status/missing' }), tab('compliance-certificates'), tab('compliance-declarations'), tab('compliance-labels'), tab('compliance-tests'), tab('compliance-register')], tabsOnPage: true },
      { id: 'fullQuality', icon: ShieldCheck, part: 'fullQuality', tabs: [tab('quality-capa'), tab('quality-plans'), tab('production-instructions'), tab('products-changes'), tab('compliance-techfiles'), tab('compliance-sourcing')] },
    ],
  },
  {
    id: 'admin',
    icon: Settings,
    rows: [
      {
        id: 'settings',
        icon: Settings2,
        tabs: [tab('admin-overview')],
        holds: [
          'admin-rules', 'admin-companies', 'admin-devices', 'admin-users', 'admin-roles', 'admin-security', 'admin-documents', 'admin-languages', 'admin-fields', 'admin-automation', 'admin-connections', 'admin-import', 'admin-audit', 'admin-privacy',
          'home-alerts', 'sales-settings-page', 'production-floor-rules', 'finance-settings-page', 'people-settings', 'warehouse-locations', 'warehouse-shipping', 'warehouse-rules', 'planning-settings-page', 'purchasing-settings', 'quality-defects', 'quality-rules', 'compliance-settings', 'plant-settings',
        ],
      },
    ],
  },
])

/** The pages that are no row and no tab: where a person finds them. The search finds each of them too. */
export const ELSEWHERE: Readonly<Record<string, 'order'>> = Object.freeze({
  // On the order: when can it be ready, and its dates.
  'planning-promise': 'order',
  'planning-milestones': 'order',
})

// ---- made for one person ------------------------------------------------------------------------------------------------------------

const rowsOf = (nav: AreaNav): AreaNavItem[] => nav.areas.flatMap((area) => (area.sections ?? []).flatMap((section) => section.items))
const everyRow = (row: ShortRow): string[] => [...row.tabs.map((entry) => entry.row), ...(row.holds ?? []), ...(row.otherwise ?? []).map((entry) => entry.row)]

/** The tabs of a row this person has: what they may open, of the parts the company uses. */
const tabsFor = (row: ShortRow, open: ReadonlyMap<string, AreaNavItem>, uses: (part: Part) => boolean): { readonly tab: ShortTab; readonly page: AreaNavItem }[] =>
  row.part && !uses(row.part) ? [] : row.tabs.flatMap((entry) => (open.has(entry.row) && (!entry.part || uses(entry.part)) ? [{ tab: entry, page: open.get(entry.row)! }] : []))

/** What the row opens: its first tab, else what it is for the one who has none. */
const opensAt = (row: ShortRow, open: ReadonlyMap<string, AreaNavItem>, uses: (part: Part) => boolean): AreaNavItem | null => {
  const first = tabsFor(row, open, uses)[0]
  if (first) return first.tab.opens ? { ...first.page, href: first.tab.opens } : first.page
  return (row.otherwise ?? []).flatMap((entry) => ((!entry.part || uses(entry.part)) && open.has(entry.row) ? [open.get(entry.row)!] : []))[0] ?? null
}

/**
 * The short menu of one person. `today`: the rows they may open (`officeNavFor`), with keys for labels; what of it is not in this file (the
 * two-factor row) stays as it is, first. A row owns the addresses of all its pages, so the heading, the way back and the lit row are right.
 */
export function shortMenuOf(today: AreaNav, can: (right: string) => boolean, uses: (part: Part) => boolean): AreaNav {
  const open = new Map(rowsOf(today).map((row) => [row.id, row]))
  const known = new Set(SHORT_AREAS.flatMap((area) => area.rows.flatMap(everyRow)))
  const kept = today.areas.filter((area) => !(area.sections ?? []).some((section) => section.items.some((item) => known.has(item.id) || item.id in ELSEWHERE)))
  const areas = SHORT_AREAS.flatMap((area): AreaNavArea[] => {
    const items = area.rows.flatMap((row): AreaNavItem[] => {
      const first = row.who && !row.who.some(can) ? null : opensAt(row, open, uses)
      if (!first) return []
      const pages = [...new Set(everyRow(row))].flatMap((id) => (open.has(id) ? [open.get(id)!] : []))
      const counted = tabsFor(row, open, uses).find((entry) => entry.page.badge)?.page
      return [
        {
          id: `short-${row.id}`,
          label: `shell:short.row.${row.id}.label`,
          href: first.href,
          icon: row.icon,
          match: [...new Set(pages.flatMap((page) => [page.href, ...(page.match ?? [])]))].filter((address) => address !== first.href),
          ...(row.countInWords && counted?.ariaLabel ? { ariaLabel: counted.ariaLabel } : {}),
          ...(counted?.badge ? { badge: counted.badge, ...(counted.badgeTone ? { badgeTone: counted.badgeTone } : {}) } : {}),
        },
      ]
    })
    if (items.length === 0) return []
    return [
      {
        id: area.id,
        label: `shell:short.area.${area.id}`,
        href: items[0]!.href,
        icon: area.icon,
        phone: 'more',
        ...(area.badge && items.some((item) => item.badge === area.badge) ? { badge: area.badge } : {}),
        sections: [{ id: `short-${area.id}`, label: `shell:short.area.${area.id}`, hideLabel: true, noCrumb: true, items }],
      },
    ]
  })
  return { ...today, areas: [...kept, ...areas] }
}

/** The small words of a row of the short menu, by its id in the menu. */
export const shortSubKey = (itemId: string): string => `short.row.${itemId.replace(/^short-/, '')}.sub`

export interface PlaceTab {
  readonly id: string
  /** A message key, as the rows' labels. */
  readonly label: string
  readonly href: string
  readonly active: boolean
}

/** The tabs over a page: the pages of its row this person has. None for a row of one page, none on a page that is no tab or has its own. */
export function placeTabs(today: AreaNav, uses: (part: Part) => boolean, path: string): readonly PlaceTab[] {
  const here = findAreaNavPlace(today, path)?.item
  if (!here || (path.replace(/\/+$/, '') || '/') !== here.href) return []
  const row = SHORT_AREAS.flatMap((area) => area.rows).find((entry) => entry.tabs.some((each) => each.row === here.id))
  if (row?.tabsOnPage) return []
  const tabs = row ? tabsFor(row, new Map(rowsOf(today).map((item) => [item.id, item])), uses) : []
  if (tabs.length < 2 || !tabs.some((entry) => entry.page.id === here.id)) return []
  return tabs.map(({ tab: entry, page }) => ({ id: page.id, label: entry.label ?? page.label, href: page.href, active: page.id === here.id }))
}

/**
 * The heading of a page: the row's word when the page is one of its tabs ("Stock", its tab says "Deliveries"), else the page's own name;
 * and the area of the menu whose pages its button opens (null: the page is in none of the person's rows). All words are drawn already.
 */
export function shortHeadOf(menu: AreaNav, all: AreaNav, path: string): { readonly title: string; readonly area: AreaNavArea | null } | null {
  const page = findAreaNavPlace(all, path)
  const place = findAreaNavPlace(menu, path)
  const row = place?.item ? SHORT_AREAS.flatMap((area) => area.rows).find((entry) => `short-${entry.id}` === place.item!.id) : undefined
  const isTab = row !== undefined && (!page?.item || row.tabs.some((entry) => entry.row === page.item!.id))
  const title = isTab ? place!.item!.label : (page?.item?.label ?? place?.item?.label ?? page?.area.label)
  return title === undefined ? null : { title, area: place?.item ? place.area : null }
}

/** The area of the menu and the page an address belongs to, to remember as "used last"; null outside the menu. */
export function lastInMenu(menu: AreaNav, today: AreaNav, path: string): { readonly area: string; readonly page: string } | null {
  const place = findAreaNavPlace(menu, path)
  const page = findAreaNavPlace(today, path)?.item
  return place?.item && page ? { area: place.area.id, page: page.href } : null
}

/** What the icon of an area opens: the page used last in it while the person may still open it, else its first one. */
export function areaDoorOf(menu: AreaNav, today: AreaNav, last: Readonly<Record<string, string>>, area: AreaNavArea): string {
  const page = last[area.id]
  const still = page === undefined ? null : lastInMenu(menu, today, page)
  return still?.area === area.id && still.page === page ? page! : area.href
}

/** The report page of each area a person may open, and where the numbers are explained: the page Reports links them. Labels are keys. */
export function areaReportPages(today: AreaNav): readonly { readonly id: string; readonly label: string; readonly href: string }[] {
  const held = SHORT_AREAS.flatMap((area) => area.rows).find((row) => row.id === 'reports')?.holds ?? []
  const open = new Map(rowsOf(today).map((row) => [row.id, row]))
  return held.flatMap((id) => (open.has(id) ? [{ id, label: open.get(id)!.label, href: open.get(id)!.href }] : []))
}

/** Where a row of today stands in the short menu: the row of the menu, or the place outside it. Null: nowhere (the test forbids it). */
export function homeOf(rowId: string): { readonly row: string; readonly area: string; readonly part: Part | null } | { readonly place: string } | null {
  for (const area of SHORT_AREAS)
    for (const row of area.rows) {
      const own = row.tabs.find((entry) => entry.row === rowId)
      if (own || row.holds?.includes(rowId)) return { row: row.id, area: area.id, part: row.part ?? own?.part ?? null }
    }
  return rowId in ELSEWHERE ? { place: ELSEWHERE[rowId]! } : null
}
