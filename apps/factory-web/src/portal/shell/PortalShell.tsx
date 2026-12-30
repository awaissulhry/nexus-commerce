'use client'

import { finishBeforeSignOut } from './before-sign-out'
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type MouseEvent, type ReactNode } from 'react'
import { usePathname, useRouter, useSearchParams } from 'next/navigation'
import type { PublicBranding } from '@nexus/factory-domain/branding/contracts'
import { portalRecordPath } from '@nexus/factory-domain/portal/home/links'
import { ToastProvider } from '@nexus/ui/components'
import { PhoneTouchProvider } from '@nexus/ui/patterns'
import { brandPortals } from '@nexus/ui/tokens/branding'
import { brandingTokensOf } from '../../lib/api/branding'
import { pictureReader } from '../../lib/record-picture/api' // owb-po5.1
import { isApiError } from '../../lib/api/errors'
import { readCookie, writeCookie } from '../../lib/cookies' // owr-s1-10 (item 9)
import { LOCALE_COOKIE } from '../../lib/i18n/locales'
import { formatDate, formatTime } from '../../lib/i18n/format'
import { useLocale, useT } from '../../lib/i18n/provider'
import { useTheme } from '../../lib/theme/use-theme'
import { ToastPlace } from '../../lib/undo/place'
import { useRowsInSight } from '../../lib/into-sight/rows-in-sight'
import { usePageFocusStays } from '../../lib/page-focus/page-focus'
import {
  changeLocale,
  fetchEmailSettings,
  fetchMyAccess,
  fetchNotifications,
  fetchTasks,
  fetchUnread,
  fetchOrderCount,
  fetchPricesNotEqual, // owr-s4-f3
  markRead,
  markTaskDone,
  refreshSession,
  saveEmailSettings,
  searchPortal,
  signOutPortal,
  undoTask,
  type EmailSettings,
  type MyAccess,
  type PortalMe,
  type PortalNotifications,
  type PortalTask,
  type PortalTasks,
} from './api'
import { PortalBandProvider, PortalFrameProvider, PortalGuardProvider, portalBrowserApi, usePortalLive, type GuardRegistry, type PortalBand, type PortalFrameValue, type UnsavedGuard } from './frame'
import {
  accessAdminsOf, // video look CUS-00: My access speaks to an admin
  allNonEssentialOff,
  isGuest,
  showsChatButton,
  emailChanges,
  emailDraftOf,
  idleEndAfterCall,
  isTypingTarget,
  keptAfterRead, // PR-16: a request answered here keeps its place
  kindsOf,
  noticesOf,
  portalKeyAction,
  pageKeepsSlash, // pg-fx3 (walk W-01)
  portalLink,
  portalPathOf,
  portalPrefix,
  sessionEndOf,
  shownNotice,
  signInHref,
  stillThereAt,
  staying,
  taskGroupsOf,
  tasksInPlace, // PR-16
  whenText,
  withNonEssential,
  type EmailDraft,
  type PortalNotice,
  type SessionEnd,
} from './model'
import { portalChordLabel, portalChords, portalNavFor, recordPageOf } from './nav/portal-nav'
// PR-16 (video look CUS-02): "Upload" on a document asked for by hand uploads it, then marks the request done.
// PR-20: Answer, Send measurements and Report progress the same way (one helper, one window): the thing first, then the request done.
import { askActOf, askMissing, askUploadOpen, askUploadProblem, sendAsked, type AskAct, type AskUploadState } from './ask-upload'
import { AskUploadWindow } from './view/AskUploadWindow'
// ---- B-TH-273 (PL3-F03: no Ask modal): "Ask a question" focuses the docked conversation, else opens the conversation's page.
import { accountConversationHref, askHref, portalArrivalCleaned, portalArrivalOf, portalMessageOf } from './record/model'
import { PORTAL_ASK_EVENT } from './record/PortalRecordFrame'
// B-TH-273 (PL3-F05): messages by mail "as it happens" is said as the default beside the setting.
import { emailTopicNoteKey } from './model'
import { lockedTopics, mailsThatStay } from '../shared/mails-that-stay'
// ---- end B-TH-273
import { EmailSettingsView } from './view/EmailSettingsView'
// ---- owb-po5.4: Chat in the top bar
// owr-s1-4 (4.4): the ONE chat panel — a column beside the page (never a drawer over it), the contract's reads (pc/use-portal-chats.ts).
import { chatOpensAt, followOf, type ChatPanelState } from './chat/model'
import { usePortalChats } from './chat/use-portal-chats'
import { PortalChatPanel } from './chat/PortalChatPanel'
import { sameTarget, type ChatTarget } from '../../lib/chat-panel'
import { chatKeyOf } from '../../lib/chat-panel/model'
import { askJump } from '../../lib/chat-panel/search/jump-ask'
import { beginText } from '../../lib/record-thread/partner/begun-text'
import { PeopleFaces } from '../../lib/chat-panel/slots'
import { chatPeopleHostOf } from '../../lib/chat-panel/profile'
import { PortalThread } from './thread/PortalThread'
// ---- end owb-po5.4
import { DisplayView, MyAccessView, ShortcutsView, StillThereView, UnsavedGuardView, type ShortcutGroup } from './view/FrameDialogs'
import { NotificationsView } from './view/NotificationsView'
import { PortalShellView, type PortalDialog } from './view/PortalShellView'
// N18: the eye that hides every amount (for a person with the price right) and its ONE screen mask.
import { portalMoneyEye } from '../../lib/money-privacy/eye'
import { MoneyMask } from '../../lib/money-privacy/MoneyMask'
import { FilterHostProvider } from '../../list-frame/filters/HostProvider'
import { findProducts } from './search-products'
import { SearchView, type SearchViewModel } from './view/SearchView'
import type { TaskRowState, TasksViewModel } from './view/TasksView'
import { DoorMark } from '../../lib/door-mark/DoorMark'
import { personToneOf } from '../../lib/people-picture/model'
import { setPageTimeZone } from '../../lib/i18n/clock'

/**
 * The live portal frame (B-W2b-173): the signed-in partner (from the layout) → the frame's view model, and everything the
 * view does not do — the address, client navigation, the one task list (Home), the bell, the one live channel,
 * the idle sign-out and "Still there?", the notices and their dismissal (per person, on this device), the pop-ups, the
 * keys, the unsaved-work guard, the company's branding on every pop-up (D24), the language (the person's own, kept by the
 * API) and the theme (this device). Pages read it through `usePortalFrame` / `usePortalBand` / `usePortalTasks`.
 */

