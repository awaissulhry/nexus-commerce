import type { ReactElement, ReactNode } from 'react'
import './band-flags.css'

/**
 * owr-b-5c (D12; the Owner's sample bands owr-b-12 #2333 / owr-b-14 #2345) — the design band's chips drawn as the design's FLAG
 * (prototype css/v2.css:78 `.flag`: the tone's soft ground, its words, a 1 px rule IN ITS OWN TONE): wrap a record band's `status` and
 * `meta` in it. Each DS `Pill` / `Tag` inside keeps its words, tone and size and gains the rule (an inset ring of its own words' colour,
 * no border: the chip keeps its size; light and dark from its tone). The wrapper draws no box of its own (`display: contents`): the chips
 * stay the frame's chip row items, with the frame's gap. A chip is a flag, never a button: put no button inside.
 */
export function BandFlags({ children }: { readonly children?: ReactNode }): ReactElement {
  return <span className="fw-bflags">{children}</span>
}
