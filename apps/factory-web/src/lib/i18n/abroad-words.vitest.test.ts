import { createElement } from 'react'
import { describe, expect, it } from 'vitest'
import { render, textOf } from '../record-thread/parts/testing'
import { LOCALES } from './locales'
import { ABROAD_WORDS, abroadWordsOf, CATALOGUE, placeholdersOf } from './messages'
import { ReaderProvider, useT } from './provider'

/** The office of a company outside Italy reads no Italian thing where the shared words name one (messages.ts Reader `abroad`). */
const words = (locale: (typeof LOCALES)[number]): [string, string, string][] =>
  Object.entries(CATALOGUE[locale][ABROAD_WORDS] ?? {}).map(([path, text]) => [path.slice(0, path.indexOf('.')), path.slice(path.indexOf('.') + 1), text])

describe('the words of a company outside Italy (abroad-words.json)', () => {
  it('each one is a key of its shared catalogue, says it otherwise, with the same placeholders, in every language', () => {
    expect(words('en').length).toBeGreaterThan(0)
    for (const locale of LOCALES) {
      expect(words(locale).map(([namespace, key]) => `${namespace}.${key}`), locale).toEqual(words('en').map(([namespace, key]) => `${namespace}.${key}`))
      for (const [namespace, key, text] of words(locale)) {
        const shared = CATALOGUE[locale][namespace]?.[key]
        expect(shared, `${locale} ${namespace}:${key}`).toBeTypeOf('string')
        expect(text, `${locale} ${namespace}:${key}`).not.toBe(shared)
        expect(placeholdersOf(text), `${locale} ${namespace}:${key}`).toEqual(placeholdersOf(shared ?? ''))
      }
    }
  })

  it('names no Italian tax, no code of the tax office and no courtesy copy', () => {
    for (const locale of LOCALES) for (const [namespace, key, text] of words(locale)) expect(text.replace(/\{\w+\}/g, ''), `${locale} ${namespace}:${key}`).not.toMatch(/\b(VAT|IVA|SDI|TD\d\d|FatturaPA|DPR)\b|courtesy|cortesia/i)
  })

  it('its office reads them from the same key; everybody else reads the shared word', () => {
    const Probe = () => createElement('p', null, useT('orders')('docType.TD01'))
    const read = (reader: 'office' | 'abroad' | 'outside') => textOf(render(createElement(ReaderProvider, { reader }, createElement(Probe)), 'en'))
    expect([read('office'), read('abroad'), read('outside')]).toEqual(['Invoice (TD01)', 'Invoice', 'Invoice (TD01)'])
    expect(abroadWordsOf('en', 'orders')['summary.vat']).toBe('Tax')
  })
})
