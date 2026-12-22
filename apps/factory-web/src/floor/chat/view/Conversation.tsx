'use client'

import { useEffect, useLayoutEffect, useMemo, useRef } from 'react'
import { Clock, Package, Search, Shield } from 'lucide-react'
import { Banner } from '@nexus/ui/components'
import { Button } from '@nexus/ui/primitives'
import { MessageRow } from '../../../lib/record-thread/card/view/MessageRow'
import { PanelPlaceContext, type PanelPlace } from '../../../lib/record-thread/head/panel-place'
import { PanelHead } from '../../../lib/record-thread/head/view/PanelHead'
import { PinnedBar } from '../../../lib/record-thread/head/view/PinnedBar'
import { Avatar } from '../../../lib/record-thread/parts/Avatar'
import { KindTag } from '../../../lib/record-thread/parts/FloorMarks' // session 5 N24
import { MediaWindow } from '../../basket/help/view/MediaWindow'
import { basketPath } from '../../board/model'
import { EVERYBODY, type FloorMessage, type FloorPinned } from '../api'
import { chatKindOf, feedItemsOf, FLOOR_TONES, floorToneOf, handIn, NO_FIND, rowModelOf, toAnswer, type ChatWords, type FindQuery, type FloorListRow, type SeenMark, type WaitingText } from '../model'
import { asksServer, listHitsOf, pinOf, searchWritersOf, type ListSearch } from '../search'
import { Answers } from './Answers'
import { Composer, type ComposerAction, type ComposerModel } from './Composer'
import { FindBar, SearchTold } from './FindBar'
import { ChatFace, HitThumb, HitWords, MentionFlag, PaperBlock, PaperWaits, PhotoBlock, VoiceBubble } from './parts'
import '../../../lib/record-thread/feed/feed.css'

export interface ConversationModel {
  readonly key: string
  readonly state: 'loading' | 'ready' | 'failed' | 'gone'
  readonly messages: readonly FloorMessage[]
  /** Older messages exist above the oldest read (owr-s5-8: the feed reads them at its top, `before` the oldest; prototype holds all). */
  readonly older: boolean
  readonly waiting: readonly WaitingText[]
  /** The ids this phone sent ("You" at a site that names nobody). */
  readonly mine: readonly string[]
  /** What the phone had seen when the chat opened ("3 unread messages" before the first new one). */
  readonly since: SeenMark | null
  /** Search in this chat; null: closed. */
  readonly find: FindQuery | null
  /** What the server found in this chat for it (owr-s5-7 `key`); null: not asked (no words, no kind). */
  readonly search: ListSearch | null
  readonly composer: ComposerModel
  /** The photo window (the camera; a voice message records in the composer's strip). */
  readonly media: { readonly kind: 'PHOTO'; readonly busy: boolean; readonly failed: string | null } | null
  /** The chat's newest pinned message (owr-s5-7; the office pins, the floor shows it); null: none. */
  readonly pinned: FloorPinned | null
}

export type ConversationAction =
  | ComposerAction
  | { readonly type: 'back' }
  | { readonly type: 'retry' }
  | { readonly type: 'retryFind' }
  | { readonly type: 'find'; readonly query: FindQuery | null }
  | { readonly type: 'jump'; readonly id: string }
  /** owr-s5-8: the feed came to its top: read the page before the oldest message (one read at a time; none when nothing is older). */
  | { readonly type: 'older' }
  | { readonly type: 'openBasket'; readonly code: string }
  /** A short link ran out before a tap: read the chat again. */
  | { readonly type: 'stale' }
  | { readonly type: 'photo'; readonly blob: Blob }
  | { readonly type: 'mediaClose' }
  /** Session 5 N24: the next message answers this one. */
  | { readonly type: 'reply'; readonly id: string }

