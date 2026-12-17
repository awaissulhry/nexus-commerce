'use client'

import { useEffect, useRef, type KeyboardEvent, type ReactElement } from 'react'
import { MessageSquare } from 'lucide-react'
import { Button } from '@nexus/ui/primitives'
import { useT } from '../../i18n/provider'
import type { ReadPictures } from '../../record-picture/cache'
import { CHAT_BRIDGE_NS } from '../bridge/model'
import { useFloorRooms } from '../bridge/use-floor-rooms' // session 5 N24
import { CHAT_PANEL_NS, formOf, isFloor, type ChatDoor } from '../door'
import type { ChatPanelApi } from '../index'
import { CHAT_TABS, TAB_WORDS, type ChatTab, type ListRow, type ListState } from '../model'
import { useChatNav } from '../nav'
import { ChatSearch, GROUPS_BUILT, MentionBadge, NewBridgeButton, NewGroupButton, NewGroupForm, SEARCH_BUILT, useChatSearchOpen } from '../slots'
import { ChatPicture } from './ChatPicture'
import { ChatRow } from './ChatRow'
import { ListHead } from './ListHead'

export interface ChatListProps {
  readonly door: ChatDoor
  readonly ns?: string
  readonly list: ListState
  readonly tab: ChatTab
  /** The tab's rows, in words (cp/model.ts listRowsOf). */
  readonly rows: readonly ListRow[]
  /** The Unread tab's green number (the new messages). */
  readonly unreadMessages: number
  readonly api: ChatPanelApi
  readonly read?: ReadPictures | null
  readonly onTab: (tab: ChatTab) => void
  readonly onPick: (row: ListRow) => void
  readonly onRetry: () => void
  /** The next page (the server's `nextCursor`): asked when the list's end comes into view. */
  readonly onMore?: () => void
  /** Close the panel; null on the floor door. */
  readonly onClose: (() => void) | null
  /** Session 5 N24: the panel's re-read count — the floor's rooms read again with the list. */
  readonly refresh?: number
}

/**
 * owr-s1-4 step 4.1 (prototype chat.js `chatList`; design § 5d, § 5e) — the list of chats: the head ("Chats" · New group · ×), web B's New
 * group form and search (slots), "Show" All · Unread n · Orders · Groups (tabs, ← → between them), the rows (buttons), and the states:
 * "Reading your chats…" (status) · "The chats could not be read." + Try again (alert) · "No chat here." (empty). The floor door: no
 * New group, no tabs, no close.
 */
