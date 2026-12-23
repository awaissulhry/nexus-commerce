/**
 * The push service worker (B-W2b-388; design home.notifications popup push-enrol "Get urgent items on this phone"; PLT-140): the
 * only service worker of factory-web, served at `/push-sw.js` (src/app/push-sw.js/route.ts). The office registers it for the whole
 * web (scope `/`), a person's own floor phone for the floor (scope `/floor`): one worker, two registrations. It shows the pushes the
 * API sends — JSON `{ v: 1, title, body, url, tag, … }` (factory-domain notifications/preferences/push PushMessage: the words
 * already cut to the reader's grains, no price for whom has none) — and a click opens the push's page of THIS web (any other
 * address opens the start of its scope).
 *
 * The floor's one (`keepsPage`) does one thing more: a page of the floor that is loaded while no server answers shows the one small page the app
 * put on this device, "No network now … call 112" (floor/no-network). The network always goes first, any answer of the app is the answer
 * (4xx and 5xx too), nothing waits here, and nothing else is kept or touched. Only 502, 503 and 504 are none: so the machine in front of the app says
 * that the app does not answer, and nobody can call for help with "Bad gateway". For the rest: the office stays online-only, and the floor's offline queue is its
 * own, without a worker. The server switches it off with FACTORY_FLOOR_NO_NETWORK_PAGE=off: the worker it sends then takes the page off the
 * device and hears no request any more. It never takes itself out: an alarm may be on its way to a new address in that moment, and would be dead.
 *
 * An alarm (a call for help) says more: `again` rings though its line is on the screen already, `stay` keeps it there until it is
 * touched, `quiet` only changes the words (somebody comes), and `shown` is the word this worker sends back when the line is on the
 * screen, so that who called reads that the phone really showed it. That answer needs no sign-in and never stands in the way of
 * the alarm. The open page of this phone is told too (a test ring says at once "it rang").
 *
 * The worker is ONE self-contained function (no import, no outside name): the route sends its source text, so whatever it
 * needs is defined inside it. Called without a scope it hands back its two rules, for the tests.
 */

/** The parts of a service worker's global scope this worker uses (the DOM lib has no worker types here). */
export interface PushWorkerScope {
  addEventListener(type: string, listener: (event: PushWorkerEvent) => void): void
  readonly caches?: { match(path: string): Promise<Response | undefined>; delete(name: string): Promise<boolean> }
  readonly registration: { readonly scope?: string; showNotification(title: string, options: PushOptions): Promise<void>; getNotifications?(filter: { readonly tag: string }): Promise<readonly { close(): void }[]> }
  readonly clients: {
    matchAll(options: { readonly type: 'window'; readonly includeUncontrolled: boolean }): Promise<readonly PushPage[]>
    openWindow(url: string): Promise<unknown>
    claim(): Promise<void>
  }
  readonly location: { readonly origin: string }
  fetch?(url: unknown, init?: { readonly method: 'POST'; readonly headers: Readonly<Record<string, string>>; readonly body: string; readonly credentials: 'omit'; readonly keepalive: boolean }): Promise<unknown>
  skipWaiting(): Promise<void>
}

/** An open page of this web. */
export interface PushPage {
  readonly url: string
  focus(): Promise<unknown>
  navigate?(url: string): Promise<unknown>
  postMessage?(message: unknown): void
}

export interface PushOptions {
  readonly body: string
  readonly tag?: string
  readonly renotify?: boolean
  readonly requireInteraction?: boolean
  readonly silent?: boolean
  readonly data: { readonly url: string }
}

export interface PushWorkerEvent {
  readonly data?: { text(): string } | null
  readonly notification?: { readonly data?: { readonly url?: unknown } | null; close(): void }
  waitUntil?(work: Promise<unknown>): void
  readonly request?: { readonly mode: string; readonly method: string; readonly url: string }
  respondWith?(answer: Promise<unknown>): void
  /** Which requests need no worker at all (newer browsers). */
  addRoutes?(routes: unknown): Promise<unknown>
}

