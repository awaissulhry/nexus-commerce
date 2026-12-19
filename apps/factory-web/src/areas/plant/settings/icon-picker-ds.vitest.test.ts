import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { renderToString } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { I18nProvider } from '../../../lib/i18n/provider'
import { SYMPTOM_ICON_IDS } from '../../../lib/plant/symptom-icons'
import { SymptomIconPicker } from './view/SymptomIconPicker'

/**
 * ds-controls 2026-12-19 (PR-D; the Owner: "make sure it is all fixed") — the symptom icon in Plant settings is the DS IconPicker with
 * the plant's own icon set (`icons`); it was a radio group of DS Buttons composed here (the DS picker offered only its tag glyphs).
 * Kept: "No icon" first (drawn as the floor draws a symptom without one, the question), then the plant's ids in their order; every
 * option named by its words; one Tab stop; the value stored is the id, or null. Made-up words.
 */

const words = (id: string | null) => (id === null ? 'No icon' : `Icon ${id}`)
const draw = (value: string | null) => renderToString(createElement(I18nProvider, { locale: 'en', messages: {} }, createElement(SymptomIconPicker, { value, label: 'Icon', words, onChange: () => undefined })))
const radios = (html: string) => html.match(/<button[^>]*>/g) ?? []

describe('the symptom icon picker is the DS IconPicker with the plant\'s icons', () => {
  it('one DS radio group: "No icon" and the plant\'s ids in order, each named by its words; the stored id is the checked one', () => {
    const html = draw('droplet')
    expect(html).toMatch(/^<div role="radiogroup" aria-label="Icon" class="nds-iconpick">/)
    const all = radios(html)
    expect(all.map((b) => /aria-label="([^"]+)"/.exec(b)?.[1])).toEqual(['No icon', ...SYMPTOM_ICON_IDS.map((id) => `Icon ${id}`)])
    expect(all.every((b) => b.includes('role="radio"') && b.includes('nds-iconpick-opt'))).toBe(true)
    const checked = all.filter((b) => b.includes('aria-checked="true"'))
    expect(checked).toHaveLength(1)
    expect(checked[0]).toContain('aria-label="Icon droplet"')
    expect(html).toContain('lucide-circle-help')
    expect(html).not.toContain('nds-btn')
  })

  it('one Tab stop (the chosen icon, else "No icon")', () => {
    const stops = (value: string | null) => radios(draw(value)).filter((b) => b.includes('tabindex="0"')).map((b) => /aria-label="([^"]+)"/.exec(b)?.[1])
    expect(stops('droplet')).toEqual(['Icon droplet'])
    expect(stops(null)).toEqual(['No icon'])
  })

  it('no local radio group, keys or sizing any more', () => {
    const view = readFileSync(new URL('./view/SymptomIconPicker.tsx', import.meta.url), 'utf8')
    expect(view).toContain("import { IconPicker } from '../../../../lib/i18n/ds-parts'")
    expect(view).not.toMatch(/onKeyDown|role="radio|useRef|<Button/)
    expect(readFileSync(new URL('./settings.css', import.meta.url), 'utf8')).not.toContain('fw-pls-icon')
  })
})
