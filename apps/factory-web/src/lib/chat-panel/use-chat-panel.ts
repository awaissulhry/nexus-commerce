'use client'

import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react'
import type { ChatPanelApi } from './index'
import { chatCountOf, mergeRows, sameTarget, unreadMessagesOf, type ChatCount, type ChatTab, type ChatTarget, type ListState } from './model'
import type { ChatNav } from './nav'
import type { ChatDoor } from './door'
import { onChatInfoAsk } from './profile/bus'
import { chatOfView, chatReducer, CLOSED, isOpenView, type ChatView } from './state'
import { BIG_FROM, CHAT_DEFAULT, CHAT_MAX, clampWidth, deviceStorage, keepBig, keepWidth, layoutOf, readBig, readWidth, roomOf, type ChatLayout } from './width'

/**
 * owr-s1-4 — what both doors' containers share (the office's areas/_shared/chat-panel, the portal's pc/PortalChatPanel): the panel's state
 * (cp/state.ts), the list of the shown tab (paged by `nextCursor`; a re-read keeps the rows read when it fails), the count (the top
 * bar's), the width (remembered per person, clamped to the room at a viewport), the focus (into the panel once per open, back to the
 * button that opened it when it closes). Reads only through the door's port (`ChatPanelApi`); no route of its own.
 */
export interface ChatPanelCore {
  readonly view: ChatView
  readonly isOpen: boolean
  readonly shown: ChatTarget | null
  readonly tab: ChatTab
  readonly list: ListState
  readonly count: ChatCount | null
  /** The top bar's number: null = not read (no number, never 0). */
  readonly topCount: number | null
  readonly unreadMessages: number
  readonly width: number
  readonly layout: ChatLayout
  readonly narrow: boolean
  readonly focusSeq: number
  readonly nav: ChatNav
  readonly openList: () => void
  readonly openAt: (chat: ChatTarget) => void
  readonly close: () => void
  readonly setTab: (tab: ChatTab) => void
  readonly refresh: () => void
  /** gh-b-17: the count only (`GET …/count`, the top bar's number): the office's read-again while its panel is closed. */
  readonly refreshCount: () => void
  /** owr-s1-6: how many times the panel read again (a live change, a reconnect, a change made in the panel): the chat info reads again. */
  readonly refreshSeq: number
  readonly readMore: () => void
  readonly onWidth: (width: number, keep: boolean) => void
  /** The big view: null where the window or the door has none; `on`: it is big now. */
  readonly big: { readonly on: boolean; readonly set: (on: boolean) => void } | null
  /** Another page: the chat stands beside it again, and stays big the next time it is opened. */
  readonly makeRoom: () => void
  readonly relabel: (chat: ChatTarget) => void
}

