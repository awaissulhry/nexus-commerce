import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { expect, it } from 'vitest'
import { requirementNames } from './names'

/** The requirements the app brings are named in Italian too; what a company wrote is never changed. */
const seed = (file: string) => readFileSync(fileURLToPath(new URL(`../../../../factory-db/seed/${file}.ts`, import.meta.url)), 'utf8')
/** Every requirement row of the two files: its code, its name, and whether it has its own names by language. */
const BROUGHT = ['compliance-rules', 'recall'].flatMap((file) =>
  [...seed(file).matchAll(/code: '([A-Z0-9-]+)',\n\s+name: '((?:[^'\\]|\\.)*)',\n(\s+nameI18n)?(?=[\s\S]{0,400}?kind: ComplianceRequirementKind)/g)].map(([, code, name, own]) => ({ code: code!, name: name!.replace(/\\'/g, "'"), own: own !== undefined })),
)

it('each one the app brings with an English name alone has an Italian one', () => {
  expect(BROUGHT.length).toBeGreaterThan(11)
  for (const { code, name, own } of BROUGHT.filter((entry) => entry.code !== 'FR')) if (!own) expect(requirementNames({ code, name, nameI18n: {} }).it, `${code}: ${name}`).toMatch(/\S/)
})
it('a name somebody wrote stays, in either language', () => {
  const row = { code: 'IMPORTER-UK', name: 'An importer established in the United Kingdom is named', nameI18n: {} }
  expect(requirementNames(row)).toEqual({ it: 'È indicato un importatore che sta nel Regno Unito' })
  expect(requirementNames({ ...row, nameI18n: { it: 'Il nostro importatore' } })).toEqual({ it: 'Il nostro importatore' })
  expect(requirementNames({ ...row, name: 'Our importer' })).toEqual({})
  expect(requirementNames({ code: 'MINE', name: 'Mine', nameI18n: { en: 'Mine' } })).toEqual({ en: 'Mine' })
})
