'use client'

import { useMemo } from 'react'
import { MessageSquare, MessagesSquare, Search } from 'lucide-react'
import { Button } from '@nexus/ui/primitives'
import { Marked } from '../../../lib/chat-panel/search/view/HitRow'
import { useFloorLanguage } from '../../../lib/floor-words/provider'
import { ChatRow } from '../../../lib/chat-panel/view/ChatRow'
import { ListHead } from '../../../lib/chat-panel/view/ListHead'
import { useLocale, useT } from '../../../lib/i18n/provider'
import { dayOf } from '../../../lib/record-thread/parts/time'
import { WithMessages } from '../../../record-panels/i18n'
import { FloorState } from '../../frame/view/FloorState'
import type { FloorChatRow } from '../api'
import { finding, listRowsOf, sectionsOf, type ChatWords, type CountedMarks, type FindQuery, type FloorListRow, type SeenMarks } from '../model'
import { chatsNamed, listHitsOf, searchWritersOf, type ListHit, type ListSearch } from '../search'
import { Conversation, type ConversationAction, type ConversationModel } from './Conversation'
import { FindBar, SearchTold } from './FindBar'
import { ChatFace, HitThumb, HitWords } from './parts'
import { DashTag } from '../../../lib/record-thread/parts/FloorMarks' // session 5 N23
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
  /** The ids this phone sent ("You" in what the search finds). */
  readonly mine: readonly string[]
  /** The list's search over every floor chat (prototype chatSearchBar('floor', keys)): words, Find in, From anybody. */
  readonly find: FindQuery
  /** What the server found for it (owr-s5-7); null: not asked (no words, no kind). */
  readonly search: ListSearch | null
  /** The chat open (its key), or none: a phone shows the list, a tablet or PC the list and "Pick a chat". */
  readonly chat: ConversationModel | null
  /** The time "today" is read against (fixed in a design case). */
  readonly now?: string
}

export type FloorChatAction =
  | ConversationAction
  | { readonly type: 'open'; readonly key: string }
  | { readonly type: 'listFind'; readonly query: FindQuery }
  | { readonly type: 'retryList' }
  | { readonly type: 'retrySearch' }
  /** A message found in the list: its chat opens there (prototype chatFind). */
  | { readonly type: 'hit'; readonly key: string; readonly id: string }

/**
 * owr-s5-3 step 1 (prototype chat.js `floorChat` :207-210 `chatpage` = `cp-list` + `cp-conv`, `floorChatList` :194-197; css v2
 * `.chatpage`, `.fl .cd-*`; design § 5d row 5, walk 16) — the floor's Chat page, on S1's ONE chat panel's parts with the floor's
 * bigger targets (`fw-cp is-floor`: rows 84, pictures 52, head buttons 48, round buttons 56):
 *
 *   the list     "Chats" (no New group, no ×) · the search bar · the rows: "Floor · everybody" first, then the baskets — the picture,
 *                the title, the time, the preview (or the sub while a chat has no message), the device's unread number
 *                Session 5 (N23 N24; design floor-chats): three parts — "Brand chats (the office is in them)" · "My team" · "Factory" — each
 *                under its heading, and a chat the office closed says "Closed"; nobody's brand chat or team room: the rows alone, as before
 *   searching    (prototype chat.js:198 chatResults('floor', keys, true)) in the rows' place: "Chats · n" whose name holds the words,
 *                then "Messages · n" the server found over every floor chat (the chat's picture or the kind, its name, the time,
 *                "Who: words" marked); a tap opens that chat at the message; "Nothing found" when neither
 *   the chat     Conversation: S1's head row, the feed, the composer
 *   the layout   a tablet / PC (900 px and wider): the list and the chat side by side, the chat open marked in the list, "Pick a chat"
 *                while none is; a phone: the list, then the chat with its back arrow (prototype `chatpage.has-thread`)
 * Right to left in Urdu: the page's direction (FloorApp sets it on <html>); logical CSS properties only; the back chevron flips.
 * owr-s5-23 step 3 (look S5-2 (5), S5-3; P chat.js:187 floorInfo `title: <span class="mono">B-0405</span>`, drawn by the list row, the
 * chat head and a found message's row — the chats found by name use `info.plain`): a basket's NAME is in the MONO face as the floor names
 * a basket elsewhere (`fw-bk-code`). The list row and the head are S1's parts (their title is words), so chat.css sets the face on them —
 * the row by its chat key (`data-chat`, never "everybody"), the head by `data-basket` on the chat's section; a found message's row here
 * by `fw-fchat-bname`. "Floor · everybody" stays in the sans face.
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
  // owr-s5-39 step 2 (look S5-6 (2)): the day words in the FLOOR's language, as the rest of the floor chat's words (null off the floor).
  const floorLocale = useFloorLanguage()
  const today = dayOf(model.now ?? new Date())
  const words = useMemo<ChatWords>(() => ({ t, locale, today, floorLocale }), [t, locale, today, floorLocale])

  if (model.state === 'off') {
    return (
      <div className="fw-fchat-off">
        <FloorState tone="info" icon={<MessagesSquare />} title={t('off.title')} text={t('off.text')} />
      </div>
    )
  }

  const key = model.chat?.key ?? null
  const all = listRowsOf(model.rows, model.seen, model.counted, words)
  const searching = finding(model.find)
  const open = key ? (all.find((row) => row.key === key) ?? null) : null
  const mine = new Set(model.mine)
  const writers = model.search?.state === 'ready' ? searchWritersOf(model.search.results, mine, t) : []
  return (
    <div className={key ? 'fw-cp is-floor fw-fchat has-thread' : 'fw-cp is-floor fw-fchat'} data-floor-chat="page">
      <section className="fw-fchat-list" aria-label={t('list.title')}>
        <ListHead title={t('list.title')} closeLabel={t('head.back')} onClose={null} />
        <FindBar query={model.find} writers={writers} t={t} onFind={(query) => onAction({ type: 'listFind', query })} />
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
          ) : searching ? (
            <ListResults rows={all} find={model.find} search={model.search} mine={mine} words={words} onAction={onAction} />
          ) : all.length === 0 ? (
            <div className="fw-cp-empty">
              <MessageSquare aria-hidden />
              <div>{t('list.none')}</div>
            </div>
          ) : (
            <ListRows rows={all} current={key} t={t} onAction={onAction} />
          )}
        </div>
      </section>
      <section className="fw-fchat-conv" data-basket={open?.kind === 'BASKET' ? 'true' : undefined} aria-label={open?.title ?? t('pick')}>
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

/** The rows, by part when the person has a brand chat or a team room (session 5; model.sectionsOf). */
function ListRows({ rows, current, t, onAction }: { rows: readonly FloorListRow[]; current: string | null; t: ChatWords['t']; onAction: (action: FloorChatAction) => void }) {
  const { heads, parts } = sectionsOf(rows)
  const draw = (row: FloorListRow) => (
    <ChatRow
      key={row.key}
      row={row}
      door="floor"
      noMessage={row.sub}
      newWords={row.unread > 0 ? t('row.new', { count: row.unread }) : null}
      picture={<ChatFace row={row} />}
      badge={row.closed ? <DashTag>{t('row.closed')}</DashTag> : undefined}
      current={row.key === current}
      onPick={(picked) => onAction({ type: 'open', key: picked.key })}
    />
  )
  if (!heads) return rows.map(draw)
  return parts.map((part) => (
    <section key={part.section} className="fw-fchat-part" aria-label={t(`list.section.${part.section}`)}>
      <h3 className="fw-fchat-sech">{t(`list.section.${part.section}`)}</h3>
      <div className="fw-fchat-card">{part.rows.map(draw)}</div>
    </section>
  ))
}

