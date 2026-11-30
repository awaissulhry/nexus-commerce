'use client'

import { useLayoutEffect, useMemo, useRef } from 'react'
import { Camera, Clock, Mic, Package, Search, X } from 'lucide-react'
import { Button, FilterChip, Input, Select } from '@nexus/ui/primitives'
import { MessageRow } from '../../../lib/record-thread/card/view/MessageRow'
import { PanelPlaceContext, type PanelPlace } from '../../../lib/record-thread/head/panel-place'
import { PanelHead } from '../../../lib/record-thread/head/view/PanelHead'
import { Avatar } from '../../../lib/record-thread/parts/Avatar'
import { timeOf } from '../../../lib/record-thread/parts/time'
import { senderTone } from '../../../lib/record-thread/parts/tones'
import { MediaWindow } from '../../basket/help/view/MediaWindow'
import { basketPath } from '../../board/model'
import { EVERYBODY, type FloorMessage } from '../api'
import { FIND_KINDS, feedItemsOf, findHits, finding, NO_FIND, rowModelOf, senderKeyOf, whoOf, writersOf, type ChatWords, type FindKind, type FindQuery, type FloorListRow, type SeenMark, type WaitingText } from '../model'
import { Composer, type ComposerAction, type ComposerModel } from './Composer'
import { ChatFace, MentionFlag, PhotoBlock, VoiceBubble } from './parts'
import '../../../lib/record-thread/feed/feed.css'

export interface ConversationModel {
  readonly key: string
  readonly state: 'loading' | 'ready' | 'failed' | 'gone'
  readonly messages: readonly FloorMessage[]
  /** The newest page only: older messages exist (the floor reads no further back). */
  readonly older: boolean
  readonly waiting: readonly WaitingText[]
  /** The ids this phone sent ("You" at a site that names nobody). */
  readonly mine: readonly string[]
  /** What the phone had seen when the chat opened ("3 unread messages" before the first new one). */
  readonly since: SeenMark | null
  /** Search in this chat; null: closed. */
  readonly find: FindQuery | null
  readonly composer: ComposerModel
  /** The photo / voice window. */
  readonly media: { readonly kind: 'PHOTO' | 'AUDIO'; readonly busy: boolean; readonly failed: string | null } | null
}

export type ConversationAction =
  | ComposerAction
  | { readonly type: 'back' }
  | { readonly type: 'retry' }
  | { readonly type: 'find'; readonly query: FindQuery | null }
  | { readonly type: 'jump'; readonly id: string }
  | { readonly type: 'openBasket'; readonly code: string }
  /** A short link ran out before a tap: read the chat again. */
  | { readonly type: 'stale' }
  | { readonly type: 'photo'; readonly blob: Blob }
  | { readonly type: 'voice'; readonly blob: Blob; readonly openedAt: number }
  | { readonly type: 'mediaClose' }

const KIND_ICON: Readonly<Record<FindKind, typeof Search>> = { ALL: Search, PHOTO: Camera, VOICE: Mic }

/**
 * owr-s5-3 step 1 (prototype chat.js `floorConversation` :199-204, `chatFeed`, `chatBubble`, `chatSearchBar`, `chatResults`; design § 5d
 * row 5, walk 16) — one floor chat: the head as S1's ONE row (back · the picture + title + sub · Search · Open the basket on a basket's
 * chat; no close, no info: the floor's Chat is a page), then the feed (day lines, "n unread messages", the bubbles on the shared row:
 * mine on the end side, a run's first bubble with the face and the name; the @ flag, a photo, a voice message, a quote) and the composer;
 * or, with Search open, the search bar and what it finds. No pinned line: the floor's read marks no pin (nothing to draw).
 * `row`: the chat's row of the list (title, sub, the basket); null while the list is not read or does not hold it.
 */
