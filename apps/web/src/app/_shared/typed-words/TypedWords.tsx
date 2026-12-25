'use client'

/**
 * Esc, or a press beside the window, never throws away what a person typed: once in the root layout, nothing to write in a window.
 *
 *   the first time    the window stays and says it in its last row, with the way that was tried: "Your words are not saved. Press Esc again
 *                     to close.", "Press beside it again …", "Pull it down again …" (a sheet on a phone)
 *   the second time   it closes
 *   any other key, or a press inside the window, takes the row away again
 *
 * X and "Cancel" close as ever: that press is meant. So does a window whose words are saved, or stand as they stood before. Esc that only
 * closes an open list, menu or calendar in the window is not counted. Left alone: search fields, the cells of a grid, and a window that
 * keeps its words or asks by itself: it says so with `data-keeps-words` on any element in it.
 * Not covered: the Back button of the browser.
 */
import { useEffect } from 'react'
import { isTopModal } from '@/design-system/components/Modal'
import { watchGridEscape } from '@/design-system/components/overlayDismiss'
import { writes } from '@/lib/auth/writes'
import { carries, isChanged, isQuestion, leftOut, lostKind, lostWords, type Field, type Kind, type Way } from './lostWords'
import s from './lostWords.module.css'

const TEXT = 'textarea, input:not([type]), input:is([type="text"], [type="email"], [type="url"], [type="tel"], [type="password"], [type="number"], [type^="date"], [type="time"], [type="datetime-local"], [type="month"])'
const RICH = '[contenteditable="true"], [contenteditable=""], [contenteditable="plaintext-only"]'
const CHOICE = 'select, input:is([type="checkbox"], [type="radio"], [type="file"], [type="color"]), [role="switch"], [role="checkbox"], [aria-haspopup="listbox"], [aria-haspopup="dialog"]'
const NOT_HERE = '[type="search"], [role="searchbox"], [role="search"] *, .ag-root-wrapper *'
const MAIN = '.nds-modal-f .nds-btn:is(.primary, .danger), .nds-drawer .nds-btn:is(.primary, .danger), button[type="submit"]'
/** From this pull on the handle of a phone sheet closes it (Modal). */
const PULL = 72

const valueOf = (el: Element): string => {
  if (el instanceof HTMLInputElement && (el.type === 'checkbox' || el.type === 'radio')) return String(el.checked)
  if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement) return el.value
  if (el.matches(RICH)) return el.innerHTML
  return el.getAttribute('aria-checked') ?? (el instanceof HTMLElement ? el.innerText : el.textContent ?? '')
}
/** The field that an event belongs to. */
function fieldOf(target: EventTarget | null): { el: Element; kind: Kind } | null {
  if (!(target instanceof Element)) return null
  const words = target.closest(`${TEXT}, ${RICH}`), el = words ?? target.closest(CHOICE)
  return el && !el.matches(NOT_HERE) ? { el, kind: words ? 'words' : 'choice' } : null
}
/** The window that Esc would close now: the modal on top, or an open side sheet that covers the page. */
function topWindow(): HTMLElement | null {
  const all = [...document.querySelectorAll<HTMLElement>('.nds-modal[role="dialog"], .nds-drawer[aria-modal="true"]')].filter((el) => (el.matches('.nds-modal') ? isTopModal(el) : el.getClientRects().length > 0))
  return all[all.length - 1] ?? null
}
const isHeld = (dialog: Element) => dialog.querySelector('.nds-modal-h .nds-modal-x[aria-disabled]') !== null
const keepsWords = (dialog: Element) => dialog.matches('[data-keeps-words]') || dialog.querySelector('[data-keeps-words]') !== null

