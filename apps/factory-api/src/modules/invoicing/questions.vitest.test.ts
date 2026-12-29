import { readdirSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { ISSUE_WARNING_CODES } from '@nexus/factory-domain/invoicing/checks'
import { problemRows } from './presses/store'

/** Each question of an invoice is asked in the reader's language: it is made by `problemSaid` (domain invoicing/questions), never as a bare code and sentence. */
const FOLDER = fileURLToPath(new URL('.', import.meta.url))
const sources = readdirSync(FOLDER, { recursive: true, encoding: 'utf8' }).filter((name) => name.endsWith('.ts') && !name.endsWith('.test.ts'))

describe('the questions of an invoice', () => {
  it('none is made with its English sentence alone', () => {
    const bare = sources.flatMap((name) => {
      const text = readFileSync(`${FOLDER}/${name}`, 'utf8')
      return ISSUE_WARNING_CODES.filter((code) => new RegExp(`code: '${code}', path`).test(text)).map((code) => `${name}: ${code}`)
    })
    expect(sources.length).toBeGreaterThan(50)
    expect(bare).toEqual([])
  })
  it('a row of "make and send" keeps both languages', () => {
    const words = { en: 'A question.', it: 'Una domanda.' }
    expect(problemRows([{ path: 'override/NO_TAX_NUMBER', message: words.en, words }, { path: 'override/PRICE_ZERO', message: 'English' }], '')).toEqual([
      { code: 'NO_TAX_NUMBER', path: 'override/NO_TAX_NUMBER', message: words.en, said: words },
      { code: 'PRICE_ZERO', path: 'override/PRICE_ZERO', message: 'English' },
    ])
  })
})
