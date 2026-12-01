import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { atFeedEnd, keptAtEnd, OPEN_HOLD, type FeedHold } from './chat/view/Conversation'

/**
 * owr-s5-27 — the floor's last look8 points: the chat's rare open above its end, and the px of S5's rules (look/S5.md rows named per
 * block, "re-shot 12-01 on 882935224b"). Written, run at the end (Owner rule "checks only at the end"). Made-up codes only.
 */

const src = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8')
/** A rule's body as written in a sheet (the text between `selector {` and its `}`). */
const ruleOf = (css: string, selector: string): string => {
  const at = css.indexOf(`${selector} {`)
  expect(at, selector).toBeGreaterThan(-1)
  return css.slice(at + selector.length + 2, css.indexOf('}', at))
}

describe('step 1 — a basket chat HOLDS its end: once in six phone opens J2 stood 324 px above it (S5-3 (9b))', () => {
  const feedOf = (scrollTop: number, scrollHeight: number, clientHeight: number) => ({ scrollTop, scrollHeight, clientHeight })
  const held = (top: number): FeedHold => ({ held: true, top })
  const letGo = (top: number): FeedHold => ({ held: false, top })

  it('a feed opens holding its end', () => {
    expect(OPEN_HOLD).toEqual({ held: true, top: 0 })
    // a feed shorter than its room (the reading line, a short chat) stands at its end and keeps holding it
    expect(keptAtEnd(feedOf(0, 300, 400), OPEN_HOLD)).toEqual({ held: true, top: 0 })
  })

  it('the race of look8: the feed\'s own jump read AFTER two more pictures grew the feed — still held, put at its end again', () => {
    // the jump to the end: scrollTop 380 of a 780 feed, 400 high → at its end, held
    const atJump = keptAtEnd(feedOf(380, 780, 400), OPEN_HOLD)
    expect(atJump).toEqual(held(380))
    // two pictures sized (before their load) grew the feed by 324 under the view; the jump's scroll event reads it now
    const grown = feedOf(380, 1104, 400)
    // owr-s5-26's rule read this place as "the person left the end" (724 from the end > 402) and kept it there
    expect(atFeedEnd(grown.scrollHeight - grown.scrollTop, grown.clientHeight)).toBe(false)
    // the hold: the feed did not move UP, so nobody let go — it goes to its end again
    expect(keptAtEnd(grown, atJump)).toEqual(held(1104))
    expect(grown.scrollTop).toBe(1104)
  })

  it('the room changes under a held feed (the phone\'s sheet settling): it goes to its end again', () => {
    const smaller = feedOf(380, 780, 300)
    expect(keptAtEnd(smaller, held(380))).toEqual(held(780))
    expect(smaller.scrollTop).toBe(780)
  })

  it('the browser keeps a part in place (it moves the view DOWN when a picture above grows): never lets go', () => {
    const anchored = feedOf(500, 1000, 400)
    expect(keptAtEnd(anchored, held(380))).toEqual(held(1000))
    expect(anchored.scrollTop).toBe(1000)
  })

  it('the person scrolls up: let go — a picture, a row or the room that changes after that never pulls the feed back', () => {
    const up = feedOf(200, 780, 400)
    const after = keptAtEnd(up, held(380))
    expect(after).toEqual(letGo(200))
    expect(up.scrollTop).toBe(200)
    const pictureLoaded = feedOf(200, 1100, 400)
    expect(keptAtEnd(pictureLoaded, after)).toEqual(letGo(200))
    expect(pictureLoaded.scrollTop).toBe(200)
    // a page of older messages read above moves the view down by what came: still let go
    const older = feedOf(900, 1800, 400)
    expect(keptAtEnd(older, letGo(200))).toEqual(letGo(900))
    expect(older.scrollTop).toBe(900)
  })

  it('a jump to a message (scrollIntoView, up) heard first by a picture\'s load: let go, the message stays in view', () => {
    const jumped = feedOf(300, 1100, 400)
    expect(keptAtEnd(jumped, held(700))).toEqual(letGo(300))
    expect(jumped.scrollTop).toBe(300)
  })

  it('a slow drag within 2 px of the end is at the end: held, and never pulled back', () => {
    const drag = feedOf(378.5, 780, 400)
    expect(keptAtEnd(drag, held(380))).toEqual(held(378.5))
    expect(drag.scrollTop).toBe(378.5)
    // the next move leaves the end: let go
    const further = feedOf(370, 780, 400)
    expect(keptAtEnd(further, held(378.5))).toEqual(letGo(370))
  })

  it('the person scrolls back to the end: held again, and the next picture keeps it there', () => {
    const back = feedOf(380, 780, 400)
    const again = keptAtEnd(back, letGo(200))
    expect(again).toEqual(held(380))
    const grown = feedOf(380, 1000, 400)
    expect(keptAtEnd(grown, again)).toEqual(held(1000))
  })

  it('the feed asks the hold on every scroll, picture load, size change (its room + each row) and draw; it lets go of the observer when it goes', () => {
    const view = src('./chat/view/Conversation.tsx')
    expect(view).toContain('const hold = useRef<FeedHold>(OPEN_HOLD)')
    // the draw (after the jump to the end / older pages) and every scroll
    expect(view.match(/hold\.current = keptAtEnd\(element, hold\.current\)/g)?.length).toBe(3)
    // the picture's load (capture phase) and the ResizeObserver share ONE `keep`
    expect(view).toContain('if (event.target instanceof HTMLImageElement) keep()')
    expect(view).toContain("const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(keep) : null")
    expect(view).toContain('observer?.observe(element)')
    expect(view).toContain('for (const row of Array.from(element.children)) observer?.observe(row)')
    // the rows drawn later are heard too
    expect(view).toContain('for (const row of Array.from(element.children)) sizes.current?.observe(row)')
    expect(view).toContain('observer?.disconnect()')
    // owr-s5-26's rule is gone: the place a scroll read no longer decides the end
    expect(view).not.toContain('atFeedEnd(was.fromEnd')
  })
})

