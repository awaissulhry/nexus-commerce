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

  it('money and a review in one text are fine when the money does not stand for the review', () => {
    for (const text of [
      'Grazie per il suo feedback. Il rimborso parte oggi.', 'Thank you for your feedback. We will refund you today.', 'Dopo la valutazione del reso faremo subito il rimborso.', 'Vous avez reçu un avis de passage. Le remboursement est fait.',
      'Nach der Bewertung der Rücksendung bekommen Sie Ihr Geld zurück.', 'Hello, feel free to leave feedback if you like.', 'Il rimborso parte oggi, grazie per il suo feedback.', 'Merci pour votre avis. Le retour est gratuit.', 'Il prodotto è buono, grazie per la recensione.',
    ]) for (const route of ['EBAY', 'AMAZON_MAIL', 'EMAIL'] as const) expect(blocks({ text, route }), text).toEqual([])
    expect(codes({ text: 'Your review is online. The refund left today.', route: 'EBAY' })).toEqual(['REVIEW_REWARD'])
    for (const text of ['If you leave a review we refund you.', 'Rimborso dopo la recensione', 'Lasci una recensione e riceve il rimborso', 'Geld zurück für Ihre Bewertung', 'Remboursement contre un avis, après publication', 'Dinero por su reseña', 'Leave a review. Then you get a voucher.']) {
      expect(blocks({ text, route: 'EMAIL' }), text).toEqual(['REVIEW_REWARD'])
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

  it('"Where is my parcel?" is answered with the parcel number: numbers a buyer needs are no phone', () => {
    for (const text of [
      'Il pacco è partito con BRT, numero 123456789012.', 'Ihre DHL Sendungsnummer ist 00340434161094021501.', 'Your parcel is with UPS: 1Z999AA10123456784', 'Your parcel is with GLS: 12345678901', 'Numéro de suivi 6A12345678901.',
      'Il numero dell’oggetto eBay è 203847561234.', 'Il codice EAN è 8051234567890.', 'Il pacco arriva tra il 24.12.2026-28.12.2026', 'Fattura 2026-000123 del 24/12/2026', 'EN 17092-3:2020, taglie 48 50 52 54 56',
    ]) for (const route of ['AMAZON_MAIL', 'EBAY', 'ETSY'] as const) expect(blocks({ text, route }), text).toEqual([])
  })

  it('a phone number is refused, however it is written', () => {
    for (const text of [
      'Chiami il 333 12 34 567', 'Chiami il 3331234567', 'Chiami il 0444 123456', 'Call +39 333 1234567', 'Call 0039 333 1234567', 'Schreiben Sie an 393331234567', 'Appelez le 06.12.34.56.78', 'Llame al 612345678', 'Call 07911 123456', 'Tel. 0171/1234567',
    ]) expect(blocks({ text, route: 'EBAY' }), text).toEqual(['PHONE'])
  })

  it('the numbers of the order itself pass in every form; another number beside them does not', () => {
    const keep = ['3331234567', '0123 456 789', null, '']
    expect(blocks({ text: 'Il numero del pacco è 3331234567.', route: 'EBAY', keep })).toEqual([])
    expect(blocks({ text: 'Il numero del pacco è 333 123 4567, oppure 0123456789.', route: 'EBAY', keep })).toEqual([])
    expect(blocks({ text: 'Il numero del pacco è 3331234567, chiami il 333 765 4321.', route: 'EBAY', keep })).toEqual(['PHONE'])
  })

  it('an address without http or www is a link too; a missing space, a file and the channel’s own name are not', () => {
    for (const text of ['Trova tutto su moto-shop-example.it', 'moto-shop-example.it/giacca', 'Ci scriva a info (at) moto-shop-example.it', 'Visit shop.moto-example.co.uk now', 'MOTO-EXAMPLE.COM']) for (const route of ['AMAZON_MAIL', 'EBAY'] as const) expect(blocks({ text, route }), text).toEqual(['LINK'])
    for (const text of ['Va bene.Il pacco parte oggi', 'Va bene.It leaves today', 'Misure.pdf e foto.jpg', 'La sig.ra Rossi, S.r.l. e n.1', 'EN 17092.3']) expect(blocks({ text, route: 'EBAY' }), text).toEqual([])
    expect(blocks({ text: 'Apra «I miei ordini» su amazon.it', route: 'AMAZON_MAIL' })).toEqual([])
    expect(blocks({ text: 'Apra i suoi ordini su ebay.it', route: 'EBAY' })).toEqual([])
    expect(blocks({ text: 'Su ebay.it costa meno', route: 'AMAZON_MAIL' })).toEqual(['LINK'])
    expect(blocks({ text: 'Trova tutto su moto-shop-example.it', route: 'EMAIL' })).toEqual([])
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
    // Instagram counts bytes too: 600 letters with an accent are 1,200.
    expect([blocks({ text: 'è'.repeat(600), route: 'INSTAGRAM' }), blocks({ text: 'è'.repeat(500), route: 'INSTAGRAM' }), blocks({ text: 'è'.repeat(600), route: 'MESSENGER' })]).toEqual([['TOO_LONG'], [], []])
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
    // The AI's own line goes; the first line to the buyer stays.
    ['Sure! Here is the reply in Italian:\nBuongiorno, sì.', 'Buongiorno, sì.'],
    ['Risposta:\nBuongiorno, sì.', 'Buongiorno, sì.'],
    ['Hier ist die Antwort:\nHallo, ja.', 'Hallo, ja.'],
    ['Gentile Marco, ecco la risposta alla sua domanda:\nla M misura 97 cm.', 'Gentile Marco, ecco la risposta alla sua domanda:\nla M misura 97 cm.'],
    ['Ecco la risposta alla sua domanda:\nla M misura 97 cm.', 'Ecco la risposta alla sua domanda:\nla M misura 97 cm.'],
    ['Grazie per la sua risposta:\nspediamo domani.', 'Grazie per la sua risposta:\nspediamo domani.'],
  ])('%j → %j', (raw, clean) => expect(cleanPaste(raw)).toBe(clean))
})
