import { registration } from '../../lib/push/browser'
import { NO_NETWORK_PAGE, NO_NETWORK_STORE } from '../../sw/push'
import { FLOOR_VERSION_PATH } from '../queue/update'
import { NO_NETWORK_HEADERS } from './page'

/**
 * Puts the page for a load without a network (./page.ts) on this device, and the worker that shows it (sw/push.ts), each time the app is open with a
 * network and its language or its number is another. First the page, then the worker: a worker never stands there without it. Nobody is asked and
 * nobody is told; a browser that cannot do it stays as it was. The server says whether it wants it (FACTORY_FLOOR_NO_NETWORK_PAGE).
 */
export interface KeepingBrowser {
  /** The server wants it; no answer: an error. */
  readonly wanted: () => Promise<boolean>
  /** The page is on this device already. */
  readonly has: () => Promise<boolean>
  readonly put: (html: string) => Promise<void>
  readonly remove: () => Promise<unknown>
  readonly install: () => Promise<unknown>
}

const can = (): boolean => typeof window !== 'undefined' && window.isSecureContext && 'serviceWorker' in navigator && 'caches' in window
/** So long for the server's word at most: then it is asked at the next change. */
const ANSWER_WAIT_MS = 5_000

const browser: KeepingBrowser = {
  wanted: async () => {
    const answer = await fetch(FLOOR_VERSION_PATH, { cache: 'no-store', credentials: 'same-origin', signal: AbortSignal.timeout(ANSWER_WAIT_MS) })
    if (!answer.ok) throw new Error('no answer')
    return ((await answer.json()) as { noNetworkPage?: unknown }).noNetworkPage === true
  },
  has: async () => (await (await caches.open(NO_NETWORK_STORE)).match(NO_NETWORK_PAGE)) !== undefined,
  put: async (html) => (await caches.open(NO_NETWORK_STORE)).put(NO_NETWORK_PAGE, new Response(html, { headers: NO_NETWORK_HEADERS })),
  remove: () => caches.delete(NO_NETWORK_STORE),
  install: () => registration('/floor'),
}

let line: Promise<unknown> = Promise.resolve()
let newest = 0

/**
 * True: the page is on the device and its worker runs. Where the page is already the new one takes its place at once, without asking anybody: reports
 * begin to wait exactly when there is no network. What is written goes one after the other, and only the newest: the app may know the number of every
 * phone first and the site's a moment later, and the slower one must not win.
 */
export async function keepNoNetworkPage(html: string, by: KeepingBrowser = browser): Promise<boolean> {
  const own = ++newest
  const inLine = (work: () => Promise<boolean>): Promise<boolean> => {
    const done = line.then(() => (own === newest ? work() : false))
    line = done.catch(() => undefined)
    return done
  }
  const put = async () => {
    await by.put(html)
    return true
  }
  try {
    if (by === browser && !can()) return false
    const there = await inLine(async () => (await by.has()) && put())
    if (!(await by.wanted())) {
      await inLine(async () => Boolean(await by.remove()))
      return false
    }
    if (!there && !(await inLine(put))) return false
    await by.install()
    return own === newest
  } catch {
    return false
  }
}
