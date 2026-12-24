/**
 * Messages — nothing of a person leaves for an AI. Made-up names, streets, phones and addresses in five languages: each text
 * must lose the person and keep what an answer needs (order number, size, date, price, centimetres).
 */
import { describe, expect, it } from 'vitest'
import { GAP, hasLink, hasMail, hasPhone, maskPerson, namesOf, personOfAddress, withoutPerson } from './message-privacy.js'

const marco = { names: namesOf('Marco Ferri-Prova'), address: ['Via Inventata 12', 'Testopoli', '36199'] }

/** [text, words that must be gone, words that must stay, person?] */
const CASES: [string, string[], string[], Parameters<typeof withoutPerson>[1]?][] = [
  // the buyer's own name, in any spelling
  ['Buongiorno, sono Marco Ferri-Prova, meglio la L grazie.', ['Marco', 'Ferri', 'Prova'], ['meglio la L grazie'], marco],
  ['MARCO qui. Taglia M o L?', ['MARCO'], ['Taglia M o L?'], marco],
  ['Hello, this is marco, size M is fine', ['marco'], ['size M is fine'], marco],
  ['Hola, soy José, la talla L por favor', ['José'], ['la talla L por favor'], { names: namesOf('Jose Inventado') }],
  ['Hallo, hier ist Juergen Mueller. Größe 50 passt.', ['Juergen', 'Mueller'], ['Größe 50 passt.'], { names: namesOf('Juergen Mueller') }],
  ['Bonjour, Hélène à l’appareil', ['Hélène'], ['Bonjour'], { names: namesOf('Helene Dupont-Essai') }],
  ['schrauber_77 hier, 44 bitte', ['schrauber_77'], ['44 bitte'], { names: namesOf('schrauber_77') }],
  // a name nobody told us, where a person says it
  ['Mi chiamo Ginevra Collaudo e ho ordinato la M.', ['Ginevra', 'Collaudo'], ['ho ordinato la M']],
  ['My name is Arthur Testington. I need size L.', ['Arthur', 'Testington'], ['I need size L.']],
  ['Ich heiße Greta Probst und brauche Größe 43.', ['Greta', 'Probst'], ['brauche Größe 43']],
  ['Je m’appelle Odile Essai, taille L svp', ['Odile', 'Essai'], ['taille L svp']],
  ['Me llamo Berta Ensayo, quiero la 42.', ['Berta', 'Ensayo'], ['quiero la 42']],
  // a name under the greeting
  ['Dove è il mio pacco?\n\nGrazie,\nGinevra Collaudo', ['Ginevra', 'Collaudo'], ['Dove è il mio pacco?', 'Grazie']],
  ['Wann kommt das Paket?\nMit freundlichen Grüßen\nGreta Probst', ['Greta', 'Probst'], ['Wann kommt das Paket?', 'Mit freundlichen Grüßen']],
  ['Où est mon colis ?\nCordialement,\nOdile Essai', ['Odile', 'Essai'], ['Où est mon colis ?']],
  ['¿Dónde está?\nSaludos, Berta Ensayo', ['Berta', 'Ensayo'], ['¿Dónde está?']],
  ['Where is it?\nKind regards\nArthur T.', ['Arthur'], ['Where is it?']],
  // e-mail
  ['Scrivetemi a marco.prova@example.test per favore', ['marco.prova', 'example.test'], ['Scrivetemi a', 'per favore']],
  ['Mail me: arthur+shop@mail.example.co.uk.', ['arthur+shop', 'example.co.uk'], ['Mail me']],
  ['Schreiben Sie an greta_probst@example.test, danke', ['greta_probst'], ['danke']],
  ['Mon mail est odile-essai@example.test', ['odile-essai'], ['Mon mail est']],
  ['berta@example.test es mi correo', ['berta@'], ['es mi correo']],
  // phones
  ['Mi chiami al 333 123 4567 dopo le 18', ['333', '4567'], ['dopo le 18']],
  ['Tel. +39 0444 123456', ['0444', '123456'], ['Tel.']],
  ['Rufen Sie an: 0151/23456789', ['0151', '23456789'], ['Rufen Sie an']],
  ['+49 (0)89 12 34 56 78', ['+49', '34'], []],
  ['Appelez le 06 12 34 56 78 svp', ['06 12', '56 78'], ['Appelez le', 'svp']],
  ['Appelez le 06.12.34.56.78', ['06.12', '56.78'], ['Appelez le']],
  ['Llámame al 612-345-678', ['612', '678'], ['Llámame al']],
  ['call 020 7946 0958 or 07700 900123', ['7946', '900123'], ['call']],
  // the order's own address
  ['Spedite a Via Inventata 12, 36199 Testopoli', ['Inventata', '36199', 'Testopoli'], ['Spedite a'], marco],
  ['via inventata, 12 - il citofono non va', ['inventata'], ['il citofono non va'], marco],
  ['In Via Inventata non passa il corriere', ['Inventata'], ['non passa il corriere'], marco],
  ['Abito a TESTOPOLI', ['TESTOPOLI'], ['Abito a'], marco],
  // another address, only by its shape
  ['Potete spedire in via Garibaldi 15?', ['Garibaldi'], ['Potete spedire in']],
  ['Nuovo indirizzo: Piazza delle Erbe 3, 37121 Verona', ['Erbe', '37121', 'Verona'], ['Nuovo indirizzo']],
  ['Bitte an Musterstraße 5a, 80331 München senden', ['Musterstraße', '80331', 'München'], ['Bitte an', 'senden']],
  ['Neue Adresse: Am Alten Weg 12', ['Weg 12'], ['Neue Adresse']],
  ['Livrez au 12 bis rue de la Paix, 75002 Paris', ['rue de la Paix', '75002', 'Paris'], ['Livrez au']],
  ['mon adresse est 4 avenue Victor Hugo', ['Victor', 'Hugo'], ['mon adresse est']],
  ['Envíen a Calle Mayor 8, 28013 Madrid', ['Mayor', '28013', 'Madrid'], ['Envíen a']],
  ['c/ del Pez 14 por favor', ['Pez'], ['por favor']],
  ['Send it to 221 Baker Street, NW1 6XE', ['Baker', 'NW1 6XE'], ['Send it to']],
  ['my new house: 10 Station Road', ['Station'], ['my new house']],
  // what must stay
  ['Ordine 405-7718203-5519942, taglia M', [], ['405-7718203-5519942', 'taglia M']],
  ['eBay 27-13110-48276: size 44', [], ['27-13110-48276', 'size 44']],
  ['La commande #1482 du 24/12/2026', [], ['#1482', '24/12/2026']],
  ['Bestellt am 24.12.2026 10:00 Uhr', [], ['24.12.2026 10:00']],
  ['Order 9900000005 is late', [], ['9900000005'], { keep: ['9900000005'] }],
  ['Sono alto 1,84 e peso 86 kg', [], ['1,84', '86 kg']],
  ['Torace 97-102 cm, vita 84-88 cm', [], ['97-102 cm', '84-88 cm']],
  ['Avete 38 40 42 44 46?', [], ['38 40 42 44 46']],
  ['Il prezzo è 169,90 € e non 1.299,00', [], ['169,90 €', '1.299,00']],
  ['Rispondete via mail entro 2 giorni', [], ['via mail entro 2 giorni']],
  ['Ich habe normal 43, manchmal 44.', [], ['43', '44']],
  ['Der Reißverschluss ist nach 3 Tagen kaputt', [], ['nach 3 Tagen kaputt']],
  ['The zip broke on the way to work', [], ['The zip broke on the way to work']],
  ['La place de la fermeture est cassée', [], ['La place de la fermeture est cassée']],
  ['¿La chaqueta roja tiene 2 bolsillos?', [], ['La chaqueta roja tiene 2 bolsillos']],
  ['Grazie mille!', [], ['Grazie mille!']],
  ['Merci beaucoup', [], ['Merci beaucoup']],
]

