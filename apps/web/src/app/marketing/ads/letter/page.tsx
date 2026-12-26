import { PlannedPage } from '../_frame/PlannedPage'

export default function Page() {
  return (
    <PlannedPage title="Monday letter" subtitle="The week of your ads on one page." today={[
      { href: '/marketing/ads/dashboard', label: 'Overview', what: 'The numbers of any days you pick.' },
      { href: '/marketing/ads/ebay/digest', label: 'eBay weekly digest', what: 'The week of the eBay ads.' },
      { href: '/marketing/ads/reporting', label: 'Reporting', what: 'Reports you can save and send on a schedule.' },
    ]} />
  )
}
