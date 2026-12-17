import { describe, expect, it, vi } from 'vitest'
import { applyMoneyAttribute, createMoneyPrivacyStore, MONEY_ATTRIBUTE, moneyKey, type MoneyPrivacyIo } from './store'

/**
 * N18 — the eye's state: per person AND per device (localStorage under the person's own key), shown by default, drawn on
 * `<html data-fw-money="hidden">`, followed at once by another tab or window of the same person (the `storage` event).
 */

/** One browser's localStorage, shared by the tabs made from it. */
function browser() {
  const storage = new Map<string, string>()
  const tab = () => {
    const io: MoneyPrivacyIo & { apply: ReturnType<typeof vi.fn<(hidden: boolean) => void>> } = {
      read: (key) => storage.get(key) ?? null,
      write: (key, value) => {
        if (value === null) storage.delete(key)
        else storage.set(key, value)
      },
      apply: vi.fn<(hidden: boolean) => void>(),
    }
    return { io, store: createMoneyPrivacyStore(io) }
  }
  return { storage, tab }
}

describe('N18 — the eye\'s state (store.ts)', () => {
  it('shown by default; hidden is kept under the person\'s own key, shown removes it', () => {
    const { storage, tab } = browser()
    const { io, store } = tab()
    store.bind('anna')
    expect(store.get()).toBe(false)
    expect(io.apply).toHaveBeenLastCalledWith(false)
    store.toggle()
    expect(store.get()).toBe(true)
    expect(storage.get(moneyKey('anna'))).toBe('hidden')
    expect(moneyKey('anna')).toBe('fw-money:anna')
    expect(io.apply).toHaveBeenLastCalledWith(true)
    store.set(false)
    expect(storage.has(moneyKey('anna'))).toBe(false)
    expect(io.apply).toHaveBeenLastCalledWith(false)
  })

  it('per person: two people on one device keep two states; the next person starts shown', () => {
    const { tab } = browser()
    const { store } = tab()
    store.bind('anna')
    store.set(true)
    store.bind('marco')
    expect(store.get()).toBe(false)
    store.bind('anna')
    expect(store.get()).toBe(true)
  })

  it('nobody signed in: shown, and a press keeps nothing', () => {
    const { storage, tab } = browser()
    const { store } = tab()
    store.toggle()
    expect(store.get()).toBe(false)
    expect(storage.size).toBe(0)
  })

  it('another tab of the same person follows at once (the storage event); another person\'s key or another key changes nothing', () => {
    const { tab } = browser()
    const first = tab()
    const second = tab()
    first.store.bind('anna')
    second.store.bind('anna')
    const heard = vi.fn()
    second.store.subscribe(heard)
    first.store.set(true)
    second.store.sync('fw-portal-notices:anna')
    second.store.sync(moneyKey('marco'))
    expect(second.store.get()).toBe(false)
    second.store.sync(moneyKey('anna'))
    expect(second.store.get()).toBe(true)
    expect(second.io.apply).toHaveBeenLastCalledWith(true)
    expect(heard).toHaveBeenCalledTimes(1)
    first.store.set(false)
    second.store.sync(null) // the storage was cleared or rewritten
    expect(second.store.get()).toBe(false)
  })

  it('every listener hears a change, once; leaving (bind null) shows the amounts again', () => {
    const { tab } = browser()
    const { io, store } = tab()
    store.bind('anna')
    const button = vi.fn()
    const mask = vi.fn()
    const stop = store.subscribe(button)
    store.subscribe(mask)
    store.set(true)
    store.set(true)
    expect([button.mock.calls.length, mask.mock.calls.length]).toEqual([1, 1])
    stop()
    store.bind(null)
    expect(store.get()).toBe(false)
    expect(io.apply).toHaveBeenLastCalledWith(false)
    expect([button.mock.calls.length, mask.mock.calls.length]).toEqual([1, 2])
  })

  it('drawn on <html>: data-fw-money="hidden" while hidden, no attribute while shown', () => {
    const attributes = new Map<string, string>()
    const html = { setAttribute: (name: string, value: string) => void attributes.set(name, value), removeAttribute: (name: string) => void attributes.delete(name) }
    applyMoneyAttribute(html, true)
    expect(MONEY_ATTRIBUTE).toBe('data-fw-money')
    expect(attributes.get('data-fw-money')).toBe('hidden')
    applyMoneyAttribute(html, false)
    expect(attributes.has('data-fw-money')).toBe(false)
  })
})
