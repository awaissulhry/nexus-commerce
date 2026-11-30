'use client'

import { useCallback, type ReactElement, type ReactNode } from 'react'
import type { ChatPanelApi, ChatTarget } from '../../../lib/chat-panel'
import { chatKeyOf } from '../../../lib/chat-panel/model'
import { MentionPicker } from '../../../lib/chat-panel/search'
import { ChatPeopleHostProvider, NO_PEOPLE_HOST, type ChatPeopleHost } from '../../../lib/chat-panel/profile'
import type { ChatPanelCore } from '../../../lib/chat-panel/use-chat-panel'
import { ChatPanel } from '../../../lib/chat-panel/view/ChatPanel'
import type { ReadPictures } from '../../../lib/record-picture/cache'

/**
 * owr-s1-4 step 4.4 (plan § 1 group 2; design § 5d; prototype chat.js `chatDock('portal')`) — the PORTAL's ONE chat panel: a column of
 * `.fw-pbody` after the page (no more DS Drawer over it), the same panel as the office's — "Chats" · Show All · Unread · Orders · Groups ·
 * General first, always · rows with pictures, previews and times · one chat = today's PortalThread (the partner face) in the panel's
 * place (its head ONE row: back · picture + title + sub · ⓘ · Open the order · close) · back to the list. The words are the portal's
 * ("voi"). Nothing while closed.
 * owr-s1-6: the people's host extras around it (`peopleHost`, cp/profile/host.tsx: New group for the buyer, the group photo); the chat
 * info reads again with the panel (`refreshSeq`). owr-s1-7b: the shown chat's @ around it (`MentionPicker`: the box names its people).
 */
export function PortalChatPanel({ core, api, panelId, pictures, openHrefOf, onNavigate, peopleHost, children }: { core: ChatPanelCore; api: ChatPanelApi; panelId: string; pictures?: ReadPictures | null; openHrefOf: (chat: ChatTarget) => string | null; onNavigate?: (href: string) => void; peopleHost?: ChatPeopleHost; children?: ReactNode }): ReactElement | null {
  const open = useCallback((chat: ChatTarget) => openHrefOf(chat), [openHrefOf])
  if (!core.isOpen) return null
  const mentionChat = core.shown ? chatKeyOf(core.shown) : null
  return (
    <ChatPeopleHostProvider value={peopleHost ?? NO_PEOPLE_HOST}>
      <MentionPicker door="portal" api={api} {...(mentionChat ? { chat: mentionChat } : {})} refresh={core.refreshSeq}>
      <ChatPanel
        door="portal"
        id={panelId}
        view={core.view}
        nav={core.nav}
        width={core.width}
        layout={core.layout}
        list={core.list}
        tab={core.tab}
        unreadMessages={core.unreadMessages}
        api={api}
        read={pictures ?? null}
        conversation={children}
        narrow={core.narrow}
        openHrefOf={open}
        {...(onNavigate ? { onNavigate } : {})}
        focusSeq={core.focusSeq}
        onTab={core.setTab}
        onPick={(picked) => core.openAt(picked.target)}
        onRetry={core.refresh}
        onMore={core.readMore}
        onWidth={core.onWidth}
        refreshSeq={core.refreshSeq}
      />
      </MentionPicker>
    </ChatPeopleHostProvider>
  )
}
