'use client'

import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { useRouter, usePathname } from '@/lib/workspaces/navigation'
import type { useRouter as useRouterType } from 'next/navigation'
import {
  Search,
  Package,
  FileText,
  Layers,
  Upload,
  Boxes,
  Activity,
  ClipboardList,
  History,
  FileEdit,
  Warehouse,
  Keyboard,
  Plus,
  RefreshCw,
  Truck,
  ShieldAlert,
  ArrowRightLeft,
  AlertTriangle,
  Sparkles,
  Beaker,
  Snowflake,
  Globe,
  Cable,
  User,
  type LucideIcon,
} from 'lucide-react'
import { cn } from '@/lib/utils'
import { isAppleKeyboard } from '@/lib/apple-keyboard'
import { Kbd } from '@/design-system/primitives/Kbd'
import { Modal } from '@/design-system/components'
import { PageShortcuts } from './PageShortcuts'
import { lookFurther, paletteFound, type PaletteGroup } from './paletteSearch'
import styles from './CommandPalette.module.css'
import { getBackendUrl } from '@/lib/backend-url'
import { listingWindowHref } from '@/app/listings/_readiness/readinessScope'
import { outboundCommands } from '@/app/fulfillment/outbound/_lib/outboundRoutes'
import { inboundCommands } from '@/app/fulfillment/inbound/_lib/inboundRoutes'
import { messagesCommands } from '@/app/messages/_lib/messagesRoutes'
import { ordersCommands } from '@/app/orders/_lib/ordersRoutes'
import { returnsCommands } from '@/app/fulfillment/returns/_lib/returnsRoutes'
import { todayCommands } from '@/app/_today/todayRoutes'
import { insightsCommands } from '@/app/insights/_lib/insightsRoutes'
import { calendarCommands } from '@/app/marketing/calendar/_lib/calendarRoutes'
import { contentCommands } from '@/app/marketing/content/_lib/contentRoutes'
import { pricingCommands } from '@/app/pricing/_lib/pricingRoutes'
import { channelsCommands } from '@/app/channels/_lib/channelsRoutes'
import { PERSONAL, settingsCommands } from '@/app/settings/_lib/settingsRoutes'
import { adsCommands } from '@/app/marketing/ads/_frame/menu'
import { orderHref } from '@/app/fulfillment/outbound/_lib/orderParam'
import { CHANNEL_LABEL, channelWords } from '@/app/fulfillment/outbound/_lib/outboundWords'
import type { StudioTabId } from '@/app/products/[id]/edit/_studio/types'
import { navPagePermission } from '@/lib/auth/nav-permissions'
import { useAuth } from '@/lib/auth/AuthProvider'
import { useProfileScope } from '@/app/_shared/ProfileScope'

type AppRouter = ReturnType<typeof useRouterType>

export interface Command {
  id: string
  label: string
  /** Which one it is, small beside the label and never cut: "Amazon IT", "ships today". Eight listings of one product read the same without it. */
  note?: string
  icon: LucideIcon
  /** Comma-separated extra keywords for fuzzy matching, e.g. for
   *  "Refresh page" we want "reload" / "fetch" to also match. */
  keywords?: string
  group: PaletteGroup
  /** Either href (navigate) or run (callback). One must be set. */
  href?: string
  run?: (router: AppRouter) => void
  /** Optional Linear-style chord (e.g. 'g p' for "go to products"). */
  chord?: string
  /** The command's own permission (an Outbound row's API read rule, e.g. carriers.manage), on top of its page's. */
  permission?: string
  /** If set, the command only shows in the "On this page" group when
   *  the current pathname matches. Use a string for exact match or
   *  a RegExp for prefix-style matching. */
  contextPath?: string | RegExp
  /** The right that has a better line for the same thing: who holds it does not see this one. */
  unless?: string
}

/**
 * May this person run the command? Like the app rail (and the Outbound menu): its own permission, and the page
 * permission of where it goes (navPagePermission). A command without an address (a page action) needs only its own.
 */
