import type { Page } from '@playwright/test'

/**
 * WHAT A PHONE REALLY SHOWS. A click of the browser test scrolls until its button is free, so a test that clicks never notices that a
 * person sees no button. This measures instead, on the page as it stands:
 *   - the page is not wider than the screen;
 *   - no button of a bar that stays on the screen (the top bar, the bottom menu, a bar with the next step) is outside the screen;
 *   - no such button lies under something else (a "Next" behind the bottom menu);
 *   - the icon of an open window stands in the window's own head (it lay in the middle of the screen, over the window's buttons).
 * It answers one sentence for each fault, none when the page is right.
 */
export const phoneFaults = (page: Page): Promise<string[]> =>
  page.evaluate(async () => {
    // A window that is still coming in lies over the page before it is seen: what moves comes to rest first.
    await Promise.all(document.getAnimations().map((one) => (one.effect?.getComputedTiming().endTime === Infinity ? null : one.finished.catch(() => null))))
    const width = window.innerWidth
    const height = window.innerHeight
    const faults: string[] = []
    const box = (element: Element) => element.getBoundingClientRect()
    const where = (rect: DOMRect) => `${Math.round(rect.left)}–${Math.round(rect.right)} across, ${Math.round(rect.top)}–${Math.round(rect.bottom)} down`
    const nameOf = (element: Element) => (element.getAttribute('aria-label') ?? element.textContent ?? '').replace(/\s+/g, ' ').trim().slice(0, 40) || element.tagName.toLowerCase()
    const seen = (element: Element) => {
      const rect = box(element)
      return rect.width > 1 && rect.height > 1 && element.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })
    }
    /** The bar that stays on the screen and holds this control; null: it scrolls, with the page or in a part of its own. */
    const barOf = (control: Element): Element | null => {
      for (let node: Element | null = control; node && node !== document.body; node = node.parentElement) {
        const style = getComputedStyle(node)
        const scrolls = /auto|scroll/.test(`${style.overflowX} ${style.overflowY}`) && (node.scrollWidth > node.clientWidth + 1 || node.scrollHeight > node.clientHeight + 1)
        if (node !== control && scrolls) return null
        if (style.position === 'fixed' || style.position === 'sticky' || node.matches('.fw-ptop')) return node
      }
      return null
    }
    const windows = [...document.querySelectorAll('[role="dialog"]')].filter(seen)
    const top = windows.at(-1) ?? null

    if (document.documentElement.scrollWidth > width + 1) faults.push(`the page is ${document.documentElement.scrollWidth} wide on a screen of ${width}`)
    for (const control of document.querySelectorAll('a[href], button, input, select, textarea, [role="button"], [role="tab"]')) {
      if (!seen(control) || (top && !top.contains(control)) || !barOf(control)) continue
      const rect = box(control)
      const middle = { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 }
      if (middle.y < 0 || middle.y > height) continue // above or under what the screen shows now
      if (rect.left < -1 || rect.right > width + 1) {
        faults.push(`"${nameOf(control)}" is outside the screen of ${width} (${where(rect)})`)
        continue
      }
      const hit = document.elementFromPoint(middle.x, middle.y)
      if (hit && !control.contains(hit) && !hit.contains(control) && !hit.closest('label')?.contains(control)) faults.push(`"${nameOf(control)}" (${where(rect)}) lies under "${nameOf(hit)}"`)
    }
    for (const icon of top?.querySelectorAll('.fw-wtile') ?? []) {
      const head = icon.closest('.nds-modal-h')
      if (!head || !seen(icon)) continue
      const [mine, its] = [box(icon), box(head)]
      if (mine.top < its.top - 1 || mine.bottom > its.bottom + 1 || mine.left < its.left - 1 || mine.right > its.right + 1) faults.push(`the icon of the window "${nameOf(head)}" is not in its head (${where(mine)})`)
    }
    return [...new Set(faults)]
  })
