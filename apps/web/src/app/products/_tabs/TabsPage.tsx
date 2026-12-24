'use client'

/** The frame of a tab of Products: the band, then the page. `sheet`: a grid that docks under the band. */
import type { ReactNode } from 'react'
import { ToastProvider } from '@/design-system/components'
import { AreaFrame } from '@/design-system/patterns'

export function TabsPage({ band, children }: { band: ReactNode; children: ReactNode }) {
  return <AreaFrame kind="sheet" name="products" phoneTouch subheader={band}>{children}</AreaFrame>
}
export const WithToasts = ({ children }: { children: ReactNode }) => <ToastProvider>{children}</ToastProvider>