export interface PushShown {
  readonly title: string
  readonly body: string
  readonly tag: string | undefined
  readonly url: string
  readonly again: boolean
  readonly stay: boolean
  readonly quiet: boolean
  /** The line that goes away: this one says what became of it. */
  readonly instead: string | null
  readonly shown: string | null
}

export interface PushWorkerRules {
  /** A push's text as the worker shows it, or a quiet fallback when it is not one of ours. */
  readonly readMessage: (text: string | null, origin: string) => PushShown
  /** Where a click goes: the push's page on this web's origin, else the start of the worker's scope. */
  readonly target: (url: unknown, origin: string) => string
  /** How the browser is asked to show it. */
  readonly optionsOf: (shown: PushShown) => PushOptions
}

/** The one page kept on a device of the floor, and the name of the place it is kept in (floor/no-network/keep.ts puts it there). */
export const NO_NETWORK_PAGE = '/floor/no-network'
export const NO_NETWORK_STORE = 'floor-no-network'

export function pushWorker(scope: PushWorkerScope | null, keepsPage = false): PushWorkerRules | undefined {
  // As NO_NETWORK_PAGE and NO_NETWORK_STORE: nothing from outside reaches in here (a test holds them equal).
  const PAGE = '/floor/no-network'
  const STORE = 'floor-no-network'
  const NOBODY_ANSWERS = [502, 503, 504]
  const SHOWN_PATH = '/api/production/calls/phone/shown'
  const FALLBACK_PATH = (() => {
    try {
      return scope && scope.registration.scope ? new URL(scope.registration.scope).pathname : '/'
    } catch {
      return '/'
    }
  })()
  const target = (url: unknown, origin: string): string => {
    if (typeof url !== 'string' || url === '') return origin + FALLBACK_PATH
    try {
      const resolved = new URL(url, origin)
      return resolved.origin === origin ? resolved.href : origin + FALLBACK_PATH
    } catch {
      return origin + FALLBACK_PATH
    }
  }
  const readMessage = (text: string | null, origin: string): PushShown => {
    let parsed: unknown = null
    try {
      parsed = text ? JSON.parse(text) : null
    } catch {
      parsed = null
    }
    const message = parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : null
    const words = (value: unknown, max: number): string => (typeof value === 'string' ? value.slice(0, max) : '')
    const title = message ? words(message.title, 120) : ''
    return {
      title: title || 'Nexus Factory',
      body: message ? words(message.body, 480) : '',
      tag: message && typeof message.tag === 'string' && message.tag !== '' ? message.tag.slice(0, 64) : undefined,
      url: target(message ? message.url : null, origin),
      again: message?.again === true,
      stay: message?.stay === true,
      quiet: message?.quiet === true,
      instead: message && typeof message.instead === 'string' && message.instead !== '' ? message.instead.slice(0, 64) : null,
      shown: message && typeof message.shown === 'string' && message.shown.length <= 300 ? message.shown : null,
    }
  }
  const optionsOf = (shown: PushShown): PushOptions => ({
    body: shown.body,
    ...(shown.tag ? { tag: shown.tag } : {}),
    // The browser refuses to ring again without the line it rings for.
    ...(shown.again && shown.tag && !shown.quiet ? { renotify: true } : {}),
    ...(shown.stay ? { requireInteraction: true } : {}),
    ...(shown.quiet ? { silent: true } : {}),
    data: { url: shown.url },
  })
  if (scope === null) return { readMessage, target, optionsOf }

  const pages = () => scope.clients.matchAll({ type: 'window', includeUncontrolled: true })
  // The phone's own word that the line is on its screen. Three tries: a phone that just woke may have no network for a moment.
  const answer = async (word: string): Promise<void> => {
    for (let turn = 0; turn < 3; turn += 1) {
      try {
        if (scope.fetch) await scope.fetch(SHOWN_PATH, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ shown: word }), credentials: 'omit', keepalive: true })
        return
      } catch {
        await new Promise((done) => setTimeout(done, 1500 * (turn + 1)))
      }
    }
  }

  const answersPages = keepsPage && FALLBACK_PATH === '/floor' && scope.fetch !== undefined && scope.caches !== undefined
  scope.addEventListener('install', (event) => {
    void scope.skipWaiting()
    // Only a page load needs this worker: where the browser can, every other request (a press for help, the data of a page) goes past it.
    if (answersPages) event.waitUntil?.(Promise.resolve().then(() => event.addRoutes?.({ condition: { or: [{ requestMode: 'cors' }, { requestMode: 'no-cors' }, { requestMode: 'same-origin' }] }, source: 'network' })).catch(() => undefined))
  })
  scope.addEventListener('activate', (event) => {
    event.waitUntil?.(scope.clients.claim())
    // Switched off: the page goes.
    if (!keepsPage && FALLBACK_PATH === '/floor' && scope.caches) event.waitUntil?.(scope.caches.delete(STORE).catch(() => false))
  })
  if (answersPages)
    scope.addEventListener('fetch', (event) => {
      const request = event.request
      if (request?.mode !== 'navigate' || request.method !== 'GET' || !event.respondWith) return
      const kept = () => scope.caches!.match(PAGE).catch(() => undefined)
      event.respondWith(
        scope.fetch!(request).then(
          async (answer) => (NOBODY_ANSWERS.includes((answer as Response).status) ? ((await kept()) ?? answer) : answer),
          async (error: unknown) => {
            const page = await kept()
            if (page) return page
            // No page here: the browser says it, as without a worker.
            throw error
          },
        ),
      )
    })
  scope.addEventListener('push', (event) => {
    const shown = readMessage(event.data ? event.data.text() : null, scope.location.origin)
    event.waitUntil?.(
      scope.registration.showNotification(shown.title, optionsOf(shown)).then(async () => {
        // Two calls that are about one person hurt: the line of the one that gave way must not send anybody to the old place.
        if (shown.instead && shown.instead !== shown.tag && scope.registration.getNotifications) for (const old of await scope.registration.getNotifications({ tag: shown.instead }).catch(() => [])) old.close()
        if (shown.tag) for (const page of await pages().catch(() => [])) page.postMessage?.({ type: 'push-shown', tag: shown.tag })
        if (shown.shown) await answer(shown.shown)
      }),
    )
  })
  scope.addEventListener('notificationclick', (event) => {
    const notification = event.notification
    if (!notification) return
    notification.close()
    const url = target(notification.data ? notification.data.url : null, scope.location.origin)
    event.waitUntil?.(
      pages().then((open) => {
        const same = open.find((client) => client.url === url)
        if (same) return same.focus()
        // A phone has one floor page open: it goes to the call in it, instead of a second one over it.
        const floor = new URL(url).pathname.startsWith('/floor') ? open.find((client) => client.navigate && new URL(client.url).pathname.startsWith('/floor')) : undefined
        if (!floor?.navigate) return scope.clients.openWindow(url)
        return floor
          .focus()
          .then(() => floor.navigate!(url))
          .catch(() => scope.clients.openWindow(url))
      }),
    )
  })
  return undefined
}

/** Where the worker is served (its scope is the whole web: the route sends `Service-Worker-Allowed: /`). */
export const PUSH_WORKER_PATH = '/push-sw.js'

/** The worker's source as the route sends it: the one function, run on the worker's own global scope. */
export const PUSH_WORKER_SOURCE = `'use strict';\n(${pushWorker.toString()})(self);\n`
/** The same with the floor's one page. */
export const KEEPING_WORKER_SOURCE = `'use strict';\n(${pushWorker.toString()})(self, true);\n`
