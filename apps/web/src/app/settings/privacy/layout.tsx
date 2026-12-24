import type { ReactNode } from 'react'
import { SettingsPage } from '../_shell/SettingsShell'

export const metadata = { title: 'Data and privacy · Settings · Nexus' }

export default function PrivacyLayout({ children }: { children: ReactNode }) {
  return <SettingsPage title="Data and privacy" subtitle="Take your data out, and say how long Nexus keeps it.">{children}</SettingsPage>
}
