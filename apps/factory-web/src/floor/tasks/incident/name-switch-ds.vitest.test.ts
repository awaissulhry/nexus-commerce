import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { renderToString } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { messagesFor } from '../../../lib/i18n/messages'
import { I18nProvider } from '../../../lib/i18n/provider'
import { designScreen } from './fixtures'
import { IncidentView } from './view/IncidentView'

/**
 * ds-controls 2026-12-19 (PR-D; the Owner: "make sure it is all fixed") — the incident's "Send without my name" is the DS Toggle at its
 * floor size (the design's "Toggle (floor size, D1)"); it was a floor button with the switch's role and ToggleLeft / ToggleRight icons.
 * Its words and behaviour are kept: the same words name the switch, it is a switch (role, aria-checked) and a press flips the draft's
 * `withoutName`. The words sit beside it in the label, so the whole row is the target. Made-up data (the design cases).
 */

const caseOf = (id: string) => designScreen.cases.find((item) => item.id === id)!.model
const draw = (id: string, locale: 'en' | 'it' = 'en') =>
  renderToString(createElement(I18nProvider, { locale, messages: messagesFor(locale, ['floor', 'floor-incident', 'floor-offline']) }, createElement(IncidentView, { model: caseOf(id) })))
const switchOf = (html: string) => /<label class="fw-in-switch">[\s\S]*?<\/label>/.exec(html)?.[0] ?? ''

describe('"Send without my name" is the DS floor-size Toggle', () => {
  it('off: the DS switch (floor size), unchecked, named by its words beside it; no floor button plays the switch', () => {
    const html = draw('details')
    const row = switchOf(html)
    expect(row).toMatch(/^<label class="fw-in-switch"><button type="button" role="switch" aria-checked="false" class="nds-toggle floor" aria-labelledby="fw-in-switch-words"><\/button><span id="fw-in-switch-words">Send without my name<\/span><\/label>$/)
    expect(html.match(/role="switch"/g)).toHaveLength(1)
    expect(html).not.toContain('lucide-toggle')
  })

  it('on: checked, the "not stored" line under it; Italian words', () => {
    const row = switchOf(draw('details-without-name'))
    expect(row).toContain('role="switch" aria-checked="true" class="nds-toggle floor on"')
    expect(switchOf(draw('details-without-name', 'it'))).toContain('<span id="fw-in-switch-words">Manda senza il mio nome</span>')
  })

  it('an incident (someone hurt) has no switch, as before', () => {
    expect(switchOf(draw('details-injury'))).toBe('')
  })

  it('a press sends the flipped value (the DS Toggle\'s onChange), the row is the floor size; no hand-drawn switch', () => {
    const view = readFileSync(new URL('./view/IncidentView.tsx', import.meta.url), 'utf8')
    expect(view).toContain("<Toggle size=\"floor\" checked={without} aria-labelledby=\"fw-in-switch-words\" onChange={(on) => send({ type: 'withoutName', on })} />")
    expect(view).not.toMatch(/ToggleLeft|ToggleRight|role="switch"/)
    const css = readFileSync(new URL('./incident.css', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
    expect(css).toMatch(/\.fw-in-switch \{[^}]*min-height: var\(--nds-density-control-h\);[^}]*cursor: pointer;/)
    expect(css).not.toContain('.nds-toggle')
  })
})
