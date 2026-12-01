import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { describe, expect, it } from 'vitest'
import { render } from '../record-thread/parts/testing'
import { designScreen } from './fixtures'
import { iconOf, isPictureTone, KEPT_TONES, lettersOf, offeredTonesOf, PICTURE_ICONS, PICTURE_TONES, pictureOf, toneOfName } from './model'
import { PeoplePicture } from './view/PeoplePicture'
import { TeamChip } from './view/TeamChip'

/**
 * owb-b5 (w5.4; design plan § 5zb; Owner decision K) — a person's or a team's picture: two letters or one of 12 lucide icons on one of
 * the 10 grid tones, no photo; the team chip = the picture + the name.
 */

const source = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8')

describe('owb-b5 w5.4: the people picture — the model', () => {
  it('letters from a name: two words → first and last initials; one name → its first two letters; none → "?"', () => {
    expect(lettersOf('Team Noor')).toBe('TN')
    expect(lettersOf('Dora Maria Campione')).toBe('DC')
    expect(lettersOf('Noor')).toBe('NO')
    expect(lettersOf('cutting')).toBe('CU')
    expect(lettersOf('A')).toBe('A')
    expect(lettersOf('  ')).toBe('?')
    expect(lettersOf(null)).toBe('?')
    expect(lettersOf('(Noor) Team')).toBe('NT')
  })

  it('the 12 icons and the 10 tones, as the design and the DS name them', () => {
    expect(PICTURE_ICONS).toHaveLength(12)
    expect(new Set(PICTURE_ICONS).size).toBe(12)
    expect(PICTURE_ICONS).toEqual(['factory', 'shirt', 'scissors', 'layers', 'shield', 'ruler', 'flag', 'package', 'briefcase', 'image', 'users', 'truck'])
    // owr-s3-16 (look re-shoot 3, D10; prototype js/org.js:27 PIC_BG): this pin MOVED to the design's ten in the design's order — teal
    // (the DS emerald) · orange · pink · purple · blue · red · cyan · amber (the DS yellow) · slate · indigo
    expect(PICTURE_TONES).toEqual(['emerald', 'orange', 'pink', 'purple', 'blue', 'red', 'cyan', 'yellow', 'slate', 'indigo'])
    expect(new Set(PICTURE_TONES).size).toBe(10)
    expect(KEPT_TONES).toEqual(['violet'])
  })

  it('owr-s3-16 (D10): a violet stored before still draws and is the picker\'s current pick until changed; it is never offered and never a name\'s own colour', () => {
    expect(isPictureTone('indigo')).toBe(true)
    expect(isPictureTone('violet')).toBe(true)
    expect(isPictureTone('gold')).toBe(false)
    expect(pictureOf({ name: 'Team Lia', who: 'team', kind: 'LETTERS', colour: 'violet' }).tone).toBe('violet')
    expect(pictureOf({ name: 'Team Lia', who: 'team', kind: 'LETTERS', colour: 'indigo' }).tone).toBe('indigo')
    // the picker: the ten in their order; a kept current pick is one more, last; an unknown one is not offered
    expect(offeredTonesOf('pink')).toEqual(PICTURE_TONES)
    expect(offeredTonesOf(null)).toEqual(PICTURE_TONES)
    expect(offeredTonesOf('gold')).toEqual(PICTURE_TONES)
    expect(offeredTonesOf('violet')).toEqual([...PICTURE_TONES, 'violet'])
    // ONE list for a name's own colour too: always one of the ten
    for (const name of ['Team Noor', 'Team Kian', 'Team Lia', 'Omar Ortis', 'Petra Pane', 'Wes Weaver', 'Dora Campione', 'A', 'Line 1 team', 'Seed Factory A']) expect(PICTURE_TONES as readonly string[], name).toContain(toneOfName(name))
    // the domain keeps the same list in the same order (the server checks a stored name against it)
    const domain = source('../../../../../packages/factory-domain/src/people/teams/picture.ts')
    expect(domain).toContain(`export const PICTURE_TONES = [${PICTURE_TONES.map((tone) => `'${tone}'`).join(', ')}] as const`)
    expect(domain).toContain(`export const KEPT_PICTURE_TONES = [${KEPT_TONES.map((tone) => `'${tone}'`).join(', ')}] as const`)
  })

  it('an unknown icon → none (the letters show); an unknown or missing colour → the name\'s own colour', () => {
    expect(iconOf('scissors')).toBe('scissors')
    expect(iconOf('needle')).toBeNull()
    expect(iconOf(null)).toBeNull()
    expect(pictureOf({ name: 'Team Lia', who: 'team', kind: 'LETTERS', colour: 'cyan' }).tone).toBe('cyan')
    expect(pictureOf({ name: 'Team Lia', who: 'team', kind: 'LETTERS', colour: 'gold' }).tone).toBe(toneOfName('Team Lia'))
    expect(pictureOf({ name: 'Team Lia', who: 'team', kind: 'LETTERS' }).tone).toBe(toneOfName('Team Lia'))
  })

  it('the face: ICON with a known icon draws it; LETTERS, an unknown icon or no kind draws the letters; a person by default', () => {
    expect(pictureOf({ name: 'Team Noor', who: 'team', kind: 'ICON', icon: 'scissors', colour: 'orange' })).toEqual({ look: 'icon', letters: 'TN', icon: 'scissors', tone: 'orange', who: 'team', name: 'Team Noor' })
    expect(pictureOf({ name: 'Team Noor', who: 'team', kind: 'ICON', icon: 'needle', colour: 'orange' })).toMatchObject({ look: 'letters', icon: null })
    expect(pictureOf({ name: 'Team Noor', who: 'team', kind: 'LETTERS', icon: 'scissors' })).toMatchObject({ look: 'letters', icon: null, tone: toneOfName('Team Noor') })
    expect(pictureOf({ name: 'Dora Campione' })).toMatchObject({ look: 'letters', letters: 'DC', who: 'person', tone: toneOfName('Dora Campione') })
    // owb-ss-lm3b (look match): no colour of its own → the name's tone, the same every time; a stored colour wins; no name → slate.
    expect(toneOfName('Dora Campione')).toBe(toneOfName('Dora Campione'))
    expect(PICTURE_TONES).toContain(toneOfName('Dora Campione'))
    expect(new Set(['Team Noor', 'Team Kian', 'Team Lia', 'Omar Ortis', 'Petra Pane', 'Wes Weaver'].map(toneOfName)).size).toBeGreaterThan(1)
    expect(toneOfName('')).toBe('slate')
    expect(pictureOf({ name: 'Dora Campione', colour: 'pink' }).tone).toBe('pink')
    expect(pictureOf({ name: null }).name).toBe('?')
  })
})

