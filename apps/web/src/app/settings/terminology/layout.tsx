import type { ReactNode } from 'react'
import { SettingsPage } from '../_shell/SettingsShell'

export const metadata = { title: 'Catalog set-up · Settings · Nexus' }

export default function WordListLayout({ children }: { children: ReactNode }) {
  return <SettingsPage title="Catalog set-up" subtitle="Words that AI uses, and words that it never uses.">{children}</SettingsPage>
}
