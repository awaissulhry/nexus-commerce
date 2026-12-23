import { describe, expect, it } from 'vitest'
import { CATALOGUE } from './messages'
import { LOCALES } from './locales'

/**
 * B-TH-215 (threads plan TH-1b, PR-22; design kit §5 "one word per thing"): a note only the office reads is an "Office note" —
 * "Nota d'ufficio" — in every factory catalogue (pictures 2 and 3). The old words "Internal note" / "Nota interna" (and their
 * plurals) are gone everywhere. B-TH-280: the old record panels went; the record thread's box and card carry the word.
 */

const OLD: Readonly<Record<(typeof LOCALES)[number], RegExp>> = {
  en: /\binternal notes?\b/i,
  it: /\bnot[ae] intern[ae]\b/i,
}

const NEW: Readonly<Record<(typeof LOCALES)[number], string>> = { en: 'Office note', it: "Nota d'ufficio" }
const PLURAL: Readonly<Record<(typeof LOCALES)[number], string>> = { en: 'office notes', it: "note d'ufficio" }

describe('one word for a note only the office reads (B-TH-215)', () => {
  for (const locale of LOCALES) {
    it(`${locale}: no catalogue line says the old word`, () => {
      const found = Object.entries(CATALOGUE[locale]).flatMap(([namespace, dictionary]) =>
        Object.entries(dictionary)
          .filter(([, text]) => OLD[locale].test(text))
          .map(([key, text]) => `${namespace}:${key} = ${text}`),
      )
      expect(found).toEqual([])
    })

    it(`${locale}: the record thread, the permission and the new order say "${NEW[locale]}"`, () => {
      expect(CATALOGUE[locale]['record-thread-composer']['mode.note']).toBe(NEW[locale])
      expect(CATALOGUE[locale]['record-thread-card']['mark.note']).toContain(NEW[locale])
      expect(CATALOGUE[locale].orders['newOrder.note']).toBe(NEW[locale])
      expect(CATALOGUE[locale].admin['perm.threads_post']).toContain(PLURAL[locale])
    })
  }
})

// ---- cq T (customer page › Quotes & incoming), turned round: ONE word for a quote in Italian — "offerta", as its paper, its mails and the
// portal say. "Preventivo" stays for the estimate of a repair (the customer reads it so in the portal) and "preventiva" for the plant's
// work before a fault: the English of the line says which. "Find" keeps both words, because people type both.
describe('one word for a quote in Italian: offerta (cq T)', () => {
  it('no Italian line says "preventivo" of a quote', () => {
    const other = (english: string): boolean => /estimat|preventive|before-task|before the task/i.test(english) && !/quot/i.test(english)
    const found = Object.entries(CATALOGUE.it).flatMap(([namespace, dictionary]) =>
      Object.entries(dictionary)
        .filter(([key, text]) => /preventiv/i.test(text) && !(namespace === 'find' && key.startsWith('words.')) && !other(CATALOGUE.en[namespace]?.[key] ?? ''))
        .map(([key, text]) => `${namespace}:${key} = ${text}`),
    )
    expect(found).toEqual([])
  })
  it('the portal order accepted as a quote says it in the same word as its button', () => {
    const words = CATALOGUE.it['sales-inquiries']!
    expect(words['catalogue.acceptQuote']).toBe('Accetta come offerta')
    expect(words['catalogue.outcome.quote']).toBe('Accettato come offerta {made}')
    expect(words['catalogue.done.quote']).toBe("{number} è diventato l'offerta {made}")
  })
})
// ---- end cq T

// ---- video build PR-11 (fault 2, found while scripting the floor videos): ONE word for a basket in Italian — "cesto" (plural "cesti"),
// never "cesta" / "ceste". Three lines said "Cesta": the people chip of Give to… ("Cesta di un'altra squadra"), a chat question about a
// basket and the record kind of a portal order's reply.
describe('one word for a basket in Italian: cesto (video build PR-11)', () => {
  it('no Italian line says "cesta" or "ceste"', () => {
    const found = Object.entries(CATALOGUE.it).flatMap(([namespace, dictionary]) =>
      Object.entries(dictionary)
        .filter(([, text]) => /(?<![\p{L}])cest[ae](?![\p{L}])/iu.test(text))
        .map(([key, text]) => `${namespace}:${key} = ${text}`),
    )
    expect(found).toEqual([])
  })
  it('the three lines that said it say "cesto"', () => {
    expect(CATALOGUE.it['floor-basket']!['give.elsewhere']).toBe("Cesto di un'altra squadra")
    expect(CATALOGUE.it['chat-bridge']!['question.basket']).toBe('Cesto {code}')
    expect(CATALOGUE.it['sales-inquiries']!['recordType.WorkOrder']).toBe('Cesto')
  })
})
// ---- end video build PR-11
