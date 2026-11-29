'use client'

import type { ReactElement, ReactNode } from 'react'

/**
 * owr-b-3 — SLOT: the office's ONE chat panel (plan § 1 group 2 "The WhatsApp-like chat": ONE chat panel beside every page, drag
 * 320–760; R1 C2–C5; prototype chat.js `chatDock`). Owner: S1 owr-s1-4 replaces THIS FILE ONLY; the office shell already mounts both parts:
 *   - `OfficeChatPanelHost` around the whole office (the top bar, the rail, the page): it provides the record frame's chat-panel context
 *     (lib/record-frame/chat-panel.ts `ChatPanelContext`: open · offer · release · toggle · showing · recordHost · isOpen · panelId);
 *   - `OfficeChatPanel` inside `.fw-office-body`, right after the page: the panel itself (`<aside>`), beside the page from 1,240 px, over
 *     it below and on a phone.
 * The STUB provides NO context (null) and draws nothing: every record frame keeps today's dock and the top bar draws no Chat (a button that
 * opens nothing would be a dead button). Walls (S1's reads): the order wall (#2209), the brand wall, never a floor person.
 */
export interface OfficeChatPanelHostProps {
  /** The company's address prefix (`/w/<company>`): the links of a chat's record. */
  readonly prefix: string
  readonly children: ReactNode
}

export function OfficeChatPanelHost({ children }: OfficeChatPanelHostProps): ReactElement {
  // STUB until owr-s1-4: no panel, so no context.
  return <>{children}</>
}

export function OfficeChatPanel(): ReactElement | null {
  // STUB until owr-s1-4: no panel yet, so nothing is drawn.
  return null
}
