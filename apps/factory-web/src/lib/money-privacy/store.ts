/**
 * N18 — the eye's ONE state for the page: amounts hidden or shown, kept per person AND per device (the browser's localStorage
 * under the person's own key, as the portal's dismissed notices `fw-portal-notices:<userId>`), so another person on the same
 * device starts with their own choice — shown by default. It is drawn on `<html data-fw-money="hidden">` (the screen mask and
 * the CSS read it), and every other tab and window page of the same person follows at once (the `storage` event → `sync`).
 * The eye is NOT a right: it hides what the person may see, for privacy (someone looking over the shoulder).
 * Plain module, as lib/theme/theme-store.ts: the storage and `<html>` come in as functions, so the rules run in a Node test.
 */

/** The attribute on `<html>` while the amounts are hidden (its value `hidden`). */
export const MONEY_ATTRIBUTE = 'data-fw-money'

/** The person's own key on this device. */
export const moneyKey = (person: string): string => `fw-money:${person}`

const HIDDEN = 'hidden'

export interface MoneyPrivacyIo {
  /** The saved value of a key, or null. */
  read(key: string): string | null
  /** Saves a value (null: removes the key — shown is the default). */
  write(key: string, value: string | null): void
  /** Draws the state (`data-fw-money` on `<html>`). */
  apply(hidden: boolean): void
}

export interface MoneyPrivacyStore {
  /** Whether the amounts are hidden now. */
  get(): boolean
  /** The signed-in person whose choice is read and kept here; null: nobody (shown, nothing drawn). */
  bind(person: string | null): void
  set(hidden: boolean): void
  toggle(): void
  /** Another tab or window changed a key (the `storage` event's key; null: the storage was cleared): re-read the person's. */
  sync(key: string | null): void
  /** Calls `listener` after every change; returns the unsubscribe. */
  subscribe(listener: () => void): () => void
}

export function createMoneyPrivacyStore(io: MoneyPrivacyIo): MoneyPrivacyStore {
  let person: string | null = null
  let hidden = false
  const listeners = new Set<() => void>()
  const saved = (who: string | null): boolean => who !== null && io.read(moneyKey(who)) === HIDDEN
  const show = (next: boolean) => {
    const changed = next !== hidden
    hidden = next
    io.apply(next)
    if (changed) for (const listener of [...listeners]) listener()
  }
  const set = (next: boolean) => {
    if (person === null) return
    io.write(moneyKey(person), next ? HIDDEN : null)
    show(next)
  }
  return {
    get: () => hidden,
    bind(next) {
      person = next
      show(saved(next))
    },
    set,
    toggle: () => set(!hidden),
    sync(key) {
      if (person !== null && (key === null || key === moneyKey(person))) show(saved(person))
    },
    subscribe(listener) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
  }
}

/** Draws the state on an element (`<html>`): `data-fw-money="hidden"` while hidden, no attribute while shown. */
export function applyMoneyAttribute(root: Pick<Element, 'setAttribute' | 'removeAttribute'>, hidden: boolean): void {
  if (hidden) root.setAttribute(MONEY_ATTRIBUTE, HIDDEN)
  else root.removeAttribute(MONEY_ATTRIBUTE)
}
