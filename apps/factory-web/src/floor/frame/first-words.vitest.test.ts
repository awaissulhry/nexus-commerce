import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { readsFirst } from './keep-place'

/** A call for help comes above an open window on a small phone: what the window says before a press ("It cannot be taken back") stays in sight. */
const here = readFileSync(new URL('./CallsHere.tsx', import.meta.url), 'utf8')
const css = readFileSync(new URL('./calls-over.css', import.meta.url), 'utf8')

describe('what a window says first', () => {
  const inside = (words: boolean, scrollTop = 0, pin = false) =>
    ({ scrollTop, querySelector: (what: string) => (what === '.nds-floor-pin' ? (pin ? {} : null) : what === ':scope > :first-child > p:first-child:not(.fw-floor-muted)' && words ? {} : null) }) as unknown as HTMLElement
  it('is not scrolled away; somebody further down, a list to pick from and the keys of a PIN keep their place as before', () => {
    expect([readsFirst(inside(true)), readsFirst(inside(true, 40)), readsFirst(inside(false)), readsFirst(inside(true, 0, true))]).toEqual([true, false, false, false])
    expect(readFileSync(new URL('./keep-place.ts', import.meta.url), 'utf8')).toContain('canScroll: readsFirst(inside) ? 0 :')
  })
  it('a window that opens under a call begins at its first word and is ready at once; one that comes back from under another, or whose inside moved, takes no press for a moment', () => {
    expect(here).toMatch(/const isNew = opened\.current !== host\s+const isBack = isNew && STOOD\.has\(host\)\s+useLayoutEffect\(\(\) => \{\s+if \(isNew \? isBack && shows : Math\.abs\(putBack\(host, stood\)\) > 4\) restInside\(\)\s+opened\.current = host\s+STOOD\.add\(host\)/)
  })
  it('on a low screen a call is one line in every window until it is tapped, never the card of a person who is hurt', () => {
    expect(here).toContain('if (inWindow && (pin || (low && !shown.some((call) => call.hurt)))) {')
    // Opened by a tap in one window, it is a line again in the next one.
    expect(here).toContain('if (tappedIn && (tappedIn !== host || !(pin || low))) setTappedIn(null)')
    expect(here).toContain('const tapped = tappedIn !== null && tappedIn === host')
    // The same height as where the keys of a PIN get lower.
    expect(here).toContain("const LOW_SCREEN = '(max-height: 660px)'")
    expect(css).toContain('@media (max-height: 660px)')
  })
  it('the window about the label without fibres says it as its first words', () => {
    const fibres = readFileSync(new URL('../without-fibres/WithoutFibresFloor.tsx', import.meta.url), 'utf8')
    expect(fibres).toMatch(/className="fw-floor-dialog-body">\s*<p className="fw-floor-dialog-line">\{t\('forAll'\)\}<\/p>/)
  })
})
