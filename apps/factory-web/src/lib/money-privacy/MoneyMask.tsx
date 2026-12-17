'use client'

import { useLayoutEffect } from 'react'
import { startScreenMask } from './screen-mask'
import { moneyPrivacy } from './use-money-hidden'

/**
 * N18 — mounted ONCE in each shell (the office's, which also draws its window pages, and the portal's), only for a person who
 * gets the eye (eye.ts). It reads the person's choice on this device, draws it on `<html>`, runs the screen mask while the amounts
 * are hidden (before the page paints: a fetched amount never flashes), and follows another tab or window of the same person at
 * once (the `storage` event). Leaving the shell (signing out) shows the amounts again and puts every original back.
 */
export function MoneyMask({ person }: { person: string }) {
  useLayoutEffect(() => {
    moneyPrivacy.bind(person)
    let stop: (() => void) | null = null
    const follow = () => {
      const hidden = moneyPrivacy.get()
      if (hidden && stop === null) stop = startScreenMask(document.body)
      else if (!hidden && stop !== null) {
        stop()
        stop = null
      }
    }
    follow()
    const unsubscribe = moneyPrivacy.subscribe(follow)
    const onStorage = (event: StorageEvent) => moneyPrivacy.sync(event.key)
    window.addEventListener('storage', onStorage)
    return () => {
      window.removeEventListener('storage', onStorage)
      unsubscribe()
      stop?.()
      moneyPrivacy.bind(null)
    }
  }, [person])
  return null
}
