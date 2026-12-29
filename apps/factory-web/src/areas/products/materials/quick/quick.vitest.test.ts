import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import type { ApiClient } from '../../../../lib/api/client'
import { ApiError } from '../../../../lib/api/errors'
import { messagesFor } from '../../../../lib/i18n/messages'
import { I18nProvider } from '../../../../lib/i18n/provider'
import { makeThing, readLeatherFacts } from './make'
import { bodyOfThing, codeOf, comesInColours, leatherPatch, leatherPicks, NO_FACTS, NO_LEATHER, THING_KINDS, thingHeld, unitsOfKind, withKind, type LeatherAnswers, type NewThing as Thing } from './model'
import { LeatherPicks } from './view/LeatherPicks'
import { NewThing } from './view/NewThing'
import { newerThan } from '../record/record-model'

/** A material made in the window that did not find it: three answers, and the library's own rules agree with every one of them. */
const thing = (over: Partial<Thing> = {}): Thing => ({ name: 'Zip, black 60 cm', kind: 'TRIM', uom: 'PCS', ...over })

const cow: LeatherAnswers = { animal: 'bovine', tannage: 'CHROME', grade: 'TR1', min: '1,1', max: '1.3' }
const hide = (over: Partial<LeatherAnswers> = {}): Thing => thing({ kind: 'LEATHER', uom: 'FT2', leather: { ...cow, ...over } })

