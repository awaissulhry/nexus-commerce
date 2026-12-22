import type { Metadata } from 'next'
import type { ReactNode } from 'react'

/**
 * The box page (`/box/<code>`) belongs to no view: the office and the portal both open it, each with its own session
 * (`[code]/page.tsx`).
 */
export const metadata: Metadata = {
  // For the people a box is for: never in a search engine, never followed, never sent as a referrer.
  robots: { index: false, follow: false },
  referrer: 'no-referrer',
}

export default function BoxLayout({ children }: { children: ReactNode }) {
  return children
}
