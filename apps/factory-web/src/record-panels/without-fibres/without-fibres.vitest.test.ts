import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { messagesFor } from '../../lib/i18n/messages'
import { I18nProvider } from '../../lib/i18n/provider'
import { WITHOUT_FIBRES_NS, WithoutFibresView, type WithoutFibresModel } from './WithoutFibres'

/** "The label names no fibres for: the lining": said before the print, with the two ways and no dead end. */
const WHY = { parts: ['SHELL', 'LINING'], materials: [{ id: 'm-1', code: 'T-1', name: 'Mesh lining', lacks: 'FIBRES' as const }] }
const draw = (extra: Partial<WithoutFibresModel> = {}, locale: 'en' | 'it' = 'en') =>
  renderToStaticMarkup(createElement(I18nProvider, { locale, messages: messagesFor(locale, [WITHOUT_FIBRES_NS]) }, createElement(WithoutFibresView, { why: WHY, open: false, busy: false, failed: false, prefix: '/w/SEED', may: { fill: true, print: true }, ...extra, onOpen: () => undefined, onSay: () => undefined })))

describe('a label without fibres', () => {
  it('names the parts, leads to the material, and offers to print without them', () => {
    const html = draw()
    expect(html).toContain('The label names no fibres for: the outer fabric and the lining. The law asks for them on textile parts.')
    expect(html).toContain('href="/w/SEED/products/materials/m-1?tab=properties"')
    expect(html).toContain('Fill in the fibres of Mesh lining')
    expect(html).toContain('Print without them…')
    expect(html).not.toContain('The fibres are on another label.')
  })

  it('asks why before it prints without them, with one press for the usual reasons', () => {
    expect(draw({ open: true })).toMatch(/Why does it print without them\?.*The fibres are on another label\..*That part is not textile\./s)
    expect(draw({ open: true }, 'it')).toContain('Le fibre sono su un’altra etichetta.')
  })

  it('says what the yes is for, and that it stays', () => expect(draw({ open: true })).toContain('It is for all labels of this work order. It cannot be taken back.'))

  it('where the page shows more than one work order, it names those the yes is for', () => expect(draw({ open: true, orders: ['WO-1', 'WO-2'] })).toContain('It is for all labels of WO-1 and WO-2. It cannot be taken back.'))

  it('two fabrics with fibres and no weight: the weight is asked, not the fibres', () => {
    const html = draw({ why: { parts: ['SHELL'], materials: [{ id: 'm-2', code: 'T-2', name: 'Canvas', lacks: 'WEIGHT' }] } })
    expect(html).toContain('One of its fabrics, Canvas, has no weight')
    expect(html).toContain('Fill in the weight of Canvas')
  })

  it('a substitute: both materials are named, and nobody is sent to the wrong one', () => {
    const html = draw({ why: { parts: ['LINING'], materials: [{ id: 'm-1', code: 'T-1', name: 'Mesh lining', lacks: 'SUBSTITUTE', by: 'Cotton lining' }] } })
    expect(html).toContain('This work order got Cotton lining in place of Mesh lining: the fibres of Mesh lining would be wrong on it.')
    expect(html).not.toContain('<a ')
    expect(html).toContain('Print without them…')
  })

  it('who may do neither reads who does it, and has no button', () => {
    const html = draw({ may: { fill: false, print: false } })
    expect(html).toContain('The office fills them in')
    expect(html).not.toMatch(/<button|<a /)
  })

  it('a lost answer is said', () => expect(draw({ failed: true })).toContain('No answer came. Try again.'))
})
