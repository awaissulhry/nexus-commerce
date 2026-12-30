import { readdirSync, readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { mapHeaders, type MappableColumn } from '@nexus/factory-domain/imports/headers'
import { PORTAL_PACKING_LIST } from '@nexus/factory-domain/purchasing/ship-notices/importer'
import { portalOrderLinesImporter } from '@nexus/factory-domain/sales/portal-ordering/upload'
import { parsePastedSheet } from '@nexus/factory-domain/sales/quote-bulk/rules'

/** A page that says how a sheet names its columns, and the reader of that sheet: whoever does what the page says is read. In both languages. */
const LOCALES = ['it', 'en'] as const
const file = (locale: string, name: string) => JSON.parse(readFileSync(new URL(`../../../messages/${locale}/${name}.json`, import.meta.url), 'utf8')) as Record<string, unknown>
const word = (locale: string, name: string, key: string): string => key.split('.').reduce<unknown>((at, part) => (at as Record<string, unknown>)[part], file(locale, name)) as string
/** "Columns: style, colour, size." → its names. */
const listed = (sentence: string): string[] => sentence.slice(sentence.lastIndexOf(': ') + 2).replace(/\.$/, '').split(', ')
const taken = (columns: Readonly<Record<string, MappableColumn>>, name: string): string | undefined => mapHeaders(columns, [name]).columns[0]?.column

/** The sentences that list the columns of a sheet: [catalogue, key, its reader]. */
const LISTS = [
  ['portal-ordering', 'upload.templateHint', portalOrderLinesImporter.columns],
  ['portal-deliveries', 'packing.dropHint', PORTAL_PACKING_LIST.columns],
] as const

describe('the column names a page writes are names its reader takes', () => {
  it.each(LOCALES)('lines pasted into a quote (%s)', (locale) => {
    const said = (key: string, pattern: RegExp) => pattern.exec(word(locale, 'sales-quotes-depth', key))?.[1] ?? `nothing in ${key}`
    const pattern = locale === 'it' ? /colonna (.+)\.$/ : /names a (.+) column\.$/
    const names = [said('paste.problem.style', pattern), said('paste.problem.colourway', pattern)]
    // The hint above the field and the refusal under it name them the same way.
    for (const name of names) for (const key of ['paste.areaHint', 'paste.problem.shape']) expect(word(locale, 'sales-quotes-depth', key)).toContain(name)
    for (const head of [names, [word(locale, 'sales-quotes-depth', 'table.col.style'), word(locale, 'sales-quotes-depth', 'table.col.colourway')]]) expect(parsePastedSheet(`${head.join('\t')}\t48\nA\tB\t1`)).toMatchObject({ problems: [], rows: [{ style: 'A', colourway: 'B', cells: { 48: '1' } }] })
  })

  it.each(LOCALES)('every sentence that lists the columns of a sheet (%s)', (locale) => {
    for (const [name, key, columns] of LISTS) {
      const names = listed(word(locale, name, key))
      expect(names.length, key).toBeGreaterThan(3)
      const found = names.map((one) => taken(columns, one) ?? `"${one}" is not read`)
      expect(new Set(found).size, `${key}: ${found.join(', ')}`).toBe(names.length)
      expect(found.filter((one) => !(one in columns)), key).toEqual([])
    }
  })

  it.each(LOCALES)('the table that shows what was read names it as the sheet may (%s)', (locale) => {
    for (const column of ['style', 'colour', 'size', 'quantity', 'yourCode']) expect(taken(portalOrderLinesImporter.columns, word(locale, 'portal-ordering', `upload.col.${column}`)), column).toBe(column)
    for (const [title, column] of Object.entries({ hide: 'hideNumber', line: 'line', area: 'area', grade: 'grade', thickness: 'thicknessMm', dyeBatch: 'dyeBatch', note: 'note' })) expect(taken(PORTAL_PACKING_LIST.columns, word(locale, 'portal-deliveries', `hide.${title}`)), title).toBe(column)
  })

  it('a new sentence that lists the columns of a sheet is tried here too', () => {
    const lists: string[] = []
    const walk = (name: string, words: unknown, key: string): void => {
      if (typeof words === 'string') return void (/(?:\bColumns|\bCSV|\bExcel)\b[^:.]*: [^.:{]+(?:, [^.:{]+){2,}\.?$/.test(words) && lists.push(`${name} ${key}`))
      if (words && typeof words === 'object') for (const [inner, value] of Object.entries(words)) walk(name, value, key ? `${key}.${inner}` : inner)
    }
    for (const name of readdirSync(new URL('../../../messages/en/', import.meta.url))) walk(name.replace('.json', ''), file('en', name.replace('.json', '')), '')
    expect(lists.sort()).toEqual(LISTS.map(([name, key]) => `${name} ${key}`).sort())
  })
})
