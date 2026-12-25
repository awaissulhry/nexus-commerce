'use client'

/**
 * The top bar's notification bell.
 *
 * Polls /api/notifications for the badge, and opens a panel listing recent notices.
 * Clicking a notice marks it read and follows its link.
 *
 * ── 2026-12-15 — ISR v2 FW-4: the Supply panel (boards design/fba-v3/X14AlertsBell, X17AlertsDeskStates, X18AlertsPhone)
 *
 *   • The count is the unread SUPPLY entries of this business: type `supply-level` (one per level change) and, since
 *     easy send slice 7, type `fba-send` (a send to Amazon that needs its person: price ready, labels ready, stopped).
 *   • Chips: Supply (default) · Everything · Unread. A supply entry is ONE link to the page that acts (its href is the
 *     server's supplyHref); "⋯" holds Snooze 1 day, Mute this SKU and Mark read, per person and per SKU, with Undo in
 *     the toast. Nothing is decided in the bell. The webhook failure (`supply-alert-webhook-failed`) is under Everything.
 *   • States (X17): a failed read says so (status, time, the page badges' last time) and is never drawn as empty;
 *     quiet hours are shown only while they are on.
 *   • Live: `supply.status_changed` on the inbound event stream reads the bell and the page badges again at once.
 *   • Phone (X18, under 760 px): the panel is a full-screen sheet, the same chips, entries and "⋯", 44 px rows.
 *   Pure parts: notifications/supplyBellModel.ts. Page badges: notifications/useSupplyBadges.ts.
 *
 * ── 2026-09-16 — rebuilt on the design system, and made to show anything at all ──────────
 *
 * Measured before this rebuild, all on the first day the bell returned real rows:
 *
 *   • It had NEVER shown a notification. The API read the literal user 'default-user'
 *     while all 391,197 rows were addressed to real users (notifications.routes.ts).
 *   • In dark mode the panel painted rgb(255,255,255), and "All read" / "Refresh" were
 *     dark controls on that white panel. It was hand-written Tailwind, not the DS.
 *   • The only unread notice — a `danger` automation-halt alarm — sat below read digests,
 *     so the badge said "1 unread" about a row the list hid (`notifications-order.ts`).
 *   • Rows were <div role="button"> with no tabIndex and no key handler: a keyboard user
 *     could not open a single notification.
 *   • "View all in inbox" was a raw link that dropped the business profile
 *     from the URL — the same defect as the studio's URL writes.
 *   • The trigger never said it opened anything, or whether it was open.
 *
 * Structure follows the DS `Menu`: the trigger is a `ToolbarButton` (the same control
 * as the theme button beside it), and the panel is portalled to <body> and placed by
 * `usePopoverPosition`, so no scrolling ancestor can clip it.
 */

import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { AlertCircle, AlertTriangle, Bell, BellRing, CheckCircle2, Info, Moon, RefreshCw, Settings, X } from 'lucide-react'
import { Banner, EmptyState, Modal, ToastProvider, ToolbarButton, useNarrow, useToast } from '@/design-system/components'
import { usePopoverPosition } from '@/design-system/components/usePopoverPosition'
import { Button, FilterChip } from '@/design-system/primitives'
import { useMayOpen } from '@/lib/auth/use-may-open'
import Link from '@/lib/workspaces/Link'
import { useRouter } from '@/lib/workspaces/navigation'
import { getBackendUrl } from '@/lib/backend-url'
import { commandKeyFor, sendCommand } from '@/lib/command-key'
import { useSupplyStatusChanged } from '@/app/fulfillment/_area/supply/useSupplyLive'
import { orderNotifications } from './notifications-order'
import { SupplyBellEntry } from './notifications/SupplyBellEntry'
import {
  ALERT_SETTINGS_HREF, BELL_CHIPS, BELL_CHIP_WORDS, BELL_READ_PATH,
  bellItems, bellLabel, bellSettingsOf, chipCounts, dayGroups, nothingNewWords, quietHoursUntil, readFailedWords, rowsForChip,
  snoozeBody, snoozedToastWords, snoozesByProduct, supplyEntryOf, bellUnreadCount, waitsForYou,
  type BellAlertSettings, type BellChip, type BellReadFailure, type NotificationRow, type SnoozeChoice, type SnoozeView,
  type SupplyEntry,
} from './notifications/supplyBellModel'
import { refreshSupplyBadges, useSupplyBadges } from './notifications/useSupplyBadges'
import styles from './NotificationsBell.module.css'
import entryStyles from './notifications/SupplyBell.module.css'

