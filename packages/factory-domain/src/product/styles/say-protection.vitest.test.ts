import { describe, expect, it } from 'vitest'
import { sureOfNo } from './protection'
import { beforeAgain, maySayBack, sayPlan, type SayRow } from './say-protection'

const row = (name: string, over: Partial<SayRow> = {}): SayRow => ({ id: name, name, productType: 'OTHER', ppeCategory: 'CATEGORY_II', protectionSaid: false, open: true, mayEdit: true, mayDeclare: false, outThere: false, ...over })

describe('"does it protect the rider?" for many in one press', () => {
  it('answers for what waits, and names what stays open and why', () => {
    const plan = sayPlan([row('Tee'), row('Said', { protectionSaid: true }), row('Old', { open: false }), row('Theirs', { mayEdit: false }), row('Sold', { outThere: true })], false)
    expect(plan.say.map((entry) => entry.name)).toEqual(['Tee'])
    expect(plan.left.map((entry) => [entry.row.name, entry.because])).toEqual([['Said', 'SAID'], ['Old', 'ARCHIVED'], ['Theirs', 'EDIT'], ['Sold', 'DECLARATIONS']])
    expect(plan.check).toBeNull()
  })

  it('"no" with pieces out there: one reason for all of them, three named; without the right for the declarations it stops', () => {
    const sold = ['Tee', 'Polo', 'Cap', 'Scarf', 'Belt'].map((name) => row(name, { outThere: true, mayDeclare: true }))
    const plan = sayPlan([row('Socks'), ...sold], false)
    expect(plan.say).toHaveLength(6)
    expect(plan.check).toMatchObject({ code: 'PROTECTION_GOES', overridable: true })
    expect(plan.check!.said).toMatchObject({ en: expect.stringContaining('Tee, Polo, Cap and 2 more'), it: expect.stringContaining('Tee, Polo, Cap e altri 2') })
    expect(sayPlan([row('Tee', { outThere: true })], false)).toMatchObject({ say: [], check: { code: 'PROTECTION_GOES', overridable: false } })
    // "Yes" never asks a reason.
    expect(sayPlan([...sold, row('Belt 2', { outThere: true })], true)).toMatchObject({ left: [], check: null })
  })

  it('riding clothing is a declaration in any case, also before its first piece; "yes" asks nobody', () => {
    const jacket = row('Jacket', { productType: 'JACKET' })
    expect(sayPlan([row('Tee'), jacket], false)).toMatchObject({ say: [{ name: 'Tee' }], left: [{ row: { name: 'Jacket' }, because: 'DECLARATIONS' }], check: null })
    expect(sayPlan([jacket], false)).toMatchObject({ say: [], check: { code: 'PROTECTION_GOES', overridable: false, said: { en: expect.stringContaining('Jacket. Only a person who keeps the declarations'), it: expect.stringContaining('dichiarazioni') } } })
    const plan = sayPlan([row('Tee'), { ...jacket, mayDeclare: true }, row('Cap', { outThere: true, mayDeclare: true })], false)
    expect(plan.say).toHaveLength(3)
    expect(plan.check!.said!.en).toMatch(/^These usually protect the rider: Jacket\. Pieces are ordered, made or sold already: Cap\. .* Write how you know it\.$/)
    for (const productType of ['JACKET', 'TROUSERS', 'SUIT', 'GLOVES', 'VEST']) expect(sayPlan([row('x', { productType })], false).check, productType).toMatchObject({ overridable: false })
    expect(sayPlan([jacket], true)).toMatchObject({ left: [], check: null })
  })

  it('what nobody can tell from its name is a declaration too, and is said as that', () => {
    const plan = sayPlan([row('Race Pro 2', { mayDeclare: true }), row('Mug')], false)
    expect(plan.check!.said!.en).toMatch(/^The name does not say if these protect: Race Pro 2\. /)
    expect(sayPlan([row('Race Pro 2')], false)).toMatchObject({ say: [], check: { overridable: false } })
  })

  it('a protector among mugs and stickers is named first, also when everything came from the shop; its "no" is a declaration before the first piece', () => {
    const shop = (name: string, over: Partial<SayRow> = {}) => row(name, { outThere: true, fromShop: true, mayDeclare: true, ...over })
    const plan = sayPlan([shop('Mug'), shop('Sticker'), shop('Protettore spalla livello 2'), shop('Race Pro', { description: 'boots' }), shop('Tee', { fromShop: false })], false)
    expect(plan.check!.said!.en).toMatch(/^These usually protect the rider: Protettore spalla livello 2, Race Pro\. Pieces are ordered, made or sold already: Tee\. They come from the shop, so pieces may be sold already: Mug, Sticker\. /)
    expect(plan.check!.said!.it).toMatch(/^Questi di solito proteggono il pilota: Protettore spalla livello 2, Race Pro\. .*Vengono dal negozio/)
    expect(sayPlan([row('Paraschiena')], false)).toMatchObject({ say: [], check: { overridable: false } })
    expect(sayPlan([row('Borsa')], false)).toMatchObject({ say: [{ name: 'Borsa' }], check: null })
  })

  it('"Undo" opens the question again; it never makes a protective one "not protective"', () => {
    const plain = { ppeStandard: null, ppeClass: null }
    expect(maySayBack({ ppeCategory: 'NOT_PPE', ...plain }, 'CATEGORY_II')).toBe(true)
    expect(maySayBack({ ppeCategory: 'NOT_PPE', ...plain }, 'NOT_PPE')).toBe(true)
    expect(maySayBack({ ppeCategory: 'CATEGORY_II', ...plain }, 'CATEGORY_II')).toBe(true)
    expect(maySayBack({ ppeCategory: 'CATEGORY_II', ...plain }, 'NOT_PPE')).toBe(false)
    expect(maySayBack({ ppeCategory: 'CATEGORY_II', ppeStandard: 'EN 17092-4:2020', ppeClass: 'A' }, 'CATEGORY_II')).toBe(false)
  })

  it('a "no" from before the rule, without a reason, is answered once more: a "no" with its reason, a "yes" with none', () => {
    const old = row('Race Boots', { protectionSaid: true, ppeCategory: 'NOT_PPE', unsureNo: true, mayDeclare: true })
    expect(sayPlan([old], false)).toMatchObject({ say: [{ name: 'Race Boots' }], left: [], check: { overridable: true, said: { en: expect.stringContaining('These usually protect the rider: Race Boots.') } } })
    expect(sayPlan([old], true)).toMatchObject({ say: [{ name: 'Race Boots' }], check: null })
    expect(sayPlan([{ ...old, mayDeclare: false }], false)).toMatchObject({ say: [], left: [{ because: 'DECLARATIONS' }], check: { overridable: false } })
    // With its reason it is the end of it.
    expect(sayPlan([{ ...old, unsureNo: false }], false).left).toMatchObject([{ because: 'SAID' }])
    // Undo: the first "no" stands again; a "yes" never goes back to "not protective" by itself.
    expect([beforeAgain('NOT_PPE'), beforeAgain('CATEGORY_II')]).toEqual([{ ppeCategory: 'NOT_PPE', protectionSaid: true }, { ppeCategory: 'CATEGORY_II', protectionSaid: false }])
  })

  it('which "no" is looked at once more', () => {
    const no = { name: 'Race Boots', productType: 'OTHER', ppeCategory: 'NOT_PPE' as const, protectionSaid: true }
    expect(sureOfNo(no, false)).toBe(false)
    expect([sureOfNo(no, true), sureOfNo({ ...no, name: 'Mug' }, false), sureOfNo({ ...no, ppeCategory: 'CATEGORY_II' }, false), sureOfNo({ ...no, protectionSaid: false }, false)]).toEqual([true, true, true, true])
    // What nobody can tell from its name, but for the factory's own kind it is one of.
    expect([sureOfNo({ ...no, name: 'Estate' }, false), sureOfNo({ ...no, name: 'Estate' }, false, 'T-shirt')]).toEqual([false, true])
  })
})
