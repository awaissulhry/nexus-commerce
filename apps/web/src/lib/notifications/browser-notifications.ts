'use client'

/**
 * RT.17 — Browser desktop notifications shared helper.
 *
 * Single source of truth for which sync alert classes the operator
 * wants to be notified about, plus the permission flow + the actual
 * fire-a-notification call.
 *
 * People choose them in Settings › My account (My alerts). The
 * config lives in localStorage (not server-side) because browser
 * notification permission is per-browser-profile and there's no point
 * round-tripping the preference through the server.
 *
 * Defaults err on the side of NOT spamming: only DLQ + account health
 * (the two critical-ops alerts) are on by default. Operator opts in
 * to the rest on the settings page.
 */

export type AlertClass =
  // A shop's sign-in ended: nothing goes out and no order comes in (components/sign-in/SignInBar.tsx).
  | 'signInEnded'
  | 'dlq'
  | 'accountHealth'
  | 'buyBoxLost'
  | 'listingSuppressed'

export interface BrowserNotificationConfig {
  enabled: boolean
  classes: Record<AlertClass, boolean>
  /** "22:00" and "07:00": nothing is shown between them, but a sign-in that ended comes through. Null = always. */
  quiet: { from: string; to: string } | null
}

/** Is this moment between the two times? "22:00" to "07:00" goes over midnight. */
export function inQuietHours(quiet: BrowserNotificationConfig['quiet'], at = new Date()): boolean {
  if (!quiet || quiet.from === quiet.to) return false
  const minutes = (hhmm: string) => { const [h, m] = hhmm.split(':').map(Number); return h * 60 + m }
  const now = at.getHours() * 60 + at.getMinutes(), from = minutes(quiet.from), to = minutes(quiet.to)
  return from < to ? now >= from && now < to : now >= from || now < to
}

const STORAGE_KEY = 'nexus.browserNotifications.config.v1'

export const DEFAULT_CONFIG: BrowserNotificationConfig = {
  enabled: false,
  classes: {
    signInEnded: true,
    dlq: true,
    accountHealth: true,
    buyBoxLost: false,
    listingSuppressed: false,
  },
  quiet: null,
}

/** The words of each kind in Settings › My account, in the order of the list. Only what a page really fires: five more stood here that nothing ever sent (25 December 2026). */
export const ALERT_CLASS_META: Record<AlertClass, { label: string; description: string }> = {
  signInEnded: { label: 'A sign-in ended', description: 'Amazon, eBay, Shopify, Etsy' },
  dlq: { label: 'Changes do not arrive', description: 'prices or stock that a channel did not take' },
  accountHealth: { label: 'Amazon account in danger', description: 'at risk or stopped' },
  listingSuppressed: { label: 'Amazon hides a listing', description: 'buyers cannot find it' },
  buyBoxLost: { label: 'Buy Box lost', description: 'another seller took it' },
}

export function loadBrowserNotificationConfig(): BrowserNotificationConfig {
  if (typeof window === 'undefined') return DEFAULT_CONFIG
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return DEFAULT_CONFIG
    const parsed = JSON.parse(raw) as Partial<BrowserNotificationConfig>
    return {
      ...DEFAULT_CONFIG,
      ...parsed,
      classes: { ...DEFAULT_CONFIG.classes, ...(parsed.classes ?? {}) },
    }
  } catch {
    return DEFAULT_CONFIG
  }
}

export function saveBrowserNotificationConfig(
  config: BrowserNotificationConfig,
): void {
  if (typeof window === 'undefined') return
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(config))
  } catch {
    /* quota exceeded — ignore */
  }
}

export async function requestBrowserNotificationPermission(): Promise<NotificationPermission> {
  if (typeof window === 'undefined' || typeof Notification === 'undefined') {
    return 'denied'
  }
  if (Notification.permission === 'granted' || Notification.permission === 'denied') {
    return Notification.permission
  }
  try {
    return await Notification.requestPermission()
  } catch {
    return 'denied'
  }
}

/**
 * Fires a notification only if:
 *   1. The operator enabled browser notifications globally.
 *   2. The specific alert class is opted-in.
 *   3. Browser permission was previously granted.
 *
 * Returns true when a notification was actually fired so callers
 * can fall back to a different surface (console.warn, banner) when
 * notifications are off.
 */
export function fireBrowserNotification(
  alertClass: AlertClass,
  title: string,
  options: NotificationOptions & { tagSuffix?: string } = {},
): boolean {
  if (typeof window === 'undefined' || typeof Notification === 'undefined') return false
  if (Notification.permission !== 'granted') return false
  const config = loadBrowserNotificationConfig()
  if (!config.enabled || !config.classes[alertClass]) return false
  if (alertClass !== 'signInEnded' && inQuietHours(config.quiet)) return false
  const { tagSuffix, ...nativeOptions } = options
  const tag = tagSuffix ? `nexus-${alertClass}-${tagSuffix}` : `nexus-${alertClass}`
  try {
    new Notification(title, { tag, icon: '/favicon.ico', ...nativeOptions })
    return true
  } catch {
    return false
  }
}