/**
 * owr-s5-3 step 1 (prototype chat.js `floorConversation` :199-204, `chatFeed`, `chatBubble`, `chatSearchBar`, `chatResults`; design § 5d
 * row 5, walk 16) — one floor chat: the head as S1's ONE row (back · the picture + title + sub · Search · Open the basket on a basket's
 * chat; no close, no info: the floor's Chat is a page), then the feed (day lines, "n unread messages", the bubbles on the shared row:
 * mine on the end side, a run's first bubble with the face and the name; the @ flag, a photo, a voice message, a quote) and the composer;
 * or, with Search open, the search bar and what it finds. The pinned line (prototype :204 `cd-pin`) is S1's ONE pinned bar under the
 * head, with the floor's words: a tap goes to the message (owr-s5-8: one not read yet is read first, page by page — FloorChat).
 * owr-s5-8: the feed holds the whole chat as the prototype does — at its top it reads the page before the oldest message, and the place
 * on the screen stays where it was.
 * Session 5 (N23 N24; design floor-bridge): a chat with the brand says under its head that the office reads it all and that no price goes
 * here; a bubble says what it is (Update · Question) over its words and carries a Reply button; a paper shows its type; a chat the office
 * closed is read, its composer is one line.
 * `row`: the chat's row of the list (title, sub, the basket); null while the list is not read or does not hold it.
 */
/** owr-s5-24 step 3 (look S5-4 (2)): the shared row's quote of the Office's words wears the Office's blue too (rt QuoteBlock `tones`). */
const FEED_CONTEXT = { tones: FLOOR_TONES }