/** The keyed snooze routes (and the alert settings read) are named only here, next to their sendCommand calls (command-key.vitest). */
const SNOOZES_PATH = '/api/notifications/supply/snoozes'
const ALERT_SETTINGS_READ_PATH = '/api/settings/notifications/supply-alerts'
export const snoozePath = (productId: string): string => `${SNOOZES_PATH}/${encodeURIComponent(productId)}`

const POLL_MS = 30_000
/** Shorter than POLL_MS, so a timed-out poll can never shadow the next tick. */
const POLL_TIMEOUT_MS = 15_000

type Tone = 'info' | 'success' | 'warn' | 'danger'
const TONE_ICON: Record<Tone, typeof Info> = { info: Info, success: CheckCircle2, warn: AlertTriangle, danger: AlertCircle }
/** Spoken with the title, because the icon and accent bar carry severity only by sight. */
const TONE_WORD: Record<Tone, string> = { info: 'Information', success: 'Done', warn: 'Warning', danger: 'Alert' }
const toneOf = (severity: string): Tone => (severity in TONE_ICON ? (severity as Tone) : 'info')

/** X14's "Open the Supply desk" (X19). Written here: the bell is on every page and must not load the Stock parts. */
const SUPPLY_DESK_HREF = '/fulfillment/replenishment/supply-desk'

function fmtRelative(iso: string): string {
  const diff = Date.now() - new Date(iso).getTime()
  if (diff < 60_000) return 'just now'
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)}m ago`
  if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)}h ago`
  return `${Math.floor(diff / 86_400_000)}d ago`
}

/** The bell keeps its own DS toast host: the root layout's provider is the old library's (Toast.tsx B1). */
export default function NotificationsBell() {
  return <ToastProvider><BellPanel /></ToastProvider>
}

