import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { describe, expect, it } from 'vitest'
import { render } from '../record-thread/parts/testing'
import { senderTone } from '../record-thread/parts/tones'
import { landedLength, PROBE_AT } from '../record-thread/voice/model'
import { VoiceBar } from '../record-thread/voice/view/VoiceBar'
import { DEMO_PEOPLE } from './profile/fixtures'
import { faceTone } from './profile/model'
import { FaceTile } from './profile/view/FaceTile'

/**
 * owr-s1-17 (web E; the S1 look round r3, LF2/look/S1.md + build/scratch/owr-s1/look/r3-fixlist.md) — the chat panel's points: the reader's
 * own face (F1), the found word and the mention marks (F14–F17), the head's pressed search (F35), the send icon and the pinned flag at every
 * door (F20 + S5's asks), the recorder's faded bars (F21), a voice note's length (F11), the New group form's sizes (F12, F34), the panel
 * composer (F26, F27, F30, F32). Through heavy.sh only.
 */

const read = (file: string) => readFileSync(new URL(file, import.meta.url), 'utf8')
const bare = (css: string) => css.replace(/\/\*[\s\S]*?\*\//g, '')
const AMBER_200 = 'color-mix(in srgb, var(--nds-signal-yellow-dark) 50%, var(--nds-white))'

describe('F1 — the reader\'s own face is the shell\'s person tone (the top bar\'s letters), everywhere', () => {
  it('faceTone: own → "own"; another person keeps the bubble\'s colour; a hidden face stays slate', () => {
    expect(faceTone({ ...DEMO_PEOPLE.bianca, you: true })).toBe('own')
    expect(faceTone({ ...DEMO_PEOPLE.bianca, you: false })).toBe(senderTone(`USER:${DEMO_PEOPLE.bianca.userId}`))
    expect(faceTone({ userId: DEMO_PEOPLE.bianca.userId, hidden: false })).toBe(senderTone(`USER:${DEMO_PEOPLE.bianca.userId}`))
    expect(faceTone({ userId: null, hidden: true, you: true })).toBe('slate')
  })
  it('the tile draws the own tone\'s class (the chat\'s people, the band\'s faces, a profile, Your people)', () => {
    expect(render(createElement(FaceTile, { face: { ...DEMO_PEOPLE.bianca, you: true }, px: 38 }))).toBe('<span class="fw-cpp-face is-38 fw-rt-tone-own" aria-hidden="true">BB</span>')
    const people = read('../../portal/customer/people/view/PeopleTable.tsx')
    expect(people).toContain('letters: lettersOf(row.name), you: row.you === true }} px={px} />')
  })
})

describe('F14 F15 F16 F17 — the marks and tags in DS tokens, the design\'s values', () => {
  it('the found word and the reader\'s own @name on #fde68a (the DS bright yellow half way to white) with the dark ink, both themes', () => {
    const search = bare(read('./search/search.css'))
    expect(search).toContain(`.fw-cps-list mark { padding: 0 1px; border-radius: 3px; background: ${AMBER_200}; color: var(--nds-grey-900); }`)
    expect(search).not.toMatch(/mark \{[^}]*warning-soft/)
    // owr-s1-30 (the full list's row 4): the bubble's own @name on the SAME exact #fde68a as the found word.
    const card = bare(read('../record-thread/card/card.css'))
    expect(card).toContain(`background: ${AMBER_200};`)
    expect(card).toMatch(/\.fw-rt-mention\.is-me \{[^}]*background: color-mix\(in srgb, var\(--nds-signal-yellow-dark\) 50%, var\(--nds-white\)\);/)
  })
  it('a found file\'s solid tag as the bubble\'s: PDF the DS signal red (#dc2626), a sheet green-700, a picture blue-600, white letters', () => {
    const search = bare(read('./search/search.css'))
    expect(search).toContain('.fw-cps-tag.is-pdf { background: var(--nds-signal-red); color: var(--nds-white); }')
    expect(search).toContain('.fw-cps-tag.is-sheet { background: var(--nds-green-700); color: var(--nds-white); }')
    expect(search).toContain('.fw-cps-tag.is-image { background: var(--nds-blue-600); color: var(--nds-white); }')
    expect(search).not.toContain('.fw-cps-tag.is-pdf { background: var(--nds-danger); }')
  })
})

describe('F35 (r26) — the head\'s search is drawn pressed while the chat\'s search shows (prototype v2.css:802-803)', () => {
  it('the primary\'s soft fill, its 1 px line and icon, under the mouse too', () => {
    const css = bare(read('./chat-panel.css'))
    expect(css).toContain(".fw-cp-hbtn[aria-pressed='true'],\n.fw-cp-hbtn[aria-pressed='true']:hover:not(:disabled) {\n  background: var(--nds-primary-soft);\n  border: 1px solid var(--nds-primary);\n  color: var(--nds-primary);\n}")
    expect(read('../record-thread/head/view/PanelHead.tsx')).toContain('aria-pressed={place.finding === true}')
  })
})

describe('F20 + S5\'s asks — the tilted paper plane and the flag at every door (prototype chat.js:124, :140-141, :204)', () => {
  it('the recorder\'s send is lucide Send, never SendHorizontal', () => {
    const html = render(createElement(VoiceBar, { door: 'portal', onSend: () => undefined, onCancel: () => undefined }))
    expect(html).toContain('class="lucide lucide-send"')
    expect(html).not.toContain('send-horizontal')
  })
  it('the composer\'s Send is lucide Send; the pinned line\'s mark is lucide Flag (no pin)', () => {
    const row = read('../record-thread/composer/view/ComposerRow.tsx')
    expect(row).toContain("import { Mic, Send, X } from 'lucide-react'")
    expect(row).toContain('<Send size={16} aria-hidden />')
    expect(row).not.toContain('SendHorizontal')
    const bar = read('../record-thread/head/view/PinnedBar.tsx')
    expect(bar).toContain("import { Flag, Lock } from 'lucide-react'")
    expect(bar).toContain('<Flag size={15} className="fw-rt-pinicon" aria-hidden />')
    expect(bar).not.toMatch(/<Pin\b/)
  })
})

describe('F21 + F11 — the voice note: the faded bars, and its length when the file says none', () => {
  it('the bars fade at both ends (prototype v2.css:536 the radial mask; an opaque token, no raw colour)', () => {
    const css = bare(read('../record-thread/voice/voice.css'))
    expect(css).toMatch(/\.fw-rt-bars \{[^}]*-webkit-mask-image: radial-gradient\(ellipse at center, var\(--nds-text\) 55%, transparent 100%\);\s*mask-image: radial-gradient\(ellipse at center, var\(--nds-text\) 55%, transparent 100%\);/)
  })
  it('a seek past the end LANDS on the end: the landed time is the length; the asked time, nothing or garbage is not', () => {
    expect(landedLength(8.04)).toBe(8.04)
    expect(landedLength(119.5)).toBe(119.5)
    expect(landedLength(PROBE_AT)).toBeNull()
    expect(landedLength(PROBE_AT - 2)).toBeNull()
    expect(landedLength(0)).toBeNull()
    expect(landedLength(Number.NaN)).toBeNull()
    expect(landedLength(Number.POSITIVE_INFINITY)).toBeNull()
    const bubble = read('../record-thread/voice/view/VoiceBubble.tsx')
    expect(bubble).toContain('const landed = landedLength(element.currentTime)')
    expect(bubble).toContain('onSeeked={(event) => {')
  })
})

describe('F12 F34 — the New group form in the chat\'s own size (prototype base.css:59 `font:inherit`, v2.css:493-494, :231)', () => {
  it('the typed name and the customer select inherit the panel\'s 13.5 / 15 px; the select\'s arrow bold in the text colour', () => {
    const css = bare(read('./groups/groups.css'))
    expect(css).toContain('.fw-cpg-form .fw-cpg-row > .nds-field > input,\n.fw-cpg-form .nds-select.sm select { font-size: inherit; }')
    expect(css).toContain('.fw-cpg-form .nds-select .chev { inline-size: 18px; block-size: 18px; stroke-width: 3; color: var(--nds-text); }')
  })
})

describe('F26 F27 F30 F32 — the office composer in the panel (prototype chat.js:131-141, v2.css:546, :572-574)', () => {
  it('F26: the chosen customer chip inside its small menu is drawn chosen too', () => {
    const css = bare(read('../record-thread/composer/composer.css'))
    expect(css).toContain(".fw-rt-cx-audp[aria-pressed='true'],\n.fw-rt-cx-audmenu > button.fw-rt-cx-audp[aria-pressed='true'] {\n  background: var(--fw-aud-bg);")
  })
  it('F27: no Follow up chip in the PANEL (the message menu\'s Remind on your own message sets the same follow-up); the dock keeps it', () => {
    const composer = read('../record-thread/composer/view/Composer.tsx')
    expect(composer).toContain('const followUp = inPanel ? null : (props.followUp ?? null)')
    expect(composer).toContain('{toCustomer(draft.mode) && followUp}')
    expect(composer).not.toContain('{toCustomer(draft.mode) && props.followUp}')
  })
  it('F30 F32: the field writes in the chat\'s own size and keeps one 40 px line on a phone (it shares the line with the saved replies)', () => {
    const css = bare(read('../record-thread/composer/composer.css'))
    expect(css).toContain('.fw-cp .fw-rt-composer .fw-rt-cx-box textarea.fw-rt-cx-text {\n  font-size: inherit;\n}')
    expect(css).toContain('.fw-cp .fw-rt-cx-box > .fw-rtm {\n  flex-basis: 0;\n}')
  })
})
