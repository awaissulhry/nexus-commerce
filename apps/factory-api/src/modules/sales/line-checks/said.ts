import { NOT_STARTED_PASSABLE, type NotStartedCode } from '@nexus/factory-domain/sales/mtm/rules'
import type { LineFinding } from './index'

/**
 * A line rule's stop in both languages, for the window that asks "go on anyway?". The rule's own sentence is the English one; the Italian one is
 * made here from the same facts, and says no less. Null: a rule that has no Italian sentence yet: the page then says the rule's own.
 */
export type SaidFinding = Pick<LineFinding, 'code' | 'message' | 'details' | 'seqs'>

export function findingSaid(finding: SaidFinding): { readonly en: string; readonly it: string } | null {
  const it = italian(finding)
  return it === null ? null : { en: finding.message, it }
}

function italian({ code, details, seqs }: SaidFinding): string | null {
  const lines = seqs.length === 0 ? '' : seqs.length === 1 ? `Riga ${seqs[0]}` : `Righe ${seqs.join(', ')}`
  const where = lines && `${lines}: `
  const words = (value: unknown): string | null => (typeof value === 'string' && value.trim() !== '' ? value.trim() : null)
  switch (code) {
    case 'BELOW_MINIMUM': {
      const { quantity, minQuantity, per } = details
      if (typeof quantity !== 'number' || typeof minQuantity !== 'number') return null
      const about = [lines, words(details.subjectIt)].filter(Boolean).join(', ')
      const note = words(details.note)
      return `${about && `${about}: `}${quantity === 1 ? '1 pezzo' : `${quantity} pezzi`}, il minimo è ${minQuantity} ${per === 'ORDER' ? 'per ordine' : per === 'LINE' ? 'per riga' : 'per colore'}.${note ? ` ${note}` : ''}`
    }
    case 'OPTIONS_MISSING':
      return `${where}questo prodotto chiede opzioni che nessuno ha scelto${words(details.it) ? `: ${words(details.it)}` : '.'}`
    case 'OPTIONS_REFUSED':
      return `${where}le opzioni scelte non rispettano le regole del prodotto${words(details.it) ? `: ${words(details.it)}` : '.'}`
    case 'MTM_NOT_STARTED':
      if (!NOT_STARTED_PASSABLE.has(details.notStarted as NotStartedCode)) return null
      return details.notStarted === 'STYLE_NOT_MTM' ? `${where}il prodotto non è ancora su misura.` : `${where}le regole del su misura sono ancora spente per queste misure: nessuno controlla i valori.`
    case 'MTM_OUTSIDE_RANGE':
      return words(details.it) ? `${where}fuori dalle misure certificate del modello base; prima lo guarda un modellista (${words(details.it)})` : null
    default:
      return null
  }
}
