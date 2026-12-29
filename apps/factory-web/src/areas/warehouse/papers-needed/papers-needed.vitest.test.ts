import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { messagesFor } from '../../../lib/i18n/messages'
import { I18nProvider } from '../../../lib/i18n/provider'
import type { PaperRow, Papers } from './api'
import { actOf, countryName, madeAt, openPapers, PAPERS_NS } from './model'
import { PapersList } from './view/PapersList'

/** The papers of a shipment as a page says them: one act for each, and from where to where it goes. Made-up data. */

const row = (more: Partial<PaperRow>): PaperRow => ({ paper: 'DECLARATION', state: 'MISSING', by: 'QUALITY', stops: true, mine: false, product: { styleId: 'style-1', code: 'DEMO-GLV-01', name: 'Rider gloves', revision: 2 }, number: null, asked: null, ...more })
const note = row({ paper: 'NOTE', state: 'AFTER', by: 'PACKING', stops: false, mine: true, product: null })
const papers = (rows: readonly PaperRow[], customs: Partial<Papers['customs']> = {}): Papers => ({ papers: [...rows], stops: rows.filter((entry) => entry.stops).length, customs: { from: 'IT', to: 'IT', destination: 'DOMESTIC', by: 'AGENT', ...customs } })
const draw = (value: Papers, locale: 'en' | 'it' = 'en') => renderToStaticMarkup(createElement(I18nProvider, { locale, messages: messagesFor(locale, [PAPERS_NS, 'ds-words']) }, createElement(PapersList, { papers: value, prefix: '/w/a', shipmentId: 'sh-1', busy: false, onAsk: () => undefined })))

describe('one act for each paper', () => {
  it('who may makes it, who may not asks, once; what is there or comes by itself has none', () => {
    expect(actOf(row({}))).toBe('ask')
    expect(actOf(row({ mine: true }))).toBe('make')
    expect(actOf(row({ asked: { name: 'Quinn', at: '2026-12-22T09:00:00.000Z' } }))).toBe('asked')
    expect(actOf(row({ state: 'THERE', stops: false }))).toBeNull()
    expect(actOf(note)).toBeNull()
    expect(actOf(row({ paper: 'EXPORT_ENTRY', state: 'AGENT', by: 'AGENT', stops: false, product: null }))).toBeNull()
  })
  it('it is made at the product, or on the shipment', () => {
    expect(madeAt(row({}), '/w/a', 'sh-1')).toBe('/w/a/products/styles/style-1?tab=compliance')
    expect(madeAt(row({ paper: 'CUSTOMS_INVOICE', product: null }), '/w/a', 'sh-1')).toBe('/w/a/warehouse/shipments/sh-1?tab=export')
    expect(madeAt(row({ paper: 'CUSTOMS_INVOICE', product: null }), '/w/a', null)).toBeNull()
  })
  it('the window says only what the press does not make', () => {
    expect(openPapers(papers([row({}), note, row({ paper: 'LEAFLET', state: 'THERE', stops: false })])).map((entry) => entry.paper)).toEqual(['DECLARATION'])
  })
})

describe('as it is drawn', () => {
  it('the law stops it, in words, with the way to Quality', () => {
    const html = draw(papers([row({}), note]))
    for (const words of ['EU declaration of Rider gloves', 'It can not leave without it. This is the law.', 'Ask Quality…', 'Delivery note', 'The packing makes it']) expect(html).toContain(words)
    expect(html).not.toContain('customs')
    expect(draw(papers([row({ asked: { name: 'Quinn', at: '2026-12-22T09:00:00.000Z' } })]))).toContain('Quinn was asked')
  })
  it('each button says of which paper, read aloud: "Make it…" three times is three things', () => {
    const html = draw(papers([row({}), row({ paper: 'CUSTOMS_INVOICE', product: null }), row({ asked: { name: 'Quinn', at: '2026-12-22T09:00:00.000Z' } })]))
    const names = [...html.matchAll(/aria-label="((?:Ask Quality|Ask|Make it)…[^"]*)"/g)].map((found) => found[1])
    expect(names).toContain(`Ask Quality… · EU declaration of Rider gloves · version ${row({}).product!.revision}`)
    expect(new Set(names).size).toBe(names.length)
  })
  it('over a customs border: from where to where, and who makes the papers', () => {
    const away = papers([row({ paper: 'EXPORT_ENTRY', state: 'AGENT', by: 'AGENT', stops: false, product: null })], { from: 'PK', to: 'DE', destination: 'EXPORT' })
    expect(draw(away)).toContain('From Pakistan to Germany: over a customs border')
    expect(draw(away)).toContain('Our agent makes the customs papers')
    expect(draw(away, 'it')).toContain('Da Pakistan a Germania')
    expect(countryName('nonsense', 'en')).toBe('nonsense')
  })
})
