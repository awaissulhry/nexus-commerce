import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { LABEL_WAITS } from '@nexus/factory-domain/quality/release/basket'
import { ApiError } from '../../lib/api/errors'
import { messagesFor } from '../../lib/i18n/messages'
import { I18nProvider } from '../../lib/i18n/provider'
import type { OwedLine } from './api'
import { LABELS_OWED_NS, owedRightsOf, printable, problemOf, quantityOf, reasonHeld, wayOf } from './model'
import { LabelsOwedView, type LabelsOwedModel } from './view/LabelsOwedView'

/** Labels still to print: what is said of a garment that was released without its label, and what a person may do about it. */
const line = (extra: Partial<OwedLine> = {}): OwedLine => ({
  workOrder: { id: 'wo-1', number: 'WO-12' },
  style: { id: 'style-1', code: 'SEED-JKT', name: 'Seed jacket' },
  workOrderSizeId: 'cell-1',
  colourway: { code: 'BLK', name: 'Black' },
  size: '50',
  tracking: 'BATCH',
  owed: 2,
  left: 0,
  unlabelled: 2,
  printerFailed: false,
  elsewhere: [],
  toLook: 0,
  looks: [],
  looked: [],
  may: { print: true, elsewhere: true, look: true },
  ...extra,
})
const every = owedRightsOf(['print.manage', 'product.styles.manage', 'compliance.labels.manage', 'compliance.certificates.manage', 'sales.measurements.view', 'sales.mtm.record', 'sales.mtm.review'])
const draw = (lines: readonly OwedLine[], extra: Partial<LabelsOwedModel> = {}, locale: 'en' | 'it' = 'en') =>
  renderToStaticMarkup(
    createElement(I18nProvider, { locale, messages: messagesFor(locale, [LABELS_OWED_NS]) }, createElement(LabelsOwedView, { model: { read: { total: lines.reduce((sum, one) => sum + one.owed, 0), toLook: lines.reduce((sum, one) => sum + one.toLook, 0), lines: [...lines] }, prefix: '/w/SEED', rights: every, busy: null, draft: null, waits: [], problem: null, ...extra }, onAction: () => undefined })),
  )
    .replaceAll('&#x27;', "'")
    .replaceAll('&amp;', '&')

