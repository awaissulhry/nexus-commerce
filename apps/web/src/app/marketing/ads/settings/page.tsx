import { PlannedPage } from '../_frame/PlannedPage'

export default function Page() {
  return (
    <PlannedPage title="Ads settings" subtitle="Connections, limits and who may do what, for your ads only." today={[
      { href: '/marketing/ads/trust', label: 'Trust', what: 'Does Nexus hold the same as Amazon?' },
      { href: '/marketing/ads/rules-automation/control-room?tab=limits', label: 'Limits', what: 'The limits of the automation, and your protected words.' },
      { href: '/marketing/ads/rules-automation/control-room', label: 'Control room', what: 'Who may change your ads by itself: off, ask me or auto.' },
      { href: '/settings/advertising', label: 'Amazon connections', what: 'The Amazon accounts, and in which markets Nexus may change ads.' },
      { href: '/settings/channels/google', label: 'Google account', what: 'The Google Ads account Nexus reads.' },
      { href: '/settings/channels/meta', label: 'Meta account', what: 'The Meta ad account Nexus reads.' },
      { href: '/settings/notifications', label: 'Alerts and messages', what: 'Which messages you get, and where.' },
      { href: '/settings/team', label: 'Who may do what', what: 'The people of this business and their rights.' },
    ]} />
  )
}
