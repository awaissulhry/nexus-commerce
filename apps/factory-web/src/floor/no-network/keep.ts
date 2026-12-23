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
  readonly wanted: () => Promise<boolean>
  readonly put: (html: string) => Promise<void>
  readonly install: () => Promise<unknown>
}

const browser: KeepingBrowser = {
  wanted: async () => {
    if (typeof window === 'undefined' || !window.isSecureContext || !('serviceWorker' in navigator) || !('caches' in window)) return false
    const answer = await fetch(FLOOR_VERSION_PATH, { cache: 'no-store', credentials: 'same-origin' })
    return answer.ok && ((await answer.json()) as { noNetworkPage?: unknown }).noNetworkPage === true
  },
  put: async (html) => (await caches.open(NO_NETWORK_STORE)).put(NO_NETWORK_PAGE, new Response(html, { headers: NO_NETWORK_HEADERS })),
  install: () => registration('/floor'),
}

let line: Promise<unknown> = Promise.resolve()
let newest = 0

/**
 * True: the page is on the device and its worker runs. One after the other, and only the newest: the app may know the number of every phone first and
 * the site's a moment later, and the slower one must not win.
 */
export function keepNoNetworkPage(html: string, by: KeepingBrowser = browser): Promise<boolean> {
  const own = ++newest
  const done = line.then(() => (own === newest ? keep(html, by) : false))
  line = done
  return done
}

async function keep(html: string, by: KeepingBrowser): Promise<boolean> {
  try {
    if (!(await by.wanted())) return false
    await by.put(html)
    await by.install()
    return true
  } catch {
    return false
  }
}
