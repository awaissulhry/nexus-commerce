'use client'

import { createContext, useContext } from 'react'
import type { ChatPanelApi } from '../../../lib/chat-panel'
import type { ChatPanelCore } from '../../../lib/chat-panel/use-chat-panel'
import type { ChatPanelRecord } from '../../../lib/record-frame/chat-panel'
import type { ReadPictures } from '../../../lib/record-picture/cache'
import type { PanelPlace } from '../../../lib/record-thread/head/panel-place'
import type { CompanyRef } from '../../../lib/session/session'

/**
 * owr-s1-4 step 4.3 — the office chat panel's state, shared by its host (OfficeChatPanel.tsx), the top bar's count
 * (shell/office/chat/use-chat-count.ts) and the band's People faces (record-frame/BandPeopleFaces.tsx). A light module on purpose: the
 * record frame and the top bar read it without loading the panel's views (and no import cycle through the docked thread).
 */
export interface OfficeChatState {
  readonly core: ChatPanelCore
  readonly api: ChatPanelApi
  readonly prefix: string
  readonly panelId: string
  readonly offered: ChatPanelRecord | null
  readonly setHost: (element: HTMLElement | null) => void
  readonly setPlace: (place: PanelPlace | null) => void
  readonly pictures: ReadPictures
  /** owr-b-33: the person's companies (the session's): a row of another company opens in ITS company (host.ts chatPrefixOf). */
  readonly companies: readonly CompanyRef[]
}

export const OfficeChatStateContext = createContext<OfficeChatState | null>(null)

/** The top bar's Chat count: null = not read, no number. */
export function useOfficeChatCount(): number | null {
  return useContext(OfficeChatStateContext)?.core.topCount ?? null
}

/**
 * gh-b-17 (glitch hunt 12-07, S4's speed sweep row 8 "Shell") — what the office's read-again reads (a live thread change, the reconnect,
 * the tab's fallback poll): the count (`GET /chat/count`, the top bar's number) always; the conversations (`GET /chat/conversations`,
 * 21 queries) only while the panel is open — closed, nothing draws them; opening the panel reads them (the core's open effect).
 */
export function chatReadsOf(panelOpen: boolean): { readonly count: true; readonly conversations: boolean } {
  return { count: true, conversations: panelOpen }
}

/** The office chat port, for the band's People faces (web B's slot): null outside the office panel. */
export function useOfficeChatApi(): ChatPanelApi | null {
  return useContext(OfficeChatStateContext)?.api ?? null
}
