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

describe('step 3 — Give a basket\'s row: the name 22 px on 24, the label regular, the chips 15 px (W-89 (r)(r2)(r3); P v2.css:298, :304)', () => {
  const css = src('./leader/leader.css')

  it('the basket\'s name: 22 px in the mono face, extra bold, on a 1.1 line box (24 px), as P `.fb .fid`', () => {
    expect(ruleOf(css, '.fw-ld-code.is-big')).toContain('font-size: 22px;')
    expect(ruleOf(css, '.fw-ld-code.is-big')).not.toContain('calc(')
    const code = ruleOf(css, '.fw-ld-code')
    expect(code).toContain('font-family: var(--nds-font-mono);')
    expect(code).toContain('font-weight: var(--nds-font-weight-extrabold);')
    expect(code).toContain('line-height: 1.1;')
    // only Give a basket's card draws the big name
    expect(src('./leader/view/parts.tsx').match(/fw-ld-code is-big/g)?.length).toBe(1)
  })

  it('the label: regular 400, still 3 px under the name on a 22 px line box (owr-s5-26 step 9 stays)', () => {
    const sub = ruleOf(css, '.fw-ld-card .fw-ld-row-text > .fw-rw-sub')
    expect(sub).toContain('font-weight: var(--nds-font-weight-normal);')
    expect(sub).toContain('margin-top: var(--nds-space-3);')
    expect(sub).toContain('line-height: 1.45;')
  })

  it('every floor chip: 15 px words, 30 high (2em), its icon 18 (1.2em), as P `.fstate`; the small chip keeps its 1.6em (24 px = P `.og-l1 > .fstate`)', () => {
    const chip = ruleOf(css, '.fw-ld-chip')
    expect(chip).toContain('font-size: 15px;')
    expect(chip).not.toContain('--nds-density-font-label')
    expect(chip).toContain('min-height: 2em;')
    expect(chip).toContain('padding: 0 var(--nds-space-12);')
    expect(chip).toContain('gap: var(--nds-space-6);')
    expect(chip).toContain('font-weight: var(--nds-font-weight-bold);')
    const icon = ruleOf(css, '.fw-ld-chip svg')
    expect(icon).toContain('width: 1.2em;')
    expect(icon).toContain('height: 1.2em;')
    expect(ruleOf(css, '.fw-ld-chip.is-small')).toContain('min-height: 1.6em;')
  })
})