export function commandAllowed(cmd: Command, has: (permission: string) => boolean): boolean {
  const page = cmd.href ? navPagePermission(cmd.href.split(/[?#]/)[0]) : null
  return (!cmd.permission || has(cmd.permission)) && (page === null || has(page)) && !(cmd.unless && has(cmd.unless))
}

/** A listing that is on sale says nothing more; the others say what they are. */
const LISTING_STATE: Record<string, string | undefined> = { DRAFT: 'draft', INACTIVE: 'not on sale', ENDED: 'ended', ERROR: 'has an error' }

/** A pending order the palette's order search found (GET /api/fulfillment/outbound/pending-orders?search=). */
export type PendingOrderHit = {
  id: string
  channel: string
  marketplace: string | null
  channelOrderId: string
  customerName: string
  urgency: string
  shipByDate: string | null
  totalPrice: number
  currencyCode: string | null
}

/** Outbound v2: an order number found by the palette opens the Ship queue with that order's popup (?order=<id>). */
export function pendingOrderCommand(o: PendingOrderHit): Command {
  const due = o.urgency === 'OVERDUE' ? 'late' : o.urgency === 'TODAY' ? 'ships today' : null
  return {
    id: `pending-${o.id}`,
    label: `${o.channelOrderId} · ${o.customerName}`,
    icon: Package,
    group: 'Pending orders',
    note: [channelWords(o.channel, o.marketplace), due].filter(Boolean).join(' · '),
    href: orderHref('/fulfillment/outbound', o.id),
  }
}

/** From the product on screen to an address about it, in the same business (`/w/…` stays in front). */
const goFromProduct = (to: (id: string) => string) => {
  const [, business = '', id] = /^(\/w\/[^/]+)?\/products\/([^/]+)\/edit/.exec(window.location.pathname) ?? []
  if (id) window.location.assign(`${business}${to(id)}`)
}

/** A line that stands only in the studio of a product. `/products/<id>/edit` itself always leads there. */
const inStudio = (id: string, label: string, icon: LucideIcon, tab: StudioTabId, keywords: string): Command => ({
  id: `page-studio-${id}`, label, icon, group: 'On this page', contextPath: /^\/products\/[^/]+\/edit\/studio(\/|\?|$)/, keywords,
  run: () => goFromProduct((product) => `/products/${product}/edit/studio?tab=${tab}`),
})

/**
 * Names that people still type: those of the menu before December 2026, and of pages that are a part of another page now. They are search
 * words of the line that leads there today, by its address.
 */
const OLD_NAMES: Readonly<Record<string, string>> = {
  '/products': 'catalog items articles variations barcodes catalogo prodotti',
  '/listings': 'amazon ebay shopify etsy italy germany france spain marketplaces offers inserzioni',
  '/messages': 'inbox posta',
  '/channels': 'inbox sync health',
  '/channels/activity': 'listing push queue outbox sync logs',
  '/catalog/organize': 'organize organise group parents children variations famiglie organizza',
  '/products?view=unfinished': 'drafts draft not finished incomplete bozze',
  '/products/texts': 'ai listing generate generator',
  '/listings?view=missing': 'gap analysis gaps missing listings coverage',
  '/bulk-operations': 'bulk operations mass edit',
  '/insights/profit': 'profit & cost',
  '/insights/tax': 'invoices reports exports accountant takings corrispettivi iva fatture commercialista',
  '/marketing/content': 'images pictures media',
  '/marketing/ads/dashboard': 'ads console',
}
const withOldNames = (c: Command): Command => (c.href && OLD_NAMES[c.href] ? { ...c, keywords: [c.keywords, OLD_NAMES[c.href]].filter(Boolean).join(' ') } : c)

const LINES: Command[] = [
  // Navigation
  { id: 'goto-products', label: 'Go to Products', icon: Package, href: '/products', group: 'Navigation', chord: 'g p' },
  { id: 'goto-listings', label: 'Go to Listings', icon: Boxes, href: '/listings', group: 'Navigation', chord: 'g l' },
  // Today, and Orders with its three pages (g o = Needs you), each from its route table.
  ...todayCommands().map((c): Command => ({ ...c, group: 'Navigation' })),
  ...ordersCommands().map((c): Command => ({ ...c, group: 'Navigation' })),
  ...returnsCommands().map((c): Command => ({ ...c, group: 'Navigation' })),
  ...pricingCommands().map((c): Command => ({ ...c, group: 'Navigation' })),
  { id: 'goto-stock', label: 'Go to Stock', icon: Warehouse, href: '/fulfillment/stock', group: 'Navigation', chord: 'g s' },
  { id: 'goto-pos', label: 'Go to Purchase orders (every order and its next step)', icon: FileEdit, href: '/fulfillment/replenishment/purchase-orders', group: 'Navigation', chord: 'g u', keywords: 'po purchase order ordine acquisto supplier fornitore' },
  // PO.18 — deep navigation into the PO workspace lenses.
  { id: 'pos-create', label: 'New purchase order', icon: FileEdit, href: '/fulfillment/replenishment/purchase-orders?new=1', group: 'Replenishment', keywords: 'po create draft new ordine acquisto nuovo bozza' },
  { id: 'pos-late', label: 'Late POs', icon: Activity, href: '/fulfillment/replenishment/purchase-orders?view=late', group: 'Replenishment', keywords: 'po purchase order late overdue ritardo scaduto fornitore' },
  { id: 'pos-awaiting-approval', label: 'POs that wait for a yes', icon: FileEdit, href: '/fulfillment/replenishment/purchase-orders?view=to-send&state=waits_for_yes', group: 'Replenishment', keywords: 'po approval review attesa approvazione' },
  { id: 'pos-drafts', label: 'PO drafts', icon: FileEdit, href: '/fulfillment/replenishment/purchase-orders?view=to-send', group: 'Replenishment', keywords: 'po draft bozza' },
  { id: 'pos-received', label: 'Recently received POs', icon: Activity, href: '/fulfillment/replenishment/purchase-orders?view=received', group: 'Replenishment', keywords: 'po received ricevuto' },
  // Outbound v2 — one command per live Outbound page, from the area's route table (keeps g f, g k). Carriers, Warehouse
  // routing and FNSKU labels live there; their old addresses redirect (fulfillment/_area/moves.cjs).
  ...outboundCommands().map((c): Command => ({ ...c, group: 'Navigation' })),
  ...inboundCommands().map((c): Command => ({ ...c, group: 'Navigation' })),
  // Messages — one command per page of the area, from its route table.
  ...messagesCommands().map((c): Command => ({ ...c, group: 'Navigation' })),
  // Insights — one command per tab, and a few into a view of it.
  ...insightsCommands().map((c): Command => ({ ...c, group: 'Navigation' })),
  // Nexus Advertising — one command per page, from its menu (marketing/ads/_frame/menu.ts).
  ...adsCommands().map((c): Command => ({ ...c, group: 'Navigation' })),
  { id: 'goto-cycle-count', label: 'Go to Stock Counts (physical inventory)', icon: ClipboardList, href: '/fulfillment/stock/counts', group: 'Navigation' },
  { id: 'goto-recalls', label: 'Go to Lots & recalls (GPSR compliance)', icon: ShieldAlert, href: '/fulfillment/stock/lots?view=recalls', group: 'Navigation', keywords: 'recall richiamo gpsr lot batch defect compliance safety helmet agv' },
  { id: 'goto-stock-transfers', label: 'Go to Stock Transfers (inter-location)', icon: ArrowRightLeft, href: '/fulfillment/stock/transfers', group: 'Navigation', keywords: 'transfer trasferimenti location move' },
  { id: 'goto-stock-reservations', label: 'Go to Stock Reserved (active holds)', icon: Boxes, href: '/fulfillment/stock/reserved', group: 'Navigation', keywords: 'reservations prenotazioni hold cart pending order' },
  { id: 'goto-stockouts', label: 'Go to Stock Insights (stockouts, slow movers, write-offs)', icon: AlertTriangle, href: '/fulfillment/stock/insights?view=stockouts', group: 'Navigation', keywords: 'stockout esauriti out of stock loss revenue margin' },
  { id: 'goto-stock-analytics', label: 'Go to Stock Valuation (value, turnover, year-end)', icon: Activity, href: '/fulfillment/stock/valuation', group: 'Navigation', keywords: 'turnover rotazione doh abc rimanenze fiscal year-end valutazione' },
  // CS.3 — channel→us inbound drift triage queue (Stock sync › Drift tab).
  { id: 'goto-channel-drift', label: 'Go to Channel Stock Drift (inbound triage queue)', icon: Cable, href: '/fulfillment/stock/sync-control?tab=drift', group: 'Navigation', keywords: 'channel drift shopify ebay amazon inbound reconcile pending review apply ignore drift canale shopify ebay riallineamento stock divergenza' },
  // LP.1 — lots dashboard (FEFO + expiry filters).
  { id: 'goto-stock-lots', label: 'Go to Lots (FEFO, expiry, supplier ref)', icon: Cable, href: '/fulfillment/stock/lots', group: 'Navigation', keywords: 'lots lot batch fefo expiry scadenza supplier ref recall traceability' },
  // Stock subpages — wayfinding for surfaces that operators reach
  // through the Stock area menu; Cmd+K coverage for anywhere-to-here.
  { id: 'goto-stock-import', label: 'Go to Stock Import (CSV upload)', icon: Upload, href: '/fulfillment/stock/import', group: 'Navigation', keywords: 'import csv upload stock inventory carico file import csv' },
  { id: 'goto-shopify-locations', label: 'Go to Shopify Locations (multi-warehouse mapping)', icon: Boxes, href: '/fulfillment/stock/locations?view=shopify', group: 'Navigation', keywords: 'shopify location warehouse multi mapping discover sync sedi mappatura' },
  { id: 'goto-fba-pan-eu', label: 'Go to FBA Pan-EU (cross-marketplace distribution)', icon: Globe, href: '/fulfillment/stock/amazon-fba', group: 'Navigation', keywords: 'fba pan-eu pan eu distribution rebalance amazon IT DE FR ES NL trasferimento amazon paneu' },
  { id: 'goto-replenishment', label: 'Go to Replenishment (forecast, recommendations, automation)', icon: RefreshCw, href: '/fulfillment/replenishment', group: 'Navigation', chord: 'g e', keywords: 'replenishment riassortimento riordino reorder forecast previsione recommendation raccomandazione automation automazione' },
  { id: 'goto-replen-critical', label: 'Replenishment — Critical only', icon: AlertTriangle, href: '/fulfillment/replenishment?filter=CRITICAL', group: 'Replenishment', keywords: 'critical critico urgent emergenza stockout' },
  { id: 'goto-replen-needs-reorder', label: 'Replenishment — Awaiting review', icon: ClipboardList, href: '/fulfillment/replenishment?filter=NEEDS_REORDER', group: 'Replenishment', keywords: 'awaiting review revisione reorder riordino pending in attesa' },
  { id: 'goto-replen-automation', label: 'Replenishment — Automation rules', icon: Sparkles, href: '/fulfillment/replenishment/rules?tab=automation', group: 'Replenishment', keywords: 'automation regole rules templates auto-approve auto-PO emergency stockout overstock spike' },
  { id: 'goto-replen-scenarios', label: 'Replenishment — What-if scenarios', icon: Beaker, href: '/fulfillment/replenishment/plan?tab=what-if', group: 'Replenishment', keywords: 'scenario what-if simulazione promo black friday lead time disruption supplier swap' },
  { id: 'goto-replen-slow-movers', label: 'Replenishment — Slow-movers / dead-stock', icon: Snowflake, href: '/fulfillment/stock/insights?view=slow-movers', group: 'Replenishment', keywords: 'slow mover dead stock dormant ferma capitale immobilizzato write-off markdown' },
  { id: 'goto-replen-pan-eu', label: 'Replenishment — Pan-EU rebalance (FBA)', icon: Globe, href: '/fulfillment/stock/amazon-fba', group: 'Replenishment', keywords: 'pan-eu fba distribution rebalance riequilibrio marketplace IT DE FR ES NL transfer' },
  { id: 'pos-repeat', label: 'Repeat orders (saved lists, schedules)', icon: RefreshCw, href: '/fulfillment/replenishment/purchase-orders?view=repeat', group: 'Replenishment', keywords: 'template modello ricorrente recurring schedule repeat' },
  { id: 'goto-suppliers', label: 'Suppliers — what to order from each', icon: Activity, href: '/fulfillment/replenishment/suppliers', group: 'Replenishment', keywords: 'supplier fornitore by supplier container moq' },
  { id: 'goto-new-products', label: 'New products (ideas, samples, factories)', icon: Sparkles, href: '/fulfillment/replenishment/suppliers?view=new', group: 'Replenishment', keywords: 'development sviluppo sourcing sample campione quote preventivo factory pack' },
  { id: 'goto-replen-supplier-spend', label: 'Suppliers — All suppliers, by spend', icon: Activity, href: '/fulfillment/replenishment/suppliers?view=all', group: 'Replenishment', keywords: 'supplier fornitore spend spesa commitment impegno PO ordine purchase order analytics' },
  { id: 'goto-replen-forecast-bias', label: 'Replenishment — Forecast bias (over/under)', icon: Activity, href: '/fulfillment/replenishment/health', group: 'Replenishment', keywords: 'bias overforecast underforecast accuracy MAPE percent error calibrated previsione errore segno' },
  { id: 'goto-replen-cannibalization', label: 'Replenishment — Cannibalization (new launch impact)', icon: ArrowRightLeft, href: '/fulfillment/replenishment/insights', group: 'Replenishment', keywords: 'cannibalization cannibalizzazione substitute substitute substitution sostituzione new launch lancio impact velocity drop' },
  // Channels (accounts, activity, field mapping) and Settings: one command per page, from their route tables. The old chords keep
  // their meaning: g i the problems, g a who changed what, g h the jobs.
  ...channelsCommands().map((c): Command => ({ ...c, group: 'Navigation', ...(c.href === '/channels' ? { chord: 'g i' } : c.id.endsWith('jobs') ? { chord: 'g h' } : {}) })),
  // Catalog actions
  { id: 'catalog-organize', label: 'Families: put sizes under a parent', icon: Layers, href: '/catalog/organize', group: 'Catalog', chord: 'g c' },
  { id: 'wizard-drafts', label: 'Products that are not finished', icon: FileEdit, href: '/products?view=unfinished', group: 'Catalog', chord: 'g d' },
  { id: 'ai-texts', label: 'AI texts: write what is empty', icon: FileEdit, href: '/products/texts', group: 'Catalog' },
  { id: 'not-listed-yet', label: 'Not listed yet: products that are missing on a place', icon: Layers, href: '/listings?view=missing', group: 'Catalog' },
  { id: 'bulk-upload', label: 'Edit products in bulk', icon: Upload, href: '/bulk-operations', group: 'Catalog', chord: 'g b' },
  { id: 'bulk-history', label: 'View bulk operations history', icon: History, href: '/bulk-operations/history', group: 'Catalog', chord: 'g j' },
  // W14.4 — palette entries for the W9-W13 bulk surfaces.
  {
    id: 'bulk-imports',
    label: 'Bulk imports — wizard + scheduled feeds',
    icon: Upload,
    href: '/bulk-operations/imports',
    group: 'Catalog',
    keywords: 'import csv xlsx scheduled feed url ftp wizard column-mapping importazioni',
  },
  {
    id: 'bulk-exports',
    label: 'Bulk exports — CSV / XLSX / JSON / PDF',
    icon: History,
    href: '/bulk-operations/exports',
    group: 'Catalog',
    keywords: 'export csv xlsx json pdf wizard column scope download esportazioni',
  },
  {
    id: 'bulk-automation',
    label: 'Bulk automation — rules + triggers',
    icon: FileEdit,
    href: '/bulk-operations/automation',
    group: 'Catalog',
    keywords: 'automation rule trigger condition action regola automazione bulk',
  },
  {
    id: 'bulk-schedules',
    label: 'Bulk schedules — recurring + one-time',
    icon: History,
    href: '/bulk-operations/schedules',
    group: 'Catalog',
    keywords: 'schedule cron recurring scheduled bulk action pianificazione',
  },
  // Content — one command per tab of the page, from its route table.
  ...contentCommands().map((c): Command => ({ ...c, group: 'Marketing' })),
  ...calendarCommands().map((c): Command => ({ ...c, group: 'Marketing' })),
  // The old page of the text rules. It stays until "AI texts for many products, with a check first" has its page.
  { id: 'goto-marketing-automation', label: 'Go to AI text rules (old page)', icon: Sparkles, href: '/marketing/automation', group: 'Marketing', keywords: 'marketing automation rules ai texts write fill missing translate many products run now' },
  { id: 'goto-marketing-automation-history', label: 'AI text rules: what ran', icon: History, href: '/marketing/automation/history', group: 'Marketing', keywords: 'marketing automation history executions runs log' },

  // System
  ...settingsCommands().map((c): Command => ({ ...c, group: 'System', ...(c.href === '/settings/history' ? { chord: 'g a' } : {}) })),
  // Everybody has a password and a two-step sign-in, also who may not open Settings: the same page, without a business around it.
  { id: 'settings-my-own', label: 'My account: name, password, two-step sign-in', icon: User, href: PERSONAL, group: 'System', unless: 'pages.settings', keywords: 'settings profile photo 2fa recovery codes sessions sign out logout alerts notifications security' },
  // BV.3 / AET.3 — admin AI surface gained brand voices + acceptance
  // counters this engagement; surface it directly so the operator
  // doesn't have to dig through the sidebar.
  // U.11 — Actions: non-navigation commands that *do* things. Keep
  // them generic enough to be available everywhere (no contextPath);
  // page-specific actions go below in PAGE_COMMANDS.
  {
    id: 'action-new-product',
    label: 'Create new product',
    icon: Plus,
    // Opens the Products page's New product dialog (a DRAFT, then its studio).
    href: '/products?new=1',
    group: 'Action',
    keywords: 'add create draft sku item',
    chord: 'g n',
  },
  {
    id: 'action-upload-csv',
    label: 'Upload products via CSV',
    icon: Upload,
    href: '/products/catalog-transfer?tab=sources',
    group: 'Action',
    keywords: 'import bulk spreadsheet',
  },
  {
    id: 'action-show-shortcuts',
    label: 'Show keyboard shortcuts',
    icon: Keyboard,
    run: () => {
      window.dispatchEvent(new CustomEvent('nexus:open-shortcut-help'))
    },
    group: 'Action',
    keywords: 'help kbd hotkey reference',
  },
]
export const COMMANDS: Command[] = LINES.map(withOldNames)

/**
 * U.11 — page-scoped commands. Surfaced in an "On this page" group
 * when the current pathname matches `contextPath`. They're emitted
 * as window events so the page itself can pick them up without the
 * palette knowing the page's internals.
 *
 * Adding a new page's commands is one entry below — the page just
 * needs to listen for the matching event name.
 */
export const PAGE_COMMANDS: Command[] = [
  // R1.3 — returns commands. Surface only when we're on the returns
  // workspace; the page listens for these events and handles them
  // locally (no router reach-around).
  {
    id: 'page-returns-new',
    label: 'New return',
    icon: Plus,
    run: () => window.dispatchEvent(new CustomEvent('nexus:returns:new')),
    group: 'On this page',
    contextPath: /^\/fulfillment\/returns(\/|\?|$)/,
    keywords: 'create rma',
  },
  {
    id: 'page-returns-export',
    label: 'Export returns as CSV',
    icon: FileText,
    run: () => window.dispatchEvent(new CustomEvent('nexus:returns:export')),
    group: 'On this page',
    contextPath: /^\/fulfillment\/returns\/all(\?|$)/,
    keywords: 'download csv export',
  },
  {
    id: 'page-returns-focus-search',
    label: 'Search returns…',
    icon: Search,
    run: () => window.dispatchEvent(new CustomEvent('nexus:returns:focus-search')),
    group: 'On this page',
    contextPath: /^\/fulfillment\/returns(\/all)?(\?|$)/,
    keywords: 'find query rma',
  },
  {
    id: 'page-returns-show-pending',
    label: 'Show the returns on the way',
    icon: ClipboardList,
    run: () => window.dispatchEvent(new CustomEvent('nexus:returns:filter-pending')),
    group: 'On this page',
    contextPath: /^\/fulfillment\/returns(\/|\?|$)/,
    keywords: 'filter pending awaiting transit',
  },
  // The parts of the product on screen: the studio's own tabs, its row in Listings and its sheet to print.
  inStudio('information', 'Jump to Information', FileText, 'sheet', 'master identity sku name brand description bullets keywords translation language lingue traduzioni'),
  inStudio('matrix', 'Jump to Matrix (prices and stock of every size)', Boxes, 'matrix', 'variant grid size color price pricing stock inventory bulk'),
  inStudio('variants', 'Jump to Variants', Boxes, 'variants', 'variations child sku size color'),
  inStudio('images', 'Jump to Media', FileText, 'images', 'image photo gallery upload immagini foto'),
  inStudio('errors', 'Jump to Needs attention', ClipboardList, 'errors', 'problems errors missing red dot'),
  inStudio('activity', 'Jump to Activity', History, 'activity', 'history audit log before after undo'),
  { ...inStudio('markets', 'Open this product in all markets', FileText, 'sheet', 'datasheet papers certificates ready markets'), run: () => goFromProduct((id) => `/listings?product=${id}`) },
  { ...inStudio('print', 'Print the product sheet', FileText, 'sheet', 'print pdf spec sheet scheda tecnica datasheet'), run: () => goFromProduct((id) => `/products?print=sheet&ids=${id}`) },
]

/**
 * Chord shortcut registry — extracted from COMMANDS so the keydown
 * handler can do an O(1) lookup. e.g. { 'g p': cmd-instance }. We
 * store the whole command (not just href) because U.11 added
 * run-callback commands which can also be chord-bound.
 */
const CHORD_TO_CMD: Record<string, Command> = COMMANDS.reduce((acc, cmd) => {
  if (cmd.chord && (cmd.href || cmd.run)) acc[cmd.chord] = cmd
  return acc
}, {} as Record<string, Command>)

/**
 * Window of time (ms) we wait between the leader key (e.g. 'g') and
 * the second key. Long enough to feel forgiving, short enough that a
 * stray 'g' followed seconds later doesn't accidentally navigate.
 */
const CHORD_TIMEOUT_MS = 1500

export default function CommandPalette() {
  const [open, setOpen] = useState(false)
  const [helpOpen, setHelpOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [activeIdx, setActiveIdx] = useState(0)
  const router = useRouter()
  const pathname = usePathname()
  const inputRef = useRef<HTMLInputElement | null>(null)
  const listId = useId()

  // U.2 — remote listing search. When the operator types 3+ chars in
  // the palette (and the palette is open), fire `/api/listings?search=`
  // with a 200ms debounce; matches show as a `Listings` group at the
  // top of results. Click → that listing's window on the Listings page
  // (/listings?listing={id}). Cheap by design: pageSize=8 cap,
  // request cancelled by the next keystroke via AbortController.
  type ListingHit = {
    id: string
    channel: string
    marketplace: string
    listingStatus: string
    price: number | null
    currency: string | null
    product: { sku: string; name: string }
  }
  const [remoteListings, setRemoteListings] = useState<ListingHit[]>([])
  const [remoteLoading, setRemoteLoading] = useState(false)
  // O.62 — remote shipment search. Same debounce/cancel pattern as
  // listings; runs in parallel against the fulfillment search
  // endpoint. Surfaces shipments by tracking number, channel order
  // id, customer name/email, or SKU — anywhere in the app the
  // operator can hit Cmd+K and jump straight to a shipment.
  type ShipmentHit = {
    id: string
    orderId: string | null
    status: string
    carrierCode: string
    trackingNumber: string | null
    createdAt: string
    order: {
      channel: string
      marketplace: string | null
      channelOrderId: string
      customerName: string
      shipByDate: string | null
    } | null
  }
  const [remoteShipments, setRemoteShipments] = useState<ShipmentHit[]>([])
  // O.90 — remote pending-order search. O.62 covers shipments
  // (anything that's been packed or in flight); pending orders
  // (not yet shipped) were unsearchable from Cmd+K. Operators
  // looking up a brand-new Amazon order from yesterday couldn't
  // find it. Reuses the existing /outbound/pending-orders endpoint
  // which already accepts q.search across channelOrderId / customer
  // name / email / SKU.
  const [remotePending, setRemotePending] = useState<PendingOrderHit[]>([])
  // A product is found by its SKU, name or barcode, also when it stands on no channel.
  const [remoteProducts, setRemoteProducts] = useState<Array<{ id: string; sku: string; name: string }>>([])
  useEffect(() => {
    if (!open) {
      setRemoteListings([])
      setRemoteShipments([])
      setRemotePending([])
      setRemoteProducts([])
      return
    }
    const q = query.trim()
    if (q.length < 3) {
      setRemoteListings([])
      setRemoteShipments([])
      setRemotePending([])
      setRemoteProducts([])
      return
    }
    const controller = new AbortController()
    const t = setTimeout(async () => {
      setRemoteLoading(true)
      try {
        const [listingsRes, shipmentsRes, pendingRes, productsRes] = await Promise.all([
          fetch(
            `${getBackendUrl()}/api/listings?search=${encodeURIComponent(q)}&pageSize=8&sortBy=updatedAt&sortDir=desc`,
            { cache: 'no-store', signal: controller.signal },
          ).catch(() => null),
          fetch(
            `${getBackendUrl()}/api/fulfillment/shipments/search?q=${encodeURIComponent(q)}&limit=8`,
            { cache: 'no-store', signal: controller.signal },
          ).catch(() => null),
          fetch(
            `${getBackendUrl()}/api/fulfillment/outbound/pending-orders?search=${encodeURIComponent(q)}&pageSize=8`,
            { cache: 'no-store', signal: controller.signal },
          ).catch(() => null),
          fetch(
            `${getBackendUrl()}/api/products/search?search=${encodeURIComponent(q)}&limit=8`,
            { cache: 'no-store', signal: controller.signal },
          ).catch(() => null),
        ])
        // A newer query (or closing) aborted these: keep the lists the newer run will set.
        if (controller.signal.aborted) return
        if (listingsRes?.ok) {
          const data = await listingsRes.json()
          setRemoteListings(Array.isArray(data?.listings) ? data.listings : [])
        } else {
          setRemoteListings([])
        }
        if (shipmentsRes?.ok) {
          const data = await shipmentsRes.json()
          setRemoteShipments(Array.isArray(data?.items) ? data.items : [])
        } else {
          setRemoteShipments([])
        }
        if (pendingRes?.ok) {
          const data = await pendingRes.json()
          setRemotePending(Array.isArray(data?.items) ? data.items : [])
        } else {
          setRemotePending([])
        }
        const found = productsRes?.ok ? await productsRes.json() : null
        setRemoteProducts(Array.isArray(found?.items) ? found.items : [])
      } catch {
        /* AbortError + network failures: silent — palette UX shouldn't crash. */
      } finally {
        // A newer question is on its way: it says itself when it is done.
        if (!controller.signal.aborted) setRemoteLoading(false)
      }
    }, 200)
    return () => {
      clearTimeout(t)
      controller.abort()
    }
  }, [open, query])

  // U.11 — execute a command. Either navigates (href) or runs the
  // callback; both paths close the palette so the user lands on the
  // resulting view immediately. Centralised here so click and Enter
  // share one code path.
  const runCommand = (cmd: Command) => {
    if (cmd.href) {
      router.push(cmd.href)
    } else if (cmd.run) {
      cmd.run(router)
    }
    setOpen(false)
  }
  // Chord state — when the user presses a leader key like 'g', the
  // next key within CHORD_TIMEOUT_MS forms the chord. Tracked in a
  // ref so the handler stays stable across renders.
  const chordLeader = useRef<string | null>(null)
  const chordTimer = useRef<number | null>(null)

  // Global keyboard handler:
  //   ⌘K          — open palette (toggle)
  //   Escape      — close palette / help
  //   ?           — open shortcut help (when not typing)
  //   /           — focus active page's search input (dispatches
  //                 nexus:focus-search; pages may listen)
  //   ⌘P/⌘L/⌘O/⌘, — direct nav (legacy)
  //   g <letter>  — Linear-style chord nav (g p / g l / g o / g c …)
  // All shortcuts are skipped when focus is in an input/textarea/
  // contenteditable so they don't hijack typing.
  useEffect(() => {
    const isTypingTarget = (target: EventTarget | null) => {
      if (!(target instanceof HTMLElement)) return false
      const tag = target.tagName
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true
      if (target.isContentEditable) return true
      return false
    }
    const legacyDirect: Record<string, string> = {
      p: '/products',
      l: '/listings',
      o: '/orders',
      ',': '/settings/my-account',
    }
    const cancelChord = () => {
      chordLeader.current = null
      if (chordTimer.current) {
        window.clearTimeout(chordTimer.current)
        chordTimer.current = null
      }
    }
    const onKey = (e: KeyboardEvent) => {
      const isMod = e.metaKey || e.ctrlKey
      const k = e.key.toLowerCase()

      // ⌘K — toggle palette
      if (isMod && k === 'k') {
        e.preventDefault()
        setOpen((o) => !o)
        cancelChord()
        return
      }

      // Escape — close whichever overlay is open. Don't preventDefault
      // when nothing's open so global Esc behaviour (e.g. closing a
      // browser dialog) keeps working.
      if (e.key === 'Escape') {
        if (open) {
          setOpen(false)
          return
        }
        if (helpOpen) {
          setHelpOpen(false)
          return
        }
      }

      // ⌘P/⌘L/⌘O/⌘, — legacy modifier nav. Cmd+P would normally print;
      // we eat it here for power-user nav. Skip when typing.
      if (isMod && !open && !isTypingTarget(e.target)) {
        const dest = legacyDirect[k] ?? legacyDirect[e.key]
        if (dest) {
          e.preventDefault()
          router.push(dest)
          cancelChord()
          return
        }
      }

      // From this point on, we only handle modifier-less keypresses
      // and skip when typing or when the palette is open (the palette
      // owns its own arrow/Enter handlers).
      if (isMod || open || helpOpen || isTypingTarget(e.target)) return

      // ? — open the shortcut help overlay. e.key is '?' on most
      // layouts when shift+/ is pressed.
      if (e.key === '?') {
        e.preventDefault()
        setHelpOpen(true)
        cancelChord()
        return
      }

      // / — focus the active page's primary search input. Pages can
      // listen for this event and call inputRef.current?.focus().
      if (e.key === '/') {
        e.preventDefault()
        window.dispatchEvent(new CustomEvent('nexus:focus-search'))
        cancelChord()
        return
      }

      // Chord state machine.
      if (chordLeader.current) {
        // We're mid-chord; this key is the second half.
        const chord = `${chordLeader.current} ${k}`
        cancelChord()
        const cmd = CHORD_TO_CMD[chord]
        if (cmd) {
          e.preventDefault()
          if (cmd.href) router.push(cmd.href)
          else cmd.run?.(router)
        }
        return
      }
      // Leader keys we recognise. 'g' is the only one today; adding
      // 'a' / 'c' / 'd' style leaders later is one entry away.
      if (k === 'g') {
        e.preventDefault()
        chordLeader.current = 'g'
        chordTimer.current = window.setTimeout(cancelChord, CHORD_TIMEOUT_MS)
        return
      }
    }
    const onOpenEvent = () => setOpen(true)
    // U.11 — the "Show keyboard shortcuts" action dispatches this
    // event so the help overlay opens regardless of whether the
    // palette is currently visible. Listening here keeps the help
    // overlay's state owned by CommandPalette.
    const onOpenHelp = () => {
      setOpen(false)
      setHelpOpen(true)
    }
    window.addEventListener('keydown', onKey)
    window.addEventListener('nexus:open-command-palette', onOpenEvent)
    window.addEventListener('nexus:open-shortcut-help', onOpenHelp)
    return () => {
      window.removeEventListener('keydown', onKey)
      window.removeEventListener('nexus:open-command-palette', onOpenEvent)
      window.removeEventListener('nexus:open-shortcut-help', onOpenHelp)
      cancelChord()
    }
  }, [open, helpOpen, router])

  // Reset query + focus input each time we open
  useEffect(() => {
    if (open) {
      setQuery('')
      setActiveIdx(0)
      requestAnimationFrame(() => inputRef.current?.focus())
    }
  }, [open])

  // U.11 — page-context commands: only the ones whose contextPath
  // matches the current pathname show up. Memoised so we don't filter
  // on every render.
  const activePageCommands = useMemo(() => {
    if (!pathname) return [] as Command[]
    return PAGE_COMMANDS.filter((cmd) => {
      if (!cmd.contextPath) return false
      if (typeof cmd.contextPath === 'string') return pathname === cmd.contextPath
      return cmd.contextPath.test(pathname)
    })
  }, [pathname])

  // U.11 — palette pool. Page-context commands precede the global
  // ones so "On this page" sits at the top when present, matching
  // the ordering most users expect (current scope first).
  // U.2 — wrap each remote listing match in a Command shape so the
  // existing render path (active-row, Enter-to-run, click-to-run)
  // works without special-casing. Status hint (DRAFT/ACTIVE/etc.) +
  // channel/marketplace string fold into the label so a screen-reader
  // pass and a sighted scan both surface the same context.
  const remoteListingCommands = useMemo<Command[]>(
    () =>
      remoteListings.map((l) => {
        // eBay's site is known on a listing, though not on an order (outboundWords.marketWord).
        const market = /GLOBAL/i.test(l.marketplace ?? '') ? '' : ` ${l.marketplace ?? ''}`
        const state = LISTING_STATE[l.listingStatus]
        return {
          id: `listing-${l.id}`,
          label: `${l.product.sku} — ${l.product.name}`,
          icon: Boxes,
          group: 'Listings' as const,
          note: [`${CHANNEL_LABEL[l.channel] ?? l.channel}${market}`.trim(), state].filter(Boolean).join(' · '),
          // Each hit is one listing (one channel and market): it opens
          // that listing's window on the Listings page.
          href: listingWindowHref(l.id),
        } as Command
      }),
    [remoteListings],
  )

  // O.62 — wrap remote shipment matches in Command shape. Each hit
  // deep-links to the Shipments page with the order popup on that parcel
  // (?order=&parcel=) when an order is attached, falling back to the
  // shipments list filtered by tracking when the shipment is order-less
  // (rare — manual shipments).
  const remoteShipmentCommands = useMemo<Command[]>(
    () =>
      remoteShipments.map((s) => {
        const tracking = s.trackingNumber ? ` · ${s.trackingNumber}` : ''
        const customer = s.order?.customerName ? ` · ${s.order.customerName}` : ''
        const channelOrder = s.order?.channelOrderId ?? s.id.slice(0, 6)
        // Order-attached shipments → Shipments with the order popup on that parcel. Order-less
        // manual shipments fall back to the Shipments page pre-
        // filtered to the tracking number (O.63 wires the param).
        const href = s.orderId
          ? orderHref('/fulfillment/outbound/shipments', s.orderId, s.id)
          : `/fulfillment/outbound/shipments?q=${encodeURIComponent(
              s.trackingNumber ?? '',
            )}`
        return {
          id: `shipment-${s.id}`,
          label: `${channelOrder}${customer}${tracking}`,
          icon: Truck,
          group: 'Shipments' as const,
          note: s.order ? channelWords(s.order.channel, s.order.marketplace) : undefined,
          href,
        } as Command
      }),
    [remoteShipments],
  )

  // O.90 — wrap remote pending-order matches in Command shape. Each
  // hit deep-links to /fulfillment/outbound?order={orderId} (Outbound v2:
  // the shell's order popup) so the operator lands on that order.
  const remotePendingCommands = useMemo<Command[]>(
    () =>
      remotePending.map(pendingOrderCommand),
    [remotePending],
  )

  // Permission filter, as the app rail does it: anonymous (pre-enforce) sees everything, a signed-in user only what
  // the profile scope allows.
  const { status: authStatus } = useAuth()
  const { has } = useProfileScope()
  const remoteProductCommands = useMemo<Command[]>(
    () => remoteProducts.map((p) => ({ id: `product-${p.id}`, label: `${p.sku} — ${p.name}`, icon: Package, group: 'Products' as const, href: `/products/${p.id}/edit/studio` })),
    [remoteProducts],
  )

  const { groups, flat } = useMemo(() => {
    const allowed = (list: Command[]) => (authStatus === 'anon' ? list : list.filter((c) => commandAllowed(c, has)))
    return paletteFound(allowed([...activePageCommands, ...COMMANDS]), allowed([...remotePendingCommands, ...remoteShipmentCommands, ...remoteProductCommands, ...remoteListingCommands, ...lookFurther(query).map((look): Command => ({ ...look, icon: Search }))]), query)
  }, [activePageCommands, remotePendingCommands, remoteShipmentCommands, remoteProductCommands, remoteListingCommands, authStatus, has, query])

  const optionId = (cmd: Command) => `${listId}-opt-${cmd.id.replace(/[^\w-]/g, '_')}`
  const activeCmd = flat[activeIdx]

  const onKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault()
      setActiveIdx((i) => Math.min(i + 1, flat.length - 1))
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      setActiveIdx((i) => Math.max(i - 1, 0))
    } else if (e.key === 'Enter') {
      e.preventDefault()
      const cmd = flat[activeIdx]
      if (cmd) runCommand(cmd)
    }
  }

  // Help can be opened independently of the palette (via `?`), so we
  // can't return null until BOTH overlays are closed.
  if (!open && !helpOpen) return null

  if (!open && helpOpen) {
    return <ShortcutHelp onClose={() => setHelpOpen(false)} />
  }

  return (
    <div
      className={styles.backdrop}
      onClick={() => setOpen(false)}
      role="dialog"
      aria-modal="true"
      aria-label="Command palette"
    >
      <div className={styles.panel} onClick={(e) => e.stopPropagation()}>
        <div className={styles.searchRow}>
          <Search className={styles.searchIcon} aria-hidden />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value)
              setActiveIdx(0)
            }}
            onKeyDown={onKeyDown}
            placeholder="Type a command or search…"
            className={styles.searchInput}
            role="combobox"
            aria-expanded={flat.length > 0}
            aria-controls={listId}
            aria-activedescendant={activeCmd ? optionId(activeCmd) : undefined}
            aria-autocomplete="list"
          />
          <Kbd>ESC</Kbd>
        </div>

        <div
          id={listId}
          className={styles.list}
          role={flat.length > 0 ? 'listbox' : undefined}
          aria-label={flat.length > 0 ? 'Commands' : undefined}
        >
          {flat.every((cmd) => cmd.group === 'In the lists') && (
            <div className={styles.empty}>
              {remoteLoading ? 'Searching…' : flat.length ? 'Nothing found here. Look in a whole list:' : 'Nothing found'}
            </div>
          )}
          {flat.length > 0 && (
            groups.map(({ group, lines }) => (
              <div key={group} className={styles.group} role="group" aria-labelledby={`${listId}-g-${group.replace(/\W/g, '_')}`}>
                <div id={`${listId}-g-${group.replace(/\W/g, '_')}`} className={styles.groupLabel}>{group}</div>
                {lines.map((cmd) => {
                  const flatIdx = flat.indexOf(cmd)
                  const isActive = flatIdx === activeIdx
                  const Icon = cmd.icon
                  return (
                    <button
                      key={cmd.id}
                      id={optionId(cmd)}
                      type="button"
                      role="option"
                      aria-selected={isActive}
                      onMouseEnter={() => setActiveIdx(flatIdx)}
                      onClick={() => runCommand(cmd)}
                      className={cn(styles.row, isActive && styles.rowActive)}
                    >
                      <Icon className={styles.rowIcon} aria-hidden />
                      <span className={styles.rowLabel}>{cmd.label}</span>
                      {cmd.note && <span className={styles.rowNote}>{cmd.note}</span>}
                      {cmd.chord && <Kbd>{cmd.chord}</Kbd>}
                    </button>
                  )
                })}
              </div>
            ))
          )}
        </div>

        <div className={styles.footer}>
          <span>↑↓ navigate · ↵ open</span>
          <button
            type="button"
            onClick={() => {
              setOpen(false)
              setHelpOpen(true)
            }}
            className={styles.linkButton}
          >
            <Keyboard className={styles.footerIcon} aria-hidden />
            Shortcuts
          </button>
        </div>
      </div>
      {helpOpen && <ShortcutHelp onClose={() => setHelpOpen(false)} />}
    </div>
  )
}

