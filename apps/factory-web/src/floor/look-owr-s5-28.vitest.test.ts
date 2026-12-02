import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

/**
 * owr-s5-28 — look9's FACES in S5's own floor files (look/S5.md rows "re-shot 12-01 on 3b7706e159"; the prototype measured on :8765):
 * the leader's Team card, the basket rows, Me, the frame head's team mark, a run's first chat face. Each rule is S5's host rule; the
 * shared face (lib/people-picture) and S1's thread (lib/record-thread) are never edited. Written, run at the end (Owner rule "checks only
 * at the end").
 */

const src = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8')
/** A rule's body as written in a sheet (the text between `selector {` and its `}`). */
const ruleOf = (css: string, selector: string): string => {
  const at = css.indexOf(`${selector} {`)
  expect(at, selector).toBeGreaterThan(-1)
  return css.slice(at + selector.length + 2, css.indexOf('}', at))
}

describe('step 1 — the leader\'s Team card: the team\'s picture 34 px, its faces 34 px with a 2 px surface ring (W-76 (t)(t2))', () => {
  const css = src('./leader/leader.css')
  const view = src('./leader/view/LeaderHomeView.tsx')

  it('(t) the team\'s picture: the 32 px size made 34, rounded 0.28 × 34, letters 0.38 × 34, the icon 0.54 × 34 (P uPic 34)', () => {
    expect(view).toContain("<PeoplePicture source={{ name: team.team.name, who: 'team', ...teamPictureOf(team.team) }} size=\"md\" nameBeside />")
    expect(view).not.toContain("...teamPictureOf(team.team) }} size=\"lg\"")
    const pic = ruleOf(css, '.fw-ld-team-head > .fw-ppic.is-team')
    expect(pic).toContain('width: 34px;')
    expect(pic).toContain('height: 34px;')
    expect(pic).toContain('border-radius: calc(34px * 0.28);')
    expect(pic).toContain('--fw-ppic-letters: calc(34px * 0.38);')
    const icon = ruleOf(css, '.fw-ld-team-head > .fw-ppic.is-team > svg')
    expect(icon).toContain('width: calc(34px * 0.54);')
    expect(icon).toContain('height: calc(34px * 0.54);')
  })

  it('(t2) the faces: 34 px, letters 0.38 × 34, the 2 px ring of the card\'s surface INSIDE the face (P `.tfaces .av` border), 8 px over', () => {
    const face = ruleOf(css, '.fw-ld-team-head .fw-ld-faces > .fw-ppic')
    expect(face).toContain('width: 34px;')
    expect(face).toContain('height: 34px;')
    expect(face).toContain('box-shadow: inset 0 0 0 2px var(--nds-surface);')
    expect(face).toContain('--fw-ppic-letters: calc(34px * 0.38);')
    // the overlap stays; the old outer ring (it lost to the shared tone rule) is gone
    const over = ruleOf(css, '.fw-ld-faces > *')
    expect(over).toContain('margin-inline-start: calc(var(--nds-space-8) * -1);')
    expect(over).not.toContain('box-shadow')
    expect(view).toContain('<PeoplePicture key={person.key} source={{ name: person.label }} size="md" nameBeside />')
  })
})

describe('step 2 — the holder\'s face in a basket row 30 px, the first name 600: the home\'s card and Give a basket\'s card (W-89 (f))', () => {
  const css = src('./basket/row-words.css')

  it('the two rows P draws at 30 (fbRow, Give a basket): the face 30, letters 0.38 × 30, the name semibold', () => {
    const face = ruleOf(css, ':is(.fw-bkc, .fw-ld-card) .fw-rw-who > .fw-ppic')
    expect(face).toContain('width: 30px;')
    expect(face).toContain('height: 30px;')
    expect(face).toContain('--fw-ppic-letters: calc(30px * 0.38);')
    expect(ruleOf(css, ':is(.fw-bkc, .fw-ld-card) .fw-rw-who')).toContain('font-weight: var(--nds-font-weight-semibold);')
    // the rows that carry the mark wear those classes
    expect(src('./basket/home/view/BasketCard.tsx')).toContain('className={`fw-bkc ${dept ? departmentToneClass(dept.tone) : \'\'}`}')
    expect(src('./leader/view/parts.tsx')).toContain('<FloorButton className={`fw-ld-card ${departmentToneClass(rowToneOf(look))}`}')
  })

  // owr-s5-31 step 4 (pin moved to the new truth): the other places now scope their own size (lbRow 26 / 600, the basket page 26, the
  // Undo bar 26, the Board 20 / 12 px 600: look-owr-s5-31.vitest.test.ts); the mark's own rule still holds for any other user.
  it('the mark\'s own rule stays (bold, the 24 px face); its other places scope their own size (owr-s5-31 step 4)', () => {
    const own = ruleOf(css, '.fw-rw-who')
    expect(own).toContain('font-weight: var(--nds-font-weight-bold);')
    expect(src('./basket/row-words.tsx')).toContain('<PeoplePicture source={{ name }} size="sm" nameBeside />')
  })
})

