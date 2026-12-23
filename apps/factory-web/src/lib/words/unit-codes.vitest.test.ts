import { readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { UNIT_SHORT } from '@nexus/factory-domain/product/units/words'
import en from '../../../messages/en/stock.json'
import itWords from '../../../messages/it/stock.json'

/**
 * A unit is said in words on every page: "12 pcs", "3.5 ft²", never its code (PCS, FT2). `unitShort` (factory-domain product/units/words) says it, or
 * `useUnitWords()` of lib/record-sections/Kit, or a catalogue's own `uom.*`. This walks the source, so a new page cannot bring a code back.
 */
const SRC = fileURLToPath(new URL('../../', import.meta.url))
const CODE = String.raw`[\w.?!\[\]]*\b(?:uom|baseUom|areaUom)`
const RAW: readonly RegExp[] = [
  // {line.uom} as the text of an element
  new RegExp(String.raw`(?<![=$\w.])\{${CODE}\}`),
  // `${quantity} ${line.uom}`: after a space or a slash, so not a key (`uom.${uom}`) or an id (`${id}|${uom}`)
  new RegExp(String.raw`(?:[ /]|&nbsp;)\$\{[\w.?!\[\]]+\.(?:uom|baseUom|areaUom)(?:\.toLowerCase\(\))?\}`),
  // t('…', { uom: line.uom })
  new RegExp(String.raw`\('[\w.:]+', \{[^{}]*\b(?:uom|unit): [\w.?!\[\]]+\.(?:uom|baseUom|areaUom)\b(?!\()(?: \?\? '')?(?:\.toLowerCase\(\))? ?[,}]`),
]
const sources = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) return entry.name === '_demo' ? [] : sources(path)
    return /\.tsx?$/.test(entry.name) && !/vitest|fixtures|design-data/.test(entry.name) ? [path] : []
  })
const rawIn = (line: string): boolean => !/^\s*(?:\/\/|\*|\/\*)/.test(line) && RAW.some((rule) => rule.test(line))

describe('a unit is said in words, never as its code', () => {
  it('the rule finds the ways a code was printed, and lets a key, an id and the words pass', () => {
    for (const line of ['{line.quantity} {line.uom} · {line.description}', '`${q(row.used)} ${row.uom}`,', "t('materials.toIssue', { quantity: q(line.toIssue), uom: line.baseUom })", "t('x', { unit: entry.uom.toLowerCase() })"]) expect(rawIn(line), line).toBe(true)
    for (const line of ['id: `${entry.locationId}|${entry.uom}`,', 't(`uom.${line.uom}`)', '`${q(row.used)} ${unitShort(row.uom, locale)}`', "t('x', { uom: unitShort(line.baseUom, locale) })", 'lines.map((line) => ({ itemId: line.item.id, uom: line.uom }))']) expect(rawIn(line), line).toBe(false)
  })
  it('no page prints one', () => {
    const found = sources(SRC).flatMap((path) => readFileSync(path, 'utf8').split('\n').flatMap((line, at) => (rawIn(line) ? [`${relative(SRC, path)}:${at + 1} ${line.trim().slice(0, 140)}`] : [])))
    expect(found).toEqual([])
  })
  it('the stock pages’ own words and the one table say the same', () => {
    for (const [uom, words] of Object.entries(UNIT_SHORT)) expect([(en.uom as Record<string, string>)[uom], (itWords.uom as Record<string, string>)[uom]], uom).toEqual([words.en, words.it])
  })
})
