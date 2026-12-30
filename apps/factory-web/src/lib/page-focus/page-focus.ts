import { useEffect } from 'react'
import { usePathname } from 'next/navigation'

/**
 * The focus stays on the page. A button that was pressed by a key is often switched off while its answer is awaited, drawn anew with its list, or gone: the
 * browser then leaves the focus nowhere, no ring is seen, nothing is read aloud and the next Enter does nothing. The same after a window whose button was
 * drawn anew behind it. (In a window: lib/i18n/focus-stays.)
 *
 * It goes back to the same part where that is sure: itself, once it can be pressed again; or the only one of the page that says the same in the same line, card or place, before and now,
 * and newly drawn ("Add a customer" that became the field "Add a customer" too). When it is gone and new fields came with the press ("Edit"), to the
 * nearest of them. In every other case nowhere, never to another button: the next Enter must not act on something else. Tab goes on from the same place (the
 * browser remembers it). Only after a key: who works with the mouse or a finger sees no difference. Where the person or the page put the focus, it stays.
 * Who has turned the wheel or pressed another key since then is not taken back.
 */
const PARTS = 'button, a[href], input, select, textarea, summary, [tabindex]'
const FIELDS = 'input:not([type="checkbox"], [type="radio"], [type="hidden"], [type="file"], [type="button"], [type="submit"]), select, textarea'
/** What lies over the page keeps its own focus; what was pressed on the page before is remembered until it is gone. */
const OVER = '[role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"]'
const OPEN = '[aria-modal="true"], [role="menu"], [role="listbox"]'
/** The browser lets go of a part that is switched off, and a window gives the focus back, a moment after the change. */
const A_MOMENT = 60
/** A field that comes later than this did not come from the press. */
const FIELD_MS = 1_500
/** After this long without a key the person's eyes are elsewhere: the page does not move any more. */
const FORGET_MS = 30_000

export interface Pressed {
  readonly part: HTMLElement
  /** What it said, and what it stood in, when it was pressed: once it is taken out it stands in nothing. */
  readonly name: string
  readonly place: string
  /** No other part of the page said the same when it was pressed. */
  readonly only: boolean
  /** What stood on the page then: one of these is never the same part drawn anew. */
  readonly there: ReadonlySet<Element>
  /** What it stood in, from near to far, up to the page. */
  readonly around: readonly HTMLElement[]
}

const flat = (text: string | null | undefined): string => (text ?? '').replace(/\s+/g, ' ').trim()
const nameOf = (part: Element): string => flat(part.getAttribute('aria-label') ?? (part as HTMLInputElement).labels?.[0]?.textContent ?? part.textContent)
/** One of many that look alike: a line, a card, a row. */
const ITEM = 'li, article, tr, .ag-row'
/**
 * What it stands in: "Approve" of the next card is not the "Approve" that was pressed. In a list with records: the record and the column. In a line, a card or
 * a row that is only counted: all it says, and all that the card around a line says. Anywhere else: all that the nearest box says that says more than the button, and the box around that one. Two
 * cards can have one heading, or begin alike, so nothing is cut short. A figure that has changed there means "not sure": the safe side.
 */
const placeOf = (part: Element): string => {
  const row = part.closest('.ag-row')?.getAttribute('row-id')
  // A list that only counts its rows (0, 1, 2) does not say which record it is.
  if (row && !/^\d+$/.test(row)) return `${row}|${part.closest('.ag-cell')?.getAttribute('col-id') ?? ''}`
  const own = flat(part.textContent)
  // A line in a card: the line and the card. A line that says only the button says nothing.
  const items: string[] = []
  for (let item = part.closest(ITEM); item; item = item.parentElement?.closest(ITEM) ?? null) items.push(flat(item.textContent))
  if (items.some((words) => words !== own)) return items.join('|')
  let box = part.parentElement
  while (box?.parentElement && flat(box.textContent) === own) box = box.parentElement
  return `${flat(box?.textContent)}|${flat(box?.parentElement?.textContent)}`
}
const takesIt = (part: HTMLElement): boolean =>
  part.tabIndex >= 0 && !part.matches(':disabled') && !part.closest('[inert], [hidden]') && part.getClientRects().length > 0
