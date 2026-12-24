/**
 * ISR v2 RE-1 — the ONE route table of the Replenishment area (board R00). Every row of the R00 menu is here once, in
 * menu order; the menu rows, the crumbs, the page title and the Cmd+K commands are derived from the rows that are `live`
 * (shared `fulfillment/_area/areaRoutes.ts`).
 *
 * A row is `live` only when its page exists and works (honest UI: no row leads to an empty page). The unit that builds a
 * page flips ONLY its own `live: true`, in its last commit. `replRoutes.vitest.test.ts` pins "live ⇔ page.tsx on disk".
 *
 * Every Replenishment page is the rebuilt one and draws in the Replenishment frame (RE-8 removed the old page).
 *
 * Crumbs follow the boards: "Fulfillment › Replenishment" on Suggestions, "› <row>" on the others; no group crumb.
 *
 * Not rows (R00 draws them in the menu, but they are not pages of this area): the "Send to FBA" link card (Outbound › FBA,
 * RULINGS O2) and "Elsewhere in Nexus" (Stock › Insights) — `REPL_MENU_LINKS`, drawn after
 * the area's groups through the shared `menuExtras`.
 *
 * Framework-free (no React): the tests import it in Node.
 */
import { Activity, BarChart3, CalendarDays, ClipboardList, ListChecks, Radar, SlidersHorizontal, Users } from 'lucide-react'
import type { AreaCounts } from '../../_area/areaNav'
import { areaPath, areaTable, type AreaDef, type AreaGroup, type AreaRoute } from '../../_area/areaRoutes'

export const REPL_ROOT = '/fulfillment/replenishment'
export const REPL_TITLE = 'Replenishment'
export const REPL_SUBTITLE = 'What to buy or make, how much, when'

export type ReplRouteId = 'suggestions' | 'purchaseOrders' | 'suppliers' | 'supplyDesk' | 'plan' | 'rules' | 'health' | 'insights'

export type ReplRouteGroup = 'work' | 'planRules' | 'runs'

/**
 * The menu counts: Suggestions, Purchase orders (to send) and Suppliers (with something to order) from the flow read (`GET …/replenishment/flow`); Health from RE-7; Supply
 * desk = Out + Critical from the supply read (FW-3, board X19 "Supply desk 23").
 */
export type ReplCountKey = 'toDecide' | 'toSend' | 'suppliers' | 'healthLate' | 'supplyDesk'

export type ReplRoute = AreaRoute<ReplRouteId, ReplRouteGroup, ReplCountKey>

const R = REPL_ROOT

/** Every R00 row, in menu order. */
export const REPL_ROUTES: readonly ReplRoute[] = [
  {
    id: 'suggestions', label: 'Suggestions', path: R, group: 'work', icon: ListChecks, frame: 'sheet',
    permission: 'replenishment.view', live: true, exact: true, count: 'toDecide', countTone: 'red',
    palette: {
      label: 'Go to Replenishment (suggestions)', chord: 'g r r',
      keywords: 'replenishment riassortimento riordino reorder forecast previsione recommendation raccomandazione suggestions',
    },
    morePalette: [
      { id: 'critical', label: 'Replenishment — Out or critical only', query: { supply: 'OUT,CRITICAL' }, keywords: 'critical critico urgent emergenza stockout' },
      { id: 'order-now', label: 'Replenishment — Order now', query: { filter: 'NEEDS_REORDER' }, keywords: 'awaiting review revisione reorder riordino pending in attesa' },
    ],
  },
  {
    id: 'purchaseOrders', label: 'Purchase orders', path: `${R}/purchase-orders`, group: 'work', icon: ClipboardList, frame: 'sheet',
    permission: 'po.view', live: true, count: 'toSend',
    palette: { label: 'Go to Purchase orders', chord: 'g u', keywords: 'po purchase order ordine acquisto fornitore supplier draft approve send receipt' },
    morePalette: [
      { id: 'late', label: 'Purchase orders — Late', query: { view: 'late' }, keywords: 'late ritardo overdue in ritardo' },
      { id: 'repeat', label: 'Purchase orders — Repeat orders', query: { view: 'repeat' }, keywords: 'template modello ricorrente recurring schedule repeat' },
      { id: 'new', label: 'New purchase order', query: { new: '1' }, keywords: 'create nuovo ordine new po' },
    ],
  },
  {
    // One page: what to order from each supplier, every supplier, what we make ourselves, products that do not exist yet.
    id: 'suppliers', label: 'Suppliers', path: `${R}/suppliers`, group: 'work', icon: Users, frame: 'sheet',
    permission: 'suppliers.view', live: true, count: 'suppliers',
    palette: { label: 'Go to Suppliers', keywords: 'supplier fornitore vendor container draft po contact cost price list lead time' },
    morePalette: [
      { id: 'all-suppliers', label: 'Suppliers — All suppliers', query: { view: 'all' }, keywords: 'vendor directory rubrica fornitori scorecard' },
      { id: 'made', label: 'Suppliers — Made in house (work orders)', query: { view: 'made' }, keywords: 'work order ordine di lavoro in-house produzione' },
      { id: 'new-products', label: 'Suppliers — New products', query: { view: 'new' }, keywords: 'development sviluppo sourcing sample campione new product quote preventivo' },
    ],
  },
  {
    // FBA v3 FW-3 (boards X19, X20): a view on Replenishment, right under Suggestions; own + Amazon, every page's next step.
    id: 'supplyDesk', label: 'Supply desk', path: `${R}/supply-desk`, group: 'work', icon: Radar, frame: 'sheet',
    permission: 'replenishment.view', live: true, count: 'supplyDesk', countTone: 'red',
    palette: {
      label: 'Go to the Supply desk (every SKU at risk, own and at Amazon)',
      keywords: 'supply desk at risk out critical low stockout esaurito fba amazon own next step',
    },
  },
  {
    id: 'plan', label: 'Plan', path: `${R}/plan`, group: 'planRules', icon: CalendarDays, frame: 'page',
    permission: 'replenishment.view', live: true,
    palette: { label: 'Go to Replenishment plan (what-if, cash flow, events)', keywords: 'scenario what-if simulazione cash flow events eventi promo' },
  },
  {
    id: 'rules', label: 'Rules', path: `${R}/rules`, group: 'planRules', icon: SlidersHorizontal, frame: 'page',
    permission: 'replenishment.view', live: true,
    palette: { label: 'Go to Replenishment rules (reorder, automation, auto-PO)', keywords: 'automation regole rules reorder point auto-po' },
  },
  {
    id: 'health', label: 'Health', path: `${R}/health`, group: 'runs', icon: Activity, frame: 'page',
    permission: 'replenishment.view', live: true, count: 'healthLate', countTone: 'yellow',
    palette: { label: 'Go to Replenishment health (nightly jobs, forecast bias)', keywords: 'health jobs cron forecast bias accuracy MAPE' },
  },
  {
    id: 'insights', label: 'Insights', path: `${R}/insights`, group: 'runs', icon: BarChart3, frame: 'page',
    permission: 'replenishment.view', live: true,
    palette: { label: 'Go to Replenishment insights', keywords: 'insights cannibalization cannibalizzazione accuracy abc' },
  },
]

