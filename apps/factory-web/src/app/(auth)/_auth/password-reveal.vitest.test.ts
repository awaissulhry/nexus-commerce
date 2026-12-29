import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { ComponentType } from 'react'
import { describe, expect, it } from 'vitest'
import { PASSWORD_INPUT_LABELS } from '@nexus/ui/primitives'
import type { DesignScreen } from '../../../lib/design/design-screen'
import { dsWordsFor } from '../../../lib/i18n/ds-parts'
import { LOCALES, type Locale } from '../../../lib/i18n/locales'
import { renderView } from '../../../lib/record-thread/parts/testing'
import { designScreen as previewScreen } from '../../../areas/compliance/techfiles/link/fixtures'
import { designScreen as meScreen } from '../../../areas/me/fixtures'
import { designScreen as approvalScreen } from '../../../links/approve/office/fixtures'
import { designScreen as fileScreen } from '../../../links/file/fixtures'
import { designScreen as portalScreen } from '../../../portal/signin/fixtures'
import { designScreen as authScreen } from './fixtures'

/**
 * ds-controls 2026-12-19, PR-E (the Owner: "make sure it is all fixed"): every Factory password field is the DS PasswordInput
 * (design "Password (show/hide)": the eye inside the field, a toggle named in the page's language) with its name, its
 * autocomplete and its form's ref kept; the sign-in pages' fields sit in the DS phone-touch area (44 px, 16 px text on a
 * phone, so iPhone does not zoom); the portal's main button reads as one set with the six code boxes; the Confirm row's
 * phone radios sit in the middle of their 44 px row.
 */

const draw = <M,>(screen: DesignScreen<M>, id: string, locale: Locale = 'en'): string => {
  const found = screen.cases.find((item) => item.id === id)
  if (!found) throw new Error(`${screen.screen}: no case ${id}`)
  return renderView(screen.view as ComponentType<{ model: M }>, found.model, locale)
}
const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')
/** One CSS rule's body (the first rule whose selector list ends with `selector`). */
const rule = (css: string, selector: string): string => {
  const at = css.indexOf(`${selector} {`)
  if (at < 0) throw new Error(`no rule ${selector}`)
  return css.slice(at, css.indexOf('}', at))
}

interface Drawn {
  field: string
  input: string
  eye: string
}
/** Each DS password field in the markup: the bordered field, its input and the eye inside the border. */
const passwordFields = (html: string): Drawn[] =>
  [...html.matchAll(/<span class="(nds-field[^"]*\bnds-field-password\b[^"]*)">(<input[^>]*>)<span class="trail">(<button[^>]*>)/g)].map(([, field, input, eye]) => ({
    field: field!,
    input: input!,
    eye: eye!,
  }))
const attr = (tag: string, name: string): string | null => tag.match(new RegExp(`\\s${name}="([^"]*)"`))?.[1] ?? null

/** One case of a design screen, drawn in a language. */
const at =
  <M,>(screen: DesignScreen<M>, id: string) =>
  (locale: Locale = 'en'): string =>
    draw(screen, id, locale)
/** [where, the case, the fields as [name, autocomplete] in order] — every password field the Factory draws. */
const FIELDS: ReadonlyArray<readonly [string, (locale?: Locale) => string, ReadonlyArray<readonly [string | null, string | null]>]> = [
  ['office sign-in', at(authScreen, 'sign-in'), [['password', 'current-password']]],
  ['forced new password', at(authScreen, 'change'), [['new-password', 'new-password'], ['repeat-password', 'new-password']]],
  ['password reset', at(authScreen, 'reset'), [['new-password', 'new-password'], ['repeat-password', 'new-password']]],
  ['invitation', at(authScreen, 'invite'), [['new-password', 'new-password'], ['repeat-password', 'new-password']]],
  ['My profile › password', at(meScreen, 'password-open'), [['current-password', 'current-password'], ['new-password', 'new-password'], ['repeat-password', 'new-password']]],
  ['My profile › switch off two-factor', at(meScreen, 'disable'), [['current-password', 'current-password']]],
  ['approval mail sign-in', at(approvalScreen, 'sign-in'), [[null, 'current-password']]],
  ['file link', at(fileScreen, 'password'), [[null, 'off']]],
  ['file link preview (office)', at(previewScreen, 'password'), [[null, null]]],
]

