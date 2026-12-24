import { describe, expect, it } from 'vitest'
import { blockOf, checkMessage, cleanPaste, ROUTE_RULES, type CheckInput } from './message-check.js'
import { MESSAGE_ROUTES } from './messages.js'

const codes = (input: CheckInput) => checkMessage(input).map((issue) => issue.code)
const blocks = (input: CheckInput) => checkMessage(input).filter((issue) => issue.level === 'block').map((issue) => issue.code)

describe('checkMessage', () => {
  it('a normal answer passes on every route, in five languages', () => {
    const texts: Record<string, string> = {
      it: 'Buongiorno, la taglia L è disponibile. Le va bene?', de: 'Hallo, die Größe L ist da. Passt das für Sie?', fr: 'Bonjour, la taille L est disponible. Cela vous convient ?',
      es: 'Hola, la talla L está disponible. ¿Le va bien?', en: 'Hello, size L is here. Is this right for you?',
    }
    for (const route of MESSAGE_ROUTES) for (const [language, text] of Object.entries(texts)) expect(checkMessage({ text, route, language }), `${route} ${language}`).toEqual([])
  })

  it('normal service words pass: "refund", "free", "gift" alone are no crime (the old list refused them)', () => {
    for (const text of ['We will refund you today.', 'Feel free to reply.', 'The return is free of charge.', 'Il reso è gratuito, il rimborso arriva in 5 giorni.', 'Die Rücksendung ist kostenlos.', 'Le retour est gratuit.', 'La devolución es gratuita.', 'It is a gift for my son? Then take size M.']) {
      expect(blocks({ text, route: 'AMAZON_MAIL' }), text).toEqual([])
      expect(blocks({ text, route: 'EBAY' }), text).toEqual([])
    }
  })

  it('a gift or money FOR A REVIEW is refused everywhere, in five languages', () => {
    for (const text of ['Leave a review and get a discount', 'Un buono per la sua recensione', 'Rabatt für Ihre Bewertung', 'Un cadeau pour votre avis', 'Un descuento por su reseña', 'We refund you when you change your feedback']) {
      expect(blocks({ text, route: 'EMAIL' }), text).toContain('REVIEW_REWARD')
    }
  })

  it('asking for a good review, or to change one, is refused', () => {
    for (const text of ['Please give us 5 stars', 'Ci lascia una recensione positiva?', 'Bitte eine positive Bewertung', 'Could you remove your review?', 'Potrebbe modificare la recensione?']) expect(blocks({ text, route: 'EBAY' }), text).toContain('REVIEW_PUSH')
    expect(blocks({ text: 'An honest review helps other buyers.', route: 'EBAY' })).toEqual([])
  })

  it('links, mail and phone: refused on Amazon and eBay, fine by e-mail; an eBay item link is fine on eBay', () => {
    expect(blocks({ text: 'See https://shop.example.test/x', route: 'AMAZON_MAIL' })).toEqual(['LINK'])
    expect(blocks({ text: 'See https://shop.example.test/x', route: 'EBAY' })).toEqual(['LINK'])
    expect(blocks({ text: 'Size 44: https://www.ebay.de/itm/110000000001', route: 'EBAY' })).toEqual([])
    expect(blocks({ text: 'Size 44: https://www.ebay.de/itm/110000000001', route: 'AMAZON_MAIL' })).toEqual(['LINK'])
    expect(blocks({ text: 'Size 44: https://www.ebay.de.evil.example/itm/1', route: 'EBAY' })).toEqual(['LINK'])
    expect(blocks({ text: 'Write to a@example.test or call 333 123 4567', route: 'EBAY' })).toEqual(['MAIL', 'PHONE'])
    expect(blocks({ text: 'Write to a@example.test, see https://shop.example.test', route: 'EMAIL' })).toEqual([])
    expect(blocks({ text: 'Your order 405-7718203-5519942 leaves today.', route: 'AMAZON_MAIL' })).toEqual([])
  })

  it('a gap or an unfilled part stops it', () => {
    expect(blocks({ text: 'Hello [name], yes.', route: 'EMAIL' })).toEqual(['GAP'])
    expect(blocks({ text: 'Hello {first name}, yes.', route: 'EMAIL' })).toEqual(['PART'])
  })

  it('length: the last sign that fits, and one more', () => {
    for (const route of MESSAGE_ROUTES) {
      const max = ROUTE_RULES[route].max
      expect(blocks({ text: '?' + 'a'.repeat(max - 1), route })).toEqual([])
      expect(blocks({ text: '?' + 'a'.repeat(max), route })).toEqual(['TOO_LONG'])
    }
    expect(checkMessage({ text: 'x'.repeat(2010), route: 'EBAY' })[0].words).toBe('10 signs too long for eBay: 2,000 is the most.')
  })

  it('Amazon: starts only with a question, no shipping news, no [Important], no advertising', () => {
    expect(blocks({ text: 'Your order is ready.', route: 'AMAZON' })).toEqual(['NOT_A_QUESTION'])
    expect(blocks({ text: 'Your order is on its way. All well?', route: 'AMAZON' })).toEqual(['NEWS'])
    expect(blocks({ text: 'Your order is on its way.', route: 'AMAZON_MAIL' })).toEqual([])
    expect(blocks({ text: '[Important] Is size M right?', route: 'AMAZON' })).toEqual(['IMPORTANT'])
    expect(blocks({ text: 'Here is a coupon for your next order', route: 'AMAZON_MAIL' })).toEqual(['ADVERT'])
    expect(codes({ text: 'Is size M right? 👍', route: 'AMAZON' })).toEqual(['EMOJI'])
  })

  it('files: none on Amazon, five on eBay', () => {
    expect(blocks({ text: 'Here it is', route: 'AMAZON_MAIL', files: 1 })).toEqual(['FILES'])
    expect(blocks({ text: 'Here it is', route: 'EBAY', files: 5 })).toEqual([])
    expect(blocks({ text: 'Here it is', route: 'EBAY', files: 6 })).toEqual(['FILES'])
  })

  it('another language than the buyer reads is a warning, never a stop', () => {
    const issues = checkMessage({ text: 'Hello, your order leaves today.', route: 'EBAY', language: 'de' })
    expect(issues).toEqual([{ code: 'LANGUAGE', level: 'warn', words: 'This looks like English. The buyer reads German.' }])
    expect(blockOf(issues)).toBeNull()
    expect(checkMessage({ text: 'OK', route: 'EBAY', language: 'de' })).toEqual([])
  })

  it('an empty text says so, and nothing else', () => expect(codes({ text: '  \n', route: 'EMAIL' })).toEqual(['EMPTY']))
})

describe('cleanPaste', () => {
  it.each([
    ['```\nBuongiorno, sì.\n```', 'Buongiorno, sì.'],
    ['Here is the answer:\n\nBuongiorno, sì.', 'Buongiorno, sì.'],
    ['Ecco la risposta:\n"Buongiorno, sì."', 'Buongiorno, sì.'],
    ['„Hallo, ja.“', 'Hallo, ja.'],
    ['Hallo, **Größe L** ist da.', 'Hallo, Größe L ist da.'],
    ['Buongiorno,\n\n\n\nsì.', 'Buongiorno,\n\nsì.'],
    ['Buongiorno, prema «Annulla articoli».', 'Buongiorno, prema «Annulla articoli».'],
    ['Buongiorno Marco:\nla L è qui.', 'Buongiorno Marco:\nla L è qui.'],
  ])('%j → %j', (raw, clean) => expect(cleanPaste(raw)).toBe(clean))
})
