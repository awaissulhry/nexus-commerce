import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import type { ComponentType } from 'react'
import { describe, expect, it } from 'vitest'
import type { DesignScreen } from '../../../lib/design/design-screen'
import { LOCALES, type Locale } from '../../../lib/i18n/locales'
import { renderView } from '../../../lib/record-thread/parts/testing'
import { designScreen as meScreen } from '../../../areas/me/fixtures'
import { designScreen as approvalScreen } from '../../../links/approve/office/fixtures'
import { designScreen as claimScreen } from '../../../links/claim/fixtures'
import { designScreen as portalScreen } from '../../../portal/signin/fixtures'
import { designScreen as authScreen } from './fixtures'

/**
 * ds-controls 2026-12-19, the END LOOK (design/ds-controls-2026-12-19/LOOK-END.md; the Owner: "find all those imperfections first and
 * make sure it is all fixed"): the nine small faults it left — 1.7 the claim link's radio 3 px above its title, 2.5 the office code boxes
 * 32 × 40 under 44 px buttons on a phone, 3.3 My profile's 13 px / 32 px password fields on a phone, 4.3 the portal's 52.8 px code boxes
 * over a 48 px button, 5.7 the 24 px designer chip on a phone, 6.1 the squeezed hourglass, 6.2 the portal first visit's 32 px field beside
 * a 48 px button, 6.3 two hint sizes on that step, 6.4 the approval mail's sign-in in two thirds of its card — and the same faults found
 * elsewhere (the field-type gallery's picture in a card title, icons in five more flex lists, the portal e-mail field). No browser here:
 * the markup the views draw and the rules the style sheets hold.
 */

