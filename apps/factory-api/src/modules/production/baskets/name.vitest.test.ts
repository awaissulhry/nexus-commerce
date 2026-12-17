import { describe, expect, it } from 'vitest'
import { noteText } from '@nexus/factory-domain/production/floornotes/rules'
import { basketNameOfCode, codeSearchOf, refOfCode } from './name'

/**
 * owr-s5-24 step 1 (look S5-3 (5); design walk 16: the prototype's photo note names "B-0405") — the floor note's words name the basket
 * by its NAME, the web's floor/basket/model basketNameOf rule (the print's basketNoOf): "B-" and the card code's third part. Written,
 * not run (Owner rule). Made-up codes.
 */
describe('owr-s5-24 step 1 — a basket\'s name from its card code (one rule for the read, the note and the photo count)', () => {
  it('a ticket names "B-" and its running part; a 3-part code its last part; a code of another shape stays as it is', () => {
    expect(basketNameOfCode('BN-NZ-0001J2-2')).toBe('B-0001J2')
    expect(basketNameOfCode('SEED-BN-0002')).toBe('B-0002')
    expect(basketNameOfCode('W2B47-BN-3-run')).toBe('B-3')
    expect(basketNameOfCode('LOOSE')).toBe('LOOSE')
    expect(basketNameOfCode('A-B')).toBe('A-B')
    expect(refOfCode('BN-NZ-0001J2-2')).toBe('0001J2')
    expect(refOfCode('A-B-')).toBeNull()
  })

  it('S5 N26: a search by the name the screens show finds the card code; a code or other words stay as typed', () => {
    expect('BN-NZ-0001J2-2').toContain(codeSearchOf('B-0001J2'))
    expect(codeSearchOf('b-0002')).toBe('-0002')
    expect(codeSearchOf('BN-NZ-0001J2-2')).toBe('BN-NZ-0001J2-2')
    expect(codeSearchOf('Omar B-side')).toBe('Omar B-side')
  })

  it('the photo note says "Other (B-0001J2)" and "… (B-0001J2 at Op 10 Cutting)" — never the card code', () => {
    const name = basketNameOfCode('BN-NZ-0001J2-2')
    expect(noteText({ tileCode: 'OTHER', note: null, bundleCode: name, operation: null })).toBe('Other (B-0001J2)')
    const at = noteText({ tileCode: 'OTHER', note: 'Left sleeve', bundleCode: name, operation: { seq: 10, name: 'Cutting' } })
    expect(at).toBe('Other (B-0001J2 at Op 10 Cutting): Left sleeve')
    expect(at).not.toContain('BN-NZ-0001J2-2')
  })
})