export interface PortalShellProps {
  me: PortalMe
  branding: PublicBranding | null
  children?: ReactNode
}

// ── the one task list, for Home (and any page that answers a request) ────────────────────────────────────────────────
export interface PortalTasksValue {
  model: TasksViewModel
  onDone: (row: TaskRowState) => void
  onUndo: (row: TaskRowState) => void
  onRetry: () => void
  /**
   * PR-20: what the frame's window does for a request of the list asked for by hand (Upload, Send measurements, Answer, Report progress),
   * by its id; null: not one of the list's, or its verb keeps its link. A page's own row of the request (the order's Files tab, "Upload
   * for this ask…") opens the same window with `onAsk`; `after` runs once the request is done (the page reads again).
   */
  askAct?: (taskId: string) => AskAct | null
  onAsk?: (taskId: string, after?: () => void) => void
}
const TasksContext = createContext<PortalTasksValue | null>(null)
export function usePortalTasks(): PortalTasksValue {
  const value = useContext(TasksContext)
  if (!value) throw new Error('usePortalTasks: outside the portal frame')
  return value
}

const NOTICES_KEY = (userId: string) => `fw-portal-notices:${userId}`
const readDismissed = (userId: string): Record<string, string> => {
  try {
    const value = JSON.parse(window.localStorage.getItem(NOTICES_KEY(userId)) ?? '{}') as unknown
    return typeof value === 'object' && value !== null ? (value as Record<string, string>) : {}
  } catch {
    return {}
  }
}

/**
 * PR-10 (video OFF-11): the DS ToastProvider, once, around the whole frame (the pages, the chat panel, the pop-ups); without it every
 * useToast() here took the DS fallback (plain text, "[nds] useToast() … no <ToastProvider>" in the console). It stands outside the
 * frame's state: the provider hands its readers a new value each time it draws, so inside the frame it would draw every list and chat
 * container again on each live tick; here it draws only when a toast comes or goes.
 * ToastPlace (lib/undo): the portal's ONE place for messages, so no page under it mounts a second; and how a message opens a record.
 */
export function PortalShell(props: PortalShellProps) {
  const party = props.me.party.code
  const hrefOf = useCallback((record: { readonly type: string; readonly id: string }) => portalRecordPath(party, record.type, record.id), [party])
  return (
    <ToastProvider>
      <ToastPlace hrefOf={hrefOf}>
        <PortalShellInside {...props} />
      </ToastPlace>
    </ToastProvider>
  )
}