const sameIn = (page: HTMLElement, part: HTMLElement, name: string, place: string): HTMLElement[] => {
  if (name === '') return []
  return Array.from(page.querySelectorAll<HTMLElement>(PARTS)).filter((one) => (one.tagName === part.tagName || one.matches(FIELDS)) && nameOf(one) === name && placeOf(one) === place)
}

export function pressedNow(part: HTMLElement, page: HTMLElement): Pressed {
  const around: HTMLElement[] = []
  for (let up = part.parentElement; up && up !== page; up = up.parentElement) around.push(up)
  const [name, place] = [nameOf(part), placeOf(part)]
  return { part, name, place, only: sameIn(page, part, name, place).length === 1, there: new Set(page.querySelectorAll(PARTS)), around }
}

/** The part that was pressed, drawn anew. */
export const isAnew = ({ part, name, place, only, there }: Pressed, now: HTMLElement): boolean =>
  !part.isConnected && only && !there.has(now) && now.tagName === part.tagName && nameOf(now) === name && placeOf(now) === place

/** Where the focus goes now that it is nowhere; null: it waits, or stays nowhere. `soon`: the press was a moment ago. */
export function focusBack({ part, name, place, only, there, around }: Pressed, page: HTMLElement, soon: boolean): HTMLElement | null {
  if (part.isConnected) return takesIt(part) ? part : null
  const same = only ? sameIn(page, part, name, place) : []
  if (same.length === 1) return !there.has(same[0]!) && takesIt(same[0]!) ? same[0]! : null
  if (!soon || same.length > 1) return null
  for (const near of [...around.filter((one) => one.isConnected), page]) {
    const field = Array.from(near.querySelectorAll<HTMLElement>(FIELDS)).find((one) => !there.has(one) && takesIt(one))
    if (field) return field
  }
  return null
}

export function usePageFocusStays(): void {
  const pathname = usePathname()
  // Another page: nothing of the page before is waited for.
  useEffect(() => {
    let pressed: Pressed | null = null
    let at = 0
    let lastKey = 0
    let later: ReturnType<typeof setTimeout> | undefined
    // A key that is still down would press what gets the focus.
    let keyDown = false
    const page = () => document.querySelector('main') ?? document.body
    const nowhere = () => !document.activeElement || document.activeElement === document.body
    const forget = () => void (pressed = null)
    const look = () => {
      later = undefined
      if (!pressed || keyDown || !nowhere() || document.querySelector(OPEN)) return
      if (Date.now() - lastKey > FORGET_MS) return forget()
      focusBack(pressed, page(), Date.now() - at < FIELD_MS)?.focus()
    }
    const lookSoon = () => {
      if (pressed && later === undefined && nowhere()) later = setTimeout(look, A_MOMENT)
    }
    const down = (event: KeyboardEvent) => {
      keyDown = true
      const part = document.activeElement as HTMLElement | null
      lastKey = Date.now()
      if (!part || part === document.body) {
        // The key that pressed it may still be down.
        if (!event.repeat) forget()
        return
      }
      if (part.closest(OVER)) return
      if (event.key !== 'Enter' && event.key !== ' ') return forget()
      if (pressed?.part === part && event.repeat) return
      pressed = pressedNow(part, page())
      at = Date.now()
    }
    const up = () => {
      keyDown = false
      lookSoon()
    }
    const moved = (event: FocusEvent) => {
      const part = event.target as HTMLElement
      if (!pressed || part === pressed.part || part.closest?.(OVER)) return
      // A window gave the focus back to the same button, drawn anew; the list may draw it once more a moment later.
      if (isAnew(pressed, part)) pressed = pressedNow(part, page())
      else forget()
    }
    const wheel = () => {
      if (nowhere()) forget()
    }
    const watch = new MutationObserver(lookSoon)
    watch.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['disabled'] })
    document.addEventListener('keydown', down, true)
    document.addEventListener('keyup', up, true)
    document.addEventListener('focusin', moved)
    document.addEventListener('pointerdown', forget, true)
    document.addEventListener('wheel', wheel, { capture: true, passive: true })
    window.addEventListener('blur', up)
    return () => {
      watch.disconnect()
      clearTimeout(later)
      document.removeEventListener('keydown', down, true)
      document.removeEventListener('keyup', up, true)
      document.removeEventListener('focusin', moved)
      document.removeEventListener('pointerdown', forget, true)
      document.removeEventListener('wheel', wheel, true)
      window.removeEventListener('blur', up)
    }
  }, [pathname])
}
