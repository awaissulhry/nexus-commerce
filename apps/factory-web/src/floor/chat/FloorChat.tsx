'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { useSearchParams } from 'next/navigation'
import { newIdempotencyKey } from '../../lib/api/client'
import { useT } from '../../lib/i18n/provider'
import { measureVoice } from '../basket/help/media'
import { mediaName } from '../basket/help/model'
import { basketPath } from '../board/model'
import { FloorFrameView } from '../frame/view/FloorFrameView'
import { useFloor, useFloorRouter } from '../FloorApp'
import { useFloorKeys } from '../keys'
import type { TaskProblem } from '../tasks/shared/task-api'
import { postChatMessage, readChatMessages, uploadChatFile, type FloorMessage, type Mention, type Posted } from './api'
import { chatKeyFrom, chatPath, mergeMessages, refusalKey, saidAfterSend, seenAfter, type FindQuery, type SeenMark } from './model'
import { withMine, withSeen, withWaiting } from './seen'
import { floorChat, useFloorChat } from './store'
import type { ComposerModel } from './view/Composer'
import type { ConversationModel } from './view/Conversation'
import { FloorChatView, type FloorChatAction } from './view/FloorChatView'

/** The open chat is read again this often while it is on the screen and the network is there. */
export const CHAT_EVERY_MS = 10_000

type ChatRead = { readonly key: string; readonly state: ConversationModel['state']; readonly messages: readonly FloorMessage[]; readonly older: boolean }

const NO_COMPOSER: ComposerModel = { text: '', mention: null, roles: false, online: true, busy: false, said: null }

/**
 * owr-s5-3 step 1 — the live `/floor/chat` (one chat open: `?key=everybody` or `?key=<basket id>`): the list from the floor chat's ONE
 * state (FloorChatHost reads it), the open chat read on opening, every 10 seconds while on the screen and after each send; on the
 * screen = seen (the mark stays on this phone). A text sent with no network waits on the phone (the host sends it again with its own
 * id); a photo or a voice message needs the network (the floor's ONE photo / voice window). Every move goes through the floor's moves.
 */
