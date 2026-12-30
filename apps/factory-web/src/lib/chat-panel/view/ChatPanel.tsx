'use client'

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactElement, type ReactNode } from 'react'
import { useLocale, useT } from '../../i18n/provider'
import { createTranslator, messagesFor } from '../../i18n/messages' // owr-s1-c4b
import { MessageSquare } from 'lucide-react'
import type { ReadPictures } from '../../record-picture/cache'
import { RECORD_PICTURE_NS } from '../../record-picture/view/RecordPicture'
import { PanelPlaceContext, type PanelPlace } from '../../record-thread/head/panel-place'
import { PanelHead } from '../../record-thread/head/view/PanelHead'
import { dayOf } from '../../record-thread/parts/time'
import { ChatTonesContext, ListTonesSinkContext } from '../../record-thread/parts/list-tones' // owr-s1-21 (L5)
import type { SenderTone } from '../../record-thread/parts/tones'
import { WithMessages } from '../../../record-panels/i18n'
import { bridgeSub, CHAT_BRIDGE_NS, insideChips, isFloorRoomType, realNamesOf } from '../bridge/model' // session 5 N23 N24
import { useBridge } from '../bridge/use-bridge'
import { BridgeBand } from '../bridge/view/BridgeBand'
import { CHAT_PANEL_NS, formOf, isFloor, type ChatDoor } from '../door'
import { BUSY_FOCUS, FIELD_WAIT_MS, fieldTakesFocus, focusHeldInPanel } from '../focus'
import type { ChatPanelApi } from '../index'
import { chatKeyOf, keyOf, listRowsOf, sameTarget, subOf, titleOf, type ChatTab, type ChatTarget, type ListRow, type ListState } from '../model'
import { ChatNavContext, type ChatNav } from '../nav'
import { ChatInfo, ChatSearch, PersonProfile, PROFILE_BUILT, SEARCH_BUILT } from '../slots'
import type { ChatView } from '../state'
import type { ChatLayout } from '../width'
import { ChatList } from './ChatList'
import { ChatPicture } from './ChatPicture'
import { ResizeEdge } from './ResizeEdge'
import '../chat-panel.css'
import { readsLists } from '../../i18n/program-lists'

readsLists('record-thread-partner', 'record-thread-card')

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
  /** The big view (the list, the chat and its facts side by side): null where the door or the window has none. */
  readonly big?: { readonly on: boolean; readonly set: (on: boolean) => void } | null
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
    <WithMessages namespaces={[ns, 'order-life', RECORD_PICTURE_NS, CHAT_BRIDGE_NS]}>
      <Panel {...props} ns={ns} />
    </WithMessages>
  )
}

