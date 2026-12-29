'use client'

import type { ReactNode } from 'react'
import { ToastProvider } from '@/design-system/components'
import { AreaShell } from '../../fulfillment/_area/AreaShell'
import { CALENDAR_AREA } from './_lib/calendarRoutes'
import './calendar-frame.css'

/** The Calendar stands in the shared low band: its title is the time on the screen. */
export default function CalendarLayout({ children }: { children: ReactNode }) {
  return <ToastProvider duration={6_000}><AreaShell area={CALENDAR_AREA}><div data-calendar-area="" style={{ display: 'contents' }}>{children}</div></AreaShell></ToastProvider>
}