describe('labels still to print', () => {
  it('nothing to say draws nothing', () => expect(draw([])).toBe(''))

  it('one line for each size: how many, print now, or it has one from elsewhere', () => {
    const html = draw([line()])
    for (const words of ['Labels still to print', 'WO-12 · Seed jacket · Black 50', '2 garments were released without a label.', 'Print the 2 labels', 'They have one from elsewhere…']) expect(html).toContain(words)
    expect(html).not.toContain('Print all')
    const two = draw([line(), line({ workOrderSizeId: 'cell-2', size: '52', owed: 1 })])
    expect(two).toContain('Print all 3 labels')
    expect(two).toContain('1 garment was released without a label.')
  })

  it('who may not print, or not release, has no button that would say no', () => {
    expect(draw([line({ may: { print: false, elsewhere: false, look: false } })])).not.toContain('<button')
    expect(draw([line({ may: { print: true, elsewhere: false, look: true } })])).not.toContain('from elsewhere')
    expect(printable([line(), line({ workOrderSizeId: 'cell-2', may: { print: false, elsewhere: true, look: true } })])).toEqual({ count: 2, workOrders: ['wo-1'] })
  })

  it('the PDF did not come: said on the card, with the press that brings it, also when no line is left', () => {
    expect(draw([line()])).not.toContain('Print the 2 labels of')
    expect(draw([], { file: { came: false, name: 'WO-12 50', count: 2 } })).toMatch(/the PDF did not come.*<button.*Print the 2 labels of WO-12 50/s)
  })

  it('says what the printer did not print, and what left without a label', () => {
    expect(draw([line({ owed: 1, printerFailed: true })])).toContain('1 garment was released without a label. The printer did not print it.')
    // It left: nothing is printed for it, and somebody may still say that it had one.
    const gone = draw([line({ owed: 0, left: 1, unlabelled: 1 })])
    expect(gone).toContain('1 garment left without a label.')
    expect(gone).toContain('It has one from elsewhere…')
    expect(gone).not.toContain('Print the')
  })

  it('from elsewhere: the reason is one press, or own words; how many is asked only of several', () => {
    const open = draw([line()], { draft: { act: 'elsewhere', serialIds: [], cellId: 'cell-1', quantity: '2', reason: '' } })
    for (const words of ['Where is the label from?', 'How many garments', 'It was sewn in before.', 'The customer puts its own on.', 'In your words']) expect(open).toContain(words)
    expect(draw([line({ owed: 1, unlabelled: 1 })], { draft: { act: 'elsewhere', serialIds: [], cellId: 'cell-1', quantity: '1', reason: '' } })).not.toContain('How many garments')
    expect([quantityOf('2', 2), quantityOf('3', 2), quantityOf('0', 2), quantityOf('1.5', 2), quantityOf('', 2)]).toEqual([2, null, null, null, null])
    expect([reasonHeld('  a '), reasonHeld('Sewn in')]).toEqual([true, false])
  })

  it('the reason stays on the page, in its reader\'s language, with the way back', () => {
    const noted = line({ owed: 0, unlabelled: 0, elsewhere: [{ id: 'note-1', quantity: 2, reason: 'It was sewn in before.', at: '2026-12-22T10:00:00.000Z' }] })
    expect(draw([noted])).toContain('2 garments have a label from elsewhere: It was sewn in before.')
    expect(draw([noted])).toContain('Take it back')
    expect(draw([noted], {}, 'it')).toContain('È stata cucita prima.')
  })

  it('a label that came after the check is looked at with one press, and that can be taken back', () => {
    const later = line({ owed: 0, unlabelled: 0, toLook: 2 })
    const html = draw([later])
    for (const words of ['Labels to look at', '2 labels came after the check. Put them on the garments, then press:', 'The labels are on and good']) expect(html).toContain(words)
    expect(html).not.toContain('Print the')
    // Good, or not good: two buttons, and nothing else to say. Who may not print has the one.
    expect(html.match(/<button/g)).toHaveLength(2)
    expect(html).toContain('Not good…')
    expect(draw([{ ...later, may: { print: false, elsewhere: false, look: true } }])).not.toContain('Not good…')
    expect(draw([line({ owed: 0, unlabelled: 0, toLook: 1, may: { print: true, elsewhere: true, look: false } })])).not.toContain('<button')
    const said = draw([line({ owed: 0, unlabelled: 0, looked: [{ at: '2026-12-22T10:00:00.000Z', quantity: 1, by: 'Seed Person', mine: false }] })], {}, 'it')
    expect(said).toContain('Etichette guardate')
    expect(said).toContain('1 etichetta è sul capo ed è a posto. Seed Person, 22/12 11:00')
    expect(said).toContain('Annulla')
  })

  it('not good: one reason prints it again; how many only of several, and which ones where each garment has its number', () => {
    const later = line({ owed: 0, unlabelled: 0, toLook: 2 })
    const why = draw([later], { draft: { act: 'notGood', serialIds: [], cellId: 'cell-1', quantity: '2', reason: '' } })
    for (const words of ['What is wrong with the label?', 'How many garments', 'It cannot be read.', 'It is damaged.', 'It is lost.', 'Print it again']) expect(why).toContain(words)
    expect(why).not.toContain('It was sewn in before.')
    const numbered = line({ owed: 0, unlabelled: 0, tracking: 'SERIAL', toLook: 2, looks: [{ id: 's-1', serial: 'SN-1' }, { id: 's-2', serial: 'SN-2' }], may: { print: true, elsewhere: false, look: true } })
    const which = draw([numbered], { draft: { act: 'notGood', serialIds: ['s-2'], cellId: 'cell-1', quantity: '2', reason: '' } })
    for (const words of ['Which garment?', 'SN-1', 'SN-2']) expect(which).toContain(words)
    expect(which).not.toContain('How many garments')
    expect(which).toContain('aria-pressed="true"')
  })

  it('a long list says its first lines, and the rest with one press', () => {
    const many = Array.from({ length: 8 }, (_, index) => line({ workOrderSizeId: `cell-${index}`, size: String(40 + index), owed: 0, unlabelled: 0, toLook: 1 }))
    const html = draw(many)
    expect(html.match(/<li>/g)).toHaveLength(5)
    expect(html).toContain('Show all 8 lines')
    expect(draw(many.slice(0, 5))).not.toContain('Show all')
  })

  it('a label that does not print now says why, with the way to it for who may', () => {
    for (const label of LABEL_WAITS)
      for (const locale of ['en', 'it'] as const) {
        const html = draw([line()], { waits: [{ workOrderSizeId: 'cell-1', label, labelWhy: null }] }, locale)
        expect(html, label).toContain('role="alert"')
        expect(html, label).not.toMatch(/wait\.|do\.[a-z]|\{\w+\}/)
      }
    const wait = { workOrderSizeId: 'cell-1', label: 'MEASURES_TO_CHECK' as const, labelWhy: { size: '50', scaleId: 'scale-1', printer: null } }
    expect(wayOf(wait, 'style-1', '/w/SEED', every)).toEqual({ key: 'sizes', href: '/w/SEED/products/sizes/scale-1' })
    expect(wayOf(wait, 'style-1', '/w/SEED', owedRightsOf([]))).toBeNull()
    const made = (label: 'NO_PERSON_MEASURES' | 'PERSON_TO_CHECK') => ({ ...wait, label, labelWhy: { size: null, scaleId: null, profileId: 'profile-1', printer: null } })
    expect(wayOf(made('PERSON_TO_CHECK'), 'style-1', '/w/SEED', every)?.href).toBe('/w/SEED/sales/made-to-measure/profile-1?do=review')
    expect(wayOf(made('NO_PERSON_MEASURES'), 'style-1', '/w/SEED', every)?.href).toBe('/w/SEED/sales/made-to-measure/profile-1?do=revision')
    // Who may not read a person's measures gets no way to them.
    expect(wayOf(made('PERSON_TO_CHECK'), 'style-1', '/w/SEED', owedRightsOf(['sales.mtm.review']))).toBeNull()
  })

  it('an act that did not go says so in words', () => {
    const refused = (kind: 'conflict' | 'forbidden', status: number) => new ApiError(kind, status, 'x', 'x', null, [])
    expect(problemOf(new ApiError('conflict', 409, 'conflict', 'x', null, [{ path: 'refusal/WORK_ORDER_NOT_OPEN', message: 'x' }]))).toBe('held')
    expect([problemOf(refused('conflict', 409)), problemOf(refused('forbidden', 403)), problemOf(new Error('x'))]).toEqual(['changed', 'forbidden', 'failed'])
    for (const problem of ['failed', 'forbidden', 'changed', 'printer', 'held']) expect(draw([line()], { problem })).not.toContain('problem.')
  })
})