export function Conversation({ model, row, words, onAction }: { model: ConversationModel; row: FloorListRow | null; words: ChatWords; onAction: (action: ConversationAction) => void }) {
  const { t } = words
  const basket = row?.basket ?? null
  const title = row?.title ?? (model.key === EVERYBODY ? t('everybody.title') : t('head.chat'))
  const place = useMemo<PanelPlace>(
    () => ({
      door: 'floor',
      title,
      sub: row?.sub || null,
      picture: <ChatFace row={{ title, basket }} />,
      onBack: () => onAction({ type: 'back' }),
      onClose: null,
      onInfo: null,
      onPerson: null,
      onFind: () => onAction({ type: 'find', query: model.find ? null : NO_FIND }),
      openHref: basket ? basketPath(basket.code) : null,
      onNavigate: () => (basket ? onAction({ type: 'openBasket', code: basket.code }) : undefined),
      narrow: false,
      words: { back: t('head.back'), search: t('head.search'), open: t('head.openBasket') },
      openIcon: <Package size={18} aria-hidden />,
    }),
    [title, basket, row?.sub, model.find, onAction, t],
  )
  const chatName = title
  return (
    <PanelPlaceContext.Provider value={place}>
      <PanelHead />
      {model.find ? (
        <FindView query={model.find} model={model} words={words} onAction={onAction} />
      ) : (
        <>
          <Feed model={model} words={words} onAction={onAction} />
          <Composer model={model.composer} t={t} onAction={onAction} />
        </>
      )}
      <MediaWindow
        open={model.media ? { kind: model.media.kind, title: t(model.media.kind === 'PHOTO' ? 'composer.photoTitle' : 'composer.voiceTitle', { chat: chatName }) } : null}
        busy={model.media?.busy ?? false}
        failed={model.media?.failed ?? null}
        onPhoto={(blob) => onAction({ type: 'photo', blob })}
        onVoice={(blob, openedAt) => onAction({ type: 'voice', blob, openedAt })}
        onClose={() => onAction({ type: 'mediaClose' })}
      />
    </PanelPlaceContext.Provider>
  )
}

function Feed({ model, words, onAction }: { model: ConversationModel; words: ChatWords; onAction: (action: ConversationAction) => void }) {
  const { t } = words
  const feed = useRef<HTMLDivElement>(null)
  const mine = useMemo(() => new Set(model.mine), [model.mine])
  const items = useMemo(() => feedItemsOf(model.messages, model.waiting, mine, model.since, words), [model.messages, model.waiting, mine, model.since, words])
  const quotedAt = useMemo(() => new Map(model.messages.map((message) => [message.id, message.at])), [model.messages])

  // The newest at the bottom, in view: on opening and on each new message (prototype: the feed scrolled to its end).
  useLayoutEffect(() => {
    const element = feed.current
    if (element) element.scrollTop = element.scrollHeight
  }, [items.length, model.key])

  return (
    <div ref={feed} className="fw-fchat-feed" role="log" aria-label={t('feed.label')}>
      {model.older ? (
        <div className="fw-rt-pillrow">
          <p className="fw-rt-pill fw-fchat-quiet">{t('feed.older')}</p>
        </div>
      ) : null}
      {model.state === 'loading' ? (
        <p className="fw-cp-state" role="status">
          {t('feed.reading')}
        </p>
      ) : model.state === 'failed' ? (
        <div className="fw-cp-state" role="alert">
          <span>{t('feed.failed')}</span>
          <Button size="sm" onClick={() => onAction({ type: 'retry' })}>
            {t('feed.retry')}
          </Button>
        </div>
      ) : model.state === 'gone' ? (
        <p className="fw-cp-state" role="alert">
          {t('feed.gone')}
        </p>
      ) : items.length === 0 ? (
        <div className="fw-rt-pillrow">
          <p className="fw-rt-pill">{t('feed.empty')}</p>
        </div>
      ) : (
        items.map((item) => {
          if (item.kind === 'day')
            return (
              <div key={item.key} className="fw-rt-pillrow">
                <p className="fw-rt-pill">{item.text}</p>
              </div>
            )
          if (item.kind === 'unread')
            return (
              <div key={item.key} className="fw-rt-unread" role="separator" aria-label={t('feed.unread', { count: item.count })}>
                <p className="fw-rt-pill">{t('feed.unread', { count: item.count })}</p>
              </div>
            )
          const message = item.message
          return (
            <MessageRow
              key={item.key}
              message={rowModelOf(message, item.mine, words, { waiting: item.waiting, quotedAt: message.quote ? (quotedAt.get(message.quote.id) ?? null) : null })}
              context={{}}
              run={item.place}
              actions={{ onJump: (id) => onAction({ type: 'jump', id }) }}
              top={
                message.erased ? null : (
                  <>
                    {message.mention ? <MentionFlag mention={message.mention} t={t} /> : null}
                    {message.files.map((file) => (file.kind === 'PHOTO' ? <PhotoBlock key={file.id} file={file} t={t} /> : <VoiceBubble key={file.id} file={file} t={t} onStale={() => onAction({ type: 'stale' })} />))}
                  </>
                )
              }
              lines={message.cut && !message.erased ? { words: [{ key: 'cut', draw: (foot) => <p className="fw-rt-bline fw-fchat-quiet">{t('feed.cut')}{foot}</p> }] } : undefined}
              foot={
                item.waiting
                  ? {
                      time: (
                        <span className="fw-fchat-wait">
                          <Clock size={13} aria-hidden />
                          {t('feed.waiting')}
                        </span>
                      ),
                    }
                  : undefined
              }
            />
          )
        })
      )}
    </div>
  )
}