describe('withoutPerson', () => {
  it('has at least 60 made-up texts', () => expect(CASES.length).toBeGreaterThanOrEqual(60))

  it.each(CASES)('%s', (text, gone, stays, person) => {
    const out = withoutPerson(text, person)
    for (const word of gone) expect(out.toLowerCase(), out).not.toContain(word.toLowerCase())
    for (const word of stays) expect(out, out).toContain(word)
    if (gone.length) expect(out).toMatch(GAP)
    else expect(out).toBe(text)
  })

  it('cleaning twice changes nothing more', () => {
    for (const [text, , , person] of CASES) { const once = withoutPerson(text, person); expect(withoutPerson(once, person)).toBe(once) }
  })

  it('a word that only holds the name stays ("Marcos" is not Marco, "Rosario" is not Rosa)', () => {
    expect(withoutPerson('Marcos e Rosario', { names: ['Marco', 'Rosa'] })).toBe('Marcos e Rosario')
  })
})

describe('namesOf and personOfAddress', () => {
  it('gives the full name and its parts; a stand-in name gives nothing', () => {
    expect(namesOf('Marco F.')).toEqual(['Marco F.', 'Marco'])
    expect(namesOf('Amazon customer')).toEqual([])
    expect(namesOf('eBay Buyer')).toEqual([])
    expect(namesOf(null)).toEqual([])
  })

  it('reads the spellings of every channel; a country is not a secret', () => {
    const found = personOfAddress({ fullName: 'Greta Probst', addressLine1: 'Musterstraße 5', city: 'Teststadt', postalCode: '99999', countryCode: 'DE', phone: '+49 30 123456' })
    expect(found.names).toContain('Greta')
    expect(found.address).toEqual(['Musterstraße 5', 'Teststadt', '99999', '+49 30 123456'])
    expect(personOfAddress(null)).toEqual({ names: [], address: [] })
  })
})