describe('step 2 — in a window a row of tiles keeps its icons on ONE line: each tile starts at its top (W-76 (h-phone2), W-91 (h3); P q-floor.css:72)', () => {
  it('Ask the office: the tiles start at their top, 12 px in (+ the 2 px edge = P\'s 14), the rows one height as before', () => {
    const css = src('./leader/leader.css')
    const tile = ruleOf(css, '.nds-floor-btn.fw-ld-need-tile')
    expect(tile).toContain('justify-content: flex-start;')
    expect(tile).not.toContain('justify-content: center;')
    expect(tile).toContain('padding: var(--nds-space-12) var(--nds-space-8) var(--nds-space-8);')
    expect(tile).toContain('border: 2px solid')
    // owr-s5-26 step 11 stays: every row as high as its highest tile
    expect(ruleOf(css, '.fw-ld-need-grid')).toContain('grid-auto-rows: 1fr;')
  })

  it('Tell the office: the kinds and the two sends start at their top, 12 px in; the Me page\'s tiles (not a window) stay centred, as P', () => {
    const css = src('./me/me.css')
    const tile = ruleOf(css, '.fw-me-tiles:is(.fw-tell-kinds, .fw-tell-send) > .nds-floor-btn.fw-me-tile')
    expect(tile).toContain('justify-content: flex-start;')
    expect(tile).toContain('padding-top: var(--nds-space-12);')
    // the page's own tile rule sets no start: the DS floor button centres it (packages/ui floor.css `.nds-floor-btn`)
    expect(ruleOf(css, '.nds-floor-btn.fw-me-tile')).not.toContain('justify-content')
    expect(ruleOf(css, '.fw-me-tiles')).toContain('grid-auto-rows: 1fr;')
    const view = src('./me/view/TellOfficeWindow.tsx')
    expect(view).toContain('<div className="fw-me-tiles fw-tell-kinds"')
    expect(view).toContain('<div className="fw-me-tiles fw-tell-send"')
  })
})
