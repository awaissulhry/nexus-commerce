import { PlannedPage } from '../_frame/PlannedPage'

export default function Page() {
  return (
    <PlannedPage title="What works" subtitle="Which changes helped, and which did not." today={[
      { href: '/marketing/ads/changelog', label: 'Change log', what: 'Every change with its reason, and the way to take it back.' },
      { href: '/marketing/ads/rules-automation/automations', label: 'All automations', what: 'What each rule did, and what happened after it.' },
    ]} />
  )
}