describe('hasLink, hasMail, hasPhone', () => {
  it('see what a channel refuses, and not an order number, a date, a price or sizes', () => {
    expect(hasLink('see www.example.test/a')).toBe(true)
    expect(hasLink('no link. Here')).toBe(false)
    expect(hasMail('a@example.test')).toBe(true)
    expect(hasPhone('call 333 123 4567')).toBe(true)
    for (const fine of ['405-7718203-5519942', '24.12.2026 10:00', '1.299,00 €', '38/40/42/44/46', 'https://www.ebay.it/itm/110000000001']) expect(hasPhone(fine), fine).toBe(false)
  })
})

it('a hostile text costs no time: long words, half addresses, half links', () => {
  const started = Date.now()
  for (const word of ['a', 'a.', 'a@', 'www.a', '+1-', ' ', 'via a ', 'Grazie\n', '<']) { const text = word.repeat(100_000 / word.length); withoutPerson(text, marco); hasMail(text); hasPhone(text); hasLink(text) }
  expect(Date.now() - started).toBeLessThan(3_000)
})

describe('tax, identity and bank numbers', () => {
  it.each([
    ['Codice fiscale RSSMRA80A01H501U, grazie', 'Codice fiscale [number], grazie'], ['il mio cf: rssmra80a01h501u', 'il mio cf: [number]'], ['P. IVA IT01234567890.', 'P. IVA [number].'],
    ['IBAN IT60 X054 2811 1010 0000 0123 456', 'IBAN [number]'], ['IBAN DE89370400440532013000', 'IBAN [number]'], ['USt-IdNr. DE123456789', 'USt-IdNr. [number]'],
    ['Mi NIF es 12345678Z', 'Mi NIF es [number]'], ['NIE X1234567L', 'NIE [number]'], ['CIF B12345674', 'CIF [number]'], ['TVA FR40303265045', 'TVA [number]'],
  ])('%s', (text, clean) => expect(withoutPerson(text)).toBe(clean))
  it('leaves order numbers, sizes, prices, centimetres and article names', () => {
    for (const text of ['Order 405-7718203-5519942, size M', '106 cm, 129,90 €', 'GIACCA-NERA-XL-2027', 'Taglia 52 o 54?', 'AB12 CDEF', 'DE 52, IT 46', 'Consegna 24.12.2026']) expect(withoutPerson(text)).toBe(text)
  })
})

describe('maskPerson: out for the model, back at home', () => {
  const person = { names: ['Marta', 'Prova'], address: ['Via Inventata 12'] }
  it('puts the person back into the translation', () => {
    const masked = maskPerson('Buongiorno, sono Marta Prova, tel. 333 123 4567. Abito in Via Inventata 12.', person)
    expect(masked.text).toBe('Buongiorno, sono [name], tel. [phone]. Abito in [address].')
    expect(masked.restore('Hello, I live at [address]. I am [name], phone [phone].')).toBe('Hello, I live at Via Inventata 12. I am Marta Prova, phone 333 123 4567.')
    expect(masked.restore('Hello.')).toBe('Hello.')
  })
  it('never guesses: two different names stay gaps, so does a text it cannot find again', () => {
    const two = maskPerson('Mi chiamo Marta, mi chiamo Prova', person)
    expect(two.restore('My name is [name], my name is [name]')).toBe('My name is [name], my name is [name]')
    expect(maskPerson('Ciao [name]', {}).restore('Hi [name]')).toBe('Hi [name]')
    expect(maskPerson('Nessun nome qui', person).restore('No name here')).toBe('No name here')
    // The same name twice is one name.
    expect(maskPerson('Marta qui. Grazie, Marta', person).restore('[name] here. Thanks, [name]')).toBe('Marta here. Thanks, Marta')
  })
})

