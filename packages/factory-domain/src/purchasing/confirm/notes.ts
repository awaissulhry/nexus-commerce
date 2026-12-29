import { DECLINE_WORDS, type AnswerOutcome, type DeclineReason } from './answer'

/**
 * What the supplier's answer says to people (B-W1-31; design links.po "Confirmed" end state, plan-buy-pay "Supplier's
 * answer"), pure:
 *
 *   doneMessage   the link page's end state right after the answer ("Confirmed — thank you. Bianca sees it now.");
 *   buyerNote     the internal note the worker writes on the order's thread, in the company's language, from what the
 *                 order keeps: which supplier, who answered (the typed name, when given), their reference, the summary or
 *                 the lines in words, their note, and what to do next. In Italian the changed lines are not repeated: they
 *                 stand on the order under "Risposta del fornitore".
 */

export type NoteLanguage = 'it' | 'en'

export function doneMessage(outcome: AnswerOutcome, buyerName: string | null): string {
  const who = buyerName ?? 'The buyer'
  switch (outcome) {
    case 'CONFIRMED':
      return `Confirmed — thank you. ${who} sees it now. Need to change something later? Reply to our e-mail.`
    case 'PROPOSED':
      return `Thank you: your changes are with ${buyerName ?? 'the buyer'}, who accepts or refuses them. You will hear back by e-mail.`
    case 'DECLINED':
      return `Declined — ${who} sees it now and will get back to you.`
  }
}

export interface BuyerNoteFacts {
  readonly documentNumber: string
  readonly outcome: AnswerOutcome
  /** The name typed on the link (optional). */
  readonly byName: string | null
  readonly supplierRef: string | null
  readonly note: string | null
  /** "all 3 lines as asked" or the summary of a proposal. */
  readonly summary: string | null
  /** A proposal's lines in words (answer.ts lineAnswerText). */
  readonly lines?: readonly string[]
  /** A decline's words (the order's declineReason). */
  readonly declineReason?: string | null
  /** B-W2b-174: where the supplier answered (its confirm link by default, or its portal). */
  readonly via?: 'LINK' | 'PORTAL'
  /** The supplier's name; absent: "the supplier". */
  readonly supplier?: string | null
}

const DECLINE_WORDS_IT: Readonly<Record<DeclineReason, string>> = Object.freeze({
  NO_CAPACITY: 'Nessuna capacità per questo ordine',
  MATERIAL_NOT_AVAILABLE: 'Il materiale non è disponibile',
  OTHER: 'Un altro motivo',
})
/** The reason as it is kept (English words first, then the supplier's own), with its first words in Italian. */
function reasonIt(kept: string): string {
  if (kept.startsWith('Cannot deliver any line of the order.')) {
    const note = /\nNote: ([\s\S]+)$/.exec(kept)?.[1]
    return [`Non può consegnare nessuna riga dell'ordine: i motivi sono nell'ordine, sotto "Risposta del fornitore".`, ...(note ? [`La loro nota: ${note}`] : [])].join('\n')
  }
  const reason = (Object.keys(DECLINE_WORDS) as DeclineReason[]).find((key) => kept.startsWith(DECLINE_WORDS[key]))
  return reason ? `${DECLINE_WORDS_IT[reason]}${kept.slice(DECLINE_WORDS[reason].length)}` : kept
}

function buyerNoteIt(facts: BuyerNoteFacts): string {
  const who = facts.supplier ?? 'Il fornitore'
  const from = facts.via === 'PORTAL' ? 'nel portale' : 'dal suo link'
  const details = [facts.byName, facts.supplierRef ? `loro riferimento ${facts.supplierRef}` : null].filter(Boolean).join(', ')
  const by = `${from}${details ? ` (${details})` : ''}`
  const note = facts.note ? [`La loro nota: ${facts.note}`] : []
  switch (facts.outcome) {
    case 'CONFIRMED':
      return [`${who} ha confermato ${facts.documentNumber} ${by}: tutto come richiesto.`, ...note].join('\n')
    case 'PROPOSED':
      return [`${who} chiede modifiche a ${facts.documentNumber} ${by}: le righe cambiate sono nell'ordine, sotto "Risposta del fornitore".`, ...note, "Accettale o rifiutale nell'ordine: fino ad allora niente è confermato e il piano tiene le date richieste."].join('\n')
    case 'DECLINED':
      return [`${who} non accetta ${facts.documentNumber} ${by}.`, facts.declineReason ? reasonIt(facts.declineReason) : '', "Cambia l'ordine e invialo di nuovo, oppure annullalo."].filter((line) => line !== '').join('\n')
  }
}

export function buyerNote(facts: BuyerNoteFacts, language: NoteLanguage = 'en'): string {
  if (language === 'it') return buyerNoteIt(facts)
  const who = facts.supplier ?? 'The supplier'
  const through = facts.via === 'PORTAL' ? 'in the portal' : 'through its link'
  const by = facts.byName ? ` by ${facts.byName}` : ''
  const ref = facts.supplierRef ? ` (their reference ${facts.supplierRef})` : ''
  const note = facts.note ? [`Their note: ${facts.note}`] : []
  switch (facts.outcome) {
    case 'CONFIRMED':
      return [`${who} confirmed ${facts.documentNumber} ${through}${by}${ref}: ${facts.summary ?? 'as asked'}.`, ...note].join('\n')
    case 'PROPOSED':
      return [
        `${who} proposed changes to ${facts.documentNumber} ${through}${by}${ref}: ${facts.summary ?? 'see the lines'}.`,
        ...(facts.lines ?? []),
        ...note,
        'Accept or refuse them on the order: until then nothing is confirmed and the plan keeps the dates asked.',
      ].join('\n')
    case 'DECLINED':
      return [`${who} declined ${facts.documentNumber} ${through}${by}.`, facts.declineReason ?? '', 'Change the order and send it again, or cancel it.'].filter((line) => line !== '').join('\n')
  }
}