describe('step 4 — Give to: the person\'s name 17 px, the Free / basket chip 15 px (W-97 (5)(6); P v2.css:1154 `.fwrow`, :304 `.fstate`)', () => {
  const css = src('./leader/leader.css')

  it('the name: 17 px on PC, one line cut with "…"; the narrowest phones keep 16 (the later rule, owr-s5-19)', () => {
    const name = ruleOf(css, '.fw-ld-who-name')
    expect(name).toContain('font-size: 17px;')
    expect(name).toContain('white-space: nowrap;')
    expect(name).toContain('text-overflow: ellipsis;')
    const phone = css.indexOf('@media (max-width: 379px) {\n  .fw-ld-who-row > .nds-floor-btn-label {')
    expect(phone).toBeGreaterThan(css.indexOf('.fw-ld-who-name {'))
    expect(css.slice(phone)).toMatch(/^@media \(max-width: 379px\) \{[\s\S]*?\.fw-ld-who-name \{\s*font-size: 16px;/)
  })

  it('the Free and the basket chip are the floor\'s ONE chip (step 3: 15 px, 30 high), in Give to and in Who has what alike', () => {
    // S5 N25 (pin moved): both lists draw the ONE part PersonChips (working · given · free · not signed in) beside the name ("You": the leader).
    for (const view of ['./leader/view/GiveWindowView.tsx', './leader/view/LeaderHomeView.tsx']) {
      expect(src(view)).toContain('<bdi className="fw-ld-who-name">{person.mine ? tb(\'leader.you\') : person.label}</bdi>')
      expect(src(view)).toContain('<PersonChips person={person} />')
    }
    expect(src('./leader/view/parts.tsx')).toMatch(/<ToneChip tone="emerald" icon=\{<Check \/>\}>\s*\{tb\('give\.free'\)\}/)
    expect(src('./leader/view/parts.tsx')).toContain("<span className={['fw-ld-chip', departmentToneClass(tone), className ?? ''].filter(Boolean).join(' ')}>")
    expect(ruleOf(css, '.fw-ld-chip')).toContain('font-size: 15px;')
  })
})

describe('step 5 — Will be late\'s day tiles 77 high, number and word 4 apart; Save the note\'s check 40 px, 14 from the words (W-90 (h5)(h6))', () => {
  const basket = src('./basket/basket.css')
  const hand = src('./leader/handover.css')

  it('a day tile starts at its top, 12 px in, 8 px above its end, the sides 4 (four a row); the number and its word 4 px apart', () => {
    const day = ruleOf(basket, '.fw-bk-day.nds-floor-btn')
    expect(day).toContain('justify-content: flex-start;')
    expect(day).toContain('padding: var(--nds-space-12) var(--nds-space-4) var(--nds-space-8);')
    // owr-s5-25 / -26 stay: at least 76, the words at the floor's label size (16), the big number 30 on a 1 line box
    expect(day).toContain('min-height: 4.75rem;')
    expect(day).toContain('font-size: var(--nds-density-font-label);')
    const label = ruleOf(basket, '.fw-bk-day .nds-floor-btn-label')
    expect(label).toContain('display: grid;')
    expect(label).toContain('gap: var(--nds-space-4);')
    const n = ruleOf(basket, '.fw-bk-day-n')
    expect(n).toContain('font-size: 1.875rem;')
    expect(n).toContain('line-height: 1;')
    // the number and its word are the label's two children (the label's gap stands between them)
    expect(src('./basket/leader/LateWindow.tsx')).toMatch(/className="fw-bk-tile fw-bk-day"[\s\S]*?>\s*<span className="fw-bk-day-n">\{days\}<\/span>\s*<span>\{fw\('late\.days', \{ count: days \}\)\}<\/span>/)
  })

  it('Save the note: the check 40 px and 14 px before the words, on PC and phone (outside the ≥720 px block); its 88 / 24 rule stays', () => {
    // after the ≥720 px block (that block holds the same selector with the 88 / 24)
    const media = hand.indexOf('@media (min-width: 720px) {')
    const close = hand.indexOf('\n}\n', media)
    expect(media).toBeGreaterThan(-1)
    const after = hand.slice(close)
    expect(ruleOf(after, '.nds-floor-btn.nds-floor-btn.fw-bk-big.fw-hand-save')).toContain('gap: var(--nds-space-14);')
    const icon = ruleOf(after, '.fw-hand-save > .nds-floor-icon')
    expect(icon).toContain('width: 40px;')
    expect(icon).toContain('height: 40px;')
    expect(hand).toMatch(/@media \(min-width: 720px\) \{\s*\.nds-floor-btn\.nds-floor-btn\.fw-bk-big\.fw-hand-save \{\s*min-height: 5\.5rem;\s*font-size: 1\.5rem;\s*\}\s*\}/)
    // the button draws the check as its FloorButton icon (packages/ui: span.nds-floor-icon before the words)
    expect(src('./leader/view/HandoverWindowView.tsx')).toContain('className={`fw-bk-big fw-bk-dept-fill fw-hand-save ${departmentToneClass(\'purple\')}`} icon={<Check />}')
  })
})

describe('owr-s5-27 step 6 — the Give to face draws its letters at 0.38 × the face (look W-97 (4); P v2.css:67 `.av`)', () => {
  it('leader.css sets the shared face\'s one optional size, --fw-ppic-letters, on the 40 px Give to / Who has what face', () => {
    const face = ruleOf(src('./leader/leader.css'), '.fw-ld-who .fw-ppic')
    expect(face).toContain('width: 2.5rem;')
    expect(face).toContain('height: 2.5rem;')
    expect(face).toContain('--fw-ppic-letters: calc(2.5rem * 0.38);')
  })
})
