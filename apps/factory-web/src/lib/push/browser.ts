import { fromBase64Url } from '@nexus/factory-domain/notifications/preferences/push'
import { PUSH_WORKER_PATH } from '../../sw/push'

/**
 * The browser's half of push, for the office (its notices, B-W2b-388) and for a person's own floor phone (the alarm of a call for
 * help): the web's one service worker (src/sw/push.ts at `/push-sw.js`), registered for a scope (`/` the office, `/floor` the
 * floor), the person's permission, and this browser's push subscription there. Every call is the browser's own; nothing here talks
 * to the API. What this browser can do at all: browserPush.
 */

export type PushScope = '/' | '/floor'

/** What this browser can do about push. */
export type BrowserPush =
  /** Service workers and the Push API are there, on a secure page. */
  | 'ready'
  /** An iPhone or iPad browser tab: push only reaches the app added to the home screen (iOS 16.4 or later). */
  | 'ios-install'
  /** Not over https (or localhost): no service worker. */
  | 'insecure'
  /** This browser has no Push API. */
  | 'unsupported'

export interface BrowserFacts {
  readonly secure: boolean
  readonly serviceWorker: boolean
  readonly pushManager: boolean
  readonly notification: boolean
  /** An iPhone, iPod or iPad (an iPad says "Macintosh" with touch). */
  readonly ios: boolean
  /** Running as the app added to the home screen (display-mode: standalone). */
  readonly standalone: boolean
}

export function browserPush(facts: BrowserFacts): BrowserPush {
  if (!facts.secure) return 'insecure'
  if (facts.serviceWorker && facts.pushManager && facts.notification) return 'ready'
  if (facts.ios && !facts.standalone) return 'ios-install'
  return 'unsupported'
}

/** The facts of the browser the page runs in (all false on the server). */
export function browserFacts(): BrowserFacts {
  if (typeof window === 'undefined') return { secure: false, serviceWorker: false, pushManager: false, notification: false, ios: false, standalone: false }
  const agent = window.navigator.userAgent
  const ios = /iPhone|iPad|iPod/.test(agent) || (/Macintosh/.test(agent) && window.navigator.maxTouchPoints > 1)
  return {
    secure: window.isSecureContext,
    serviceWorker: 'serviceWorker' in window.navigator,
    pushManager: 'PushManager' in window,
    notification: 'Notification' in window,
    ios,
    standalone: ['standalone', 'fullscreen'].some((mode) => window.matchMedia?.(`(display-mode: ${mode})`).matches === true) || (window.navigator as { standalone?: boolean }).standalone === true,
  }
}

export interface BrowserSubscription {
  readonly endpoint: string
  readonly keys: { readonly p256dh: string; readonly auth: string }
}

/** The worker of this scope, installed and running. */
export async function registration(scope: PushScope): Promise<ServiceWorkerRegistration> {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) throw new Error('push-browser')
  const found = await navigator.serviceWorker.register(PUSH_WORKER_PATH, { scope })
  // Not `navigator.serviceWorker.ready`: that is the worker of THIS page's address, which may be another scope's.
  if (!found.active) {
    const coming = found.installing ?? found.waiting
    await new Promise<void>((done, failed) => {
      if (!coming || found.active) return done()
      const look = () => (coming.state === 'activated' ? done() : coming.state === 'redundant' ? failed(new Error('push-browser')) : undefined)
      coming.addEventListener('statechange', look)
      look()
    })
  }
  return found
}

const plainOf = (subscription: PushSubscription): BrowserSubscription => {
  const json = subscription.toJSON()
  if (!json.endpoint || !json.keys?.p256dh || !json.keys.auth) throw new Error('push-browser')
  return { endpoint: json.endpoint, keys: { p256dh: json.keys.p256dh, auth: json.keys.auth } }
}

const existing = async (scope: PushScope): Promise<PushSubscription | null> => {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return null
  const all = await navigator.serviceWorker.getRegistrations()
  const own = all.find((one) => new URL(one.scope).pathname === scope)
  return own ? own.pushManager.getSubscription() : null
}

/** This browser's push subscription, or null (none yet, or no worker). */
export const currentSubscription = (scope: PushScope): Promise<PushSubscription | null> => existing(scope)

const sameKey = (subscription: PushSubscription, key: Uint8Array): boolean => {
  const own = subscription.options?.applicationServerKey
  if (!own) return true
  const bytes = new Uint8Array(own)
  return bytes.length === key.length && bytes.every((byte, index) => byte === key[index])
}

/**
 * Subscribes this browser with the server's key; the permission is there already or is asked now (`ask`: only after a touch). Refused:
 * Error('push-denied'); not asked and not given: Error('push-ask'). A subscription made with an older key of the server is replaced.
 */
export async function subscribe(publicKey: string, scope: PushScope, ask = true): Promise<BrowserSubscription> {
  if (typeof Notification === 'undefined') throw new Error('push-browser')
  const permission = ask ? await Notification.requestPermission() : Notification.permission
  if (permission !== 'granted') throw new Error(ask || permission === 'denied' ? 'push-denied' : 'push-ask')
  const key = fromBase64Url(publicKey)
  if (!key) throw new Error('push-browser')
  const worker = await registration(scope)
  const before = await worker.pushManager.getSubscription()
  if (before && sameKey(before, key)) return plainOf(before)
  await before?.unsubscribe()
  return plainOf(await worker.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key as BufferSource }))
}

/** Stops this browser's subscription there (after the API turned it off). */
export async function unsubscribe(scope: PushScope): Promise<void> {
  const subscription = await existing(scope)
  if (subscription) await subscription.unsubscribe()
}

/** Tells `seen` when this browser shows a push of this line while the page is open. The returned function stops it. */
export function onPushShown(tag: string, seen: () => void): () => void {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return () => undefined
  const hear = (event: MessageEvent) => {
    const said = event.data as { readonly type?: unknown; readonly tag?: unknown } | null
    if (said?.type === 'push-shown' && said.tag === tag) seen()
  }
  navigator.serviceWorker.addEventListener('message', hear)
  return () => navigator.serviceWorker.removeEventListener('message', hear)
}
