import { describe, expect, it } from 'vitest'
import { guessLanguage, languageName, languageOfPlace } from './message-language.js'

describe('guessLanguage', () => {
  it.each([
    ['Buongiorno, meglio la L grazie.', 'it'], ['Kann ich noch die Farbe ändern? Lieber in Braun.', 'de'], ['Bonjour, la fermeture de la botte gauche est cassée.', 'fr'],
    ['Hola, ¿cuándo sale mi pedido? Lo necesito para el sábado.', 'es'], ['Does it fit under a slim jacket?', 'en'], ['Où est mon colis ?', 'fr'], ['Quiero devolver los pantalones.', 'es'],
    ['Come lavo la giacca?', 'it'], ['Dann nehme ich lieber die 44.', 'de'], ['Venditore serio', 'it'], ['Buono ma non eccellente', 'it'],
  ])('%s → %s', (text, language) => expect(guessLanguage(text)).toBe(language))

  it('says nothing when the words do not say', () => { for (const text of ['Top', '', null, 'ok', '44']) expect(guessLanguage(text)).toBeNull() })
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
