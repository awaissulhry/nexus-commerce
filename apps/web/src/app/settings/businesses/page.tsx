import { Suspense } from 'react'
import ProfilesClient from '../../profiles/ProfilesClient'
import { SettingsPage } from '../_shell/SettingsShell'

export const metadata = { title: 'Businesses · Settings · Nexus' }

/** All businesses of this person, inside Settings. The same list stands at /profiles, where nobody has chosen a business yet. */
export default function BusinessesPage() {
  return <SettingsPage title="Businesses" subtitle="Each business has its own shops, products and settings."><Suspense><ProfilesClient inSettings /></Suspense></SettingsPage>
}
