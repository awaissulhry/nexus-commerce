'use client'

import type { ReactNode } from 'react'

/**
 * owr-b-3 SLOT → owr-s1-4: the office's ONE chat panel (plan § 1 group 2; R1 C2–C5; prototype chat.js `chatDock`). The office shell
 * mounts both parts (BASE's OfficeShellView, unchanged):
 *   - `OfficeChatPanelHost` around the whole office: the record frame's chat-panel context (lib/record-frame/chat-panel.ts), the top
 *     bar's count, the shown chat's place for the frame's portaled thread;
 *   - `OfficeChatPanel` inside `.fw-office-body`, right after the page: the panel (`<aside aria-label="Chat">`), beside the page from
 *     1,240 px, over it below, the full width on a phone.
 * S1's panel lives in areas/_shared/chat-panel (the office view; the parts both doors share in lib/chat-panel). Without a signed-in
 * session (a design case, a unit render) the host provides no context: every record frame keeps today's dock, the top bar draws no Chat.
 */
export { OfficeChatPanel, OfficeChatPanelHost } from '../../../areas/_shared/chat-panel/OfficeChatPanel'

export interface OfficeChatPanelHostProps {
  /** The company's address prefix (`/w/<company>`): the links of a chat's record. */
  readonly prefix: string
  readonly children: ReactNode
}
