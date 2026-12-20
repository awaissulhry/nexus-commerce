import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { doneKeyOf } from '../chat-panel/delete/model'
import { LOCALES } from './locales'
import { CATALOGUE, catalogueFor, OUTSIDE_WORDS } from './messages'

/**
 * Videos 2026-12-20, PR-3 (P2, P4, P5, P6): the Italian portal in one voice, two clear verbs.
 * - Every word only a portal or link page reads speaks to its reader as "voi" (#1618: a business writes to a business). Short
 *   action labels keep their usual form ("Riprova", "Scarica l'etichetta", "Apri"); a sentence never says "tu".
 * - A key the office shares keeps its "tu" there; the portal reads its own word (outside-words.json, fix-voi-2).
 * - Taking a sent order back is "riprendere" (Riprendetelo); withdrawing one is "ritirare" (Ritirate).
 * - "Fit" is "Vestibilità"; the lines grid's Status column is "la colonna Stato".
 */

/** The catalogues only portal and link pages read (the import graph from app/(portal) and app/(links)). */
const PORTAL_ONLY = [
  'broker-pack', 'document-link', 'link-approve', 'link-claim', 'link-frame', 'link-invite', 'link-measure', 'link-onboard', 'link-pay',
  'link-tracking', 'po-confirm-link', 'portal-account', 'portal-book', 'portal-customer-home', 'portal-deliveries', 'portal-designers',
  'portal-documents', 'portal-jobs', 'portal-order-page', 'portal-orders', 'portal-product', 'portal-projects', 'portal-requests',
  'portal-samples', 'portal-signin', 'portal-supplier-orders', 'portal-supplier-profile', 'public-doc', 'quote-link', 'returns-remake',
  'returns-repair', 'record-thread-partner',
] as const

/** The parts of shared catalogues only portal or link pages read: the return-label link, the quote link's proofs, the portal's options, the supplier's bank. */
const PORTAL_PARTS: ReadonlyArray<readonly [string, string]> = [
  ['shipping-delivery', 'link.'],
  ['quote-proofs', 'link.'],
  ['options-followups', 'portal.'],
  ['purchasing-suppliers-depth', 'portalBank.'],
]

/** Not the portal speaking to its reader: the office's own subtree (its preview), and the brand's words to its OWN customers (portal-book talk.*). */
const notToTheReader = (namespace: string, key: string): boolean => key.startsWith('office.') || key.includes('.office.') || (namespace === 'portal-book' && key.startsWith('talk.'))

/** A "tu" word: pronoun, possessive or second-person-singular verb. Not "sei": it is also "six" ("al massimo sei"). */
const TU = /\b(tu|tuo|tua|tuoi|tue|ti|te|hai|puoi|vuoi|devi|stai)\b/i
/** A "tu" imperative inside a sentence (after ". ", ": ", "; ", ", " or " e "/" o "/" poi "): the forms the portal used to say. */
const TU_IN_SENTENCE = /(?:[.:;,]\s+|\b(?:e|o|poi|oppure)\s+)(scrivi|scrivici|chiedi|chiedici|riprova|manda|scarica|scaricala|scaricalo|stampala|applicala|prenota|controlla|controllale|salvale|aggiungilo|aspetta|tieni|leggi|vedi|accetti)\b/i
/** A sentence (it ends with a full stop) that opens with a "tu" imperative: "Scrivi prima il nome del prodotto." */
const TU_SENTENCE = /^(Scrivi|Chiedi|Manda|Scarica|Prenota|Controlla|Controllale|Tieni|Leggi|Accetti)\b[^\n]*\.$/
/** A label that says "tu" to a "voi" reader in one breath: "Torna ai vostri ordini". */
const MIXED_LABEL = /^(Torna|Invia|Annulla|Salva|Apri|Scarica|Chiedi|Scrivi|Aggiungi|Ordinalo)\b.*\b(vostr[aeio]|voi)\b/

/** Every [namespace, key, Italian] the portal's reader reads from its own catalogues and parts. */
function portalWords(): Array<[string, string, string]> {
  const out: Array<[string, string, string]> = []
  for (const namespace of PORTAL_ONLY) for (const [key, text] of Object.entries(CATALOGUE.it[namespace] ?? {})) if (!notToTheReader(namespace, key)) out.push([namespace, key, text])
  for (const [namespace, part] of PORTAL_PARTS) for (const [key, text] of Object.entries(CATALOGUE.it[namespace] ?? {})) if (key.startsWith(part)) out.push([namespace, key, text])
  return out
}

