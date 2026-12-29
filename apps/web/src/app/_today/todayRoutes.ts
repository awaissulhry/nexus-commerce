/** Today — the first page of a business (`/`), its row in the menu panel and its palette commands. */
import { CalendarDays, ChartColumn, House, Plug, ShoppingBag } from 'lucide-react'
import { areaTable, type AreaDef } from '../fulfillment/_area/areaRoutes'

export const TODAY_AREA: AreaDef<'today', 'pages'> = {
  key: 'today', root: '/', title: 'Today', subtitle: 'What needs you, and how is business', band: 'low',
  groups: [{ id: 'pages', label: 'Pages', hideLabel: true, crumb: false }],
  routes: [{
    id: 'today', label: 'Today', path: '/', group: 'pages', icon: House, frame: 'sheet', permission: 'pages.dashboard', live: true, exact: true, description: 'Every job that waits, most urgent first',
    palette: { label: 'Go to Today (what needs you, sales, channels)', keywords: 'home dashboard overview command center kpi today oggi casa' },
  }],
  menuExtras: [{
    id: 'more', label: 'Look closer', links: [
      { label: 'Orders that wait', href: '/orders', icon: ShoppingBag, description: 'Each with its reason' },
      { label: 'Insights', href: '/insights', icon: ChartColumn, description: 'Sales and profit' },
      { label: 'Channels', href: '/channels', icon: Plug, description: 'What works, what does not' },
      { label: 'Calendar', href: '/marketing/calendar', icon: CalendarDays, description: 'Every date of the business' },
    ],
  }],
}
export const todayCommands = areaTable(TODAY_AREA).commands
