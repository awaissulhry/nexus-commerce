import type { ReactElement } from 'react'
import type { ChatSlotProps } from '../index'

// web B: owr-s1-6 — replace these stub bodies (and add files beside this one); never cp/slots.ts.

/**
 * owr-s1-4 SLOT (web B owns this folder) — the chat's profile and the people (prototype chat.js `chatProfile`, `personProfile`,
 * `peopleBtn`). `ChatInfo` = the view `info` (the head's ONE button opens it); `PersonProfile` = the view `person` (a bubble's face or
 * coloured name: "Open the profile of <name>"); `PeopleFaces` = the band's People place (office `BandPeopleFaces`, the portal's order
 * band). While `PROFILE_BUILT` is false the head's title block is plain words (no button) and faces are no buttons: no door to nothing.
 */
export const PROFILE_BUILT: boolean = false

export function ChatInfo(_props: ChatSlotProps): ReactElement | null {
  return null
}

export function PersonProfile(_props: ChatSlotProps & { readonly personKey: string }): ReactElement | null {
  return null
}

export function PeopleFaces(_props: ChatSlotProps): ReactElement | null {
  return null
}
