import type { Metadata } from 'next'
import type { ReactNode } from 'react'

/** Whoever has the address sees the report. So no search engine keeps it, no other site is told it, and the tab does not name the console. */
export const metadata: Metadata = { title: 'Shared report', description: 'A report that somebody shared with you.', robots: { index: false, follow: false, noarchive: true, nocache: true }, referrer: 'no-referrer' }

export default function SharedReportLayout({ children }: { children: ReactNode }) { return children }
