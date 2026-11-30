'use client'

import { useMemo, type ReactNode } from 'react'
import { DESIGN_CHAT_API } from '../../../../lib/chat-panel/design-api'
import type { ConversationRow, ListState } from '../../../../lib/chat-panel/model'
import type { ChatNav } from '../../../../lib/chat-panel/nav'
import type { ChatView } from '../../../../lib/chat-panel/state'
import { ChatPanel } from '../../../../lib/chat-panel/view/ChatPanel'
import { initialsOf } from '../../../../lib/initials/initials'
import type { ChatRecord, ChatRow } from '../model'

/**
 * owb-po5.4 → owr-s1-4 step 4.4: a THIN wrapper over the ONE chat panel (lib/chat-panel ChatPanel), with the props it always had — S2's
 * order design case (portal/customer/orders/view/CustomerCase.tsx) draws it open at an order with a thread inside. The live portal
 * draws the panel through pc/PortalChatPanel (the contract's rows, the port); this wrapper draws the rows it is handed by their words.
 * No dock, no Drawer: the same column beside the page.
 */

export interface ChatPanelModel {
  open: boolean
  /** The chat shown; null: the list. */
  record: ChatRecord | null
  state: 'loading' | 'error' | 'ready'
  rows: readonly ChatRow[]
}

export interface ChatPanelActions {
  onClose?: () => void
  onBack?: () => void
  onPick?: (record: ChatRecord) => void
  onRetry?: () => void
}

/** A row it is handed, as the panel's row: its words are its title (a group's name is drawn as it is), its letters its picture. */
const rowOf = (row: ChatRow): ConversationRow => ({
  key: { recordType: row.record.type === 'Party' ? 'Party' : row.record.type === 'PortalOrderRequest' ? 'PortalOrderRequest' : 'SalesOrder', recordId: row.record.id },
  threadId: null,
  kind: 'GROUP',
  title: { ref: null, customerSeq: null, subject: null, groupName: row.title, customerName: null, companyName: null },
  picture: { kind: 'GENERAL', letters: initialsOf(row.title) },
  life: null,
  memberCount: null,
  last: row.excerpt && row.at ? { messageId: `${row.key}:last`, at: row.at, author: { name: null, you: false, hidden: true }, kind: 'SYSTEM', excerpt: row.excerpt, fileName: null } : null,
  unread: row.newCount,
  mentioned: false,
})

export function ChatPanelView({ model, actions, children }: { model: ChatPanelModel; actions?: ChatPanelActions; children?: ReactNode }) {
  const view: ChatView = !model.open ? { kind: 'closed' } : model.record ? { kind: 'chat', chat: { type: model.record.type, id: model.record.id, label: model.record.label ?? '' } } : { kind: 'list' }
  const list: ListState = model.state === 'ready' ? { state: 'ready', rows: model.rows.map(rowOf), nextCursor: null } : { state: model.state }
  const nav = useMemo<ChatNav>(
    () => ({
      view,
      door: 'portal',
      openChat: (chat) => actions?.onPick?.({ type: chat.type, id: chat.id, label: chat.label }),
      openInfo: () => undefined,
      openPerson: () => undefined,
      openFind: () => undefined,
      openList: () => undefined,
      back: () => actions?.onBack?.(),
      close: () => actions?.onClose?.(),
      refresh: () => actions?.onRetry?.(),
      newGroup: false,
      setNewGroup: () => undefined,
    }),
    [view, actions],
  )
  if (!model.open) return null
  return (
    <ChatPanel
      door="portal"
      id="fw-pchat-panel"
      view={view}
      nav={nav}
      width={400}
      layout="beside"
      list={list}
      tab="ALL"
      unreadMessages={model.rows.reduce((sum, row) => sum + row.newCount, 0)}
      api={{ ...DESIGN_CHAT_API, door: 'portal' }}
      conversation={children}
      narrow={false}
      onTab={() => undefined}
      onPick={(row) => actions?.onPick?.({ type: row.target.type, id: row.target.id, label: row.target.label })}
      onRetry={() => actions?.onRetry?.()}
      onWidth={() => undefined}
    />
  )
}