export function FloorChatPage() {
  const store = useFloor()
  const router = useFloorRouter()
  const params = useSearchParams()
  const { frame, onFrame } = store.frame('nav.chat', { showHome: true })
  const { api, me, online, sessionEnded } = store
  const t = useT('floor-chat')
  const chat = useFloorChat()
  const key = chatKeyFrom(params.get('key'))

  const [query, setQuery] = useState('')
  const [read, setRead] = useState<ChatRead | null>(null)
  const [find, setFind] = useState<FindQuery | null>(null)
  const [composer, setComposer] = useState<ComposerModel>(NO_COMPOSER)
  const [media, setMedia] = useState<ConversationModel['media']>(null)
  const [since, setSince] = useState<SeenMark | null>(null)
  const [jump, setJump] = useState<string | null>(null)
  const reading = useRef(false)

  // Opening the page reads the list now (the host reads it every minute).
  useEffect(() => {
    void floorChat.refresh?.()
  }, [])

  // Another chat: its own search, words and window; what the phone had seen of it ("n unread messages").
  useEffect(() => {
    setFind(null)
    setComposer(NO_COMPOSER)
    setMedia(null)
    setSince(key ? (floorChat.getSnapshot().book.seen[key] ?? null) : null)
    setRead(key ? { key, state: 'loading', messages: [], older: false } : null)
  }, [key])

  const problem = useCallback(
    (found: TaskProblem): ConversationModel['state'] | null => {
      if (found.kind === 'signedOut') {
        void sessionEnded()
        return null
      }
      if (found.kind === 'conflict') floorChat.set({ on: false })
      return found.kind === 'notFound' ? 'gone' : 'failed'
    },
    [sessionEnded],
  )

  /** The chat's newest page (on opening, and to renew the short links of its photos and voice messages). */
  const readNewest = useCallback(async () => {
    if (!key || chat.on !== true) return
    const answer = await readChatMessages(api, key)
    if (answer.ok) {
      const page = answer.value
      return setRead((now) => ({ key, state: 'ready', messages: now && now.key === key ? mergeMessages(now.messages, page.messages) : page.messages, older: page.more }))
    }
    const state = problem(answer.problem)
    if (state) setRead((now) => (now && now.key === key && now.state === 'ready' ? now : { key, state, messages: [], older: false }))
  }, [api, key, chat.on, problem])

  /** What came since the last message read (page after page while more came). */
  const readNew = useCallback(async () => {
    if (!key || reading.current) return
    const last = read && read.key === key && read.state === 'ready' ? read.messages[read.messages.length - 1] : undefined
    if (!last) return void readNewest()
    reading.current = true
    try {
      let after = last.id
      let came: FloorMessage[] = []
      for (let page = 0; page < 5; page += 1) {
        const answer = await readChatMessages(api, key, after)
        if (!answer.ok) {
          problem(answer.problem)
          break
        }
        came = [...came, ...answer.value.messages]
        const newest = answer.value.messages[answer.value.messages.length - 1]
        if (!answer.value.more || !newest) break
        after = newest.id
      }
      if (came.length > 0) setRead((now) => (now && now.key === key ? { ...now, messages: mergeMessages(now.messages, came) } : now))
    } finally {
      reading.current = false
    }
  }, [api, key, read, readNewest, problem])

  useEffect(() => {
    if (key && chat.on === true && read?.key === key && read.state === 'loading') void readNewest()
  }, [key, chat.on, read, readNewest])

  useEffect(() => {
    if (!key || !online || chat.on !== true) return
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') void readNew()
    }, CHAT_EVERY_MS)
    return () => window.clearInterval(timer)
  }, [key, online, chat.on, readNew])

  // On the screen = seen (prototype floorConversation): the newest message read, kept on this phone only.
  const newest = read && read.key === key ? read.messages[read.messages.length - 1] : undefined
  useEffect(() => {
    if (!key || !newest) return
    const book = floorChat.getSnapshot().book
    floorChat.keepBook(withSeen(book, key, seenAfter(book.seen[key], newest)))
  }, [key, newest])

  // A text that waited and was refused when it went: its chat says why, once.
  useEffect(() => {
    if (!key) return
    const mine = chat.refused.filter((one) => one.key === key)
    if (mine.length === 0) return
    const last = mine[mine.length - 1]!
    setComposer((now) => ({ ...now, said: { tone: 'danger', words: `${t(refusalKey(last.code) ?? 'composer.failed')} “${last.text}”` } }))
    floorChat.set({ refused: chat.refused.filter((one) => one.key !== key) })
  }, [key, chat.refused, t])

  // A found message or a quote: the feed shows it.
  useEffect(() => {
    if (!jump || find) return
    const element = document.getElementById(`message-${jump}`)
    element?.scrollIntoView({ block: 'center' })
    element?.focus({ preventScroll: true })
    setJump(null)
  }, [jump, find])

  const said = useCallback(
    (found: TaskProblem): string => (found.kind === 'refused' ? (refusalKey(found.code) ? t(refusalKey(found.code)!) : found.message) : found.kind === 'notFound' ? t('feed.gone') : t('composer.failed')),
    [t],
  )

  const afterSend = useCallback(
    (posted: Posted, mention: Mention | null) => {
      floorChat.keepBook(withMine(floorChat.getSnapshot().book, posted.messageId))
      setComposer((now) => ({ ...now, busy: false, said: { tone: 'success', words: t(saidAfterSend(mention, posted.ask)) } }))
      void readNew()
      void floorChat.refresh?.()
    },
    [readNew, t],
  )

  const sendText = useCallback(async () => {
    const text = composer.text.trim()
    if (!key || !text || composer.busy) return
    const mention = composer.mention
    const waiting = { clientEventId: newIdempotencyKey(), key, text, mention, at: new Date().toISOString() }
    const keep = () => {
      floorChat.keepBook(withWaiting(floorChat.getSnapshot().book, waiting))
      setComposer((now) => ({ ...now, busy: false, said: { tone: 'warning', words: t('composer.waiting') } }))
    }
    setComposer((now) => ({ ...now, text: '', mention: null, roles: false, busy: true, said: null }))
    if (!online) return keep()
    const answer = await postChatMessage(api, key, { clientEventId: waiting.clientEventId, text, ...(mention ? { mention } : {}), occurredAt: waiting.at })
    if (answer.ok) return afterSend(answer.value, mention)
    if (answer.problem.kind === 'offline' || answer.problem.kind === 'unavailable') return keep()
    if (answer.problem.kind === 'signedOut') return void sessionEnded()
    // A refusal: the words stay in the box with the @, the line says why.
    setComposer((now) => ({ ...now, text, mention, busy: false, said: { tone: 'danger', words: said(answer.problem) } }))
  }, [api, key, composer.text, composer.busy, composer.mention, online, afterSend, sessionEnded, said, t])

  const sendFile = useCallback(
    async (blob: Blob, kind: 'PHOTO' | 'AUDIO', openedAt = Date.now()) => {
      if (!key) return
      setMedia({ kind, busy: true, failed: null })
      const seconds = kind === 'AUDIO' ? await measureVoice(blob, openedAt) : undefined
      const row = chat.rows?.find((one) => one.key === key)
      const up = await uploadChatFile(api, key, blob, mediaName(row?.title ?? 'FLOOR', kind === 'PHOTO' ? 'photo' : 'voice', new Date(), blob.type), seconds)
      if (!up.ok) {
        if (up.problem.kind === 'signedOut') return void sessionEnded()
        return setMedia({ kind, busy: false, failed: said(up.problem) })
      }
      const mention = composer.mention
      const answer = await postChatMessage(api, key, { clientEventId: newIdempotencyKey(), fileIds: [up.value.fileId], ...(mention ? { mention } : {}) })
      if (!answer.ok) {
        if (answer.problem.kind === 'signedOut') return void sessionEnded()
        return setMedia({ kind, busy: false, failed: said(answer.problem) })
      }
      setMedia(null)
      setComposer((now) => ({ ...now, mention: null, roles: false }))
      afterSend(answer.value, mention)
    },
    [api, key, chat.rows, composer.mention, afterSend, sessionEnded, said],
  )

  const onAction = useCallback(
    (action: FloorChatAction) => {
      switch (action.type) {
        case 'open':
          return router.push(chatPath(action.key))
        case 'back':
          return router.push(chatPath(null))
        case 'query':
          return setQuery(action.q)
        case 'retryList':
          return void floorChat.refresh?.()
        case 'retry':
          setRead((now) => (now ? { ...now, state: 'loading' } : now))
          return
        case 'stale':
          return void readNewest()
        case 'find':
          return setFind(action.query)
        case 'jump':
          setFind(null)
          return setJump(action.id)
        case 'openBasket':
          return router.push(basketPath(action.code))
        case 'text':
          return setComposer((now) => ({ ...now, text: action.text, said: null }))
        case 'send':
          return void sendText()
        case 'roles':
          return setComposer((now) => ({ ...now, roles: action.open }))
        case 'mention':
          return setComposer((now) => ({ ...now, mention: action.mention, roles: false }))
        case 'media':
          return setMedia({ kind: action.kind, busy: false, failed: null })
        case 'mediaClose':
          return setMedia((now) => (now?.busy ? now : null))
        case 'photo':
          return void sendFile(action.blob, 'PHOTO')
        case 'voice':
          return void sendFile(action.blob, 'AUDIO', action.openedAt)
      }
    },
    [router, readNewest, sendText, sendFile],
  )

  useFloorKeys({ escape: () => (find ? setFind(null) : key ? router.push(chatPath(null)) : undefined) })

  if (!me) return null
  const state = chat.on === false ? 'off' : chat.rows ? 'ready' : online ? 'loading' : 'failed'
  const open: ConversationModel | null =
    key && read && read.key === key
      ? {
          key,
          state: read.state,
          messages: read.messages,
          older: read.older,
          waiting: chat.book.waiting.filter((one) => one.key === key),
          mine: chat.book.mine,
          since,
          find,
          composer: { ...composer, online },
          media,
        }
      : null
  return (
    <FloorFrameView frame={frame} onFrame={onFrame}>
      <FloorChatView model={{ state, rows: chat.rows ?? [], seen: chat.book.seen, counted: chat.counted, query, chat: open }} onAction={onAction} />
    </FloorFrameView>
  )
}