const draw = <M,>(screen: DesignScreen<M>, id: string, locale: Locale = 'en'): string => {
  const found = screen.cases.find((item) => item.id === id)
  if (!found) throw new Error(`${screen.screen}: no case ${id}`)
  return renderView(screen.view as ComponentType<{ model: M }>, found.model, locale)
}
const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')
const readUi = (path: string) => readFileSync(fileURLToPath(new URL(`../../../../../../packages/ui/src/${path}`, import.meta.url)), 'utf8')
const bare = (css: string) => css.replace(/\/\*[\s\S]*?\*\//g, '')
/** One CSS rule's body (the first rule whose selector list ends with `selector`). */
const rule = (css: string, selector: string): string => {
  const at = css.indexOf(`${selector} {`)
  if (at < 0) throw new Error(`no rule ${selector}`)
  return css.slice(at, css.indexOf('}', at))
}
/** The text of every `@media (max-width: 760px)` block (comments out). */
const phoneBlocks = (css: string): Array<[number, number]> => {
  const out: Array<[number, number]> = []
  let at = css.indexOf('@media (max-width: 760px) {')
  while (at >= 0) {
    let depth = 0
    let end = at
    for (let i = css.indexOf('{', at); i < css.length; i++) {
      if (css[i] === '{') depth++
      else if (css[i] === '}' && --depth === 0) {
        end = i
        break
      }
    }
    out.push([at, end])
    at = css.indexOf('@media (max-width: 760px) {', end)
  }
  return out
}

describe('1.7 — the claim link\'s choice cards: the radio, the icon and the title\'s first line share one centre', () => {
  const css = bare(read('../../../links/claim/claim.css'))
  it('the icon stays in the title (the look kept: radio, icon, words, the description under them) in a ONE-line box', () => {
    for (const locale of LOCALES) {
      const html = draw(claimScreen, 'start', locale)
      const cards = html.match(/<label class="nds-radiocard[^"]*"><input type="radio"[^>]*\/?><span class="rc-body"><span class="rc-title"><span class="fw-claimlink-choice"><span class="fw-claimlink-choice-icon"><svg/g) ?? []
      expect(cards.length, locale).toBeGreaterThanOrEqual(2)
      expect(cards.length, locale).toBe((html.match(/name="fw-prodcall-type"/g) ?? []).length)
    }
    expect(rule(css, '.fw-claimlink-choice')).toMatch(/display: flex;\s*align-items: flex-start;/)
    expect(rule(css, '.fw-claimlink-choice-icon')).toMatch(/display: inline-flex;\s*flex: none;\s*align-items: center;\s*height: 1lh;/)
    expect(rule(css, '.fw-claimlink-choice-icon > svg')).toContain('flex: none;')
    expect(css).not.toMatch(/\.fw-claimlink-choice \{\s*display: inline-flex;/)
  })
  it('the DS centres the radio on 1lh of the title\'s size, the line the icon\'s box now keeps', () => {
    const ds = bare(readUi('styles/primitives.css'))
    expect(ds).toContain('margin-block: calc((1lh - var(--nds-check-size)) / 2);')
    expect(rule(ds, '.nds-radiocard > input')).toContain('font-size: var(--nds-font-size-base);')
    expect(rule(ds, '.nds-radiocard .rc-title')).toContain('font-size: var(--nds-font-size-base);')
  })
})

describe('1.7, same family — the field-type gallery (Admin › Fields): the 32 px picture is the DS card\'s leading tile', () => {
  it('not inside the title (a 32 px line put the radio 7 px above the words); the title is the words alone', () => {
    // (the DS Modal draws nothing on the server: the dialog's source)
    const view = read('../../../areas/admin/fields/view/FieldDialog.tsx')
    const card = view.slice(view.indexOf('<RadioCard'), view.indexOf('/>', view.indexOf("description={t(`typeHint.${type}`)}")))
    expect(card).toMatch(/leading=\{\s*<span className="fw-flds-type-picture" aria-hidden>\s*<Icon size=\{20\} aria-hidden \/>\s*<\/span>\s*\}/)
    expect(card).toContain('title={t(`type.${type}`)}')
    expect(card).not.toMatch(/title=\{\s*<span/)
    // the DS tile: its own box, on the card's middle
    expect(rule(bare(readUi('styles/primitives.css')), '.nds-radiocard > .rc-lead')).toMatch(/display: inline-flex;\s*flex: none;\s*align-self: center;/)
  })
})

describe('2.5 + 3.3 — the office code page and My profile on a phone: 44 px boxes, 16 px / 44 px fields, a 44 px eye', () => {
  const patterns = bare(readUi('styles/patterns.css'))
  it('the DS phone-touch area gives the six code boxes 44 px (their proportion kept); the comfortable tier\'s 48 px stay', () => {
    const blocks = phoneBlocks(patterns).map(([from, to]) => patterns.slice(from, to))
    const box = blocks.map((block) => (block.includes('.nds-phone-touch .nds-code-cell {') ? rule(block, '.nds-phone-touch .nds-code-cell') : '')).join('')
    expect(box).toContain('min-width: calc(44px * 0.86);')
    expect(box).toContain('min-height: 44px;')
  })
  it('every phone-touch rule of the DS sits under the 760 px breakpoint: a desktop draws My profile as before', () => {
    const blocks = phoneBlocks(patterns)
    let at = patterns.indexOf('.nds-phone-touch')
    let seen = 0
    while (at >= 0) {
      expect(blocks.some(([from, to]) => at > from && at < to), `patterns.css @${at}`).toBe(true)
      seen++
      at = patterns.indexOf('.nds-phone-touch', at + 1)
    }
    expect(seen).toBeGreaterThan(10)
    for (const sheet of ['styles/primitives.css', 'styles/components.css', 'components/CodeInput/codeInput.css']) expect(bare(readUi(sheet)), sheet).not.toContain('.nds-phone-touch')
  })
  it('the office code step is in the area (the boxes inside it)', () => {
    for (const locale of LOCALES) {
      const html = draw(authScreen, 'code', locale)
      expect(html.startsWith('<div class="fw-auth nds-phone-touch">'), locale).toBe(true)
      expect(html.indexOf('class="nds-code-cell"'), locale).toBeGreaterThan(0)
    }
  })
  it('My profile is ONE phone-touch area: the password fields, the eye, the code boxes and every card inside it', () => {
    for (const id of ['normal', 'password-open', 'password-fields', 'password-wrong', 'setup', 'setup-wrong', 'disable']) {
      for (const locale of LOCALES) {
        const html = draw(meScreen, id, locale)
        // (the design draws the office shell around the page: the area starts at the page's root)
        const area = html.indexOf('<div class="fw-omine nds-phone-touch">')
        expect(area, `${id} ${locale}`).toBeGreaterThan(-1)
        const page = html.slice(area)
        for (const part of ['type="password"', 'class="nds-code-cell"']) expect(html.indexOf(part) === -1 || html.indexOf(part) > area, `${id} ${locale} ${part}`).toBe(true)
        expect(page, `${id} ${locale}`).not.toMatch(/class="nds-field (?:sm|xs)\b/)
      }
    }
    for (const id of ['password-open', 'disable']) expect(draw(meScreen, id), id).toMatch(/<span class="nds-field[^"]*"><input[^>]*type="password"[^>]*\/?><span class="trail">/)
    expect(draw(meScreen, 'setup').match(/class="nds-code-cell"/g)).toHaveLength(6)
  })
})

describe('4.3 — the portal\'s six code boxes and the main button under them: one height from ONE token', () => {
  it('both are --nds-density-control-h-primary (48 px on the comfortable tier; the boxes were × 1.1, 52.8 px)', () => {
    const cells = rule(bare(readUi('components/CodeInput/codeInput.css')), '.nds-code-cell')
    expect(cells).toContain('height: var(--nds-density-control-h-primary);')
    expect(cells).not.toContain('* 1.1')
    // the console keeps its 40 px floor (30 px tier): Commerce's step-up boxes are unchanged
    expect(cells).toContain('min-height: var(--nds-space-40);')
    expect(rule(bare(read('../../../portal/signin/signin.css')), '.fw-psi-actions .nds-btn.block')).toContain('min-height: var(--nds-density-control-h-primary);')
    for (const locale of LOCALES) {
      const html = draw(portalScreen, 'code', locale)
      expect(html.match(/class="nds-code-cell"/g), locale).toHaveLength(6)
      expect(html, locale).toMatch(/class="nds-btn primary lg block"/)
    }
  })
})

describe('5.7 — the designer chip in a portal thread: a 44 px target on a phone, the same 24 px look', () => {
  const css = bare(read('../../../lib/record-thread/partner/partner.css'))
  it('a box centred on the chip takes the tap under the DS sheet breakpoint; the chip itself keeps its size', () => {
    const blocks = phoneBlocks(css).map(([from, to]) => css.slice(from, to))
    const hit = blocks.find((block) => block.includes('.fw-rtp .fw-rtp-designer::before {'))
    expect(hit).toBeDefined()
    expect(rule(hit!, '.fw-rtp .fw-rtp-designer')).toContain('position: relative;')
    const before = rule(hit!, '.fw-rtp .fw-rtp-designer::before')
    for (const line of ["content: '';", 'position: absolute;', 'top: 50%;', 'left: 50%;', 'width: max(100%, 44px);', 'height: max(100%, 44px);', 'transform: translate(-50%, -50%);']) {
      expect(before).toContain(line)
    }
    // no bigger look: nothing in the partner face sizes the chip
    expect(css).not.toMatch(/fw-rtp-designer[^{]*\{[^}]*(?:min-)?height:\s*44px/)
  })
})

describe('6.1 — an icon beside words that wrap keeps its size (a flex item shrinks by default)', () => {
  it('the Confirm window\'s icon beside an open detail', () => {
    expect(bare(read('../../../lib/order-draft/order-draft.css'))).toMatch(/\.fw-od-dialog \.fw-yl \.fw-od-notes > li > svg \{\s*flex: none;\s*\}/)
    // The open details stand in the DS banner now ("Good to know"), no longer as a list of their own: its icon keeps its size.
    expect(read('../../../areas/sales/orders/draft/view/ConfirmQuestions.tsx')).toMatch(/stillOpen\.length > 0 \? <Banner className="fw-cf-note" tone="info"/)
    expect(rule(bare(readUi('styles/components.css')), '.nds-banner-icon')).toContain('flex-shrink: 0;')
  })
  it('the same family: five more lists of an icon and words (flex rows that do not wrap)', () => {
    const lists: Array<[string, string]> = [
      ['../../../areas/sales/orders/record/view/overview/flow-parts.css', '.fw-flow-text-files li > svg'],
      ['../../../areas/sales/service/service.css', '.fw-svc-chain > li > svg'],
      ['../../../areas/warehouse/shipments/queue/shared/depth.css', '.fw-shd-problems > li > svg'],
      ['../../../portal/supplier/jobs/jobs.css', '.fw-pjob-docs > li > svg'],
      ['../../../record-panels/tasks/tasks.css', '.fw-rtask-receipt li > svg'],
    ]
    for (const [sheet, selector] of lists) expect(rule(bare(read(sheet)), selector), sheet).toContain('flex: none;')
    expect(bare(read('../../../portal/supplier/jobs/jobs.css'))).toMatch(/\.fw-pjob-photos > li > svg,\s*\.fw-pjob-docs > li > svg \{\s*flex: none;/)
  })
})

describe('6.2 — the portal sign-in\'s fields: the DS touch field on every width, beside the 48 px main button', () => {
  it('the first visit\'s name and step 1\'s e-mail are `Input touch` (44 px inside the edge; the 16 px text on a phone stays)', () => {
    for (const locale of LOCALES) {
      expect(draw(portalScreen, 'first-visit', locale), locale).toMatch(/<span class="nds-field touch"><input[^>]*name="name"/)
      expect(draw(portalScreen, 'email', locale), locale).toMatch(/<span class="nds-field touch"><input[^>]*type="email"/)
    }
    const ds = bare(readUi('styles/primitives.css'))
    expect(rule(ds, '.nds-field.touch')).toContain('min-height: 44px;')
    expect(rule(ds, '.nds-field.touch > input')).toContain('min-height: 44px;')
  })
})

describe('6.3 — the portal first visit shows ONE hint size: the DS Field hint\'s', () => {
  it('the page\'s own hints take the DS hint\'s token and line (11.5 px), as the name\'s DS hint beside them', () => {
    const ds = rule(bare(readUi('styles/components.css')), '.nds-field-hint')
    const page = /\}\s*\.fw-psi-hint \{([^}]*)\}/.exec(bare(read('../../../portal/signin/signin.css')))?.[1] ?? ''
    expect(ds).toContain('font-size: var(--nds-font-size-xs-plus);')
    expect(page).toContain('font-size: var(--nds-font-size-xs-plus);')
    expect(ds).toContain('line-height: 1.4;')
    expect(page).toContain('line-height: 1.4;')
    expect(bare(read('../../../portal/signin/signin.css'))).not.toMatch(/\.fw-psi-hint\s*\{\s*font-size: var\(--nds-density-font-label\)/)
    for (const locale of LOCALES) {
      const html = draw(portalScreen, 'first-visit', locale)
      expect(html, locale).toContain('class="nds-field-hint"')
      expect((html.match(/class="fw-psi-hint"/g) ?? []).length, locale).toBeGreaterThanOrEqual(2)
    }
  })
})

describe('6.4 — the approval mail\'s sign-in fills its card as /sign-in\'s form does', () => {
  it('no max-width of its own (448 px in a 648 px card left an empty right third at 1440)', () => {
    const css = bare(read('../../../links/approve/approve.css'))
    expect(rule(css, '.fw-ap-signin')).not.toContain('max-width')
    expect(css).not.toContain('28rem')
    expect(draw(approvalScreen, 'sign-in')).toMatch(/<form class="fw-ap-signin"/)
    // /sign-in's form: no width of its own either (its column is the page's)
    expect(bare(read('./auth.css'))).not.toMatch(/\.fw-auth-form \{[^}]*max-width/)
  })
})

/**
 * ds-look-end-2 (LOOK-END-2.md, the re-look of 0c39f4c51c): N1 the field-type gallery's two 170 px columns on a phone left the words
 * 72–88 px; N2 the portal first visit's 25.8 px language switch beside the 46 px touch name field; N3 "Confirm it's you" from My
 * profile drew 32 × 40 px boxes under 46 px buttons on a phone (the window sat outside the page's phone-touch area).
 */
describe('ds-look-end-2 — the three faults the re-look found', () => {
  it('N1: the field-type gallery is one card a row on a phone (≤ 599 px)', () => {
    const css = bare(read('../../../areas/admin/fields/fields.css'))
    const phone = css.slice(css.lastIndexOf('@media (max-width: 599px) {'))
    expect(rule(phone, '.fw-flds-gallery-grid')).toMatch(/grid-template-columns:\s*minmax\(0, 1fr\);/)
  })

  it('N2: the first visit\'s language switch is the DS touch switch (44 px options), beside the touch name field', () => {
    for (const locale of LOCALES) {
      expect(draw(portalScreen, 'first-visit', locale), locale).toMatch(/class="nds-seg md touch"/)
    }
    expect(rule(bare(readUi('styles/primitives.css')), '.nds-seg.touch .nds-seg-opt')).toMatch(/min-height:\s*44px;/)
  })

  it('N3: My profile\'s "Confirm it\'s you" window reads the phone-touch area (DS Modal usePhoneTouch), as the page does', () => {
    const page = read('../../../areas/me/MyProfile.tsx')
    expect(page).toMatch(/<PhoneTouchProvider value>\s*<StepUpModal/)
  })
})