function PortalShellInside({ me, branding, children }: PortalShellProps) {
  // Before anything under it draws: the clock of the company the partner works with, as on its papers.
  setPageTimeZone(me.company.timeZone)
  const router = useRouter()
  const pathname = usePathname() ?? '/'
  usePageFocusStays()
  useRowsInSight()
  const search = useSearchParams()
  const t = useT('portal')
  const locale = useLocale()
  const { mode: theme, setTheme } = useTheme()
  const prefix = portalPrefix(me.party.code)
  const path = portalPathOf(pathname, prefix)
  const kinds = useMemo(() => kindsOf(me), [me])
  const can = useMemo(() => new Set(me.permissions), [me.permissions])
  const guest = isGuest(me)
  // A guest (an accountant) has no orders, papers of theirs or claims to find.
  const maySearch = can.has('portal.search') && !guest
  const moneyEye = portalMoneyEye(can) // N18: the portal's only money grain, money.price
  const brand = useMemo(() => (branding ? brandingTokensOf(branding, 'portal') : null), [branding])

  // ── the idle clock: each answer moves it (the API slides the idle end at most once a minute) ──
  const absoluteEnd = Date.parse(me.session.absoluteExpiresAt)
  const [idleEnd, setIdleEnd] = useState(() => Date.parse(me.session.idleExpiresAt))
  const onCall = useCallback((at: number) => setIdleEnd((current) => idleEndAfterCall(current, at, absoluteEnd)), [absoluteEnd])
  const api = useMemo(() => portalBrowserApi(onCall), [onCall])
  // owb-po5.1: the band's order picture reads through the frame's batch reader (POST /portal/sales-orders/pictures).
  const pictures = useMemo(() => pictureReader(api), [api])
  // owr-s1-7 step 7.4 (P1): the menu's Orders count — the orders the reader may see (a customer with the orders right); a failed read:
  // no count, never 0. (owr-s4-f3: Prices' red count below, once My access says the role sees prices.)
  const [orderCount, setOrderCount] = useState<number | null>(null)
  const readsOrders = kinds.includes('CUSTOMER') && can.has('portal.salesOrders.view')
  useEffect(() => {
    if (!readsOrders) {
      setOrderCount(null)
      return
    }
    const control = new AbortController()
    fetchOrderCount(api, control.signal).then(setOrderCount, () => setOrderCount(null))
    return () => control.abort()
  }, [api, readsOrders])

  // ── branding and density reach every pop-up (they render into <body>) ──
  useEffect(() => brandPortals(brand), [brand])
  useEffect(() => {
    const body = document.body
    const before = body.getAttribute('data-density')
    body.setAttribute('data-density', 'comfortable')
    return () => {
      if (before === null) body.removeAttribute('data-density')
      else body.setAttribute('data-density', before)
    }
  }, [])
  // owr-s1-10 (item 9, lead 14's ask): the reader's language is kept on this device too (as the office shell keeps its person's), so a
  // portal page that cannot read the session (the gate: "The portal does not open right now", rate_limited) speaks the reader's last
  // known language — not Italian to an English reader. Order there (app/(portal)/p/[party]/layout.tsx → requestLocale): this cookie,
  // else the browser's language, else the portal's default.
  useEffect(() => {
    document.documentElement.lang = locale
    if (readCookie(LOCALE_COOKIE) !== locale) writeCookie(LOCALE_COOKIE, locale)
  }, [locale])

  // ── the band and the unsaved-work guards the pages register ──
  const [band, setBand] = useState<PortalBand | null>(null)
  const guards = useRef(new Map<string, UnsavedGuard>())
  const [guardTick, setGuardTick] = useState(0)
  const registry = useMemo<GuardRegistry>(
    () => ({
      register: (id, guard) => {
        if (guard) guards.current.set(id, guard)
        else guards.current.delete(id)
        setGuardTick((tick) => tick + 1)
      },
    }),
    [],
  )
  const dirtyGuard = useCallback((): UnsavedGuard | null => [...guards.current.values()].find((guard) => guard.dirty) ?? null, [])
  const [leaving, setLeaving] = useState<{ href: string | null; guard: UnsavedGuard; saving: boolean } | null>(null)
  const leaveTo = useCallback(
    (href: string | null, then?: () => void) => {
      const guard = dirtyGuard()
      if (guard) {
        setLeaving({ href, guard, saving: false })
        pendingAfter.current = then ?? null
        return
      }
      if (then) then()
      else if (href) router.push(href)
    },
    [dirtyGuard, router],
  )
  const pendingAfter = useRef<(() => void) | null>(null)

  // In-app links anywhere in the frame: typed work asks first. The browser's own leaving asks too.
  useEffect(() => {
    const onClick = (event: globalThis.MouseEvent) => {
      if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
      const anchor = (event.target as Element | null)?.closest?.('a[href]') as HTMLAnchorElement | null
      if (!anchor || anchor.target === '_blank' || anchor.hasAttribute('download')) return
      const url = new URL(anchor.href, window.location.href)
      if (url.origin !== window.location.origin || url.pathname === window.location.pathname) return
      const guard = dirtyGuard()
      if (!guard) return
      event.preventDefault()
      setLeaving({ href: `${url.pathname}${url.search}${url.hash}`, guard, saving: false })
    }
    const onLeave = (event: BeforeUnloadEvent) => {
      if (!dirtyGuard()) return
      event.preventDefault()
      event.returnValue = ''
    }
    document.addEventListener('click', onClick, true)
    window.addEventListener('beforeunload', onLeave)
    return () => {
      document.removeEventListener('click', onClick, true)
      window.removeEventListener('beforeunload', onLeave)
    }
  }, [dirtyGuard, guardTick])

  // ── the one task list (Home; owr-s1-19: no count of it in the rail or the phone bar) ──
  const [tasks, setTasks] = useState<PortalTasks | null>(null)
  const [tasksState, setTasksState] = useState<'loading' | 'error' | 'ready'>(can.has('portal.home.view') ? 'loading' : 'ready')
  const [loadedAt, setLoadedAt] = useState<number | null>(null)
  const [recentlyDone, setRecentlyDone] = useState<Record<string, PortalTask>>({})
  const [busyTask, setBusyTask] = useState<string | null>(null)
  const readTasks = useCallback(async () => {
    if (!can.has('portal.home.view')) return
    try {
      const answer = await fetchTasks(api)
      setTasks(answer)
      setRecentlyDone((current) => keptAfterRead(current)) // PR-16: one undone here shows from this read again
      setTasksState('ready')
      setLoadedAt(Date.now())
    } catch {
      setTasksState((current) => (current === 'ready' ? 'ready' : 'error'))
    }
  }, [api, can])
  const readTasksRef = useRef(readTasks)
  readTasksRef.current = readTasks

  // ── the bell ──
  const [unread, setUnread] = useState<{ unread: number; complete: boolean } | null>(null)
  const readUnread = useCallback(async () => {
    if (!can.has('portal.home.view')) return
    try {
      const answer = await fetchUnread(api)
      setUnread({ unread: answer.unread, complete: answer.complete })
    } catch {
      setUnread(null)
    }
  }, [api, can])

  // ── My access (the menu, the end of access, the admins) ──
  const [access, setAccess] = useState<MyAccess | null>(null)
  const [accessState, setAccessState] = useState<'loading' | 'error' | 'ready'>('loading')
  // owb-po4.1: money rows (Prices, Agreed prices, Payments) only once My access says the role sees prices (fails closed until then).
  const seesPrices = access?.role?.seesPrices === true
  const nav = useMemo(() => portalNavFor({ can: (permission) => can.has(permission), kinds, prices: seesPrices, packages: me.packages === true }), [can, kinds, seesPrices, me.packages])
  // owr-s4-f3 (PRODUCTS row 12; prototype ui.js:145, :161): the menu's Prices red count — the lines not equal — read ONLY for a customer
  // whose role sees prices (the API refuses anyone else); without it, or on a failed read: no count at all, never 0.
  const [pricesCount, setPricesCount] = useState<number | null>(null)
  const readsPrices = kinds.includes('CUSTOMER') && seesPrices
  useEffect(() => {
    if (!readsPrices) {
      setPricesCount(null)
      return
    }
    const control = new AbortController()
    fetchPricesNotEqual(api, control.signal).then(setPricesCount, () => setPricesCount(null))
    return () => control.abort()
  }, [api, readsPrices])
  const readAccess = useCallback(async () => {
    try {
      setAccess(await fetchMyAccess(api))
      setAccessState('ready')
    } catch {
      setAccessState('error')
    }
  }, [api])

  useEffect(() => {
    void readTasksRef.current()
    void readUnread()
    void readAccess()
  }, [readUnread, readAccess])

  // ── the live channel: hints only, each part reads itself again ──
  const [notifications, setNotifications] = useState<PortalNotifications | null>(null)
  const [dialog, setDialog] = useState<PortalDialog | null>(null)
  const dialogRef = useRef(dialog)
  dialogRef.current = dialog
  const readList = useCallback(async () => {
    setNotificationsState('loading')
    try {
      setNotifications(await fetchNotifications(api))
      setNotificationsState('ready')
    } catch {
      setNotificationsState('error')
    }
  }, [api])
  const [notificationsState, setNotificationsState] = useState<'loading' | 'error' | 'ready'>('loading')
  // owb-po5.4: the chats' new messages follow the same news (a new message notifies the person).
  const readChatsRef = useRef<() => void>(() => undefined)
  const live = usePortalLive(
    {
      onChange: (change) => {
        if (change.type.startsWith('partner_task.')) void readTasksRef.current()
        if (change.type === 'partner_notification.created') {
          readChatsRef.current()
          void readUnread()
          if (dialogRef.current === 'notifications') void readList()
        }
      },
      onReconnect: () => {
        void readTasksRef.current()
        void readUnread()
      },
    },
    can.has('portal.home.view'),
  )
  const [online, setOnline] = useState(true)
  useEffect(() => {
    const update = () => setOnline(navigator.onLine)
    update()
    window.addEventListener('online', update)
    window.addEventListener('offline', update)
    return () => {
      window.removeEventListener('online', update)
      window.removeEventListener('offline', update)
    }
  }, [])
  const offline = !online || (can.has('portal.home.view') && live === 'offline')

  // ── notices: one at a time, the most serious first; a dismissal is kept per person and value ──
  const [dismissed, setDismissed] = useState<Record<string, string>>({})
  useEffect(() => setDismissed(readDismissed(me.user.id)), [me.user.id])
  const notices = noticesOf({
    preview: me.preview ? { viewer: me.user.displayName, company: me.company.name, party: me.party.name } : null,
    offlineSince: offline && loadedAt ? formatTime(loadedAt, { locale }) : offline ? '—' : null,
    accessEnds: access?.accessEndsSoon && access.accessUntil ? formatDate(access.accessUntil, { locale }) : null,
    record: band?.readOnly ?? null,
  })
  const notice = shownNotice(notices, dismissed)
  const dismiss = (shown: PortalNotice) => {
    if (shown.value === undefined) return
    const next = { ...dismissed, [shown.id]: shown.value }
    setDismissed(next)
    try {
      window.localStorage.setItem(NOTICES_KEY(me.user.id), JSON.stringify(next))
    } catch {
      // A browser that keeps nothing shows the notice again next time.
    }
  }

  // ── "Still there?" two minutes before the idle sign-out ──
  const [stillThere, setStillThere] = useState<{ open: boolean; busy: boolean; failed: boolean }>({ open: false, busy: false, failed: false })
  useEffect(() => {
    const at = stillThereAt(idleEnd, absoluteEnd)
    const wait = Math.max(0, at - Date.now())
    // A kept session ends in weeks: longer than a browser's timer counts, and no page stays open that long.
    if (wait > 2_147_000_000) return
    const timer = window.setTimeout(() => setStillThere((current) => ({ ...current, open: true })), wait)
    return () => window.clearTimeout(timer)
  }, [idleEnd, absoluteEnd])
  const endsAt = new Date(Math.min(idleEnd, absoluteEnd)).toISOString()
  // To sign in and back here; `ended` (B-W2b-164's banner) when the session ended rather than the person choosing to leave.
  const goSignIn = useCallback(
    (ended: SessionEnd | null) => {
      void finishBeforeSignOut()
        .then(() => signOutPortal(api))
        .catch(() => undefined)
        .finally(() => window.location.assign(signInHref(`${window.location.pathname}${window.location.search}`, ended)))
    },
    [api],
  )
  // The countdown reached the end: the idle end (or the 12 hours) ended the session.
  const sessionEnded = () => goSignIn(sessionEndOf(Math.max(Date.now(), Math.min(idleEnd, absoluteEnd)), idleEnd, absoluteEnd))
  const stay = async () => {
    setStillThere({ open: true, busy: true, failed: false })
    try {
      const times = await refreshSession(api)
      setIdleEnd(Date.parse(times.idleExpiresAt))
      setStillThere({ open: false, busy: false, failed: false })
    } catch (error) {
      // The API no longer knows the session: past the idle clock it is the idle end, before it the session was ended elsewhere.
      if (isApiError(error) && error.kind === 'signed_out') goSignIn(sessionEndOf(Date.now(), idleEnd, absoluteEnd))
      else setStillThere({ open: true, busy: false, failed: true })
    }
  }

  // ── sign out ──
  const signOut = () =>
    leaveTo(null, () => {
      void finishBeforeSignOut()
        .then(() => signOutPortal(api))
        .catch(() => undefined)
        .finally(() => window.location.assign(signInHref(null)))
    })

  // ── owb-po5.4 → owr-s1-4 (4.4): Chat in the top bar — the ONE chat panel beside the page: `GET /portal/chat/conversations` (General
  // first, always; drafts too) and `GET /portal/chat/count`, read again when a new message notifies the person. `chat` / `setChat` keep
  // the shell's words ("open at this record, or the list") over the panel's state.
  const chats = usePortalChats({ client: api, personId: me.user.id, enabled: can.has('threads.read') })
  const chatCore = chats.core
  // owr-s1-6: the people's host extras of the portal (New group for the buyer: portal.chatGroups.manage; the group photo upload).
  const peopleHost = useMemo(() => chatPeopleHostOf({ door: 'portal', permissions: me.permissions, client: api }), [me.permissions, api])
  readChatsRef.current = () => chatCore.refresh()
  const chat: ChatPanelState = chatCore.isOpen ? { open: true, record: chatCore.shown ? { type: chatCore.shown.type, id: chatCore.shown.id, label: chatCore.shown.label } : null } : { open: false }
  const setChat = useCallback(
    (next: ChatPanelState) => {
      if (!next.open) chatCore.close()
      else if (next.record) chatCore.openAt({ type: next.record.type, id: next.record.id, label: next.record.label ?? '' })
      else chatCore.openList()
    },
    [chatCore],
  )
  // C2 (prototype app.js :131): with the panel open, another order on screen shows ITS chat at once; a closed panel stays closed.
  const followed = useRef<string | null>(null)
  const bandChat = band?.chat ?? null
  useEffect(() => {
    const next = followOf(chatCore.isOpen, bandChat, followed.current)
    followed.current = bandChat ? `${bandChat.type}:${bandChat.id}` : null
    if (next) chatCore.openAt({ type: next.type, id: next.id, label: next.label ?? '' })
    // Only when the page's chat changes (or the panel opens).
  }, [bandChat?.type, bandChat?.id, chatCore.isOpen]) // eslint-disable-line react-hooks/exhaustive-deps
  const chatHereCount = (() => {
    if (!bandChat || chatCore.list.state !== 'ready') return bandChat ? 0 : null
    const row = chatCore.list.rows.find((one) => sameTarget({ type: one.key.recordType, id: one.key.recordId }, bandChat))
    return row ? row.unread : 0
  })()
  const chatOpenHref = useCallback((target: ChatTarget) => (target.type === 'SalesOrder' || target.type === 'PortalOrderRequest' ? (() => { const page = recordPageOf(kinds, target.type, target.id); return page ? `${prefix}${page}` : null })() : null), [kinds, prefix])
  // The band's People (S2's order pages set `band.chat`, never `band.people`): web B's faces at the band's chat (the slot's stub: none).
  const bandChatKey = bandChat ? chatKeyOf(bandChat) : null
  const chatPeople = bandChatKey && (bandChatKey.recordType === 'SalesOrder' || bandChatKey.recordType === 'PortalOrderRequest') ? <PeopleFaces door="portal" chat={bandChatKey} api={chats.api} /> : null

  // ── the pop-ups ──
  const bellAnchor = useRef<HTMLSpanElement>(null)
  const [marking, setMarking] = useState(false)
  const open = (next: PortalDialog) => {
    // owb-po5.4: Chat is a panel beside the page, not a pop-up: the button opens it (on a record page, at that record's chat) or shuts it.
    if (next === 'chat') {
      // owb-po6.4: a page without a dock names its chat (`band.chat`); else the band's "Ask a question" record.
      setChat(chat.open ? { open: false } : chatOpensAt(band?.chat ?? (band?.ask ? { type: band.ask.type, id: band.ask.id, label: band.ask.label ?? null } : null)))
      return
    }
    setDialog(next)
    if (next === 'notifications') void readList()
    if (next === 'email') void readEmail()
    if (next === 'access') void readAccess()
    if (next === 'search') setSearchState((current) => ({ ...current, open: true }))
  }
  const close = () => setDialog(null)

  // E-mail settings: the draft, the save, closing with changes.
  const [email, setEmail] = useState<{ state: 'loading' | 'error' | 'ready'; settings: EmailSettings | null; draft: EmailDraft; saving: boolean; failed: string | null }>({ state: 'loading', settings: null, draft: {}, saving: false, failed: null })
  const [emailLeaving, setEmailLeaving] = useState(false)
  const readEmail = useCallback(async () => {
    setEmail((current) => ({ ...current, state: 'loading', failed: null }))
    try {
      const settings = await fetchEmailSettings(api)
      setEmail({ state: 'ready', settings, draft: emailDraftOf(settings), saving: false, failed: null })
    } catch {
      setEmail((current) => ({ ...current, state: 'error' }))
    }
  }, [api])
  const emailChanged = email.settings ? emailChanges(email.settings, email.draft) : []
  const saveEmail = async (): Promise<boolean> => {
    if (!email.settings || emailChanged.length === 0) return true
    setEmail((current) => ({ ...current, saving: true, failed: null }))
    try {
      const settings = await saveEmailSettings(api, { topics: emailChanged })
      setEmail({ state: 'ready', settings, draft: emailDraftOf(settings), saving: false, failed: null })
      return true
    } catch (error) {
      setEmail((current) => ({ ...current, saving: false, failed: t(isApiError(error) && error.kind === 'invalid' ? 'email.refused' : 'email.saveFailed') }))
      return false
    }
  }
  const closeEmail = () => (emailChanged.length > 0 ? setEmailLeaving(true) : close())

  // Opened from a mail's "Manage e-mails" (`?dialog=email-settings`): open once, then drop it from the address.
  useEffect(() => {
    if (search?.get('dialog') !== 'email-settings') return
    if (!me.preview) open('email')
    const rest = new URLSearchParams(search.toString())
    rest.delete('dialog')
    router.replace(`${pathname}${rest.toString() ? `?${rest}` : ''}`)
  }, [search])

  // Search (SAL-084): their numbers and ours, as typed, a quarter second after the last key.
  const [searchState, setSearchState] = useState<SearchViewModel>({ open: false, query: '', state: 'idle', groups: [], found: 0, capped: false, single: null })
  const searchSeq = useRef(0)
  const runSearch = useCallback(
    async (query: string) => {
      const seq = ++searchSeq.current
      if (query.trim() === '') {
        setSearchState((current) => ({ ...current, state: 'idle', groups: [], found: 0, capped: false, single: null }))
        return
      }
      setSearchState((current) => ({ ...current, state: 'searching' }))
      try {
        const finds = kinds.includes('CUSTOMER') && can.has('portal.catalogue.view') && query.trim().length > 1
        const [answer, products] = await Promise.all([searchPortal(api, query), finds ? findProducts(api, query, { label: t('search.group.products'), prefix, locale }) : null])
        if (seq !== searchSeq.current) return
        const href = (result: { recordType: string; recordId: string }) => `${prefix}/open/${encodeURIComponent(result.recordType)}/${encodeURIComponent(result.recordId)}`
        setSearchState((current) => ({
          ...current,
          state: answer.tooShort ? 'tooShort' : 'ready',
          found: answer.found + (products?.count ?? 0),
          capped: answer.capped,
          single: answer.single && !products ? href(answer.single) : null,
          groups: [...answer.groups.map((group) => ({
            group: group.group,
            label: t(`search.group.${group.group}`),
            count: group.count,
            results: group.results.map((result) => ({ key: `${result.recordType}:${result.recordId}`, href: href(result), theirs: result.theirRef, ours: result.ourRef, subtitle: result.subtitle, when: result.date ? formatDate(result.date, { locale }) : null })),
          })), ...(products ? [products] : [])],
        }))
      } catch {
        if (seq === searchSeq.current) setSearchState((current) => ({ ...current, state: 'error' }))
      }
    },
    [api, prefix, t, locale, kinds, can],
  )
  const searchTimer = useRef<number | null>(null)
  const onQuery = (query: string) => {
    setSearchState((current) => ({ ...current, query }))
    if (searchTimer.current) window.clearTimeout(searchTimer.current)
    searchTimer.current = window.setTimeout(() => void runSearch(query), 250)
  }

  // Language (the person's own, kept by the API) and theme (this device).
  const [display, setDisplay] = useState({ saving: false, failed: false })
  const setLanguage = async (next: 'it' | 'en') => {
    if (next === locale) return
    setDisplay({ saving: true, failed: false })
    try {
      await changeLocale(api, next)
      setDisplay({ saving: false, failed: false })
      router.refresh()
    } catch {
      setDisplay({ saving: false, failed: true })
    }
  }

  // "Ask a question": the record's conversation with the box focused; on a page with no record, the account's.
  // ---- B-TH-273 (PL3-F03, P-ANY; no Ask modal, no copy of the conversation in a pop-up): a page that docks the record's
  // conversation (the portal record frame, `#messages`) shows it and focuses its box — narrower than 1280 px the frame opens its
  // full-width view first; a page with the conversation in place (the request page, a project) scrolls to its box; anywhere else
  // the conversation opens as its own page (the generic page `/open/<type>/<id>?view=conversation`, the account `/open/Party/<id>`) —
  // or, for a record whose own page docks it (an order from Documents), that page with its box focused (`askHref`).
  const ask = useCallback(
    (record: { type: string; id: string; label?: string | null } | null, begun?: { readonly text: string }) => {
      if (begun?.text) beginText({ type: record?.type ?? 'Party', id: record?.id ?? me.party.id, text: begun.text })
      // owb-f1d: a page without a dock names its chat (`band.chat`, the order page): its "Ask a question" opens the top bar's panel there.
      if (record && band?.chat && band.chat.type === record.type && band.chat.id === record.id) {
        setChat(chatOpensAt(band.chat))
        return
      }
      const here = typeof document !== 'undefined' ? document.getElementById('messages') : null
      if (record && here) {
        const handled = !here.dispatchEvent(new CustomEvent(PORTAL_ASK_EVENT, { cancelable: true }))
        if (handled) return
        here.scrollIntoView({ block: 'start' })
        here.querySelector<HTMLTextAreaElement>('textarea')?.focus()
        return
      }
      leaveTo(record ? askHref(prefix, record, recordPageOf(kinds, record.type, record.id)) : accountConversationHref(prefix, me.party.id))
    },
    [me.party.id, prefix, leaveTo, kinds, band?.chat],
  )
  // ---- end B-TH-273

  // owb-f1d (R-8 for a page without a dock): an old `?tab=messages`, `?thread=new` or `#messages` (a list's New messages cell, a mail)
  // opens the top bar's panel at the page's chat, once per record; the address is cleaned as the frame cleans it.
  const arrivedAt = useRef<string | null>(null)
  useEffect(() => {
    const chatHere = band?.chat
    if (!chatHere || typeof window === 'undefined') return
    const key = `${chatHere.type}:${chatHere.id}`
    if (arrivedAt.current === key) return
    arrivedAt.current = key
    if (!portalArrivalOf(window.location.search, window.location.hash).openThread) return
    const messageId = portalMessageOf(window.location.hash) // owr-s3-asks: "Answer our question": the chat opens at that message
    window.history.replaceState(null, '', `${window.location.pathname}${portalArrivalCleaned(window.location.search, false)}`)
    if (messageId) askJump({ type: chatHere.type, id: chatHere.id, messageId })
    setChat(chatOpensAt(chatHere))
  }, [band?.chat])

  // ── keys: / search, ? shortcuts, g + a letter goes to an area ──
  const chords = useMemo(() => portalChords(nav, (permission) => can.has(permission)), [nav, can])
  const chordOpen = useRef<number | null>(null)
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey || isTypingTarget(event.target) || document.querySelector('[role="dialog"]')) return
      const action = portalKeyAction(event.key, chordOpen.current !== null && Date.now() - chordOpen.current < 1500, chords)
      chordOpen.current = null
      if (!action) return
      if (action.kind === 'search' && pageKeepsSlash(document)) return // pg-fx3 (walk W-01): the page's list search takes `/`
      event.preventDefault()
      if (action.kind === 'search' && maySearch) open('search')
      if (action.kind === 'shortcuts') open('shortcuts')
      if (action.kind === 'chord') chordOpen.current = Date.now()
      if (action.kind === 'go') leaveTo(action.href === '/' ? prefix : `${prefix}${action.href}`)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [chords, prefix, can, leaveTo])

  const shortcutGroups: ShortcutGroup[] = [
    {
      title: t('keys.global'),
      keys: [
        ...(maySearch ? [{ keys: ['/'], words: t('keys.search') }] : []),
        // owb-po4.1: a moved page's chord names its page (g p → Production, a row of Orders).
        ...Object.entries(chords).map(([key, href]) => ({ keys: ['g', key], words: t('keys.go', { area: t(portalChordLabel(nav, href) ?? 'nav.home') }) })),
        { keys: ['⌥', 'Z'], words: t('keys.undo') },
        { keys: ['?'], words: t('keys.help') },
        { keys: ['Esc'], words: t('keys.escape') },
      ],
    },
    { title: t('keys.page'), keys: band?.keys ?? [] },
  ]

  // ── the task list for Home ──
  // PR-16: "Done" marks a request done; for a document asked for by hand ("Upload") the upload window opens first (../ask-upload.ts).
  // PR-20: and for an answer, measurements or progress asked for by hand: the window does the thing, then the request is done.
  const [askUpload, setAskUpload] = useState<AskUploadState | null>(null)
  const askAfter = useRef<(() => void) | null>(null)
  const askActFor = (taskId: string): AskAct | null => {
    const task = tasks?.items.find((item) => item.id === taskId)
    return task ? askActOf(task) : null
  }
  const openAsk = (taskId: string, after?: () => void): boolean => {
    const act = askActFor(taskId)
    if (!act) return false
    askAfter.current = after ?? null
    setAskUpload(askUploadOpen(taskId, act))
    return true
  }
  const markDone = async (task: PortalTask) => {
    const answer = await markTaskDone(api, task)
    setRecentlyDone((current) => ({ ...current, [task.id]: answer.task }))
    void readTasksRef.current()
    void readUnread()
  }
  const doneTask = async (row: TaskRowState) => {
    const task = tasks?.items.find((item) => item.id === row.id)
    if (!task) return
    if (openAsk(task.id)) return
    setBusyTask(task.id)
    try {
      await markDone(task)
    } catch {
      void readTasksRef.current()
    } finally {
      setBusyTask(null)
    }
  }
  const askUploadTask = askUpload ? (tasks?.items.find((item) => item.id === askUpload.taskId) ?? null) : null
  const sendAskUpload = async () => {
    const state = askUpload
    if (!state || !askUploadTask || state.busy || me.preview || askMissing(state) !== null) return
    setAskUpload({ ...state, busy: true, problem: null })
    setBusyTask(state.taskId)
    let sent = state.sent
    try {
      if (!sent) {
        await sendAsked(api, askUploadTask, state)
        sent = true
      }
      await markDone(askUploadTask)
      setAskUpload(null)
      askAfter.current?.() // PR-20: the page that opened it reads again (the order's Files tab: the ask is no longer waiting)
      askAfter.current = null
    } catch (error) {
      setAskUpload((current) => (current?.taskId === state.taskId ? { ...current, busy: false, sent, problem: askUploadProblem(error, sent, state.act) } : current))
      if (sent) {
        void readTasksRef.current()
        askAfter.current?.() // PR-20: the thing is there (the page shows it) even though the request is not marked done yet
      }
    } finally {
      setBusyTask(null)
    }
  }
  const undoDone = async (row: TaskRowState) => {
    setBusyTask(row.id)
    try {
      const answer = await undoTask(api, row.id)
      // PR-16: open again, in its place, until the next read shows it from the list (keptAfterRead).
      setRecentlyDone((current) => ({ ...current, [row.id]: answer.task }))
      void readTasksRef.current()
    } catch {
      void readTasksRef.current()
    } finally {
      setBusyTask(null)
    }
  }
  const openTasks = tasks?.items ?? []
  // PR-16 (video look CUS-02): a request answered here stays where it stood (tasksInPlace), not after the open ones.
  const shownOrder = useRef<readonly string[]>([])
  const shownTasks = tasksInPlace(openTasks, Object.values(recentlyDone), shownOrder.current)
  shownOrder.current = shownTasks.map((task) => task.id)
  const tasksModel: TasksViewModel = {
    state: tasksState,
    groups: taskGroupsOf(shownTasks, locale, prefix).map((group) => ({
      ...group,
      rows: group.rows.map((row) => ({
        ...row,
        done: recentlyDone[row.id]?.status === 'DONE' && !openTasks.some((open) => open.id === row.id) ? { canUndo: recentlyDone[row.id]!.canUndo } : null,
        busy: busyTask === row.id,
        held: me.preview ? t('preview.held') : null,
      })),
    })),
  }

  // owr-s1-c6 (finish audit CHAT row 11; P dl.js:80 chatFind): "Show in the chat" — the ask first (the chat's thread takes it once its
  // feed is read, now or when it mounts), then the panel opens at that chat.
  // (openAt is stable; the core object is not: the frame stays the same object.)
  const openChatAt = chatCore.openAt
  const chatAt = useCallback(
    (target: { type: string; id: string; label?: string | null }, messageId: string) => {
      askJump({ type: target.type, id: target.id, messageId })
      openChatAt({ type: target.type, id: target.id, label: target.label ?? '' })
    },
    [openChatAt],
  )
  const frame = useMemo<PortalFrameValue>(() => ({ me, prefix, kinds, api, access, ask, refreshTasks: () => void readTasksRef.current(), chatAt }), [me, prefix, kinds, api, access, ask, chatAt])
  const now = Date.now()

  return (
    // Also for the windows beside the frame (the search, the notices): a finger needs 44 px on a phone (PortalShellView).
    <PhoneTouchProvider value>
    <PortalFrameProvider value={frame}>
      <PortalBandProvider set={setBand}>
        <PortalGuardProvider registry={registry}>
          <TasksContext.Provider value={{ model: tasksModel, onDone: (row) => void doneTask(row), onUndo: (row) => void undoDone(row), onRetry: () => void readTasksRef.current(), askAct: askActFor, onAsk: (taskId, after) => void openAsk(taskId, after) }}>
            {moneyEye && <MoneyMask person={me.user.id} />}
            <DoorMark door="portal" person={personToneOf(me.user.displayName)} />
            <PortalShellView
              model={{
                brand,
                companyName: me.company.name,
                partyName: me.party.name,
                person: { displayName: me.user.displayName, email: me.user.email },
                nav,
                path,
                prefix,
                menuCounts: { orders: orderCount, prices: pricesCount }, // owr-s4-f3: Prices' red count
                bell: unread,
                notice,
                band,
                live: can.has('portal.home.view') ? live : undefined,
                legal: me.company.legal[locale],
                privacyHref: `/privacy/${encodeURIComponent(me.company.id)}`,
                termsHref: `${prefix}/terms`,
                freeForSuppliers: kinds.some((kind) => kind === 'SUPPLIER' || kind === 'SUBCONTRACTOR') && !kinds.includes('CUSTOMER'),
                preview: me.preview,
                canSearch: maySearch,
                pictures, // owb-po5.1: the band's order picture
                chat: can.has('threads.read') && showsChatButton(guest, me.party.id, chatCore.list.state === 'ready' ? chatCore.list.rows : null) ? { count: chatCore.topCount, open: chat.open, here: chatHereCount, panelId: chats.panelId } : null, // owb-po5.4, owb-po6.4 · owr-s1-4: the panel's count and id
                moneyEye, // N18
              }}
              onNavigate={(href) => leaveTo(href)}
              onOpen={open}
              onAsk={() => ask(band?.ask ?? null)}
              onSignOut={signOut}
              onDismissNotice={dismiss}
              bellRef={bellAnchor}
              chatPeople={chatPeople}
              chatPanel={
                // owb-po5.4 → owr-s1-4 (4.4): the ONE chat panel, a column beside the page — the list, one chat (the same PortalThread as
                // everywhere, in the panel's place: its head ONE row), back.
                <PortalChatPanel core={chatCore} api={chats.api} panelId={chats.panelId} pictures={pictures} openHrefOf={chatOpenHref} onNavigate={(href) => leaveTo(href)} peopleHost={peopleHost}>
                  {chat.open && chat.record ? <PortalThread key={`${chat.record.type}:${chat.record.id}`} type={chat.record.type} id={chat.record.id} /> : null}
                </PortalChatPanel>
              }
            >
              {/* N33: the filter bars of the portal's lists; their choices are this party's own rows (the session's party, never asked). */}
              <FilterHostProvider api={api} person={me.user.id} rights={me.permissions} base="/portal/list-filters">
                {children}
              </FilterHostProvider>
            </PortalShellView>
            <SearchView
              model={{ ...searchState, open: dialog === 'search' }}
              onQuery={onQuery}
              onClose={close}
              onRetry={() => void runSearch(searchState.query)}
              onOpen={(href, event?: MouseEvent<HTMLAnchorElement>) => {
                if (event && (event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0)) return
                event?.preventDefault()
                close()
                leaveTo(href)
              }}
            />
            <NotificationsView
              model={{
                open: dialog === 'notifications',
                state: notificationsState,
                unread: notifications?.unread ?? unread?.unread ?? 0,
                marking,
                markHeld: me.preview ? t('preview.held') : null,
                rows: (notifications?.items ?? []).map((item) => ({ id: item.id, sentence: item.sentence[locale], record: item.record.label, when: whenText(item.createdAt, now, locale), read: item.read, href: portalLink(item.link, prefix), more: Math.max(0, item.group.count - 1) })),
              }}
              anchor={bellAnchor.current}
              onClose={close}
              onRetry={() => void readList()}
              onMarkAll={async () => {
                setMarking(true)
                try {
                  await markRead(api, { all: true })
                  await Promise.all([readList(), readUnread()])
                } finally {
                  setMarking(false)
                }
              }}
              onOpen={(row, event) => {
                const item = notifications?.items.find((entry) => entry.id === row.id)
                if (item && !item.read && !me.preview) void markRead(api, { ids: item.group.ids }).then(() => readUnread()).catch(() => undefined)
                if (event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0) return
                event.preventDefault()
                close()
                leaveTo(row.href)
              }}
            />
            <EmailSettingsView
              model={{
                open: dialog === 'email',
                state: email.state,
                // B-TH-273 (PL3-F05): the topic whose default is "as it happens" (messages) says so beside its setting.
                topics: (email.settings?.topics ?? []).map((topic) => ({ topic: topic.topic, name: topic.words[locale], frequency: email.draft[topic.topic] ?? topic.frequency, locked: topic.locked, reason: topic.reason ? topic.reason[locale] : null, note: ((key) => (key ? t(key) : null))(emailTopicNoteKey(topic, mailsThatStay(lockedTopics(email.settings?.topics ?? [])) === 'ALL')) })),
                allOff: email.settings ? allNonEssentialOff(email.settings, email.draft) : false,
                changes: emailChanged.length,
                saving: email.saving,
                failed: email.failed,
              }}
              onClose={closeEmail}
              onChange={(topic, frequency) => setEmail((current) => ({ ...current, draft: { ...current.draft, [topic]: frequency } }))}
              onAllOff={(off) => setEmail((current) => (current.settings ? { ...current, draft: withNonEssential(current.settings, current.draft, off) } : current))}
              onSave={() => void saveEmail()}
              onDiscard={() => setEmail((current) => (current.settings ? { ...current, draft: emailDraftOf(current.settings), failed: null } : current))}
              onRetry={() => void readEmail()}
            />
            <UnsavedGuardView
              model={{ open: emailLeaving, what: t('unsaved.email', { count: emailChanged.length }), canSave: true, saving: email.saving }}
              onStay={() => setEmailLeaving(false)}
              onDiscard={() => {
                setEmailLeaving(false)
                setEmail((current) => (current.settings ? { ...current, draft: emailDraftOf(current.settings) } : current))
                close()
              }}
              onSave={async () => {
                if (await saveEmail()) {
                  setEmailLeaving(false)
                  close()
                } else setEmailLeaving(false)
              }}
            />
            <UnsavedGuardView
              model={{ open: leaving !== null, what: leaving?.guard.what ?? '', canSave: Boolean(leaving?.guard.save), saving: leaving?.saving ?? false }}
              onStay={() => setLeaving(null)}
              onDiscard={() => {
                const target = leaving
                setLeaving(null)
                guards.current.clear()
                if (pendingAfter.current) {
                  const then = pendingAfter.current
                  pendingAfter.current = null
                  then()
                } else if (target?.href) router.push(target.href)
              }}
              onSave={async () => {
                if (!leaving?.guard.save) return
                setLeaving({ ...leaving, saving: true })
                const ok = await leaving.guard.save()
                if (!ok) return setLeaving({ ...leaving, saving: false })
                const target = leaving
                setLeaving(null)
                if (pendingAfter.current) {
                  const then = pendingAfter.current
                  pendingAfter.current = null
                  then()
                } else if (target.href) router.push(target.href)
              }}
            />
            <ShortcutsView open={dialog === 'shortcuts'} groups={shortcutGroups} onClose={close} />
            <MyAccessView
              model={{
                open: dialog === 'access',
                state: accessState,
                role: access?.role ? t(`role.${access.role.key}`) : null,
                prices: access?.role?.seesPrices ?? false,
                capabilities: (access?.capabilities ?? []).map((capability) => t(`access.capability.${capability}`)),
                allows: (access?.allows ?? []).map((entry) => t(`access.permission.${entry.permission.replace(/\./g, '_')}`)),
                until: access?.accessUntil ? formatDate(access.accessUntil, { locale }) : null,
                ...accessAdminsOf(access, me.user.id),
                preview: me.preview,
              }}
              onClose={close}
              onRetry={() => void readAccess()}
            />
            <DisplayView model={{ open: dialog === 'display', locale, theme, saving: display.saving, failed: display.failed, preview: me.preview }} onLocale={(next) => void setLanguage(next)} onTheme={setTheme} onClose={close} />
            {/* PR-16: "Upload" on a document asked for by hand — the file to the request's record, then the request done. PR-20: the
                answer, the measurement sheet or the progress note the same way. */}
            <AskUploadWindow
              model={askUpload && askUploadTask ? { ...askUpload, what: askUploadTask.words[locale], held: me.preview ? t('preview.held') : null, mayFile: me.permissions.includes('portal.upload') || (access?.capabilities.includes('portal.upload') ?? false) } : null}
              actions={{
                onClose: () => {
                  if (askUpload?.busy) return
                  askAfter.current = null
                  setAskUpload(null)
                },
                onPick: (file) => setAskUpload((current) => (current ? { ...current, file, problem: null } : current)),
                onNote: (note) => setAskUpload((current) => (current ? { ...current, note } : current)),
                onSend: () => void sendAskUpload(),
              }}
            />
            <StillThereView model={{ open: stillThere.open, endsAt, canStay: staying(idleEnd, absoluteEnd), busy: stillThere.busy, failed: stillThere.failed }} onStay={() => void stay()} onSignOut={() => goSignIn(null)} onEnded={sessionEnded} />
          </TasksContext.Provider>
        </PortalGuardProvider>
      </PortalBandProvider>
    </PortalFrameProvider>
    </PhoneTouchProvider>
  )
}
