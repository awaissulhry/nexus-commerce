import type { PortalBand } from '../../shell/frame'

/**
 * The customer's prices are one page with two sides: what is agreed for each product and quantity (where a new price waits for the yes), and
 * the price of every line of its orders. Two addresses, one title, the same tabs.
 */
export const AGREED_PATH = '/agreed-prices'
export const ON_ORDERS_PATH = '/prices'

export function pricesBandOf(t: (key: string, params?: Readonly<Record<string, string | number>>) => string, active: 'agreed' | 'onOrders', prefix: string, year: number): PortalBand {
  return {
    title: `${t('tabs.label')} ${year}`,
    tabs: {
      active,
      label: t('tabs.label'),
      items: [
        { id: 'agreed', label: t('tabs.agreed'), href: `${prefix}${AGREED_PATH}` },
        { id: 'onOrders', label: t('tabs.onOrders'), href: `${prefix}${ON_ORDERS_PATH}` },
      ],
    },
  }
}
