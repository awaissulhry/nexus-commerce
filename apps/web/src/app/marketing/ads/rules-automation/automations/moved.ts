/**
 * "All automations" is the list of the Control room now. The page stays for two things that have no other place yet: one rule of a kind
 * without a page of its own (`?rule=<id>`), and the limits of what the ads may cost a day (`?view=limits`). Pure.
 */
type Asked = Record<string, string | string[] | undefined>
export function automationsMoved(q: Asked): { to: string; asked: Asked } | null {
  const { view, rule, ...rest } = q
  if (rule || view === 'limits') return null
  return view === 'ledger' ? { to: '/marketing/ads/changelog', asked: rest } : view === 'queue' ? { to: '/marketing/ads/suggestions', asked: rest } : { to: '/marketing/ads/rules-automation/control-room', asked: {} }
}