/** The menu groups, in order (R00). No group shows as a crumb. */
export const REPL_GROUPS: readonly AreaGroup<ReplRouteGroup>[] = [
  { id: 'work', label: 'Replenishment', hideLabel: true, crumb: false },
  { id: 'planRules', label: 'Plan and rules', hideLabel: false, crumb: false },
  { id: 'runs', label: 'How it runs', hideLabel: false, crumb: false },
]

/** The R00 menu's links out of the area (workspace-free): a link card and three rows. Drawn once S gives the menu a slot. */
export const REPL_MENU_LINKS = {
  sendToFba: {
    group: 'Amazon', title: 'Send to FBA', href: '/fulfillment/outbound/fba?view=skus', action: 'Open Outbound › FBA',
    words: 'What to send, the shipments and the daily run live in Outbound.',
  },
  elsewhere: {
    group: 'Elsewhere in Nexus',
    rows: [
      { label: 'Stock › Insights', href: '/fulfillment/stock/insights' },
    ],
  },
} as const

/** The Replenishment area for the shared fulfillment frame (`fulfillment/_area`). */
export const REPL_AREA: AreaDef<ReplRouteId, ReplRouteGroup, ReplCountKey> = {
  key: 'replenishment', root: REPL_ROOT, title: REPL_TITLE, subtitle: REPL_SUBTITLE,
  routes: REPL_ROUTES, groups: REPL_GROUPS,
  menuExtras: [
    {
      id: 'amazon', label: REPL_MENU_LINKS.sendToFba.group,
      card: { title: REPL_MENU_LINKS.sendToFba.title, words: REPL_MENU_LINKS.sendToFba.words, action: REPL_MENU_LINKS.sendToFba.action, href: REPL_MENU_LINKS.sendToFba.href },
    },
    { id: 'elsewhere', label: REPL_MENU_LINKS.elsewhere.group, links: REPL_MENU_LINKS.elsewhere.rows.map(r => ({ label: r.label, href: r.href })) },
  ],
}


const TABLE = areaTable(REPL_AREA)

export type ReplCounts = AreaCounts<ReplCountKey>

export const replRoute = TABLE.route
export const liveReplRoutes = TABLE.liveRoutes
/** A row's address, workspace-free, with the query parts that have a value. */
export const replHref = TABLE.href
/** The path of a (workspace-free) address without its query, hash and trailing slash. */
export const replPath = areaPath
/** The LIVE menu row an address belongs to. None → undefined. */
export const findReplRoute = TABLE.find
export const replCrumbTrail = TABLE.crumbTrail
export const replTitle = TABLE.title
export const replFrame = TABLE.frame
/** The Cmd+K commands of the area: one per live row with a palette entry, in menu order (+ its view commands). */
export const replCommands = TABLE.commands