function Panel({ door, ns = CHAT_PANEL_NS, id, view, nav, width, layout, list, tab, unreadMessages, api, read, conversation, narrow, openHrefOf, onNavigate, onPlace, focusSeq = 0, onTab, onPick, onRetry, onMore, onWidth, refreshSeq = 0, big = null }: ChatPanelProps): ReactElement {
  const t = useT(ns)
  const life = useT('order-life')
  const locale = useLocale()
  const aside = useRef<HTMLElement>(null)
  const floor = isFloor(door)
  const today = dayOf(new Date())
  // owr-s1-c4b: a quiet line's words in the list — the office's card words, the portal's own (the chat's quiet line, word for word).
  const quiet = useMemo(() => {
    const quietNs = door === 'portal' ? 'record-thread-partner' : 'record-thread-card'
    return createTranslator(locale, messagesFor(locale, [quietNs])[quietNs] ?? {})
  }, [door, locale])
  const rows = useMemo(() => (list.state === 'ready' ? listRowsOf(list.rows, tab, door, { t, life, locale, today, quiet }) : []), [list, tab, door, t, life, locale, today, quiet])

  // ---- the place of the chat shown (rt/head/panel-place): its words from the list's row when the list holds it (else the label the
  // frame or the row gave), its picture, and the doors the built parts allow (info and faces: web B's profile; Search: web B's search).
  const target = view.kind === 'chat' || view.kind === 'info' || view.kind === 'find' ? view.chat : null
  const raw = target && list.state === 'ready' ? (list.rows.find((one) => sameTarget({ type: one.key.recordType, id: one.key.recordId }, target)) ?? null) : null
  // Session 5 N23: a chat with the floor says so under its head; N24: a room the floor reads wears the floor's tile.
  const bridgeT = useT(CHAT_BRIDGE_NS)
  const bridge = useBridge(floor ? null : target, api, refreshSeq)
  const phone = layout === 'phone'
  // Big: the list and the facts stand beside the chat, so its head needs no way back, no close and no way to the info.
  const wide = layout === 'big'
  const roomy = wide || (!phone && width >= 480) // session 5 N23: room for "Write to the customer and the floor…" in the box
  const place = useMemo<PanelPlace | null>(() => {
    if (!target) return null
    const title = raw ? titleOf(raw, door, t) : target.label
    const room = isFloorRoomType(target.type)
    const side = door === 'portal' ? 'portal' : 'office'
    return {
      door,
      title,
      sub: bridge
        ? bridgeSub({ door: side, customer: raw?.title.customerName ?? raw?.party?.name ?? '', orderRef: bridge.orderRef, phone }, bridgeT)
        : room
          ? bridgeT('room.sub')
          : raw
            ? subOf(raw, door, { t, life }) || null
            : null,
      picture: <ChatPicture picture={raw?.picture ?? null} door={door} title={title} read={read ?? null} floor={room} />,
      ...(bridge
        ? {
            bridge: { names: realNamesOf(bridge.bridge), mine: bridge.people.some((person) => person.you && person.madeIt), roomy },
            ...(view.kind === 'chat' ? { band: <BridgeBand door={side} phone={phone} chips={insideChips(bridge.people, side, bridge.bridge, bridgeT)} /> } : {}),
          }
        : {}),
      onBack: wide && view.kind !== 'find' ? null : nav.back,
      onClose: floor || wide ? null : nav.close,
      onInfo: PROFILE_BUILT && !wide && chatKeyOf(target) ? nav.openInfo : null,
      onPerson: PROFILE_BUILT ? nav.openPerson : null,
      // owr-s1-14 (look r26; prototype chat.js:121 the head's Search, `chatSearchBar` + `chatResults`): the office chat searches with the
      // SAME chat search as the portal (the `find` view) — the office thread's own inline search stays outside the panel only.
      onFind: SEARCH_BUILT ? nav.openFind : null,
      finding: view.kind === 'find',
      openHref: openHrefOf ? openHrefOf(target) : null,
      ...(onNavigate ? { onNavigate } : {}),
      narrow,
    }
  }, [target, raw, door, t, life, read, nav, floor, openHrefOf, onNavigate, narrow, view.kind, bridge, bridgeT, phone, roomy, wide])
  useEffect(() => onPlace?.(place), [onPlace, place])

  // Over the page and on a phone: from under the top bar (measured as RecordFrame measures its dock) to the bottom edge — owr-s1-10
  // (item 2): on a phone the open chat covers the bottom bar, its composer at the screen's bottom (chat-panel.css).
  useLayoutEffect(() => {
    const element = aside.current
    if (!element || layout === 'beside' || layout === 'big') return
    const measure = () => {
      const bar = document.querySelector<HTMLElement>('header[role="banner"]')
      element.style.setProperty('--fw-cp-top', `${Math.round(bar?.getBoundingClientRect().bottom ?? 0)}px`)
    }
    measure()
    window.addEventListener('resize', measure)
    return () => window.removeEventListener('resize', measure)
  }, [layout])

  // Beside: the office's body draws the page and the panel side by side (chat-panel.css). A mark, not `:has()`: see lib/door-mark.
  useLayoutEffect(() => {
    const body = aside.current?.parentElement
    if (layout !== 'beside' || !body) return
    body.dataset.chat = 'beside'
    return () => {
      delete body.dataset.chat
    }
  }, [layout])

  // Big: it stands in the page's place. The page keeps its state under it, and nobody tabs or reads into what they do not see.
  useEffect(() => {
    if (layout !== 'big') return
    const page = aside.current?.parentElement?.querySelector<HTMLElement>(':scope > .fw-office-page') ?? null
    if (!page || page.inert) return
    page.inert = true
    return () => {
      page.inert = false
    }
  }, [layout])

  // Big or small was pressed: the list is drawn in another place, so its button there keeps the focus (a chat's box takes it otherwise).
  const wasWide = useRef(wide)
  useEffect(() => {
    if (wasWide.current === wide) return
    wasWide.current = wide
    if (document.activeElement === null || document.activeElement === document.body) aside.current?.querySelector<HTMLElement>('.fw-cp-size')?.focus()
  }, [wide])

  // Back to the list, a person or the info: what was pressed is gone, so the focus goes to the chat just left, or to the way back.
  const lastView = useRef({ kind: view.kind, chat: target ? keyOf(target) : null })
  useEffect(() => {
    const was = lastView.current
    lastView.current = { kind: view.kind, chat: target ? keyOf(target) : was.chat }
    if (floor || was.kind === view.kind || (view.kind !== 'list' && view.kind !== 'person' && view.kind !== 'info')) return
    const frame = requestAnimationFrame(() => {
      const element = aside.current
      if (!element || (document.activeElement !== null && document.activeElement !== document.body)) return
      const row = view.kind === 'list' && was.chat ? element.querySelector<HTMLElement>(`[data-chat="${CSS.escape(was.chat)}"]`) : null
      ;(row ?? element.querySelector<HTMLElement>(view.kind === 'list' ? '.fw-cp-row' : '.fw-cpp-head button') ?? element).focus({ preventScroll: row === null })
    })
    return () => cancelAnimationFrame(frame)
  }, [view.kind, target, floor])

  // The focus into the panel once per open: the composer when it opens at a chat (the thread may still be reading), else the first row.
  // owr-s1-17 (look r7; prototype app.js:76 has no phone exception): on a phone too.
  useEffect(() => {
    if (focusSeq === 0) return
    let tries = 0
    let frame = 0
    const tryFocus = () => {
      const element = aside.current
      if (!element) return
      const box = element.querySelector<HTMLElement>('textarea:not([disabled])')
      const row = element.querySelector<HTMLElement>('.fw-cp-row, .fw-cp-tab[aria-selected="true"]')
      if (box) {
        box.focus()
        // A field that is still held hidden (its words are on the way) takes no focus: once more in the next picture.
        if (document.activeElement === box) return
      }
      if (focusHeldInPanel(element, document.activeElement)) return // gh-lead-th8-focus: a part of the panel holds it (a line walked with J / K)
      if ((view.kind === 'list' && row) || tries > 40) return (row ?? element.querySelector<HTMLElement>('button') ?? element).focus()
      tries += 1
      frame = requestAnimationFrame(tryFocus)
    }
    frame = requestAnimationFrame(tryFocus)
    return () => cancelAnimationFrame(frame)
    // Once per open (the container counts the opens).
  }, [focusSeq]) // eslint-disable-line react-hooks/exhaustive-deps

  // owr-s1-14 (look r5) + owr-s1-17 (look r5, r7, r29; prototype app.js:76: after every change, a chat on screen with no window open and the
  // focus nowhere → the field `.cd-in` takes it; never on the floor, no phone exception): each chat that comes on screen puts the writing
  // field in focus as soon as the field is there (watched up to FIELD_WAIT_MS — owr-s1-14 tried 40 frames, ≈ 0.7 s, while the thread
  // still read); and while it stays on screen, a focus that falls to nowhere (the bin of a message just deleted for everyone, a window
  // that closed on a button that went away) comes back to the field. Never while the focus is elsewhere or a window is open, and never
  // after the person pressed outside a window (cp/focus.ts).
  const chatOnScreen = view.kind === 'chat' ? `${view.chat.type}:${view.chat.id}` : null
  useEffect(() => {
    const element = aside.current
    if (!chatOnScreen || floor || !element) return
    let opening = true
    let userLeft = false
    let frame = 0
    const look = () => {
      const box = element.querySelector<HTMLElement>('textarea:not([disabled])')
      if (!box) return
      const active = document.activeElement as HTMLElement | null
      const nowhere = !active || active === document.body
      const at = { opening, nowhere, inPanelFree: Boolean(active && !nowhere && element.contains(active) && !active.closest(BUSY_FOCUS)), windowOpen: document.querySelector('[role="dialog"]') !== null, userLeft }
      // The opening ends here, with the focus or without it (the focus was elsewhere on purpose).
      opening = false
      if (fieldTakesFocus(at)) box.focus()
    }
    const soon = () => {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(() => {
        frame = requestAnimationFrame(look)
      })
    }
    const onPress = (event: PointerEvent) => {
      if (!(event.target instanceof Element) || !event.target.closest('[role="dialog"]')) userLeft = true
    }
    const onFocusIn = (event: FocusEvent) => {
      if (event.target instanceof Node && element.contains(event.target)) userLeft = false
    }
    const onFocusOut = (event: FocusEvent) => {
      if (!event.relatedTarget) soon()
    }
    // A focused button that leaves the page sends no focusout in every browser: a change inside the panel looks again.
    const changes = new MutationObserver(soon)
    changes.observe(element, { childList: true, subtree: true })
    document.addEventListener('pointerdown', onPress, true)
    document.addEventListener('focusin', onFocusIn, true)
    document.addEventListener('focusout', onFocusOut, true)
    const waited = window.setTimeout(() => {
      opening = false
    }, FIELD_WAIT_MS)
    soon()
    return () => {
      cancelAnimationFrame(frame)
      window.clearTimeout(waited)
      changes.disconnect()
      document.removeEventListener('pointerdown', onPress, true)
      document.removeEventListener('focusin', onFocusIn, true)
      document.removeEventListener('focusout', onFocusOut, true)
    }
  }, [chatOnScreen, floor])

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
  // owr-s1-21 (L5, the S1 lead's call: "one person, one colour"): the colours the shown chat's list drew (by face key, parts/list-tones),
  // kept while its info or a profile opened from it shows (the conversation is not drawn then) — their faces take the bubbles' colour.
  const chatText = chat ? keyOf(chat) : null
  const [listTones, setListTones] = useState<{ readonly chat: string; readonly tones: ReadonlyMap<string, SenderTone> } | null>(null)
  const sinkTones = useCallback(
    (tones: ReadonlyMap<string, SenderTone>) => {
      if (chatText) setListTones((was) => (was && was.chat === chatText && sameTones(was.tones, tones) ? was : { chat: chatText, tones }))
    },
    [chatText],
  )
  const chatTones = listTones && listTones.chat === chatText ? listTones.tones : null
  const form = formOf(door)
  const listOf = (current: string | null) => (
    <ChatList door={door} ns={ns} list={list} tab={tab} rows={rows} unreadMessages={unreadMessages} api={api} read={read ?? null} onTab={onTab} onPick={onPick} onRetry={onRetry} {...(onMore ? { onMore } : {})} onClose={floor ? null : nav.close} refresh={refreshSeq} narrow={narrow} big={big} current={current} />
  )
  /** One chat, or find in it. */
  const talk = (of: ChatView): ReactNode =>
    of.kind === 'find' ? (
      <>
        <PanelHead />
        <ChatSearch {...slot} inChat />
      </>
    ) : of.kind === 'chat' || (wide && of.kind === 'info') ? (
      <div className="fw-cp-chat">{conversation}</div>
    ) : null
  // Small: one of them at a time. Big: the chat stays where it is, its facts (or a person of it) beside it.
  const body = wide
    ? (talk(shown) ?? (
        <div className="fw-cp-empty is-pick">
          <MessageSquare aria-hidden />
          <div>{t('panel.pick')}</div>
        </div>
      ))
    : view.kind === 'person'
      ? <PersonProfile {...slot} personKey={view.person} />
      : view.kind === 'info'
        ? <ChatInfo {...slot} refresh={refreshSeq} />
        : (talk(view) ?? listOf(null))
  // × on a person beside the chat goes back to the facts; it never closes the chat.
  const factsNav = useMemo<ChatNav>(() => ({ ...nav, close: nav.back }), [nav])
  const facts = wide && PROFILE_BUILT ? (view.kind === 'person' ? <PersonProfile {...slot} personKey={view.person} /> : chat ? <ChatInfo {...slot} refresh={refreshSeq} beside /> : null) : null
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
          {!floor && layout !== 'phone' && !wide ? <ResizeEdge width={width} label={t(`${form}.edge`)} hint={t(`${form}.edgeHint`)} onWidth={onWidth} /> : null}
          <ListTonesSinkContext.Provider value={sinkTones}>
            {/* The same places small and big: the chat is not drawn anew when its size changes. */}
            <ChatTonesContext.Provider value={chatTones}>
              {wide ? <div className="fw-cp-col is-list">{listOf(shown.kind === 'chat' || shown.kind === 'info' || shown.kind === 'find' ? keyOf(shown.chat) : null)}</div> : null}
              <div className="fw-cp-col is-talk">{body}</div>
              {facts ? (
                <section className="fw-cp-col is-facts" aria-label={t('panel.facts')}>
                  <ChatNavContext.Provider value={factsNav}>{facts}</ChatNavContext.Provider>
                </section>
              ) : null}
            </ChatTonesContext.Provider>
          </ListTonesSinkContext.Provider>
        </aside>
      </PanelPlaceContext.Provider>
    </ChatNavContext.Provider>
  )
}

/** The same colours for the same face keys (a list that drew again with nothing new keeps the panel as it is). */
function sameTones(a: ReadonlyMap<string, SenderTone>, b: ReadonlyMap<string, SenderTone>): boolean {
  if (a.size !== b.size) return false
  for (const [key, tone] of a) if (b.get(key) !== tone) return false
  return true
}
