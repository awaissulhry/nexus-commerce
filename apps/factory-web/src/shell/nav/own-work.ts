import { areaRailItems, type AreaNav, type AreaNavArea, type AreaNavItem } from '@nexus/ui/patterns/shell/index'

/**
 * The pages somebody works on every day, told by the right that work needs (to look at a page is not to work on it), in the order they are
 * needed. One list for three places: the areas of a person's own work stand first in the rail, the icon of an area opens the page with their
 * work in it, and an empty place of the phone's bar holds it. It gives no right and takes no page away.
 */
export const STOCK = '/warehouse/stock'

export interface OwnWork {
  readonly href: string
  readonly right: string
}

export const OWN_WORK: readonly OwnWork[] = Object.freeze([
  { href: '/planning/mrp', right: 'planning.schedule.manage' },
  { href: '/production/now', right: 'production.dispatch.manage' },
  // What to buy, what is ordered, what lies there and what came.
  { href: '/purchasing/requests', right: 'purchasing.manage' },
  { href: '/purchasing/orders', right: 'purchasing.manage' },
  { href: STOCK, right: 'purchasing.manage' },
  { href: '/warehouse/receipts', right: 'inventory.unplanned.decide' },
  { href: '/warehouse/ready-to-ship', right: 'shipping.manage' },
  { href: '/finance/invoices', right: 'invoices.manage' },
  { href: '/finance/payables', right: 'payables.manage' },
  { href: '/finance/bank', right: 'payments.bank.match' },
  { href: '/quality/check', right: 'quality.inspections.record' },
  { href: '/quality/ncr', right: 'quality.ncr.manage' },
  { href: '/compliance/status', right: 'compliance.certificates.manage' },
  { href: '/products/styles', right: 'product.styles.manage' },
  { href: '/products/materials', right: 'product.materials.manage' },
  { href: '/admin', right: 'companies.manage' },
  { href: '/people/employees', right: 'people.employees.manage' },
  { href: '/people/attendance', right: 'people.attendance.rollcall' },
  { href: '/plant/requests', right: 'plant.requests.triage' },
  { href: '/plant/jobs', right: 'plant.jobs.work' },
  { href: '/plant/machines', right: 'plant.machines.manage' },
  { href: '/plant/incidents', right: 'safety.incidents.manage' },
  { href: '/plant/health', right: 'safety.health.manage' },
])

/** What somebody does in an area that is not their work: they ask to buy, and read what became of it. */
const ASKS: readonly OwnWork[] = Object.freeze([{ href: '/purchasing/requests', right: 'purchasing.requests.ask' }])

type Can = (right: string) => boolean
const hrefsOf = (list: readonly OwnWork[], can: Can): string[] => list.filter((entry) => can(entry.right)).map((entry) => entry.href)

/** Whose work is the stock itself, and who writes no order: they only look at Orders, so Stock, the first of their own work, has its place in a bar that is full. */
const stockIsWork = (can: Can): boolean => can('inventory.adjust') && !can('orders.manage')
export const ownWorkOf = (can: Can): string[] => [...new Set([...(stockIsWork(can) ? [STOCK] : []), ...hrefsOf(OWN_WORK, can)])]

/** The pages an area's own address opens before its first row: their work there, else what they ask there. */
export const areaDoorsOf = (can: Can): string[] => [...new Set([...ownWorkOf(can), ...hrefsOf(ASKS, can)])]

const holds = (area: AreaNavArea, href: string): boolean => {
  const has = (item: AreaNavItem): boolean => item.href === href || (item.children ?? []).some(has)
  return (area.sections ?? []).some((section) => section.items.some(has))
}

/**
 * The person's areas with their own work first, Today before all. Who writes orders (the Owner, Sales) does something of everything: they keep
 * the approved order, and so does who only looks.
 */
export function workFirst(nav: AreaNav, can: Can): AreaNav {
  const own = can('orders.manage') ? [] : ownWorkOf(can)
  const place = (area: AreaNavArea): number => {
    if (area.id === 'home') return -1
    const at = own.findIndex((href) => holds(area, href))
    return at < 0 ? own.length : at
  }
  return { ...nav, areas: nav.areas.map((area, at) => ({ area, at, place: place(area) })).sort((a, b) => a.place - b.place || a.at - b.at).map(({ area }) => area) }
}

/**
 * A second page of one area with an icon of its own, right under the area's: who matches the bank does it every day, beside the invoices.
 * The area stays one. Who writes orders keeps the approved icons.
 */
const SECOND: readonly OwnWork[] = Object.freeze([{ href: '/finance/bank', right: 'payments.bank.match' }])
export const secondDoorsOf = (can: Can): string[] => (can('orders.manage') ? [] : hrefsOf(SECOND, can))

export interface RailRow {
  readonly areaId: string
  readonly label: string
  readonly href: string
  readonly Icon: AreaNavArea['icon']
  readonly badge?: number
}

/** The icons of the menu, top to bottom: each area opens its door (`doorOf`), and a second page stands under its area. Two icons never open one page. */
export function railRowsOf(menu: AreaNav, seconds: readonly string[], doorOf: (area: AreaNavArea) => string, count?: (badge: string) => number | undefined): RailRow[] {
  return areaRailItems(menu, count).flatMap((row, at) => {
    const area = menu.areas[at]!
    const under = (area.sections ?? []).flatMap((section) => section.items).filter((item) => seconds.includes(item.href))
    const door = doorOf(area)
    return [{ ...row, areaId: area.id, href: under.some((item) => item.href === door) ? area.href : door }, ...under.map((item) => ({ areaId: area.id, label: item.label, href: item.href, Icon: item.icon ?? area.icon }))]
  })
}

/** The icon that is lit: the second page's on its page and the pages under it, else the area's. */
export const litRowOf = (area: AreaNavArea, item: AreaNavItem | undefined, seconds: readonly string[]): string => (item && seconds.includes(item.href) ? item.href : area.href)
