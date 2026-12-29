import { NOT_STARTED_PASSABLE, type NotStartedCode } from '@nexus/factory-domain/sales/mtm/rules'
import type { LineFinding } from './index'

/**
 * A line rule's stop in both languages, for the window that asks "go on anyway?". The rule's own sentence is the English one; the Italian one is
 * made here from the same facts. Null: a rule that has no Italian sentence yet (the page then says the rule's own).
 */
export type SaidFinding = Pick<LineFinding, 'code' | 'message' | 'details' | 'seqs'>

export function findingSaid(finding: SaidFinding): { readonly en: string; readonly it: string } | null {
  const it = italian(finding)
  return it === null ? null : { en: finding.message, it }
}

function italian({ code, details, seqs }: SaidFinding): string | null {
  const where = seqs.length === 0 ? '' : seqs.length === 1 ? `Riga ${seqs[0]}: ` : `Righe ${seqs.join(', ')}: `
  switch (code) {
    case 'BELOW_MINIMUM': {
      const { quantity, minQuantity, per } = details
      if (typeof quantity !== 'number' || typeof minQuantity !== 'number') return null
      return `${where}${quantity === 1 ? '1 pezzo' : `${quantity} pezzi`}, il minimo è ${minQuantity} ${per === 'ORDER' ? 'per ordine' : per === 'LINE' ? 'per riga' : 'per colore'}.`
    }
    case 'OPTIONS_MISSING':
      return `${where}manca un’opzione che questo prodotto chiede.`
    case 'OPTIONS_REFUSED':
      return `${where}le opzioni scelte non vanno insieme, secondo le regole del prodotto.`
    case 'MTM_NOT_STARTED':
      if (!NOT_STARTED_PASSABLE.has(details.notStarted as NotStartedCode)) return null
      return details.notStarted === 'STYLE_NOT_MTM' ? `${where}il prodotto non è ancora su misura.` : `${where}le regole del su misura sono ancora spente per queste misure: nessuno controlla i valori.`
    case 'MTM_OUTSIDE_RANGE':
      return `${where}le misure sono fuori da quelle certificate del modello base. Prima le guarda un modellista.`
    default:
      return null
  }
}
