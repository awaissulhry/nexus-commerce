import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import type { ApiClient } from '../../../../lib/api/client'
import { ApiError } from '../../../../lib/api/errors'
import { messagesFor } from '../../../../lib/i18n/messages'
import { I18nProvider } from '../../../../lib/i18n/provider'
import { makeThing } from './make'
import { bodyOfThing, codeOf, needsFullForm, THING_KINDS, thingHeld, unitsOfKind, withKind, type NewThing as Thing } from './model'
import { NewThing } from './view/NewThing'

/** A material made in the window that did not find it: three answers, and the library's own rules agree with every one of them. */
const thing = (over: Partial<Thing> = {}): Thing => ({ name: 'Zip, black 60 cm', kind: 'TRIM', uom: 'PCS', ...over })

describe('a new material in three answers', () => {
  it('every kind in every unit it offers is one the library takes', () => {
    for (const kind of THING_KINDS) for (const uom of unitsOfKind(kind)) expect(thingHeld(thing({ kind, uom }), false), `${kind} ${uom}`).toBeNull()
    expect(THING_KINDS).not.toContain('COMPONENT')
    // Leather: its animal, tannage, grade and thickness must be known; nothing is guessed, the full form asks.
    expect(THING_KINDS.filter((kind) => needsFullForm(thing({ kind })))).toEqual(['LEATHER'])
    expect(thingHeld(thing({ kind: 'LEATHER', uom: null }), false)).toBe('bom.new.held.leather')
    expect(bodyOfThing(thing({ kind: 'LEATHER', uom: null }), null)).toBeNull()
  })
  it('waits for the first answer that is not given', () => {
    expect(thingHeld(thing({ name: ' ' }), false)).toBe('bom.new.held.name')
    expect(thingHeld(thing({ kind: null, uom: null }), false)).toBe('bom.new.held.kind')
    expect(thingHeld(thing(), true)).toBe('held.busy')
  })
  it('the unit follows the kind, and stays when the new kind is counted in it too', () => {
    expect(withKind(thing({ kind: null, uom: null }), 'TEXTILE').uom).toBe('M')
    expect(withKind(thing(), 'LEATHER').uom).toBeNull()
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
  it('says it in both languages, and a person without the right reads who to ask', () => {
    for (const [locale, messages, words] of [['en', messagesFor('en', ['products']), ['Not in the list yet? Make it here.', 'value="Zip black"', 'Its code will be like ZIP-BLACK.', 'What is it?', 'First say what it is']], ['it', messagesFor('it', ['products']), ['Crealo qui.', 'Come lo conti?', 'Che cos’è?']]] as const) {
      const html = (may: boolean) => renderToStaticMarkup(createElement(I18nProvider, { locale, messages, children: createElement(NewThing, { start: ' Zip black ', may, fullForm: '/w/SCA/products/materials?new=1', onMake: async () => null }) } as never))
      for (const word of words) expect(html(true), word).toContain(word)
      expect(html(true)).not.toMatch(/bom\.new\.|kind\.[A-Z]|uom\.[A-Z]/)
      expect(html(false)).not.toContain('<button')
    }
  })
})