/** Search in this chat (prototype chatSearchBar + chatResults, the floor's chips): words, Find in All · Photos · Voice, from whom. */
function FindView({ query, model, words, onAction }: { query: FindQuery; model: ConversationModel; words: ChatWords; onAction: (action: ConversationAction) => void }) {
  const { t, locale } = words
  const mine = useMemo(() => new Set(model.mine), [model.mine])
  const who = (message: FloorMessage) => whoOf(message.face, message.name, mine.has(message.id), t)
  const hits = findHits(model.messages, query, who)
  const writers = writersOf(model.messages, who)
  const q = query.q.trim().toLowerCase()
  const set = (next: Partial<FindQuery>) => onAction({ type: 'find', query: { ...query, ...next } })
  return (
    <>
      <div className="fw-fchat-find">
        <Input
          type="search"
          className="fw-fchat-q"
          value={query.q}
          placeholder={t('find.box')}
          aria-label={t('find.box')}
          prefix={<Search size={20} aria-hidden />}
          suffix={
            finding(query) ? (
              <Button size="sm" variant="quiet" className="icon fw-fchat-x" aria-label={t('find.clear')} title={t('find.clear')} onClick={() => onAction({ type: 'find', query: NO_FIND })}>
                <X size={20} aria-hidden />
              </Button>
            ) : null
          }
          onChange={(event) => set({ q: event.target.value })}
        />
        <div className="fw-fchat-fk">
          <span className="fw-cp-cap">{t('find.in')}</span>
          {FIND_KINDS.map((kind) => {
            const Icon = KIND_ICON[kind]
            return (
              <FilterChip key={kind} className="fw-fchat-chip" pressed={query.kind === kind} onClick={() => set({ kind })}>
                <Icon size={18} aria-hidden />
                {t(`find.kind.${kind}`)}
              </FilterChip>
            )
          })}
          <Select className="fw-fchat-from" aria-label={t('find.fromLabel')} value={query.from ?? ''} onChange={(event) => set({ from: event.target.value || null })}>
            <option value="">{t('find.from')}</option>
            {writers.map((name) => (
              <option key={name} value={name}>
                {name}
              </option>
            ))}
          </Select>
        </div>
      </div>
      <div className="fw-cp-list fw-fchat-hits">
        {hits.length === 0 ? (
          <div className="fw-cp-empty">
            <Search aria-hidden />
            <div>{t('find.none')}</div>
          </div>
        ) : (
          <>
            <p className="fw-fchat-sech">{t('find.found', { count: hits.length })}</p>
            {hits.map((message) => {
              const name = who(message)
              const own = mine.has(message.id) || message.face === 'YOU'
              return (
                <button key={message.id} type="button" className="fw-cp-row fw-fchat-hit" onClick={() => onAction({ type: 'jump', id: message.id })}>
                  {message.kind === 'VOICE' ? (
                    <span className="fw-cp-pic fw-fchat-pic" aria-hidden="true">
                      <Mic />
                    </span>
                  ) : message.kind === 'PHOTO' ? (
                    <span className="fw-cp-pic fw-fchat-pic" aria-hidden="true">
                      {message.files[0]?.src ? <img src={message.files[0].src} alt="" /> : <Camera />}
                    </span>
                  ) : (
                    <Avatar name={!own && message.face === 'FLOOR' ? null : name} px={40} tone={senderTone(senderKeyOf(message.face, message.name, own))} />
                  )}
                  <span className="fw-cp-rt">
                    <span className="fw-cp-r1">
                      <b className="fw-cp-ell">{name}</b>
                      <span className="fw-cp-time">{timeOf(message.at, locale)}</span>
                    </span>
                    <span className="fw-cp-r2">
                      <span className="fw-cp-ell fw-cp-prev">
                        {message.kind === 'VOICE' ? t('row.voice') : message.kind === 'PHOTO' && !message.text.trim() ? t('row.photo') : <Marked text={message.text} q={q} />}
                      </span>
                    </span>
                  </span>
                </button>
              )
            })}
          </>
        )}
      </div>
    </>
  )
}

/** The words found, marked (prototype markQ: a little before them, then the find in <mark>). */
function Marked({ text, q }: { text: string; q: string }) {
  const at = q ? text.toLowerCase().indexOf(q) : -1
  if (at < 0) return <>{text}</>
  const from = Math.max(0, at - 22)
  return (
    <>
      {from > 0 ? '…' : ''}
      {text.slice(from, at)}
      <mark>{text.slice(at, at + q.length)}</mark>
      {text.slice(at + q.length)}
    </>
  )
}
