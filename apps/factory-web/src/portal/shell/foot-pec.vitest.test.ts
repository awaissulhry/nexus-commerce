import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { messagesFor } from '../../lib/i18n/messages'
import { I18nProvider } from '../../lib/i18n/provider'
import { designScreen } from './fixtures'
import type { PortalFrameCaseBuilder } from './view/PortalFrameCase'

/**
 * FR-3 (fix round 2026-12-21, R1 #4): the portal's legal foot drew "PEC: seed-company-a@pec.example.com" as plain text and the browser
 * broke the address at a hyphen ("seed-" / "company-a@pec.example.com"). The shell now draws each foot part through lib/words
 * keepAddresses: the address is one `fw-code` run (nowrap); the words are the same letter for letter. Written, not run (Owner rule).
 */

const PEC = 'seed-company-a@pec.example.com'
const home = designScreen.cases.find((entry) => entry.id === 'customer')!.model
const withPec = (line: string): PortalFrameCaseBuilder => (locale) => {
  const base = home(locale)
  return { ...base, shell: { ...base.shell, legal: { ...base.shell.legal, lines: [...base.shell.legal.lines, line] } } }
}
const draw = (model: PortalFrameCaseBuilder, locale: 'it' | 'en') =>
  renderToStaticMarkup(createElement(I18nProvider, { locale, messages: messagesFor(locale, ['shell', 'portal']) }, createElement(designScreen.view, { model })))
/** The foot's parts as drawn (their inner markup). */
const footParts = (html: string): string[] => {
  const foot = /<footer class="fw-pfoot">([^]*?)<\/footer>/.exec(html)
  expect(foot).not.toBeNull()
  return [...foot![1]!.matchAll(/<span class="fw-pfoot-part">([^]*?)<\/span>(?=<span class="fw-pfoot-(?:part|links)")/g)].map((match) => match[1]!)
}

describe('R1 #4 — the foot’s PEC address stays in one piece', () => {
  it('the PEC line: the address in ONE fw-code span, "PEC: " before it as text, in it and en', () => {
    for (const locale of ['it', 'en'] as const) {
      const parts = footParts(draw(withPec(`PEC: ${PEC}`), locale))
      const pec = parts.find((part) => part.includes('@'))
      expect(pec, locale).toBe(`PEC: <span class="fw-code">${PEC}</span>`)
      expect(pec!.match(/class="fw-code"/g)).toHaveLength(1)
    }
  })

  it('the words read the same letter for letter (copy and paste, a screen reader)', () => {
    const pec = footParts(draw(withPec(`PEC: ${PEC}`), 'it')).find((part) => part.includes('@'))!
    expect(pec.replace(/<[^>]+>/g, '')).toBe(`PEC: ${PEC}`)
  })

  it('the other foot parts are drawn as before: no span where there is no address', () => {
    const parts = footParts(draw(withPec(`PEC: ${PEC}`), 'it'))
    for (const part of parts.filter((entry) => !entry.includes('@'))) expect(part, part).not.toContain('<span')
  })
})
