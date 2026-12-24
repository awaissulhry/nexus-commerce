import type { ReactNode } from 'react'
import { SettingsPage } from '../_shell/SettingsShell'

export const metadata = { title: 'AI · Settings · Nexus' }

export default function AiLayout({ children }: { children: ReactNode }) {
  return <SettingsPage title="AI" subtitle="What AI costs, which model does what, and how far it may go alone.">{children}</SettingsPage>
}
