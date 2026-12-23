'use client'

import { createElement, useMemo, type ReactElement } from 'react'
import type { ChatDoor } from '../door'
import type { ChatPanelApi } from '../index'
import type { ChatTab, ListState } from '../model'
import type { ChatNav } from '../nav'
import type { ChatView } from '../state'
import type { ChatLayout } from '../width'
import { PanelHead } from '../../record-thread/head/view/PanelHead'
import { ChatPanel } from './ChatPanel'

/** A design case of the panel (cp/fixtures.ts `SCR-006-panel`): made-up rows, no call. */
export interface PanelCaseModel {
  readonly door: ChatDoor
  readonly view: ChatView
  readonly list: ListState
  readonly tab: ChatTab
  readonly unreadMessages: number
  readonly width: number
  readonly layout: ChatLayout
  readonly api: ChatPanelApi
}

/** The design frame's panel: the real ChatPanel on a fixed model; one chat shows a stand-in conversation. */
export function PanelCase({ model }: { model: PanelCaseModel }): ReactElement {
  const nav = useMemo<ChatNav>(
    () => ({ view: model.view, door: model.door, openChat: () => undefined, openInfo: () => undefined, openPerson: () => undefined, openFind: () => undefined, openList: () => undefined, back: () => undefined, close: () => undefined, refresh: () => undefined, newGroup: false, setNewGroup: () => undefined }),
    [model.view, model.door],
  )
  return (
    <div className="fw-cp-case" style={{ position: 'relative', display: 'flex', blockSize: '720px' }}>
      <div style={{ flex: '1 1 auto' }} />
      <ChatPanel
        door={model.door}
        id="design-chat-panel"
        view={model.view}
        nav={nav}
        width={model.width}
        layout={model.layout}
        big={model.door === 'office' ? { on: model.layout === 'big', set: () => undefined } : null}
        list={model.list}
        tab={model.tab}
        unreadMessages={model.unreadMessages}
        api={model.api}
        conversation={createElement('section', { className: 'fw-rt-column is-docked' }, createElement(PanelHead), createElement('div', { className: 'fw-rt-feed' }))}
        openHrefOf={(chat) => (chat.type === 'SalesOrder' ? `/w/demo/sales/orders/${chat.id}` : null)}
        narrow={model.width < 400}
        focusSeq={0}
        onTab={() => undefined}
        onPick={() => undefined}
        onRetry={() => undefined}
        onWidth={() => undefined}
      />
    </div>
  )
}
