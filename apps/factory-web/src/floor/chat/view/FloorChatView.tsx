'use client'

import { useMemo } from 'react'
import { MessageSquare, MessagesSquare, Search, X } from 'lucide-react'
import { Button, Input } from '@nexus/ui/primitives'
import { ChatRow } from '../../../lib/chat-panel/view/ChatRow'
import { ListHead } from '../../../lib/chat-panel/view/ListHead'
import { useLocale, useT } from '../../../lib/i18n/provider'
import { dayOf } from '../../../lib/record-thread/parts/time'
import { WithMessages } from '../../../record-panels/i18n'
import { FloorState } from '../../frame/view/FloorState'
import type { FloorChatRow } from '../api'
import { findChats, listRowsOf, type ChatWords, type CountedMarks, type SeenMarks } from '../model'
import { Conversation, type ConversationAction, type ConversationModel } from './Conversation'
import { ChatFace } from './parts'
import '../../../lib/chat-panel/chat-panel.css'
import '../chat.css'

/** The shared parts' own words (the bubble's row, its files' lock, the composer's counter): loaded beside the floor's catalogue. */
export const SHARED_NAMESPACES = ['record-thread-card', 'record-files', 'record-thread-composer', 'chat-panel'] as const

export interface FloorChatViewModel {
  /** The list: being read, read, failed; `off`: the site's gate is OFF (a link from before; the tab is gone). */
  readonly state: 'loading' | 'ready' | 'failed' | 'off'
  /** The list as the server gave it; the view orders it and puts it in words. */
  readonly rows: readonly FloorChatRow[]
  /** What this phone saw of each chat, and the new messages counted (the device's unread). */
  readonly seen: SeenMarks
  readonly counted: CountedMarks
  /** The list's search words. */
  readonly query: string
  /** The chat open (its key), or none: a phone shows the list, a tablet or PC the list and "Pick a chat". */
  readonly chat: ConversationModel | null
  /** The time "today" is read against (fixed in a design case). */
  readonly now?: string
}

export type FloorChatAction = ConversationAction | { readonly type: 'open'; readonly key: string } | { readonly type: 'query'; readonly q: string } | { readonly type: 'retryList' }

/**
 * owr-s5-3 step 1 (prototype chat.js `floorChat` :207-210 `chatpage` = `cp-list` + `cp-conv`, `floorChatList` :194-197; css v2
 * `.chatpage`, `.fl .cd-*`; design § 5d row 5, walk 16) — the floor's Chat page, on S1's ONE chat panel's parts with the floor's
 * bigger targets (`fw-cp is-floor`: rows 84, pictures 52, head buttons 48, round buttons 56):
 *
 *   the list     "Chats" (no New group, no ×) · the search box · the rows: "Floor · everybody" first, then the baskets — the picture,
 *                the title, the time, the preview (or the sub while a chat has no message), the device's unread number
 *   the chat     Conversation: S1's head row, the feed, the composer
 *   the layout   a tablet / PC (900 px and wider): the list and the chat side by side, the chat open marked in the list, "Pick a chat"
 *                while none is; a phone: the list, then the chat with its back arrow (prototype `chatpage.has-thread`)
 * Right to left in Urdu: the page's direction (FloorApp sets it on <html>); logical CSS properties only; the back chevron flips.
 */
export function FloorChatView({ model, onAction }: { model: FloorChatViewModel; onAction: (action: FloorChatAction) => void }) {
  return (
    <WithMessages namespaces={SHARED_NAMESPACES}>
      <ChatPage model={model} onAction={onAction} />
    </WithMessages>
  )
}

function ChatPage({ model, onAction }: { model: FloorChatViewModel; onAction: (action: FloorChatAction) => void }) {
  const t = useT('floor-chat')
  const locale = useLocale()
  const today = dayOf(model.now ?? new Date())
  const words = useMemo<ChatWords>(() => ({ t, locale, today }), [t, locale, today])

  if (model.state === 'off') {
    return (
      <div className="fw-fchat-off">
        <FloorState tone="info" icon={<MessagesSquare />} title={t('off.title')} text={t('off.text')} />
      </div>
    )
  }

  const key = model.chat?.key ?? null
  const all = listRowsOf(model.rows, model.seen, model.counted, words)
  const rows = findChats(all, model.query)
  const searching = model.query.trim() !== ''
  const open = key ? (all.find((row) => row.key === key) ?? null) : null
  return (
    <div className={key ? 'fw-cp is-floor fw-fchat has-thread' : 'fw-cp is-floor fw-fchat'} data-floor-chat="page">
      <section className="fw-fchat-list" aria-label={t('list.title')}>
        <ListHead title={t('list.title')} closeLabel={t('head.back')} onClose={null} />
        <div className="fw-fchat-find">
          <Input
            type="search"
            className="fw-fchat-q"
            value={model.query}
            placeholder={t('find.box')}
            aria-label={t('find.box')}
            prefix={<Search size={20} aria-hidden />}
            suffix={
              searching ? (
                <Button size="sm" variant="quiet" className="icon fw-fchat-x" aria-label={t('find.clear')} title={t('find.clear')} onClick={() => onAction({ type: 'query', q: '' })}>
                  <X size={20} aria-hidden />
                </Button>
              ) : null
            }
            onChange={(event) => onAction({ type: 'query', q: event.target.value })}
          />
        </div>
        <div className="fw-cp-list" aria-label={t('list.title')}>
          {model.state === 'loading' ? (
            <p className="fw-cp-state" role="status">
              {t('list.reading')}
            </p>
          ) : model.state === 'failed' ? (
            <div className="fw-cp-state" role="alert">
              <span>{t('list.failed')}</span>
              <Button size="sm" onClick={() => onAction({ type: 'retryList' })}>
                {t('list.retry')}
              </Button>
            </div>
          ) : rows.length === 0 ? (
            <div className="fw-cp-empty">
              {searching ? <Search aria-hidden /> : <MessageSquare aria-hidden />}
              <div>{t(searching ? 'find.none' : 'list.none')}</div>
            </div>
          ) : (
            <>
              {searching ? <p className="fw-fchat-sech">{t('list.found', { count: rows.length })}</p> : null}
              {rows.map((row) => (
                <ChatRow
                  key={row.key}
                  row={row}
                  door="floor"
                  noMessage={row.sub}
                  newWords={row.unread > 0 ? t('row.new', { count: row.unread }) : null}
                  picture={<ChatFace row={row} />}
                  current={row.key === key}
                  onPick={(picked) => onAction({ type: 'open', key: picked.key })}
                />
              ))}
            </>
          )}
        </div>
      </section>
      <section className="fw-fchat-conv" aria-label={open?.title ?? t('pick')}>
        {model.chat ? (
          <Conversation model={model.chat} row={open} words={words} onAction={onAction} />
        ) : (
          <div className="fw-cp-empty fw-fchat-pick">
            <MessageSquare aria-hidden />
            <div>
              <b>{t('pick')}</b>
            </div>
          </div>
        )}
      </section>
    </div>
  )
}
