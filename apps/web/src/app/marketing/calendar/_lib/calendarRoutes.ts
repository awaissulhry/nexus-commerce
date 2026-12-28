/** Calendar — its one page and the doors in its menu panel (`fulfillment/_area/areaRoutes.ts`). */
import { BadgePercent, CalendarDays, ClipboardList, Landmark, Megaphone, ShoppingCart } from 'lucide-react'
import { areaTable, type AreaDef } from '../../../fulfillment/_area/areaRoutes'

export const CALENDAR_ROOT = '/marketing/calendar'
export const CALENDAR_AREA: AreaDef<'calendar', 'pages'> = {
  key: 'calendar', root: CALENDAR_ROOT, title: 'Calendar', subtitle: 'Every date of the business on one page', band: 'low',
  groups: [{ id: 'pages', label: 'Pages', hideLabel: true, crumb: false }],
  routes: [{
    id: 'calendar', label: 'Calendar', path: CALENDAR_ROOT, group: 'pages', icon: CalendarDays, frame: 'sheet', permission: 'pages.marketing', live: true, exact: true, description: 'Sales, prices, goods, tax, events and your notes',
    palette: { label: 'Go to Calendar (sales, deliveries, last day to order, tax, notes)', keywords: 'calendar month dates events deadline tax vat delivery arrive order by reminder note holiday calendario date scadenze promemoria' },
    morePalette: [
      { id: 'fourteen', label: 'Calendar: the next 14 days', query: { view: '14' }, keywords: 'two weeks timeline plan prossimi giorni' },
      { id: 'reminder', label: 'Calendar: new reminder', query: { new: 'reminder' }, keywords: 'remind me note promemoria' },
    ],
  }],
  menuExtras: [{
    id: 'owners', label: 'Where the dates come from', links: [
      { label: 'Sales and offers', href: '/pricing/sales', icon: BadgePercent, description: 'Sales, price changes' },
      { label: 'Purchase orders', href: '/fulfillment/replenishment/purchase-orders', icon: ClipboardList, description: 'Goods that arrive' },
      { label: 'Buy list', href: '/fulfillment/replenishment', icon: ShoppingCart, description: 'The last days to order' },
      { label: 'Tax', href: '/insights/tax', icon: Landmark, description: 'What is due' },
      { label: 'Ads', href: '/marketing/ads', icon: Megaphone, description: 'Budgets and campaigns' },
    ],
  }],
}
export const calendarCommands = areaTable(CALENDAR_AREA).commands
