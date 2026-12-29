import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { ComponentType } from 'react'
import { describe, expect, it } from 'vitest'
import type { DesignScreen } from '../../../lib/design/design-screen'
import { LOCALES, type Locale } from '../../../lib/i18n/locales'
import { CATALOGUE } from '../../../lib/i18n/messages'
import { renderView, textOf } from '../../../lib/record-thread/parts/testing'
import { designScreen as meScreen } from '../../../areas/me/fixtures'
import { designScreen as approvalScreen } from '../../../links/approve/office/fixtures'
import { designScreen as portalScreen } from '../../../portal/signin/fixtures'
import { firstVisitProblems, problemsAfterTick } from '../../../portal/signin/model'
import { designScreen as linkScreen } from '../../../shell/links/fixtures'
import { designScreen as authScreen } from './fixtures'

/**
 * ds-controls 2026-12-19, PR-B (the Owner: "not aligning with the Nexus design system … especially on the login page or the
 * authenticator code page … make sure it is all fixed"): the sign-in pages are drawn with the design system's parts — the
 * authenticator code as the DS CodeInput, buttons held with their reason while the page works, the ends as the DS EndState,
 * the approval mail's sign-in laid out as /sign-in, the DS phone-touch sizes, a visible focus, and only tokens the DS has.
 */

const draw = <M,>(screen: DesignScreen<M>, id: string, locale: Locale = 'en'): string => {
  const found = screen.cases.find((item) => item.id === id)
  if (!found) throw new Error(`${screen.screen}: no case ${id}`)
  return renderView(screen.view as ComponentType<{ model: M }>, found.model, locale)
}
const words = (locale: Locale, namespace: string, key: string): string => {
  const text = CATALOGUE[locale][namespace]?.[key]
  if (text === undefined) throw new Error(`${locale} ${namespace}:${key} missing`)
  return text
}
const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')
/** The form's button as the server draws it: full width, and it waits until the page is awake (in whatever order the DS writes this down). */
const WAITING_BUTTON = /<button(?=[^>]* type="submit")(?=[^>]* disabled="")[^>]* class="nds-btn primary block"/
/** One CSS rule's body (the first rule whose selector list ends with `selector`). */
const rule = (css: string, selector: string): string => {
  const at = css.indexOf(`${selector} {`)
  if (at < 0) throw new Error(`no rule ${selector}`)
  return css.slice(at, css.indexOf('}', at))
}
const CODE_BOXES = /class="nds-code-cell"/g

describe('the office authenticator code (SCR-001 code; design shell.signin: "Six boxes … auto-submits on the sixth digit")', () => {
  it('is the DS CodeInput — six boxes over ONE real input — in both languages, with the page\'s own label and hint', () => {
    for (const locale of LOCALES) {
      const html = draw(authScreen, 'code', locale)
      expect(html, locale).toContain('class="nds-code"')
      expect(html.match(CODE_BOXES), locale).toHaveLength(6)
      expect(html, locale).toContain('name="code"')
      expect(html, locale).not.toMatch(/maxlength="8"/i)
      expect(textOf(html), locale).toContain(words(locale, 'auth', 'code.app'))
      expect(textOf(html), locale).toContain(words(locale, 'auth', 'code.appHint'))
    }
  })

  it('a recovery code keeps its plain field (letters and a dash, up to 16), and the way back to the app', () => {
    const html = draw(authScreen, 'code-recovery')
    expect(html).not.toContain('class="nds-code"')
    expect(html).toContain('name="recovery-code"')
    expect(html).toMatch(/maxlength="16"/i)
    expect(textOf(html)).toContain(words('en', 'auth', 'code.useApp'))
    expect(textOf(draw(authScreen, 'code'))).toContain(words('en', 'auth', 'code.useRecovery'))
  })

  it('a wrong code is said under the boxes (empty for the next try), not in a banner above the form', () => {
    for (const locale of LOCALES) {
      const html = draw(authScreen, 'code-wrong', locale)
      expect(html, locale).toContain('nds-code-error')
      expect(textOf(html), locale).toContain(words(locale, 'auth', 'problem.wrongCode'))
      expect(html, locale).not.toContain('nds-banner')
      expect(html, locale).not.toContain('data-filled="true"')
    }
    // Every other refusal stays above the form.
    expect(draw(authScreen, 'sign-in-wrong')).toContain('nds-banner danger')
  })
})

