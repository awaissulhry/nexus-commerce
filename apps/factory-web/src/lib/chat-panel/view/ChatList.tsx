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
import { keyOf, TAB_WORDS, tabsFor, withRooms, type ChatTab, type ListRow, type ListState } from '../model'
import { useChatNav } from '../nav'
import { ChatSearch, GROUPS_BUILT, MentionBadge, NewGroupForm, SEARCH_BUILT, useChatSearchOpen } from '../slots'
import { ChatPicture } from './ChatPicture'
import { ChatRow } from './ChatRow'
import { ListHead } from './ListHead'
import { NewMenu } from './NewMenu'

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
  /** Under 400 px: the portal's New group is its icon. */
  readonly narrow?: boolean
  /** The big view, where the window has room for it. */
  readonly big?: { readonly on: boolean; readonly set: (on: boolean) => void } | null
  /** The chat open beside the list (its row's key): the big view. */
  readonly current?: string | null
}

/**
 * The list of chats: the head ("Chats" · one New · ×), one search, one row of filters (All · Unread n · Orders · Groups · Floor; tabs, ← →
 * between them), the rows (buttons) with the floor's rooms among them by time, and the states: "Reading your chats…" (status) · "The chats
 * could not be read." + Try again (alert) · "No chat here." (empty). A new group's form stands in the list's place until it is started or left.
 * The floor door: no New, no filters, no close.
 */
export function ChatList({ door, ns = CHAT_PANEL_NS, list, tab, rows, unreadMessages, api, read, onTab, onPick, onRetry, onMore, onClose, refresh = 0, narrow = false, big = null, current = null }: ChatListProps): ReactElement {
  const t = useT(ns)
  const form = formOf(door)
  const nav = useChatNav()
  const floor = isFloor(door)
  const searching = useChatSearchOpen()
  const rooms = useFloorRooms(api, tab, refresh, !floor && nav ? nav.openChat : null)
  const bridgeT = useT(CHAT_BRIDGE_NS)
  const tabs = tabsFor(rooms.offered || tab === 'FLOOR')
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
    const at = tabs.indexOf(tab)
    const rtl = getComputedStyle(event.currentTarget).direction === 'rtl'
    const forward = (event.key === 'ArrowRight') !== rtl
    const next = tabs[(at + (forward ? 1 : tabs.length - 1)) % tabs.length]!
    onTab(next)
    requestAnimationFrame(() => tabsRef.current?.querySelector<HTMLButtonElement>(`[data-tab="${next}"]`)?.focus())
  }

  const slot = { door, api } as const
  const making = !floor && GROUPS_BUILT && nav?.newGroup === true
  return (
    <>
      <ListHead
        title={t(making ? 'list.newGroup' : 'list.title')}
        back={making ? { label: t(`${form}.back`), onBack: () => nav!.setNewGroup(false) } : null}
        newGroup={!floor && GROUPS_BUILT && !making ? <NewMenu {...slot} narrow={narrow} /> : null}
        size={big && !floor ? { big: big.on, label: t(big.on ? 'list.small' : 'list.big'), onSize: () => big.set(!big.on) } : null}
        closeLabel={t(`${form}.close`)}
        onClose={floor ? null : onClose}
      />
      {making ? (
        <div className="fw-cp-list">
          <NewGroupForm
            {...slot}
            onDone={() => {
              nav!.setNewGroup(false)
              nav!.refresh()
            }}
          />
        </div>
      ) : null}
      {SEARCH_BUILT && !making ? <ChatSearch {...slot} inChat={false} /> : null}
      {searching || making ? null : (
        <>
          {floor ? null : (
            <div ref={tabsRef} className="fw-cp-tabs" role="tablist" aria-label={t('list.show')}>
              {tabs.map((one) => (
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
                {rooms.failed ? (
                  <p className="fw-cp-state" role="alert">
                    {bridgeT('refused.roomClosed')}
                  </p>
                ) : null}
                {withRooms(rows, rooms.rows).map((row) =>
                  'room' in row ? (
                    <ChatRow
                      key={row.key}
                      row={row}
                      door={door}
                      noMessage={t('row.noMessage')}
                      newWords={row.unread > 0 ? t('row.newCount', { count: row.unread }) : null}
                      current={current !== null && row.room.recordId !== null && keyOf({ type: row.room.recordType, id: row.room.recordId }) === current}
                      picture={<ChatPicture floor picture={null} door={door} title={row.title} />}
                      onPick={rooms.open}
                    />
                  ) : (
                    <ChatRow
                      key={row.key}
                      row={row}
                      door={door}
                      noMessage={t('row.noMessage')}
                      newWords={row.unread > 0 ? t('row.newCount', { count: row.unread }) : null}
                      current={current !== null && row.key === current}
                      read={read ?? null}
                      badge={SEARCH_BUILT ? <MentionBadge {...slot} chat={row.chat} row={row.row} /> : null}
                      onPick={onPick}
                    />
                  ),
                )}
                {nextCursor ? <div ref={sentinel} className="fw-cp-more" aria-hidden="true" /> : null}
              </>
            )}
          </div>
        </>
      )}
    </>
  )
}
