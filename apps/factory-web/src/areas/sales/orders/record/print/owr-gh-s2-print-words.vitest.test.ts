import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { describe, expect, it } from 'vitest'
import { CHECK_CLASS } from '@nexus/factory-domain/production/print-start/checks'
import { RELEASE_OVERRIDABLE } from '@nexus/factory-domain/product/release/gate'
import { render, textOf } from '../../../../../lib/record-thread/parts/testing'
import type { PrintProblem } from './api'
import { designScreen as startScreen } from './fixtures'
import { PROBLEM_WORD_CODES, problemGroupsOf, problemPhraseOf } from './model'
import { PrintStartReady, type PrintStartViewModel } from './view/PrintStartView'

/**
 * owr-gh-s2-print-words (glitch hunt 2026-12-07, research-S2.md row T8): "Print and start the work" drew each problem in the API's
 * words — English sentences in an Italian window. Now each problem says its CODE in this app's words (print-start
 * `start.problem.<CODE>`), with the numbers the API sends (`params`); a code this app does not know keeps the API's words. The
 * problems of one check of one work order (one per cell) say the same: one row. Made-up data (./fixtures.ts).
 */

const words = (lang: 'en' | 'it'): { start: { problem: Record<string, string> } } => JSON.parse(readFileSync(new URL(`../../../../../../messages/${lang}/print-start.json`, import.meta.url), 'utf8'))
const modelOf = (id: string): PrintStartViewModel => startScreen.cases.find((item) => item.id === id)!.model
const body = (model: PrintStartViewModel, locale: 'en' | 'it' = 'en'): string => render(createElement(PrintStartReady, { preview: model.preview!, model }), locale)
const problem = (code: string, more: Partial<PrintProblem> = {}): PrintProblem => ({ code, class: 'WARN', workOrderNumber: 'WO-1', words: `${code} in English`, ...more })

describe('owr-gh-s2-print-words — every print problem code has words in both languages', () => {
  it('each code the API can send (those of the print, and what a product lacks to be released) is one this app says', () => {
    expect([...PROBLEM_WORD_CODES].sort()).toEqual([...Object.keys(CHECK_CLASS), ...RELEASE_OVERRIDABLE].sort())
  })

  it('en and it name every code (what is counted by its plural forms)', () => {
    for (const lang of ['en', 'it'] as const) {
      const said = words(lang).start.problem
      for (const code of PROBLEM_WORD_CODES) {
        if (code === 'SIZES_TO_FOLLOW' || code === 'FIRST_YES_WAITS') expect([said[`${code}_one`], said[`${code}_other`]].every(Boolean), `${lang} ${code}`).toBe(true)
        else expect(said[code], `${lang} ${code}`).toBeTruthy()
      }
    }
  })
})

describe('owr-gh-s2-print-words — a problem by its code', () => {
  it('a known code: its key and numbers; an unknown code (a product\'s own stop): null, so the API\'s words say it', () => {
    expect(problemPhraseOf(problem('RELEASE_SCOPE'))).toEqual({ key: 'start.problem.RELEASE_SCOPE', params: {} })
    expect(problemPhraseOf(problem('SIZES_TO_FOLLOW', { params: { line: 2, count: 4 } }))).toEqual({ key: 'start.problem.SIZES_TO_FOLLOW', params: { line: 2, count: 4 } })
    expect(problemPhraseOf(problem('A_NEW_STOP'))).toBeNull()
  })

  it('a code whose words need numbers the API did not send keeps the API\'s words', () => {
    expect(problemPhraseOf(problem('SIZES_TO_FOLLOW'))).toBeNull()
    expect(problemPhraseOf(problem('BASKETS', { class: 'STRUCTURE', params: { count: 12000 } }))).toBeNull()
  })

  it('one check of one work order, cell after cell: one row; another work order or other numbers: its own row', () => {
    const groups = problemGroupsOf([
      problem('RELEASE_SCOPE', { words: 'RED M: not released.' }),
      problem('RELEASE_SCOPE', { words: 'RED L: not released.' }),
      problem('RELEASE_SCOPE', { workOrderNumber: 'WO-2' }),
      problem('SIZES_TO_FOLLOW', { workOrderNumber: null, params: { line: 1, count: 2 } }),
      problem('SIZES_TO_FOLLOW', { workOrderNumber: null, params: { line: 3, count: 2 } }),
      problem('A_NEW_STOP', { words: 'The routing has no operations yet.' }),
      problem('A_NEW_STOP', { words: 'Operation 3: its minutes must be above 0.' }),
      problem('CREDIT_HOLD', { class: 'MONEY', workOrderNumber: null }),
    ])
    expect(groups.mustFix.map((row) => row.code)).toEqual(['CREDIT_HOLD'])
    expect(groups.warnings.map((row) => [row.code, row.workOrderNumber, row.params?.line ?? row.words])).toEqual([
      ['RELEASE_SCOPE', 'WO-1', 'RED M: not released.'],
      ['RELEASE_SCOPE', 'WO-2', 'RELEASE_SCOPE in English'],
      ['SIZES_TO_FOLLOW', null, 1],
      ['SIZES_TO_FOLLOW', null, 3],
      ['A_NEW_STOP', 'WO-1', 'The routing has no operations yet.'],
      ['A_NEW_STOP', 'WO-1', 'Operation 3: its minutes must be above 0.'],
    ])
  })
})

describe('owr-gh-s2-print-words — the window says the problems in the person\'s language', () => {
  it('Italian: the credit hold and the material shortage in Italian, never the API\'s English sentences', () => {
    const html = body(modelOf('refused'), 'it')
    expect(html).toContain('Il credito del cliente è bloccato: il lavoro parte quando l&#x27;amministrazione lo lascia passare.')
    expect(html).toContain('<b>WO-2026-0042: </b>Del materiale non è ancora qui.')
    expect(html).not.toContain('The customer is on credit hold.')
    expect(html).not.toContain('Not enough leather')
  })

  it('English: the same codes in this app\'s English words', () => {
    const html = body(modelOf('refused'))
    expect(html).toContain('The customer&#x27;s credit is on hold: the work starts once finance lets it through.')
    expect(html).toContain('<b>WO-2026-0042: </b>Some material is not here yet.')
  })

  it('the numbers the API sends are in the words; a code this app does not know keeps the API\'s words', () => {
    const base = modelOf('warn')
    const preview = { ...base.preview!, problems: [problem('SIZES_TO_FOLLOW', { workOrderNumber: null, params: { line: 2, count: 1 } }), problem('A_NEW_STOP', { words: 'The routing has no operations yet.' })] }
    const html = body({ ...base, preview }, 'it')
    expect(textOf(html)).toContain('Riga 2 · Gloves: 1 pezzo non ha ancora la taglia.')
    expect(html).toContain('<b>WO-1: </b>The routing has no operations yet.')
  })
})
