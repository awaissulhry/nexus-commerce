import { readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { describe, expect, it } from 'vitest'
import { sized } from './size'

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
