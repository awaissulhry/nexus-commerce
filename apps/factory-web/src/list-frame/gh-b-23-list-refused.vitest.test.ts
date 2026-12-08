import { readFileSync } from 'node:fs'
import { createElement, type ReactElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import type { Locale } from '../lib/i18n/locales'
import { CATALOGUE, messagesFor } from '../lib/i18n/messages'
import { I18nProvider } from '../lib/i18n/provider'
import { isReadRefused } from '../areas/admin/shared/model'
import { FrameState, ListState } from '../areas/admin/shared/view/parts'
import { ListRefused } from './ListRefused'

/**
 * gh-b-23 (glitch hunt 2026-12-07, S2 visual review VS9, rows V01-P05/P08/P10/P13/P16/P18): a list the role does not show was
 * drawn as a LOAD error — "Couldn't load this list / You may not do this here…" with a "Try again" that cannot help, the search,
 * Columns and keys around it. Now ONE plain "You cannot see this list" (list-frame ListRefused), no Try again, and the frame draws
 * nothing around it; a real failure keeps its Try again.
 */

const draw = (node: ReactElement, locale: Locale = 'en') => renderToStaticMarkup(createElement(I18nProvider, { locale, messages: messagesFor(locale, ['admin', 'records']) }, node))
const words = (locale: Locale, key: string) => CATALOGUE[locale].lists![key]!.replace(/'/g, '&#x27;')

describe('VS9 — a refused list read is ONE plain "You cannot see this list", not a load error', () => {
  it('only the role\'s refusal is one (problem.forbidden); a failure, a missing row or the network are not', () => {
    expect(isReadRefused('problem.forbidden')).toBe(true)
    for (const problem of ['problem.internal', 'problem.notFound', 'problem.unavailable', 'problem.signedOut', null, undefined]) expect(isReadRefused(problem), String(problem)).toBe(false)
  })

  it('the frame\'s state (Admin lists: Companies & sites, Devices, Roles, Connections, Documents): the refusal in words, no Try again', () => {
    for (const locale of ['en', 'it'] as const) {
      const html = draw(createElement(FrameState, { problem: 'problem.forbidden', onRetry: () => undefined }), locale)
      expect(html, locale).toContain('fw-list-refused')
      expect(html, locale).toContain(words(locale, 'refused.title'))
      expect(html, locale).toContain(words(locale, 'refused.body'))
      expect(html, locale).not.toContain(CATALOGUE[locale].admin!['list.failedTitle']!.replace(/'/g, '&#x27;'))
      expect(html, locale).not.toContain('<button')
    }
  })

  it('a card\'s read state (Languages & formats): the same refusal; a real failure keeps "Couldn\'t load this list" and Try again', () => {
    const refused = draw(createElement(ListState, { problem: 'problem.forbidden', loading: false, onRetry: () => undefined }))
    expect(refused).toContain('You cannot see this list')
    expect(refused).not.toContain('<button')
    const failed = draw(createElement(ListState, { problem: 'problem.internal', loading: false, onRetry: () => undefined }))
    expect(failed).toContain('Couldn&#x27;t load this list')
    expect(failed).toContain('<button')
    const frameFailed = draw(createElement(FrameState, { problem: 'problem.unavailable', onRetry: () => undefined }))
    expect(frameFailed).toContain('Couldn&#x27;t load this list')
    expect(frameFailed).toContain('<button')
  })

  it('the shared part says its own words anywhere (its catalogue comes with it), or the refusal\'s own words when given', () => {
    const alone = renderToStaticMarkup(createElement(I18nProvider, { locale: 'it', messages: {} }, createElement(ListRefused)))
    expect(alone).toContain(words('it', 'refused.title'))
    const own = renderToStaticMarkup(createElement(I18nProvider, { locale: 'en', messages: {} }, createElement(ListRefused, { body: 'Only the Owner sees this.' })))
    expect(own).toContain('Only the Owner sees this.')
    expect(own).not.toContain(words('en', 'refused.body'))
  })

  it('the frame around a refusal draws no toolbar (search, Columns, Export, count) and no foot (keys), on the grid and the cards', () => {
    const css = readFileSync(new URL('./list-frame.css', import.meta.url), 'utf8')
    expect(css).toContain('.fw-list .nds-grid-card:has(> .fw-list-state .fw-list-refused) > .nds-toolbar,')
    expect(css).toContain('.fw-list .nds-grid-card:has(> .fw-list-state .fw-list-refused) > .nds-grid-footstrip,')
    expect(css).toContain('.fw-list .nds-cardlist:has(> .nds-cardlist-state .fw-list-refused) > .nds-cardlist-bar,')
    expect(css).toMatch(/\.fw-list \.nds-cardlist:has\(> \.nds-cardlist-state \.fw-list-refused\) > \.nds-cardlist-meta \{\s*display: none;\s*\}/)
    // The frame draws a state in `.fw-list-state` (the grid) and the DS card list in `.nds-cardlist-state` — the selectors' anchors.
    const frame = readFileSync(new URL('./ListFrame.tsx', import.meta.url), 'utf8')
    expect(frame).toContain('if (state) body = <div className="fw-list-state">{state}</div>')
  })
})
