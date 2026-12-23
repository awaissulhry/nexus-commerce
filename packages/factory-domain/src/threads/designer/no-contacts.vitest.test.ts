import { describe, expect, it } from 'vitest'
import { answerWithoutContacts, fileNameWithoutContacts, HIDDEN_CONTACT, withoutContacts, wordsWithoutContacts } from './no-contacts'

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

describe('a finished answer', () => {
  it('every text in it, at any depth; an id, an address, a time and a code of one word stay', () => {
    const line = {
      id: '3331234567',
      code: '0331-123456',
      number: '3331234567',
      createdAt: '2026-12-23T08:00:00.000Z',
      picture: { url: 'https://files.example.com/a.jpg?sig=3331234567' },
      status: { asked: { note: { asked: 'call 333 1234567' }, materialText: null } },
      own: [{ value: 'marta@example.com' }, { value: 7 }],
      garmentType: { code: 'suit, call 333 1234567', words: { en: 'suit, call 333 1234567' } },
    }
    expect(answerWithoutContacts(line)).toEqual({ ...line, status: { asked: { note: { asked: `call ${HIDDEN_CONTACT}` }, materialText: null } }, own: [{ value: HIDDEN_CONTACT }, { value: 7 }], garmentType: { code: `suit, call ${HIDDEN_CONTACT}`, words: { en: `suit, call ${HIDDEN_CONTACT}` } } })
    expect(answerWithoutContacts(null)).toBeNull()
  })

  it("a file's name keeps its ending, and a day in it is no number", () => {
    expect(fileNameWithoutContacts('logo marta@example.com.jpg')).toBe(`logo ${HIDDEN_CONTACT}.jpg`)
    expect(fileNameWithoutContacts('call 333 1234567.pdf')).toBe(`call ${HIDDEN_CONTACT}.pdf`)
    expect(fileNameWithoutContacts('marta@example.com')).toBe(HIDDEN_CONTACT)
    for (const name of ['WhatsApp Image 2026-12-23 at 10.30.22 (1).jpeg', 'WhatsApp 2026-12-23.jpg', 'IMG_20261223_103022.jpg', 'BX-204 back 60x80.ai']) expect(fileNameWithoutContacts(name)).toBe(name)
  })
})