describe('a new material in three answers', () => {
  it('every kind in every unit it offers is one the library takes', () => {
    for (const kind of THING_KINDS) for (const uom of unitsOfKind(kind)) expect(thingHeld(thing({ kind, uom, leather: cow }), false), `${kind} ${uom}`).toBeNull()
    expect(THING_KINDS).not.toContain('COMPONENT')
  })
  it('only what usually comes in the product’s colours gets them: a protector, a label or a box is one for all', () => {
    expect(THING_KINDS.filter(comesInColours)).toEqual(['LEATHER', 'TEXTILE', 'LINING', 'TRIM', 'THREAD'])
    expect(comesInColours(null)).toBe(false)
  })
  it('leather asks its four facts one after the other: none is chosen beforehand, none is guessed', () => {
    expect(thingHeld(thing({ kind: 'LEATHER', uom: 'FT2' }), false)).toBe('bom.new.held.animal')
    expect(thingHeld(hide({ ...NO_LEATHER, animal: 'goat' }), false)).toBe('bom.new.held.tannage')
    expect(thingHeld(hide({ grade: ' ' }), false)).toBe('bom.new.held.grade')
    for (const wrong of [{ min: '' }, { max: '' }, { min: '0' }, { min: '1.4' }, { max: 'thick' }]) expect(thingHeld(hide(wrong), false), JSON.stringify(wrong)).toBe('bom.new.held.thickness')
    expect(thingHeld(hide(), false)).toBeNull()
    expect(bodyOfThing(hide(), 'c-1')).toMatchObject({ kind: 'LEATHER', baseUom: 'FT2', purchaseUom: 'FT2', animalSpecies: 'bovine', tannage: 'CHROME', grade: 'TR1', thicknessMinMm: '1.1', thicknessMaxMm: '1.3', tracking: 'HIDE', requiresCrViTest: true })
    // Another kind keeps none of them.
    expect(bodyOfThing(withKind(hide(), 'TRIM'), null)).toMatchObject({ animalSpecies: null, tannage: null, grade: null, thicknessMinMm: null })
  })
  it('the picks begin with what the library uses, each once', () => {
    const picks = leatherPicks({ animals: ['Kangaroo', 'ostrich'], tannages: ['VEGETABLE'], grades: ['TR1', 'A', 'tr1'], thicknesses: [{ min: '1.10', max: '1.30' }, { min: '2.00', max: '2.40' }] })
    expect(picks.animals.slice(0, 3)).toEqual(['Kangaroo', 'ostrich', 'bovine'])
    expect(picks.animals.filter((animal) => animal.toLowerCase() === 'kangaroo')).toHaveLength(1)
    expect(picks.tannages).toEqual(['VEGETABLE', 'CHROME', 'CHROME_FREE', 'COMBINATION'])
    expect(picks.grades).toEqual(['TR1', 'A'])
    expect(picks.thicknesses.slice(0, 2)).toEqual([{ key: '1.1|1.3', min: '1.1', max: '1.3' }, { key: '2|2.4', min: '2', max: '2.4' }])
    expect(picks.thicknesses.filter((range) => range.key === '1.1|1.3')).toHaveLength(1)
    expect(leatherPicks(NO_FACTS).grades).toEqual(['A', 'B', 'C'])
  })
  it('waits for the first answer that is not given', () => {
    expect(thingHeld(thing({ name: ' ' }), false)).toBe('bom.new.held.name')
    expect(thingHeld(thing({ kind: null, uom: null }), false)).toBe('bom.new.held.kind')
    expect(thingHeld(thing(), true)).toBe('held.busy')
  })
  it('the unit follows the kind, and stays when the new kind is counted in it too', () => {
    expect(withKind(thing({ kind: null, uom: null }), 'TEXTILE').uom).toBe('M')
    expect(withKind(thing(), 'LEATHER').uom).toBe('FT2')
    expect(withKind(thing({ kind: 'TEXTILE', uom: 'KG' }), 'LINING').uom).toBe('KG')
    expect(withKind(thing({ kind: 'TEXTILE', uom: 'M2' }), 'TRIM').uom).toBe('PCS')
  })
  it('makes a code from the name, with a number when it is taken', () => {
    expect(codeOf('Zip, black 60 cm')).toBe('ZIP-BLACK-60-CM')
    expect(codeOf('Pelle più morbida', 2)).toBe('PELLE-PIU-MORBIDA-2')
    expect(codeOf('皮革')).toBe('MATERIAL')
    expect(codeOf('x'.repeat(80), 20).length).toBeLessThanOrEqual(40)
  })
  it('is bought, kept and used in that one unit; a protector keeps its lot, and no price is sent', () => {
    expect(bodyOfThing(thing({ kind: 'PROTECTOR', uom: 'PAIR' }), 'c-1')).toMatchObject({ companyId: 'c-1', code: 'ZIP-BLACK-60-CM', name: 'Zip, black 60 cm', baseUom: 'PAIR', purchaseUom: 'PAIR', consumptionUom: 'PAIR', purchaseFactor: null, consumptionFactor: null, defaultSupplierId: null, tracking: 'LOT' })
    expect(bodyOfThing(thing(), null)).not.toHaveProperty('standardCost')
  })
  it('a code that is taken is tried with the next number; another no is the answer', async () => {
    const codes: string[] = []
    const api = { post: vi.fn((_path: string, { body }: { body: { code: string } }) => (codes.push(body.code), codes.length < 3 ? Promise.reject(new ApiError('conflict', 409, 'conflict', `The material code ${body.code} is taken.`, 'r', [])) : Promise.resolve({ material: { id: 'm-3' } }))) } as unknown as ApiClient
    expect((await makeThing(api, thing(), 'c-1')).id).toBe('m-3')
    expect(codes).toEqual(['ZIP-BLACK-60-CM', 'ZIP-BLACK-60-CM-2', 'ZIP-BLACK-60-CM-3'])
    const closed = { post: () => Promise.reject(new ApiError('forbidden', 403, 'forbidden', 'No.', 'r', [])) } as unknown as ApiClient
    await expect(makeThing(closed, thing(), 'c-1')).rejects.toMatchObject({ kind: 'forbidden' })
  })
  it('asks the library once for the company it works in', async () => {
    const get = vi.fn(async () => NO_FACTS)
    await readLeatherFacts({ get } as unknown as ApiClient, null)
    expect(get).toHaveBeenCalledWith('/product/leather-facts', expect.objectContaining({ query: { companyId: undefined } }))
  })
  it('says it in both languages, and a person without the right reads who to ask', () => {
    for (const [locale, messages, words] of [['en', messagesFor('en', ['products']), ['Not in the list yet? Make it here.', 'value="Zip black"', 'Its code will be like ZIP-BLACK.', 'What is it?', 'First say what it is']], ['it', messagesFor('it', ['products']), ['Crealo qui.', 'Come lo conti?', 'Che cos’è?']]] as const) {
      const html = (may: boolean) => renderToStaticMarkup(createElement(I18nProvider, { locale, messages, children: createElement(NewThing, { start: ' Zip black ', may, facts: null, onMake: async () => null }) } as never))
      for (const word of words) expect(html(true), word).toContain(word)
      expect(html(true)).not.toMatch(/bom\.new\.|kind\.[A-Z]|uom\.[A-Z]/)
      expect(html(false)).not.toContain('<button')
      const picks = renderToStaticMarkup(createElement(I18nProvider, { locale, messages, children: createElement(LeatherPicks, { answers: NO_LEATHER, facts: { ...NO_FACTS, animals: ['ostrich'] }, onAnswers: () => undefined }) } as never))
      for (const word of locale === 'en' ? ['Which animal?', 'ostrich', 'Cow', 'How is it tanned?', 'Chrome-free', 'Which selection?', '1.1 to 1.3 mm', 'Another…'] : ['Bovino', 'Senza cromo', 'da 1,1 a 1,3 mm', 'Un altro…']) expect(picks, word).toContain(word)
      expect(picks).not.toMatch(/bom\.new\./)
      // Every pick is named by its label.
      expect([...picks.matchAll(/<label[^>]*for="([^"]+)"/g)].filter(([, id]) => picks.includes(`<select id="${id}"`) || new RegExp(`<select[^>]*id="${id}"`).test(picks))).toHaveLength(4)
      // Nothing is chosen beforehand: each pick stands on "Choose…".
      expect(picks.match(/<option value="" disabled="" selected="">/g)).toHaveLength(4)
    }
  })
})

describe('"Someone else changed it" on a material', () => {
  it('is said only of a newer one than the page shows: the news of its own making says nothing', () => {
    expect([newerThan({ version: 1 }, { version: 1 }), newerThan({ version: 2 }, { version: 1 }), newerThan({ version: 1 }, { version: 2 }), newerThan({ version: 3 }, null)]).toEqual([false, true, false, false])
  })
})

describe('what leather is it, asked later', () => {
  it('sends what is answered, a part too; a thickness only whole and the right way round', () => {
    expect(leatherPatch(NO_LEATHER)).toBeNull()
    expect(leatherPatch({ ...NO_LEATHER, tannage: 'CHROME' })).toEqual({ tannage: 'CHROME' })
    expect(leatherPatch({ animal: ' goat ', tannage: null, grade: 'A', min: '0,8', max: '1' })).toEqual({ animalSpecies: 'goat', grade: 'A', thicknessMinMm: '0.8', thicknessMaxMm: '1' })
    for (const [min, max] of [['1', ''], ['', '1'], ['1.2', '1'], ['0', '1'], ['x', '1']] as const) expect(leatherPatch({ ...NO_LEATHER, tannage: 'CHROME', min, max })).toBeNull()
  })
})
