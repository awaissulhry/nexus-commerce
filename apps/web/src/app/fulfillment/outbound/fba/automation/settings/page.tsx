import SettingsClient from './SettingsClient'

export const dynamic = 'force-dynamic'
export const revalidate = 0

/** FBA settings (Fulfillment › Outbound › FBA automation, plan U12 PR 3; board F07): the numbers in use, read-only. */
export default function FbaSettingsPage() {
  return <SettingsClient />
}