describe('the office sign-in behaves like the portal\'s', () => {
  it('a button that waits is HELD with its reason (focusable, said), never greyed out', () => {
    for (const id of ['sign-in-busy', 'invite-busy']) {
      const html = draw(authScreen, id)
      expect(html, id).toContain(`aria-description="${words('en', 'auth', 'busy')}"`)
      expect(html, id).not.toMatch(/\sdisabled=""/)
    }
    expect(read('./view/OfficeAuthView.tsx')).not.toContain('disabled={')
  })

  it('the main button fills the column, held or not (the DS block, its words centred as on the portal)', () => {
    // As the server draws it: it waits until the page is awake (lib/forms/SubmitButton).
    expect(draw(authScreen, 'sign-in')).toMatch(WAITING_BUTTON)
    expect(draw(authScreen, 'sign-in-busy')).toContain('class="nds-btn primary block"')
    expect(rule(read('./auth.css'), '.fw-auth-actions .nds-btn.block')).toMatch(/justify-content: center;\s*text-align: center;/)
  })

  it('the ends are the DS EndState, its headline the page\'s one h1 — no banner in a card', () => {
    const ends: Array<[string, string]> = [
      ['forgot-sent', 'forgotSent.title'],
      ['reset-done', 'resetDone.title'],
      ['reset-invalid', 'link.resetInvalid.title'],
      ['invite-expired', 'link.inviteInvalid.title'],
      ['invite-done', 'inviteDone.title'],
      ['invite-done-required', 'inviteDone.title'],
      ['invite-done-no-role', 'inviteDone.title'],
      ['invite-joined', 'inviteJoined.title'],
      ['link-missing', 'link.missing.title'],
    ]
    for (const locale of LOCALES) {
      for (const [id, title] of ends) {
        const html = draw(authScreen, id, locale)
        expect(html, `${locale} ${id}`).toContain('class="nds-endstate"')
        expect(html.match(/<h1\b/g), `${locale} ${id}`).toHaveLength(1)
        expect(html, `${locale} ${id}`).toMatch(new RegExp(`<h1[^>]*class="nds-endstate-title"[^>]*>${words(locale, 'auth', title).replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/'/g, '&#x27;')}</h1>`))
        expect(html, `${locale} ${id}`).not.toContain('nds-banner')
        expect(html, `${locale} ${id}`).not.toContain('nds-card')
      }
    }
    // The authenticator offer keeps both choices (only "Set up" when the role needs it).
    expect(textOf(draw(authScreen, 'invite-done'))).toContain(words('en', 'auth', 'inviteDone.later'))
    expect(textOf(draw(authScreen, 'invite-done-required'))).not.toContain(words('en', 'auth', 'inviteDone.later'))
  })

  it('the code\'s boxes and the ends speak the page\'s language: the sign-in layout loads the DS words', () => {
    expect(read('../layout.tsx')).toContain("messagesFor(locale, ['auth', 'ds-words'])")
  })

  it('on a phone every control is a 44 px target: the page carries the DS phone-touch class (desktop unchanged)', () => {
    expect(draw(authScreen, 'sign-in')).toContain('class="fw-auth nds-phone-touch"')
    expect(draw(authScreen, 'reset-done')).toContain('class="fw-auth nds-phone-touch"')
  })

  it('the "F" tile is the DS text on the primary fill, readable in dark (white on the pale dark-theme blue read about 2:1)', () => {
    const mark = rule(read('./auth.css'), '.fw-auth-mark')
    expect(mark).toContain('color: var(--nds-text-inverse);')
    expect(mark).not.toContain('--nds-white')
    expect(rule(read('../../../shell/office/office-shell.css'), '.fw-topbar-brand .logo')).toContain('color: var(--nds-text-inverse);')
  })
})

describe('My profile › Authenticator set-up (SCR-007): the same six boxes', () => {
  it('the code from the app is the DS CodeInput; a wrong code is said under the boxes', () => {
    for (const locale of LOCALES) {
      const html = draw(meScreen, 'setup', locale)
      expect(html, locale).toContain('class="nds-code"')
      expect(html.match(CODE_BOXES), locale).toHaveLength(6)
      expect(html, locale).not.toMatch(/maxlength="8"/i)
      const wrong = draw(meScreen, 'setup-wrong', locale)
      expect(wrong, locale).toContain('nds-code-error')
      expect(textOf(wrong), locale).toContain(words(locale, 'me', 'problem.wrongCode'))
    }
  })
})

