'use client'

import { useEffect, useLayoutEffect, useMemo, useRef, type KeyboardEvent, type ReactElement, type ReactNode } from 'react'
import { useLocale, useT } from '../../i18n/provider'
import type { ReadPictures } from '../../record-picture/cache'
import { RECORD_PICTURE_NS } from '../../record-picture/view/RecordPicture'
import { PanelPlaceContext, type PanelPlace } from '../../record-thread/head/panel-place'
import { PanelHead } from '../../record-thread/head/view/PanelHead'
import { dayOf } from '../../record-thread/parts/time'
import { WithMessages } from '../../../record-panels/i18n'
import { CHAT_PANEL_NS, formOf, isFloor, type ChatDoor } from '../door'
import type { ChatPanelApi } from '../index'
import { chatKeyOf, listRowsOf, sameTarget, subOf, titleOf, type ChatTab, type ChatTarget, type ListRow, type ListState } from '../model'
import { ChatNavContext, type ChatNav } from '../nav'
import { ChatInfo, ChatSearch, PersonProfile, PROFILE_BUILT, SEARCH_BUILT } from '../slots'
import type { ChatView } from '../state'
import type { ChatLayout } from '../width'
import { ChatList } from './ChatList'
import { ChatPicture } from './ChatPicture'
import { ResizeEdge } from './ResizeEdge'
import '../chat-panel.css'

export interface ChatPanelProps {
  readonly door: ChatDoor
  /** The floor's host passes its own catalogue; default `chat-panel`. */
  readonly ns?: string
  /** The `<aside>`'s id (the top bar's and the band's Chat name it: aria-controls). */
  readonly id: string
  readonly view: ChatView
  readonly nav: ChatNav
  /** The drawn width (already clamped, cp/width.ts). */
  readonly width: number
  readonly layout: ChatLayout
  readonly list: ListState
  readonly tab: ChatTab
  readonly unreadMessages: number
  readonly api: ChatPanelApi
  readonly read?: ReadPictures | null
  /** One chat's content (the office record host, or a thread the panel draws itself). */
  readonly conversation: ReactNode
  /** Under 400 px wide (the office head moves Files and ⓘ into its ⋮). */
  readonly narrow: boolean
  /** An order chat's page ("Open the order"); null for anything else. */
  readonly openHrefOf?: (chat: ChatTarget) => string | null
  /** A plain click on Open the order through the app's router. */
  readonly onNavigate?: (href: string) => void
  /** The place of the chat shown, for a thread the office frame portals into the panel (its context comes from the page). */
  readonly onPlace?: (place: PanelPlace | null) => void
  /** Asked once per open: move the focus into the panel (the composer at a chat, else the first row). */
  readonly focusSeq?: number
  readonly onTab: (tab: ChatTab) => void
  readonly onPick: (row: ListRow) => void
  readonly onRetry: () => void
  readonly onMore?: () => void
  readonly onWidth: (width: number, keep: boolean) => void
  /** owr-s1-6: the panel's re-read count (`ChatPanelCore.refreshSeq`): the chat info reads again with the list. */
  readonly refreshSeq?: number
}

/**
 * owr-s1-4 step 4.1 (plan § 1 group 2 "ONE chat panel beside every page"; design § 5d, § 5e, § 5t; prototype chat.js `chatDock`) — THE
 * chat panel, both doors (and the floor's page on the same parts): an `<aside aria-label="Chat">` with its start edge (drag 320–760)
 * and the view of its state — the list · one chat (its head ONE row with the thread's: rt/head/panel-place) · the chat's info and a
 * person (web B's slots) · find in the chat (web B's search). Beside the page from 1,240 px, over it below, the full width on a phone
 * (from under the top bar to the bottom edge, over the bottom bar: owr-s1-10). Esc (outside a field, a menu or a window) closes it.
 */
export function ChatPanel(props: ChatPanelProps): ReactElement {
  const ns = props.ns ?? CHAT_PANEL_NS
  return (
    <WithMessages namespaces={[ns, 'order-life', RECORD_PICTURE_NS]}>
      <Panel {...props} ns={ns} />
    </WithMessages>
  )
}