export function useChatPanelCore({ api, door, personId, panelId, enabled, offersBig = false }: { readonly api: ChatPanelApi | null; readonly door: ChatDoor; readonly personId: string | null; readonly panelId: string; /** The door has a big view. */ readonly offersBig?: boolean; readonly enabled: boolean }): ChatPanelCore {
  const [view, dispatch] = useReducer(chatReducer, CLOSED)
  const [tab, setTabState] = useState<ChatTab>('ALL')
  const [list, setList] = useState<ListState>({ state: 'loading' })
  const [count, setCount] = useState<ChatCount | null>(null)
  const [newGroup, setNewGroup] = useState(false)
  const [focusSeq, setFocusSeq] = useState(0)
  const opener = useRef<HTMLElement | null>(null)
  const isOpen = isOpenView(view)
  const viewRef = useRef(view)
  viewRef.current = view

  // ── the list of the tab (a newer read wins; a failed re-read keeps the rows read before) ──
  const seq = useRef(0)
  const tabRef = useRef(tab)
  tabRef.current = tab
  const readList = useCallback(async () => {
    if (!api || !enabled) return
    const mine = ++seq.current
    try {
      const answer = await api.conversations({ tab: tabRef.current })
      if (mine === seq.current) setList({ state: 'ready', rows: answer.rows, nextCursor: answer.nextCursor })
    } catch {
      if (mine === seq.current) setList((now) => (now.state === 'ready' ? now : { state: 'error' }))
    }
  }, [api, enabled])
  const more = useRef<string | null>(null)
  const readMore = useCallback(() => {
    if (!api || list.state !== 'ready' || !list.nextCursor || more.current === list.nextCursor) return
    const cursor = list.nextCursor
    more.current = cursor
    const mine = seq.current
    void api
      .conversations({ tab: tabRef.current, cursor })
      .then((answer) => {
        if (mine !== seq.current) return
        setList((now) => (now.state === 'ready' ? { state: 'ready', rows: mergeRows(now.rows, answer.rows), nextCursor: answer.nextCursor } : now))
      })
      .catch(() => {
        more.current = null
      })
  }, [api, list])
  const readCount = useCallback(async () => {
    if (!api || !enabled) return
    try {
      setCount(await api.count())
    } catch {
      // The count stays as it was (null: no number).
    }
  }, [api, enabled])
  const [refreshSeq, setRefreshSeq] = useState(0)
  const refresh = useCallback(() => {
    void readCount()
    void readList()
    setRefreshSeq((n) => n + 1)
  }, [readCount, readList])
  const refreshCount = useCallback(() => void readCount(), [readCount])
  useEffect(() => {
    void readCount()
  }, [readCount])
  // The list is read when the panel opens and when the tab changes (while open).
  useEffect(() => {
    if (isOpen) void readList()
  }, [isOpen, tab, readList])
  const setTab = useCallback((next: ChatTab) => {
    setTabState(next)
    setList((now) => (now.state === 'ready' ? now : { state: 'loading' }))
  }, [])

  // ── the width: remembered per person; the room measured at the panel's body ──
  const [chosen, setChosen] = useState(CHAT_DEFAULT)
  const [viewport, setViewport] = useState(1440)
  const [room, setRoom] = useState(CHAT_MAX)
  useEffect(() => {
    const kept = readWidth(deviceStorage(), personId)
    if (kept !== null) setChosen(kept)
  }, [personId])
  const roomNow = useCallback((): number => {
    if (typeof document === 'undefined') return CHAT_MAX
    const body = document.getElementById(panelId)?.parentElement
    if (!body) return CHAT_MAX
    const style = getComputedStyle(body)
    return roomOf({ body: body.clientWidth, padStart: Number.parseFloat(style.paddingInlineStart) || 0 })
  }, [panelId])
  useEffect(() => {
    const measure = () => {
      setViewport(window.innerWidth)
      setRoom(roomNow())
    }
    measure()
    window.addEventListener('resize', measure)
    return () => window.removeEventListener('resize', measure)
  }, [roomNow, isOpen])
  // Big: the person's own choice, kept on this device; `aside` puts it beside the page for this page alone.
  const [wantsBig, setWantsBig] = useState(false)
  const [asideNow, setAsideNow] = useState(false)
  useEffect(() => setWantsBig(offersBig && readBig(deviceStorage(), personId)), [offersBig, personId])
  const setBig = useCallback(
    (on: boolean) => {
      setAsideNow(false)
      setWantsBig(on)
      keepBig(deviceStorage(), personId, on)
    },
    [personId],
  )
  const makeRoom = useCallback(() => {
    if (isOpenView(viewRef.current)) setAsideNow(true)
  }, [])
  const layout = layoutOf(viewport, offersBig && wantsBig && !asideNow)
  const mayBig = offersBig && viewport >= BIG_FROM
  const big = useMemo(() => (mayBig ? { on: layout === 'big', set: setBig } : null), [mayBig, layout, setBig])
  const width = clampWidth(chosen, room, layout !== 'beside')
  const onWidth = useCallback(
    (want: number, keep: boolean) => {
      const next = clampWidth(want, roomNow(), layoutOf(window.innerWidth) !== 'beside')
      setChosen(next)
      if (keep) keepWidth(deviceStorage(), personId, next)
    },
    [roomNow, personId],
  )

  // ── open, close, focus ──
  const remember = () => {
    if (typeof document === 'undefined') return
    const active = document.activeElement
    if (active instanceof HTMLElement && !active.closest(`#${CSS.escape(panelId)}`)) opener.current = active
  }
  const openList = useCallback(() => {
    remember()
    dispatch({ type: 'open' })
    setFocusSeq((n) => n + 1)
  }, []) // eslint-disable-line react-hooks/exhaustive-deps
  const openAt = useCallback((chat: ChatTarget) => {
    if (!isOpenView(viewRef.current)) {
      remember()
      setFocusSeq((n) => n + 1)
    }
    dispatch({ type: 'openAt', chat })
  }, []) // eslint-disable-line react-hooks/exhaustive-deps
  const close = useCallback(() => {
    dispatch({ type: 'close' })
    setAsideNow(false)
    setNewGroup(false)
    const back = opener.current
    opener.current = null
    if (back && back.isConnected) requestAnimationFrame(() => back.focus())
  }, [])
  const relabel = useCallback((chat: ChatTarget) => dispatch({ type: 'relabel', chat }), [])

  // owr-s1-6: the band's People faces ask for a chat's info (cp/profile/bus.ts; prototype app.js:119 `chatPeople`). The office band has
  // opened the panel at its record already (the frame's showThread, with the frame's label): only the info. The portal band: the panel
  // opens at that chat first (its words kept when it shows it already; else the list's row names it once read), then the info.
  useEffect(
    () =>
      onChatInfoAsk(({ chat, opened }) => {
        if (!opened) {
          const target: ChatTarget = { type: chat.recordType, id: chat.recordId, label: '' }
          const shown = chatOfView(viewRef.current)
          openAt(shown && sameTarget(shown, target) ? shown : target)
        }
        dispatch({ type: 'info' })
      }),
    [openAt],
  )

  const nav = useMemo<ChatNav>(
    () => ({
      view,
      door,
      openChat: (chat) => dispatch({ type: 'openAt', chat }),
      openInfo: () => dispatch({ type: 'info' }),
      openPerson: (faceKey) => dispatch({ type: 'person', person: faceKey }),
      openFind: () => dispatch({ type: 'find' }),
      openList: () => dispatch({ type: 'open' }),
      back: () => dispatch({ type: 'back' }),
      close,
      refresh,
      newGroup,
      setNewGroup,
    }),
    [view, door, close, refresh, newGroup],
  )

  const rows = list.state === 'ready' ? list.rows : []
  return {
    view,
    isOpen,
    shown: chatOfView(view),
    tab,
    list,
    count,
    topCount: chatCountOf(count),
    unreadMessages: unreadMessagesOf(rows, count),
    width,
    layout,
    narrow: layout === 'phone' ? viewport < 400 : layout === 'big' ? false : width < 400,
    focusSeq,
    nav,
    openList,
    openAt,
    close,
    setTab,
    refresh,
    refreshCount,
    refreshSeq,
    readMore,
    onWidth,
    big,
    makeRoom,
    relabel,
  }
}