export function Conversation({ model, row, words, onAction }: { model: ConversationModel; row: FloorListRow | null; words: ChatWords; onAction: (action: ConversationAction) => void }) {
  const { t } = words
  const basket = row?.basket ?? null
  const kind = chatKindOf(model.key)
  const title = row?.title ?? (model.key === EVERYBODY ? t('everybody.title') : t('head.chat'))
  const place = useMemo<PanelPlace>(
    () => ({
      door: 'floor',
      title,
      sub: row?.sub || null,
      picture: <ChatFace row={{ title, basket, kind }} />,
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
    [title, basket, kind, row?.sub, model.find, onAction, t],
  )
  const chatName = title
  // Something to answer: somebody else spoke last, and nothing is written, asked or on its way here.
  const answer = model.state === 'ready' && model.composer.text === '' && !model.composer.replyTo && !model.composer.deleting && model.waiting.length === 0 ? toAnswer(model.messages, new Set(model.mine)) : null
  return (
    <PanelPlaceContext.Provider value={place}>
      <PanelHead />
      {model.find ? (
        <FindView query={model.find} model={model} words={words} onAction={onAction} />
      ) : (
        <>
          {kind === 'BRIDGE' ? (
            <Banner tone="info" icon={<Shield size={18} aria-hidden />} className="fw-fchat-banner">
              {t('bridge.banner')}
            </Banner>
          ) : null}
          <Pinned model={model} t={t} onAction={onAction} />
          <Feed model={model} words={words} reply={row?.closed !== true} onAction={onAction} />
          {answer && row?.closed !== true ? <Answers messageId={answer.id} problem={handIn(model.key)} busy={model.composer.busy} t={t} onAction={onAction} /> : null}
          <Composer model={model.composer} t={t} hand={handIn(model.key)} closed={row?.closed === true} onAction={onAction} />
        </>
      )}
      <MediaWindow
        open={model.media ? { kind: model.media.kind, title: t('composer.photoTitle', { chat: chatName }) } : null}
        busy={model.media?.busy ?? false}
        failed={model.media?.failed ?? null}
        onPhoto={(blob) => onAction({ type: 'photo', blob })}
        onVoice={(blob, openedAt) => onAction({ type: 'voice', blob, openedAt })}
        onClose={() => onAction({ type: 'mediaClose' })}
      />
    </PanelPlaceContext.Provider>
  )
}

/** The pinned line: S1's ONE pinned bar (who in the floor's words: You · Office · a worker's name · The floor). */
function Pinned({ model, t, onAction }: { model: ConversationModel; t: ChatWords['t']; onAction: (action: ConversationAction) => void }) {
  const pins = useMemo(() => (model.pinned ? [pinOf(model.pinned, new Set(model.mine), t)] : []), [model.pinned, model.mine, t])
  return <PinnedBar pins={pins} onJump={(id) => onAction({ type: 'jump', id })} />
}

/** owr-s5-8: the feed reads the page before its oldest message when it comes this near its top. */
export const OLDER_AT_PX = 120

/** What the feed drew last: its chat, its first message, its last item, and how far the bottom of the scroll was from where it stood. */
export interface Drawn {
  readonly key: string
  readonly first: string | null
  readonly last: string | null
  readonly fromEnd: number
}

/**
 * owr-s5-8 — where the feed stands after a draw: older messages came above (same chat, same last item, another first message) → the
 * same place (the same distance from the end); another chat, a new last item, or the first draw → the end (the newest in view); else
 * where it is (null).
 */
export function feedPlaceOf(was: Drawn | null, now: Omit<Drawn, 'fromEnd'>, scrollHeight: number): number | null {
  if (was && was.key === now.key && was.last === now.last && was.first !== now.first && was.first !== null) return scrollHeight - was.fromEnd
  if (!was || was.key !== now.key || was.last !== now.last) return scrollHeight
  return null
}

/** owr-s5-26 step 6: the feed stands at its end (the newest in view) — what lies below the top of the view fits in it (2 px of slack). */
export const atFeedEnd = (fromEnd: number, clientHeight: number): boolean => fromEnd <= clientHeight + 2

/**
 * owr-s5-27 step 1 — whether the feed HOLDS its end (`held`: it stood there and nobody moved it up since) and where it stood when it was
 * last seen (`top`, its scrollTop).
 */
export interface FeedHold {
  readonly held: boolean
  readonly top: number
}

/** A feed opens holding its end (the newest in view, as the prototype's feed). */
export const OPEN_HOLD: FeedHold = { held: true, top: 0 }

/**
 * owr-s5-26 step 6 (look7-A: a basket chat opened at its TOP, the newest photo out of view) — a photo of the feed has no height until it
 * loads (parts.tsx PhotoBlock: its size is the picture's), so the jump to the end ran on a shorter feed and the photos then grew it under
 * the view: a feed that stood at its end goes to its end again (the newest in view, as the prototype's feed).
 * owr-s5-27 step 1 (look8 S5-3 (9b): once in six phone opens B-0001J2's chat stood 324 px above its end, every picture loaded) — the
 * owr-s5-26 rule judged "at its end" from the place the last scroll event read. That event can come from the feed's own jump AFTER a
 * second picture already grew the feed (a picture has its size before its `load`), and the phone's sheet can change the room under it:
 * the place read was then "above the end", and the next picture let the feed stand there. Now the feed HOLDS its end (`FeedHold`): only a
 * move UP that leaves the end lets go — the person's scroll, or a jump to a message. The feed's own jump, the browser keeping a part in
 * place (it moves the view down), a picture, a row or the room that changes size never let go: a held feed goes to its end again.
 * Called on every scroll, picture load, size change and draw. A feed within 2 px of its end is at its end and is not moved (a slow drag
 * of the person is never pulled back).
 */
export function keptAtEnd(element: { scrollTop: number; readonly scrollHeight: number; readonly clientHeight: number }, was: FeedHold): FeedHold {
  const top = element.scrollTop
  if (atFeedEnd(element.scrollHeight - top, element.clientHeight)) return { held: true, top }
  if (!was.held || top < was.top) return { held: false, top }
  element.scrollTop = element.scrollHeight
  return { held: true, top: element.scrollTop }
}

function Feed({ model, words, reply, onAction }: { model: ConversationModel; words: ChatWords; /* session 5 N24: a Reply button (no: a closed chat) */ reply: boolean; onAction: (action: ConversationAction) => void }) {
  const { t } = words
  const feed = useRef<HTMLDivElement>(null)
  const drawn = useRef<Drawn | null>(null)
  // owr-s5-27 step 1: the feed holds its end (keptAtEnd); `sizes` hears the feed's room and each of its rows change size
  const hold = useRef<FeedHold>(OPEN_HOLD)
  const sizes = useRef<ResizeObserver | null>(null)
  const mine = useMemo(() => new Set(model.mine), [model.mine])
  const items = useMemo(() => feedItemsOf(model.messages, model.waiting, mine, model.since, words), [model.messages, model.waiting, mine, model.since, words])
  const quotedAt = useMemo(() => new Map(model.messages.map((message) => [message.id, message.at])), [model.messages])
  const first = model.messages[0]?.id ?? null
  const last = items.length > 0 ? items[items.length - 1]!.key : null
  const readsOlder = model.older && model.state === 'ready'

  // The newest at the bottom, in view: on opening and on each new message (prototype: the feed scrolled to its end). owr-s5-8: older
  // messages read above keep the place where it was; a feed that does not fill its room (nothing to scroll up) reads the older now.
  useLayoutEffect(() => {
    const element = feed.current
    if (!element) return
    const was = drawn.current
    const place = feedPlaceOf(was, { key: model.key, first, last }, element.scrollHeight)
    if (place !== null) element.scrollTop = place
    // owr-s5-27 step 1: the jump to the end holds the end; a held feed stays at its end (older pages above, a row that changed)
    hold.current = keptAtEnd(element, hold.current)
    for (const row of Array.from(element.children)) sizes.current?.observe(row)
    drawn.current = { key: model.key, first, last, fromEnd: element.scrollHeight - element.scrollTop }
    const fresh = !was || was.key !== model.key || was.first !== first
    if (fresh && readsOlder && element.scrollHeight <= element.clientHeight) onAction({ type: 'older' })
  }, [items, first, last, model.key, readsOlder, onAction])

  // owr-s5-26 step 6: a photo that loads after the jump to the end keeps a feed that stood at its end there (keptAtEnd). `load` does not
  // bubble: the feed listens in the capture phase, so every picture under it is heard (the photos, a quote's, a face).
  // owr-s5-27 step 1: a ResizeObserver also hears the feed's room (the phone's sheet settling) and each row (a picture sized before its
  // load, a voice, a font) — its first call also catches a picture that loaded before the feed listened.
  useEffect(() => {
    const element = feed.current
    if (!element) return
    const keep = () => {
      hold.current = keptAtEnd(element, hold.current)
      if (drawn.current) drawn.current = { ...drawn.current, fromEnd: element.scrollHeight - element.scrollTop }
    }
    const onLoad = (event: Event) => {
      if (event.target instanceof HTMLImageElement) keep()
    }
    element.addEventListener('load', onLoad, true)
    const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(keep) : null
    sizes.current = observer
    observer?.observe(element)
    for (const row of Array.from(element.children)) observer?.observe(row)
    return () => {
      element.removeEventListener('load', onLoad, true)
      observer?.disconnect()
      sizes.current = null
    }
  }, [])

  const onScroll = () => {
    const element = feed.current
    if (!element) return
    // owr-s5-27 step 1: a scroll the person did not make (the feed's own jump read on a feed a picture grew) keeps a held feed at its end
    hold.current = keptAtEnd(element, hold.current)
    if (drawn.current) drawn.current = { ...drawn.current, fromEnd: element.scrollHeight - element.scrollTop }
    if (readsOlder && element.scrollTop <= OLDER_AT_PX) onAction({ type: 'older' })
  }

  return (
    <div ref={feed} className="fw-fchat-feed" role="log" aria-label={t('feed.label')} onScroll={onScroll}>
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
              context={FEED_CONTEXT}
              run={item.place}
              actions={{ onJump: (id) => onAction({ type: 'jump', id }), ...(reply ? { onOk: (id: string, word: 'OK' | 'LATER' | null) => onAction({ type: 'ok', id, word }) } : {}) }}
              menu={reply && !item.waiting && !message.erased ? { rows: item.mine && message.face !== 'OFFICE' ? ['reply', 'delete'] : ['reply'], onPick: (action) => onAction({ type: action === 'delete' ? 'delete' : 'reply', id: message.id }), quickOnly: true } : null}
              top={
                message.erased ? null : (
                  <>
                    {message.floorKind ? <p className="fw-fchat-flagrow"><KindTag kind={message.floorKind} label={t(`kind.${message.floorKind}`)} /></p> : null}
                    {message.mention ? <MentionFlag mention={message.mention} t={t} /> : null}
                    {message.fileWaits ? <PaperWaits t={t} /> : null}
                    {message.files.map((file) => (file.kind === 'PHOTO' ? <PhotoBlock key={file.id} file={file} t={t} /> : file.kind === 'FILE' ? <PaperBlock key={file.id} file={file} t={t} onStale={() => onAction({ type: 'stale' })} /> : <VoiceBubble key={file.id} file={file} t={t} onStale={() => onAction({ type: 'stale' })} />))}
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

/**
 * Search in this chat (prototype chat.js:204 `chatSearchBar('floor', [key], true)` + `chatResults(…, false)`, the floor's chips): words,
 * Find in All · Photos · Voice, from whom — the server finds over the whole chat (owr-s5-7 `key`), "From anybody" filters here. A hit
 * (prototype hitRow, the same parts as the list's — owr-s5-8): the photo itself or the voice mark, else the writer's face · who · the
 * time · the words with the kind's mark; a tap goes to the message (read first when it is older than what the feed holds).
 * owr-s5-16 (look S5-3b): before anything is asked (no words, Find in All) the bar stands alone — never "Nothing found" for nothing asked.
 */
function FindView({ query, model, words, onAction }: { query: FindQuery; model: ConversationModel; words: ChatWords; onAction: (action: ConversationAction) => void }) {
  const { t } = words
  const mine = useMemo(() => new Set(model.mine), [model.mine])
  const results = model.search?.state === 'ready' ? model.search.results : []
  const hits = listHitsOf(results, query, [], mine, words)
  const writers = searchWritersOf(results, mine, t)
  const q = query.q.trim()
  const asked = asksServer(query) || model.search !== null
  return (
    <>
      <FindBar query={query} writers={writers} t={t} onFind={(next) => onAction({ type: 'find', query: next })} />
      <div className="fw-cp-list fw-fchat-hits">
        <SearchTold search={model.search} t={t} onRetry={() => onAction({ type: 'retryFind' })} />
        {!asked || model.search?.state === 'reading' || model.search?.state === 'failed' || model.search?.state === 'offline' ? null : hits.length === 0 ? (
          <div className="fw-cp-empty">
            <Search aria-hidden />
            <div>{t('find.none')}</div>
          </div>
        ) : (
          <>
            <p className="fw-fchat-sech">{t('find.found', { count: hits.length })}</p>
            {hits.map((hit) => (
              <button key={hit.messageId} type="button" className="fw-cp-row fw-fchat-hit" onClick={() => onAction({ type: 'jump', id: hit.messageId })}>
                {hit.kind !== 'TEXT' ? (
                  <HitThumb kind={hit.kind} file={hit.file} />
                ) : (
                  <Avatar name={!hit.own && hit.face === 'FLOOR' ? null : hit.who} px={40} tone={floorToneOf(hit.face, hit.name, hit.own)} />
                )}
                <span className="fw-cp-rt">
                  <span className="fw-cp-r1">
                    <b className="fw-cp-ell">{hit.who}</b>
                    {hit.time ? <span className="fw-cp-time">{hit.time}</span> : null}
                  </span>
                  <span className="fw-cp-r2">
                    <span className="fw-cp-ell fw-cp-prev">
                      <HitWords kind={hit.kind} text={hit.text} q={q} seconds={hit.seconds} t={t} />
                    </span>
                  </span>
                </span>
              </button>
            ))}
          </>
        )}
      </div>
    </>
  )
}
