/**
 * Pricing — the ONE route table of the area: Prices, Sales and offers, Auto-pricing. The tabs of the band, the menu panel, the
 * page titles and the Cmd+K commands all come from it (`fulfillment/_area/areaRoutes.ts`; `band: 'low'` = one 48 px row).
 * Framework-free: Node tests import it. The addresses that were here before lead in from `pricingMoves.cjs`.
 */
import { BadgePercent, Bot, CalendarDays, Coins, Megaphone, Tag } from 'lucide-react'
import { areaTable, type AreaDef } from '../../fulfillment/_area/areaRoutes'

export const PRICING_ROOT = '/pricing'
export type PricingPageId = 'prices' | 'sales' | 'auto'
/** The numbers on the tabs (`GET /api/pricing/tabs`): prices under the floor, sales that run, suggestions that wait. */
export type PricingCount = 'prices' | 'sales' | 'auto'

export const PRICING_AREA: AreaDef<PricingPageId, 'pages', PricingCount> = {
  key: 'pricing',
  root: PRICING_ROOT,
  title: 'Pricing',
  subtitle: 'Every price, every sale, and rules that watch prices for you',
  band: 'low',
  groups: [{ id: 'pages', label: 'Pages', hideLabel: true, crumb: false }],
  routes: [
    {
      id: 'prices', label: 'Prices', path: PRICING_ROOT, group: 'pages', icon: Tag, frame: 'sheet', permission: 'pricing.view', live: true, exact: true, count: 'prices', description: 'Every price, why it is so, and what you keep',
      palette: { label: 'Go to Pricing (every price, floor, ceiling, margin)', chord: 'g r', keywords: 'prices matrix pricing prezzi listino floor ceiling minimum maximum margin' },
      morePalette: [
        { id: 'lost', label: 'Pricing: lost Buy Box', query: { need: 'LOST' }, keywords: 'buy box buybox lost win rate competitor' },
        { id: 'under', label: 'Pricing: prices under the floor', query: { need: 'UNDER' }, keywords: 'alerts below minimum loss clamped margin' },
        { id: 'wrong', label: 'Pricing: wrong on the channel', query: { need: 'WRONG' }, keywords: 'alerts drift mismatch push price again' },
        { id: 'nocost', label: 'Pricing: sizes without a cost', query: { need: 'NO_COST' }, keywords: 'product costs cogs costi missing cost' },
      ],
    },
    {
      id: 'sales', label: 'Sales and offers', path: `${PRICING_ROOT}/sales`, group: 'pages', icon: BadgePercent, frame: 'sheet', permission: 'pricing.view', live: true, count: 'sales', description: 'Every sale on every channel, with its end',
      palette: { label: 'Go to Pricing › Sales and offers (sales, markdowns, buy more)', keywords: 'promotions sale discount markdown volume pricing buy more tiers offer promozioni sconti saldi ebay' },
      morePalette: [{ id: 'new', label: 'Pricing: new sale', query: { new: 'sale' }, keywords: 'new promotion discount start sale nuova promozione' }],
    },
    {
      id: 'auto', label: 'Auto-pricing', path: `${PRICING_ROOT}/auto`, group: 'pages', icon: Bot, frame: 'sheet', permission: 'pricing.view', live: true, count: 'auto', description: 'Rules that suggest a price. You say yes',
      palette: { label: 'Go to Pricing › Auto-pricing (rules, suggestions)', keywords: 'repricing repricer rules suggestions match amazon win buy box automatic price' },
    },
  ],
  menuExtras: [{
    id: 'elsewhere', label: 'Elsewhere in Nexus', links: [
      { label: 'Calendar', href: '/marketing/calendar', icon: CalendarDays, description: 'Sales and prices beside every other date' },
      { label: 'Profit', href: '/insights/profit', icon: Coins, description: 'What each product really brought' },
      { label: 'Ads', href: '/marketing/ads', icon: Megaphone, description: 'What the ads cost' },
    ],
  }],
}

const TABLE = areaTable(PRICING_AREA)
export const pricingHref = TABLE.href
export const pricingCommands = TABLE.commands
