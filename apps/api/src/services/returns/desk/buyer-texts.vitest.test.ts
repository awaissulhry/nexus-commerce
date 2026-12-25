/** Returns — what a buyer reads in a note: in their language, polite, with a name that is one, and with no promise that nobody made. */
import { describe, expect, it } from 'vitest'
import { guessLanguage } from '@nexus/shared/message-language'
import { TEXT_KINDS, TEXT_LANGUAGES, type ReturnTextKind } from '@nexus/shared/returns'
import { firstNameOf } from '../../messages/automation/rule-text.js'
import { noteText, START_TEXTS, TEXT_FIELDS, type NoteFacts, type NoteLanguage } from './note.js'
import { REFUSALS, refusalIn } from './refusals.js'

const note = (kind: ReturnTextKind, language: NoteLanguage, facts: NoteFacts = {}, buyer: string | null = 'Hans Müller', channel = 'SHOPIFY') => noteText(kind, language, { texts: {} }, { row: { channel, buyer, order: { number: '#1042' } } } as never, facts)
const HOME = { name: 'Rivano Moto', address: 'Via Prova 1', address2: null, postalCode: '36100', city: 'Vicenza', country: 'IT' }

describe('a note of a return', () => {
  it('🔴 a ready reason for "no" stands in the language of the buyer; own words stay as they were typed', () => {
    for (const reason of REFUSALS) for (const language of TEXT_LANGUAGES) {
      const text = note('no', language, { reason: refusalIn(reason.en.replace(/\.$/, ''), language) })
      expect(text, language).toContain(reason[language])
      if (language !== 'en') expect(text, language).not.toContain(reason.en.slice(0, 20))
      expect(guessLanguage(text), text).toBe(language)
    }
    expect(refusalIn('Der Reißverschluss ist kaputt', 'de')).toBe('Der Reißverschluss ist kaputt')
  })

  it('🔴 "yes" without a label says where to send it and who pays; what nobody knows is not said', () => {
    const text = note('yes', 'de', { to: HOME, pays: 'BUYER' })
    expect(text).toBe('Guten Tag Hans, Sie können den Artikel der Bestellung #1042 zurückschicken. Bitte schicken Sie die Rücksendung an: Rivano Moto, Via Prova 1, 36100 Vicenza, Italien. Die Kosten der Rücksendung tragen Sie. Sobald das Paket bei uns ist, prüfen wir es und erstatten Ihnen den Betrag.')
    // The label carries the address; eBay shows it in the return.
    expect(note('yes', 'it', { to: HOME, pays: 'US', labelUrl: 'https://x.test/l' })).toMatch(/Ecco l’etichetta: https:\/\/x\.test\/l Il reso per lei è gratuito\. Appena/)
    expect(note('yes', 'it', { to: HOME }, 'kurvenblick_88', 'EBAY')).not.toContain('Vicenza')
    for (const language of TEXT_LANGUAGES) expect(note('yes', language), language).not.toMatch(/ {2}|\{| \.|gratuit|gratis|kostenlos|nothing/)
  })

  it('🔴 "it is here" cannot be read as "our parcel is with you"; a swap says when the new size leaves only as the rule says', () => {
    expect(TEXT_LANGUAGES.map((language) => note('here', language, {}))).toEqual([
      expect.stringContaining('è arrivato da noi'), expect.stringContaining('ist bei uns angekommen'), expect.stringContaining('est bien arrivé chez nous'), expect.stringContaining('hemos recibido su devolución'), expect.stringContaining('has arrived with us'),
    ])
    expect(note('swap', 'de', { size: 'L', leaves: 'HERE' })).toContain('Sobald die andere bei uns ist, versenden wir die neue.')
    expect(note('swap', 'de', { size: 'L' })).toBe('Guten Tag Hans, Größe L liegt für Sie bereit (Bestellung #1042).')
  })

  it('greets with a first name, never with a title or a firm', () => {
    for (const name of ['Herr Hans Müller', 'Frau Erika Muster', 'Familie Schmidt', 'Signora Anna Bianchi', 'Monsieur Jean Petit', 'Mme Claire Petit', 'Mr John Smith', 'Rossi Moto Srl', null]) expect(note('here', 'de', {}, name), String(name)).toMatch(/^Guten Tag, /)
    expect([firstNameOf('LUCÍA ROMERO'), firstNameOf('Hans Müller'), firstNameOf('Dr Hans Müller')]).toEqual(['Lucía', 'Hans', ''])
  })

  it('every start text is polite, in its language, and holds only fields that are filled', () => {
    for (const kind of Object.keys(TEXT_KINDS) as ReturnTextKind[]) for (const language of TEXT_LANGUAGES) {
      const start = START_TEXTS[kind][language]
      for (const [, field] of start.matchAll(/\{(\w+)\}/g)) expect(TEXT_FIELDS[kind], `${kind} ${language}`).toContain(field)
      expect(start, `${kind} ${language}`).not.toMatch({ it: /\b(?:tu|tuo|tua|ti|puoi)\b/i, de: /\b(?:du|dein\w*|dir|dich)\b/i, fr: /\b(?:tu|ton|ta|tes|toi)\b/i, es: /\b(?:tú|tu|tus|puedes)\b/i, en: /^$/ }[language])
    }
  })
})