describe('owb-b5 w5.4: the people picture — the parts', () => {
  it('alone it is an image named by the name; beside the name it is hidden; never a photo', () => {
    const alone = render(createElement(PeoplePicture, { source: { name: 'Dora Campione', colour: 'purple' } }))
    expect(alone).toContain('class="fw-ppic is-md is-person t-purple"')
    expect(alone).toContain('role="img"')
    expect(alone).toContain('aria-label="Dora Campione"')
    expect(alone).toContain('>DC<')
    expect(alone).not.toContain('<img')
    const beside = render(createElement(PeoplePicture, { source: { name: 'Team Noor', who: 'team', kind: 'ICON', icon: 'scissors', colour: 'orange' }, size: 'sm', nameBeside: true }))
    expect(beside).toContain('class="fw-ppic is-sm is-team t-orange"')
    expect(beside).toContain('aria-hidden="true"')
    expect(beside).toContain('<svg')
    expect(beside).not.toContain('role="img"')
  })

  it('the team chip: the picture (hidden) and the name in words; always a team', () => {
    const html = render(createElement(TeamChip, { team: { name: 'Team Noor', kind: 'LETTERS', colour: 'cyan' } }))
    expect(html).toContain('class="fw-ppic-chip"')
    expect(html).toContain('class="fw-ppic is-sm is-team t-cyan" aria-hidden="true"')
    expect(html).toContain('<span class="fw-ppic-name" title="Team Noor">Team Noor</span>')
    // owr-s3-23: with no small words the pill ends after the name, as before
    expect(html).toMatch(/<span class="fw-ppic-name" title="Team Noor">Team Noor<\/span><\/span>$/)
    expect(html).not.toContain('<small')
  })

  it('owr-s3-23 (look S2 round 7, S2R7-3; prototype teams.js:48 tChip(t, extra)): small words go INSIDE the pill, after the name', () => {
    const html = render(createElement(TeamChip, { team: { name: 'Team Noor', kind: 'LETTERS', colour: 'cyan' }, sub: 'Noor Nadir · in charge' }))
    expect(html).toMatch(/^<span class="fw-ppic-chip"><span class="fw-ppic is-sm is-team t-cyan" aria-hidden="true">.*<\/span><span class="fw-ppic-name" title="Team Noor">Team Noor<\/span><small class="fw-ppic-sub">Noor Nadir · in charge<\/small><\/span>$/)
    // empty words draw no empty tag
    expect(render(createElement(TeamChip, { team: { name: 'Team Noor' }, sub: '' }))).not.toContain('<small')
  })

  it('owr-s3-23 (v2.css:1066 `.tchip`, teams.js:47 tBadge = uPic(t, 20), v2.css:1083-1084 `.upic`): the pill is the design\'s on every screen — 3 · 10 · 3 · 3, the line `--nds-border`, 12.5 px semibold, a 20 px picture; the small words medium in the second colour', () => {
    const css = source('./people-picture.css').replace(/\/\*[\s\S]*?\*\//g, '')
    expect(css).toMatch(/\.fw-ppic-chip \{\s*display: inline-flex;\s*align-items: center;\s*gap: var\(--nds-space-6\);\s*min-width: 0;\s*max-width: 100%;\s*padding: var\(--nds-space-3\) var\(--nds-space-10\) var\(--nds-space-3\) var\(--nds-space-3\);\s*border: 1px solid var\(--nds-border\);\s*border-radius: var\(--nds-radius-full\);\s*background: var\(--nds-surface\);\s*font-size: var\(--nds-font-size-sm-plus\);\s*font-weight: var\(--nds-font-weight-semibold\);\s*color: var\(--nds-text\);\s*\}/)
    expect(css).toMatch(/\.fw-ppic-chip > \.fw-ppic\.is-sm \{\s*width: 20px;\s*height: 20px;\s*border-radius: calc\(20px \* 0\.28\);\s*font-size: calc\(20px \* 0\.38\);\s*\}/)
    expect(css).toMatch(/\.fw-ppic-chip > \.fw-ppic\.is-sm > svg \{\s*width: calc\(20px \* 0\.54\);\s*height: calc\(20px \* 0\.54\);\s*\}/)
    expect(css).toMatch(/\.fw-ppic-sub \{\s*font-size: smaller;\s*font-weight: var\(--nds-font-weight-medium\);\s*color: var\(--nds-text-2\);\s*\}/)
    // three classes: the chip's picture stands over `.fw-ppic.is-sm` (24 px) and `.fw-ppic.is-team` (its corner) whatever the order
    expect(css.indexOf('.fw-ppic-chip > .fw-ppic.is-sm {')).toBeGreaterThan(css.indexOf('.fw-ppic.is-sm {'))
    expect(css).toMatch(/\.fw-ppic\.is-sm \{\s*width: var\(--nds-space-24\);\s*height: var\(--nds-space-24\);/)
    // the tokens the pill names exist with the design's values (a token that is not there draws nothing, without a word)
    const tokens = source('../../../../../packages/ui/src/styles/tokens.css')
    for (const token of ['--nds-space-3: 3px;', '--nds-space-6: 6px;', '--nds-space-10: 10px;', '--nds-font-size-sm-plus: 12.5px;', '--nds-font-weight-semibold: 600;', '--nds-font-weight-medium: 500;', '--nds-border: var(--nds-grey-200);']) expect(tokens, token).toContain(token)
  })

  it('owr-s3-23 (S5\'s ask, look/S5.md W-97 (4); v2.css:67 `.av`: letters = 0.38 of the face): a HOST may name a face\'s letter size with ONE optional property; a face without it draws as before, to the letter', () => {
    const css = source('./people-picture.css').replace(/\/\*[\s\S]*?\*\//g, '')
    // ONE place reads the property: the letters. Its other choice is 1em = the face's own letter size (what the letters took before).
    expect(css).toContain('.fw-ppic-l {\n  font-size: var(--fw-ppic-letters, 1em);\n  white-space: nowrap;\n}')
    expect(css.match(/--fw-ppic-letters/g)).toHaveLength(1)
    // the rule's two answers, read off the sheet: a host that names a size gets it; a host that names none gets 1em
    const read = /\.fw-ppic-l \{\s*font-size: var\((--[a-z-]+), ([^)]+)\);/.exec(css)!
    const letterSizeOf = (host: Readonly<Record<string, string>>): string => host[read[1]!] ?? read[2]!
    expect(letterSizeOf({ '--fw-ppic-letters': 'calc(2.5rem * 0.38)' })).toBe('calc(2.5rem * 0.38)')
    expect(letterSizeOf({})).toBe('1em')
    // the part sets the property NOWHERE (only a host does), and does not stop it reaching the letters from the face
    expect(css).not.toMatch(/--fw-ppic-letters\s*:/)
    expect(css).not.toContain('@property')
    // every face rule of the part is as it was: its own three letter sizes, on the face
    expect(css).toMatch(/\.fw-ppic \{[^}]*border-radius: var\(--nds-radius-full\);\s*font-size: var\(--nds-font-size-xs\);\s*font-weight: var\(--nds-font-weight-bold\);\s*line-height: 1;\s*letter-spacing: 0\.02em;/)
    expect(css).toMatch(/\.fw-ppic\.is-sm \{\s*width: var\(--nds-space-24\);\s*height: var\(--nds-space-24\);\s*font-size: var\(--nds-font-size-micro\);\s*\}/)
    expect(css).toMatch(/\.fw-ppic\.is-lg \{\s*width: var\(--nds-space-48\);\s*height: var\(--nds-space-48\);\s*font-size: var\(--nds-font-size-md\);\s*\}/)
    // no size container and no unit of one; no new markup — a face is drawn to the letter as before (letters, and an icon)
    expect(css).not.toMatch(/container-type|\dcq[a-z]+\b/)
    expect(render(createElement(PeoplePicture, { source: { name: 'Dora Campione', colour: 'purple' } }))).toBe('<span class="fw-ppic is-md is-person t-purple" role="img" aria-label="Dora Campione"><span class="fw-ppic-l">DC</span></span>')
    expect(render(createElement(PeoplePicture, { source: { name: 'Team Noor', who: 'team', colour: 'cyan' }, size: 'sm', nameBeside: true }))).toBe('<span class="fw-ppic is-sm is-team t-cyan" aria-hidden="true"><span class="fw-ppic-l">TN</span></span>')
    const icon = render(createElement(PeoplePicture, { source: { name: 'Team Noor', who: 'team', kind: 'ICON', icon: 'scissors', colour: 'orange' }, size: 'sm', nameBeside: true }))
    expect(icon).toMatch(/^<span class="fw-ppic is-sm is-team t-orange" aria-hidden="true"><svg [^>]*>.*<\/svg><\/span>$/)
    expect(icon).not.toContain('fw-ppic-l')
    // S3's own hosts keep their own lines (a face's letter size on the face): nothing of them moved
    expect(source('../../areas/production/teams/teams.css')).toContain('.fw-tm-lend-who > .fw-ppic.is-lg {\n  width: 44px;\n  height: 44px;\n  font-size: calc(44px * 0.38);\n}')
    expect(source('../../areas/people/structure/structure.css')).toContain('.fw-fs-pill.nds-btn > .fw-ppic.is-sm {\n  width: 20px;\n  height: 20px;\n  font-size: calc(20px * 0.38);\n}')
  })

  it('every tone has its rule on the DS grid tokens; no raw colour; lucide only', () => {
    const css = source('./people-picture.css')
    for (const tone of [...PICTURE_TONES, ...KEPT_TONES]) expect(css, tone).toContain(`.fw-ppic.t-${tone} { background: var(--nds-grid-tone-${tone}-bg); color: var(--nds-grid-tone-${tone}-fg); box-shadow: inset 0 0 0 1px var(--nds-grid-tone-${tone}-rule); }`)
    expect(css.replace(/\/\*[\s\S]*?\*\//g, '')).not.toMatch(/#[0-9a-fA-F]{3,8}\b|rgba?\(|hsla?\(/)
    expect(source('./view/PeoplePicture.tsx')).toContain("from 'lucide-react'")
  })

  it('owr-s3-10b (R-78b; prototype tBadge): a team or a unit is SOLID — the tone\'s strong step, white words; a person keeps the soft step', () => {
    const css = source('./people-picture.css')
    for (const tone of [...PICTURE_TONES, ...KEPT_TONES]) expect(css, tone).toContain(`.fw-ppic.is-team.t-${tone} { background: var(--nds-grid-tone-${tone}-solid); color: var(--nds-white); box-shadow: none; }`)
  })

  it('the lab: letters, icons, tones, fallbacks, chips', () => {
    expect(designScreen.screen).toBe('SCR-owb-people-picture')
    expect(designScreen.cases.map((item) => item.id)).toEqual(['letters', 'icons', 'tones', 'fallbacks', 'chips'])
  })
})
