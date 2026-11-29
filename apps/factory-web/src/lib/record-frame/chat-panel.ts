import { createContext, useContext } from 'react'

/**
 * owr-b-3 (plan § 1 group 2 "the ONE chat panel beside every page", D6; S1's needs from BASE, build/briefs/owr-s1-4.md items 1–6) — the
 * office's ONE chat panel as the record frame sees it. The office shell mounts the chat-panel SLOT (shell/office/chat/OfficeChatPanel.tsx:
 * `OfficeChatPanelHost` around the whole office, `OfficeChatPanel` after the page); S1's panel (owr-s1-4) provides this context from that
 * slot. The slot's stub provides NONE (null): every record frame then draws today's dock, unchanged, and the top bar has no Chat.
 * With a context AND the frame's chat target `panel` (lib/record-frame/model.ts FRAME_CHAT_TARGET), the record frame (RecordFrame.tsx):
 *   1. draws no dock (`aside.fw-rcf-dock`), no stacked full-width view, no `thread=open` term, and hands its thread `width: null`;
 *   2. OFFERS its page record on mount (`offer`) and releases it on unmount (`release`);
 *   3. opens the panel AT its record (`open`) before showThread / openDoor / discuss / compose / showInThread set their ask; its band's
 *      Chat and ⌘J `toggle` the panel at its record;
 *   4. while the panel `showing` its record, portals its thread into `recordHost` (inside its own FrameContext); otherwise keeps the
 *      thread mounted in a hidden holder ("Chat · n new", the followers count and a kept draft keep working);
 *   5. Esc no longer restores a "full" dock width.
 * Pure contract: no page, no call. Every member is S1's to implement; BASE only reads it.
 */

/** A record the panel can show: the frame's own record and its words (the frame passes its `threadLabel`). */
export interface ChatPanelRecord {
  readonly type: string
  readonly id: string
  readonly label: string
}

export interface ChatPanel {
  /** Opens the panel AT a record's chat (the record frame, before it sets an ask). */
  readonly open: (record: ChatPanelRecord) => void
  /** A record page is on screen: its record is the one the top bar's Chat opens at (prototype app.js:100, :131). */
  readonly offer: (record: ChatPanelRecord) => void
  /** That record page left (the frame unmounts). */
  readonly release: (record: ChatPanelRecord) => void
  /** Opens the panel at a record, or closes it when it already shows that record; null = the top bar's Chat (the offered record, else the list). */
  readonly toggle: (record: ChatPanelRecord | null) => void
  /** The record whose chat the panel shows now; null: closed, or the list, or another chat. */
  readonly showing: ChatPanelRecord | null
  /** The element the panel keeps for the shown record's thread (the frame portals its `thread` into it); null until the panel draws it. */
  readonly recordHost: HTMLElement | null
  /** The panel is open (the top bar's Chat is pressed). */
  readonly isOpen: boolean
  /** The panel's element id (the band's and the top bar's Chat name it with `aria-controls`). */
  readonly panelId: string
}

export const ChatPanelContext = createContext<ChatPanel | null>(null)

/** The office's chat panel, or null where there is none (the slot's stub, a window page, the print view, a design case, the portal). */
export function useChatPanel(): ChatPanel | null {
  return useContext(ChatPanelContext)
}

