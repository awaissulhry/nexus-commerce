import type { ReactNode } from 'react'
import { SettingsPage } from '../_shell/SettingsShell'

export const metadata = { title: 'Developer · Settings · Nexus' }

export default function WebhooksLayout({ children }: { children: ReactNode }) {
  return <SettingsPage title="Developer" subtitle="Keys and messages for your own programs.">{children}</SettingsPage>
}
