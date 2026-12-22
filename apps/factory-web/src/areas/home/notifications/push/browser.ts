import { currentSubscription as currentOf, subscribe as subscribeTo, unsubscribe as unsubscribeFrom, type BrowserSubscription } from '../../../../lib/push/browser'

/**
 * The office's push in this browser (B-W2b-388): lib/push/browser.ts for the whole web, and the id of this browser's device among mine,
 * kept in this browser (a per-person convenience: lost, the next Turn on finds the device again by its subscription, which the API
 * answers as the same device).
 */

const DEVICE_KEY = 'factory_push_device'

export const currentSubscription = (): Promise<PushSubscription | null> => currentOf('/')
export const subscribe = (publicKey: string): Promise<BrowserSubscription> => subscribeTo(publicKey, '/')
export const unsubscribe = (): Promise<void> => unsubscribeFrom('/')

export function storedDevice(): string | null {
  try {
    return window.localStorage.getItem(DEVICE_KEY)
  } catch {
    return null
  }
}

export function storeDevice(deviceId: string | null): void {
  try {
    if (deviceId) window.localStorage.setItem(DEVICE_KEY, deviceId)
    else window.localStorage.removeItem(DEVICE_KEY)
  } catch {
    // A private window keeps nothing: the next Turn on finds the device again.
  }
}
