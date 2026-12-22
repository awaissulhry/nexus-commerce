'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useSearchParams } from 'next/navigation'
import { floorFileTypeOf } from '@nexus/factory-domain/threads/chat/floor-chat' // session 5 N24
import { newIdempotencyKey } from '../../lib/api/client'
import { useT } from '../../lib/i18n/provider'
import { CHAT_VOICE_SECONDS } from '../../lib/record-thread/voice/model'
import { measureVoice } from '../../lib/voice'
import type { OkWord } from '@nexus/factory-domain/threads/chat/oks'
import type { MessageOks } from '../../lib/record-thread/card/view/OkPills'
import { oksAfter, withOksOf } from '../../lib/record-thread/oks'
import { fetchBasket } from '../basket/api'
import type { CallGroup, HelpRead } from '../basket/help/api'
import { HelpWindow } from '../basket/help/HelpWindow'
import { mediaName } from '../basket/help/model'
import { BASKET_NS } from '../basket/parts'
import { refusalWordsOf } from '../basket/refusal'
import { basketPath } from '../board/model'
import { FloorFrameView } from '../frame/view/FloorFrameView'
import { useFloor, useFloorRouter } from '../FloorApp'
import { useFloorKeys } from '../keys'
import type { TaskOutcome, TaskProblem } from '../tasks/shared/task-api'
import { TASK_ROUTES } from '../tasks/routes'
import { deleteInChat, postChatMessage, readChatMessages, readOlderMessages, sayOkInChat, uploadChatFile, type FloorMessage, type FloorPinned, type Posted } from './api'
import { chatKeyFrom, chatKindOf, chatPath, jumpStepOf, mergeMessages, NO_FIND, refusalKey, saidAfterSend, seenAfter, waitingMediaOf, wordsOrKind, type FindQuery, type SeenMark } from './model'
import { MEDIA_KEPT, phoneMedia } from './media-kept'
import { withMine, withSeen, withWaiting } from './seen'
import { useKeptLooks } from './use-kept-looks'
import { floorChat, useFloorChat } from './store'
import { useFloorSearch } from './use-search'
import type { ComposerModel } from './view/Composer'
import type { ConversationModel } from './view/Conversation'
import { FloorChatView, type FloorChatAction } from './view/FloorChatView'

/** The open chat is read again this often while it is on the screen and the network is there. */
export const CHAT_EVERY_MS = 10_000

type ChatRead = { readonly key: string; readonly state: ConversationModel['state']; readonly messages: readonly FloorMessage[]; readonly older: boolean; readonly pinned: FloorPinned | null }

const NO_COMPOSER: ComposerModel = { text: '', replyTo: null, online: true, busy: false, said: null, deleting: null }

/** The network is not there, or went while it was sent. */
const noNetwork = (kind: string): boolean => kind === 'offline' || kind === 'unavailable'

/** After a send the next message answers nothing. */
const PLAIN = { replyTo: null } as const

/** What a photo, a voice message or a paper is sent with: the message it answers. */
const sentWith = (composer: Pick<ComposerModel, 'replyTo'>) => ({
  ...(composer.replyTo ? { replyToMessageId: composer.replyTo.id } : {}),
})

/**
 * owr-s5-3 step 1 — the live `/floor/chat` (one chat open: `?key=everybody` or `?key=<basket id>`): the list from the floor chat's ONE
 * state (FloorChatHost reads it), the open chat read on opening, every 10 seconds while on the screen and after each send; on the
 * screen = seen (the mark stays on this phone). A text sent with no network waits on the phone (the host sends it again with its own
 * id); a photo (the floor's ONE photo window) or a voice message (the composer's recording strip) needs the network. The list's search
 * asks the server (owr-s5-7) a moment after the last key; a message found opens its chat at that message. Every move goes through the
 * floor's moves. owr-s5-8: the chat holds its older messages too (prototype chatFind / chatJump): the feed's top reads the page before
 * the oldest message, and a jump to a message not read yet reads older pages until it is there (model.jumpStepOf, at most JUMP_PAGES).
 * Session 5 (N24): a message says what it answers — a text that waits for the network too; a paper goes at once, as a photo does.
 * One tap says OK or Later under a message (it reads so at once, then as the server says); the hand and "Problem" open the floor's ONE help window: the
 * basket's own over its chat, the station's page anywhere else.
 */
