import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { stepWordsOf } from './model'

/**
 * owr-s5-f2 (FLOOR finish audit row 5; P floor.js:28 `myOp.ur`, lines.js:30-31 FL(op)): a chain step's name in the floor's language — in
 * Urdu its Urdu name over its English, elsewhere its own name, else the routing's name. Written, run at the end (the Owner's rule).
 */
describe('owr-s5-f2 — the chain step in the floor\'s language', () => {
  const step = { name: 'Sew the body', nameI18n: { ur: 'باڈی کی سلائی', it: 'Cuci il corpo' } }

  it('Urdu over English; another language its own word; none: the routing\'s name', () => {
    expect(stepWordsOf(step, 'ur')).toEqual({ words: 'باڈی کی سلائی', english: 'Sew the body' })
    expect(stepWordsOf(step, 'it')).toEqual({ words: 'Cuci il corpo', english: null })
    expect(stepWordsOf(step, 'en')).toEqual({ words: 'Sew the body', english: null })
    expect(stepWordsOf({ name: 'Pack' }, 'ur')).toEqual({ words: 'Pack', english: null })
    expect(stepWordsOf({ name: 'Pack', nameI18n: { ur: '  ' } }, 'ur')).toEqual({ words: 'Pack', english: null })
    expect(stepWordsOf(step, null)).toEqual({ words: 'Sew the body', english: null })
  })

  it('every chain step name on the floor goes through it (the chain page two-line, the homes\' cut chips one word)', () => {
    const src = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')
    expect(src('./view/ChainView.tsx')).not.toMatch(/\{(entry|step)\.name\}/)
    expect(src('../basket/home/view/BasketHomeView.tsx')).toContain('<ChainStepName step={step} oneLine />')
    expect(src('../leader/view/LeaderHomeView.tsx')).toContain('<ChainStepName step={step} oneLine />')
    // the office's three words of a step go through its stepName (no `{step.name}` drawn, no `step: step.name` in a sentence)
    expect(src('../../areas/production/chains/view/ChainsView.tsx')).not.toMatch(/\{step\.name\}|step: (selected\.)?step\.name\b/)
  })
})
