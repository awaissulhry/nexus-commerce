import type { Page } from '@playwright/test'

/**
 * THE HEAD OF THE FLOOR STAYS. The red Help stands in it, so no jump may move it off the screen: only the middle of the frame scrolls. The page
 * jumps here to every part of its middle, as a refusal, a field or a focus does it, and the head is measured after each jump.
 * Help itself is measured too: there, whole and red. It answers one sentence for each fault, none when the page is right; the page is left as it was.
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
    // The same red button on every page, whole on the screen (filled while somebody is hurt).
    const help = head.querySelector<HTMLElement>('.fw-fhead-help, .nds-floor-help, .nds-floor-btn.danger')
    if (!help) faults.push('no Help stands in the head')
    else {
      const red = document.createElement('i')
      red.style.color = 'var(--nds-danger-strong)'
      head.append(red)
      const wanted = getComputedStyle(red).color
      red.remove()
      const its = getComputedStyle(help)
      if (its.borderTopColor !== wanted) faults.push(`Help is not red: its line is ${its.borderTopColor}, not ${wanted}`)
      const at = help.getBoundingClientRect()
      if (at.left < -1 || at.right > window.innerWidth + 1 || at.top < -1 || at.bottom > window.innerHeight + 1) faults.push('Help is not whole on the screen')
    }
    return faults
  })
