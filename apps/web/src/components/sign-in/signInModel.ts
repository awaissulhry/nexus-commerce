/**
 * The red bar on every page when a shop's sign-in ended — its words, as pure functions (no React: the tests import it
 * in Node). Data: GET /api/notifications/sign-in (apps/api/src/services/cx/sign-in-ended.service.ts).
 */
export const SIGN_IN_PATH = '/api/notifications/sign-in'

export interface EndedSignIn {
  accountId: string
  channel: string
  channelName: string
  accountName: string | null
  endedAt: string
  waiting: number
  /** The channel has another account here that works. */
  othersWork?: boolean
  ownedElsewhere: boolean
}
export interface SignInState { ended: EndedSignIn[]; canRepair: boolean; whoCan: string[] }

/** The answer, or null when it is not one: the bar then keeps what it last knew. */
export function signInStateOf(value: unknown): SignInState | null {
  const v = value as Partial<SignInState> | null
  if (!v || !Array.isArray(v.ended)) return null
  return { ended: v.ended, canRepair: v.canRepair === true, whoCan: Array.isArray(v.whoCan) ? v.whoCan : [] }
}

/**
 * What this browser knew before a reload. The bar stands on the page from its first picture; it came with the first answer of the
 * server, seconds later, and pushed the whole page 44 px down (62 on a phone) under the hand of the person. Older than an hour:
 * nothing is shown before the server says it. The answer that follows always wins.
 */
const KEPT_FOR = 60 * 60_000
export const keepState = (state: SignInState, now: number): string => JSON.stringify({ at: now, state })
export function stateKept(text: string | null, now: number): SignInState | null {
  if (!text) return null
  try {
    const kept = JSON.parse(text) as { at?: unknown; state?: unknown } | null
    return typeof kept?.at === 'number' && now - kept.at >= 0 && now - kept.at <= KEPT_FOR ? signInStateOf(kept.state) : null
  } catch { return null }
}

/** The Connections page with the sign-in window of this account open. */
export const repairHref = (accountId: string): string => `/channels?reconnect=${encodeURIComponent(accountId)}`
export const CONNECTIONS_HREF = '/channels'

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const ZONE = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Rome', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', hourCycle: 'h23' })
/** The moment as the clock in the shop shows it, wherever the browser stands. */
const shopClock = (at: Date): Date => { const p = Object.fromEntries(ZONE.formatToParts(at).map((x) => [x.type, Number(x.value)])); return new Date(p.year, p.month - 1, p.day, p.hour, p.minute) }
const dayStart = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()

/** "today at 08:20", "yesterday at 08:20", "on 1 Dec at 08:20" (the year when it is another one). The shop's clock, as on Channels: the bar and the page name one time. */
export function endedWhen(iso: string, at: Date): string {
  if (Number.isNaN(Date.parse(iso))) return ''
  const d = shopClock(new Date(iso)), now = shopClock(at)
  const time = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
  const days = Math.round((dayStart(now) - dayStart(d)) / 86_400_000)
  if (days <= 0) return `today at ${time}`
  if (days === 1) return `yesterday at ${time}`
  return `on ${d.getDate()} ${MONTHS[d.getMonth()]}${d.getFullYear() === now.getFullYear() ? '' : ` ${d.getFullYear()}`} at ${time}`
}

/** The name of an account in the bar: never longer than this. The whole name stands on the page that the button opens. */
const NAME_MOST = 32
const shortName = (name: string): string => (name.length > NAME_MOST ? `${name.slice(0, NAME_MOST - 1).trimEnd()}…` : name)

const orList = (names: readonly string[]): string => (names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} or ${names[names.length - 1]}`)

export interface SignInWords {
  /** What happened: "eBay sign-in ended today at 08:20." */
  title: string
  /** What it means: "64 changes wait. New orders do not come in." */
  effect: string
  /** Who can repair it, for a person who cannot; null when the button is there. */
  who: string | null
  action: { label: string; href: string } | null
}

/** What the bar says; null = no bar. */
export function signInWords(state: SignInState | null, now: Date): SignInWords | null {
  const ended = state?.ended ?? []
  if (!state || ended.length === 0) return null
  const [first] = ended
  // One eBay account of two: its name, and only its orders. "eBay sign-in ended" would say that all of eBay stopped.
  const several = (e: EndedSignIn) => e.othersWork || ended.filter((o) => o.channel === e.channel).length > 1
  const nameOf = (e: EndedSignIn) => (several(e) && e.accountName ? `${e.channelName} (${shortName(e.accountName)})` : e.channelName)
  const waiting = ended.reduce((sum, e) => sum + e.waiting, 0)
  const title = ended.length === 1
    ? `${nameOf(first)} sign-in ended ${endedWhen(first.endedAt, now)}`.trim() + '.'
    : `${ended.length} sign-ins ended: ${ended.slice(0, 3).map(nameOf).join(', ')}${ended.length > 3 ? ` and ${ended.length - 3} more` : ''}.`
  const effect = `${waiting === 0 ? '' : waiting === 1 ? '1 change waits. ' : `${waiting.toLocaleString('en-GB')} changes wait. `}${ended.some((e) => !e.othersWork) ? 'New orders' : 'Its new orders'} do not come in.`
  const mine = ended.filter((e) => !e.ownedElsewhere)
  if (mine.length === 0) return { title, effect, who: 'The business that owns the account can sign in again.', action: null }
  if (!state.canRepair) {
    return { title, effect, who: state.whoCan.length ? `${orList(state.whoCan)} can sign in again.` : 'An owner of this business can sign in again.', action: null }
  }
  return { title, effect, who: null, action: mine.length === 1 ? { label: 'Sign in again', href: repairHref(mine[0].accountId) } : { label: 'Open Channels', href: CONNECTIONS_HREF } }
}
