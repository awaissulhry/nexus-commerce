/**
 * Orders — the ONE route table of the area: Needs you, All orders, Buyers. The tabs of the band, the menu panel, the page
 * titles and the Cmd+K commands come from it (`fulfillment/_area/areaRoutes.ts`; `band: 'low'` = one 48 px row).
 * Framework-free: Node tests import it.
 */
import { BarChart3, BellRing, ClipboardList, PackageOpen, Route, Undo2, Users, UsersRound } from 'lucide-react'
import { areaTable, type AreaDef } from '../../fulfillment/_area/areaRoutes'

export const ORDERS_ROOT = '/orders'
export type OrdersPageId = 'needs' | 'all' | 'buyers'
export type OrdersCount = 'needsYou'

export const ORDERS_AREA: AreaDef<OrdersPageId, 'pages', OrdersCount> = {
  key: 'orders',
  root: ORDERS_ROOT,
  title: 'Orders',
  subtitle: 'What waits for you, every order, and who bought',
  band: 'low',
  groups: [{ id: 'pages', label: 'Pages', hideLabel: true, crumb: false }],
  routes: [
    {
      id: 'needs', label: 'Needs you', path: ORDERS_ROOT, group: 'pages', icon: BellRing, frame: 'sheet', permission: 'orders.view', live: true, exact: true, count: 'needsYou', countTone: 'red', description: 'Which sales are stuck, and why?',
      palette: { label: 'Go to Orders › Needs you', chord: 'g o', keywords: 'orders stuck waiting hold no stock cancel size ordini bloccati attesa' },
      morePalette: [
        { id: 'stock', label: 'Orders: no stock', query: { chip: 'stock' }, keywords: 'short missing esaurito manca' },
        { id: 'cancel', label: 'Orders: the buyer wants to cancel', query: { chip: 'cancel' }, keywords: 'cancel annullare' },
      ],
    },
    {
      id: 'all', label: 'All orders', path: `${ORDERS_ROOT}/all`, group: 'pages', icon: ClipboardList, frame: 'sheet', permission: 'orders.view', live: true, description: 'Find any order',
      palette: { label: 'Go to Orders › All orders', keywords: 'orders list search find export ordini elenco cerca' },
      morePalette: [
        { id: 'invoice', label: 'Orders: no invoice', query: { view: 'no_invoice' }, keywords: 'invoice missing fattura' },
        { id: 'trash', label: 'Orders: trash', query: { view: 'trash' }, keywords: 'deleted bin cestino' },
      ],
    },
    {
      id: 'buyers', label: 'Buyers', path: `${ORDERS_ROOT}/buyers`, group: 'pages', icon: Users, frame: 'sheet', permission: 'customers.view', live: true, description: 'Who bought, and is it safe to ship?',
      palette: { label: 'Go to Orders › Buyers', keywords: 'customers buyers clients risk tax code clienti partita iva' },
      morePalette: [{ id: 'check', label: 'Buyers to check', query: { view: 'check' }, keywords: 'risk queue fraud rischio' }],
    },
  ],
  menuExtras: [{
    id: 'elsewhere', label: 'Elsewhere in Nexus', links: [
      { label: 'Ship queue', href: '/fulfillment/outbound', icon: PackageOpen, description: 'Pick, pack, print labels' },
      { label: 'Returns', href: '/fulfillment/returns', icon: Undo2, description: 'What comes back, and the money' },
      { label: 'Warehouse routing', href: '/fulfillment/outbound/routing', icon: Route, description: 'Which warehouse ships an order' },
      { label: 'Buyer groups', href: '/customers/segments', icon: UsersRound, description: 'Groups for campaigns and ads' },
      { label: 'Buyers in numbers', href: '/insights/customers', icon: BarChart3, description: 'Repeat buyers, months, countries' },
    ],
  }],
}

const TABLE = areaTable(ORDERS_AREA)
export const ordersHref = TABLE.href
export const ordersCommands = TABLE.commands