/** Every Italian outside word: [namespace, key, Italian]. */
const outsideWords = (): Array<[string, string, string]> =>
  Object.entries(CATALOGUE.it[OUTSIDE_WORDS] ?? {}).map(([path, text]) => [path.slice(0, path.indexOf('.')), path.slice(path.indexOf('.') + 1), text])

const word = (locale: 'it' | 'en', namespace: string, key: string): string => {
  const text = CATALOGUE[locale][namespace]?.[key]
  expect(text, `${locale} ${namespace}:${key}`).toBeTypeOf('string')
  return text!
}

describe('P4: the portal and its links say "voi"', () => {
  it('the catalogues and parts only the portal reads have no "tu" word, no "tu" sentence, no mixed label', () => {
    const words = portalWords()
    expect(words.length).toBeGreaterThan(1000)
    for (const [namespace, key, text] of words) {
      expect(text, `${namespace}:${key}`).not.toMatch(TU)
      expect(text, `${namespace}:${key}`).not.toMatch(TU_IN_SENTENCE)
      expect(text, `${namespace}:${key}`).not.toMatch(TU_SENTENCE)
      expect(text, `${namespace}:${key}`).not.toMatch(MIXED_LABEL)
    }
  })

  it('the portal\'s own words for shared keys (outside-words.json) say no "tu" sentence either', () => {
    for (const [namespace, key, text] of outsideWords()) {
      expect(text, `${namespace}:${key}`).not.toMatch(TU)
      expect(text, `${namespace}:${key}`).not.toMatch(TU_IN_SENTENCE)
      expect(text, `${namespace}:${key}`).not.toMatch(TU_SENTENCE)
    }
  })

  it('the words the video shows: the products, the return label, the order chat', () => {
    expect(word('it', 'portal-product', 'list.yours')).toBe('I vostri design')
    expect(word('it', 'portal-product', 'list.orderIt')).toBe('Ordinatelo…')
    // One ask, one label: the new design window asks the factory as the order page does.
    expect(word('it', 'portal-product', 'newDesign.ask')).toBe(word('it', 'portal-order-page', 'review.send'))
    expect(word('it', 'shipping-delivery', 'link.title')).toBe('Il vostro reso {number}')
    expect(word('it', 'record-thread-partner', 'quiet.mine.lineAdded')).toBe('Avete aggiunto una riga')
  })

  it('a shared key keeps the office\'s "tu" and gives the portal "voi" (the chat\'s delete, the files\' lock)', () => {
    const doneMe = doneKeyOf('ME')
    expect(catalogueFor('it', 'chat-panel', 'office')[doneMe]).toBe('Eliminato per te.')
    expect(catalogueFor('it', 'chat-panel', 'outside')[doneMe]).toBe('Eliminato per voi.')
    expect(catalogueFor('it', 'chat-panel', 'outside')['row.you']).toBe('Voi')
    expect(catalogueFor('it', 'record-files', 'office')['priced.locked']).toBe('Documento con prezzi — non puoi aprirlo')
    expect(catalogueFor('it', 'record-files', 'outside')['priced.locked']).toBe('Documento con prezzi — non potete aprirlo')
    expect(catalogueFor('it', 'lines-grid', 'outside')['row.lastLine']).not.toMatch(TU_SENTENCE)
    for (const locale of LOCALES) expect(catalogueFor(locale, 'chat-panel', 'outside')[doneMe], locale).toBe(locale === 'it' ? 'Eliminato per voi.' : CATALOGUE.en['chat-panel']?.[doneMe])
  })

  it('the portal\'s thread reads its delete words as its reader does (not the bare shared catalogue)', () => {
    const source = readFileSync(new URL('../../portal/shell/thread/PortalThread.tsx', import.meta.url), 'utf8')
    expect(source).toMatch(/catalogueFor\(locale, 'chat-panel', reader\)/)
    expect(source).not.toMatch(/messagesFor\(locale, \['chat-panel'\]\)/)
  })
})