describe('every password field is the DS PasswordInput (design "Password (show/hide)")', () => {
  it('the eye inside the field, a toggle (not pressed, never a submit) — and no bare password input is left', () => {
    for (const [where, drawn, expected] of FIELDS) {
      const html = drawn()
      const fields = passwordFields(html)
      expect(fields.map(({ input }) => [attr(input, 'name'), attr(input, 'autoComplete')]), where).toEqual(expected)
      expect(html.match(/<input[^>]*type="password"/g), where).toHaveLength(expected.length)
      for (const { input, eye } of fields) {
        expect(attr(input, 'type'), where).toBe('password')
        expect(attr(eye, 'type'), where).toBe('button')
        expect(attr(eye, 'aria-label'), where).toBe(PASSWORD_INPUT_LABELS.show)
        expect(attr(eye, 'aria-pressed'), where).toBe('false')
        expect(eye, where).toContain('nds-field-reveal')
      }
    }
  })

  it('the eye is named in the page language (the ds-words catalogue): "Mostra password" on an Italian page', () => {
    expect(dsWordsFor('en').passwordInput.show).toBe(PASSWORD_INPUT_LABELS.show)
    expect(dsWordsFor('it').passwordInput.show).toBe('Mostra password')
    for (const [where, drawn] of FIELDS) {
      for (const locale of LOCALES) {
        for (const { eye } of passwordFields(drawn(locale))) expect(attr(eye, 'aria-label'), `${where} ${locale}`).toBe(dsWordsFor(locale).passwordInput.show)
      }
    }
  })

  it('keeps each form as it was: the field ids and refs the forms focus, the read-only file link while held, the preview read-only', () => {
    expect(attr(passwordFields(draw(approvalScreen, 'sign-in'))[0]!.input, 'id')).toBe('fw-ap-signin-password')
    expect(passwordFields(draw(fileScreen, 'password-held'))[0]!.input).toContain('readOnly=""')
    expect(passwordFields(draw(previewScreen, 'password'))[0]!.field).toBe('nds-field sm nds-field-password')
    const auth = read('./view/OfficeAuthView.tsx')
    expect(auth).toContain("<PasswordInput ref={fields.bind('password')} name=\"password\" autoComplete=\"current-password\"")
    expect(auth).toContain("<PasswordInput ref={bind('password')} name=\"new-password\" autoComplete=\"new-password\"")
    expect(auth).toContain("<PasswordInput ref={bind('confirmation')} name=\"repeat-password\" autoComplete=\"new-password\"")
    const me = read('../../../areas/me/view/MyProfileView.tsx')
    for (const name of ['current', 'password', 'confirmation']) expect(me).toContain(`<PasswordInput ref={fields.bind('${name}')}`)
  })

  it('the file link drops its own Show / Hide button (the eye in the field does it)', () => {
    for (const locale of LOCALES) {
      const html = draw(fileScreen, 'password-typed', locale)
      expect(passwordFields(html), locale).toHaveLength(1)
      expect(html, locale).not.toMatch(/>(?:Show|Hide|Mostra|Nascondi)<\/button>/)
    }
  })

  it('the password an office sets on a payroll link (inside a window) is the DS PasswordInput too', () => {
    expect(read('../../../areas/people/payroll/view/dialogs.tsx')).toContain('<PasswordInput autoComplete="new-password" value={draft.password} maxLength={LINK_PASSWORD.maxLength}')
  })

  it('no Factory screen draws a password field of its own (a plain Input of type password)', () => {
    const src = fileURLToPath(new URL('../../../', import.meta.url))
    const found: string[] = []
    const walk = (dir: string) => {
      for (const name of readdirSync(dir)) {
        const path = join(dir, name)
        if (statSync(path).isDirectory()) walk(path)
        else if (name.endsWith('.tsx') && /type=(?:"password"|\{[^}]*'password'[^}]*\})/.test(readFileSync(path, 'utf8'))) found.push(path.slice(src.length))
      }
    }
    walk(src)
    expect(found).toEqual([])
  })
})

