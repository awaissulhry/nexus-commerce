import { PlannedPage } from '../_frame/PlannedPage'

export default function Page() {
  return (
    <PlannedPage title="Monday letter" subtitle="The week of your ads on one page." today={[
      { href: '/marketing/ads/dashboard', label: 'Overview', what: 'The numbers of any days you pick.' },
      { href: '/marketing/ads/changelog?view=weeks', label: 'Weeks', what: 'One short letter for each week, Amazon and eBay.' },
      { href: '/marketing/ads/reporting', label: 'Reporting', what: 'Reports you can save and send on a schedule.' },
    ]} />
  )
}
