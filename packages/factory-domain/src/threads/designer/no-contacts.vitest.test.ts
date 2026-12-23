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
  it('the net never hides the work: a number is one to call only by how many digits it has', () => {
    for (const typed of [
      'PO 0045123', 'YKK 0573982', '0012345678905', '8001234567890', '012345678905', '3331234567890', 'BX-0424000111', // parts, orders, bar codes
      '01234/2026', '312345/2026', 'YKK 0573982 500 pz', '0123456-52', '3331234 567 pz', '0012345 678901', '0039347 500 pz', // … and a short number after a long one
      'Zip 380 420 460 mm', 'Numero 48 50 52 54', '36 38 40 42 44', '080 090 100 110', '320 330 340 350', '300 1200 340 mm', '38/40 42/44 46/48', // sizes
      '02.01.2027 10 pezzi', 'open 08.30 12.30 14.00 18.00', '10.05 100 200 300', '0.300 0.420 0.460', 'call off 1200 1300 1400', 'print @300dpi', 'logo@2x.png',
    ]) expect(withoutContacts(typed), typed).toBe(typed)
  })
  it('however it is written: with a stroke, with spaces, in pairs, with its country, right after its word; a quantity after it stays', () => {
    for (const typed of ['335/5550101', '02 5555 1234', '333.123.4567', '3331234567', '333 12 34 567', '02 55 55 12 34', '06 1234567', '0424/000111-12', '(0424) 000111', '+393470001122', '00393470001122', '0039 347 000 1122', '00 39 0424 000111', '0039347 0001122', '0039347 00 01 122', '0039049 1234567', '00353 87 123 4567', '393470001122', '049/1234567', '011-1234567', '0424 00 01 11', '04240 123456', '+33 6 12 34 56 78', '+33 44 55 66 77 88']) expect(withoutContacts(typed), typed).toBe(HIDDEN_CONTACT)
    for (const [typed, read] of [
      ['tel.0424000111', `tel.${HIDDEN_CONTACT}`],
      ['tel 0424 000111 12 pezzi', `tel ${HIDDEN_CONTACT} 12 pezzi`],
      ['347 0001122 12 pezzi', `${HIDDEN_CONTACT} 12 pezzi`],
      ['PO 0045123, phone 7911 123456', `PO 0045123, phone ${HIDDEN_CONTACT}`],
      ['whatsapp 2026-12-23 333 1234567', `whatsapp 2026-12-23 ${HIDDEN_CONTACT}`],
      ['333 1234567 M. Made-up', `${HIDDEN_CONTACT} M. Made-up`],
      ['order 12 333 1234567 or 02 5555 1234', `order 12 ${HIDDEN_CONTACT} or ${HIDDEN_CONTACT}`],
    ] as const) expect(withoutContacts(typed), typed).toBe(read)
  })
  it('a text of nothing but digits, or without one space, is read in a moment', () => {
    const started = performance.now()
    for (const word of ['0424 ', '3', '02.', '333 1234567 ', '+39 ', '1-', '(0', 'tel 0 ', 'www.', 'a@b.']) withoutContacts(word.repeat(20_000))
    expect(performance.now() - started).toBeLessThan(5_000)
  })
  it("where the customer keeps its own numbers, one unbroken run of digits is that number", () => {
    expect([withoutContacts('3331234567', true), withoutContacts('PO 0424000111', true)]).toEqual(['3331234567', 'PO 0424000111'])
    expect([withoutContacts('333 1234567', true), withoutContacts('tel 3331234567', true), withoutContacts('+393331234567', true)]).toEqual([HIDDEN_CONTACT, `tel ${HIDDEN_CONTACT}`, HIDDEN_CONTACT])
    const row = { customerRef: '3331234567', ownColumns: { values: { line: { column: { value: '0424000111' } } } }, own: [{ value: '3331234567' }] }
    expect(answerWithoutContacts({ ...row, note: '3331234567' })).toEqual({ ...row, note: HIDDEN_CONTACT })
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
    expect(fileNameWithoutContacts('marta@brand.ai')).toBe(`${HIDDEN_CONTACT}.ai`)
    // Two files of the work stay two names.
    for (const name of ['WhatsApp Image 2026-12-23 at 10.30.22 (1).jpeg', 'WhatsApp 2026-12-23.jpg', 'IMG_20261223_103022.jpg', 'BX-204 back 60x80.ai', 'logo@2x.png', 'logo@2x.ai', '0045123.dst', '0045124.dst']) expect(fileNameWithoutContacts(name)).toBe(name)
  })
})
