/**
 * Insights — the ONE route table of the area: Overview, Sales, Profit, Tax. The tabs of the band, the menu panel, the page
 * titles and the Cmd+K commands all come from it (`fulfillment/_area/areaRoutes.ts`; `band: 'low'` = one 48 px row).
 * Framework-free: Node tests import it. The addresses that were here before lead in from `insightsMoves.cjs`.
 *
 * Profit and Tax are money from top to bottom: a person without the right to see all money gets no tab for them (the API
 * answers 403 too).
 */
import { ChartNoAxesCombined, Coins, FileText, LayoutDashboard, LineChart, Megaphone, PackageSearch, Percent, ShoppingBag, Undo2, Users, Warehouse } from 'lucide-react'
import { areaTable, type AreaDef } from '../../fulfillment/_area/areaRoutes'

export const INSIGHTS_ROOT = '/insights'
export type InsightsPageId = 'overview' | 'sales' | 'profit' | 'tax'

export const INSIGHTS_AREA: AreaDef<InsightsPageId, 'pages'> = {
  key: 'insights',
  root: INSIGHTS_ROOT,
  title: 'Insights',
  subtitle: 'Sales, profit and tax of every channel in one sum',
  band: 'low',
  groups: [{ id: 'pages', label: 'Pages', hideLabel: true, crumb: false }],
  routes: [
    {
      id: 'overview', label: 'Overview', path: INSIGHTS_ROOT, group: 'pages', icon: LayoutDashboard, frame: 'sheet', permission: 'insights.view', live: true, exact: true, description: 'How is my business doing?',
      palette: { label: 'Go to Insights (sales, profit, what to look at)', keywords: 'insights overview dashboard kpi today live brief anomalies vendite panoramica' },
      morePalette: [{ id: 'today', label: 'Insights: today', query: { period: 'today' }, keywords: 'today live oggi' }],
    },
    {
      id: 'sales', label: 'Sales', path: `${INSIGHTS_ROOT}/sales`, group: 'pages', icon: ChartNoAxesCombined, frame: 'sheet', permission: 'insights.view', live: true, description: 'What sells, where, in which size?',
      palette: { label: 'Go to Insights › Sales (by product, size, channel, market)', keywords: 'sales best sellers worst size map brand type hour vendite taglie report builder' },
      morePalette: [
        { id: 'back', label: 'Insights: sizes that come back', query: { show: 'back' }, keywords: 'returns size too small resi taglie' },
        { id: 'days', label: 'Insights: sizes that are soon gone', query: { show: 'days' }, keywords: 'days of stock sold out esaurito' },
      ],
    },
    {
      id: 'profit', label: 'Profit', path: `${INSIGHTS_ROOT}/profit`, group: 'pages', icon: Coins, frame: 'sheet', permission: 'financials.view', live: true, description: 'What do I keep, and which product loses money?',
      palette: { label: 'Go to Insights › Profit (what you keep, product by product)', keywords: 'profit margin loss cost fees what if scenario utile margine costi' },
      morePalette: [
        { id: 'loss', label: 'Insights: products that lose money', query: { show: 'loss' }, keywords: 'loss makers perdita' },
        { id: 'nocost', label: 'Insights: products without a cost', query: { show: 'nocost' }, keywords: 'missing cost cogs costo mancante' },
      ],
    },
    {
      id: 'tax', label: 'Tax', path: `${INSIGHTS_ROOT}/tax`, group: 'pages', icon: Percent, frame: 'sheet', permission: 'financials.view', live: true, description: 'What does my accountant need?',
      palette: { label: 'Go to Insights › Tax (VAT by country, OSS, papers)', keywords: 'tax vat iva oss accountant commercialista fiscal fattura credit note' },
    },
  ],
  // What stood in Insights and has its place elsewhere. The first two stay here until their new page can do the same.
  menuExtras: [{
    id: 'elsewhere', label: 'Elsewhere in Nexus', links: [
      { label: 'Buyers', href: `${INSIGHTS_ROOT}/customers`, icon: Users, description: 'Groups, repeat buyers, months, countries' },
      { label: 'Forecast', href: `${INSIGHTS_ROOT}/forecast`, icon: LineChart, description: 'Demand of the next 90 days' },
      { label: 'Amazon reports', href: `${INSIGHTS_ROOT}/amazon-reports`, icon: FileText, description: 'Which reports came, and when' },
      { label: 'Ads', href: '/marketing/ads', icon: Megaphone, description: 'What the ads bring' },
      { label: 'Stock value', href: '/fulfillment/stock/valuation', icon: Warehouse, description: 'Value, turnover, days on hand' },
      { label: 'What to reorder', href: '/fulfillment/replenishment/insights', icon: ShoppingBag, description: 'ABC classes, order sizes' },
      { label: 'Returns in numbers', href: '/fulfillment/returns/analytics', icon: Undo2, description: 'Rate, reasons, products' },
      { label: 'Health of the products', href: '/analytics/products', icon: PackageSearch, description: 'Quality, Buy Box, stock' },
    ],
  }],
}

const TABLE = areaTable(INSIGHTS_AREA)
export const insightsHref = TABLE.href
export const insightsCommands = TABLE.commands
