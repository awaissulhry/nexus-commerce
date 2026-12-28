import { Suspense, type ReactNode } from 'react'
import { SettingsShell } from './_shell/SettingsShell'

export default function SettingsLayout({ children }: { children: ReactNode }) {
  return <Suspense><SettingsShell>{children}</SettingsShell></Suspense>
}
