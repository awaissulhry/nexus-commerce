'use client'

import { useSyncExternalStore } from 'react'
import { applyMoneyAttribute, createMoneyPrivacyStore } from './store'

/** The page's one eye state (store.ts): this browser's localStorage, `<html>`'s attribute, and every control that shows it. */
export const moneyPrivacy = createMoneyPrivacyStore({
  read: (key) => {
    try {
      return window.localStorage.getItem(key)
    } catch {
      return null // storage refused (a private window): the default, shown
    }
  },
  write: (key, value) => {
    try {
      if (value === null) window.localStorage.removeItem(key)
      else window.localStorage.setItem(key, value)
    } catch {
      // storage refused: the choice holds for this page only
    }
  },
  apply: (hidden) => applyMoneyAttribute(document.documentElement, hidden),
})

const serverHidden = (): boolean => false

/**
 * N18: whether the amounts are hidden, and the switch — for the eye buttons and any part that must know. Every caller shares one
 * state. The server (and the page before the shell's MoneyMask read the person's choice) says shown.
 */
export function useMoneyHidden(): { readonly hidden: boolean; readonly toggle: () => void } {
  const hidden = useSyncExternalStore(moneyPrivacy.subscribe, moneyPrivacy.get, serverHidden)
  return { hidden, toggle: moneyPrivacy.toggle }
}
