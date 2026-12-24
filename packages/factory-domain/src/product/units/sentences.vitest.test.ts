import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, it } from 'vitest'
import { unitList, withUnit } from './words'

const ROOT = fileURLToPath(new URL('../../../../../', import.meta.url))
const filesOf = (dir: string): string[] =>
  readdirSync(join(ROOT, dir), { withFileTypes: true }).flatMap((entry) => (entry.isDirectory() ? (entry.name === 'testing' ? [] : filesOf(`${dir}/${entry.name}`)) : entry.name.endsWith('.ts') && !entry.name.endsWith('.test.ts') ? [`${dir}/${entry.name}`] : []))

/**
 * A quantity with a unit's code behind it, in a sentence of the server: "28 of 40 PCS decided". Each file here keeps the code on purpose, and why.
 * (inventory/opening/rules.ts says codes too: its rows come from a file where the person typed them, and they are to be typed there again.)
 */
const KEEPS: Readonly<Record<string, string>> = {
  'packages/factory-domain/src/quality/ncr/rules.ts': 'the text a closing signature signs: its fingerprint is kept',
  'packages/factory-domain/src/purchasing/revisions/revisions.ts': 'a value to compare; the page and the paper say it in words (:quantity)',
  'packages/factory-domain/src/purchasing/document.ts': 'the unit comes in words already (uomText)',
  'apps/factory-api/src/modules/quality/holds/store.ts': 'the page reads the code and says it in the language of the reader (areas/quality/holds/model)',
  'apps/factory-api/src/platform/approvals/kinds/material-substitution.ts': 'the value of a change: the approval says it in both languages (approvals/value-words)',
  'apps/factory-api/src/modules/product/techpack/facts.ts': 'kept with the version; the paper says it in words (techpack/paper outputText)',
}

it('no sentence of the server says a quantity with the code of its unit', () => {
  const found = ['packages/factory-domain/src', 'apps/factory-api/src'].flatMap(filesOf).flatMap((file) =>
    readFileSync(join(ROOT, file), 'utf8')
      .split('\n')
      .flatMap((line, index) => (/^\s*(\*|\/\/)/.test(line) || !/\$\{[^{}]*\} \$\{(?:[\w!?]+\.)*\w*[uU]om(?: \?\? '')?\}/.test(line) ? [] : [`${file}:${index + 1}`])),
  )
  expect(found.filter((place) => !KEEPS[place.replace(/:\d+$/, '')])).toEqual([])
  // What is on the list and says no code any more goes from it.
  expect(Object.keys(KEEPS).filter((file) => !found.some((place) => place.startsWith(`${file}:`)))).toEqual([])
})

it('a quantity in a sentence: one of a thing is said as one, and a list of units is in words', () => {
  expect([withUnit('28', 'PCS', 'en'), withUnit(1, 'HIDE', 'en'), withUnit('1.0000', 'HIDE', 'it'), withUnit('3.5', 'FT2', 'it'), withUnit('2', null, 'en'), withUnit('2', 'STK', 'en')]).toEqual(['28 pcs', '1 hide', '1.0000 pelle', '3.5 ft²', '2', '2 STK'])
  expect(unitList(['PCS', 'M2', 'HIDE'], 'en')).toBe('pcs, m², hides')
})
