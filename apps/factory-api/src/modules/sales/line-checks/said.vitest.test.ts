import { describe, expect, it } from 'vitest'
import { lineCheckOf, lineProblems } from './overrides'
import type { LineFinding } from './index'
import { findingSaid } from './said'

const finding = (code: string, details: Record<string, unknown> = {}, seqs: readonly number[] = [10]): LineFinding => ({ check: 'minimums', code, severity: 'BLOCKS', lineIds: [], seqs, message: 'The rule’s own sentence.', details })

describe('a line rule’s stop in both languages', () => {
  it('a small run says its pieces and the minimum', () => {
    expect(findingSaid(finding('BELOW_MINIMUM', { quantity: 5, minQuantity: 20, per: 'LINE' }))).toEqual({ en: 'The rule’s own sentence.', it: 'Riga 10: 5 pezzi, il minimo è 20 per riga.' })
    expect(findingSaid(finding('BELOW_MINIMUM', { quantity: 5, minQuantity: 20, per: 'LINE', subjectIt: 'giacche', note: 'Chiedi alla sala taglio.' }))?.it).toBe('Riga 10, giacche: 5 pezzi, il minimo è 20 per riga. Chiedi alla sala taglio.')
    expect(findingSaid(finding('BELOW_MINIMUM', { quantity: 1, minQuantity: 20, per: 'ORDER' }, [10, 20]))?.it).toBe('Righe 10, 20: 1 pezzo, il minimo è 20 per ordine.')
  })
  it('it goes with the check that the window asks, and with the refusal of an order', () => {
    const small = finding('BELOW_MINIMUM', { quantity: 5, minQuantity: 20, per: 'COLOURWAY' })
    expect(lineCheckOf(small).said?.it).toBe('Riga 10: 5 pezzi, il minimo è 20 per colore.')
    expect(lineProblems([small], null)).toEqual([{ path: 'override/BELOW_MINIMUM', message: small.message, words: lineCheckOf(small).said }])
  })
  it('an option says which rule it breaks', () => {
    expect(findingSaid(finding('OPTIONS_REFUSED', { codes: ['EXCLUDES'], it: 'Il cappuccio non va con il collo alto.' }))?.it).toBe('Riga 10: le opzioni scelte non rispettano le regole del prodotto: Il cappuccio non va con il collo alto.')
  })
  it('measures outside a certificate say which one and by how much; without that, the rule’s own words stand', () => {
    expect(findingSaid(finding('MTM_OUTSIDE_RANGE', { it: 'La misura della persona (petto 128 cm) è fuori da quelle delle taglie coperte (52: 100–104 cm).' }))?.it).toBe(
      'Riga 10: fuori dalle misure certificate del modello base; prima lo guarda un modellista (La misura della persona (petto 128 cm) è fuori da quelle delle taglie coperte (52: 100–104 cm).)',
    )
    expect(findingSaid(finding('MTM_OUTSIDE_RANGE'))).toBeNull()
  })
  it('a rule without an Italian sentence keeps its own, and a stop nobody passes is no question', () => {
    expect(findingSaid(finding('PRIVATE_LABEL'))).toBeNull()
    expect(findingSaid(finding('MTM_NOT_STARTED', { notStarted: 'NO_TEMPLATE' }))).toBeNull()
    expect(lineCheckOf(finding('PRIVATE_LABEL'))).not.toHaveProperty('said')
  })
})
