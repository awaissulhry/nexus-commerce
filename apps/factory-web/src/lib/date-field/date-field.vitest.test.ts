import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { createElement } from 'react'
import { renderToString } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { Field } from '@nexus/ui/components'
import { messagesFor } from '../i18n/messages'
import { I18nProvider } from '../i18n/provider'
import { DateField } from '../i18n/ds-parts'
import { problemOf, readDay, saidDay, shownDay, withSlashes } from './date-text'

const SRC = join(import.meta.dirname, '../..')
/** Types one letter after the other, as a person does. */
const typed = (letters: string, from = ''): string => [...letters].reduce((text, letter) => withSlashes(text + letter, text), from)

describe('a day that is typed', () => {
  it('is read day first, with any mark between, with none, and as it is copied from elsewhere', () => {
    for (const text of ['31/12/2026', '31.12.2026', '31-12-2026', '31 12 2026', '31122026', '2026-12-31', ' 31/12/2026 ']) expect(readDay(text), text).toEqual({ kind: 'day', iso: '2026-12-31', whole: true })
    for (const text of ['5/1/27', '05-01-27', typed('050127'), typed('5/1/27')]) expect(readDay(text), text).toMatchObject({ kind: 'day', iso: '2027-01-05' })
    // The month as a word: 5/1/27 is another day for an American, so the field says which it took.
    expect([saidDay('2027-01-05', 'it-IT'), saidDay('2027-01-05', 'en-GB')]).toEqual(['5 gennaio 2027', '5 January 2027'])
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
    // "64" for 1964 never becomes 2064 without a word; the papers of a factory end within twenty years.
    expect(readDay('050164', 2026)).toEqual({ kind: 'short' })
    expect(readDay('31/12/46', 2026)).toMatchObject({ iso: '2046-12-31' })
    expect(readDay('31/12/47', 2026)).toEqual({ kind: 'short' })
    expect(problemOf('05/01/64', { clearable: true })).toEqual({ key: 'short' })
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
    // `Field` says of its control that something is wrong: the edge and the screen reader have it.
    expect(renderToString(createElement(I18nProvider, { locale: 'en', messages: messagesFor('en', ['shell']) }, createElement(Field, { label: 'From', error: 'A date is missing.' } as never, createElement(DateField, { value: '', onChange: () => undefined }))))).toMatch(/<input[^>]*aria-invalid="true"/)
    // At rest the page's own word stands.
    expect(draw('en', { placeholder: 'No end' })).toContain('placeholder="No end"')
  })
  it('a field that acts at once waits until the day is typed to its end: a day is written once, a board is read once', () => {
    for (const [file, times] of [
      ['areas/finance/invoices/record/front/view/FrontView.tsx', 1], ['areas/home/tasks/view/TasksView.tsx', 1], ['areas/sales/orders/record/view/production/WorkOrdersSection.tsx', 1],
      ['areas/warehouse/transfers/record/view/TransitTab.tsx', 1], ['areas/purchasing/subcontracting/record/view/OperationsTab.tsx', 1], ['areas/quality/capa/record/view/ActionDrawer.tsx', 1],
      ['areas/planning/board/view/BoardView.tsx', 1], ['areas/planning/capacity/view/CapacityView.tsx', 2], ['areas/production/dispatch/view/DispatchView.tsx', 1],
      ['areas/production/reports/view/ReportsView.tsx', 1], ['areas/finance/receivables/view/ReceivablesView.tsx', 1], ['areas/finance/reports/view/ValuationView.tsx', 1],
      ['lib/order-draft/view/OrderTop.tsx', 1], ['lib/request-compose/view/RequestCompose.tsx', 1],
    ] as const)
      expect(readFileSync(join(SRC, file), 'utf8').match(/<DateField\s+whenLeft\b/g), file).toHaveLength(times)
  })

  it('every date of the office and of the portal can be typed: no page takes the calendar alone', () => {
    const pages = readdirSync(SRC, { recursive: true, encoding: 'utf8' }).filter((path) => path.endsWith('.tsx') && !path.startsWith(join('app', 'design')) && !path.includes('ds-words-lab'))
    const all = pages.map((path) => [path, readFileSync(join(SRC, path), 'utf8')] as const)
    const own = all.filter(([path, text]) => /import \{[^}]*\bDate(?:Time)?Field\b[^}]*\} from '@nexus\/ui/.test(text) && path !== join('lib', 'date-field', 'DateField.tsx'))
    expect(own.map(([path]) => path)).toEqual([])
    expect(readFileSync(join(SRC, 'lib/i18n/ds-parts.tsx'), 'utf8')).toMatch(/export const DateField = [\s\S]{0,120}<TypedDateField /)
    expect(readFileSync(join(SRC, 'lib/zoned-moment/DateTimeField.tsx'), 'utf8')).toContain("import { DateField } from '../date-field/DateField'")
  })
})
