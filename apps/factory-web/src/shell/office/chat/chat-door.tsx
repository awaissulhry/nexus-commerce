'use client'

import { createContext, useCallback, useContext, useMemo, useState } from 'react'

/**
 * owr-b-3 (plan § 1 group 2 "Office top bar", R2 A1 + F4, R1 C1–C5) — the office's ONE chat door. BASE file: the top bar's Chat
 * (OfficeChatButton) toggles the chat panel, and a record band whose chat target is `panel` (RecordFrame `chatTarget`) opens it AT its
 * record. The office shell (OfficeShellView) holds this state and mounts S1's panel (OfficeChatPanel) with it; nobody else writes it.
 * Outside the office shell (a window page, the print view, a design case alone) there is no door: `useOfficeChatDoor()` is null and a
 * record band keeps its docked thread.
 */

/** The record a chat is about (the frame's FrameRecord: `{ type: 'SalesOrder', id }`). */
export interface ChatRecord {
  readonly type: string
  readonly id: string
}

export interface OfficeChatDoor {
  /** The panel is open. */
  readonly open: boolean
  /** The record the panel shows the chat of; null: the list of chats. */
  readonly at: ChatRecord | null
  /** Opens the panel at a record's chat (null: at the list). */
  readonly openAt: (record: ChatRecord | null) => void
  /** The top bar's Chat: opens the panel at the list, or closes it. */
  readonly toggle: () => void
  readonly close: () => void
}

export const OfficeChatDoorContext = createContext<OfficeChatDoor | null>(null)

/** The office's chat door, or null outside the office shell. */
export function useOfficeChatDoor(): OfficeChatDoor | null {
  return useContext(OfficeChatDoorContext)
}

/** The office shell's side: the panel's open state and the record it shows (closed on arrival, as the prototype's chat). */
export function useOfficeChatDoorHost(): OfficeChatDoor {
  const [state, setState] = useState<{ readonly open: boolean; readonly at: ChatRecord | null }>({ open: false, at: null })
  const openAt = useCallback((record: ChatRecord | null) => setState({ open: true, at: record ? { type: record.type, id: record.id } : null }), [])
  const toggle = useCallback(() => setState((now) => (now.open ? { open: false, at: now.at } : { open: true, at: null })), [])
  const close = useCallback(() => setState((now) => ({ open: false, at: now.at })), [])
  return useMemo(() => ({ open: state.open, at: state.at, openAt, toggle, close }), [state, openAt, toggle, close])
}
