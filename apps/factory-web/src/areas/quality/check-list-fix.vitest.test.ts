import { createElement, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { CATALOGUE, createTranslator, messagesFor } from '../../lib/i18n/messages'
import { I18nProvider } from '../../lib/i18n/provider'
import { CHECK_RIDER } from '../sales/service/demo/fixtures'
import { WarrantyLines } from '../sales/service/view/WarrantyLines'
import { CheckList, type CheckLine } from './_shared/parts'

/**
 * PR-26 (seen while filming, office, 1440 × 810: the Release window "Release BLK 52 to ship", "The gate, check by check"): a fix
 * in words sat in the DS CheckList's fix place at the line's end, which keeps its words on one line. The sentence took the line's
 * width, and the check's name and sentence wrapped in a column a few letters wide, broken mid-word ("Declara/tion"). A fix in
 * words now reads under the check's sentence, in the line's wide column; a link stays at the line's end. The same in the
 * warranty check (sales › service), which draws the DS CheckList itself.
 */
const html = (node: ReactNode, namespaces: string[]): string =>
  renderToStaticMarkup(createElement(I18nProvider, { locale: 'en', messages: messagesFor('en', namespaces) }, node))

/** The line (its `<li>`) that holds this text. */
const lineOf = (markup: string, text: string): string => {
  const at = markup.indexOf(text)
  expect(at, text).toBeGreaterThan(-1)
  return markup.slice(markup.lastIndexOf('<li', at), markup.indexOf('</li>', at) + '</li>'.length)
}

const FIX = 'Put the signed DoC and user leaflet of this revision on file (Compliance).'
const TEXT = 'The DoC and user information of revision 3 are not on file.'

describe('PR-26 — a fix in words reads under the check, never at the line’s end', () => {
  const draw = (checks: CheckLine[]) => html(createElement(CheckList, { label: 'The gate, check by check', checks }), ['quality'])

  it('an open check: its name, its sentence, then the fix in words, all in the wide column; nothing at the line’s end', () => {
    const line = lineOf(draw([{ id: 'DOCUMENTS', state: 'OPEN', name: 'DoC and user information', text: TEXT, fix: FIX }]), TEXT)
    expect(line).toContain('nds-checklist-body')
    expect(line).not.toContain('nds-checklist-fixes')
    expect(line).toContain(`<span class="fw-q-checkfix">${FIX}</span>`)
    expect(line.indexOf('DoC and user information')).toBeLessThan(line.indexOf(TEXT))
    expect(line.indexOf(TEXT)).toBeLessThan(line.indexOf(FIX))
  })

  it('a check with no name: the sentence is its name, the fix in words under it', () => {
    const line = lineOf(draw([{ id: 'a', state: 'UNKNOWN', text: TEXT, fix: FIX }]), TEXT)
    expect(line).not.toContain('nds-checklist-fixes')
    expect(line).toContain(`<span class="fw-q-checkfix">${FIX}</span>`)
    expect(line.indexOf(TEXT)).toBeLessThan(line.indexOf(FIX))
  })

  it('a link stays at the line’s end (the DS’s fix place)', () => {
    const link = createElement('a', { className: 'fw-q-link', href: '#lb-sec-marking' }, 'Go to Kind and marking')
    const line = lineOf(draw([{ id: 'b', state: 'OPEN', name: 'Marking', text: TEXT, fix: link }]), TEXT)
    expect(line).toContain('nds-checklist-fixes')
    expect(line.indexOf('nds-checklist-fixes')).toBeLessThan(line.indexOf('Go to Kind and marking'))
    expect(line).not.toContain('fw-q-checkfix')
  })

  it('as the DS: no fix for a check that is done or not needed; a check without a fix draws as before', () => {
    const markup = draw([
      { id: 'c', state: 'OK', name: 'Labels', text: 'Labels printed.', fix: FIX },
      { id: 'd', state: 'NOT_NEEDED', name: 'Second person', text: 'Not asked for this release.', fix: FIX },
      { id: 'e', state: 'OPEN', name: 'Counts', text: TEXT },
    ])
    expect(markup).not.toContain(FIX)
    expect(markup).not.toContain('fw-q-checktext')
    expect(lineOf(markup, TEXT)).toContain(`<span class="nds-checklist-detail">${TEXT}</span>`)
  })

  it('the warranty check: "type the delivery day" under its sentence; a guarantee that does not apply shows no fix', () => {
    const t = createTranslator('en', CATALOGUE.en['sales-service'] ?? {})
    const markup = html(createElement(WarrantyLines, { check: CHECK_RIDER, label: t('warranty.title') }), ['sales-service'])
    const line = lineOf(markup, t('check.noDelivery'))
    expect(line).not.toContain('nds-checklist-fixes')
    expect(line).toContain(`<span class="fw-svc-checkfix">${t('check.noDeliveryFix')}</span>`)
    expect(line.indexOf(t('check.noDelivery'))).toBeLessThan(line.indexOf(t('check.noDeliveryFix')))
    expect(markup).not.toContain(t('factory.NONE_FIX'))
  })
})
