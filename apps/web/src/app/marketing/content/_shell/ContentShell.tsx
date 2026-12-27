'use client'

/**
 * The frame of the four Content pages: the shared area frame with the low band — title, the pages as tabs, the page's buttons.
 * Their columns scroll alone: the hints draw in a portal, so a hidden one at the edge cannot make a column slide sideways.
 */
import type { ReactNode } from 'react'
import { ToastProvider } from '@/design-system/components'
import { TooltipPortalProvider } from '@/design-system/primitives'
import { AreaShell } from '../../../fulfillment/_area/AreaShell'
import { CONTENT_AREA } from '../_lib/contentRoutes'
import './content-frame.css'

export function ContentShell({ children }: { children?: ReactNode }) {
  return <ToastProvider duration={8000}><TooltipPortalProvider><AreaShell area={CONTENT_AREA}>{children}</AreaShell></TooltipPortalProvider></ToastProvider>
}
