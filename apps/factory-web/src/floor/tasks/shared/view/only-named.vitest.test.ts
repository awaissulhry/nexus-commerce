import { createElement, type ReactElement } from 'react'
import { renderToString } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { LOCALES } from '../../../../lib/i18n/locales'
import { messagesFor } from '../../../../lib/i18n/messages'
import { I18nProvider } from '../../../../lib/i18n/provider'
import { floorChainSchema } from '../../../chains/api'
import { ChainView } from '../../../chains/view/ChainView'
import { FLOOR_NAMESPACES } from '../../routes'
import { designScreen } from '../../scans/fixtures'
import { OperationView } from '../../scans/view/OperationView'

/**
 * Something looked up whose order is only for named people, for who is not named: the server leaves out what the garment is and whose (`onlyNamed`). The page
 * says so and whom to ask, and keeps what the work needs; no line of it is empty, and no dot stands before nothing.
 */
const draw = (element: ReactElement, locale: (typeof LOCALES)[number] = 'en') =>
  renderToString(createElement(I18nProvider, { locale, messages: messagesFor(locale, [...FLOOR_NAMESPACES]) }, element)).replaceAll('<!-- -->', '')
const words = (html: string): string => html.replace(/<[^>]+>/g, '|')

describe('an order only for named people, looked up', () => {
  const named = designScreen.cases.find((state) => state.id === 'named')!
  const operation = (locale: (typeof LOCALES)[number]) => draw(createElement(OperationView, { model: named.model, onAction: () => undefined } as never), locale)

  it('the card of a ticket: the code, how many, the size, and whom to ask', () => {
    const html = operation('en')
    for (const word of ['Restricted: ask the team leader', '52', '20']) expect(html).toContain(word)
    expect(words(html)).not.toMatch(/\| · \||\| · [^|]*\||\|Style\||\|Work order\|/)
    expect(operation('it')).toContain('Riservato: chiedi al capo squadra')
  })

  it('a line: its steps and its lots, "Restricted" where the model would stand', () => {
    const step = { operationId: 'op-sew', name: 'Sew the body', department: null, waiting: 2, done: 0, slowest: true }
    const lot = { workOrderSizeId: 'cell-50', onlyNamed: true, model: '', modelName: '', size: '50', quantity: 1, bundleSize: 1, perStep: [{ operationId: 'op-sew', done: 0, waiting: 1 }], picture: null }
    const chain = floorChainSchema.parse({ line: { id: 'line-1', name: 'Line 1' }, customerCodes: [], order: { salesOrderId: 'order-1', number: '', customerCode: '', subject: '', life: 'CONFIRMED' }, pictures: [], steps: [step], lots: [lot] })
    const html = draw(createElement(ChainView, { model: { lineId: 'line-1', chain, step: 'op-sew', state: 'ready', online: true, last: null, now: 0, busy: null, problem: null }, onAction: () => undefined } as never))
    expect(html).toContain('Restricted: ask the team leader')
    expect(html).toMatch(/fw-fc-model">Restricted</)
    expect(html).toContain('Line 1')
  })
})
