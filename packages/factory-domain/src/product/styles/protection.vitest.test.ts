import { describe, expect, it } from 'vitest'
import { asksAgain, declaredNo, protectionCheck, protectionLost } from './protection'

describe('a product that loses its protection', () => {
  it('all of it, or the certificate that everything of it needs; never on the way up', () => {
    for (const from of ['CATEGORY_I', 'CATEGORY_II', 'CATEGORY_III'] as const) expect(protectionLost(from, 'NOT_PPE'), from).toBe('ALL')
    for (const from of ['CATEGORY_II', 'CATEGORY_III'] as const) expect(protectionLost(from, 'CATEGORY_I'), from).toBe('CERTIFICATE')
    for (const [from, to] of [['NOT_PPE', 'CATEGORY_II'], ['NOT_PPE', 'NOT_PPE'], ['CATEGORY_I', 'CATEGORY_II'], ['CATEGORY_I', 'CATEGORY_I'], ['CATEGORY_II', 'CATEGORY_III'], ['CATEGORY_III', 'CATEGORY_II']] as const) expect(protectionLost(from, to), `${from} ${to}`).toBeNull()
  })
  it('is passed with a reason by who keeps the declarations, by nobody else; in both languages, and each says what is lost', () => {
    for (const lost of ['ALL', 'CERTIFICATE'] as const) {
      expect([protectionCheck(lost, true).overridable, protectionCheck(lost, false).overridable]).toEqual([true, false])
      for (const may of [true, false]) expect(protectionCheck(lost, may).said).toEqual({ en: protectionCheck(lost, may).words, it: expect.stringMatching(/protettiv/) })
    }
    expect(protectionCheck('CERTIFICATE', true).words).toMatch(/certificate/)
    expect(protectionCheck('ALL', true).words).toMatch(/return/)
  })

  it('a "no" is declared for what can protect and for what nobody can tell; it is quick only for what is harmless for sure, by its name or its kind', () => {
    const goods = (name: string) => ({ productType: 'OTHER', name })
    expect([declaredNo(goods('Tazza'), 'NOT_PPE'), declaredNo(goods('Protettore spalla'), 'NOT_PPE'), declaredNo(goods('Protettore spalla'), 'CATEGORY_I'), declaredNo(goods('Protettore spalla'), 'CATEGORY_II')]).toEqual([null, 'ALL', 'CERTIFICATE', null])
    expect([declaredNo(goods('Race Pro 2'), 'NOT_PPE'), declaredNo(goods('Race Pro 2'), 'NOT_PPE', 'T-shirt'), declaredNo(goods('Race Pro 2'), 'NOT_PPE', 'Boots'), declaredNo(goods('Tazza'), 'NOT_PPE', 'Boots')]).toEqual(['ALL', null, 'ALL', 'ALL'])
    for (const kind of [undefined, null, 'T-shirt']) expect(declaredNo({ productType: 'JACKET', name: 'Estate' }, 'NOT_PPE', kind)).toBe('ALL')
  })
  it('a new kind or a new name that says more opens the question of a "no" again; a "yes" and a name that says no more open nothing', () => {
    const mug = { productType: 'OTHER', name: 'Tazza', description: null, ppeCategory: 'NOT_PPE' as const, protectionSaid: true }
    expect([asksAgain(mug, { ...mug, name: 'Protettore spalla' }), asksAgain(mug, { ...mug, productType: 'VEST' }), asksAgain(mug, { ...mug, name: 'Race Pro 2' }), asksAgain(mug, { ...mug, name: 'Tazza blu' })]).toEqual([true, true, true, false])
    const declared = { ...mug, name: 'Race Pro 2' }
    expect([asksAgain(declared, { ...declared, name: 'Race Pro 3' }), asksAgain(declared, { ...declared, name: 'Tazza' }), asksAgain(declared, { ...declared, name: 'Stivali Race' })]).toEqual([false, false, true])
    // The kind says what it is: another name of a T-shirt is a T-shirt. A long text about it opens nothing; a word that protects does.
    expect(asksAgain({ ...mug, name: 'T-shirt Estate' }, { ...mug, name: 'Primavera' }, 'T-shirt')).toBe(false)
    const tee = { ...mug, name: 'Estate', description: 'T-shirt' }
    expect([asksAgain(tee, { ...tee, description: 'Light cotton for warm days, washes well' }), asksAgain(tee, { ...tee, description: 'Boots' })]).toEqual([false, true])
    for (const more of [{ protectionSaid: false }, { ppeCategory: 'CATEGORY_I' as const }]) expect(asksAgain({ ...mug, ...more }, { ...mug, name: 'Protettore spalla' })).toBe(false)
  })
})
