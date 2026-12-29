import { readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { expect, it } from 'vitest'

/**
 * A sentence that names a size says it as the shop writes it ("39-42"), never its code (39_42): `sizeShown(size)`. Whoever writes a new sentence finds it
 * here at once. A key, a place of a problem (`body/sizes/3`) and what is compared keep the code.
 */
const SRC = join(__dirname, '../..')
const files = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((entry) => (entry.isDirectory() ? (entry.name === 'generated' ? [] : files(join(dir, entry.name))) : /\.ts$/.test(entry.name) && !/\.test\.ts$|fixtures/.test(entry.name) ? [join(dir, entry.name)] : []))

/** "size ${line.size}", "sizes ${range.join(', ')}", "taglia ${size}": the word and, close behind it, the bare code. */
const RAW = /\b(?:[Ss]izes?|[Tt]agli[ae])(?:\(s\))? (?:[\w ,'’:(]{0,48})\$\{(?![A-Z_]+\.)(?:[\w$.?!]*\.)?(?:size|sizes|baseSize|sizeCode|range|outside|offered|below)(?:\[0\])?!?(?:\.join\([^)]*\))?\}/g
export const rawSizes = (source: string): string[] => [...source.matchAll(RAW)].map((found) => found[0])

it('sees a raw size in a sentence, and lets a said one pass', () => {
  expect(rawSizes('`Size ${row.size} is named twice.` `Sizes ${outside.join(", ")} left` `la taglia ${size}`')).toHaveLength(3)
  expect(rawSizes('`Size ${sizeShown(row.size)} is named twice.` `${sizes.length} sizes` `size:${id}`')).toEqual([])
})
it('no sentence says the code of a size', () => {
  expect(files(SRC).flatMap((file) => rawSizes(readFileSync(file, 'utf8')).map((words) => `${relative(SRC, file)}: ${words}`))).toEqual([])
})
