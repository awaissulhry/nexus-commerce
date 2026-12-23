import { createElement } from 'react'
import { renderToString } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { messagesFor } from '../../../lib/i18n/messages'
import { I18nProvider } from '../../../lib/i18n/provider'
import { MeasuresView, type MeasuresState } from './MeasuresView'

/** The measures on the basket's page: one button, the numbers under it, and the same button puts them away. Made-up numbers. */
const draw = (state: MeasuresState, locale: 'en' | 'it' = 'en') =>
  renderToString(createElement(I18nProvider, { locale, messages: messagesFor(locale, ['floor', 'floor-basket']) } as never, createElement(MeasuresView, { state, locale, onPress: () => undefined })))
const ROWS = [{ code: 'chest', name: 'Chest', value: '101.5', unit: 'cm' }, { code: 'height', name: null, value: '181', unit: 'cm' }]

describe('the measures on the page of the basket', () => {
  it('closed: only the button; open: each point with its number, the height in the words of the reader, and the way to put them away', () => {
    expect(draw('closed')).toContain('Show the measures')
    expect(draw('closed')).not.toContain('<table')
    const html = draw({ confirmed: true, measures: ROWS }, 'it')
    for (const text of ['Chest', '101,5 cm', 'Altezza', '181 cm', 'Nascondi le misure']) expect(html).toContain(text)
    expect(html).not.toContain('Non ancora confermate')
  })

  it('says when the office has not confirmed them, when nothing was measured, and where they are with no network', () => {
    expect(draw({ confirmed: false, measures: ROWS })).toContain('Not confirmed yet: ask your team leader before you cut.')
    expect(draw({ confirmed: true, measures: [] })).toContain('The office has not given the measures yet.')
    expect(draw('offline')).toContain('No network. The measures are on the paper in the basket.')
    expect(draw('failed')).toContain('The measures do not open now.')
  })
})
