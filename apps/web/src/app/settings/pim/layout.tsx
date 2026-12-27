import type { ReactNode } from 'react'
import { SettingsPage } from '../_shell/SettingsShell'

export const metadata = { title: 'Catalog set-up · Settings · Nexus' }

export default function CatalogSetUpLayout({ children }: { children: ReactNode }) {
  return <SettingsPage title="Catalog set-up" subtitle="Families, fields and steps that every product uses.">{children}</SettingsPage>
}