describe('the sign-in pages on a phone: every field in the DS phone-touch area (44 px, 16 px text: no iPhone zoom)', () => {
  const patterns = readFileSync(fileURLToPath(new URL('../../../../../../packages/ui/src/styles/patterns.css', import.meta.url)), 'utf8')
  const phone = patterns.slice(patterns.indexOf('@media (max-width: 760px) {'))

  it('the DS gives a field in the area 44 px, 16 px text and a 44 px eye (the console tier alone stays 13 px)', () => {
    expect(rule(phone, '.nds-phone-touch .nds-field > input')).toContain('min-height: 44px;')
    expect(rule(phone, ":is(.nds-phone-touch, [data-density='comfortable']) :is(.nds-field > input, .nds-select select, .nds-textarea, .nds-taginput-field > input, .nds-combo-search input, .nds-nstep > input)")).toContain(
      'font-size: max(16px, var(--nds-density-font-body));',
    )
    expect(rule(phone, '.nds-phone-touch .nds-field > .trail .nds-tbtn')).toContain('width: 44px;')
  })

  it('office sign-in, code, forced change, forgot, reset and invitation: the page root is the area, every field the DS size', () => {
    for (const id of ['sign-in', 'code-recovery', 'change', 'forgot', 'reset', 'invite']) {
      for (const locale of LOCALES) {
        const html = draw(authScreen, id, locale)
        expect(html.startsWith('<div class="fw-auth nds-phone-touch">'), `${id} ${locale}`).toBe(true)
        expect(html, `${id} ${locale}`).toMatch(/<span class="nds-field[^"]*"><input/)
        // `sm` / `xs` fields put 16 px text in a 28 px box (the Commerce look of PR-A): the sign-in fields are the default size.
        expect(html, `${id} ${locale}`).not.toMatch(/class="nds-field (?:sm|xs)\b/)
      }
    }
  })

  it('the approval mail sign-in, the file link and the portal sign-in: their fields inside the area too', () => {
    const cases: Array<[string, string]> = [
      [draw(approvalScreen, 'sign-in'), 'fw-link nds-phone-touch'],
      [draw(fileScreen, 'password'), 'fw-link nds-phone-touch'],
      [draw(portalScreen, 'email'), 'fw-psi nds-phone-touch'],
      [draw(portalScreen, 'first-visit'), 'fw-psi nds-phone-touch'],
    ]
    for (const [html, area] of cases) {
      const at = html.indexOf(`class="${area}"`)
      expect(at, area).toBeGreaterThan(-1)
      expect(at, area).toBeLessThan(html.indexOf('<input'))
      expect(html, area).not.toMatch(/class="nds-field (?:sm|xs)\b/)
    }
  })
})

describe('the portal sign-in: the main button and the six code boxes read as one set (H-C D1)', () => {
  it('every step\'s main button is the DS large button at the tier\'s main-action height, the height the code boxes are drawn from', () => {
    // (A held button is drawn as type="button" with its reason: the code step's waits for the sixth digit.)
    for (const id of ['email', 'code', 'code-wrong', 'link', 'first-visit']) {
      const html = draw(portalScreen, id)
      expect(html, id).toMatch(/<button(?=[^>]* type="(?:submit|button)")[^>]* class="nds-btn primary lg block"/)
      expect(html, id).not.toContain('class="nds-btn primary block"')
    }
    expect(rule(read('../../../portal/signin/signin.css'), '.fw-psi-actions .nds-btn.block')).toContain('min-height: var(--nds-density-control-h-primary);')
    const cells = readFileSync(fileURLToPath(new URL('../../../../../../packages/ui/src/components/CodeInput/codeInput.css', import.meta.url)), 'utf8')
    // ds-look-end 4.3: ONE token, no multiplier (the boxes were × 1.1: 52.8 px over the 48 px button)
    expect(cells).toContain('height: var(--nds-density-control-h-primary);')
  })
})

describe('the Confirm row on a phone: each radio in the middle of its 44 px row', () => {
  it('padding as the DS phone-touch tick row, not a 44 px box with the radio at its top', () => {
    const css = read('../../../areas/sales/orders/confirm-row/view/confirm-lines.css')
    const radios = css.slice(css.indexOf('.fw-cr-radios .nds-radio {'), css.indexOf('}', css.indexOf('.fw-cr-radios .nds-radio {')))
    expect(radios).toContain('min-height: 44px;')
    expect(radios).toContain('padding-block: max(0px, calc((44px - 1lh) / 2));')
    const patterns = readFileSync(fileURLToPath(new URL('../../../../../../packages/ui/src/styles/patterns.css', import.meta.url)), 'utf8')
    expect(rule(patterns, '.nds-phone-touch .nds-check')).toContain('padding-block: max(0px, calc((44px - 1lh) / 2));')
  })
})