describe('P5: take back = riprendere, withdraw = ritirare', () => {
  /** A sent order goes back to a draft. */
  const TAKE_BACK: ReadonlyArray<readonly [string, string]> = [
    ['portal-order-page', 'band.takeBack'],
    ['portal-order-page', 'request.lines.sent'],
    ['portal-order-page', 'takeBack.done'],
    ['portal-order-page', 'takeBack.failed'],
    ['portal-order-page', 'held.takeBack'],
    ['portal-ordering', 'ordersSheet.takeBack'],
    ['portal-ordering', 'ordersSheet.takeBackAll'],
    ['portal-ordering', 'closed.SENT'],
    ['order-draft', 'review.nothingStops'],
    ['order-draft', 'save.readonly'],
  ]
  /** An order leaves for good (it stays under "Withdrawn"). */
  const WITHDRAW: ReadonlyArray<readonly [string, string]> = [
    ['portal-ordering', 'ordersSheet.withdraw'],
    ['portal-ordering', 'ordersSheet.withdrawOne'],
    ['portal-ordering', 'ordersSheet.withdrawnOne'],
    ['orders-sheet', 'part.act.withdraw'],
  ]

  it('every take-back word says riprendere, in English "take back"', () => {
    for (const [namespace, key] of TAKE_BACK) {
      expect(word('it', namespace, key), `${namespace}:${key}`).toMatch(/ripre[ns]/i)
      expect(word('it', namespace, key), `${namespace}:${key}`).not.toMatch(/ritir/i)
      expect(word('en', namespace, key), `${namespace}:${key}`).toMatch(/\btak(e|en)\b/i)
      expect(word('en', namespace, key), `${namespace}:${key}`).not.toMatch(/withdraw/i)
    }
    expect(word('it', 'portal-ordering', 'ordersSheet.takeBack')).toBe('Riprendetelo')
    expect(word('it', 'portal-ordering', 'ordersSheet.takeBackAll')).toBe('Riprendeteli')
  })

  it('every withdraw word says ritirare, in English "withdraw"', () => {
    for (const [namespace, key] of WITHDRAW) {
      expect(word('it', namespace, key), `${namespace}:${key}`).toMatch(/ritir/i)
      expect(word('en', namespace, key), `${namespace}:${key}`).toMatch(/withdr[ae]w/i)
    }
  })
})

describe('P6 and P2: the samples\' fit, the grid\'s Status column', () => {
  it('"Fit" is "Vestibilità" in the portal\'s samples', () => {
    expect(word('it', 'portal-samples', 'kind.FIT')).toBe('Vestibilità')
    expect(word('it', 'portal-samples', 'stage.FIT')).toBe('Vestibilità')
    for (const [namespace, key, text] of portalWords()) expect(text, `${namespace}:${key}`).not.toBe('Fit')
  })

  it('a line\'s words point at "la colonna Stato", never "nello Stato"', () => {
    expect(word('it', 'lines-grid', 'order.refusedStays')).toContain('(nella colonna Stato)')
    expect(word('it', 'lines-grid', 'order.askStays')).toContain('nella colonna Stato.')
    expect(catalogueFor('it', 'lines-grid', 'outside')['order.refusedStays']).toContain('(nella colonna Stato)')
    for (const namespace of ['lines-grid', OUTSIDE_WORDS]) for (const [key, text] of Object.entries(CATALOGUE.it[namespace] ?? {})) expect(text, `${namespace}:${key}`).not.toMatch(/nello Stato\b/)
  })
})

describe('key parity', () => {
  it('every catalogue this voice touches has the same keys in Italian and English', () => {
    const touched = [
      ...PORTAL_ONLY, ...PORTAL_PARTS.map(([namespace]) => namespace), OUTSIDE_WORDS, 'lines-grid', 'order-draft', 'portal-ordering', 'chat-panel',
      'chat-bridge', 'record-files', 'record-thread-card', 'record-thread-files', 'record-thread-files-view', 'record-thread-popups',
    ]
    for (const namespace of touched) expect(Object.keys(CATALOGUE.en[namespace] ?? {}).sort(), namespace).toEqual(Object.keys(CATALOGUE.it[namespace] ?? {}).sort())
  })
})
