'use client'

import { useSyncExternalStore } from 'react'
import type { BrowserNetwork } from './network'

/** owr-b-86 (G528): the browser's network, from `navigator.onLine` and its `online` / `offline` events; a server render: online. */
export function useBrowserNetwork(): BrowserNetwork {
  return useSyncExternalStore(subscribe, browserNetwork, () => 'online')
}

function subscribe(onChange: () => void): () => void {
  window.addEventListener('online', onChange)
  window.addEventListener('offline', onChange)
  return () => {
    window.removeEventListener('online', onChange)
    window.removeEventListener('offline', onChange)
  }
}

const browserNetwork = (): BrowserNetwork => (navigator.onLine ? 'online' : 'offline')
