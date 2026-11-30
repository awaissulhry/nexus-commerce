'use client'

import { useId, useMemo } from 'react'
import type { ApiClient } from '../../../lib/api/client'
import { useChatPanelCore, type ChatPanelCore } from '../../../lib/chat-panel/use-chat-panel'
import type { ChatPanelApi } from '../../../lib/chat-panel'
import { portalChatApi } from './api'

/**
 * owr-s1-4 step 4.4 — the portal's chats (moved out of PortalShell.tsx, where they were read from `/portal/threads`): the panel's state,
 * `GET /portal/chat/conversations` (General first, always; then the chats with a message, newest first; then those with none — drafts
 * too, C5) and `GET /portal/chat/count` (the top bar's number), through the door's port. The shell re-reads on
 * `partner_notification.created` (a new message notifies the person): `refresh`.
 */
export function usePortalChats({ client, personId, enabled }: { readonly client: ApiClient; readonly personId: string; readonly enabled: boolean }): { readonly core: ChatPanelCore; readonly api: ChatPanelApi; readonly panelId: string } {
  const api = useMemo(() => portalChatApi(client), [client])
  const panelId = `fw-pchat-panel-${useId().replace(/[^a-zA-Z0-9_-]/g, '')}`
  const core = useChatPanelCore({ api, door: 'portal', personId, panelId, enabled })
  return { core, api, panelId }
}