function Panel({ door, ns = CHAT_PANEL_NS, id, view, nav, width, layout, list, tab, unreadMessages, api, read, conversation, narrow, openHrefOf, onNavigate, onPlace, focusSeq = 0, onTab, onPick, onRetry, onMore, onWidth, refreshSeq = 0 }: ChatPanelProps): ReactElement {
  const t = useT(ns)
  const life = useT('order-life')
  const locale = useLocale()
  const aside = useRef<HTMLElement>(null)
  const floor = isFloor(door)
  const today = dayOf(new Date())
  const rows = useMemo(() => (list.state === 'ready' ? listRowsOf(list.rows, tab, door, { t, life, locale, today }) : []), [list, tab, door, t, life, locale, today])

  // ---- the place of the chat shown (rt/head/panel-place): its words from the list's row when the list holds it (else the label the
  // frame or the row gave), its picture, and the doors the built parts allow (info and faces: web B's profile; Search: web B's search).
  const target = view.kind === 'chat' || view.kind === 'info' || view.kind === 'find' ? view.chat : null
  const raw = target && list.state === 'ready' ? (list.rows.find((one) => sameTarget({ type: one.key.recordType, id: one.key.recordId }, target)) ?? null) : null
  const place = useMemo<PanelPlace | null>(() => {
    if (!target) return null
    const title = raw ? titleOf(raw, door, t) : target.label
    return {
      door,
      title,
      sub: raw ? subOf(raw, door, { t, life }) || null : null,
      picture: <ChatPicture picture={raw?.picture ?? null} door={door} title={title} read={read ?? null} />,
      onBack: nav.back,
      onClose: floor ? null : nav.close,
      onInfo: PROFILE_BUILT && chatKeyOf(target) ? nav.openInfo : null,
      onPerson: PROFILE_BUILT ? nav.openPerson : null,
      // owr-s1-14 (look r26; prototype chat.js:121 the head's Search, `chatSearchBar` + `chatResults`): the office chat searches with the
      // SAME chat search as the portal (the `find` view) — the office thread's own inline search stays outside the panel only.
      onFind: SEARCH_BUILT ? nav.openFind : null,
      finding: view.kind === 'find',
      openHref: openHrefOf ? openHrefOf(target) : null,
      ...(onNavigate ? { onNavigate } : {}),
      narrow,
    }
  }, [target, raw, door, t, life, read, nav, floor, openHrefOf, onNavigate, narrow, view.kind])
  useEffect(() => onPlace?.(place), [onPlace, place])

  // Over the page and on a phone: from under the top bar (measured as RecordFrame measures its dock) to the bottom edge — owr-s1-10
  // (item 2): on a phone the open chat covers the bottom bar, its composer at the screen's bottom (chat-panel.css).
  useLayoutEffect(() => {
    const element = aside.current
    if (!element || layout === 'beside') return
    const measure = () => {
      const bar = document.querySelector<HTMLElement>('header[role="banner"]')
      element.style.setProperty('--fw-cp-top', `${Math.round(bar?.getBoundingClientRect().bottom ?? 0)}px`)
    }
    measure()
    window.addEventListener('resize', measure)
    return () => window.removeEventListener('resize', measure)
  }, [layout])

  // The focus into the panel once per open: the composer when it opens at a chat (the thread may still be reading), else the first row.
  useEffect(() => {
    if (focusSeq === 0) return
    let tries = 0
    let frame = 0
    const tryFocus = () => {
      const element = aside.current
      if (!element) return
      const box = element.querySelector<HTMLElement>('textarea:not([disabled])')
      const row = element.querySelector<HTMLElement>('.fw-cp-row, .fw-cp-tab[aria-selected="true"]')
      // owr-s1-14: never the writing field on a phone (a field in focus there pops the keyboard over the chat).
      if (box && layout !== 'phone') return box.focus()
      if ((view.kind === 'list' && row) || tries > 40) return (row ?? element.querySelector<HTMLElement>('button') ?? element).focus()
      tries += 1
      frame = requestAnimationFrame(tryFocus)
    }
    frame = requestAnimationFrame(tryFocus)
    return () => cancelAnimationFrame(frame)
    // Once per open (the container counts the opens).
  }, [focusSeq]) // eslint-disable-line react-hooks/exhaustive-deps

  // owr-s1-14 (look r5; prototype app.js:76: with a chat on screen and the focus nowhere, the field `.cd-in` takes it): each chat that comes
  // on screen — picked in the list, back from its info or its search — puts the writing field in focus, so a keyboard person types at once.
  // Never while the focus is somewhere else (a field, a menu, a window); never on the floor (app.js:76 `door !== 'floor'`) and never on a
  // phone (the keyboard would cover the chat).
  const chatOnScreen = view.kind === 'chat' ? `${view.chat.type}:${view.chat.id}` : null
  useEffect(() => {
    if (!chatOnScreen || floor || layout === 'phone') return
    let tries = 0
    let frame = 0
    const tryFocus = () => {
      const element = aside.current
      if (!element) return
      const active = document.activeElement as HTMLElement | null
      const elsewhere = active && active !== document.body && (!element.contains(active) || active.closest('input, textarea, select, [contenteditable="true"], [role="dialog"], [role="menu"], [role="listbox"]'))
      if (elsewhere) return
      const box = element.querySelector<HTMLElement>('textarea:not([disabled])')
      if (box) return box.focus()
      if (tries > 40) return
      tries += 1
      frame = requestAnimationFrame(tryFocus)
    }
    frame = requestAnimationFrame(tryFocus)
    return () => cancelAnimationFrame(frame)
  }, [chatOnScreen, floor, layout])

  // Esc closes the panel — not inside a field, a menu, a listbox or a window (those take their own Esc first).
  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (event.key !== 'Escape' || event.defaultPrevented || floor) return
    const target = event.target as HTMLElement
    if (target.closest('input, textarea, select, [contenteditable="true"], [role="dialog"], [role="menu"], [role="listbox"]')) return
    event.preventDefault()
    nav.close()
  }

  const shown = view.kind === 'person' ? view.from : view
  const chat = shown.kind === 'chat' || shown.kind === 'info' || shown.kind === 'find' ? chatKeyOf(shown.chat) : null
  const slot = { door, api, ...(chat ? { chat } : {}) } as const
  const form = formOf(door)
  const body =
    view.kind === 'person' ? (
      <PersonProfile {...slot} personKey={view.person} />
    ) : view.kind === 'info' ? (
      <ChatInfo {...slot} refresh={refreshSeq} />
    ) : view.kind === 'find' ? (
      <>
        <PanelHead />
        <ChatSearch {...slot} inChat />
      </>
    ) : view.kind === 'chat' ? (
      <div className="fw-cp-chat">{conversation}</div>
    ) : (
      <ChatList door={door} ns={ns} list={list} tab={tab} rows={rows} unreadMessages={unreadMessages} api={api} read={read ?? null} onTab={onTab} onPick={onPick} onRetry={onRetry} {...(onMore ? { onMore } : {})} onClose={floor ? null : nav.close} />
    )
  return (
    <ChatNavContext.Provider value={nav}>
      <PanelPlaceContext.Provider value={view.kind === 'list' ? null : place}>
        <aside
          ref={aside}
          id={id}
          className={`fw-cp is-${door} is-${layout}`}
          aria-label={t('panel.label')}
          tabIndex={-1}
          style={{ ['--fw-cp-w' as string]: layout === 'phone' ? '100%' : `${Math.round(width)}px` }}
          onKeyDown={onKeyDown}
        >
          {!floor && layout !== 'phone' ? <ResizeEdge width={width} label={t(`${form}.edge`)} hint={t(`${form}.edgeHint`)} onWidth={onWidth} /> : null}
          {body}
        </aside>
      </PanelPlaceContext.Provider>
    </ChatNavContext.Provider>
  )
}