function BellPanel() {
  const router = useRouter()
  const { toast } = useToast()
  const mayOpen = useMayOpen()
  const narrow = useNarrow()
  const panelId = useId()
  const [open, setOpen] = useState(false)
  const [rows, setRows] = useState<NotificationRow[]>([])
  const [unreadCount, setUnreadCount] = useState(0)
  const [loading, setLoading] = useState(false)
  const [failure, setFailure] = useState<BellReadFailure | null>(null)
  const [chip, setChip] = useState<BellChip>('supply')
  const [snoozes, setSnoozes] = useState<Map<string, SnoozeView>>(new Map())
  const [settings, setSettings] = useState<BellAlertSettings | null>(null)
  const [now, setNow] = useState(() => new Date())
  const [mounted, setMounted] = useState(false)
  const wrapRef = useRef<HTMLSpanElement>(null)
  const { popRef, style: popStyle } = usePopoverPosition(open && !narrow, wrapRef, { width: 'auto', align: 'end', offset: 8 })
  const badges = useSupplyBadges()

  useEffect(() => { setMounted(true) }, [])

  /*
   * Never stack a poll on one still in flight (measured 2026-09-01: three copies pending at
   * once against a local API). Each pending request holds one of the ~6 connections a browser
   * allows per origin, so a poll that outruns the backend starves the rest of the page.
   * Only safe because the fetch carries a timeout: `finally` on a promise that never settles
   * never runs, and the first hung poll would latch this on for the life of the page.
   */
  const inFlightRef = useRef(false)

  const refresh = useCallback(async () => {
    if (inFlightRef.current) return
    inFlightRef.current = true
    setLoading(true)
    try {
      const res = await fetch(`${getBackendUrl()}${BELL_READ_PATH}`, {
        cache: 'no-store',
        signal: AbortSignal.timeout(POLL_TIMEOUT_MS),
      })
      if (!res.ok) {
        setFailure({ status: res.status, at: new Date() })
        return
      }
      const json = await res.json()
      setRows(Array.isArray(json.rows) ? json.rows : [])
      setUnreadCount(typeof json.unreadCount === 'number' ? json.unreadCount : 0)
      setFailure(null)
    } catch {
      setFailure({ status: null, at: new Date() })
    } finally {
      setLoading(false)
      setNow(new Date())
      inFlightRef.current = false
    }
  }, [])

  useEffect(() => {
    void refresh()
    const id = setInterval(() => void refresh(), POLL_MS)
    return () => clearInterval(id)
  }, [refresh])

  // Live (FB-5): a level change reads the bell and the page badges again at once.
  useSupplyStatusChanged({ enabled: true, onEvent: () => {
    void refresh()
    void refreshSupplyBadges()
  } })

  // On open: the person's snoozes and the business's quiet hours / digest time (a 403 for a Buyer = no banner).
  const readSide = useCallback(async () => {
    const base = getBackendUrl()
    const [s, q] = await Promise.all([
      fetch(`${base}${SNOOZES_PATH}`, { cache: 'no-store' }).then(r => (r.ok ? r.json() : null)).catch(() => null),
      fetch(`${base}${ALERT_SETTINGS_READ_PATH}`, { cache: 'no-store' }).then(r => (r.ok ? r.json() : null)).catch(() => null),
    ])
    if (s) setSnoozes(snoozesByProduct(s, new Date()))
    setSettings(bellSettingsOf(q))
  }, [])
  useEffect(() => { if (open) void readSide() }, [open, readSide])

  const close = useCallback((returnFocus: boolean) => {
    setOpen(false)
    if (returnFocus) wrapRef.current?.querySelector('button')?.focus()
  }, [])

  // Click outside closes (desktop). The panel and an entry's "⋯" menu are portalled, so they are outside `wrapRef` in
  // the DOM and are checked on their own — without that, every click INSIDE the panel closed it.
  useEffect(() => {
    if (!open || narrow) return
    const onPointer = (e: MouseEvent) => {
      const target = e.target as Node
      if (wrapRef.current?.contains(target) || popRef.current?.contains(target)) return
      if (target instanceof Element && target.closest('.nds-menu, .nds-toasts')) return
      close(false)
    }
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') close(true) }
    document.addEventListener('mousedown', onPointer)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onPointer)
      document.removeEventListener('keydown', onKey)
    }
  }, [open, narrow, close, popRef])

  const markRead = async (id: string) => {
    setRows(prev => prev.map(r => (r.id === id && !r.readAt ? { ...r, readAt: new Date().toISOString() } : r)))
    setUnreadCount(n => Math.max(0, n - 1))
    try {
      await fetch(`${getBackendUrl()}/api/notifications/${encodeURIComponent(id)}/read`, { method: 'POST' })
    } catch {
      // The optimistic update stands; the next poll reconciles if the server did not accept.
    }
  }

  const markAllRead = async () => {
    setRows(prev => prev.map(r => (r.readAt ? r : { ...r, readAt: new Date().toISOString() })))
    setUnreadCount(0)
    try {
      await fetch(`${getBackendUrl()}/api/notifications/read-all`, { method: 'POST' })
    } catch {
      void refresh()
    }
  }

  const openRow = (row: NotificationRow) => {
    if (!row.readAt) void markRead(row.id)
    if (row.href) {
      router.push(row.href)
      close(false)
    }
  }

  const openEntry = (entry: SupplyEntry) => {
    if (entry.unread) void markRead(entry.id)
    close(false)
  }

  // Snooze / mute / Undo: the person's own, per SKU (FB-6). PUT and DELETE carry an Idempotency-Key.
  const unsnooze = async (productId: string, sku: string, quiet = false) => {
    const prev = snoozes.get(productId)
    setSnoozes(m => { const n = new Map(m); n.delete(productId); return n })
    try {
      const { response } = await sendCommand(commandKeyFor(`supply-unsnooze:${productId}`), `${getBackendUrl()}${snoozePath(productId)}`, { method: 'DELETE' })
      if (!response.ok) throw new Error(String(response.status))
      if (!quiet) toast(`${sku}: you hear about this SKU again.`, 'success')
    } catch {
      if (prev) setSnoozes(m => new Map(m).set(productId, prev))
      toast(`${sku}: the snooze could not be lifted. Try again.`, 'danger')
    }
  }

  const snooze = async (entry: SupplyEntry, choice: SnoozeChoice) => {
    const productId = entry.productId
    if (!productId) return
    const sku = entry.sku || 'This SKU'
    try {
      const { response, body } = await sendCommand<{ snooze?: SnoozeView; error?: string }>(
        commandKeyFor(`supply-snooze:${productId}:${choice}`),
        `${getBackendUrl()}${snoozePath(productId)}`,
        { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: snoozeBody(choice) },
      )
      if (!response.ok || !body?.snooze) {
        toast(`${sku} was not snoozed: ${body?.error ?? `Nexus answered ${response.status}`}.`, 'danger')
        return
      }
      const view = body.snooze
      setSnoozes(m => new Map(m).set(productId, view))
      toast(
        <span>
          {snoozedToastWords(choice, sku, view.until, new Date())}{' '}
          <Button size="xs" variant="secondary" onClick={() => void unsnooze(productId, sku)}>Undo</Button>
        </span>,
        'success',
        { duration: 10_000 },
      )
    } catch {
      toast(`${sku} was not snoozed: Nexus did not answer. Try again.`, 'danger')
    }
  }

  const counts = chipCounts(rows, unreadCount)
  const bellCount = bellUnreadCount(rows)
  const alerts = rows.filter(waitsForYou)
  const quietUntil = quietHoursUntil(settings, now)
  const shown = useMemo(() => rowsForChip(rows, chip), [rows, chip])

  const entryProps = (entry: SupplyEntry) => ({
    entry, now, touch: narrow,
    snooze: entry.productId ? snoozes.get(entry.productId) ?? null : null,
    onOpen: openEntry,
    onMarkRead: (e: SupplyEntry) => void markRead(e.id),
    onSnooze: (e: SupplyEntry, c: SnoozeChoice) => void snooze(e, c),
    onUnsnooze: (e: SupplyEntry) => { if (e.productId) void unsnooze(e.productId, e.sku || 'This SKU') },
  })

  const otherRow = (r: NotificationRow) => {
    const unread = !r.readAt
    const tone = toneOf(r.severity)
    const Icon = TONE_ICON[tone]
    const content = (
      <>
        <span className={styles.accent} data-tone={tone} aria-hidden />
        <span className={styles.icon} data-tone={tone} aria-hidden><Icon size={13} /></span>
        <span className={styles.text}>
          <span className={styles.title}>
            <span className={styles.srOnly}>{unread ? 'Unread. ' : ''}{TONE_WORD[tone]}: </span>
            {r.title}
          </span>
          {r.body && <span className={styles.body}>{r.body}</span>}
          <span className={styles.meta}>
            <time dateTime={r.createdAt}>{fmtRelative(r.createdAt)}</time>
            {r.href && <span aria-hidden>· Open</span>}
          </span>
        </span>
      </>
    )
    return (
      <li key={r.id} className={`${styles.item}${unread ? ` ${styles.unread}` : ''}`}>
        {r.href ? (
          <button type="button" className={styles.row} onClick={() => openRow(r)}>{content}</button>
        ) : (
          <div className={`${styles.row} ${styles.rowStatic}`}>{content}</div>
        )}
        {unread && (
          <div className={styles.markRead}>
            <Button size="xs" variant="quiet" onClick={() => void markRead(r.id)} aria-label={`Mark "${r.title}" as read`}>
              Mark read
            </Button>
          </div>
        )}
      </li>
    )
  }

  const list = () => {
    if (chip === 'supply') {
      const groups = dayGroups(bellItems(shown), now)
      return (
        <>
          {/* What stands still until somebody acts stands first: a channel that is signed out, a question that wants a yes or no. */}
          {alerts.length > 0 && (
            <section className={entryStyles.group} aria-label="Waits for you">
              <h3 className={entryStyles.groupHead}>Waits for you</h3>
              <ul className={entryStyles.entries}>{alerts.map(otherRow)}</ul>
            </section>
          )}
          {groups.map(g => (
            <section key={g.key} className={entryStyles.group} aria-label={g.label}>
              <h3 className={entryStyles.groupHead}>{g.label}</h3>
              <ul className={entryStyles.entries}>
                {g.items.map(i => (i.entry ? <SupplyBellEntry key={i.row.id} {...entryProps(i.entry)} /> : otherRow(i.row)))}
              </ul>
            </section>
          ))}
        </>
      )
    }
    return (
      <ul className={styles.list}>
        {orderNotifications(shown).map(r => {
          const e = supplyEntryOf(r)
          return e ? <SupplyBellEntry key={r.id} {...entryProps(e)} /> : otherRow(r)
        })}
      </ul>
    )
  }

  const empty = chip === 'supply'
    ? <EmptyState title="Nothing needs you" description={nothingNewWords(settings?.digestOn ? settings.digestAt : null)} />
    : <EmptyState title="You are all caught up" description={chip === 'unread' ? 'Nothing unread.' : 'No notifications yet.'} />

  const body = (
    <>
      <div className={entryStyles.chips} role="group" aria-label="Show">
        {BELL_CHIPS.map(c => (
          <FilterChip key={c} pressed={chip === c} count={counts[c]} onClick={() => setChip(c)}>{BELL_CHIP_WORDS[c]}</FilterChip>
        ))}
      </div>

      <div className={entryStyles.scroll}>
        {quietUntil && (
          <Banner tone="info" icon={<Moon size={16} aria-hidden />} title={`Quiet hours until ${quietUntil}.`}>
            In-app entries still arrive; e-mail and webhook wait.{settings?.outIgnoresQuiet ? ' Out always comes through.' : ''}
          </Banner>
        )}
        {failure && (
          <EmptyState
            icon={<AlertCircle size={20} aria-hidden />}
            title="Notifications could not be read"
            description={readFailedWords(failure, badges.at)}
            action={<Button size="sm" disabled={loading} onClick={() => void refresh()}><RefreshCw size={12} aria-hidden /> {loading ? 'Trying…' : 'Try again'}</Button>}
          />
        )}
        {loading && rows.length === 0 && !failure ? (
          <p className={styles.state} role="status">Loading notifications…</p>
        ) : shown.length === 0 && (chip !== 'supply' || alerts.length === 0) ? (failure ? null : empty) : list()}
      </div>

      <div className={entryStyles.foot}>
        <span>One entry per level change · repeats go in the digest</span>
        {mayOpen(SUPPLY_DESK_HREF) && (
          <Button asChild size="xs" variant="link">
            <Link href={SUPPLY_DESK_HREF} onClick={() => close(false)}>Open the Supply desk</Link>
          </Button>
        )}
      </div>
      <div className={styles.footer}>
        <Button asChild size="xs" variant="link">
          <Link href="/channels" onClick={() => close(false)}>See the problems of each channel</Link>
        </Button>
        <Button size="xs" variant="quiet" disabled={loading} onClick={() => void refresh()}>
          <RefreshCw size={12} aria-hidden /> {loading ? 'Refreshing…' : 'Refresh'}
        </Button>
      </div>
    </>
  )

  const headerActions = (
    <>
      {unreadCount > 0 && <Button size="xs" variant="quiet" onClick={() => void markAllRead()}>Mark all read</Button>}
      {mayOpen(ALERT_SETTINGS_HREF) && (
        <Button asChild size="xs" variant="ghost">
          <Link href={ALERT_SETTINGS_HREF} aria-label="Notification settings" onClick={() => close(false)}><Settings size={14} aria-hidden /></Link>
        </Button>
      )}
    </>
  )

  return (
    <span ref={wrapRef} className="nds-menu-wrap">
      <ToolbarButton
        icon={bellCount > 0 ? <BellRing size={16} aria-hidden /> : <Bell size={16} aria-hidden />}
        label={bellLabel(bellCount)}
        badge={bellCount}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={open && !narrow ? panelId : undefined}
        onClick={() => setOpen(v => !v)}
      />

      {narrow ? (
        <Modal open={open} onClose={() => close(true)} title="Notifications" size="detail" headerActions={headerActions} className={entryStyles.sheet}>
          {body}
        </Modal>
      ) : open && mounted && createPortal(
        <div
          id={panelId}
          ref={popRef}
          style={popStyle}
          className={`${styles.panel} ${entryStyles.panel}`}
          role="dialog"
          aria-label="Notifications"
        >
          <div className={styles.header}>
            <h2 className={styles.heading}>Notifications</h2>
            <div className={styles.headerActions}>
              {headerActions}
              <ToolbarButton icon={<X size={14} aria-hidden />} label="Close notifications" onClick={() => close(true)} />
            </div>
          </div>
          {body}
        </div>,
        document.body,
      )}
    </span>
  )
}