describe('step 3 — Me\'s face: 56 px, its letters 0.38 × 56 = 21.3 px (W-84 (f), F7 (f))', () => {
  it('me.css sets the shared face\'s one letter size on the 56 px face, and no font-size of its own', () => {
    const face = ruleOf(src('./me/me.css'), '.fw-me-face > .fw-ppic')
    expect(face).toContain('width: 56px;')
    expect(face).toContain('height: 56px;')
    expect(face).toContain('--fw-ppic-letters: calc(56px * 0.38);')
    expect(face).not.toContain('font-size')
    expect(src('./me/view/MeView.tsx')).toContain("<PeoplePicture source={{ name: model.name, who: 'person' }} size=\"lg\" />")
  })
})

describe('step 4 — the frame head\'s team mark: 20 px, rounded 0.28 × 20, P\'s 2 px white ring, on every frame width (W-84 (f2), F7 (f))', () => {
  const phone = src('./frame/phone.css')

  it('one rule outside the phone block: 20 × 20, rounded, letters 0.38 × 20, the white ring at .9 — strong enough for the shared team rule', () => {
    const mark = ruleOf(phone, '.fw-fhead .fw-fhead-team > .fw-ppic.is-team')
    expect(mark).toContain('width: 20px;')
    expect(mark).toContain('height: 20px;')
    expect(mark).toContain('border-radius: calc(20px * 0.28);')
    expect(mark).toContain('box-shadow: 0 0 0 2px color-mix(in srgb, var(--nds-white) 90%, transparent);')
    expect(mark).toContain('--fw-ppic-letters: calc(20px * 0.38);')
    // it stands before the phone block, so it reaches a PC too
    expect(phone.indexOf('.fw-fhead .fw-fhead-team > .fw-ppic.is-team {')).toBeLessThan(phone.indexOf('@container nds-floor-frame (max-width: 759.98px) {'))
  })

  it('the phone block only puts the mark on the face\'s corner (P -6 / -6); its old size + ring rule (it lost to the shared rule) is gone', () => {
    expect(phone).toContain('  .fw-fhead-team {\n    position: absolute;\n    inset-inline-end: -6px;\n    bottom: -6px;\n  }\n}')
    expect(phone).not.toContain('.fw-fhead-team .fw-ppic {')
    expect(src('./frame/view/PhoneBars.tsx')).toContain("<PeoplePicture source={{ name: team.name, who: 'team' }} size=\"sm\" />")
  })
})

describe('step 5 — a run\'s first chat face: 30 px, letters 0.38 × 30, 8 px before the bubble (S5-4 (3))', () => {
  it('the floor\'s own rule: 30 × 30, letters 11.4, 14 px in (14 + 30 + 8 = S1\'s 52 px bubble edge), 1 px under the bubble\'s top', () => {
    const face = ruleOf(src('./chat/chat.css'), '.fw-fchat .fw-rt-msg > .fw-rt-av.is-run')
    expect(face).toContain('inline-size: 30px;')
    expect(face).toContain('block-size: 30px;')
    expect(face).toContain('font-size: calc(30px * 0.38);')
    expect(face).toContain('inset-inline-start: 14px;')
    expect(face).toContain('top: 1px;')
    expect(face).not.toContain('40px')
    // S1's row (read only): the bubbles 52 px in, the face placed from the row's start — the floor rule moves only the face
    const card = readFileSync(new URL('../lib/record-thread/card/card.css', import.meta.url), 'utf8')
    expect(card).toContain('.fw-rt-msg.is-others {\n  padding-inline-start: 52px;\n}')
    expect(card).toContain('.fw-rt-msg > .fw-rt-av.is-run {\n  position: absolute;\n  top: 0;\n  inset-inline-start: 16px;\n}')
  })
})