export function ChatList({ door, ns = CHAT_PANEL_NS, list, tab, rows, unreadMessages, api, read, onTab, onPick, onRetry, onMore, onClose, refresh = 0 }: ChatListProps): ReactElement {
  const t = useT(ns)
  const form = formOf(door)
  const nav = useChatNav()
  const floor = isFloor(door)
  const searching = useChatSearchOpen()
  const rooms = useFloorRooms(api, tab, refresh, !floor && nav ? nav.openChat : null)
  const bridgeT = useT(CHAT_BRIDGE_NS)
  const tabsRef = useRef<HTMLDivElement>(null)
  const sentinel = useRef<HTMLDivElement>(null)
  const nextCursor = list.state === 'ready' ? list.nextCursor : null
  useEffect(() => {
    const node = sentinel.current
    if (!node || !nextCursor || !onMore || typeof IntersectionObserver === 'undefined') return
    const watch = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) onMore()
    })
    watch.observe(node)
    return () => watch.disconnect()
  }, [nextCursor, onMore])

  const onTabKey = (event: KeyboardEvent<HTMLButtonElement>) => {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
    event.preventDefault()
    const at = CHAT_TABS.indexOf(tab)
    const rtl = getComputedStyle(event.currentTarget).direction === 'rtl'
    const forward = (event.key === 'ArrowRight') !== rtl
    const next = CHAT_TABS[(at + (forward ? 1 : CHAT_TABS.length - 1)) % CHAT_TABS.length]!
    onTab(next)
    requestAnimationFrame(() => tabsRef.current?.querySelector<HTMLButtonElement>(`[data-tab="${next}"]`)?.focus())
  }

  const slot = { door, api } as const
  return (
    <>
      <ListHead
        title={t('list.title')}
        newGroup={
          !floor && GROUPS_BUILT ? (
            <>
              <NewBridgeButton {...slot} />
              <NewGroupButton {...slot} />
            </>
          ) : null
        }
        closeLabel={t(`${form}.close`)}
        onClose={floor ? null : onClose}
      />
      {!floor && GROUPS_BUILT && nav?.newGroup ? (
        <NewGroupForm
          {...slot}
          onDone={() => {
            nav.setNewGroup(false)
            nav.refresh()
          }}
        />
      ) : null}
      {SEARCH_BUILT ? <ChatSearch {...slot} inChat={false} /> : null}
      {searching ? null : (
        <>
          {floor ? null : (
            <div ref={tabsRef} className="fw-cp-tabs" role="tablist" aria-label={t('list.show')}>
              <span className="fw-cp-cap" role="presentation">
                {t('list.show')}
              </span>
              {CHAT_TABS.map((one) => (
                <button key={one} type="button" role="tab" className="fw-cp-tab" data-tab={one} aria-selected={one === tab} tabIndex={one === tab ? 0 : -1} onClick={() => onTab(one)} onKeyDown={onTabKey}>
                  {t(TAB_WORDS[one])}
                  {one === 'UNREAD' && unreadMessages > 0 ? <span className="fw-cp-un">{unreadMessages > 99 ? '99+' : unreadMessages}</span> : null}
                </button>
              ))}
            </div>
          )}
          <div className="fw-cp-list" role={floor ? undefined : 'tabpanel'} aria-label={floor ? t('list.title') : t(TAB_WORDS[tab])}>
            {list.state === 'loading' ? (
              <p className="fw-cp-state" role="status">
                {t(`${form}.reading`)}
              </p>
            ) : list.state === 'error' ? (
              <div className="fw-cp-state" role="alert">
                <span>{t('list.failed')}</span>
                <Button size="sm" onClick={onRetry}>
                  {t(`${form}.retry`)}
                </Button>
              </div>
            ) : rows.length === 0 && rooms.rows.length === 0 ? (
              <div className="fw-cp-empty">
                <MessageSquare aria-hidden />
                <div>{t('list.none')}</div>
              </div>
            ) : (
              <>
                {rooms.rows.length > 0 ? <p className="fw-cpb-rooms-cap">{bridgeT('room.cap')}</p> : null}
                {rooms.rows.map((row) => (
                  <ChatRow
                    key={row.key}
                    row={row}
                    door={door}
                    noMessage={t('row.noMessage')}
                    newWords={row.unread > 0 ? t('row.newCount', { count: row.unread }) : null}
                    picture={<ChatPicture floor picture={null} door={door} title={row.title} />}
                    onPick={rooms.open}
                  />
                ))}
                {rooms.failed ? (
                  <p className="fw-cp-state" role="alert">
                    {bridgeT('refused.roomClosed')}
                  </p>
                ) : null}
                {rooms.rows.length > 0 && rows.length > 0 ? <p className="fw-cpb-rooms-cap">{bridgeT('room.others')}</p> : null}
                {rows.map((row) => (
                  <ChatRow
                    key={row.key}
                    row={row}
                    door={door}
                    noMessage={t('row.noMessage')}
                    newWords={row.unread > 0 ? t('row.newCount', { count: row.unread }) : null}
                    read={read ?? null}
                    badge={SEARCH_BUILT ? <MentionBadge {...slot} chat={row.chat} row={row.row} /> : null}
                    onPick={onPick}
                  />
                ))}
                {nextCursor ? <div ref={sentinel} className="fw-cp-more" aria-hidden="true" /> : null}
              </>
            )}
          </div>
        </>
      )}
    </>
  )
}
