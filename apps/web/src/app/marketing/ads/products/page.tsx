import { PlannedPage } from '../_frame/PlannedPage'

export default function Page() {
  return (
    <PlannedPage title="Products" subtitle="Each product with its ads, on every channel." today={[
      { href: '/marketing/ads/reporting/advertised-product', label: 'Products in ads', what: 'What the ads of each product cost and sell on Amazon.' },
      { href: '/marketing/ads/campaigns?level=portfolios', label: 'Portfolios', what: 'A product family with its campaigns and budgets.' },
      { href: '/marketing/ads/campaigns?chs=ebay&level=ads', label: 'eBay products', what: 'The listings of each product in eBay ads.' },
    ]} />
  )
}