export function TypedWords() {
  useEffect(() => {
    /** What stood in a field before the person changed it, and the fields that the person changed. */
    const first = new WeakMap<Element, string>(), byHand = new Map<Element, Kind>()
    let line: { dialog: HTMLElement; row: HTMLElement } | null = null, pressed: EventTarget | null = null, pull: { from: number; id: number } | null = null

    const clear = () => { line?.row.remove(); line = null }
    const fieldsOf = (dialog: Element | null): Array<Field & { el: Element }> => {
      const out: Array<Field & { el: Element }> = []
      for (const [el, kind] of [...byHand]) {
        if (!el.isConnected) byHand.delete(el)
        else if (!dialog || dialog.contains(el)) out.push({ el, kind, first: first.get(el) ?? '', now: valueOf(el) })
      }
      return out
    }
    const lost = (dialog: HTMLElement): Kind | null => (leftOut(window.location.pathname) || isHeld(dialog) || keepsWords(dialog) ? null : lostKind(fieldsOf(dialog), dialog.querySelector(MAIN) !== null))
    /** True: the window stays, and says why. False: it may close. */
    const stays = (dialog: HTMLElement | null, by: Way): boolean => {
      const asked = line !== null && line.dialog === dialog
      clear()
      const kind = dialog && !asked ? lost(dialog) : null
      if (!dialog || !kind) return false
      const row = document.createElement('p')
      row.className = s.line
      row.setAttribute('role', 'alert')
      row.textContent = lostWords(kind, by)
      dialog.append(row)
      line = { dialog, row }
      // The row takes its height from the body: the field with the focus stays in sight.
      if (document.activeElement && dialog.contains(document.activeElement)) document.activeElement.scrollIntoView({ block: 'nearest' })
      return true
    }

    const before = (event: Event) => { const field = fieldOf(event.target); if (field && !byHand.has(field.el)) first.set(field.el, valueOf(field.el)) }
    const changed = (event: Event) => { const field = fieldOf(event.target); if (field) byHand.set(field.el, field.kind) }
    const click = (event: Event) => {
      const field = fieldOf(event.target)
      if (field?.kind !== 'choice') return
      // Pressed on its label: the browser has turned the tick already when its click is told.
      if (!first.has(field.el)) first.set(field.el, field.el instanceof HTMLInputElement && field.el.type === 'checkbox' ? String(!field.el.checked) : valueOf(field.el))
      byHand.set(field.el, 'choice')
    }

    const grid = watchGridEscape(document)
    const key = (event: Event) => {
      if (!(event instanceof KeyboardEvent)) return
      if (event.key !== 'Escape') { if (!['Shift', 'Control', 'Alt', 'Meta'].includes(event.key)) clear(); return }
      // Taken already by an open list, menu or calendar, or by a cell of a grid.
      if (event.defaultPrevented || event.isComposing || grid.owns(event)) return
      if (stays(topWindow(), 'key')) event.preventDefault()
    }

    /** The window that a press on the dimmed page around it closes. */
    const around = (target: EventTarget | null): HTMLElement | null => {
      if (!(target instanceof HTMLElement)) return null
      const dialog = target.matches('.nds-backdrop') ? target.querySelector<HTMLElement>(':scope > .nds-modal') : target.matches('.nds-drawer-bd') ? document.querySelector<HTMLElement>('.nds-drawer[aria-modal="true"]') : null
      return dialog && dialog === topWindow() ? dialog : null
    }
    const down = (event: Event) => {
      before(event)
      pressed = event.target
      const grab = event instanceof PointerEvent && event.target instanceof Element && event.target.matches('.nds-modal-grab')
      pull = grab ? { from: event.clientY, id: event.pointerId } : null
      if (!grab && event.target instanceof Node && line?.dialog.contains(event.target)) clear()
    }
    const beside = (event: Event) => {
      const dialog = pressed === event.target ? around(event.target) : null
      if (dialog && stays(dialog, 'press')) { event.stopPropagation(); event.preventDefault() }
    }
    const up = (event: Event) => {
      const from = pull
      pull = null
      if (!from || !(event instanceof PointerEvent) || from.id !== event.pointerId || event.clientY - from.from < PULL || !(event.target instanceof Element)) return
      if (!stays(event.target.closest<HTMLElement>('.nds-modal'), 'pull')) return
      event.stopPropagation()
      event.target.dispatchEvent(new PointerEvent('pointercancel', { bubbles: true, pointerId: event.pointerId }))
    }

    // What a call carried is saved when the API took it: from then on these are the words that stood there before.
    const quiet = writes.listen(({ path, body }) => {
      if (!byHand.size || isQuestion(path)) return null
      const sent = fieldsOf(null).filter((field) => isChanged(field) && carries(body, field))
      return sent.length ? () => {
        for (const { el, now } of sent) {
          if (valueOf(el) !== now) { first.set(el, now); continue }
          // Nothing of it is by hand any more: the window may write its saved value in its own way ("33,50" becomes "33.50").
          byHand.delete(el); first.delete(el)
          if (document.activeElement === el) first.set(el, now)
        }
      } : null
    })

    const listen: Array<[EventTarget, string, (event: Event) => void, boolean]> = [
      [document, 'focusin', before, true], [document, 'beforeinput', before, true], [document, 'input', changed, true], [document, 'change', changed, true], [document, 'click', click, true],
      // On the way up: after everything inside the window had the key (React hears a window at the body), before the window itself (it listens
      // at the document). So the order in which they came does not count: a window can be open before this is there.
      [document.documentElement, 'keydown', key, false],
      // Before everything else: the press must not reach the window.
      [window, 'pointerdown', down, true], [window, 'pointerup', up, true], [window, 'click', beside, true],
    ]
    for (const [at, name, work, capture] of listen) at.addEventListener(name, work, capture)
    return () => { clear(); quiet(); grid.stop(); for (const [at, name, work, capture] of listen) at.removeEventListener(name, work, capture) }
  }, [])
  return null
}
