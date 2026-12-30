import { bothOf } from '../../core/errors'
import { lotHolds, quantityWhy, type QuantityWhy, type ReleaseCheck, type ReleaseCheckCode, type ReleaseFacts } from './rules'

/**
 * The open checks of a release in Italian, for the person at the bench: ONE short sentence each, what is missing and how much. The English message
 * stays the record's (rules.ts releaseChecks). Null: the check is not open, or its facts say nothing to a person. Pure.
 */
const PAPERS: Readonly<Record<string, string>> = Object.freeze({ DECLARATION_OF_CONFORMITY: 'la dichiarazione di conformità UE firmata', USER_INFORMATION: 'la nota informativa' })
const LOT_STATES: Readonly<Record<string, string>> = Object.freeze({ QUARANTINE: 'in quarantena', BLOCKED: 'bloccato', REJECTED: 'scartato' })

/** The papers of the law that are missing, each in the languages it is missing in. */
export const papersInItalian = (papers: ReleaseFacts['documents']): string =>
  `Un DPI parte solo con le sue carte. Manca: ${papers.map((paper) => `${PAPERS[paper.code] ?? paper.code}${paper.languages && paper.languages.length > 0 ? ` (${paper.languages.join(', ')})` : ''}`).join('; ')}.`

/** How many garments can still go, and why no more: the same facts as the English sentence. */
function leftOf(why: QuantityWhy, label: string): string {
  if (why.kind === 'BEFORE') return `Capi di ${label} guardati: ${why.garments}; già rilasciati: ${why.released}${why.release ? ` (${why.release})` : ''}. Ne possono uscire ancora: ${why.left}. Se un cesto è stato riparato e riguardato, prima si annulla il suo vecchio rilascio.`
  if (why.kind === 'NOTHING') return 'Questo collaudo non dice quali cesti ha guardato: non rilascia nessun capo. Apri un nuovo collaudo e scegli i cesti.'
  if (why.kind === 'FAILED') return `L’ultimo collaudo di ${label} non è stato superato: prima si ripara, poi si controlla di nuovo.`
  if (why.kind === 'BACK') return `${label} è stato rimandato indietro dopo questo collaudo: controllalo di nuovo, con un collaudo nuovo.`
  if (why.kind === 'LOOKED') return `Questo collaudo ha guardato ${why.garments} di ${label}. Ne restano da rilasciare: ${why.left}.`
  if (why.kind === 'OVER') return `Di ${label} restano da rilasciare: ${why.left}. In più del previsto: ${why.above}.`
  if (why.kind === 'LOT') return `Il collaudo vale per un lotto di ${why.lot}. Ne restano da rilasciare: ${why.left}.`
  return why.left === 0 ? `Di ${label} non resta nessun capo da rilasciare.` : `Di ${label} restano da rilasciare: ${why.left}.`
}

const sentences: Readonly<Record<ReleaseCheckCode, (facts: ReleaseFacts) => string>> = {
  WORK_ORDER: ({ workOrder }) => `L’ordine di lavoro ${workOrder.number} non è in lavorazione: ora non si rilascia nessun capo.`,
  INSPECTION: ({ inspection }) =>
    !inspection
      ? 'Manca il collaudo finale: prima si controllano i capi.'
      : inspection.outdated
        ? `${inspection.label} non vale più per il cesto ${inspection.outdated}: dopo la firma è tornato indietro, è stato ricontrollato, o il suo rilascio è stato annullato.`
        : inspection.status === 'PASSED'
          ? inspection.unsound === 'PROTECTS'
            ? `${inspection.label}: questi capi li ha fatti e controllati la stessa persona, e proteggono chi li indossa. Li ricontrolla una seconda persona.`
            : `${inspection.label}: chi ha firmato risulta tra chi ha fatto questi capi.`
          : inspection.status === 'OPEN'
            ? `${inspection.label} non è ancora firmato.`
            : `${inspection.label} non è superato: questi capi non si rilasciano.`,
  QUANTITY: (facts) => {
    const { cell, inspection, quantity } = facts
    if (!inspection) return `Di ${cell.label} non si rilascia ancora nessun capo: manca il collaudo.`
    if (quantity !== null && (!Number.isInteger(quantity) || quantity < 1)) return 'Si rilascia almeno un capo.'
    if (quantity === null && (inspection.status !== 'PASSED' || inspection.outdated || inspection.unsound)) return `Di ${cell.label} non si rilascia ancora nessun capo: prima serve un collaudo valido e superato.`
    return `${leftOf(quantityWhy(facts), cell.label)}${quantity === null ? '' : ` Richiesti: ${quantity}.`}`
  },
  SERIALS: ({ cell, serials, quantity }) =>
    serials.problems.length > 0
      ? 'Un numero di serie scelto non va bene per questo rilascio: scegli di nuovo i numeri.'
      : quantity !== null
        ? `Serve un numero di serie per ogni capo. Capi: ${quantity}; numeri scelti: ${serials.named}.`
        : `${cell.label}: nessun numero di serie è pronto.`,
  LABELS: ({ tracking, cell, labels, serials, quantity, certificate }) =>
    certificate.allowed && certificate.waits ? certificate.waits.it : tracking === 'SERIAL' ? `Capi senza etichetta stampata: ${serials.named - labels.printed}.` : `${cell.label}: manca l’etichetta di ${Math.max(1, cell.netReleased + (quantity ?? 1) - labels.printed)} ${cell.netReleased + (quantity ?? 1) - labels.printed > 1 ? 'capi' : 'capo'}.`,
  CERTIFICATE: ({ cell, certificate }) => (certificate.allowed && certificate.waits ? certificate.waits.it : `Nessun certificato valido copre ${cell.label} oggi.`),
  DOCUMENTS: ({ documents }) => papersInItalian(documents),
  LOTS: ({ lotsOnHold }) => `Materiale fermo: ${lotsOnHold.filter(lotHolds).map((lot) => `${lot.code} ${lot.crViStatus === 'FAIL' ? 'non ha superato la prova del cromo VI' : (LOT_STATES[lot.qualityStatus] ?? 'non deciso')}`).join('; ')}.`,
  MAKER: () => 'Hai lavorato su questo ordine: lo rilascia un altro ispettore.',
  SECOND_PERSON: () => 'Il risultato l’hai firmato tu: lo rilascia una seconda persona.',
}

export const checkInItalian = (check: Pick<ReleaseCheck, 'code' | 'state'>, facts: ReleaseFacts): string | null => (check.state === 'OPEN' ? sentences[check.code](facts) : null)

/** The checks with their Italian sentence beside the English one, where they are open. */
export const withItalian = (checks: readonly ReleaseCheck[], facts: ReleaseFacts): ReleaseCheck[] => checks.map((check) => { const it = checkInItalian(check, facts) ?? bothOf(check.message)?.it ?? null; const fixIt = check.fix === null ? undefined : bothOf(check.fix)?.it; return { ...check, ...(it === null ? {} : { messageIt: it }), ...(fixIt ? { fixIt } : {}) } })
