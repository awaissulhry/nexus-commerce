import { createElement } from 'react'
import { renderToString } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { messagesFor } from '../../../../lib/i18n/messages'
import { I18nProvider } from '../../../../lib/i18n/provider'
import { DISPATCH_NAMESPACES } from '../../shipments/pickup/dispatch'
import { designScreen } from './fixtures'
import { keepSizeForm, typeBody, typeProblems } from './model'
import { PackagingView } from './view/PackagingView'

/** The office is offered to keep a size that packers typed as a box type. */

const draw = (id: string, locale: 'en' | 'it' = 'en'): string =>
  renderToString(createElement(I18nProvider, { locale, messages: messagesFor(locale, [...DISPATCH_NAMESPACES, 'shell']) }, createElement(PackagingView, { model: designScreen.cases.find((entry) => entry.id === id)!.model })))
const text = (html: string): string => html.replace(/<!-- -->/g, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ')

describe('sizes typed at the packing table', () => {
  it('each with how many boxes had it, and one press; nothing while there is none', () => {
    const shown = text(draw('typed'))
    expect(shown).toContain('40 × 30 × 20 cm · 3 boxes')
    expect(shown).toContain('60 × 40.5 × 40 cm · 1 box')
    expect(shown.match(/Keep as a box type/g)).toHaveLength(2)
    expect(text(draw('typed', 'it'))).toContain('60 × 40,5 × 40 cm · 1 collo')
    expect(text(draw('types'))).not.toContain('typed at the packing table')
  })

  it('opens the window of a new type filled in: it can be created as it is', () => {
    const form = keepSizeForm({ lengthCm: '40', widthCm: '30.5', heightCm: '20' }, 'Box 40 × 30.5 × 20')
    expect(typeProblems(form, false)).toEqual({})
    expect(typeBody(form, false)).toEqual({ name: 'Box 40 × 30.5 × 20', innerLengthCm: '40', innerWidthCm: '30.5', innerHeightCm: '20', tareKg: null, maxWeightKg: null, palletKind: null })
    expect(form.kind).toBe('CARTON')
  })
})