describe('the sign-in inside the approval mail looks like /sign-in (SCR-198-office)', () => {
  it('the main button full width, "Forgot your password?" a centred link button, no required marks', () => {
    const html = draw(approvalScreen, 'sign-in')
    expect(html).toMatch(WAITING_BUTTON)
    const links = html.slice(html.indexOf('class="fw-ap-signin-links"'))
    expect(links).toMatch(/^class="fw-ap-signin-links"><a (href="\/forgot-password" class="nds-btn link"|class="nds-btn link" href="\/forgot-password")>/)
    expect(html).not.toContain('class="req"')
    expect(html).not.toContain('nds-btn quiet')
  })

  it('a refusal is the banner\'s sentence, as /sign-in says it', () => {
    const html = draw(approvalScreen, 'sign-in-refused')
    expect(html).toContain('nds-banner-desc')
    expect(html).not.toContain('nds-banner-title')
  })

  it('the code step: the other ways as /sign-in orders and draws them (recovery code first, then back), centred links', () => {
    const html = draw(approvalScreen, 'code')
    const links = html.slice(html.indexOf('class="fw-ap-signin-links"'))
    expect(links.indexOf('href="/sign-in"')).toBeGreaterThan(-1)
    expect(links.indexOf('href="/sign-in"')).toBeLessThan(links.indexOf('<button'))
    expect(links.match(/class="nds-btn link"/g)).toHaveLength(2)
    expect(html).not.toContain('nds-btn quiet')
  })

  it('the approve page\'s error text is the DS danger TEXT (the danger fill is about 3.9:1 on white)', () => {
    const css = read('../../../links/approve/approve.css')
    expect(rule(css, '.fw-ap-error')).toContain('color: var(--nds-danger-text);')
    expect(rule(css, '.fw-ap-signin-actions .nds-btn.block')).toMatch(/justify-content: center;\s*text-align: center;/)
  })
})

describe('the portal sign-in and the link frame', () => {
  it('ticking the terms box takes "accept the terms" away at once; the name\'s problem stays; an untick brings nothing back', () => {
    const both = firstVisitProblems({ displayName: ' ', accepted: false })
    expect(problemsAfterTick(both, true)).toEqual({ name: 'required' })
    expect(problemsAfterTick({ terms: 'required' }, true)).toEqual({})
    expect(problemsAfterTick(both, false)).toBe(both)
    expect(problemsAfterTick({}, false)).toEqual({})
    const view = read('../../../portal/signin/view/PortalSignInView.tsx')
    expect(view).toContain('setChecked(problemsAfterTick(problems, on))')
  })

  it('on a phone every control is a 44 px target: the portal sign-in and every link page carry the DS phone-touch class', () => {
    expect(draw(portalScreen, 'first-visit')).toMatch(/class="fw-psi nds-phone-touch"/)
    expect(draw(linkScreen, 'valid')).toMatch(/class="fw-link nds-phone-touch"/)
    expect(draw(approvalScreen, 'sign-in')).toMatch(/class="fw-link nds-phone-touch"/)
  })
})

describe('focus you can see, and only tokens the DS has', () => {
  const DS_FOCUS = /outline: 2px solid var\(--nds-text\);\s*outline-offset: 1px;\s*box-shadow: var\(--nds-focus-ring\);/
  it('the terms text, the measurements tick row and photo tiles, and the file rows show the DS focus look', () => {
    expect(rule(read('../../../portal/signin/signin.css'), '.fw-psi-terms-text:focus-visible')).toMatch(DS_FOCUS)
    const measure = read('../../../links/measure/measure.css')
    expect(rule(measure, '.fw-ms-tick:focus-visible')).toMatch(DS_FOCUS)
    expect(rule(measure, '.fw-ms-tile:focus-visible')).toMatch(DS_FOCUS)
    expect(rule(read('../../../links/file/file-link.css'), '.fw-fl-file.is-focus')).toMatch(DS_FOCUS)
  })

  it('the measurements and supplier-questionnaire pages use only tokens packages/ui defines (the measured zone is filled again)', () => {
    const uiStyles = fileURLToPath(new URL('../../../../../../packages/ui/src', import.meta.url))
    const defined = new Set<string>()
    const walk = (dir: string) => {
      for (const name of readdirSync(dir)) {
        const path = join(dir, name)
        if (statSync(path).isDirectory()) walk(path)
        else if (name.endsWith('.css')) for (const [, token] of readFileSync(path, 'utf8').matchAll(/(--nds-[a-z0-9-]+)\s*:/g)) defined.add(token)
      }
    }
    walk(uiStyles)
    for (const file of ['../../../links/measure/measure.css', '../../../links/onboard/onboard.css']) {
      const used = [...new Set([...read(file).matchAll(/var\((--nds-[a-z0-9-]+)/g)].map(([, token]) => token))]
      expect(used.filter((token) => !defined.has(token)), file).toEqual([])
    }
    expect(rule(read('../../../links/measure/measure.css'), '.fw-ms-figure-zone')).toContain('fill: var(--nds-primary-soft);')
  })
})

describe('an invitation mailed from the factory’s own mailbox asks the code the office told', () => {
  it('has the field and says where the code comes from; without a code to ask there is none', () => {
    for (const locale of ['en', 'it'] as const) {
      const html = draw(authScreen, 'invite-code', locale)
      expect(html).toContain('name="office-code"')
      expect(html).toContain(words(locale, 'auth', 'newPassword.code'))
      expect(html).toContain(words(locale, 'auth', 'newPassword.codeHint'))
      expect(draw(authScreen, 'invite', locale)).not.toContain('office-code')
    }
    expect(draw(authScreen, 'invite-code-wrong')).toContain(words('en', 'auth', 'problem.officeCode'))
  })
})
