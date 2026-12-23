import type { Page } from '@playwright/test'

/**
 * THE HEAD OF THE FLOOR STAYS. The red Help stands in it, so no jump may move it off the screen: only the middle of the frame scrolls. The page
 * jumps here to every part of its middle, as a refusal, a field or a focus does it, and the head is measured after each jump.
 * It answers one sentence for each fault, none when the page is right; the page is left as it was.
 */
export const headFaults = (page: Page): Promise<string[]> =>
  page.evaluate(() => {
    const frame = document.querySelector<HTMLElement>('.nds-floor-frame[data-fill="true"]')
    const head = frame?.querySelector<HTMLElement>('.nds-floor-frame-header')
    const middle = frame?.querySelector<HTMLElement>('.nds-floor-frame-main')
    if (!frame || !head || !middle) return ['the page has no floor frame']
    const faults: string[] = []
    const root = document.scrollingElement ?? document.documentElement
    const before = middle.scrollTop
    if (root.scrollHeight > window.innerHeight + 1) faults.push(`the page itself is ${root.scrollHeight - window.innerHeight} px longer than the screen: only its middle may scroll`)
    let worst = 0
    let by = ''
    for (const part of middle.querySelectorAll<HTMLElement>('*')) {
      for (const block of ['center', 'end'] as const) {
        part.scrollIntoView({ block, behavior: 'instant' })
        const top = Math.round(head.getBoundingClientRect().top)
        if (Math.abs(top) <= Math.abs(worst)) continue
        worst = top
        by = `${part.tagName.toLowerCase()}.${[...part.classList].join('.')}`
      }
    }
    if (worst !== 0) faults.push(`the head moves by ${worst} px when the page jumps to ${by}`)
    root.scrollTop = 0
    frame.scrollTop = 0
    middle.scrollTop = before
    return faults
  })
