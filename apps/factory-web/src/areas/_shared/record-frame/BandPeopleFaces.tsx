'use client'

import type { ReactElement } from 'react'
import type { FrameRecord } from './model'

/**
 * owr-b-3 — SLOT: the band's People faces (plan § 1 group 2 "The ONE record band": back · picture · title · status · Chat · **People** ·
 * ONE main button; prototype chat.js `peopleBtn`: the faces of the chat's members, then "n people", or "Add people").
 * Owner: S1 owr-s1-6 replaces this file's body (the faces from S1's ONE order-people read, owr-s1-1; its button opens the order people
 * window); S2 places it where an order page needs it. RecordFrame draws it in the band's People place only where the page passes no
 * `people` part of its own and names its `record` (the order page passes its own today). It draws its own wrapper; a record whose chat
 * has no people read draws nothing. Walls (S1's read): the order wall (#2209) — who may not read the order sees no face; never a floor
 * person; on the portal a factory person not given to the brand is "The factory".
 */
export interface BandPeopleFacesProps {
  /** The page's own record (`RecordFrame` `record`): whose chat's people to show. */
  readonly record: FrameRecord
}

export function BandPeopleFaces(_props: BandPeopleFacesProps): ReactElement | null {
  // STUB until owr-s1-6: no people read yet, so nothing is drawn (the band is today's, node for node).
  return null
}
