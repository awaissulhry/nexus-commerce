import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { personToneClass, PICTURE_TONES, toneOfName } from './model'

/**
 * owr-b-62 (FINISH row 4; P ui.js:21 `avatar` + core.js:79-85) — the signed-in person's face in their OWN colour: the top bar's letters
 * (office and portal) and their own face in the chat take their name's colour, the same as their picture everywhere else.
 */
const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')

describe('owr-b-62: the person\'s own colour', () => {
  it('the shell\'s class is the name\'s own colour; one name, one colour', () => {
    expect(personToneClass('Sam Sales')).toBe(`fw-person-${toneOfName('Sam Sales')}`)
    expect(personToneClass('Sam Sales')).toBe(personToneClass('Sam Sales'))
    expect(personToneClass(null)).toBe('fw-person-slate')
  })

  it('every colour a name can have has its rule on the root (a window drawn outside the shell takes it too)', () => {
    const css = read('./person-tone.css')
    for (const tone of PICTURE_TONES) {
      expect(css, tone).toContain(`:root[data-fw-person='${tone}'] {\n  --fw-person-bg: var(--nds-grid-tone-${tone}-bg);\n  --fw-person-fg: var(--nds-grid-tone-${tone}-fg);\n  --fw-person-rule: var(--nds-grid-tone-${tone}-rule);\n}`)
    }
  })

  it('both shells carry it; the top bar\'s letters and the own chat face read it (pins)', () => {
    const office = read('../../shell/office/view/OfficeShellView.tsx')
    expect(office).toContain('<div className={`fw-office ${PHONE_TOUCH_CLASS} ${personToneClass(model.user.displayName)}`}>')
    expect(office).toContain('<div className={`fw-office fw-window ${PHONE_TOUCH_CLASS} ${personToneClass(model.user.displayName)}`}>')
    expect(read('../../portal/shell/view/PortalShellView.tsx')).toContain('<div className={`fw-portal ${PHONE_TOUCH_CLASS} ${personToneClass(model.person.displayName)}`}')
    expect(read('../../shell/office/office-shell.css')).toContain('background: var(--fw-person-bg, var(--nds-grid-tone-blue-bg));')
    const portal = read('../../portal/shell/portal-shell.css')
    expect(portal).toContain('background: var(--fw-person-bg, var(--nds-grid-tone-emerald-bg));')
    expect(portal).toContain('--fw-rt-tone-bg: var(--fw-person-bg, var(--nds-grid-tone-emerald-bg));')
    expect(read('../record-thread/parts/parts.css')).toContain('--fw-rt-tone-bg: var(--fw-person-bg, var(--nds-grid-tone-blue-bg));')
  })
})
