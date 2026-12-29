import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { createElement } from 'react'
import { renderToString } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { messagesFor } from '../i18n/messages'
import { I18nProvider } from '../i18n/provider'
import { DateField } from './DateField'
import { problemOf, readDay, shownDay, withSlashes } from './date-text'

const SRC = join(import.meta.dirname, '../..')
/** Types one letter after the other, as a person does. */
const typed = (letters: string, from = ''): string => [...letters].reduce((text, letter) => withSlashes(text + letter, text), from)

describe('a day that is typed', () => {
  it('is read day first, with any mark between, with none, and as it is copied from elsewhere', () => {
    for (const text of ['31/12/2026', '31.12.2026', '31-12-2026', '31 12 2026', '31122026', '2026-12-31', ' 31/12/2026 ']) expect(readDay(text), text).toEqual({ kind: 'day', iso: '2026-12-31', whole: true })
    expect(readDay('3/1/2027')).toEqual({ kind: 'day', iso: '2027-01-03', whole: true })
    // A year of two figures may go on: "31/12/20" on the way to 2026.
    expect(readDay('31/12/26')).toEqual({ kind: 'day', iso: '2026-12-31', whole: false })
    expect(readDay('29/02/2028')).toMatchObject({ iso: '2028-02-29' })
  })
  it('is no day when no calendar has it, and not finished while figures are missing', () => {
    for (const text of ['31/02/2026', '29/02/2027', '12/31/2026', '00/01/2026', 'tomorrow']) expect(readDay(text).kind, text).toBe('wrong')
    for (const text of ['3', '31/', '31/12', '31/12/2']) expect(readDay(text).kind, text).toBe('part')
    expect(readDay('  ')).toEqual({ kind: 'empty' })
  })
  it('gets its slashes by itself, and gives them up when somebody takes figures away', () => {
    expect(typed('31122026')).toBe('31/12/2026')
    expect(typed('31.12.2026')).toBe('31/12/2026')
    expect(typed('3/1/2027')).toBe('3/1/2027')
    expect(withSlashes('31/1', '31/12')).toBe('31/1')
    expect(withSlashes('31/', '31/1')).toBe('31/')
    // Pasted in one go.
    expect([withSlashes('31122026', ''), withSlashes('2026-12-31', '')]).toEqual(['31/12/2026', '2026-12-31'])
  })
  it('says why it does not count', () => {
    const limits = { min: '2026-01-01', max: '2026-12-29', clearable: false }
    expect(problemOf('29/12/2026', limits)).toBeNull()
    expect(problemOf('30/12/2026', limits)).toEqual({ key: 'late', day: '29/12/2026' })
    expect(problemOf('31/12/2025', limits)).toEqual({ key: 'early', day: '01/01/2026' })
    expect(problemOf('31/02/2026', limits)).toEqual({ key: 'wrong', text: '31/02/2026' })
    // A slip of a finger, and a day of birth.
    expect(problemOf('31/12/3026', { clearable: true })).toEqual({ key: 'year', year: '3026' })
    expect(problemOf('31/12/0026', { clearable: true })).toEqual({ key: 'year', year: '0026' })
    expect(problemOf('05/01/1964', { clearable: true })).toBeNull()
    expect(problemOf('', limits)).toEqual({ key: 'needed' })
    expect(problemOf('', { clearable: true })).toBeNull()
    expect([shownDay('2026-12-29'), shownDay('')]).toEqual(['29/12/2026', ''])
  })
})

describe('the date field', () => {
  const draw = (locale: 'en' | 'it', props: Partial<Parameters<typeof DateField>[0]> = {}) =>
    renderToString(createElement(I18nProvider, { locale, messages: messagesFor(locale, ['shell']) }, createElement(DateField, { value: '', onChange: () => undefined, ...props })))
  it('is a text field with the calendar behind a small button, in the language of the page', () => {
    const html = draw('it', { value: '2026-12-31', id: 'from', ariaLabel: 'Dal' })
    expect(html).toMatch(/<input[^>]*id="from"[^>]*>/)
    expect(html).toMatch(/<input[^>]*value="31\/12\/2026"/)
    expect(html).toMatch(/<button[^>]*aria-label="Apri il calendario/)
    expect(draw('it')).toContain('placeholder="gg/mm/aaaa"')
    expect(draw('en')).toContain('placeholder="dd/mm/yyyy"')
    // At rest the page's own word stands.
    expect(draw('en', { placeholder: 'No end' })).toContain('placeholder="No end"')
  })
  it('every date of the certificates and of the tests can be typed: a year back was eleven presses', () => {
    for (const area of ['areas/compliance/certificates', 'areas/compliance/tests']) {
      const pages = readdirSync(join(SRC, area), { recursive: true, encoding: 'utf8' }).filter((path) => path.endsWith('.tsx') && readFileSync(join(SRC, area, path), 'utf8').includes('<DateField'))
      expect(pages.length).toBeGreaterThan(2)
      for (const path of pages) expect(readFileSync(join(SRC, area, path), 'utf8'), path).toContain("lib/date-field/DateField'")
    }
  })
})
