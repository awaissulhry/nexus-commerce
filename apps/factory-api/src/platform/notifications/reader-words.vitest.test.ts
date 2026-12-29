import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { readerWords } from './reader-words'
import { problemWords } from './rules/plant'

const WORDS = { it: 'Manca il riparo', en: 'Guard missing' }
const db = (company: string | null, users: Record<string, string | null>) =>
  ({
    company: { findUnique: async () => (company === null ? null : { locale: company }) },
    user: { findMany: async ({ where }: { where: { id: { in: string[] } } }) => where.id.in.flatMap((id) => (id in users ? [{ id, locale: users[id] }] : [])) },
  }) as unknown as Parameters<typeof readerWords>[0]

describe('words inside a notice', () => {
  it('each reads their own language; who has none, or one the office does not speak, the company\'s', async () => {
    const say = await readerWords(db('it', { anna: 'it', evan: 'en', nora: null, umar: 'fr' }), 'c', ['anna', 'evan', 'nora', 'umar'])
    expect(['anna', 'evan', 'nora', 'umar', 'gone'].map((id) => say(id, WORDS))).toEqual([WORDS.it, WORDS.en, WORDS.it, WORDS.it, WORDS.it])
    expect((await readerWords(db('en', {}), 'c', []))('nora', WORDS)).toBe(WORDS.en)
  })

  it('a language the factory gave a word reads it; one it gave none reads the English, never the word of another list', async () => {
    const say = await readerWords(db('it', { umar: 'ur' }), 'c', ['umar'])
    expect(say('umar', { ...WORDS, more: { ur: 'گارڈ غائب ہے' } })).toBe('گارڈ غائب ہے')
    expect([say('umar', WORDS), say('umar', { ...WORDS, more: { fr: 'Protection absente' } })]).toEqual([WORDS.en, WORDS.en])
  })

  it('what a machine has: the symptom that was tapped, else what somebody typed, else that something is wrong', () => {
    expect(problemWords({ description: 'It smokes', symptom: { labelIt: WORDS.it, labelEn: WORDS.en, labelI18n: { ur: 'گارڈ' } } })).toEqual({ ...WORDS, more: { ur: 'گارڈ' } })
    expect(problemWords({ description: 'It smokes', symptom: null })).toEqual({ it: 'It smokes', en: 'It smokes' })
    expect(problemWords({ description: null, symptom: null })).toEqual({ it: 'un problema', en: 'a problem' })
  })

  it('no rule of the bell takes the English word of a list for everybody', () => {
    const src = fileURLToPath(new URL('../../', import.meta.url))
    const rules = readdirSync(src, { recursive: true, encoding: 'utf8' }).filter((path) => /(?:notices|notifications\/rules\/[\w-]+|designer-asks)\.ts$/.test(path.replaceAll('\\', '/')) && !path.includes('.test.'))
    expect(rules.length).toBeGreaterThan(15)
    const english = rules.filter((path) => {
      const text = readFileSync(join(src, path), 'utf8')
      // Its words in one title, or read from the database without their Italian: a word kept in a variable before is seen too.
      return /title:[^\n]*(?:labelEn|nameEn|_WORDS\[[^\]]+\]\.en\b)/.test(text) || text.split('\n').some((line) => /\b(?:label|name)En\b/.test(line) && !/\b(?:label|name)It\b/.test(line))
    })
    expect(english).toEqual([])
  })
})
