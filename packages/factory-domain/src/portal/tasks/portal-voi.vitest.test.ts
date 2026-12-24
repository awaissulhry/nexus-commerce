import { describe, expect, it } from 'vitest'
import { partnerSentence } from '../notifications/messages'
import { KIND_RULES, PARTNER_TASK_KINDS, TASK_ABOUT, taskWords } from './kinds'

/**
 * Videos 2026-12-20 PR-5 (#1618: a business writes to a business; PR-3 #3325 made the portal's own words "voi"): a request's sentence
 * as the partner reads it in Italian says "voi" — the portal's task list and Home ("Pagate la fattura …"), its bell and its e-mails
 * ("… vi chiede: Pagate la fattura …"). The office reads what it asked in its own "tu" ("Paga la fattura …"). English is one.
 * A short action label (the row's verb: "Paga", "Conferma il kit") keeps its usual form, as #1618 keeps "Riprova", "Apri".
 */

/** A "tu" word (PR-3's portal-voi test): pronoun, possessive or second-person-singular verb. */
const TU = /\b(tu|tuo|tua|tuoi|tue|ti|te|hai|puoi|vuoi|devi|stai)\b/i
/** A "voi" imperative opens the sentence: "Pagate", "Confermate", "Rispondete", "Inviate". */
const VOI_FIRST = /^\p{Lu}\p{Ll}+(ate|ete|ite)\b/u
/** A "tu" imperative opens the sentence: the words the portal used to say ("Paga", "Conferma", "Rispondi", "Invia"). */
const TU_FIRST = /^(Conferma|Accetta|Approva|Invia|Carica|Rispondi|Paga|Comunica|Compila|Riconferma|Rispedisci|Segna|Apri)\b/
/** A label that says "tu" to a "voi" reader in one breath (PR-3's MIXED_LABEL, widened to these verbs). */
const MIXED = /\b(vostr[aeio]|voi)\b/

const placeholders = (text: string): string[] => [...text.matchAll(/\{(\w+)\}/g)].map((match) => match[1]!).sort()

/** Every sentence: each kind's, and each source's that says more than its kind (a deposit, a rest, a floor question). */
const SENTENCES = [
  ...PARTNER_TASK_KINDS.map((kind) => ({ name: kind, kind, source: null as string | null, what: KIND_RULES[kind].what })),
  ...Object.entries(TASK_ABOUT).map(([key, about]) => ({ name: key, kind: 'PAY_INVOICE' as const, source: `${key}:x`, what: about.what })),
]

describe('PR-5: the partner reads its requests in "voi", the office keeps "tu"', () => {
  it('every request the partner reads in Italian opens with a "voi" verb and says no "tu" word', () => {
    expect(SENTENCES.length).toBe(PARTNER_TASK_KINDS.length + Object.keys(TASK_ABOUT).length)
    for (const { name, kind, source, what } of SENTENCES) {
      const partner = taskWords(kind, 'ordine 12', 'it', source)
      expect(partner, name).toBe(taskWords(kind, 'ordine 12', 'it', source, 'PORTAL'))
      expect(partner, name).toMatch(VOI_FIRST)
      expect(partner, name).not.toMatch(TU_FIRST)
      expect(partner, name).not.toMatch(TU)
      expect(partner, name).toContain('ordine 12')
      expect(placeholders(what.voi), name).toEqual(placeholders(what.it))
    }
  })

  it('the office reads what it asked in its own "tu"; English reads the same on both sides', () => {
    for (const { name, kind, source, what } of SENTENCES) {
      expect(taskWords(kind, 'SO-1', 'it', source, 'OFFICE'), name).toBe(what.it.replace('{label}', 'SO-1'))
      expect(taskWords(kind, 'SO-1', 'it', source, 'OFFICE'), name).toMatch(TU_FIRST)
      expect(taskWords(kind, 'SO-1', 'en', source, 'OFFICE'), name).toBe(taskWords(kind, 'SO-1', 'en', source, 'PORTAL'))
    }
    expect(taskWords('PAY_INVOICE', 'INV-1', 'it', null, 'OFFICE')).toBe('Paga la fattura INV-1')
    expect(taskWords('PAY_INVOICE', 'INV-1', 'it')).toBe('Pagate la fattura INV-1')
  })

  it('the words the video shows: Home\'s list, as "Cosa vi aspetta" says them', () => {
    expect(taskWords('ACCEPT_QUOTE', '#7', 'it')).toBe("Rispondete all'offerta #7")
    expect(taskWords('ACCEPT_QUOTE', '#12', 'it', 'OrderQuote:q')).toBe("Rispondete all'offerta per l'ordine #12")
    expect(taskWords('ACCEPT_QUOTE', '#12', 'en', 'OrderQuote:q')).toBe('Say yes or no to the quote for order #12')
    expect(taskWords('APPROVE', 'Campione · #12', 'it')).toBe('Approvate Campione · #12')
    expect(taskWords('PAY_INVOICE', 'Il vostro ordine 12', 'it', 'RestRequest:r')).toBe('Pagate il resto prima della spedizione per Il vostro ordine 12')
    expect(taskWords('ANSWER_MESSAGE', 'Il vostro ordine 12', 'it', 'FloorAsk:c:m')).toBe('Rispondete alla nostra domanda su Il vostro ordine 12')
    // The same sentences as the portal's own catalogue (factory-web messages/it/portal-waiting.json row.*).
    expect(KIND_RULES.PAY_INVOICE.what.voi).toBe('Pagate la fattura {label}')
    expect(KIND_RULES.RECONFIRM_ORDER.what.voi).toBe("Riconfermate l'ordine modificato {label}")
    expect(TASK_ABOUT.DepositRequest!.what.voi).toBe("Pagate l'acconto per {label}")
  })

  it('the bell and the e-mails: "vi chiede: Pagate …", never "vi chiede: Paga …"', () => {
    const opened = partnerSentence({ messageKey: 'portal.task.opened', recordLabel: 'INV-1', params: { kind: 'PAY_INVOICE' } }, 'it', 'Factory Spa', 'Europe/Rome')
    expect(opened).toBe('Factory Spa vi chiede: Pagate la fattura INV-1')
    const deposit = partnerSentence({ messageKey: 'portal.task.reminded', recordLabel: 'Il vostro ordine 12', params: { kind: 'PAY_INVOICE', about: 'DepositRequest' } }, 'it', 'Factory Spa', 'Europe/Rome')
    expect(deposit).toBe("Promemoria: Pagate l'acconto per Il vostro ordine 12")
    for (const kind of PARTNER_TASK_KINDS) expect(partnerSentence({ messageKey: 'portal.task.opened', recordLabel: 'X-1', params: { kind } }, 'it', 'F', 'Europe/Rome'), kind).toMatch(/^F vi chiede: \p{Lu}\p{Ll}+(ate|ete|ite)\b/u)
    expect(partnerSentence({ messageKey: 'portal.task.opened', recordLabel: 'INV-1', params: { kind: 'PAY_INVOICE' } }, 'en', 'Factory Spa', 'Europe/Rome')).toBe('Factory Spa asks you: Pay invoice INV-1')
  })

  it('#1618 (as PR-3 kept it): the row\'s short verb keeps its usual form, and never mixes "tu" with "vostri"', () => {
    for (const kind of PARTNER_TASK_KINDS) {
      expect(KIND_RULES[kind].verb.it, kind).toMatch(TU_FIRST)
      expect(KIND_RULES[kind].verb.it, kind).not.toMatch(MIXED)
    }
    expect(KIND_RULES.PAY_INVOICE.verb.it).toBe('Paga')
  })
})
