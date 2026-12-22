import { describe, expect, it } from 'vitest'
import { HIDDEN_CONTACT, withoutContacts, wordsWithoutContacts } from './no-contacts'

/** The words of an order as a designer without a contact reads them. Every name and number is made up. */
describe('no way to a person of the customer', () => {
  it('a phone number, an e-mail, a link and an account name become dots; the words around them stay', () => {
    for (const [typed, read] of [
      ['Call me on +39 347 000 1122 please', `Call me on ${HIDDEN_CONTACT} please`],
      ['write to anna.made-up@brand-a.example, thanks', `write to ${HIDDEN_CONTACT}, thanks`],
      ['the logo is on https://brand-a.example/logo?x=1 (blue)', `the logo is on ${HIDDEN_CONTACT} (blue)`],
      ['see www.brand-a.example and wa.me/39347000', `see ${HIDDEN_CONTACT} and ${HIDDEN_CONTACT}`],
      ['we are @made_up.racing there', `we are ${HIDDEN_CONTACT} there`],
      ['tel: 347 0001122', `tel: ${HIDDEN_CONTACT}`],
      ['WhatsApp 0039 02 0000 1111', `WhatsApp ${HIDDEN_CONTACT}`],
      ['347 000 1122', HIDDEN_CONTACT],
      ['0424 000111', HIDDEN_CONTACT],
    ] as const) expect(withoutContacts(typed), typed).toBe(read)
  })
  it('the work stays: sizes, dates, quantities, colours, order numbers, prices', () => {
    for (const typed of ['Chest 104, waist 92, 18 x 22 cm', 'ready by 12/12/2026 or 2026-12-28', '120 pieces, 40 S, 40 M, 40 L', 'Pantone 3005 C and 186 C', 'as SEED-SO-0107, line 3', 'RAL 9005 · 1.250,00', 'logo @ 8 cm', 'number 46 on the back', '3 mm piping, 350 g/m2', '']) expect(withoutContacts(typed), typed).toBe(typed)
  })
  it('of a row, only the typed fields', () => {
    expect(wordsWithoutContacts({ id: '+39 347 000 1122', note: 'ring +39 347 000 1122', description: null, quantity: 3 }, ['note', 'description', 'quantity'])).toEqual({ id: '+39 347 000 1122', note: `ring ${HIDDEN_CONTACT}`, description: null, quantity: 3 })
  })
})
