import { readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { describe, expect, it } from 'vitest'
import { createTranslator } from './i18n/messages'
import { sized, sizedCsv } from './size'

/**
 * A size is drawn as the shop writes it ("39-42"), never by its code ("39_42"). Whoever writes a new page finds it here at once: `sized(size)`, or a
 * sentence of `t()` with the size in it, which does it by itself.
 */
const SRC = join(__dirname, '..')
const files = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((entry) => (entry.isDirectory() ? (entry.name === 'node_modules' || entry.name.startsWith('design') ? [] : files(join(dir, entry.name))) : entry.name.endsWith('.tsx') && !entry.name.includes('.test.') ? [join(dir, entry.name)] : []))

/** A size alone between two tags, or as the words of a cell: `<b>{row.size}</b>`, `cells: [line.size, …]`. */
const DRAWN = [/>\s*\{(?:[\w$.?!]*\.)?(?:size|sizeCode|baseSize)(?: \?\? '[^']*')?\}\s*</g, /cells: \[(?:[^\]\n]*, )?[\w$.?!]+\.(?:size|sizeCode|baseSize)(?: \?\? '[^']*')?[,\]]/g]
export const rawSizes = (source: string): string[] => DRAWN.flatMap((rule) => [...source.matchAll(rule)].map((found) => found[0]))

describe('a size is drawn as the shop writes it', () => {
  it('sees a raw size, and lets a said one pass', () => {
    expect([rawSizes('<b>{row.size}</b>'), rawSizes("<td>{line?.size ?? '—'}</td>"), rawSizes("cells: [line.sku, line.size, '1']")].map((found) => found.length)).toEqual([1, 1, 1])
    expect(rawSizes("<b>{sized(row.size)}</b> <Icon size={14} /> cells: [sized(line.size)] <p>{t('row.size', { size: row.size })}</p>")).toEqual([])
    expect([sized('39_42'), sized('52'), sized(null)]).toEqual(['39-42', '52', null])
  })
  it('no page draws the code of a size', () => {
    const found = files(SRC).flatMap((file) => rawSizes(readFileSync(file, 'utf8')).map((words) => `${relative(SRC, file)}: ${words.trim()}`))
    expect(found).toEqual([])
  })
})

describe('a sentence says a size only where its word is a size', () => {
  const t = createTranslator('en', { size: 'Size {size}', sizes: 'Sizes {sizes}', lot: 'Lot {lot} of {number}', cell: '{colour} · {article}' })
  it('the size as the shop writes it; a lot, an order and an article as they are', () => {
    expect([t('size', { size: '39_42' }), t('sizes', { sizes: '39_42, S_M' })]).toEqual(['Size 39-42', 'Sizes 39-42, S/M'])
    expect([t('lot', { lot: '24_118', number: '100_22' }), t('cell', { colour: 'FR_12', article: 'IT_300' })]).toEqual(['Lot 24_118 of 100_22', 'FR_12 · IT_300'])
  })
})

describe('a file that somebody takes away says the size as the page does', () => {
  /** A size alone between two commas, or on a line of its own: a column of a file. */
  const COLUMN = /(?:^\s+|[[,] )(?:[\w$]+\??\.)+(?:size|baseSize)(?: \?\? (?:'[^']*'|[\w.]+))?,/gm
  const rawColumns = (source: string): string[] => source.split('\n').filter((line) => !/size: |colId|params|useMemo|useCallback|useEffect/.test(line)).flatMap((line) => [...line.matchAll(COLUMN)].map((found) => found[0].trim()))
  it('sees a raw column, and lets a said one pass; "6-8" is no date', () => {
    expect(rawColumns("    row.size,\n  [row.code, line.size ?? '', row.name]")).toHaveLength(2)
    expect(rawColumns("  [row.code, sizedCsv(line.size) ?? '', row.name]")).toEqual([])
    expect([sizedCsv('6_8'), sizedCsv('39_42'), sizedCsv('S_M'), sizedCsv(null)]).toEqual(['6–8', '39–42', 'S/M', null])
  })
  it('no file of a page has the code of a size', () => {
    const every = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((entry) => (entry.isDirectory() ? every(join(dir, entry.name)) : /\.tsx?$/.test(entry.name) && !/\.test\.|fixtures/.test(entry.name) ? [join(dir, entry.name)] : []))
    const found = every(SRC).flatMap((file) => {
      const source = readFileSync(file, 'utf8')
      return /csv/i.test(source) ? rawColumns(source).map((words) => `${relative(SRC, file)}: ${words}`) : []
    })
    expect(found).toEqual([])
  })
})