/** The list while searching (prototype chatResults with the chats): the chats named, the messages found, or "Nothing found". */
function ListResults({ rows, find, search, mine, words, onAction }: { rows: readonly FloorListRow[]; find: FindQuery; search: ListSearch | null; mine: ReadonlySet<string>; words: ChatWords; onAction: (action: FloorChatAction) => void }) {
  const { t } = words
  const q = find.q.trim()
  const chats = chatsNamed(rows, q)
  const hits = search?.state === 'ready' ? listHitsOf(search.results, find, rows, mine, words) : []
  const waiting = search !== null && search.state !== 'ready'
  if (chats.length === 0 && hits.length === 0 && !waiting) {
    return (
      <div className="fw-cp-empty">
        <Search aria-hidden />
        <div>{t('find.none')}</div>
      </div>
    )
  }
  return (
    <>
      {chats.length > 0 ? (
        <>
          <p className="fw-fchat-sech">{t('list.found', { count: chats.length })}</p>
          {chats.map((row) => (
            <button key={row.key} type="button" className="fw-cp-row fw-fchat-hit" onClick={() => onAction({ type: 'open', key: row.key })}>
              <ChatFace row={row} />
              <span className="fw-cp-rt">
                <span className="fw-cp-r1">
                  <b className="fw-cp-ell">
                    <Marked text={row.title} q={q} />
                  </b>
                </span>
                <span className="fw-cp-r2">
                  <span className="fw-cp-ell fw-cp-prev">{row.sub}</span>
                </span>
              </span>
            </button>
          ))}
        </>
      ) : null}
      <SearchTold search={search} t={t} onRetry={() => onAction({ type: 'retrySearch' })} />
      {hits.length > 0 ? (
        <>
          <p className="fw-fchat-sech">{t('list.messages', { count: hits.length })}</p>
          {hits.map((hit) => (
            <HitLine key={hit.messageId} hit={hit} q={q} t={t} onOpen={() => onAction({ type: 'hit', key: hit.key, id: hit.messageId })} />
          ))}
        </>
      ) : null}
    </>
  )
}

/**
 * One message found (prototype hitRow with the chat): the photo itself or the voice mark (owr-s5-8), else the chat's picture · the chat's
 * name · the time · "Who: words" with the kind's mark.
 */
function HitLine({ hit, q, t, onOpen }: { hit: ListHit; q: string; t: ChatWords['t']; onOpen: () => void }) {
  return (
    <button type="button" className="fw-cp-row fw-fchat-hit" onClick={onOpen}>
      {hit.kind !== 'TEXT' ? (
        <HitThumb kind={hit.kind} file={hit.file} />
      ) : hit.row ? (
        <ChatFace row={hit.row} />
      ) : (
        <span className="fw-cp-pic fw-fchat-pic" aria-hidden="true">
          <MessageSquare />
        </span>
      )}
      <span className="fw-cp-rt">
        <span className="fw-cp-r1">
          <b className={hit.row?.kind === 'BASKET' ? 'fw-cp-ell fw-fchat-bname' : 'fw-cp-ell'}>{hit.row?.title ?? t('head.chat')}</b>
          {hit.time ? <span className="fw-cp-time">{hit.time}</span> : null}
        </span>
        <span className="fw-cp-r2">
          <span className="fw-cp-ell fw-cp-prev">
            <b>{`${hit.first}: `}</b>
            <HitWords kind={hit.kind} text={hit.text} q={q} seconds={hit.seconds} t={t} />
          </span>
        </span>
      </span>
    </button>
  )
}