/**
 * Shortcut help overlay. Surfaced via `?` (anywhere) or the
 * "Shortcuts" link in the command palette footer. Keeps the chord
 * registry as the source of truth so a new entry shows up here
 * automatically.
 */
function ShortcutHelp({ onClose }: { onClose: () => void }) {
  // Esc, the focus trap and the focus return come from the DS Modal.
  const navChords = COMMANDS.filter((c) => c.chord)
  // The window opens after a press, so the browser is there: it knows which computer this is.
  const mod = isAppleKeyboard() ? '⌘' : 'Ctrl'
  const generalShortcuts: Array<{ keys: string; label: string }> = [
    { keys: `${mod} K`, label: 'Search, or go to a page' },
    { keys: '?', label: 'Show this help' },
    { keys: '/', label: 'Focus the page search' },
    { keys: 'Esc', label: 'Close any overlay' },
  ]
  return (
    <Modal open onClose={onClose} title="Keyboard shortcuts" size="md">
      <div className={styles.helpBody}>
        <section>
          <div className={styles.helpSectionLabel}>General</div>
          <ul className={styles.helpList}>
            {generalShortcuts.map((s) => (
              <li key={s.keys} className={styles.helpItem}>
                <span>{s.label}</span>
                <Kbd>{s.keys}</Kbd>
              </li>
            ))}
          </ul>
        </section>

        <PageShortcuts />

        <section>
          <div className={styles.helpSectionLabel}>
            Go to a page: press g, then the letter
          </div>
          <ul className={styles.helpList}>
            {navChords.map((cmd) => (
              <li key={cmd.id} className={styles.helpItem}>
                <span>{cmd.label}</span>
                <Kbd>{cmd.chord}</Kbd>
              </li>
            ))}
          </ul>
        </section>

        <p className={styles.helpNote}>
          These keys do nothing while you type in a field. The
          keys {mod} P, {mod} L, {mod} O and {mod} , go straight to Products,
          Listings, Orders and Settings.
        </p>
      </div>
    </Modal>
  )
}
