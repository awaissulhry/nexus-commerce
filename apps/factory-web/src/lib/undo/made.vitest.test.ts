import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { COMING_WINDOW } from '../../areas/production/calls/alarm/leaving'
import { HURT_WINDOW } from '../../areas/production/calls/alarm/use-on-top'
import { openAgain } from './made'

/** The button of "your press arrived": what is typed is never lost by it, and the page "Someone is hurt" takes the message in never. */

/** A page: whether it asks before it is left; what was done to it. */
function page(asks: boolean) {
  const did: string[] = []
  const fake = {
    location: { href: 'https://factory.example/made-up', reload: () => did.push('reload') },
    open: (...given: string[]) => did.push(given.join(' ')),
    dispatchEvent: (event: Event) => {
      if (asks) event.preventDefault()
      return !asks
    },
  }
  return { fake: fake as unknown as Window, did }
}

describe('open the page again', () => {
  it('opens it in its place; beside it when something was typed since, or when the page asks before it is left', () => {
    for (const [made, asks, what] of [[false, false, 'reload'], [true, false, 'https://factory.example/made-up _blank noopener'], [false, true, 'https://factory.example/made-up _blank noopener']] as const) {
      const { fake, did } = page(asks)
      openAgain(made, fake)
      expect(did).toEqual([what])
    }
  })

  it('no message stands in "Someone is hurt" or "I am coming": there it would read as "they know"', () => {
    const windows = readFileSync(new URL('./windows.ts', import.meta.url), 'utf8')
    expect(windows).toContain(`.nds-modal[aria-modal="true"]:not(.${HURT_WINDOW}, .${COMING_WINDOW})`)
  })

  it('a page opened with a one-off link names the link: opened again it would say that the link is missing', () => {
    const place = readFileSync(new URL('./place.tsx', import.meta.url), 'utf8')
    expect(place).toMatch(/byLink\s*\? toast\(t\('arrivedByLink'\)/)
  })
})
