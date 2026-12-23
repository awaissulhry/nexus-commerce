import { mineOf, shownCalls, type Cards, type SentAnswers } from '../calls/model'
import type { CallForMe } from '../calls/api'

/**
 * Which calls stand INSIDE an open window (./CallsHere.tsx). An open window covers the page, and everything under it is still: a call
 * drawn on the page alone would be a blur behind the window, also when a person is hurt.
 *
 *   a person hurt        always, until it is over
 *   any other call       while nobody of this phone has answered it; and one that stood in this window stays there after the answer, so
 *                        that the person reads "They read: you are coming"
 *   answered before      not again: the person opened the window knowing it
 *
 * A person hurt stands first.
 */
export function callsOver(calls: readonly CallForMe[], sent: SentAnswers, cards: Cards, stood: ReadonlySet<string>): readonly CallForMe[] {
  const over = shownCalls(calls, sent, cards).filter((call) => call.hurt || stood.has(call.id) || (!call.closed && !mineOf(call, sent[call.id]).comes))
  return [...over.filter((call) => call.hurt), ...over.filter((call) => !call.hurt)]
}

/** The window on top of the page now: the last one opened, that the ones under it do not cover. Null: none is open. */
export function topWindow(page: Pick<Document, 'querySelectorAll'>): HTMLElement | null {
  const open = [...page.querySelectorAll<HTMLElement>('[role="dialog"][aria-modal="true"], [role="alertdialog"][aria-modal="true"]')].filter((one) => one.closest('[inert]') === null)
  return open.at(-1) ?? null
}

/**
 * Tells the window on top now, and at every change. A window is a child of the page's body: one opened, one closed. That it lies under another
 * one, or is on top again because the upper one closed by itself, is said by `inert`, sometimes a moment after the upper one is gone.
 */
export function watchTopWindow(page: Document, onTop: (top: HTMLElement | null) => void, Observer: typeof MutationObserver = MutationObserver): () => void {
  const look = () => onTop(topWindow(page))
  look()
  const windows = new Observer(look)
  windows.observe(page.body, { childList: true })
  const still = new Observer(look)
  still.observe(page.body, { attributes: true, attributeFilter: ['inert'], subtree: true })
  return () => {
    windows.disconnect()
    still.disconnect()
  }
}

/** Does this window ask for a PIN? Its keys need the height of a phone. */
export const asksPin = (window: Pick<Element, 'querySelector'> | null): boolean => window !== null && window.querySelector('.nds-floor-pin') !== null
/** Tells it, and at every change: a window may ask for the PIN one step later. */
export function watchPin(window: HTMLElement, onPin: (asks: boolean) => void, Observer: typeof MutationObserver = MutationObserver): () => void {
  const look = () => onPin(asksPin(window))
  look()
  const inside = new Observer(look)
  inside.observe(window, { childList: true, subtree: true })
  return () => inside.disconnect()
}

/** Somebody writes there now, in a field or on a PIN pad (it takes the keys of a keyboard too): the focus stays with them, so nothing is lost. */
export const isWriting = (element: Pick<Element, 'matches' | 'closest'> | null): boolean =>
  element !== null && (element.closest('.nds-floor-pin') !== null || element.matches('input:not([type="checkbox"], [type="radio"], [type="button"]), textarea, select, [contenteditable="true"]'))
