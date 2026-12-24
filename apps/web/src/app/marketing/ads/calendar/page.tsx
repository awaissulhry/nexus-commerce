import { PlannedPage } from '../_frame/PlannedPage'

export default function Page() {
  return (
    <PlannedPage title="Calendar" subtitle="Everything that changes your ads on a day: plans, budgets, events." today={[
      { href: '/marketing/ads/rules-automation/dayparting', label: 'Hourly bids', what: 'The hourly plans and their special days.' },
      { href: '/marketing/ads/rules-automation/budget-schedules', label: 'Budget schedules', what: 'Budgets that change on set days and hours.' },
      { href: '/marketing/ads/budget-manager', label: 'Budget Manager', what: 'The money of each month.' },
      { href: '/marketing/calendar', label: 'Marketing calendar', what: 'Launches, seasons and sales events.' },
    ]} />
  )
}
