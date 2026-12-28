import { describe, expect, it } from 'vitest'
import { chatLanguage, guessLanguage, languageName, languageOfPlace, sentenceLanguage } from './message-language.js'

describe('guessLanguage', () => {
  it.each([
    ['Buongiorno, meglio la L grazie.', 'it'], ['Kann ich noch die Farbe ändern? Lieber in Braun.', 'de'], ['Bonjour, la fermeture de la botte gauche est cassée.', 'fr'],
    ['Hola, ¿cuándo sale mi pedido? Lo necesito para el sábado.', 'es'], ['Does it fit under a slim jacket?', 'en'], ['Où est mon colis ?', 'fr'], ['Quiero devolver los pantalones.', 'es'],
    ['Come lavo la giacca?', 'it'], ['Dann nehme ich lieber die 44.', 'de'], ['Venditore serio', 'it'], ['Buono ma non eccellente', 'it'],
  ])('%s → %s', (text, language) => expect(guessLanguage(text)).toBe(language))

  it('says nothing when the words do not say', () => { for (const text of ['Top', '', null, 'ok', '44']) expect(guessLanguage(text)).toBeNull() })
})

describe('the language of a chat', () => {
  const after = (words: string, chat: string | null, market: string | null = null, country: string | null = null) => chatLanguage({ words, chat, market, country })

  it('a short answer never turns an Italian chat Spanish, or a French one Italian', () => {
    for (const words of ['No, la L', 'No, voglio la XL', 'La M no, la L', 'No, la M va bene', 'No, prendo la L', 'la L si, la M no', 'Yes, L', 'Ok the L']) expect(after(words, 'it'), words).toBe('it')
    for (const words of ['Non, la L', 'Non, la XL']) expect(after(words, 'fr'), words).toBe('fr')
  })
  it('a whole sentence changes it: own shop, eBay', () => {
    expect(after('Hello, when will you send my parcel? Thank you', 'it')).toBe('en')
    expect(after('Guten Tag, wann kommt meine Bestellung? Ich habe noch nichts bekommen.', 'it', 'EBAY-GLOBAL')).toBe('de')
  })
  it('the market of the order stands above every sentence', () => {
    expect(after('Hello, when will you send my parcel? Thank you', 'it', 'IT')).toBe('it')
    expect(after('No, la L', null, 'IT')).toBe('it')
  })
  it('a new chat: its first sentence, else the country of the parcel, else a guess', () => {
    expect(after('No, la L', null, null, 'IT')).toBe('it')
    expect(after('Buongiorno, quando arriva il mio pacco? Grazie', null, null, 'DE')).toBe('it')
    expect(after('No, la L', null, null, 'BE')).toBe('es')
    expect(after('ok', null)).toBeNull()
  })
  it('what a whole sentence is', () => {
    expect(sentenceLanguage('Kann ich noch die Farbe ändern? Lieber in Braun.')).toBe('de')
    for (const words of ['No, la L', 'Meglio la L grazie', '', null, 'Olá, quando vai chegar o meu pedido?']) expect(sentenceLanguage(words)).toBeNull()
  })
})

describe('languageOfPlace', () => {
  it('the market, else the country of the parcel, else English', () => {
    expect(['IT', 'DE', 'FR', 'ES', 'UK', 'EBAY_DE', 'AMAZON.DE'].map((market) => languageOfPlace(market))).toEqual(['it', 'de', 'fr', 'es', 'en', 'de', 'de'])
    expect(languageOfPlace('EBAY-GLOBAL', 'DE')).toBe('de')
    expect(languageOfPlace(null, 'AT')).toBe('de')
    expect(languageOfPlace(null, 'BE')).toBe('en')
    expect(languageOfPlace(undefined)).toBe('en')
  })
  it('names', () => { expect(languageName('it')).toBe('Italian'); expect(languageName('nl')).toBe('Dutch'); expect(languageName('und')).toBe('Not known') })
})
