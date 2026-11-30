import type { ReactElement, ReactNode } from 'react'
import './band-flags.css'

/**
 * owr-b-6a (BASE; plan § 3 D12; the rule of owr-b-12 12.2, prototype v2.css:78 `.flag`) — a record band's ONE status, or its chips, in
 * the design's outlined flag look: each DS Pill / Tag inside gets a 1 px rule in its own tone (band-flags.css). Pass it as the band's
 * `status` or `meta` around today's parts: `status: <BandFlags><Pill …/></BandFlags>`. It draws no box of its own (`display: contents`),
 * holds no button (a chip is never a button: an act is the main or a ⋯ line) and no words of its own.
 */
export function BandFlags({ children }: { readonly children: ReactNode }): ReactElement {
  return <span className="fw-band-flags">{children}</span>
}