export function FloorChatPage() {
  const store = useFloor()
  const router = useFloorRouter()
  const params = useSearchParams()
  const { frame, onFrame } = store.frame('nav.chat', { showHome: true })
  const { api, me, online, sessionEnded } = store
  const t = useT('floor-chat')
  const tb = useT(BASKET_NS)
  const chat = useFloorChat()
  const key = chatKeyFrom(params.get('key'))

  const [listFind, setListFind] = useState<FindQuery>(NO_FIND)
  const [read, setRead] = useState<ChatRead | null>(null)
  const [find, setFind] = useState<FindQuery | null>(null)
  const [composer, setComposer] = useState<ComposerModel>(NO_COMPOSER)
  const [media, setMedia] = useState<ConversationModel['media']>(null)
  const [since, setSince] = useState<SeenMark | null>(null)
  /** A message to show: in this chat (a quote, a find, the pinned line) or in the chat a list search opens; `pages`: older pages read for it. */
  const [jump, setJump] = useState<{ readonly key: string; readonly id: string; readonly pages: number } | null>(null)
  const reading = useRef(false)
  /** owr-s5-8: an older page is being read (one at a time); `olderEnded` counts the reads that ended (a waiting jump looks again). */
  const readingOlder = useRef(false)
  const [olderEnded, setOlderEnded] = useState(0)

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
    setRead(key ? { key, state: 'loading', messages: [], older: false, pinned: null } : null)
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
      return setRead((now) => ({ key, state: 'ready', messages: now && now.key === key ? mergeMessages(now.messages, page.messages) : page.messages, older: page.more, pinned: page.pinned }))
    }
    const state = problem(answer.problem)
    if (state) setRead((now) => (now && now.key === key && now.state === 'ready' ? now : { key, state, messages: [], older: false, pinned: null }))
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
      let pinned: FloorPinned | null | undefined
      for (let page = 0; page < 5; page += 1) {
        const answer = await readChatMessages(api, key, after)
        if (!answer.ok) {
          problem(answer.problem)
          break
        }
        came = [...came, ...answer.value.messages]
        pinned = answer.value.pinned
        const newest = answer.value.messages[answer.value.messages.length - 1]
        if (!answer.value.more || !newest) break
        after = newest.id
      }
      // The newest pin comes with every read (an office pin shows with the next read).
      const pinMoved = pinned !== undefined && (pinned?.messageId ?? null) !== (read?.pinned?.messageId ?? null)
      if (came.length > 0 || pinMoved) setRead((now) => (now && now.key === key ? { ...now, messages: mergeMessages(now.messages, came), pinned: pinned === undefined ? now.pinned : pinned } : now))
    } finally {
      reading.current = false
    }
  }, [api, key, read, readNewest, problem])

  useEffect(() => {
    if (key && chat.on === true && read?.key === key && read.state === 'loading') void readNewest()
  }, [key, chat.on, read, readNewest])

  /**
   * owr-s5-8 — the page before the oldest message read (the feed's top; a jump to a message not read yet), one at a time; nothing when
   * nothing is older. The page joins the chat (each message once, in time order); `older` says whether older ones still exist. A failed
   * read changes nothing (the next scroll to the top asks again); signed out / the gate closed as every read.
   */
  const readOlder = useCallback(async (): Promise<boolean> => {
    const oldest = key && read && read.key === key && read.state === 'ready' && read.older ? read.messages[0] : undefined
    if (!key || !oldest || readingOlder.current) return false
    readingOlder.current = true
    try {
      const answer = await readOlderMessages(api, key, oldest.id)
      if (!answer.ok) {
        problem(answer.problem)
        return false
      }
      const page = answer.value
      setRead((now) => (now && now.key === key ? { ...now, messages: mergeMessages(now.messages, page.messages), older: page.more, pinned: page.pinned } : now))
      return true
    } finally {
      readingOlder.current = false
      setOlderEnded((count) => count + 1)
    }
  }, [api, key, read, problem])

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
    setComposer((now) => ({ ...now, said: { tone: 'danger', words: `${t(refusalKey(last.code, key) ?? 'composer.failed')} “${last.text}”` } }))
    floorChat.set({ refused: chat.refused.filter((one) => one.key !== key) })
  }, [key, chat.refused, t])

  // A found message, a quote or the pinned line: the feed shows it once its chat is read (prototype chatFind / chatJump) — scrolled to
  // and focused. owr-s5-8: one older than what is read is read first, page by page (model.jumpStepOf, at most JUMP_PAGES); not found
  // by then, or a read that fails: the chat stays open at its end and nothing is said.
  useEffect(() => {
    if (!jump || find || jump.key !== key || !read || read.key !== key || read.state === 'loading') return
    const step = jumpStepOf(jump, read, readingOlder.current)
    if (step === 'show') {
      const element = document.getElementById(`message-${jump.id}`)
      element?.scrollIntoView({ block: 'center' })
      element?.focus({ preventScroll: true })
      return setJump(null)
    }
    if (step === 'stop') return setJump(null)
    // An older page under way (the feed's top asked): this runs again when it ends (`olderEnded`).
    if (step === 'wait') return
    setJump({ ...jump, pages: jump.pages + 1 })
    void readOlder().then((done) => {
      if (!done) setJump(null)
    })
  }, [jump, find, key, read, readOlder, olderEnded])

  // The two search bars (owr-s5-7): the list's over every floor chat, the open chat's over that chat alone.
  const signedOut = useCallback(() => void sessionEnded(), [sessionEnded])
  const gateClosed = useCallback(() => floorChat.set({ on: false }), [])
  const { search: listFound, retry: retryListSearch } = useFloorSearch({ api, query: listFind, chatKey: null, live: chat.on === true, online, onSignedOut: signedOut, onGateClosed: gateClosed })
  const { search: chatFound, retry: retryChatSearch } = useFloorSearch({ api, query: find ?? NO_FIND, chatKey: key, live: chat.on === true && key !== null && find !== null, online, onSignedOut: signedOut, onGateClosed: gateClosed })

  // owr-s5-24 step 9 (b): a refusal the chat has no words for says the floor's own words (basket/refusal.ts), never the office's English.
  const said = useCallback(
    (found: TaskProblem): string => (found.kind === 'refused' ? (refusalKey(found.code, key) ? t(refusalKey(found.code, key)!) : refusalWordsOf(found.code, tb)) : found.kind === 'notFound' ? t('feed.gone') : t('composer.failed')),
    [t, tb, key],
  )

  const afterSend = useCallback(
    (posted: Posted, paperWaits = false) => {
      floorChat.keepBook(withMine(floorChat.getSnapshot().book, posted.messageId))
      setComposer((now) => ({ ...now, busy: false, said: { tone: 'success', words: t(saidAfterSend(paperWaits)) } }))
      void readNew()
      void floorChat.refresh?.()
    },
    [readNew, t],
  )

  const sendText = useCallback(async () => {
    const text = composer.text.trim()
    if (!key || !text || composer.busy) return
    const { replyTo } = composer
    const waiting = { clientEventId: newIdempotencyKey(), key, text, mention: null, floorKind: null, replyTo, at: new Date().toISOString() }
    const keep = () => {
      floorChat.keepBook(withWaiting(floorChat.getSnapshot().book, waiting))
      setComposer((now) => ({ ...now, busy: false, said: { tone: 'warning', words: t('composer.waiting') } }))
    }
    setComposer((now) => ({ ...now, ...PLAIN, text: '', busy: true, said: null }))
    if (!online) return keep()
    const answer = await postChatMessage(api, key, { clientEventId: waiting.clientEventId, text, ...sentWith(composer), occurredAt: waiting.at })
    if (answer.ok) return afterSend(answer.value)
    if (answer.problem.kind === 'offline' || answer.problem.kind === 'unavailable') return keep()
    if (answer.problem.kind === 'signedOut') return void sessionEnded()
    // A refusal: the words stay in the box with what they answer, the line says why.
    setComposer((now) => ({ ...now, text, replyTo, busy: false, said: { tone: 'danger', words: said(answer.problem) } }))
  }, [api, key, composer, online, afterSend, sessionEnded, said, t])

  /** A photo, a voice message or a paper (session 5 N24) up to the chat, then its message (with the message it answers). */
  const postFile = useCallback(
    async (chatKey: string, blob: Blob, kind: 'PHOTO' | 'AUDIO' | 'FILE', seconds?: number): Promise<TaskOutcome<Posted>> => {
      const row = chat.rows?.find((one) => one.key === chatKey)
      // A paper keeps its own name: the office reads it when it checks the paper (the floor reads its type alone); photos and voices are named here.
      const name = kind === 'FILE' && blob instanceof File ? blob.name : mediaName(chatKindOf(chatKey) === 'BASKET' ? (row?.title ?? 'FLOOR') : 'FLOOR', kind === 'PHOTO' ? 'photo' : 'voice', new Date(), blob.type)
      const up = await uploadChatFile(api, chatKey, blob, name, seconds)
      if (!up.ok) return up
      return postChatMessage(api, chatKey, { clientEventId: newIdempotencyKey(), fileIds: [up.value.fileId], ...sentWith(composer) })
    },
    [api, chat.rows, composer],
  )

  /** No network: the photo or the voice message waits on this phone and goes by itself. False: the phone could not keep it. */
  const keepMedia = useCallback(
    async (chatKey: string, blob: Blob, kind: 'PHOTO' | 'AUDIO', seconds: number | null): Promise<boolean> => {
      const clientEventId = newIdempotencyKey()
      if (floorChat.getSnapshot().book.waiting.filter((one) => one.media).length >= MEDIA_KEPT || !(await phoneMedia().put(clientEventId, blob))) return false
      const row = chat.rows?.find((one) => one.key === chatKey)
      floorChat.keepBook(withWaiting(floorChat.getSnapshot().book, waitingMediaOf({ clientEventId, key: chatKey, title: row?.title ?? null, kind, type: blob.type, seconds, replyTo: composer.replyTo, at: new Date() })))
      setComposer((now) => ({ ...now, ...PLAIN, busy: false, said: { tone: 'warning', words: t('composer.waiting') } }))
      return true
    },
    [chat.rows, composer.replyTo, t],
  )

  /** The camera's photo: the floor's ONE photo window shows the sending and a refusal. */
  const sendPhoto = useCallback(
    async (blob: Blob) => {
      if (!key) return
      setMedia({ kind: 'PHOTO', busy: true, failed: null })
      const answer = online ? await postFile(key, blob, 'PHOTO') : null
      if (!answer || (!answer.ok && noNetwork(answer.problem.kind))) {
        if (await keepMedia(key, blob, 'PHOTO', null)) return setMedia(null)
        return setMedia({ kind: 'PHOTO', busy: false, failed: t('composer.needsNetwork') })
      }
      if (!answer.ok) {
        if (answer.problem.kind === 'signedOut') return void sessionEnded()
        return setMedia({ kind: 'PHOTO', busy: false, failed: said(answer.problem) })
      }
      setMedia(null)
      setComposer((now) => ({ ...now, ...PLAIN }))
      afterSend(answer.value)
    },
    [key, online, postFile, keepMedia, afterSend, sessionEnded, said, t],
  )

  /** The recording strip's voice message (≤ 120 s, the chat's limit): the composer's line says how it went. */
  const sendVoice = useCallback(
    async (blob: Blob, openedAt: number) => {
      if (!key) return
      setComposer((now) => ({ ...now, busy: true, said: null }))
      const seconds = await measureVoice(blob, openedAt, CHAT_VOICE_SECONDS)
      const answer = online ? await postFile(key, blob, 'AUDIO', seconds) : null
      if (!answer || (!answer.ok && noNetwork(answer.problem.kind))) {
        if (await keepMedia(key, blob, 'AUDIO', seconds)) return
        return setComposer((now) => ({ ...now, busy: false, said: { tone: 'warning', words: t('composer.voiceOffline') } }))
      }
      if (!answer.ok) {
        if (answer.problem.kind === 'signedOut') return void sessionEnded()
        return setComposer((now) => ({ ...now, busy: false, said: { tone: 'danger', words: said(answer.problem) } }))
      }
      setComposer((now) => ({ ...now, ...PLAIN }))
      afterSend(answer.value)
    },
    [key, online, postFile, keepMedia, afterSend, sessionEnded, said, t],
  )

  /** Session 5 N24 — the paperclip's paper, sent at once (as a photo); in a chat with the brand the line says it waits for the office. */
  const sendPaper = useCallback(
    async (file: File) => {
      if (!key || composer.busy) return
      if (!online) return setComposer((now) => ({ ...now, said: { tone: 'warning', words: t('composer.fileOffline') } }))
      if (floorFileTypeOf(file.type) === null) return setComposer((now) => ({ ...now, said: { tone: 'danger', words: t('refusal.NOT_A_CHAT_FILE') } }))
      setComposer((now) => ({ ...now, busy: true, said: null }))
      const answer = await postFile(key, file, 'FILE')
      if (!answer.ok) {
        if (answer.problem.kind === 'signedOut') return void sessionEnded()
        return setComposer((now) => ({ ...now, busy: false, said: { tone: 'danger', words: said(answer.problem) } }))
      }
      setComposer((now) => ({ ...now, ...PLAIN }))
      afterSend(answer.value, chatKindOf(key) === 'BRIDGE')
    },
    [key, online, composer.busy, postFile, afterSend, sessionEnded, said, t],
  )

  /** One tap under a message: it reads so at once, then as the server says; it could not be said: as it was, and the line says why. */
  const sayOk = useCallback(
    async (id: string, word: OkWord | null) => {
      const was = read?.messages.find((one) => one.id === id)?.oks ?? null
      if (!key || !online) return setComposer((now) => ({ ...now, said: { tone: 'warning', words: t('composer.needsNetwork') } }))
      const show = (oks: MessageOks | null) => setRead((now) => (now && now.key === key ? { ...now, messages: withOksOf(now.messages, id, oks) } : now))
      show(oksAfter(was, word))
      setComposer((now) => ({ ...now, said: word ? { tone: 'success', words: t(`answer.said${word}`), undoOk: id } : null }))
      const answer = await sayOkInChat(api, key, id, word, newIdempotencyKey())
      if (answer.ok) return show(answer.value.oks)
      show(was)
      if (answer.problem.kind === 'signedOut') return void sessionEnded()
      setComposer((now) => ({ ...now, said: { tone: 'danger', words: t('answer.failed') } }))
    },
    [api, key, online, read, sessionEnded, t],
  )
  /** The worker's own message, asked first, then deleted for everyone: the line "deleted" stays. */
  const deleteOwn = useCallback(
    async (id: string) => {
      if (!key || composer.busy) return
      setComposer((now) => ({ ...now, busy: true, said: null }))
      const answer = await deleteInChat(api, key, id, newIdempotencyKey())
      if (!answer.ok && answer.problem.kind === 'signedOut') return void sessionEnded()
      if (answer.ok) setRead((now) => (now && now.key === key ? { ...now, messages: now.messages.map((one) => (one.id === id ? { ...one, erased: true, text: '', files: [], quote: null, oks: undefined } : one)) } : now))
      setComposer((now) => ({ ...now, busy: false, deleting: null, said: answer.ok ? { tone: 'success', words: t('del.done') } : { tone: 'danger', words: t('del.failed') } }))
      if (answer.ok) void floorChat.refresh?.()
    },
    [api, key, composer.busy, sessionEnded, t],
  )
  // The help window of the open basket (who shall help, or what is wrong); anywhere else the station's own help page.
  const [help, setHelp] = useState<{ readonly kind: CallGroup; readonly read: HelpRead } | null>(null)
  const askHelp = useCallback(
    async (kind: CallGroup) => {
      const code = key && chatKindOf(key) === 'BASKET' ? (chat.rows?.find((one) => one.key === key)?.title ?? null) : null
      const answer = code ? await fetchBasket(api, code, false) : null
      if (answer?.ok && answer.value.basket) {
        const { basket, picture, here, flags, notes } = answer.value
        return setHelp({ kind, read: { basket, picture: picture ?? null, here: here ?? null, flags: flags ?? { problem: null, ask: null, answer: null }, notes: notes ?? [] } })
      }
      if (answer && !answer.ok && answer.problem.kind === 'signedOut') return void sessionEnded()
      router.push(TASK_ROUTES.help)
    },
    [api, key, chat.rows, router, sessionEnded],
  )

  const onAction = useCallback(
    (action: FloorChatAction) => {
      switch (action.type) {
        case 'open':
          return router.push(chatPath(action.key))
        case 'back':
          return router.push(chatPath(null))
        case 'listFind':
          return setListFind(action.query)
        case 'retryList':
          return void floorChat.refresh?.()
        case 'retrySearch':
          return retryListSearch()
        case 'retryFind':
          return retryChatSearch()
        case 'hit':
          // A message found over every chat: its chat opens there, the list keeps the search (prototype chatFind).
          setFind(null)
          setJump({ key: action.key, id: action.id, pages: 0 })
          return action.key === key ? undefined : router.push(chatPath(action.key))
        case 'retry':
          setRead((now) => (now ? { ...now, state: 'loading' } : now))
          return
        case 'stale':
          return void readNewest()
        case 'find':
          return setFind(action.query)
        case 'jump':
          setFind(null)
          return key ? setJump({ key, id: action.id, pages: 0 }) : undefined
        case 'older':
          return void readOlder()
        case 'openBasket':
          return router.push(basketPath(action.code))
        case 'text':
          return setComposer((now) => ({ ...now, text: action.text, said: null }))
        case 'send':
          return void sendText()
        case 'help':
          return void askHelp(action.kind)
        case 'ok':
          return void sayOk(action.id, action.word)
        case 'delete':
          return setComposer((now) => ({ ...now, deleting: action.id, said: null }))
        case 'deleteYes':
          return void deleteOwn(action.id)
        case 'reply': {
          const answered = read?.messages.find((one) => one.id === action.id)
          if (!answered) return
          const mine = floorChat.getSnapshot().book.mine.includes(answered.id)
          return setComposer((now) => ({ ...now, replyTo: { id: answered.id, face: mine ? 'YOU' : answered.face, name: answered.name, text: wordsOrKind(answered, t) } }))
        }
        case 'noReply':
          return setComposer((now) => ({ ...now, replyTo: null }))
        case 'file':
          return void sendPaper(action.file)
        case 'media':
          return setMedia({ kind: action.kind, busy: false, failed: null })
        case 'mediaClose':
          return setMedia((now) => (now?.busy ? now : null))
        case 'photo':
          return void sendPhoto(action.blob)
        case 'voice':
          return void sendVoice(action.blob, action.openedAt)
      }
    },
    [router, key, read, askHelp, sayOk, deleteOwn, readNewest, readOlder, sendText, sendPhoto, sendVoice, sendPaper, retryListSearch, retryChatSearch, t],
  )

  // What waits here, each photo and voice message with its address on this phone (made once, let go when it is gone).
  const here = useMemo(() => chat.book.waiting.filter((one) => one.key === key), [chat.book.waiting, key])
  const looks = useKeptLooks(here)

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
          waiting: here.map((one) => (one.media ? { ...one, src: looks[one.clientEventId] ?? null } : one)),
          mine: chat.book.mine,
          since,
          find,
          composer: { ...composer, online },
          media,
          pinned: read.pinned,
          search: find ? chatFound : null,
        }
      : null
  return (
    <FloorFrameView frame={frame} onFrame={onFrame}>
      <FloorChatView
        model={{ state, rows: chat.rows ?? [], seen: chat.book.seen, counted: chat.counted, mine: chat.book.mine, find: listFind, search: listFound, chat: open }}
        onAction={onAction}
      />
      {help ? <HelpWindow group={help.kind} open onClose={() => setHelp(null)} read={help.read} /> : null}
    </FloorFrameView>
  )
}
